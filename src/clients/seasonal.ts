// "Is this unusual for this place at this time of year?" — one shape for every daily dataset
// the indicator rules judge: the most recent days, plus the same weeks of earlier years, plus
// the exact URLs both came from, so a stranger can repeat the comparison. All free, no keys.
//
//   nsidc-sea-ice     NSIDC Sea Ice Index v4 daily extent (one file, 1978 →)
//   osisaf-sea-ice    EUMETSAT OSI SAF Sea Ice Index v3 daily extent (one file, 1978 →)
//   glofas-discharge  GloFAS modelled river flow via Open-Meteo (1984 →)
//   usgs-discharge    USGS gauge, daily mean flow (measured; US rivers only)
//   cams-pm25         CAMS global modelled PM2.5 via Open-Meteo, UTC-day means (Aug 2022 →)
//   crw-sst           NOAA Coral Reef Watch CoralTemp sea surface (5 km, night-time satellites; 1985 →)
//   crw-sst-anomaly   the same product's own anomaly: one cheap call to see if a closer look is worth it
//   oisst-sst         NOAA OISST v2.1 (0.25°, satellites + ships + buoys): preliminary for recent
//                     days, final for past years. A separate analysis from CoralTemp.
//   cpc-tmax          NOAA CPC daily high, thermometer readings on a 0.5° land grid (1979 →, a day behind)
//   cpc-precip        NOAA CPC daily rain, rain-gauge readings on a 0.5° land grid (1979 →, a day behind)
//   era5-tmax         ECMWF ERA5 reanalysis daily high via Open-Meteo (1940 →, about 6 days behind)
//   era5-precip       the same reanalysis, daily rain

import { asOfCaveat, asOfDay, NotBacktestable } from "../clock.js";
import { USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";
import { round, type SeriesPoint } from "../series.js";
import { addDays } from "../util.js";
import { parseErddapSeries } from "./erddap.js";
import { parseSeaIce, type Pole } from "./indicators.js";
import { CAMS_GLOBAL_FROM, omSeries, type OmDaily } from "./openmeteo.js";

export const SEASONAL_DATASETS = ["nsidc-sea-ice", "osisaf-sea-ice", "glofas-discharge", "usgs-discharge", "cams-pm25", "crw-sst", "crw-sst-anomaly", "oisst-sst", "cpc-tmax", "cpc-precip", "era5-tmax", "era5-precip"] as const;
export type SeasonalDataset = (typeof SEASONAL_DATASETS)[number];

export interface SeasonalQuery {
  dataset: SeasonalDataset;
  /** Grid datasets. */
  lat?: number;
  lon?: number;
  /** Sea ice. */
  pole?: Pole;
  /** usgs-discharge: the site number, e.g. "07289000". */
  station?: string;
  /** Last day of the recent period, YYYY-MM-DD. */
  end: string;
  recentDays: number;
  /** How many earlier years to compare with. */
  years: number;
  /** Days either side of each recent day that count as "the same time of year". */
  halfDays: number;
}

export interface SeasonalResult {
  dataset: SeasonalDataset;
  source: string;
  unit: string;
  recent: SeriesPoint[];
  /** The same weeks of earlier years, oldest first. */
  history: SeriesPoint[];
  gridCell?: { lat: number; lon: number };
  /** Where `recent` came from. */
  recentUrl: string;
  /** Where `history` came from: one URL per year, or one file. */
  historyUrls: string[];
}

export const SEASONAL_SOURCE: Record<SeasonalDataset, string> = {
  "nsidc-sea-ice": "NSIDC Sea Ice Index v4 (G02135), daily extent",
  "osisaf-sea-ice": "EUMETSAT OSI SAF Sea Ice Index v3 (OSI-420), daily extent",
  "glofas-discharge": "GloFAS river discharge via Open-Meteo.com (CC-BY 4.0)",
  "usgs-discharge": "USGS Water Data, daily mean discharge",
  "cams-pm25": "CAMS global PM2.5 via Open-Meteo.com (CC-BY 4.0)",
  "oisst-sst": "NOAA OISST v2.1 (0.25°) via CoastWatch ERDDAP",
  "crw-sst": "NOAA Coral Reef Watch CoralTemp v3.1 (5 km) via PacIOOS ERDDAP",
  "crw-sst-anomaly": "NOAA Coral Reef Watch SST anomaly v3.1 (5 km) via PacIOOS ERDDAP",
  "cpc-tmax": "NOAA CPC Global Unified Temperature (0.5°, weather stations) via NOAA PSL",
  "cpc-precip": "NOAA CPC Global Unified Gauge-Based Precipitation (0.5°, rain gauges) via NOAA PSL",
  "era5-tmax": "ECMWF ERA5 daily maximum temperature (0.25°) via Open-Meteo.com (CC-BY 4.0)",
  "era5-precip": "ECMWF ERA5 daily precipitation (0.25°) via Open-Meteo.com (CC-BY 4.0)",
};

/**
 * How a backtest replays each dataset: whole days until a day's value was out (measured 2026-12-22),
 * and how today's archive differs from what was served on the day.
 */
const REPLAY: Record<SeasonalDataset, { lagDays: number; caveat: string }> = {
  "nsidc-sea-ice": { lagDays: 1, caveat: "the file holds today's (final, reprocessed) extents; the near-real-time value published on the day can differ in the second decimal." },
  "osisaf-sea-ice": { lagDays: 1, caveat: "the file holds today's reprocessed extents, not the first value published." },
  "glofas-discharge": { lagDays: 0, caveat: "past days are the consolidated GloFAS reanalysis, not the forecast issued on the day." },
  "usgs-discharge": { lagDays: 1, caveat: "past days are the approved daily means, not the provisional ones shown at the time." },
  "cams-pm25": { lagDays: 0, caveat: "past days come from the archived model runs (each day's first hours), not from the forecast as it was issued on the day." },
  "crw-sst": { lagDays: 2, caveat: "the archive holds today's version of CoralTemp, not the first near-real-time file." },
  "crw-sst-anomaly": { lagDays: 2, caveat: "the archive holds today's version of CoralTemp, not the first near-real-time file." },
  "oisst-sst": { lagDays: 1, caveat: "the archive holds the final analysis; the preliminary value published a day after each date (and replaced two weeks later) can differ by a few tenths of a degree." },
  "cpc-tmax": { lagDays: 1, caveat: "the archive holds today's file; station reports that arrived late are included." },
  "cpc-precip": { lagDays: 1, caveat: "the archive holds today's file; gauge reports that arrived late are included." },
  "era5-tmax": { lagDays: 6, caveat: "past days are the final ERA5, not the preliminary one published about six days after each date." },
  "era5-precip": { lagDays: 6, caveat: "past days are the final ERA5, not the preliminary one published about six days after each date." },
};

const NSIDC = (p: Pole) => `https://noaadata.apps.nsidc.org/NOAA/G02135/${p}/daily/data/${p === "north" ? "N" : "S"}_seaice_extent_daily_v4.0.csv`;
const OSISAF = (p: Pole) => `https://osisaf-hl.met.no/archive/osisaf/sea-ice-index/v3p0/timeseries/${p === "north" ? "nh" : "sh"}/ice_extent_${p === "north" ? "nh" : "sh"}_sii-v3p0_daily.txt`;
const COASTWATCH = "https://coastwatch.pfeg.noaa.gov/erddap/griddap";
const PACIOOS = "https://pae-paha.pacioos.hawaii.edu/erddap/griddap";
/** ERDDAP grids: where recent days and past years live. */
const SST_GRID = {
  "crw-sst": { variable: "CRW_SST", depth: "", recent: `${PACIOOS}/dhw_5km`, past: `${PACIOOS}/dhw_5km` },
  "crw-sst-anomaly": { variable: "CRW_SSTANOMALY", depth: "", recent: `${PACIOOS}/dhw_5km`, past: `${PACIOOS}/dhw_5km` },
  "oisst-sst": { variable: "sst", depth: "%5B(0.0)%5D", recent: `${COASTWATCH}/ncdcOisst21NrtAgg_LonPM180`, past: `${COASTWATCH}/ncdcOisst21Agg_LonPM180` },
};
const FT3_TO_M3 = 0.028316846592;

/** NOAA PSL subset service: one point, one file per calendar year. */
const cpcUrl = (what: "tmax" | "precip", lat: number, lon: number, from: string, to: string) =>
  `https://psl.noaa.gov/thredds/ncss/grid/Datasets/cpc_global_${what === "tmax" ? "temp" : "precip"}/${what}.${from.slice(0, 4)}.nc` +
  `?var=${what}&latitude=${lat}&longitude=${lon}&time_start=${from}T00:00:00Z&time_end=${to}T00:00:00Z&accept=csv`;

/** The same calendar day `y` years earlier (29 February → 28 February). */
export function yearsBefore(date: string, y: number): string {
  const md = date.slice(4) === "-02-29" ? "-02-28" : date.slice(4);
  return `${String(Number(date.slice(0, 4)) - y).padStart(4, "0")}${md}`;
}

const dayNo = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** Pure: the values of earlier years within ±halfDays of `date`'s calendar day. */
export function sameSeason(history: SeriesPoint[], date: string, halfDays: number, years: number): { t: string; v: number }[] {
  const centres = Array.from({ length: years }, (_, i) => dayNo(yearsBefore(date, i + 1)));
  return history.filter((p): p is { t: string; v: number } => p.v !== null && centres.some((c) => Math.abs(dayNo(p.t) - c) <= halfDays));
}

/** Parse the OSI SAF index text file (`FracYear YYYY MM DD SIE[km²] source`) → million km²; fill rows dropped. */
export function parseOsisaf(text: string): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[\d.]+\s+(\d{4})\s+(\d{1,2})\s+(\d{1,2})\s+(-?[\d.]+)/.exec(line);
    if (m && Number(m[4]) > 0) out.push({ t: `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`, v: round(Number(m[4]) / 1e6, 3) });
  }
  if (out.length === 0) throw new OverviewError("OSI SAF sea-ice parse produced no rows — format changed?");
  return out;
}

/** Parse the subset service's point CSV (`time,station,latitude,longitude,value`) and the grid cell it read. */
export function parseCpcCsv(text: string): { points: SeriesPoint[]; cell: { lat: number; lon: number } | null } {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  if (!head?.startsWith("time,station,latitude")) throw new OverviewError("unexpected CPC point response shape", undefined, text.slice(0, 200));
  const rows = lines.map((l) => l.split(","));
  // Sea and never-reported cells are NaN; the fill value is a large negative number.
  const points = rows.map((c) => ({ t: c[0]!.slice(0, 10), v: Number.isFinite(Number(c[4])) && Number(c[4]) > -90 ? round(Number(c[4]), 1) : null }));
  return { points, cell: rows[0] ? { lat: Number(rows[0][2]), lon: Number(rows[0][3]) } : null };
}

/** Parse USGS OGC-API `daily` features (ft³/s, any order) → m³/s by date. */
export function parseUsgsDaily(json: unknown): SeriesPoint[] {
  const features = (json as { features?: { properties?: { time?: string; value?: string | number | null; unit_of_measure?: string } }[] })?.features;
  if (!Array.isArray(features)) throw new OverviewError("unexpected USGS daily-values response shape");
  return features
    .map((f) => f.properties ?? {})
    .filter((p) => typeof p.time === "string" && p.value !== null && p.value !== undefined && Number.isFinite(Number(p.value)))
    .map((p) => {
      if (p.unit_of_measure !== "ft^3/s") throw new OverviewError(`USGS daily values in an unexpected unit: ${p.unit_of_measure}`);
      return { t: p.time!.slice(0, 10), v: round(Number(p.value) * FT3_TO_M3, 0) };
    })
    .sort((a, b) => (a.t < b.t ? -1 : 1));
}

/** Pure: UTC-day means of an hourly series; days with fewer than 18 valid hours are dropped. */
export function fullDayMeans(points: SeriesPoint[]): SeriesPoint[] {
  const acc = new Map<string, number[]>();
  for (const p of points) if (p.v !== null) acc.set(p.t.slice(0, 10), [...(acc.get(p.t.slice(0, 10)) ?? []), p.v]);
  return [...acc.entries()].filter(([, v]) => v.length >= 18).sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, v]) => ({ t, v: round(v.reduce((s, x) => s + x, 0) / v.length, 1) }));
}

async function get(url: string, what: string): Promise<Response> {
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new OverviewError(`${what} request failed (${res.status})`, res.status, (await res.text().catch(() => "")).slice(0, 300));
  return res;
}

export async function seasonalHistory(q: SeasonalQuery): Promise<SeasonalResult> {
  const base = { dataset: q.dataset, source: SEASONAL_SOURCE[q.dataset] };
  const pinned = asOfDay();
  if (pinned) {
    if (q.dataset === "cams-pm25" && pinned < CAMS_GLOBAL_FROM) throw new NotBacktestable("cams-air-quality", `Open-Meteo serves the CAMS global model from ${CAMS_GLOBAL_FROM}; nothing for ${pinned}`);
    const known = addDays(pinned, -REPLAY[q.dataset].lagDays);
    if (q.end > known) q = { ...q, end: known, recentDays: Math.max(1, q.recentDays - Math.round((Date.parse(q.end) - Date.parse(known)) / 86_400_000)) };
    asOfCaveat(q.dataset, REPLAY[q.dataset].caveat);
  }
  const recentStart = addDays(q.end, -(q.recentDays - 1));
  const inRecent = (p: SeriesPoint) => p.t >= recentStart && p.t <= q.end;
  // One window per earlier year: every recent day's calendar day, ± halfDays.
  const windows = Array.from({ length: q.years }, (_, i) => ({ from: addDays(yearsBefore(recentStart, i + 1), -q.halfDays), to: addDays(yearsBefore(q.end, i + 1), q.halfDays) })).reverse();
  const inHistory = (p: SeriesPoint) => p.t < recentStart && windows.some((w) => p.t >= w.from && p.t <= w.to);
  const split = (all: SeriesPoint[], url: string) => ({ recent: all.filter(inRecent), history: all.filter(inHistory), recentUrl: url, historyUrls: [url] });

  if (q.dataset === "nsidc-sea-ice" || q.dataset === "osisaf-sea-ice") {
    if (!q.pole) throw new OverviewError(`${q.dataset} needs pole`);
    const url = q.dataset === "nsidc-sea-ice" ? NSIDC(q.pole) : OSISAF(q.pole);
    const text = await (await get(url, base.source)).text();
    return { ...base, unit: "million km²", ...split(q.dataset === "nsidc-sea-ice" ? parseSeaIce(text) : parseOsisaf(text), url) };
  }

  if (q.dataset === "usgs-discharge") {
    if (!q.station || !/^\d{8,15}$/.test(q.station)) throw new OverviewError("usgs-discharge needs a numeric station id");
    const url =
      `https://api.waterdata.usgs.gov/ogcapi/v0/collections/daily/items?f=json&monitoring_location_id=USGS-${q.station}&parameter_code=00060&statistic_id=00003` +
      `&time=${windows[0]?.from ?? recentStart}/${q.end}&limit=10000&properties=time,value,unit_of_measure&skipGeometry=true`;
    return { ...base, unit: "m³/s", ...split(parseUsgsDaily(await (await get(url, base.source)).json()), url) };
  }

  const { lat, lon } = q;
  if (lat === undefined || lon === undefined || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) throw new OverviewError(`${q.dataset} needs lat/lon in range`);

  if (q.dataset === "glofas-discharge" || q.dataset === "cams-pm25") {
    const river = q.dataset === "glofas-discharge";
    const url = (from: string, to: string) =>
      river
        ? `https://flood-api.open-meteo.com/v1/flood?latitude=${lat}&longitude=${lon}&daily=river_discharge&start_date=${from}&end_date=${to}`
        : `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&hourly=pm2_5&domains=cams_global&timezone=GMT&start_date=${from}&end_date=${to}`;
    const pull = async (u: string) => {
      const json = (await (await get(u, base.source)).json()) as OmDaily;
      return river ? omSeries(json, "daily", "river_discharge") : fullDayMeans(omSeries(json, "hourly", "pm2_5"));
    };
    const recentUrl = url(recentStart, q.end);
    const recent = await pull(recentUrl);
    const history: SeriesPoint[] = [];
    const historyUrls = windows.map((w) => url(w.from, w.to));
    for (const u of historyUrls) history.push(...(await pull(u)));
    return { ...base, unit: river ? "m³/s" : "µg/m³", recent, history, recentUrl, historyUrls };
  }

  if (q.dataset === "cpc-tmax" || q.dataset === "cpc-precip") {
    const what = q.dataset === "cpc-tmax" ? "tmax" : "precip";
    // One file per year, so a window over New Year takes two requests.
    const urls = (from: string, to: string) =>
      from.slice(0, 4) === to.slice(0, 4) ? [cpcUrl(what, lat, lon, from, to)] : [cpcUrl(what, lat, lon, from, `${from.slice(0, 4)}-12-31`), cpcUrl(what, lat, lon, `${to.slice(0, 4)}-01-01`, to)];
    const recentUrls = urls(recentStart, q.end);
    const historyUrls = windows.flatMap((w) => urls(w.from, w.to));
    const recent: SeriesPoint[] = [];
    const history: SeriesPoint[] = [];
    let cell: { lat: number; lon: number } | null = null;
    for (const [i, u] of recentUrls.entries()) {
      let text: string;
      try {
        text = await (await get(u, base.source)).text();
      } catch (e) {
        // In the first days of January the new year's file does not exist yet: December's days still stand.
        if (i > 0 && [400, 404].includes((e as { status?: number }).status ?? 0)) break;
        throw e;
      }
      const r = parseCpcCsv(text);
      recent.push(...r.points);
      cell = r.cell ?? cell;
    }
    for (const u of historyUrls) history.push(...parseCpcCsv(await (await get(u, base.source)).text()).points);
    return { ...base, unit: what === "tmax" ? "°C" : "mm", recent, history, ...(cell ? { gridCell: cell } : {}), recentUrl: recentUrls.at(-1)!, historyUrls };
  }

  if (q.dataset === "era5-tmax" || q.dataset === "era5-precip") {
    const variable = q.dataset === "era5-tmax" ? "temperature_2m_max" : "precipitation_sum";
    const url = (from: string, to: string) => `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${from}&end_date=${to}&daily=${variable}&models=era5&timezone=auto`;
    const pull = async (u: string) => omSeries((await (await get(u, base.source)).json()) as OmDaily, "daily", variable);
    const recentUrl = url(recentStart, q.end);
    const recent = await pull(recentUrl);
    const history: SeriesPoint[] = [];
    const historyUrls = windows.map((w) => url(w.from, w.to));
    for (const u of historyUrls) history.push(...(await pull(u)));
    return { ...base, unit: variable === "temperature_2m_max" ? "°C" : "mm", recent, history, recentUrl, historyUrls };
  }

  // Sea-surface temperature. ERDDAP is slow per time step, so past years are read every 3rd day.
  const { variable, depth, past, ...grid } = SST_GRID[q.dataset];
  const recentSet = pinned ? past : grid.recent;
  const url = (set: string, from: string, step: number, to: string) => `${set}.json?${variable}%5B(${from}):${step}:(${to})%5D${depth}%5B(${lat})%5D%5B(${lon})%5D`;
  // ERDDAP refuses an end past its last day, so the recent window ends at `(last)` when that is earlier.
  // (A backtest asks no "latest": q.end is already behind the simulated day.)
  const lastRows = pinned ? null : ((await (await get(`${recentSet}.json?time%5B(last)%5D`, base.source)).json()) as { table?: { rows?: string[][] } });
  const last = lastRows ? String(lastRows.table?.rows?.[0]?.[0] ?? "").slice(0, 10) : q.end;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(last)) throw new OverviewError(`${base.source}: no latest date`);
  const to = q.end < last ? q.end : last;
  const recentUrl = url(recentSet, to < recentStart ? to : recentStart, 1, to);
  const json = (await (await get(recentUrl, base.source)).json()) as { table: { columnNames: string[]; rows: (string | number)[][] } };
  const tidy = (pts: SeriesPoint[]) => pts.map((p) => ({ t: p.t, v: p.v === null || p.v < -20 || p.v > 45 ? null : round(p.v, 2) }));
  const cell = (name: string) => Number(json.table.rows[0]?.[json.table.columnNames.indexOf(name)]);
  const historyUrls = windows.map((w) => url(past, w.from, 3, w.to));
  const history: SeriesPoint[] = [];
  for (const u of historyUrls) history.push(...tidy(parseErddapSeries(await (await get(u, base.source)).json(), variable)));
  return { ...base, unit: "°C", recent: tidy(parseErddapSeries(json, variable)), history, gridCell: { lat: cell("latitude"), lon: cell("longitude") }, recentUrl, historyUrls };
}
