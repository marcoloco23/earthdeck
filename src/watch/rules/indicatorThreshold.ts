// indicator_threshold@2.0 — one generic rule over zero-key planetary indicators. A case means
// "unusual for this place at this time of year", judged against the same weeks of earlier years,
// and it is only confirmed by a different dataset for the same days. The AOI's params pick the
// indicator:
//
//   sea_ice          NSIDC 5-day mean extent is the lowest on record for the date, by a margin   → OSI SAF's own record says the same
//   marine_heatwave  Coral Reef Watch sea surface over the "strong heatwave" line for ≥ minDays   → OISST is as far above its own normal
//   river_discharge  GloFAS flow above every same-season day of the last `years` years            → a river gauge, else an EONET flood nearby
//   air_quality      CAMS PM2.5 over the same season's 95th percentile + margin for ≥ minDays     → ground monitors measured the rise too
//   enso             ONI has just met NOAA's event definition (≥ 5 seasons beyond ±0.5)           → OISST at the Niño3.4 centre has the same sign
//   quake            USGS M ≥ minMagnitude inside the AOI bbox                                    → EMSC, a separate agency, located it too
//
// Version 1.0 asked whether a fixed line was crossed (WHO guideline, 1981–2010 p10, 2× the yearly
// mean). In most watched places those lines are crossed most of the time, and the "second
// signal" was the same dataset a day later. A chronic state is now only ever a fact inside a
// case (the share of same-season days over the WHO guideline), never the reason for one.
//
// A place without a second source stays a candidate: single-source, never publishable. It
// expires after maxAgeDays, as does any case whose reading has gone stale.

import type { SeasonalQuery, SeasonalResult } from "../../clients/seasonal.js";
import { sameSeason, yearsBefore } from "../../clients/seasonal.js";
import { PUBLIC_STATUSES, type Evidence, type Finding, type Geometry } from "../../ledger/schema.js";
import { round, type SeriesPoint } from "../../series.js";
import { addDays } from "../../util.js";
import { dayStart, defineRule, num, ringBBox, type Candidate, type CaseReview, type Confirmation, type RuleContext, type ToolCall } from "./types.js";

const VERSION = "2.0";

export const INDICATOR_KINDS = ["sea_ice", "marine_heatwave", "river_discharge", "air_quality", "enso", "quake"] as const;
export type IndicatorKind = (typeof INDICATOR_KINDS)[number];

/** Per-indicator defaults (the rule-level `defaults` stay empty so a case's params show only what applies). */
export const INDICATOR_DEFAULTS: Record<IndicatorKind, Record<string, unknown>> = {
  // maxAgeDays: a reading older than this is not confirmed any more, and an unpublished case built on it expires.
  sea_ice: { hemisphere: "arctic", marginMkm2: 0.2, maxAgeDays: 7 },
  marine_heatwave: { minAnomalyC: 1.5, minDays: 5, years: 10, maxAgeDays: 10 },
  // margin 0: the comparison is inside one model, against ~600 same-season days, and needs an outside source anyway.
  river_discharge: { years: 20, margin: 0, minDays: 2, floodKm: 100, maxAgeDays: 10 },
  // margin: a global model cell is tens of km wide and easily 25 % off, so a smaller exceedance means nothing.
  air_quality: { minDays: 3, years: 4, margin: 0.25, guideline: 15, groundRise: 1.25, maxAgeDays: 10 },
  // maxSeasons: only the first releases after an event is declared are news, not every month it lasts.
  enso: { confirmAnomalyC: 0.3, baselineYears: 10, maxSeasons: 6, maxAgeDays: 100 },
  quake: { minMagnitude: 7.0, days: 7, maxAgeDays: 14 },
};

const NINO34 = { lat: 0, lon: -145 }; // one point in the middle of the Niño3.4 box (5°N–5°S, 170°W–120°W), on the equator
const WHO_PM25 = 15;

// ---- tool result shapes (the fields this rule reads) --------------------------------------

interface OceanTempResult {
  source: string;
  gridCell: { lat: number; lon: number };
  window: { from: string; to: string; strideDays: number };
  series: { t: string; v: number | null }[];
}
interface MonitorsResult {
  source: string;
  days: { t: string; v: number; stations: number }[];
  exampleUrl: string;
}
interface RiverLevelResult {
  at: string;
  levelCm: number;
  meanHighWaterCm: number | null;
  state: string;
  url: string;
}
interface EnsoResult {
  source: string;
  phase: string;
  latest: { season: string; year: number; oni: number };
  consecutiveSeasons: number;
  meetsEventDefinition: boolean;
  series: { t: string; v: number | null }[];
}
interface QuakeRow {
  id: string;
  mag: number | null;
  place: string;
  time: string;
  lon: number;
  lat: number;
  depthKm: number | null;
  tsunami: boolean;
  alert: string | null;
  url: string;
  sig?: number | null;
  status?: string | null;
}
interface QuakesResult {
  source: string;
  window: { from: string; to: string };
  quakes: QuakeRow[];
}
interface EventsResult {
  events: { id: string; title: string; category: string; lastDate: string | null; coordinates: [number, number] | null; extent?: [number, number, number, number]; link: string }[];
}

// ---- shared helpers ----------------------------------------------------------------------

type P = Record<string, unknown>;

/** The indicator an AOI asks for, with its defaults merged under the AOI's params. */
export function indicatorParams(params: P): { kind: IndicatorKind; p: P } {
  const kind = params.indicator as IndicatorKind;
  if (!INDICATOR_KINDS.includes(kind)) throw new Error(`indicator_threshold: params.indicator must be one of ${INDICATOR_KINDS.join(", ")} (got ${JSON.stringify(params.indicator)})`);
  const p = { ...INDICATOR_DEFAULTS[kind], ...params };
  if (kind === "sea_ice" && p.hemisphere !== "arctic" && p.hemisphere !== "antarctic") throw new Error(`indicator_threshold: sea_ice hemisphere must be arctic or antarctic (got ${JSON.stringify(p.hemisphere)})`);
  return { kind, p };
}

/** The point an AOI is about: explicit params.lat/lon, else the bbox centre. */
function pointOf(ctx: RuleContext, p: P): { lat: number; lon: number } {
  const [w, s, e, n] = ctx.aoi.bbox;
  return { lat: num(p.lat, round((s + n) / 2, 3)), lon: num(p.lon, round((w + e) / 2, 3)) };
}

const pointGeom = (lat: number, lon: number): Geometry => ({ type: "Point", coordinates: [round(lon, 3), round(lat, 3)] });

// One pull per tool+args per sweep, shared by detect and confirm. Scoped to the sweep-level
// caller (the kernel exposes it as `base` on its per-rule wrappers) AND the sweep's `now`, so
// a caller reused across sweeps never serves last sweep's data.
const memo = new WeakMap<ToolCall, { now: string; m: Map<string, Promise<unknown>> }>();
export function shared(ctx: RuleContext, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const call = ctx.call;
  const scope = (call as ToolCall & { base?: ToolCall }).base ?? call;
  let slot = memo.get(scope);
  if (!slot || slot.now !== ctx.now) memo.set(scope, (slot = { now: ctx.now, m: new Map() }));
  const m = slot.m;
  const key = `${tool} ${JSON.stringify(args)}`;
  let pr = m.get(key);
  if (!pr) {
    pr = call(tool, args);
    m.set(key, pr);
    pr.catch(() => m.delete(key));
  }
  return pr;
}

function method(kind: IndicatorKind, params: P): Evidence["method"] {
  return { name: "indicator_threshold", version: VERSION, params: { indicator: kind, ...params } };
}

const today = (ctx: RuleContext) => ctx.now.slice(0, 10);
const ageDays = (ctx: RuleContext, at: string) => (Date.parse(ctx.now) - Date.parse(at)) / 86_400_000;
const seasonal = (ctx: RuleContext, q: SeasonalQuery) => shared(ctx, "seasonal_history", { ...q }) as Promise<SeasonalResult>;

/** The exact queries behind a comparison, for the evidence: the past-year query is one per year, the latest is kept. */
export const queries = (r: SeasonalResult, q: SeasonalQuery) => ({ dataset: r.dataset, recentUrl: r.recentUrl, historyUrl: r.historyUrls[r.historyUrls.length - 1], years: q.years, halfDays: q.halfDays });

/** What a stranger needs to ask again, and what we were told: the tool call (or `args` of another one), the moment, the days it returned. */
export const refetch = (ctx: RuleContext, r: Pick<SeasonalResult, "recent">, q: SeasonalQuery): Pick<Evidence, "query" | "asOf" | "records"> => ({
  query: { tool: "seasonal_history", args: { ...q }, recordsPath: "recent" },
  asOf: ctx.now,
  records: r.recent.map((d) => ({ t: d.t, v: d.v })),
});

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
/** Nearest-rank percentile of an unsorted list. */
export function quantile(v: number[], q: number): number {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
}
export const present = (pts: SeriesPoint[]) => pts.filter((p): p is { t: string; v: number } => p.v !== null);
/** How many of the last days in a row pass `over` (a missing day ends the run). */
export function trailingRun<T extends { t: string }>(days: T[], over: (d: T) => boolean): T[] {
  const run: T[] = [];
  for (let i = days.length - 1; i >= 0 && over(days[i]!); i--) {
    if (run[0] && addDays(days[i]!.t, 1) !== run[0].t) break;
    run.unshift(days[i]!);
  }
  return run;
}
const sign = (v: number) => (v >= 0 ? "+" : "−");
const abs1 = (v: number) => Math.abs(v).toFixed(1);

function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---- sea ice -----------------------------------------------------------------------------

const ICE_YEARS = 50; // back to 1978, the start of both records

/** Five-day mean extent on `date` and the lowest five-day mean of any earlier year on that date. */
export function iceRecord(r: Pick<SeasonalResult, "recent" | "history">, date: string) {
  const fiveDay = (pts: SeriesPoint[], end: string, need: number) => {
    const v = present(pts).filter((p) => p.t <= end && p.t > addDays(end, -5)).map((p) => p.v);
    return v.length >= need ? mean(v) : null;
  };
  const now = fiveDay(r.recent, date, 4);
  const past = Array.from({ length: ICE_YEARS }, (_, i) => yearsBefore(date, i + 1)).flatMap((d) => {
    const v = fiveDay(r.history, d, 2); // the first decade has a value every other day
    return v === null ? [] : [{ year: Number(d.slice(0, 4)), v }];
  });
  if (now === null || past.length < 30) return null;
  const low = past.reduce((a, b) => (b.v < a.v ? b : a));
  return { extent: round(now, 3), low: round(low.v, 3), lowYear: low.year, below: round(low.v - now, 3), years: past.length, average: round(mean(past.map((p) => p.v)), 3) };
}

const iceQuery = (p: P, dataset: "nsidc-sea-ice" | "osisaf-sea-ice", end: string): SeasonalQuery => ({ dataset, pole: p.hemisphere === "antarctic" ? "south" : "north", end, recentDays: 7, years: ICE_YEARS, halfDays: 0 });

const iceValues = (x: NonNullable<ReturnType<typeof iceRecord>>) => ({ extent_mkm2: x.extent, previous_low_mkm2: x.low, previous_low_year: x.lowYear, below_previous_mkm2: x.below, average_mkm2: x.average, years_compared: x.years });

async function detectSeaIce(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const q = iceQuery(p, "nsidc-sea-ice", today(ctx));
  const r = await seasonal(ctx, q);
  const latest = present(r.recent).at(-1);
  const x = latest ? iceRecord(r, latest.t) : null;
  if (!latest || !x) throw new Error("sea_ice: no five-day mean for the latest day, or too few earlier years");
  const margin = num(p.marginMkm2, 0.2);
  if (x.below < margin) return null;
  const label = p.hemisphere === "antarctic" ? "Antarctic" : "Arctic";
  const values = iceValues(x);
  const observedAt = dayStart(latest.t);
  return {
    title: `${label} sea ice is at a record low for the date — ${x.extent.toFixed(2)} M km², ${x.below.toFixed(2)} M km² under the old record`,
    summary:
      `Over the five days to ${latest.t} ${label} sea-ice extent averaged ${x.extent} million km². That is the lowest for this date in ${x.years + 1} years of satellite records, ` +
      `${x.below} million km² below the previous low (${x.low}, set in ${x.lowYear}); the average of all earlier years is ${x.average}. ` +
      `A case needs a margin of at least ${margin} million km²; a second, separately produced record has to agree before it is confirmed.`,
    observedAt,
    evidence: [
      {
        id: `nsidc-${q.pole}-extent-${latest.t}`,
        kind: "series",
        source: "nsidc-g02135-v4",
        datetime: observedAt,
        href: r.recentUrl,
        ...refetch(ctx, r, q),
        method: method("sea_ice", { hemisphere: p.hemisphere, marginMkm2: margin, statistic: "mean of the 5 days ending on the date, same calendar days every year", ...queries(r, q) }),
        summary: `NSIDC daily extent, five-day mean to ${latest.t}: ${x.extent} M km²; lowest of ${x.years} earlier years ${x.low} (${x.lowYear}).`,
        values,
      },
    ],
    values,
    notes: [`Dataset: NSIDC Sea Ice Index v4 (G02135), daily extent (area with ≥ 15% ice, passive microwave). Compared with the same calendar days of ${x.years} earlier years since 1978.`],
  };
}

async function confirmSeaIce(ctx: RuleContext, p: P, c0: Pick<Candidate, "observedAt">): Promise<Confirmation | null> {
  const date = c0.observedAt.slice(0, 10);
  const q = iceQuery(p, "osisaf-sea-ice", date);
  const r = await seasonal(ctx, q);
  const x = iceRecord(r, date);
  if (!x || x.below <= 0) return null;
  return {
    independence: "provider",
    signal: {
      id: `osisaf-${q.pole}-extent-${date}`,
      kind: "series",
      source: "osisaf-sea-ice-index-v3",
      datetime: dayStart(date),
      href: r.recentUrl,
      ...refetch(ctx, r, q),
      method: method("sea_ice", { hemisphere: p.hemisphere, ...queries(r, q) }),
      summary: `EUMETSAT OSI SAF, processed separately from NSIDC, also has a record low for the date: ${x.extent} M km² against ${x.low} in ${x.lowYear}, the lowest of ${x.years} earlier years in its own record.`,
      values: iceValues(x),
    },
  };
}

// ---- sea-surface temperature anomaly (marine heatwave + ENSO confirmation) ---------------

export interface SstAnomaly {
  latest: { t: string; sst: number; clim: number; anomaly: number };
  /** Consecutive most-recent days with anomaly ≥ threshold. */
  streak: number;
  wholeWindow: boolean;
  maxAnomaly: number;
  /** Mean anomaly over the whole recent window. */
  meanAnomaly: number;
  gridCell: { lat: number; lon: number };
  window: { from: string; to: string };
  baseline: { from: string; to: string; points: number };
  source: string;
  /** The recent days as the source returned them. */
  days: { t: string; v: number | null }[];
}

function doy(date: string): number {
  const d = Date.parse(`${date}T00:00:00Z`);
  return Math.floor((d - Date.UTC(Number(date.slice(0, 4)), 0, 1)) / 86_400_000) + 1;
}

/**
 * Pure: SST anomalies of `recent` against a day-of-year climatology built from `base` (±15
 * days, circular), plus the trailing streak at or above `threshold`. Null when the baseline
 * is too thin (< 8 points) for the latest day.
 */
export function sstAnomalies(recent: { t: string; v: number | null }[], base: { t: string; v: number | null }[], threshold: number) {
  const basePts = base.filter((b): b is { t: string; v: number } => b.v !== null).map((b) => ({ d: doy(b.t), v: b.v }));
  const climFor = (date: string): number | null => {
    const d = doy(date);
    const near = basePts.filter((b) => Math.min(Math.abs(b.d - d), 366 - Math.abs(b.d - d)) <= 15);
    return near.length >= 8 ? near.reduce((s, b) => s + b.v, 0) / near.length : null;
  };
  const rows = recent
    .filter((r): r is { t: string; v: number } => r.v !== null)
    .map((r) => {
      const c = climFor(r.t);
      return c === null ? null : { t: r.t, sst: r.v, clim: round(c, 2), anomaly: round(r.v - c, 2) };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  const latest = rows[rows.length - 1];
  if (!latest) return null;
  let streak = 0;
  for (let i = rows.length - 1; i >= 0 && rows[i]!.anomaly >= threshold; i--) streak++;
  return {
    latest,
    streak,
    /** The streak spans every day fetched: the heat started before the window. */
    wholeWindow: streak === rows.length,
    maxAnomaly: Math.max(...rows.slice(rows.length - Math.max(1, streak)).map((r) => r.anomaly)),
    meanAnomaly: round(rows.reduce((s, r) => s + r.anomaly, 0) / rows.length, 2),
  };
}

async function sstAnomaly(ctx: RuleContext, pt: { lat: number; lon: number }, recentDays: number, baselineYears: number, threshold: number): Promise<SstAnomaly> {
  const t = today(ctx);
  const y = Number(t.slice(0, 4));
  const baseArgs = { lat: pt.lat, lon: pt.lon, start: `${y - baselineYears}-01-01`, end: `${y - 1}-12-31` };
  const [recent, base] = (await Promise.all([
    shared(ctx, "ocean_temp", { lat: pt.lat, lon: pt.lon, start: addDays(t, -recentDays) }),
    shared(ctx, "ocean_temp", baseArgs),
  ])) as [OceanTempResult, OceanTempResult];
  const a = sstAnomalies(recent.series, base.series, threshold);
  if (!a) throw new Error(`ocean_temp: baseline too thin for a climatology at ${pt.lat}, ${pt.lon}`);
  return { ...a, days: recent.series, gridCell: recent.gridCell, window: { from: recent.window.from, to: recent.window.to }, baseline: { from: base.window.from, to: base.window.to, points: base.series.length }, source: recent.source };
}

/**
 * Pure: how each recent day compares with the same time of year in earlier years. `over` is how
 * far above normal the day must be to count: Hobday et al.'s "strong" marine heatwave (twice the
 * gap between normal and the 90th percentile), and never less than `minAnomaly`.
 */
export function heatDays(r: Pick<SeasonalResult, "recent" | "history">, years: number, halfDays: number, minAnomaly: number) {
  return present(r.recent).flatMap(({ t, v }) => {
    const ref = sameSeason(r.history, t, halfDays, years).map((x) => x.v);
    if (ref.length < 30) return [];
    const clim = mean(ref);
    return [{ t, sst: v, clim: round(clim, 2), anomaly: round(v - clim, 2), over: round(Math.max(minAnomaly, 2 * (quantile(ref, 0.9) - clim)), 2) }];
  });
}

const HEAT_HALF_DAYS = 8;
const heatQuery = (p: P, pt: { lat: number; lon: number }, dataset: "crw-sst" | "crw-sst-anomaly" | "oisst-sst", end: string, recentDays: number): SeasonalQuery => ({
  dataset,
  ...pt,
  end,
  recentDays,
  years: dataset === "crw-sst-anomaly" ? 0 : num(p.years, 10),
  halfDays: HEAT_HALF_DAYS,
});

async function detectHeatwave(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const pt = pointOf(ctx, p);
  const minA = num(p.minAnomalyC, 1.5);
  const minDays = num(p.minDays, 5);
  const fetched = minDays + 9;
  // One cheap call first: the product's own anomaly uses a cooler, older normal, so a quiet week there is a quiet week here.
  const gate = present((await seasonal(ctx, heatQuery(p, pt, "crw-sst-anomaly", today(ctx), fetched))).recent);
  if (!gate.length) throw new Error(`marine_heatwave: no sea-surface data at ${pt.lat}, ${pt.lon}`);
  if (trailingRun(gate, (d) => d.v >= minA).length < minDays) return null;

  const q = heatQuery(p, pt, "crw-sst", today(ctx), fetched);
  const r = await seasonal(ctx, q);
  const days = heatDays(r, q.years, q.halfDays, minA);
  const latest = days.at(-1);
  if (!latest) throw new Error("marine_heatwave: too few same-season days in earlier years");
  const run = trailingRun(days, (d) => d.anomaly >= d.over);
  if (run.length < minDays) return null;
  const cell = r.gridCell ?? pt;
  const from = Number(latest.t.slice(0, 4)) - q.years;
  const whole = run.length === days.length;
  const values = { sst_c: latest.sst, climatology_c: latest.clim, anomaly_c: latest.anomaly, days_over: run.length, max_anomaly_c: Math.max(...run.map((d) => d.anomaly)), threshold_c: latest.over };
  const observedAt = dayStart(latest.t);
  return {
    title: `Marine heatwave at ${ctx.aoi.name}: the sea surface is ${abs1(latest.anomaly)} °C warmer than normal, ${whole ? "at least " : ""}${run.length} days running`.slice(0, 200),
    summary:
      `Sea-surface temperature at ${cell.lat}, ${cell.lon} was ${latest.sst} °C on ${latest.t}, ${latest.anomaly} °C above the same time of year in the ${q.years} years since ${from} (${latest.clim} °C). ` +
      `It has been over the line for a strong marine heatwave (${latest.over} °C above normal on the latest day) for ${whole ? `all ${run.length} days fetched (it began earlier)` : `${run.length} consecutive days`}. ` +
      `A separate sea-temperature analysis has to show the same heat before the case is confirmed.`,
    observedAt,
    evidence: [
      {
        id: `crw-sst-${ctx.aoi.id}-${latest.t}`,
        kind: "series",
        source: "noaa-crw-coraltemp-v3.1",
        datetime: observedAt,
        href: r.recentUrl,
        ...refetch(ctx, r, q),
        method: method("marine_heatwave", { minAnomalyC: minA, minDays, ...pt, ...queries(r, q) }),
        summary: `CoralTemp ${run[0]!.t}…${latest.t} at ${cell.lat}, ${cell.lon}: ${run.length} trailing days over the strong-heatwave line, from the same ±${q.halfDays} days of ${q.years} earlier years.`,
        values,
      },
    ],
    values,
    geometry: pointGeom(cell.lat, cell.lon),
    notes: [`Dataset: NOAA Coral Reef Watch CoralTemp v3.1 (5 km, daily, satellite). Normal = the same ±${q.halfDays} days of ${q.years} earlier years; line = the larger of ${minA} °C and twice the gap to the 90th percentile (Hobday et al. 2018, category "strong").`],
  };
}

async function confirmHeatwave(ctx: RuleContext, p: P, c0: Pick<Candidate, "observedAt">): Promise<Confirmation | null> {
  const pt = pointOf(ctx, p);
  const minA = num(p.minAnomalyC, 1.5);
  const minDays = num(p.minDays, 5);
  const date = c0.observedAt.slice(0, 10);
  const q = heatQuery(p, pt, "oisst-sst", date, minDays);
  const r = await seasonal(ctx, q);
  const days = heatDays(r, q.years, q.halfDays, minA).filter((d) => d.t > addDays(date, -minDays) && d.t <= date);
  // At least most of the case's own days must be in the second dataset, and all of those hot.
  if (days.length < Math.ceil(minDays * 0.6) || days.some((d) => d.anomaly < minA)) return null;
  const last = days.at(-1)!;
  const avg = round(mean(days.map((d) => d.anomaly)), 2);
  return {
    independence: "sensor",
    signal: {
      id: `oisst-${ctx.aoi.id}-${last.t}`,
      kind: "series",
      source: "noaa-oisst-v2.1",
      datetime: dayStart(last.t),
      href: r.recentUrl,
      ...refetch(ctx, r, q),
      method: method("marine_heatwave", { minAnomalyC: minA, ...pt, ...queries(r, q) }),
      summary: `OISST, a separate analysis that also uses ship and buoy readings, averaged ${avg} °C above its own normal over ${days.length} of the same days (${days[0]!.t}…${last.t}), at least ${minA} °C on each.`,
      values: { sst_c: last.sst, anomaly_c: avg, days_compared: days.length },
    },
  };
}

// ---- river discharge ---------------------------------------------------------------------

const RIVER_HALF_DAYS = 15;

async function detectRiver(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const pt = pointOf(ctx, p);
  const margin = num(p.margin, 0);
  const minDays = num(p.minDays, 2);
  // Up to yesterday: the model's value for today is still a forecast.
  const q: SeasonalQuery = { dataset: "glofas-discharge", ...pt, end: addDays(today(ctx), -1), recentDays: minDays + 5, years: num(p.years, 20), halfDays: RIVER_HALF_DAYS };
  const r = await seasonal(ctx, q);
  const days = present(r.recent).flatMap(({ t, v }) => {
    const ref = sameSeason(r.history, t, q.halfDays, q.years);
    const high = ref.reduce((a, b) => (b.v > a.v ? b : a), ref[0]!);
    return ref.length >= 300 ? [{ t, v: Math.round(v), high, normal: mean(ref.map((x) => x.v)) }] : [];
  });
  const latest = days.at(-1);
  if (!latest) throw new Error("river_discharge: no recent value, or too few same-season days in earlier years");
  const run = trailingRun(days, (d) => d.v > d.high.v * (1 + margin));
  if (run.length < minDays) return null;
  const ratio = round(latest.v / latest.normal, 2);
  const values = { discharge_m3s: latest.v, season_high_m3s: Math.round(latest.high.v), season_high_year: Number(latest.high.t.slice(0, 4)), season_mean_m3s: Math.round(latest.normal), seasonal_ratio: ratio, days_over: run.length, years_compared: q.years };
  const observedAt = dayStart(latest.t);
  return {
    title: `${ctx.aoi.name} is higher than at this time of year in any of the last ${q.years} years: ${latest.v.toLocaleString("en-US")} m³/s`.slice(0, 200),
    summary:
      `Modelled river flow at ${pt.lat}, ${pt.lon} was ${latest.v} m³/s on ${latest.t}. In the same weeks of the last ${q.years} years it never passed ${values.season_high_m3s} m³/s (${values.season_high_year}); the average then is ${values.season_mean_m3s}, so this is ${ratio}× normal for the season. ` +
      `It has been over that line for ${run.length} days. A river gauge or a flood report nearby has to agree before the case is confirmed.`,
    observedAt,
    evidence: [
      {
        id: `glofas-${ctx.aoi.id}-${latest.t}`,
        kind: "series",
        source: "glofas-v4",
        datetime: observedAt,
        href: r.recentUrl,
        ...refetch(ctx, r, q),
        method: method("river_discharge", { margin, minDays, ...pt, ...queries(r, q) }),
        summary: `GloFAS flow ${latest.v} m³/s on ${latest.t}; highest same-season day (±${q.halfDays} days) of ${q.years} earlier years ${values.season_high_m3s} m³/s on ${latest.high.t}, mean ${values.season_mean_m3s}.`,
        values,
      },
    ],
    values,
    geometry: pointGeom(pt.lat, pt.lon),
    notes: [`Dataset: GloFAS river discharge (hydrological model, ~5 km) via Open-Meteo. Compared with the same ±${q.halfDays} days of ${q.years} earlier years, so an ordinary monsoon or snowmelt peak does not count.`],
    tags: ["high-water"],
  };
}

/** `gauge` param: a measured second source for this river, where an open one exists. */
interface GaugeParam {
  network: "usgs" | "wsv";
  station: string;
}

async function confirmRiver(ctx: RuleContext, p: P, c0: Pick<Candidate, "observedAt">): Promise<Confirmation | null> {
  const pt = pointOf(ctx, p);
  const date = c0.observedAt.slice(0, 10);
  const gauge = p.gauge as GaugeParam | undefined;
  if (gauge?.network === "usgs") {
    const q: SeasonalQuery = { dataset: "usgs-discharge", station: gauge.station, end: date, recentDays: 3, years: num(p.years, 20), halfDays: RIVER_HALF_DAYS };
    const r = await seasonal(ctx, q);
    const last = present(r.recent).at(-1);
    const ref = last ? sameSeason(r.history, last.t, q.halfDays, q.years).map((x) => x.v) : [];
    if (last && ref.length >= 150 && last.v >= quantile(ref, 0.95))
      return {
        independence: "sensor",
        signal: {
          id: `usgs-${gauge.station}-${last.t}`,
          kind: "series",
          source: "usgs-water-data",
          datetime: dayStart(last.t),
          href: r.recentUrl,
          ...refetch(ctx, r, q),
          method: method("river_discharge", { gauge, ...queries(r, q) }),
          summary: `The USGS gauge ${gauge.station} measured ${last.v} m³/s on ${last.t}, above 95% of the same-season days in its own record (${Math.round(quantile(ref, 0.95))} m³/s, ${ref.length} days compared).`,
          values: { gauge_m3s: last.v, gauge_season_p95_m3s: Math.round(quantile(ref, 0.95)) },
        },
      };
  }
  if (gauge?.network === "wsv") {
    const g = (await shared(ctx, "river_level", { station: gauge.station })) as RiverLevelResult;
    if (g.state === "high" && Math.abs(Date.parse(g.at) - Date.parse(c0.observedAt)) <= 4 * 86_400_000)
      return {
        independence: "sensor",
        signal: {
          id: `wsv-${gauge.station.toLowerCase()}-${g.at}`,
          kind: "record",
          source: "wsv-pegelonline",
          datetime: g.at,
          href: g.url,
          query: { tool: "river_level", args: { station: gauge.station }, valuePaths: { gauge_cm: "levelCm" } },
          asOf: ctx.now,
          method: method("river_discharge", { gauge }),
          summary: `The German waterway gauge ${gauge.station} stood at ${g.levelCm} cm on ${g.at}; its operator rates that above mean high water${g.meanHighWaterCm !== null ? ` (${g.meanHighWaterCm} cm)` : ""}.`,
          values: { gauge_cm: g.levelCm, ...(g.meanHighWaterCm !== null ? { gauge_mean_high_cm: g.meanHighWaterCm } : {}) },
        },
      };
  }
  const km = num(p.floodKm, 100);
  const near = 10; // days between the flood report and the reading
  const box: [number, number, number, number] = ringBBox([pt.lon - 0.01, pt.lat - 0.01, pt.lon + 0.01, pt.lat + 0.01], km);
  const floodArgs = { category: "floods", status: "all", bbox: box, days: 30, limit: 50 };
  const ev = (await shared(ctx, "events", floodArgs)) as EventsResult;
  const floods = ev.events.flatMap((e) => {
    if (!e.lastDate || Math.abs(Date.parse(e.lastDate) - Date.parse(c0.observedAt)) > near * 86_400_000) return [];
    // Floods come as outlines: distance is to the nearest edge of the outline's box, 0 inside it.
    const x = e.extent;
    const at = x ? { lon: Math.min(Math.max(pt.lon, x[0]), x[2]), lat: Math.min(Math.max(pt.lat, x[1]), x[3]) } : e.coordinates ? { lon: e.coordinates[0], lat: e.coordinates[1] } : null;
    const d = at ? kmBetween(pt, at) : Infinity;
    return d <= km ? [{ ...e, lastDate: e.lastDate, d }] : [];
  });
  const flood = floods.sort((a, b) => a.d - b.d)[0];
  if (!flood) return null;
  const d = flood.d;
  return {
    independence: "provider",
    signal: {
      id: flood.id,
      kind: "alert",
      source: "nasa-eonet",
      datetime: new Date(flood.lastDate).toISOString().replace(/\.\d+Z$/, "Z"),
      href: flood.link?.startsWith("http") ? flood.link : undefined,
      query: { tool: "events", args: floodArgs, recordsPath: "events" },
      asOf: ctx.now,
      method: method("river_discharge", { floodKm: km, withinDays: near }),
      summary: `EONET flood event "${flood.title}" ${round(d, 0)} km from the point, dated within ${near} days of the reading.`.slice(0, 2000),
      values: { flood_km: round(d, 1) },
    },
  };
}

// ---- air quality -------------------------------------------------------------------------

const AIR_HALF_DAYS = 15;
const GROUND_BEFORE_DAYS = 30;

async function detectAir(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const pt = pointOf(ctx, p);
  const minDays = num(p.minDays, 3);
  const g = num(p.guideline, WHO_PM25);
  const margin = num(p.margin, 0.25);
  // Up to yesterday: today's later hours are a forecast.
  const q: SeasonalQuery = { dataset: "cams-pm25", ...pt, end: addDays(today(ctx), -1), recentDays: minDays + 7, years: num(p.years, 4), halfDays: AIR_HALF_DAYS };
  const r = await seasonal(ctx, q);
  const days = present(r.recent).flatMap(({ t, v }) => {
    const ref = sameSeason(r.history, t, q.halfDays, q.years).map((x) => x.v);
    return ref.length >= 45 ? [{ t, v, ref, p95: round(quantile(ref, 0.95), 1) }] : [];
  });
  const latest = days.at(-1);
  if (!latest) throw new Error("air_quality: no full recent day, or too few same-season days in earlier years");
  const run = trailingRun(days, (d) => d.v > Math.max(d.p95, g) * (1 + margin));
  if (run.length < minDays) return null;
  const usual = round(mean(latest.ref), 1);
  const share = round((100 * latest.ref.filter((v) => v > g).length) / latest.ref.length, 0);
  const values = {
    pm25_daily_ugm3: latest.v,
    pm25_mean_ugm3: round(mean(run.map((d) => d.v)), 1),
    days_over: run.length,
    season_mean_ugm3: usual,
    season_p95_ugm3: latest.p95,
    times_usual: round(latest.v / usual, 1),
    guideline_ugm3: g,
    season_days_over_guideline_pct: share,
  };
  const observedAt = dayStart(latest.t);
  return {
    title: `${ctx.aoi.name}: fine-particle pollution far above normal for the season ${run.length} days running — ${latest.v} µg/m³, ${values.times_usual}× the usual level`.slice(0, 200),
    summary:
      `Modelled PM2.5 near ${pt.lat}, ${pt.lon} averaged ${latest.v} µg/m³ on ${latest.t}. The same weeks of earlier years averaged ${usual} µg/m³, and only 1 day in 20 passed ${latest.p95}. The last ${run.length} full days were each at least ${round(margin * 100, 0)}% above that line. ` +
      `(Being above the WHO 24-hour guideline of ${g} µg/m³ is not the news here: ${share}% of days in this season are.) Ground monitors have to show the rise too before the case is confirmed.`,
    observedAt,
    evidence: [
      {
        id: `cams-pm25-${ctx.aoi.id}-${latest.t}`,
        kind: "series",
        source: "cams-global",
        datetime: observedAt,
        href: r.recentUrl,
        ...refetch(ctx, r, q),
        method: method("air_quality", { minDays, margin, guideline: g, ...pt, ...queries(r, q) }),
        summary: `CAMS PM2.5 daily means (UTC, ≥ 18 h): ${run.map((d) => `${d.t} ${d.v}`).join(", ").slice(0, 600)} µg/m³. Same ±${q.halfDays} days of earlier years: ${latest.ref.length} days, mean ${usual}, 95th percentile ${latest.p95}.`,
        values,
      },
    ],
    values,
    geometry: pointGeom(pt.lat, pt.lon),
    notes: [`Dataset: Copernicus CAMS global analysis (~40 km) via Open-Meteo, hourly PM2.5 averaged to UTC days. Its record starts in August 2022, so "normal for the season" rests on at most ${q.years} earlier years.`],
  };
}

async function confirmAir(ctx: RuleContext, p: P, c0: Pick<Candidate, "observedAt">): Promise<Confirmation | null> {
  const stations = Array.isArray(p.monitors) ? (p.monitors as number[]) : [];
  if (!stations.length) return null; // no open monitor here: the case stays single-source
  const minDays = num(p.minDays, 3);
  const g = num(p.guideline, WHO_PM25);
  const date = c0.observedAt.slice(0, 10);
  const start = addDays(date, -(minDays - 1));
  const from = addDays(start, -GROUND_BEFORE_DAYS);
  const r = (await shared(ctx, "air_monitors", { stations, from, to: date })) as MonitorsResult;
  const during = r.days.filter((d) => d.t >= start);
  const before = r.days.filter((d) => d.t < start).map((d) => d.v);
  if (during.length < minDays || before.length < GROUND_BEFORE_DAYS / 2) return null;
  const level = round(mean(during.map((d) => d.v)), 1);
  const usual = round(quantile(before, 0.5), 1);
  const rise = round(level / usual, 2);
  if (level <= g || rise < num(p.groundRise, 1.25)) return null;
  return {
    independence: "sensor",
    signal: {
      id: `openaq-${ctx.aoi.id}-${date}`,
      kind: "series",
      source: "openaq-archive",
      datetime: dayStart(date),
      href: r.exampleUrl,
      query: { tool: "air_monitors", args: { stations, from, to: date }, recordsPath: "days" },
      asOf: ctx.now,
      records: r.days.map((d) => ({ ...d })),
      method: method("air_quality", { stations, from, to: date, statistic: "median of the stations' daily means; the days before are summarised by their median" }),
      summary: `Ground monitors (OpenAQ stations ${stations.join(", ")}) averaged ${level} µg/m³ over the same ${during.length} days, ${rise}× their median of ${usual} over the ${before.length} days before with data.`,
      values: { ground_mean_ugm3: level, ground_before_ugm3: usual, ground_rise: rise, stations: Math.max(...during.map((d) => d.stations)) },
    },
  };
}

// ---- ENSO --------------------------------------------------------------------------------

async function detectEnso(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const r = (await shared(ctx, "enso", { months: 36 })) as EnsoResult;
  if (!r.meetsEventDefinition || r.phase === "Neutral" || r.consecutiveSeasons > num(p.maxSeasons, 6)) return null;
  const dir = r.latest.oni >= 0 ? 1 : -1;
  const start = r.series[r.series.length - r.consecutiveSeasons]?.t ?? `${r.latest.year}`;
  const end = r.series[r.series.length - 1]?.t ?? `${r.latest.year}`;
  const values = { oni_c: r.latest.oni, consecutive_seasons: r.consecutiveSeasons, phase_sign: dir };
  const observedAt = dayStart(`${end.slice(0, 7)}-01`.slice(0, 10));
  return {
    title: `${r.phase} is here: the Pacific has been ${dir > 0 ? "warmer" : "cooler"} than normal for ${r.consecutiveSeasons} seasons in a row (ONI ${sign(r.latest.oni)}${Math.abs(r.latest.oni)} °C)`.slice(0, 200),
    summary:
      `NOAA's Oceanic Niño Index was ${sign(r.latest.oni)}${Math.abs(r.latest.oni)} °C for ${r.latest.season} ${r.latest.year}, making ${r.consecutiveSeasons} overlapping 3-month seasons in a row beyond ${dir > 0 ? "+" : "−"}0.5 °C — ` +
      `NOAA's definition of ${r.phase === "El Niño" ? "an El Niño" : "a La Niña"} event. ${r.phase === "El Niño" ? "El Niño years tend to bring drought to Australia, Indonesia and southern Africa, heavier rain to Peru, and coral bleaching." : "La Niña years tend to bring drought to the Horn of Africa and the southern US and floods to Australia and Southeast Asia."} ` +
      `Satellite sea-surface temperature in the Niño3.4 region pointing the same way confirms it.`,
    observedAt,
    evidence: [
      {
        // One id per ONI release, so monthly updates keep the one case per event alive.
        id: `cpc-oni-${dir > 0 ? "elnino" : "lanina"}-${start}-${end}`,
        kind: "series",
        source: "noaa-cpc-oni",
        datetime: observedAt,
        href: "https://origin.cpc.ncep.noaa.gov/products/analysis_monitoring/ensostuff/ONI_v5.php",
        query: { tool: "enso", args: { months: 36 }, valuePaths: { oni_c: "latest.oni" } },
        asOf: ctx.now,
        method: method("enso", { maxSeasons: num(p.maxSeasons, 6), dataUrl: "https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt" }),
        summary: `ONI ${r.consecutiveSeasons} consecutive seasons beyond ±0.5 °C, ${start}…${end} (season midpoints); latest ${r.latest.season} ${r.latest.year} = ${r.latest.oni} °C.`,
        values,
      },
    ],
    values,
    geometry: { type: "Polygon", coordinates: [[[-170, -5], [-120, -5], [-120, 5], [-170, 5], [-170, -5]]] },
    notes: [`Dataset: NOAA CPC ONI (ERSSTv5 Niño3.4, 3-month running means, 1991–2020 base). Event run ${start}…${end}.`],
    tags: [dir > 0 ? "el-nino" : "la-nina"],
  };
}

async function confirmEnso(ctx: RuleContext, p: P, c0: Pick<Candidate, "values" | "observedAt">): Promise<Confirmation | null> {
  const dir = num(c0.values.phase_sign, 0);
  const need = num(p.confirmAnomalyC, 0.3);
  const a = await sstAnomaly(ctx, NINO34, 90, num(p.baselineYears, 10), Number.POSITIVE_INFINITY);
  if (dir === 0 || a.meanAnomaly * dir < need) return null;
  return {
    independence: "method",
    signal: {
      id: `oisst-nino34-${a.window.from}-${a.window.to}`,
      kind: "series",
      source: "noaa-oisst-v2.1",
      datetime: dayStart(a.window.to),
      href: "https://www.ncei.noaa.gov/products/optimum-interpolation-sst",
      query: { tool: "ocean_temp", args: { ...NINO34, start: a.window.from, end: a.window.to }, recordsPath: "series" },
      asOf: ctx.now,
      records: a.days.map((d) => ({ t: d.t, v: d.v })),
      method: method("enso", { confirmAnomalyC: need, lat: NINO34.lat, lon: NINO34.lon }),
      // One grid cell, not the box mean ONI is, and a different normal (ONI: 1991–2020): the two agree in sign, not in size.
      summary: `OISST at one grid cell on the equator in the middle of the Niño3.4 box (${a.gridCell.lat}, ${a.gridCell.lon}) averaged ${a.meanAnomaly} °C vs the same season of ${a.baseline.from.slice(0, 4)}–${a.baseline.to.slice(0, 4)}, ${a.window.from}…${a.window.to}. Not the box mean, and not ONI's 1991–2020 normal: only the sign is compared with ONI.`,
      values: { nino34_point_anomaly_c: a.meanAnomaly },
    },
  };
}

// ---- earthquakes -------------------------------------------------------------------------

async function quakes(ctx: RuleContext, p: P) {
  // Look back to the last successful sweep (+1 day of overlap), bounded to [1, 30] days.
  const sinceDays = ctx.since ? Math.ceil((Date.parse(ctx.now) - Date.parse(ctx.since)) / 86_400_000) + 1 : num(p.days, 7);
  const days = Math.max(1, Math.min(30, sinceDays));
  const minMag = num(p.minMagnitude, 7);
  const args = { bbox: ctx.aoi.bbox, minMagnitude: minMag, days, limit: 50 };
  const r = (await shared(ctx, "quakes", args)) as QuakesResult;
  const hits = r.quakes.filter((q) => (q.mag ?? 0) >= minMag).sort((a, b) => (b.mag ?? 0) - (a.mag ?? 0));
  return { args, hits, minMag, days };
}

async function detectQuake(ctx: RuleContext, p: P): Promise<Candidate | null> {
  const { args, hits, minMag, days } = await quakes(ctx, p);
  const top = hits[0];
  if (!top || top.mag === null) return null;
  const values: Record<string, number> = { magnitude: top.mag, count: hits.length, tsunami: top.tsunami ? 1 : 0 };
  if (top.depthKm !== null) values.depth_km = top.depthKm;
  if (typeof top.sig === "number") values.sig = top.sig;
  const observedAt = top.time.replace(/\.\d+Z$/, "Z");
  return {
    title: `M${top.mag} earthquake — ${top.place || ctx.aoi.name}`.slice(0, 200),
    summary:
      `A magnitude ${top.mag} earthquake struck ${top.place || `inside ${ctx.aoi.name}`} at ${observedAt}${top.depthKm !== null ? `, ${top.depthKm} km deep` : ""}` +
      `${top.tsunami ? "; USGS flagged tsunami potential" : ""}${top.alert ? `; PAGER alert level ${top.alert}` : ""}. ` +
      (hits.length > 1 ? `${hits.length} quakes of M${minMag}+ in the region in the last ${days} days. ` : "") +
      `A second agency has to list the same earthquake before the case is confirmed.`,
    observedAt,
    evidence: hits.slice(0, 10).map((q) => ({
      id: q.id,
      kind: "record" as const,
      source: "usgs-comcat",
      datetime: q.time.replace(/\.\d+Z$/, "Z"),
      href: q.url.startsWith("http") ? q.url : undefined,
      query: { tool: "quakes", args, valuePaths: { magnitude: `quakes.[id=${q.id}].mag` } },
      asOf: ctx.now,
      method: method("quake", { minMagnitude: minMag, days }),
      summary: `M${q.mag} ${q.place}${q.depthKm !== null ? `, ${q.depthKm} km deep` : ""}; USGS status ${q.status ?? "unknown"}.`,
      values: { magnitude: q.mag ?? 0, ...(q.depthKm !== null ? { depth_km: q.depthKm } : {}), ...(typeof q.sig === "number" ? { sig: q.sig } : {}) },
    })),
    values,
    geometry: pointGeom(top.lat, top.lon),
    notes: [`Dataset: USGS ComCat (FDSN event service). Window: last ${days} day(s), M ≥ ${minMag}, inside the AOI box.`],
    tags: top.tsunami ? ["tsunami-flag"] : [],
  };
}

async function confirmQuake(ctx: RuleContext, p: P, c0: Pick<Candidate, "evidence" | "observedAt" | "geometry">): Promise<Confirmation | null> {
  const [w, so, e, n] = ctx.aoi.bbox;
  const days = Math.min(30, Math.ceil(ageDays(ctx, c0.observedAt)) + 1);
  // A wider box and a lower floor: two agencies differ a little on place and magnitude.
  const args = { network: "emsc", bbox: [Math.max(-180, w - 1), Math.max(-90, so - 1), Math.min(180, e + 1), Math.min(90, n + 1)], minMagnitude: round(num(p.minMagnitude, 7) - 0.4, 1), days, limit: 50 };
  const r = (await shared(ctx, "quakes", args)) as QuakesResult;
  if (c0.geometry?.type !== "Point") return null;
  const at = { lon: c0.geometry.coordinates[0], lat: c0.geometry.coordinates[1] };
  const q = r.quakes.find((x) => x.mag !== null && Math.abs(Date.parse(x.time) - Date.parse(c0.observedAt)) <= 60_000 && kmBetween(at, x) <= 100);
  if (!q) return null;
  const km = round(kmBetween(at, q), 0);
  return {
    independence: "provider",
    signal: {
      id: `emsc-${q.id}`,
      kind: "record",
      source: "emsc-seismicportal",
      datetime: q.time.replace(/\.\d+Z$/, "Z"),
      href: q.url,
      query: { tool: "quakes", args, valuePaths: { emsc_magnitude: `quakes.[id=${q.id}].mag` } },
      asOf: ctx.now,
      method: method("quake", { matchSeconds: 60, matchKm: 100 }),
      summary: `The European-Mediterranean Seismological Centre lists the same earthquake: M${q.mag}, ${km} km from the USGS position${q.depthKm !== null ? `, ${q.depthKm} km deep` : ""}.`,
      values: { emsc_magnitude: q.mag!, distance_km: km },
    },
  };
}

// ---- the rule ------------------------------------------------------------------------------

const DETECT: Record<IndicatorKind, (ctx: RuleContext, p: P) => Promise<Candidate | null>> = {
  sea_ice: detectSeaIce,
  marine_heatwave: detectHeatwave,
  river_discharge: detectRiver,
  air_quality: detectAir,
  enso: detectEnso,
  quake: detectQuake,
};

/** Blind-spot line prefix per indicator ("All:" lines apply to every indicator). */
const BLIND_PREFIX: Record<IndicatorKind, string> = {
  sea_ice: "Sea ice:",
  marine_heatwave: "Marine heatwave:",
  river_discharge: "River:",
  air_quality: "Air quality:",
  enso: "ENSO:",
  quake: "Earthquakes:",
};

/**
 * Pure: the blind spots that apply to one indicator — its own lines plus the "All:" lines. Also
 * used render-side for older ledger entries, which carry the full list for every indicator.
 * Unknown/missing indicator → the list unchanged (never hide a caveat we cannot attribute).
 */
export function indicatorBlindSpots(spots: readonly string[], indicator: unknown): string[] {
  const own = typeof indicator === "string" ? BLIND_PREFIX[indicator as IndicatorKind] : undefined;
  if (!own) return [...spots];
  const known = Object.values(BLIND_PREFIX);
  return spots.filter((s) => s.startsWith(own) || !known.some((k) => s.startsWith(k)));
}

export const indicatorThreshold = defineRule({
  name: "indicator_threshold",
  version: VERSION,
  supersedes: ["1.0"],
  tier: 1,
  description: "A planetary indicator (sea ice, sea temperature, river flow, air quality, ENSO, earthquakes) is unusual for this place at this time of year, or a rare event was recorded.",
  blindSpots: [
    "Sea ice: extent is area with ≥ 15% ice, not volume or thickness — thin new ice counts the same as old multi-year ice.",
    "Sea ice: passive microwave misreads melt ponds and coastal cells; both records come from the same kind of satellite sensor, processed by separate agencies.",
    "Marine heatwave: one 5 km cell stands for a whole reef or sea; normal is only the previous 10 years, which were already warm.",
    "Marine heatwave: only the sea surface is seen — heat below a few metres, where corals live, is not measured. The two analyses share some satellites.",
    "River: GloFAS flow is modelled, not gauged; the cell may miss the main channel, and dams, diversions and levees are poorly represented.",
    "River: only the Mississippi and Rhine points have an open gauge; elsewhere a case needs a flood report, so high water nobody reported stays unconfirmed.",
    "Air quality: CAMS is a ~40 km model; it smooths city hotspots and can misplace dust and smoke. Its record starts in 2022, so normal for the season rests on few years.",
    "Air quality: a handful of ground monitors stand for a whole city, some of them low-cost sensors; a place without open monitors stays single-source.",
    "Air quality: PM2.5 only — ozone, NO₂ and indoor air are not judged. Air that is always bad opens no case, however unhealthy it is.",
    "ENSO: ONI is a 3-month running mean released monthly, so an event is declared months after it starts; the confirmation is one OISST grid cell on the equator against its own last ten years, not the Niño3.4 box mean against 1991–2020 that ONI is, so it can read well above or below ONI.",
    "Earthquakes: magnitude says nothing about damage — depth, building codes and population decide that.",
    "Earthquakes: a sweep more than 30 days late misses older events; only the strongest quake per region per case window leads the case.",
    "All: global zero-key feeds can go stale or be revised; an unusual reading is a signal to look, not a verdict on cause or impact.",
  ],
  blindSpotsFor(params) {
    return indicatorBlindSpots(this.blindSpots, params.indicator);
  },
  requires: [],
  ringKm: 0,
  defaults: {},

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const { kind, p } = indicatorParams(ctx.params);
    const c = await DETECT[kind](ctx, p);
    if (c && ageDays(ctx, c.observedAt) > num(p.maxAgeDays, 10)) throw new Error(`${kind}: the newest reading is from ${c.observedAt.slice(0, 10)}, too old to open a case on`);
    return c;
  },

  async review(ctx: RuleContext, f: Finding): Promise<CaseReview | null> {
    const { kind, p } = indicatorParams(ctx.params);
    const isPublic = PUBLIC_STATUSES.includes(f.status);
    // A public case of the first version is a reviewer's to correct or withdraw: a rule change alone must not rewrite the site.
    if (f.rule.version !== VERSION) return null;
    const newest = f.evidence.map((e) => e.datetime).reduce((a, b) => (a > b ? a : b));
    if (isPublic) return ageDays(ctx, newest) > ctx.aoi.cooldownDays ? { to: "resolved", reason: `Over: the last unusual reading was on ${newest.slice(0, 10)}.` } : null;
    const maxAge = num(p.maxAgeDays, 10);
    if (ageDays(ctx, f.status === "candidate" ? f.observedAt : newest) <= maxAge) return null;
    return { to: "expired", reason: f.status === "candidate" ? `No second source showed it within ${maxAge} days, so it stays a single-source reading.` : `The last unusual reading was on ${newest.slice(0, 10)}, too old to publish as news.` };
  },

  async confirm(ctx: RuleContext, c): Promise<Confirmation | null> {
    const { kind, p } = indicatorParams(ctx.params);
    if (ageDays(ctx, c.observedAt) > num(p.maxAgeDays, 10)) return null;
    switch (kind) {
      case "sea_ice":
        return confirmSeaIce(ctx, p, c);
      case "marine_heatwave":
        return confirmHeatwave(ctx, p, c);
      case "river_discharge":
        return confirmRiver(ctx, p, c);
      case "air_quality":
        return confirmAir(ctx, p, c);
      case "enso":
        return confirmEnso(ctx, p, c);
      case "quake":
        return confirmQuake(ctx, p, c);
    }
  },
});
