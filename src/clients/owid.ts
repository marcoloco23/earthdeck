// Our World in Data — civilization's vital signs, zero-key, CC BY 4.0 (upstream licences
// vary per indicator and are recorded in the registry). The grapher CSV endpoint is
// documented at https://docs.owid.io/projects/etl/api/ ; ⚠️ VERIFY LIVE: URL shape and
// column names were taken from docs, not a live call (sandbox had no egress).
//
// Every indicator declares `betterWhen`, so the pulse can say "improving" / "worsening"
// honestly instead of leaving the reader to guess which direction is good.

import { asOfDay, NotBacktestable } from "../clock.js";
import { USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";
import { linearTrend, round, summarize, type SeriesPoint, type Trend } from "../series.js";

export const OWID_BASE = "https://ourworldindata.org/grapher";

export interface Indicator {
  slug: string; // grapher chart slug
  label: string;
  unit: string;
  betterWhen: "up" | "down";
  /** Upstream producer — the licence that actually applies to the numbers. */
  upstream: string;
  licence: string;
  /** Entity to fetch (World aggregate by default). */
  entity?: string;
  /** Column short name to read; default = first column after `year` (the chart's headline). */
  column?: string;
  /**
   * "Flat" threshold in % of the mean per decade (default 1). Log-scale quantities need a
   * finer one: ocean pH falling ~0.4 %/decade is ~+4 % more H⁺ per decade — not flat.
   */
  flatPct?: number;
  /** Pulse section: civilization's vital signs, the living world, or the physical planet. */
  group: IndicatorGroup;
}

export type IndicatorGroup = "civilization" | "life" | "planet";
export const INDICATOR_GROUPS: readonly IndicatorGroup[] = ["civilization", "life", "planet"];

/** The registry. Adding an indicator is one line — but check its upstream licence first. */
export const INDICATORS: readonly Indicator[] = [
  { slug: "child-mortality", label: "Child mortality (under-5)", unit: "% of live births", betterWhen: "down", upstream: "UN IGME", licence: "CC BY 4.0", group: "civilization" },
  { slug: "share-of-population-in-extreme-poverty", label: "Extreme poverty", unit: "% of population", betterWhen: "down", upstream: "World Bank PIP", licence: "CC BY 4.0", group: "civilization" },
  { slug: "life-expectancy", label: "Life expectancy at birth", unit: "years", betterWhen: "up", upstream: "UN WPP / HMD", licence: "CC BY 3.0 IGO", group: "civilization" },
  { slug: "cross-country-literacy-rates", label: "Adult literacy", unit: "%", betterWhen: "up", upstream: "UNESCO UIS / World Bank", licence: "CC BY 4.0", group: "civilization" },
  { slug: "share-electricity-renewables", label: "Renewable share of electricity", unit: "%", betterWhen: "up", upstream: "Ember / Energy Institute", licence: "CC BY 4.0", group: "civilization" },
  { slug: "share-electricity-coal", label: "Coal share of electricity", unit: "%", betterWhen: "down", upstream: "Ember / Energy Institute", licence: "CC BY 4.0", group: "civilization" },
  { slug: "installed-solar-pv-capacity", label: "Installed solar capacity", unit: "GW", betterWhen: "up", upstream: "IRENA", licence: "CC BY 4.0", group: "civilization" },
  { slug: "co-emissions-per-capita", label: "CO₂ emissions per person", unit: "t/yr", betterWhen: "down", upstream: "Global Carbon Budget", licence: "CC BY 4.0", group: "planet" },
  { slug: "forest-area-km", label: "Forest area", unit: "km²", betterWhen: "up", upstream: "FAO FRA", licence: "CC BY 4.0", group: "life" },
  { slug: "terrestrial-protected-areas", label: "Protected land", unit: "% of land area", betterWhen: "up", upstream: "UNEP-WCMC via World Bank", licence: "CC BY 4.0", group: "life" },
  // Multi-column chart: per-disaster-type columns come first, the total is last.
  { slug: "number-of-deaths-from-natural-disasters", label: "Deaths from natural disasters", unit: "people/yr", betterWhen: "down", upstream: "EM-DAT (CRED)", licence: "EM-DAT terms — non-commercial; attribute", column: "total_dead_all_disasters_yearly", group: "civilization" },
  // ── The living world & the physical planet (added 2026-09-26). Each slug live-verified
  // to have a World row (full CSV) and its headline column checked against the header.
  { slug: "global-living-planet-index", label: "Living Planet Index (wildlife populations)", unit: "index, 1970 = 1", betterWhen: "up", upstream: "WWF / ZSL Living Planet Report", licence: "CC BY 4.0 (OWID); WWF/ZSL — attribute", column: "lpi_final", group: "life" },
  { slug: "red-list-index", label: "Red List Index (species survival)", unit: "index, 1 = none threatened", betterWhen: "up", upstream: "IUCN / BirdLife via UN SDG 15.5.1", licence: "CC BY 4.0", group: "life" },
  { slug: "fish-stocks-within-sustainable-levels", label: "Fish stocks within sustainable levels", unit: "% of stocks", betterWhen: "up", upstream: "FAO SOFIA", licence: "CC BY 4.0", column: "sustainable_fish", group: "life" },
  { slug: "marine-protected-areas", label: "Marine protected areas", unit: "% of territorial waters", betterWhen: "up", upstream: "UNEP-WCMC via World Bank", licence: "CC BY 4.0", group: "life" },
  { slug: "tree-cover-loss", label: "Tree cover loss", unit: "ha/yr", betterWhen: "down", upstream: "Global Forest Watch (Hansen / UMD)", licence: "CC BY 4.0", group: "life" },
  // Ocean acidification: no `code` column and daily rows at Station ALOHA (Hawaii).
  { slug: "seawater-ph", label: "Ocean surface pH (Station ALOHA)", unit: "pH", betterWhen: "up", upstream: "Hawaii Ocean Time-series (Univ. of Hawaii)", licence: "CC BY 4.0", entity: "Hawaii", column: "ocean_ph_yearly_average", flatPct: 0.1, group: "planet" },
  { slug: "share-of-land-area-used-for-agriculture", label: "Land used for agriculture", unit: "% of land area", betterWhen: "down", upstream: "FAO via World Bank", licence: "CC BY 4.0", group: "planet" },
  { slug: "nitrogen-fertilizer-application-per-hectare-of-cropland", label: "Nitrogen fertilizer use", unit: "kg/ha of cropland", betterWhen: "down", upstream: "FAO", licence: "CC BY 4.0", group: "planet" },
  { slug: "pesticide-use-tonnes", label: "Pesticide use", unit: "t/yr", betterWhen: "down", upstream: "FAO", licence: "CC BY 4.0", group: "planet" },
  { slug: "annual-freshwater-withdrawals", label: "Freshwater withdrawals", unit: "m³/yr", betterWhen: "down", upstream: "FAO AQUASTAT via World Bank", licence: "CC BY 4.0", group: "planet" },
  { slug: "global-plastics-production", label: "Plastic production", unit: "t/yr", betterWhen: "down", upstream: "Geyer et al. (2017) / OECD", licence: "CC BY 4.0", group: "planet" },
  { slug: "consumption-of-ozone-depleting-substances", label: "Ozone-depleting substance consumption", unit: "ODP t/yr", betterWhen: "down", upstream: "UNEP Ozone Secretariat", licence: "CC BY 4.0", group: "planet" },
];

export function indicator(slug: string): Indicator | undefined {
  return INDICATORS.find((i) => i.slug === slug);
}

/**
 * OWID grapher CSV URL for one chart. `filtered` asks for one entity; live-verified
 * 2026-09-26: some charts silently ignore `country=` and return every entity (and others
 * only have the World row in the `full` CSV), so the parser filters by entity itself and
 * `fetchIndicator` falls back to `full` when the filtered CSV lacks the entity.
 */
export function owidUrl(ind: Indicator, csvType: "filtered" | "full" = "filtered"): string {
  const base = `${OWID_BASE}/${ind.slug}.csv?v=1&csvType=${csvType}&useColumnShortNames=true`;
  return csvType === "filtered" ? `${base}&country=${encodeURIComponent(ind.entity ?? "OWID_WRL")}` : base;
}

export class OwidEntityMissing extends OverviewError {
  constructor(entity: string) {
    super(`OWID CSV: no rows for entity ${entity}`);
  }
}

/**
 * Parse a grapher CSV (`entity,code,year,<value>[,…]`) into annual points for one entity
 * (matched on the `code` column, or on the `entity` name when the chart has no codes).
 * Reads `column` if given, else the first column after `year` — grapher charts with
 * several columns put the headline first. Daily charts (`day` instead of `year`, e.g.
 * seawater-ph) collapse to the last non-null value of each year; `wholeYears` leaves out a
 * final year whose rows do not reach December yet.
 */
export function parseOwidCsv(text: string, opts: { entity?: string; column?: string; wholeYears?: boolean } = {}): SeriesPoint[] {
  const entity = opts.entity ?? "OWID_WRL";
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) throw new OverviewError("OWID CSV: no data rows");
  const header = splitCsv(lines[0]!).map((h) => h.trim());
  const lower = header.map((h) => h.toLowerCase());
  const daily = !lower.includes("year") && lower.includes("day");
  const yearIdx = lower.indexOf(daily ? "day" : "year");
  const codeIdx = lower.indexOf("code");
  const matchIdx = codeIdx >= 0 ? codeIdx : lower.indexOf("entity");
  if (yearIdx < 0 || header.length <= yearIdx + 1) throw new OverviewError("OWID CSV: unexpected header — format changed?");
  const valIdx = opts.column ? header.indexOf(opts.column) : yearIdx + 1;
  if (valIdx < 0) throw new OverviewError(`OWID CSV: column ${opts.column} not found — format changed?`);
  const out: SeriesPoint[] = [];
  const dayIdx = new Map<string, number>(); // daily charts: year → index in `out`
  let sawEntity = false;
  let lastDay = "";
  for (const line of lines.slice(1)) {
    const cols = splitCsv(line);
    if (matchIdx >= 0 && cols[matchIdx] !== entity) continue;
    sawEntity = true;
    const raw = cols[yearIdx];
    const y = daily ? /^(\d{4})-\d{2}-\d{2}$/.exec(raw ?? "")?.[1] : raw;
    const v = cols[valIdx];
    if (!y || !/^-?\d{1,4}$/.test(y)) continue;
    const num = v === undefined || v === "" ? null : Number(v);
    const p = { t: y.padStart(4, "0"), v: num !== null && Number.isFinite(num) ? num : null };
    if (!daily) {
      out.push(p);
      continue;
    }
    if (p.v !== null && raw! > lastDay) lastDay = raw!;
    const at = dayIdx.get(p.t);
    if (at === undefined) dayIdx.set(p.t, out.push(p) - 1);
    else if (p.v !== null) out[at] = p; // rows are date-ordered: keep the year's last value
  }
  if (!sawEntity) throw new OwidEntityMissing(entity);
  if (opts.wholeYears && lastDay && lastDay.slice(5, 7) !== "12") out.splice(0, out.length, ...out.filter((p) => p.t < lastDay.slice(0, 4)));
  if (out.length === 0) throw new OverviewError("OWID CSV: no year rows parsed");
  return out.sort((a, b) => (a.t < b.t ? -1 : 1));
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

export type Direction = "improving" | "worsening" | "flat";
export type Pace = "accelerating" | "steady" | "slowing" | "reversed";

export interface Assessment {
  latest: SeriesPoint | null;
  trend10y: Trend | null;
  direction: Direction;
  pace: Pace | null;
  /** Relative change per decade vs the period mean, in % — comparable across units. */
  pctPerDecade: number | null;
}

/**
 * Direction of the last ~10 years vs `betterWhen`; pace compares the last 5 years'
 * slope against the prior 10. "flat" = under ±`flatPct` % of the mean per decade (default 1).
 */
export function assess(points: SeriesPoint[], betterWhen: "up" | "down", flatPct = 1): Assessment {
  const valid = points.filter((p) => p.v !== null);
  const latest = valid[valid.length - 1] ?? null;
  if (!latest) return { latest: null, trend10y: null, direction: "flat", pace: null, pctPerDecade: null };
  const lastYear = Number(latest.t);
  const window = (from: number, to: number) => valid.filter((p) => Number(p.t) > lastYear - from && Number(p.t) <= lastYear - to);
  const recent10 = window(10, 0);
  const trend10y = linearTrend(recent10);
  const mean = summarize(recent10).mean;
  const pctPerDecade = trend10y && mean ? round((trend10y.perDecade / Math.abs(mean)) * 100, 1) : null;
  let direction: Direction = "flat";
  if (pctPerDecade !== null && Math.abs(pctPerDecade) >= flatPct) {
    const good = betterWhen === "up" ? pctPerDecade > 0 : pctPerDecade < 0;
    direction = good ? "improving" : "worsening";
  }
  const t5 = linearTrend(window(5, 0));
  const tPrior = linearTrend(window(15, 5));
  let pace: Pace | null = null;
  if (t5 && tPrior && tPrior.perYear !== 0) {
    const ratio = t5.perYear / tPrior.perYear;
    pace = ratio < 0 ? "reversed" : ratio > 1.25 ? "accelerating" : ratio < 0.75 ? "slowing" : "steady";
  }
  return { latest, trend10y, direction, pace, pctPerDecade };
}

export async function fetchIndicator(ind: Indicator, wholeYears = false): Promise<SeriesPoint[]> {
  refuseThePast();
  const opts = { entity: ind.entity, column: ind.column, wholeYears };
  try {
    return parseOwidCsv(await getCsv(ind, "filtered"), opts);
  } catch (err) {
    if (!(err instanceof OwidEntityMissing)) throw err;
    return parseOwidCsv(await getCsv(ind, "full"), opts); // the entity filter was ignored or unsupported
  }
}

/** What the source says about one series: unit, release date, who made it. */
export interface OwidMeta {
  unit: string;
  /** Day Our World in Data last updated the series (YYYY-MM-DD). */
  lastUpdated: string;
  nextUpdate: string | null;
  citation: string;
}

export const owidMetaUrl = (slug: string) => `${OWID_BASE}/${slug}.metadata.json?v=1&csvType=filtered&useColumnShortNames=true`;

/** The chart's own metadata for the column we read (default: its first column, as in the CSV). */
export function parseOwidMeta(raw: unknown, column?: string): OwidMeta {
  const cols = (raw as { columns?: Record<string, Record<string, unknown>> } | null)?.columns ?? {};
  const c = column ? cols[column] : Object.values(cols)[0];
  const text = (k: string) => (typeof c?.[k] === "string" ? (c[k] as string).trim() : "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text("lastUpdated"))) throw new OverviewError(`OWID metadata: no release date${column ? ` for ${column}` : ""} — format changed?`);
  return { unit: text("unit"), lastUpdated: text("lastUpdated"), nextUpdate: text("nextUpdate") || null, citation: text("citationShort") };
}

export interface OwidStatistic extends OwidMeta {
  slug: string;
  label: string;
  betterWhen: "up" | "down";
  upstream: string;
  csvUrl: string;
  metadataUrl: string;
  /** One unit in the last decimal place the series is published with: smaller differences are rounding. */
  step: number;
  /** Direction of the last ten years (`assess`). */
  direction: Direction;
  /** The latest value and the ten years before it, oldest first; years without a value left out. */
  series: { year: number; v: number }[];
}

function refuseThePast(): void {
  if (asOfDay()) throw new NotBacktestable("owid", "Our World in Data serves each annual series as revised today, with no publication dates: what was known on a past day cannot be reconstructed");
}

/** One yearly statistic as published, with the unit and release date its source states. */
export async function owidStatistic(ind: Indicator): Promise<OwidStatistic> {
  refuseThePast();
  const metadataUrl = owidMetaUrl(ind.slug);
  const res = await fetch(metadataUrl, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, redirect: "follow" });
  if (!res.ok) throw new OverviewError(`OWID ${ind.slug} metadata request failed (${res.status})`, res.status);
  const meta = parseOwidMeta(await res.json(), ind.column);
  const points = await fetchIndicator(ind, true);
  const valid = points.flatMap((p) => (p.v === null ? [] : [{ year: Number(p.t), v: p.v }]));
  const last = valid[valid.length - 1];
  if (!last) throw new OverviewError(`OWID ${ind.slug}: no values`);
  const series = valid.filter((p) => p.year >= last.year - 10);
  const decimals = Math.max(...series.map((p) => String(p.v).split(".")[1]?.length ?? 0));
  return { slug: ind.slug, label: ind.label, betterWhen: ind.betterWhen, upstream: ind.upstream, ...meta, csvUrl: owidUrl(ind), metadataUrl, step: Number(`1e-${decimals}`), direction: assess(points, ind.betterWhen, ind.flatPct).direction, series };
}

async function getCsv(ind: Indicator, csvType: "filtered" | "full"): Promise<string> {
  const res = await fetch(owidUrl(ind, csvType), { headers: { "user-agent": USER_AGENT, accept: "text/csv" }, redirect: "follow" });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new OverviewError(`OWID ${ind.slug} request failed (${res.status})`, res.status, body.slice(0, 300));
  }
  return res.text();
}
