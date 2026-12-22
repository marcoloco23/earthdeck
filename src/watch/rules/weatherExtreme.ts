// weather_extreme@2.0 — three weather hazards at a watched city or region. A case means "unusual for
// this place at this time of year", and a second, separately made dataset has to show the same
// thing on the same days. One rule (so one finding per AOI at a time); `hazards` picks which are
// evaluated, and when several trip at once the most severe leads and the others ride along as notes.
//
//   heat    primary: thermometer readings (NOAA CPC daily high). ≥ minDays (2) days in a row hotter
//           than every same-season day (±7) of the last `years` (10), and over hotC, the place's
//           own hot-day line, so a warm winter day is no heatwave.
//           confirm: ERA5 reanalysis puts as many of those days in the top 5% of its own same season.
//   rain    primary: rain gauges (NOAA CPC daily total). A day ≥ mm and wetter than every same-season
//           day (±15) of the last `years`.
//           confirm: ERA5 has a day in the top 2% of its own same season within a day of it.
//   cyclone primary: an NHC/CPHC (or GDACS, outside NHC's basins) storm whose current or forecast
//           peak category ≥ minCategory and whose forecast cone touches the AOI.
//           confirm: ECMWF's own model has a deep low with strong winds at the advisory's position.
//           The case is a forecast: it is valid for forecastDays after the newest advisory, then
//           closed with what the storm did (its recorded track).
//
// Version 1.0 compared a forecast model with another dataset's normal (so the same cities tripped
// again and again), let any later hot or wet day confirm an earlier one, and took NASA EONET, which
// republishes the forecast centres' advisories, as a storm's second source.
//
// Tier 0: a natural hazard names no party. Heat and rain read the AOI's centre point.

import type { SeasonalQuery, SeasonalResult } from "../../clients/seasonal.js";
import { sameSeason } from "../../clients/seasonal.js";
import type { ModelLow, StormTrack } from "../../clients/storms.js";
import { PUBLIC_STATUSES, type Evidence, type Finding, type Geometry } from "../../ledger/schema.js";
import { round } from "../../series.js";
import { addDays, bboxCenter } from "../../util.js";
import { present, quantile, queries, refetch, trailingRun } from "./indicatorThreshold.js";
import { bboxPolygon, dayStart, defineRule, num, type Candidate, type CaseReview, type Confirmation, type RuleContext } from "./types.js";

const VERSION = "2.0";

export const HAZARD_CODE = { heat: 1, cyclone: 2, rain: 3 } as const;
type Hazard = keyof typeof HAZARD_CODE;
/** Lead-hazard order when several trip in one sweep. */
const SEVERITY: Hazard[] = ["cyclone", "heat", "rain"];

interface StormOut {
  id: string;
  name: string;
  source: string;
  basin: string;
  classification: string;
  maxWindKt: number | null;
  windBasis?: "now" | "strongest";
  category: number | null;
  peakCategory: number | null;
  position: { lat: number; lon: number } | null;
  advisory: { number: string | null; issued: string | null; url: string | null };
  cone: Geometry | null;
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ordinal = (n: number) => ORDINALS[n - 1] ?? `${n}th`;
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

type P = Record<string, unknown>;

function hazardsOf(p: P): Hazard[] {
  const raw = Array.isArray(p.hazards) ? p.hazards : [p.hazards];
  const hs = raw.filter((h): h is Hazard => typeof h === "string" && h in HAZARD_CODE);
  return hs.length ? hs : ["heat", "rain"];
}

/** RFC 3339 with whole seconds and Z (the ledger's contract). */
function rfc3339(s: string | null | undefined, fallback: string): string {
  const ms = s ? Date.parse(s) : NaN;
  return (Number.isFinite(ms) ? new Date(ms) : new Date(fallback)).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** The point heat and rain are read at: params.lat/lon where the city centre falls in a sea cell, else the AOI's centre. */
function place(ctx: RuleContext, p: P): { lat: number; lon: number } {
  const [lon, lat] = bboxCenter(ctx.aoi.bbox);
  return { lat: num(p.lat, round(lat, 4)), lon: num(p.lon, round(lon, 4)) };
}

const ageDays = (ctx: RuleContext, at: string) => (Date.parse(ctx.now) - Date.parse(at)) / 86_400_000;
const seasonal = (ctx: RuleContext, q: SeasonalQuery) => ctx.call("seasonal_history", { ...q }) as Promise<SeasonalResult>;
const method = (hazard: Hazard, params: P): Evidence["method"] => ({ name: "weather_extreme", version: VERSION, params: { hazard, ...params } });

// ---- heat --------------------------------------------------------------------------------

const HEAT_HALF_DAYS = 7;
const HEAT_RECENT_DAYS = 10;
/** Fewest same-season days a comparison may rest on, as a share of a full record. */
const MIN_SHARE = 0.8;
const enough = (n: number, q: SeasonalQuery) => n >= MIN_SHARE * q.years * (2 * q.halfDays + 1);

async function heatCandidate(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const pt = place(ctx, p);
  const minDays = Math.max(1, num(p.minDays, 2));
  const hotC = num(p.hotC, 35);
  const q: SeasonalQuery = { dataset: "cpc-tmax", ...pt, end: addDays(ctx.now.slice(0, 10), -1), recentDays: HEAT_RECENT_DAYS, years: num(p.years, 10), halfDays: HEAT_HALF_DAYS };
  // One cheap call first: most days are not hot for the place at all.
  const gate = present((await seasonal(ctx, { ...q, years: 0 })).recent);
  if (!gate.length) throw new Error(`heat: no station-grid value at ${pt.lat}, ${pt.lon} in the last ${HEAT_RECENT_DAYS} days`);
  if (trailingRun(gate, (d) => d.v >= hotC).length < minDays) return null;

  const r = await seasonal(ctx, q);
  const days = present(r.recent).flatMap(({ t, v }) => {
    const ref = sameSeason(r.history, t, q.halfDays, q.years);
    return enough(ref.length, q) ? [{ t, v, high: ref.reduce((a, b) => (b.v > a.v ? b : a)), normal: round(ref.reduce((a, b) => a + b.v, 0) / ref.length, 1) }] : [];
  });
  const latest = days.at(-1);
  if (!latest) throw new Error("heat: too few same-season days in earlier years");
  const run = trailingRun(days, (d) => d.v >= hotC && d.v > d.high.v);
  if (run.length < minDays) return null;
  const anomaly = round(latest.v - latest.normal, 1);
  const highYear = Number(latest.high.t.slice(0, 4));
  const values = { hazardCode: HAZARD_CODE.heat, tmaxC: latest.v, anomalyC: anomaly, normalC: latest.normal, seasonHighC: latest.high.v, seasonHighYear: highYear, runDays: run.length, yearsCompared: q.years, hotC };
  const observedAt = dayStart(latest.t);
  return {
    title: `Heatwave in ${ctx.aoi.name}: ${fmt(latest.v)} °C, ${fmt(anomaly)} °C above normal, ${ordinal(run.length)} day`,
    summary:
      `Weather stations around ${ctx.aoi.name} put the day's high at ${fmt(latest.v)} °C on ${latest.t}. In the same two weeks of the last ${q.years} years no day passed ${fmt(latest.high.v)} °C (${highYear}); the usual high is ${fmt(latest.normal)} °C. ` +
      `It was day ${run.length} in a row hotter than any same-season day of those years. The ERA5 climate record has to show the same days as exceptional before the case is confirmed.`,
    observedAt,
    evidence: [
      {
        id: `cpc-tmax-${ctx.aoi.id}-${latest.t}`,
        kind: "series",
        source: "noaa-cpc-stations",
        collection: "cpc-global-unified-temperature",
        datetime: observedAt,
        href: r.recentUrl,
        ...refetch(ctx, r, q),
        method: method("heat", { hotC, minDays, ...pt, ...queries(r, q) }),
        summary: `Daily high ${run.map((d) => `${d.t} ${fmt(d.v)} °C (same-season record ${fmt(d.high.v)}, ${d.high.t.slice(0, 4)})`).join(", ")}; 0.5° cell ${r.gridCell?.lat}, ${r.gridCell?.lon}.`.slice(0, 2000),
        values,
      },
    ],
    values,
  };
}

async function confirmHeat(ctx: RuleContext, c: Pick<Candidate, "observedAt" | "values">, p: P): Promise<Confirmation | null> {
  const last = c.observedAt.slice(0, 10);
  const minDays = Math.max(1, num(p.minDays, 2));
  const first = addDays(last, -(num(c.values.runDays, minDays) - 1));
  // A day either side: the station day and the model day do not start at the same hour.
  const from = addDays(first, -1);
  const to = addDays(last, 1);
  if (to >= ctx.now.slice(0, 10)) return null;
  const recentDays = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const q: SeasonalQuery = { dataset: "era5-tmax", ...place(ctx, p), end: to, recentDays, years: num(p.years, 10), halfDays: HEAT_HALF_DAYS };
  if (present((await seasonal(ctx, { ...q, years: 0 })).recent).length < recentDays) return null; // ERA5 runs about six days behind
  const r = await seasonal(ctx, q);
  const hot = present(r.recent).flatMap(({ t, v }) => {
    const ref = sameSeason(r.history, t, q.halfDays, q.years).map((x) => x.v);
    const line = enough(ref.length, q) ? round(quantile(ref, 0.95), 1) : Infinity;
    return v >= line ? [{ t, v, line }] : [];
  });
  if (hot.length < minDays) return null;
  const peak = hot.reduce((a, b) => (b.v > a.v ? b : a));
  return {
    independence: "provider",
    signal: {
      id: `era5-tmax-${ctx.aoi.id}-${from}..${to}`,
      kind: "series",
      source: "ecmwf-era5",
      collection: "reanalysis-era5-single-levels",
      datetime: dayStart(peak.t),
      href: r.recentUrl,
      ...refetch(ctx, r, q),
      method: method("heat", { ...queries(r, q), percentile: 95 }),
      summary: `ERA5 (0.25° reanalysis) also ran exceptionally hot on these days: ${hot.map((d) => `${d.t} ${fmt(d.v)} °C (line ${fmt(d.line)})`).join(", ")}; line = 95th percentile of its own same-season days over ${q.years} years.`.slice(0, 2000),
      values: { era5HotDays: hot.length, era5PeakTmaxC: peak.v, era5LineC: peak.line },
    },
  };
}

// ---- rain --------------------------------------------------------------------------------

const RAIN_HALF_DAYS = 15;
const RAIN_RECENT_DAYS = 3;

async function rainCandidate(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const pt = place(ctx, p);
  const mm = num(p.mm, 80);
  const q: SeasonalQuery = { dataset: "cpc-precip", ...pt, end: addDays(ctx.now.slice(0, 10), -1), recentDays: RAIN_RECENT_DAYS, years: num(p.years, 10), halfDays: RAIN_HALF_DAYS };
  const gate = present((await seasonal(ctx, { ...q, years: 0 })).recent);
  if (!gate.length) throw new Error(`rain: no rain-gauge grid value at ${pt.lat}, ${pt.lon} in the last ${RAIN_RECENT_DAYS} days`);
  const wettest = gate.reduce((a, b) => (b.v > a.v ? b : a));
  if (wettest.v < mm) return null;

  const r = await seasonal(ctx, q);
  const ref = sameSeason(r.history, wettest.t, q.halfDays, q.years);
  if (!enough(ref.length, q)) throw new Error("rain: too few same-season days in earlier years");
  const high = ref.reduce((a, b) => (b.v > a.v ? b : a));
  if (wettest.v <= high.v) return null;
  const highYear = Number(high.t.slice(0, 4));
  const values = { hazardCode: HAZARD_CODE.rain, precipMm: wettest.v, thresholdMm: mm, seasonHighMm: high.v, seasonHighYear: highYear, yearsCompared: q.years };
  const observedAt = dayStart(wettest.t);
  return {
    title: `Extreme rain in ${ctx.aoi.name}: ${fmt(wettest.v)} mm in one day`,
    summary:
      `Rain gauges around ${ctx.aoi.name} put the day's rain at ${fmt(wettest.v)} mm on ${wettest.t}, averaged over a cell about 50 km wide. In the same month of the last ${q.years} years the wettest day had ${fmt(high.v)} mm (${highYear}). ` +
      `The ERA5 climate record has to show an exceptionally wet day too before the case is confirmed.`,
    observedAt,
    evidence: [
      {
        id: `cpc-precip-${ctx.aoi.id}-${wettest.t}`,
        kind: "series",
        source: "noaa-cpc-gauges",
        collection: "cpc-global-unified-gauge-based-precipitation",
        datetime: observedAt,
        href: r.recentUrl,
        ...refetch(ctx, r, q),
        method: method("rain", { mm, ...pt, ...queries(r, q) }),
        summary: `Daily rain ${gate.map((d) => `${d.t} ${fmt(d.v)} mm`).join(", ")}; wettest same-season day (±${q.halfDays} days) of ${q.years} earlier years ${fmt(high.v)} mm on ${high.t}; 0.5° cell ${r.gridCell?.lat}, ${r.gridCell?.lon}.`,
        values,
      },
    ],
    values,
  };
}

async function confirmRain(ctx: RuleContext, c: Pick<Candidate, "observedAt">, p: P): Promise<Confirmation | null> {
  const day = c.observedAt.slice(0, 10);
  const to = addDays(day, 1);
  if (to >= ctx.now.slice(0, 10)) return null;
  const q: SeasonalQuery = { dataset: "era5-precip", ...place(ctx, p), end: to, recentDays: 3, years: num(p.years, 10), halfDays: RAIN_HALF_DAYS };
  if (present((await seasonal(ctx, { ...q, years: 0 })).recent).length < 3) return null;
  const r = await seasonal(ctx, q);
  const wettest = present(r.recent).reduce((a, b) => (b.v > a.v ? b : a));
  const ref = sameSeason(r.history, wettest.t, q.halfDays, q.years).map((x) => x.v);
  if (!enough(ref.length, q)) return null;
  const line = round(quantile(ref, 0.98), 1);
  if (wettest.v < line || wettest.v < ERA5_RAIN_MM) return null;
  return {
    independence: "provider",
    signal: {
      id: `era5-precip-${ctx.aoi.id}-${wettest.t}`,
      kind: "series",
      source: "ecmwf-era5",
      collection: "reanalysis-era5-single-levels",
      datetime: dayStart(wettest.t),
      href: r.recentUrl,
      ...refetch(ctx, r, q),
      method: method("rain", { ...queries(r, q), percentile: 98 }),
      summary: `ERA5 (0.25° reanalysis) has ${fmt(wettest.v)} mm on ${wettest.t}, in the top 2% of its own same-season days over ${q.years} years (line ${fmt(line)} mm).`,
      values: { era5PrecipMm: wettest.v, era5LineMm: line },
    },
  };
}
/** In a dry season the top 2% can be a drizzle; ERA5 must still show real rain. */
const ERA5_RAIN_MM = 20;

// ---- cyclone -----------------------------------------------------------------------------

/** Plain-language storm noun: hurricane (Atlantic/E+C Pacific), typhoon (NW Pacific), cyclone elsewhere. */
export function stormNoun(s: Pick<StormOut, "basin" | "position" | "category" | "classification">): string {
  const cat = Math.max(s.category ?? 0, 0);
  if (cat < 1) return /TD|depression/i.test(s.classification) ? "Tropical depression" : "Tropical storm";
  if (["AL", "EP", "CP"].includes(s.basin)) return "Hurricane";
  const lon = s.position?.lon;
  const lat = s.position?.lat ?? 0;
  if (lon != null && lat > 0 && lon >= 100) return "Typhoon";
  if (lon != null && lon < -30) return "Hurricane";
  return "Cyclone";
}

function validGeometry(g: Geometry | null): g is Geometry {
  if (!g) return false;
  if (g.type === "Polygon") return (g.coordinates[0]?.length ?? 0) >= 4;
  if (g.type === "MultiPolygon") return g.coordinates.length > 0 && g.coordinates.every((p) => (p[0]?.length ?? 0) >= 4);
  return false;
}

const LOW_HPA = 1005;
const LOW_WIND_KT = 25;
const MAX_ADVISORY_DAYS = 2;
const STORM_BOX = (ctx: RuleContext, minCategory: number) => ({ bbox: ctx.aoi.bbox, minCategory, eonet: false });

/** Last moment a storm case can still speak about the future: forecastDays after its newest advisory. */
export function stormValidUntil(f: Pick<Finding, "evidence" | "observedAt">, forecastDays: number): string {
  const newest = f.evidence.filter((e) => e.method.name === "storms").map((e) => e.datetime).reduce((a, b) => (a > b ? a : b), f.observedAt);
  return rfc3339(new Date(Date.parse(newest) + forecastDays * 86_400_000).toISOString(), newest);
}

async function cycloneCandidate(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const minCategory = num(p.minCategory, 1);
  const args = STORM_BOX(ctx, minCategory);
  const r = (await ctx.call("storms", args)) as { storms: StormOut[] };
  // GDACS keeps ended storms listed for days: an old advisory forecasts nothing any more.
  const storms = (r.storms ?? []).filter((s) => Math.max(s.category ?? 0, s.peakCategory ?? 0) >= minCategory && !(s.advisory.issued && ageDays(ctx, s.advisory.issued) > MAX_ADVISORY_DAYS));
  if (storms.length === 0) return null;
  const s = [...storms].sort((a, b) => (b.peakCategory ?? 0) - (a.peakCategory ?? 0) || (b.maxWindKt ?? 0) - (a.maxWindKt ?? 0))[0]!;
  // GDACS states only the storm's strongest wind, reached or forecast: never call that its wind now.
  const strongest = s.windBasis === "strongest";
  const noun = stormNoun(strongest ? { ...s, category: /hurricane|typhoon/i.test(s.classification) ? 1 : 0 } : s);
  const cat = s.category ?? 0;
  const peak = s.peakCategory ?? cat;
  const catText = strongest ? `category ${peak} at its strongest` : cat >= 1 ? `category ${cat}` : noun.toLowerCase();
  const peakText = !strongest && peak > cat ? `, forecast to reach category ${peak}` : "";
  const windText = strongest ? `winds of ${s.maxWindKt ?? "?"} knots at its strongest, reached or forecast` : `winds of ${s.maxWindKt ?? "?"} knots`;
  const observedAt = rfc3339(s.advisory.issued, ctx.now);
  const validUntil = rfc3339(new Date(Date.parse(observedAt) + num(p.forecastDays, 5) * 86_400_000).toISOString(), ctx.now);
  const values: Record<string, number> = { hazardCode: HAZARD_CODE.cyclone, ...(strongest ? {} : { category: cat }), peakCategory: peak };
  if (s.maxWindKt != null) values[strongest ? "strongestWindKt" : "maxWindKt"] = s.maxWindKt;
  if (s.position) Object.assign(values, { stormLat: round(s.position.lat, 2), stormLon: round(s.position.lon, 2) });
  return {
    title: `${noun} ${s.name} (${catText}${peakText}): forecast cone over ${ctx.aoi.name}`,
    summary:
      `${noun} ${s.name}, with ${windText} (${catText}${peakText}), has a forecast cone touching ${ctx.aoi.name} ` +
      `(${s.source === "noaa-nhc" ? "NHC/CPHC" : "GDACS"} advisory ${s.advisory.number ?? "?"}, ${observedAt}). The cone is the likely ` +
      `path of the centre, not a landfall forecast or the extent of impacts. The forecast runs out on ${validUntil.slice(0, 10)} unless a newer advisory extends it; the case is then closed with what the storm did.` +
      (storms.length > 1 ? ` ${storms.length - 1} other qualifying storm(s) also touch the region.` : ""),
    observedAt,
    evidence: [
      {
        id: `${s.id}@adv-${s.advisory.number ?? "na"}`,
        kind: "record",
        source: s.source,
        collection: s.source === "noaa-nhc" ? "nhc-tropical-weather-summary" : "gdacs-tc",
        datetime: observedAt,
        ...(s.advisory.url ? { href: s.advisory.url } : {}),
        method: { name: "storms", version: VERSION, params: { ...args, stormId: s.id, stormName: s.name } },
        query: { tool: "storms", args, recordsPath: "storms" },
        asOf: ctx.now,
        validUntil,
        summary: `${s.name}: ${s.classification}, ${windText}, at ${s.position ? `${s.position.lat}, ${s.position.lon}` : "?"}; forecast-peak category ${peak}; cone intersects the AOI. Valid until ${validUntil}.`,
        values,
      },
    ],
    values,
    geometry: validGeometry(s.cone) ? s.cone : bboxPolygon(ctx.aoi.bbox),
    notes: storms.slice(1, 4).map((o) => `Also touching: ${o.name} (${o.classification}, ${o.maxWindKt ?? "?"} kt)`),
  };
}

async function confirmCyclone(ctx: RuleContext, c: Pick<Candidate, "observedAt" | "values">, p: P): Promise<Confirmation | null> {
  const { stormLat: lat, stormLon: lon } = c.values;
  if (lat === undefined || lon === undefined || ageDays(ctx, c.observedAt) > num(p.forecastDays, 5)) return null;
  const args = { lat, lon, at: c.observedAt };
  const m = (await ctx.call("model_low", args)) as ModelLow;
  if (m.minPressureHpa > LOW_HPA || m.maxWindKt < LOW_WIND_KT) return null;
  return {
    independence: "provider",
    signal: {
      id: `ecmwf-low-${ctx.aoi.id}-${m.t}`,
      kind: "record",
      source: "ecmwf-ifs",
      collection: "ifs-0.25",
      datetime: m.t,
      href: m.url,
      query: { tool: "model_low", args, valuePaths: { lowPressureHpa: "minPressureHpa", modelWindKt: "maxWindKt" } },
      asOf: ctx.now,
      method: { name: "model_low", version: VERSION, params: { ...args, maxPressureHpa: LOW_HPA, minWindKt: LOW_WIND_KT, radiusDeg: 1.5 } },
      summary: `ECMWF's global model has a storm in the same place: ${m.minPressureHpa} hPa at ${m.at.lat}, ${m.at.lon} and winds up to ${m.maxWindKt} kt within 1.5° of the advisory's position (a coarse model shows weaker winds than the storm has).`,
      values: { lowPressureHpa: m.minPressureHpa, modelWindKt: m.maxWindKt },
    },
  };
}

const plainDay = (t: string) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Pure: what a storm did, measured against the watched box. */
export function stormOutcome(track: StormTrack, [w, s, e, n]: readonly [number, number, number, number]) {
  const inside = track.points.filter((p) => p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n);
  const top = (pts: StormTrack["points"]) => Math.max(0, ...pts.map((p) => p.windKt ?? 0));
  const last = track.points.at(-1)!;
  const text = inside.length
    ? `the storm's centre was inside the watched area ${inside[0]!.t.slice(0, 10) === inside.at(-1)!.t.slice(0, 10) ? `on ${plainDay(inside[0]!.t)}` : `from ${plainDay(inside[0]!.t)} to ${plainDay(inside.at(-1)!.t)}`}, with winds of up to ${top(inside)} knots there. It was last tracked on ${plainDay(last.t)}.`
    : `the storm's centre never entered the watched area. Its winds peaked at ${top(track.points)} knots and it was last tracked on ${plainDay(last.t)}.`;
  return { text, last, values: { outcomeInside: inside.length ? 1 : 0, outcomeInsideWindKt: top(inside), outcomePeakWindKt: top(track.points) } };
}

async function reviewCyclone(ctx: RuleContext, f: Finding, p: P): Promise<CaseReview | null> {
  const isPublic = PUBLIC_STATUSES.includes(f.status);
  const until = stormValidUntil(f, num(p.forecastDays, 5));
  if (ctx.now <= until) return null;
  const first = f.evidence.find((e) => e.method.name === "storms");
  const name = /(?:Tropical depression|Tropical storm|Hurricane|Typhoon|Cyclone) (.+?) \(/.exec(f.title)?.[1];
  const at = first?.values;
  const near = at?.stormLat !== undefined && at.stormLon !== undefined ? { lat: at.stormLat, lon: at.stormLon, t: first!.datetime } : undefined;
  const args = { ...(name ? { name } : {}), ...(near ? { near } : {}), from: addDays(f.observedAt.slice(0, 10), -10), to: addDays(until.slice(0, 10), 10) };
  const { track } = (await ctx.call("storm_track", args)) as { track: StormTrack | null };
  const ranOut = `The last forecast in this case ran out on ${plainDay(until)}.`;
  const to = isPublic ? "resolved" : "expired";
  if (!track?.points.length) return { to, reason: `${ranOut} No recorded track of the storm was found, so what happened is not known here.` };
  const o = stormOutcome(track, ctx.aoi.bbox);
  return {
    to,
    reason: `${ranOut} What happened: ${o.text}`,
    evidence: [
      {
        id: `outcome-${track.id}`,
        kind: "record",
        source: "nasa-eonet",
        collection: "severeStorms",
        datetime: o.last.t,
        href: track.url,
        query: { tool: "storm_track", args, recordsPath: "track.points" },
        asOf: ctx.now,
        records: track.points.map((x) => ({ ...x })),
        method: { name: "storm_track", version: VERSION, params: { ...args, box: ctx.aoi.bbox } },
        summary: `Outcome, from the recorded track of "${track.title}" (${track.points.length} positions): ${o.text}`,
        values: o.values,
      },
    ],
  };
}

// ---- the rule ----------------------------------------------------------------------------

export const weatherExtreme = defineRule({
  name: "weather_extreme",
  version: VERSION,
  supersedes: ["1.0"],
  tier: 0,
  description:
    "Extreme weather at a watched place, judged against the same season of the last 10 years: heat (station highs above every same-season day for ≥ 2 days, confirmed by ERA5), " +
    "extreme rain (a gauge total above every same-season day, confirmed by ERA5), and tropical cyclones with a forecast cone over the area (confirmed by ECMWF's model, closed with the outcome once the forecast runs out).",
  blindSpots: [
    "Heat and rain come from a 0.5° grid (about 50 km) built from the weather stations that report internationally: a few stations stand for a whole city, and streets can be hotter, or a downpour far heavier, than the cell.",
    "Stations are thin across much of Africa, South Asia and the tropics, exactly where heat risk is highest; a station that stops or changes can shift the grid value.",
    "Unusual means against the last 10 years only, which were already warm: it is not an all-time record.",
    "ERA5 also takes in station and satellite observations, so it is a separate method and provider, not a fully separate measurement; it smooths extreme rain.",
    "Temperature alone is not heat stress: humidity (wet-bulb), night-time minima and who is exposed decide the harm, and none of these gate this rule.",
    "A cyclone cone is the likely path of the storm's centre (~2/3 of past errors), not a landfall forecast or the footprint of wind, surge and rain — impacts extend beyond it, and a cone over the AOI does not mean it will be hit.",
    "Outside the Atlantic and eastern/central Pacific, storms come from GDACS: it gives only the strongest wind, reached or forecast, not the wind now, and some are 10-minute averages (reads ~1 category lower than NHC's 1-minute).",
    "ECMWF's model confirms that there is a storm at the advisory's position, not that the forecast path is right; its 25 km grid shows weaker winds than the storm has.",
  ],
  requires: [],
  ringKm: 0,
  // hotC and mm are set per city. confirmDays: how long a case waits for ERA5, which runs about 6 days behind.
  defaults: { hazards: ["heat", "rain"], hotC: 35, minDays: 2, mm: 80, years: 10, confirmDays: 14, minCategory: 1, forecastDays: 5 },

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = { ...weatherExtreme.defaults, ...ctx.params };
    const found = new Map<Hazard, Candidate>();
    const run = { cyclone: cycloneCandidate, heat: heatCandidate, rain: rainCandidate };
    for (const h of SEVERITY) {
      if (!hazardsOf(p).includes(h)) continue;
      const c = await run[h](ctx, p);
      if (c) found.set(h, c);
    }
    const [lead, ...rest] = [...found.values()];
    if (!lead) return null;
    return rest.length ? { ...lead, notes: [...(lead.notes ?? []), ...rest.map((r) => `Also unusual: ${r.title}`)] } : lead;
  },

  async review(ctx: RuleContext, f: Finding): Promise<CaseReview | null> {
    const p = { ...weatherExtreme.defaults, ...ctx.params };
    const isPublic = PUBLIC_STATUSES.includes(f.status);
    const cyclone = f.evidence[0]?.values?.hazardCode === HAZARD_CODE.cyclone;
    // A forecast runs out whatever version wrote it.
    if (cyclone) return reviewCyclone(ctx, f, p);
    if (f.rule.version !== VERSION) return null; // a public case of the first version: a reviewer corrects or withdraws it
    const newest = f.evidence.map((e) => e.datetime).reduce((a, b) => (a > b ? a : b));
    if (isPublic) return ageDays(ctx, newest) > ctx.aoi.cooldownDays ? { to: "resolved", reason: `Over: the last extreme day was ${plainDay(newest)}.` } : null;
    const wait = num(p.confirmDays, 14);
    if (ageDays(ctx, f.status === "candidate" ? f.observedAt : newest) <= wait) return null;
    return { to: "expired", reason: f.status === "candidate" ? `ERA5 did not show the same days as exceptional within ${wait} days, so it stays a single-source reading.` : `The last extreme day was ${plainDay(newest)}, too old to publish as news.` };
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    const p = { ...weatherExtreme.defaults, ...ctx.params };
    const code = num(candidate.values.hazardCode, 0);
    if (code === HAZARD_CODE.cyclone) return confirmCyclone(ctx, candidate, p);
    if (ageDays(ctx, candidate.observedAt) > num(p.confirmDays, 14)) return null;
    if (code === HAZARD_CODE.heat) return confirmHeat(ctx, candidate, p);
    if (code === HAZARD_CODE.rain) return confirmRain(ctx, candidate, p);
    return null;
  },
});
