// `api/vitals.json` — the planet's vital signs as the landing shows them: one current reading each
// for CO₂, global temperature, El Niño / La Niña, Arctic and Antarctic sea ice, and strong
// earthquakes, with the date the reading is for, how unusual it is against the source's own record,
// and the real series behind the small chart. Open sources only (NOAA, NASA, NSIDC, USGS), no key.
//
// One rule for everything on screen: a number never appears without the date it is for. Each sign
// also says when it counts as overdue (`staleAfterDays`: the source normally has a newer value by
// then), so the page can say "old" by itself when an export, or a source, falls behind. A source
// that fails keeps its last good reading from the cache, marked `cached` with the day it was
// fetched; a sign that was never fetched is `unavailable`, never a made-up number.
//
// Everything above `fetchVitals` is pure and tested offline (test/vitals.test.ts).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { co2Series, dayOfYear, ensoPhase, fetchCo2, fetchGistemp, fetchOni, fetchSeaIce, fetchSeaIceClimatology, oniSeries, type Co2Row, type GistempData, type OniRow, type Pole, type SeaIceClimatologyRow } from "../clients/indicators.js";
import { quakes, type Quake } from "../clients/usgs.js";
import { round, type SeriesPoint } from "../series.js";

export type VitalId = "co2" | "temp" | "enso" | "ice_n" | "ice_s" | "quakes";
export type Pt = { t: string; v: number };

export interface Vital {
  id: VitalId;
  label: string;
  /** The reading as a person reads it ("427.1", "+1.24", "El Niño"). */
  display: string;
  unit: string;
  value: number | null;
  /** The period the reading is for: a day (YYYY-MM-DD) or a month (YYYY-MM). */
  asOf: string;
  /** The same in words ("21 Dec 2026", "Nov 2026", "Sep–Nov 2026"). */
  asOfLabel: string;
  /** How unusual, in one or two plain sentences, computed from the series below. */
  context: string;
  /** Where the reading sits against its reference: used for an arrow, never for a verdict. */
  departure: "above" | "below" | "near" | null;
  /** The small chart: real values, oldest first. */
  series: Pt[];
  /** What the chart shows ("Monthly mean, last 10 years"). */
  seriesLabel: string;
  /** The unit of the chart's values, for a read-out ("ppm", "°C", "quakes"). */
  seriesUnit: string;
  /** A reference band for the same dates (sea ice: the middle 80 % of 1981–2010). */
  band?: { t: string; lo: number; hi: number }[];
  bandLabel?: string;
  /** Draw a horizontal reference line at 0 (anomalies). */
  zero?: boolean;
  chart: "line" | "bars";
  cadence: "daily" | "monthly" | "seasonal";
  /** Days after the end of `asOf` when the source normally has a newer value: past that, the page says "old". */
  staleAfterDays: number;
  source: { name: string; url: string };
  /** The live map layer that shows this sign, if one exists (web/src/site/map/explore.ts). */
  layer?: string;
  fetchedAt: string;
  status: "ok" | "cached";
}

export interface Vitals {
  v: 1;
  generatedAt: string;
  vitals: Vital[];
  /** Signs with no reading at all (never fetched, and nothing cached), with the reason. */
  unavailable: { id: VitalId; label: string; error: string }[];
}

export const VITAL_LABEL: Record<VitalId, string> = {
  co2: "CO₂ in the air",
  temp: "Global temperature",
  enso: "El Niño / La Niña",
  ice_n: "Arctic sea ice",
  ice_s: "Antarctic sea ice",
  quakes: "Earthquakes, magnitude 5+",
};
export const VITAL_ORDER: readonly VitalId[] = ["co2", "temp", "enso", "ice_n", "ice_s", "quakes"];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const dayLabel = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const signed = (v: number, digits = 2) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}`;
const ordinal = (n: number) => (n === 1 ? "" : n === 2 ? "second-" : n === 3 ? "third-" : `${n}th-`);
const valid = (pts: SeriesPoint[]): Pt[] => pts.filter((p): p is Pt => p.v !== null && Number.isFinite(p.v));

/** 1-based rank of `v` among `others` plus itself, from the top (`high`) or the bottom. */
function rank(v: number, others: number[], high: boolean): number {
  return 1 + others.filter((x) => (high ? x > v : x < v)).length;
}

// ---- builders (pure) ---------------------------------------------------------------------------

export type BuiltVital = Omit<Vital, "fetchedAt" | "status">;

export function co2Vital(rows: Co2Row[]): BuiltVital {
  const pts = valid(co2Series(rows));
  const latest = pts.at(-1);
  if (!latest) throw new Error("no CO₂ values");
  const mm = latest.t.slice(5, 7);
  const same = pts.filter((p) => p.t.slice(5, 7) === mm && p.t < latest.t);
  const prior = same.at(-1);
  const first = pts[0]!.t.slice(0, 4);
  const top = rank(latest.v, same.map((p) => p.v), true) === 1;
  const yoy = prior && Number(latest.t.slice(0, 4)) - Number(prior.t.slice(0, 4)) === 1 ? round(latest.v - prior.v, 2) : null;
  return {
    id: "co2",
    label: VITAL_LABEL.co2,
    display: latest.v.toFixed(1),
    unit: "ppm",
    value: latest.v,
    asOf: latest.t,
    asOfLabel: monthLabel(latest.t),
    context: `${yoy !== null ? `${signed(yoy, 1)} ppm on ${monthLabel(prior!.t)}. ` : ""}${top ? `The highest ${MONTH_NAMES[Number(mm) - 1]} since measurements began in ${first}.` : `Measured at Mauna Loa since ${first}.`}`,
    departure: yoy === null ? null : yoy > 0 ? "above" : yoy < 0 ? "below" : "near",
    series: pts.slice(-120),
    seriesLabel: "Monthly mean, last 10 years",
    seriesUnit: "ppm",
    chart: "line",
    cadence: "monthly",
    staleAfterDays: 50, // a month's mean is out in the first days of the next month
    source: { name: "NOAA Global Monitoring Laboratory, Mauna Loa", url: "https://gml.noaa.gov/ccgg/trends/" },
  };
}

export function tempVital(data: GistempData): BuiltVital {
  const monthly = valid(data.monthly);
  const latest = monthly.at(-1);
  if (!latest) throw new Error("no temperature values");
  const mm = latest.t.slice(5, 7);
  const same = monthly.filter((p) => p.t.slice(5, 7) === mm && p.t < latest.t).map((p) => p.v);
  const r = rank(latest.v, same, true);
  const first = monthly[0]!.t.slice(0, 4);
  // The line is this same month in every year, so it ends on the figure shown above it and is the
  // series the "warmest since" sentence ranks. (It was the yearly means, which end a year earlier and
  // lower: a reader took the last point for the figure.)
  const month = MONTH_NAMES[Number(mm) - 1];
  const sameMonth = monthly.filter((p) => p.t.slice(5, 7) === mm).map((p) => ({ t: p.t.slice(0, 4), v: p.v }));
  return {
    id: "temp",
    label: VITAL_LABEL.temp,
    display: signed(latest.v),
    unit: "°C",
    value: latest.v,
    asOf: latest.t,
    asOfLabel: monthLabel(latest.t),
    context: `Against the 1951–1980 average. The ${ordinal(r)}warmest ${month} since ${first}.`,
    departure: latest.v > 0.05 ? "above" : latest.v < -0.05 ? "below" : "near",
    series: sameMonth,
    seriesLabel: `Every ${month}, ${sameMonth[0]?.t ?? first}–${sameMonth.at(-1)?.t ?? ""}`,
    seriesUnit: "°C",
    zero: true,
    chart: "line",
    cadence: "monthly",
    staleAfterDays: 60, // NASA publishes a month around the middle of the next one
    source: { name: "NASA GISTEMP v4", url: "https://data.giss.nasa.gov/gistemp/" },
  };
}

const SEASON_MONTHS: Record<string, string> = { DJF: "Dec–Feb", JFM: "Jan–Mar", FMA: "Feb–Apr", MAM: "Mar–May", AMJ: "Apr–Jun", MJJ: "May–Jul", JJA: "Jun–Aug", JAS: "Jul–Sep", ASO: "Aug–Oct", SON: "Sep–Nov", OND: "Oct–Dec", NDJ: "Nov–Jan" };

export function ensoVital(rows: OniRow[]): BuiltVital {
  const p = ensoPhase(rows);
  const pts = valid(oniSeries(rows));
  const latest = pts.at(-1);
  if (!latest) throw new Error("no ONI values");
  const declared = p.meetsEventDefinition ? p.phase : "Neutral";
  const forming = !p.meetsEventDefinition && p.phase !== "Neutral";
  const side = p.phase === "El Niño" ? "at or above +0.5" : "at or below −0.5";
  const words =
    declared !== "Neutral"
      ? `${declared}: ${p.consecutiveSeasons} three-month seasons in a row ${side} °C (NOAA asks for five).`
      : forming
        ? `${p.consecutiveSeasons} season${p.consecutiveSeasons === 1 ? "" : "s"} ${side} °C so far; NOAA calls it ${p.phase} after five in a row.`
        : "The tropical Pacific is within 0.5 °C of normal.";
  return {
    id: "enso",
    label: VITAL_LABEL.enso,
    display: forming ? `${p.phase} conditions` : declared,
    unit: `${signed(p.latest.anom, 1)} °C`,
    value: p.latest.anom,
    asOf: latest.t,
    asOfLabel: `${SEASON_MONTHS[p.latest.season] ?? p.latest.season} ${p.latest.year}`,
    context: `${words} The number is the sea surface in the central Pacific against normal.`,
    departure: p.latest.anom >= 0.5 ? "above" : p.latest.anom <= -0.5 ? "below" : "near",
    series: pts.slice(-180),
    seriesLabel: "Three-month means, each named by its middle month, last 15 years",
    seriesUnit: "°C",
    zero: true,
    chart: "line",
    cadence: "seasonal",
    staleAfterDays: 75, // a season's value is out about ten days after it ends; `asOf` is its middle month
    source: { name: "NOAA Climate Prediction Center, Oceanic Niño Index", url: "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/ensostuff/ONI_v5.php" },
    layer: "cl-sst",
  };
}

export function seaIceVital(pole: Pole, daily: SeriesPoint[], clim: SeaIceClimatologyRow[]): BuiltVital {
  const pts = valid(daily);
  const latest = pts.at(-1);
  if (!latest) throw new Error("no sea-ice values");
  const id: VitalId = pole === "north" ? "ice_n" : "ice_s";
  const md = latest.t.slice(5);
  const year = latest.t.slice(0, 4);
  // The same calendar day in each earlier year. The early record has a value every other day:
  // such a year gives its closest earlier day, at most two days back.
  const sameDay = new Map<string, Pt>();
  for (const p of pts) {
    const y = p.t.slice(0, 4);
    if (y >= year) break;
    if (p.t.slice(5) <= md) sameDay.set(y, p);
  }
  const target = dayOfYear(latest.t);
  const others = [...sameDay.values()].filter((p) => target - dayOfYear(p.t) <= 2).map((p) => p.v);
  const r = rank(latest.v, others, false);
  const byDoy = new Map(clim.map((c) => [c.doy, c]));
  const c = byDoy.get(target);
  const anom = c && Number.isFinite(c.average) ? round(latest.v - c.average, 2) : null;
  const firstYear = pts[0]!.t.slice(0, 4);
  const year365 = pts.slice(-365);
  const band = year365.flatMap((p) => {
    const row = byDoy.get(dayOfYear(p.t));
    return row && Number.isFinite(row.p10) && Number.isFinite(row.p90) ? [{ t: p.t, lo: row.p10, hi: row.p90 }] : [];
  });
  const place = c && Number.isFinite(c.p10) && Number.isFinite(c.p90) ? (latest.v < c.p10 ? "below" : latest.v > c.p90 ? "above" : "near") : null;
  const parts = [
    anom !== null ? `${Math.abs(anom).toFixed(2)} million km² ${anom < 0 ? "below" : "above"} the 1981–2010 average for the date.` : "",
    others.length >= 20 ? `The ${ordinal(r)}lowest for this day since ${firstYear}.` : "",
  ];
  return {
    id,
    label: VITAL_LABEL[id],
    display: latest.v.toFixed(2),
    unit: "million km²",
    value: latest.v,
    asOf: latest.t,
    asOfLabel: dayLabel(latest.t),
    context: parts.filter(Boolean).join(" "),
    departure: place,
    series: year365,
    seriesLabel: "Daily extent, last 12 months",
    seriesUnit: "million km²",
    ...(band.length ? { band, bandLabel: "usual range for the date (middle 80 % of 1981–2010)" } : {}),
    chart: "line",
    cadence: "daily",
    staleAfterDays: 5,
    source: { name: "NSIDC Sea Ice Index", url: "https://nsidc.org/sea-ice-today" },
    layer: "cl-ice",
  };
}

export function quakeVital(list: Quake[], now: Date): BuiltVital {
  const dayMs = 86_400_000;
  const end = now.getTime();
  const days: Pt[] = [];
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 29 * dayMs;
  for (let i = 0; i < 30; i++) days.push({ t: new Date(start + i * dayMs).toISOString().slice(0, 10), v: 0 });
  const byDay = new Map(days.map((d) => [d.t, d]));
  for (const q of list) {
    const d = byDay.get(q.time.slice(0, 10));
    if (d) d.v += 1;
  }
  const week = list.filter((q) => {
    const t = Date.parse(q.time);
    return t <= end && end - t <= 7 * dayMs;
  });
  const top = week.reduce<Quake | null>((a, b) => ((b.mag ?? 0) > (a?.mag ?? 0) ? b : a), null);
  const today = now.toISOString().slice(0, 10);
  return {
    id: "quakes",
    label: VITAL_LABEL.quakes,
    display: String(week.length),
    unit: "in 7 days",
    value: week.length,
    asOf: today,
    asOfLabel: dayLabel(today),
    context: top && top.mag !== null ? `The strongest: magnitude ${top.mag.toFixed(1)}, ${top.place || "place not named"}, ${dayLabel(top.time.slice(0, 10))}. Recent counts can still change as records are reviewed.` : "None of magnitude 5 or more in the last 7 days.",
    departure: null,
    series: days,
    seriesLabel: "Magnitude 5+ per day, last 30 days",
    seriesUnit: "quakes",
    chart: "bars",
    cadence: "daily",
    staleAfterDays: 2,
    source: { name: "USGS earthquake catalogue", url: "https://earthquake.usgs.gov/earthquakes/map/" },
    layer: "eq-week",
  };
}

// ---- staleness (the page re-checks this against the reader's clock) -------------------------------

/** The last day `asOf` covers: the day itself, or the last day of the month. */
export function periodEnd(asOf: string): number {
  if (asOf.length >= 10) return Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`);
  return Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)), 0);
}
/** Whole days from the end of the reading's period to `now`. */
export const ageDays = (asOf: string, now: number) => Math.max(0, Math.floor((now - periodEnd(asOf)) / 86_400_000));
export const isStale = (v: Pick<Vital, "asOf" | "staleAfterDays">, now: number) => ageDays(v.asOf, now) > v.staleAfterDays;

// ---- fetch + cache -------------------------------------------------------------------------------

function readCache(path: string | undefined): Vital[] {
  if (!path || !existsSync(path)) return [];
  try {
    const j = JSON.parse(readFileSync(path, "utf8")) as Vitals;
    return j.v === 1 && Array.isArray(j.vitals) ? j.vitals : [];
  } catch {
    return [];
  }
}

/** Pure: today's readings over the cache. A failed sign keeps its cached reading, marked so. */
export function mergeVitals(fresh: Partial<Record<VitalId, BuiltVital | Error>>, cached: readonly Vital[], now: Date): Vitals {
  const at = now.toISOString();
  const vitals: Vital[] = [];
  const unavailable: Vitals["unavailable"] = [];
  for (const id of VITAL_ORDER) {
    const f = fresh[id];
    const old = cached.find((c) => c.id === id);
    if (f && !(f instanceof Error)) vitals.push({ ...f, fetchedAt: at, status: "ok" });
    else if (old) vitals.push({ ...old, status: "cached" });
    else unavailable.push({ id, label: VITAL_LABEL[id], error: f instanceof Error ? f.message.slice(0, 160) : "not fetched" });
  }
  return { v: 1, generatedAt: at, vitals, unavailable };
}

/**
 * Fetch every sign in parallel (each source on its own: one failing costs only its own sign), merge
 * over the cache and write the cache back. `mode: "cache"` reads the cache only; "off" returns null.
 */
export async function fetchVitals(opts: { mode: "auto" | "cache" | "off"; cachePath?: string; timeoutMs?: number; now?: Date; log?: (s: string) => void }): Promise<Vitals | null> {
  if (opts.mode === "off") return null;
  const now = opts.now ?? new Date();
  const cached = readCache(opts.cachePath);
  if (opts.mode === "cache") return cached.length ? mergeVitals({}, cached, now) : null;
  const ms = opts.timeoutMs ?? 30_000;
  const limit = <T>(p: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    const t = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(`timed out after ${ms} ms`)), ms)));
    return Promise.race([p, t]).finally(() => clearTimeout(timer));
  };
  const monthAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const ice = async (pole: Pole) => {
    const [daily, clim] = await Promise.all([fetchSeaIce(pole), fetchSeaIceClimatology(pole)]);
    return seaIceVital(pole, daily, clim);
  };
  const jobs: [VitalId, () => Promise<BuiltVital>][] = [
    ["co2", async () => co2Vital(await fetchCo2())],
    ["temp", async () => tempVital(await fetchGistemp())],
    ["enso", async () => ensoVital(await fetchOni())],
    ["ice_n", () => ice("north")],
    ["ice_s", () => ice("south")],
    ["quakes", async () => quakeVital(await quakes({ start: monthAgo, minMagnitude: 5, limit: 2000 }), now)],
  ];
  const settled = await Promise.allSettled(jobs.map(([, run]) => limit(run())));
  const fresh: Partial<Record<VitalId, BuiltVital | Error>> = {};
  settled.forEach((r, i) => {
    const id = jobs[i]![0];
    if (r.status === "fulfilled") fresh[id] = r.value;
    else {
      const err = r.reason instanceof Error ? r.reason : new Error(String(r.reason));
      fresh[id] = err;
      opts.log?.(`  vital signs: ${VITAL_LABEL[id]} not refreshed (${err.message.slice(0, 120)})`);
    }
  });
  const out = mergeVitals(fresh, cached, now);
  if (opts.cachePath && out.vitals.length) {
    try {
      mkdirSync(dirname(opts.cachePath), { recursive: true });
      writeFileSync(opts.cachePath, JSON.stringify(out));
    } catch {
      /* the cache is best-effort */
    }
  }
  return out;
}
