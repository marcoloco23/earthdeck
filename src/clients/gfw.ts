// Global Forest Watch Data API client (data-api.globalforestwatch.org) — integrated
// deforestation alerts (GLAD-L + GLAD-S2 + RADD fused by UMD/WUR; daily, 10 m, 30°N–30°S).
// Auth is a free API key in the `x-api-key` header; data queries are SQL over the
// pseudo-table `results`, POSTed with a GeoJSON geometry. `latest` 307-redirects to the
// concrete daily version — fetch follows it, preserving method+body (307/308 semantics).

import { asOfCaveat, asOfDay } from "../clock.js";
import { USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";
import type { BBox } from "../types.js";
import { assertBBox } from "../util.js";

const GFW_API = "https://data-api.globalforestwatch.org";
export const GFW_ALERTS_DATASET = "gfw_integrated_alerts";
const DATE_FIELD = "gfw_integrated_alerts__date";
const CONF_FIELD = "gfw_integrated_alerts__confidence";

export const GFW_CONFIDENCES = ["nominal", "high", "highest"] as const;
export type GfwConfidence = (typeof GFW_CONFIDENCES)[number];

export interface GfwAlertsSummary {
  alertCount: number;
  areaHa: number | null;
  byConfidence: Partial<Record<GfwConfidence, { alertCount: number; areaHa: number | null }>>;
}

export interface GfwDailyCount {
  date: string; // YYYY-MM-DD
  count: number;
}

/** bbox → GeoJSON Polygon for the query body. */
export function bboxToPolygon(bbox: BBox): { type: "Polygon"; coordinates: number[][][] } {
  const [w, s, e, n] = bbox;
  return {
    type: "Polygon",
    coordinates: [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ],
  };
}

/**
 * The WHERE clause for a window + minimum confidence (nominal < high < highest). The GFW
 * SQL dialect rejects `IN` ("Unsupported filter operator") and numeric comparison against
 * encoded fields — string equality OR-chained is the form it accepts (verified live).
 */
export function alertsWhere(dateFrom: string, minConfidence: GfwConfidence, dateTo?: string): string {
  let where = `${DATE_FIELD} >= '${dateFrom}'`;
  if (dateTo) where += ` AND ${DATE_FIELD} <= '${dateTo}'`;
  if (minConfidence !== "nominal") {
    const allowed = GFW_CONFIDENCES.slice(GFW_CONFIDENCES.indexOf(minConfidence));
    where += ` AND (${allowed.map((c) => `${CONF_FIELD} = '${c}'`).join(" OR ")})`;
  }
  return where;
}

// NOTE: the GFW SQL engine ignores `AS` aliases — COUNT(*) comes back as `count` and
// SUM(area__ha) as `area__ha` (verified live), so the SQL stays alias-free.

/** Totals + area grouped by confidence level. */
export function alertsSummarySql(dateFrom: string, minConfidence: GfwConfidence, dateTo?: string): string {
  return (
    `SELECT ${CONF_FIELD}, COUNT(*), SUM(area__ha) FROM results ` +
    `WHERE ${alertsWhere(dateFrom, minConfidence, dateTo)} GROUP BY ${CONF_FIELD}`
  );
}

/** Daily alert counts (drives the dashboard series chart). */
export function alertsDailySql(dateFrom: string, minConfidence: GfwConfidence, dateTo?: string): string {
  return (
    `SELECT ${DATE_FIELD}, COUNT(*) FROM results ` +
    `WHERE ${alertsWhere(dateFrom, minConfidence, dateTo)} GROUP BY ${DATE_FIELD} ORDER BY ${DATE_FIELD}`
  );
}

/** Fold the GROUP BY confidence rows into a summary (rows may be empty → zero alerts). */
export function parseSummaryRows(rows: Array<Record<string, unknown>>): GfwAlertsSummary {
  const byConfidence: GfwAlertsSummary["byConfidence"] = {};
  let alertCount = 0;
  let areaHa = 0;
  let sawArea = false;
  for (const row of rows) {
    const conf = String(row[CONF_FIELD] ?? "");
    const count = Number(row.count ?? 0);
    const area = row.area__ha == null ? null : Number(row.area__ha);
    if (!Number.isFinite(count)) continue;
    alertCount += count;
    if (area != null && Number.isFinite(area)) {
      areaHa += area;
      sawArea = true;
    }
    if ((GFW_CONFIDENCES as readonly string[]).includes(conf)) {
      byConfidence[conf as GfwConfidence] = {
        alertCount: count,
        areaHa: area != null && Number.isFinite(area) ? Math.round(area * 100) / 100 : null,
      };
    }
  }
  return {
    alertCount,
    areaHa: sawArea ? Math.round(areaHa * 100) / 100 : null,
    byConfidence,
  };
}

/** Parse GROUP BY date rows into a daily series (dates normalized to YYYY-MM-DD). */
export function parseDailyRows(rows: Array<Record<string, unknown>>): GfwDailyCount[] {
  const out: GfwDailyCount[] = [];
  for (const row of rows) {
    const raw = String(row[DATE_FIELD] ?? "");
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    const count = Number(row.count ?? NaN);
    if (!m || !Number.isFinite(count)) continue;
    out.push({ date: m[1]!, count });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * POST a SQL query against a GFW dataset with a GeoJSON geometry. Returns the data rows.
 *
 * Two live-verified gateway quirks: requests need an `origin` header to pass key checks
 * (even for keys minted with no domain restriction — `localhost` is the documented value
 * for non-browser use), and a valid key occasionally still draws a transient 403, so one
 * 403/401 gets retried before we conclude the key is bad.
 */
export async function gfwQuery(
  apiKey: string,
  dataset: string,
  sql: string,
  geometry: unknown,
): Promise<Array<Record<string, unknown>>> {
  const send = () =>
    fetch(`${GFW_API}/dataset/${dataset}/latest/query/json`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        origin: "localhost",
        "content-type": "application/json",
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify({ sql, geometry }),
    });
  let res = await send();
  if (res.status === 401 || res.status === 403) res = await send();
  const text = await res.text();
  if (res.status === 401 || res.status === 403) {
    throw new OverviewError(
      "GFW API key was rejected. Check GFW_API_KEY, or mint a new key: " +
        "https://www.globalforestwatch.org/help/developers/guides/create-and-use-an-api-key/",
      res.status,
      text.slice(0, 300),
    );
  }
  if (!res.ok) {
    throw new OverviewError(`GFW query failed (${res.status})`, res.status, text.slice(0, 300));
  }
  const j = JSON.parse(text) as { data?: Array<Record<string, unknown>> };
  return j.data ?? [];
}

/** Integrated alerts for a bbox: summary + daily counts (two queries, in parallel). */
export async function integratedAlerts(
  apiKey: string,
  bbox: BBox,
  dateFrom: string,
  minConfidence: GfwConfidence,
  /** Inclusive last day (YYYY-MM-DD); omitted = up to the latest alert. */
  dateTo?: string,
): Promise<{ summary: GfwAlertsSummary; daily: GfwDailyCount[] }> {
  assertBBox(bbox);
  const geometry = bboxToPolygon(bbox);
  const pinned = asOfDay();
  if (pinned) {
    // "Up to the latest alert" must not reach past a backtest's simulated day.
    if (!dateTo || dateTo > pinned) dateTo = pinned;
    asOfCaveat("gfw-integrated-alerts", "today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.");
  }
  const [summaryRows, dailyRows] = await Promise.all([
    gfwQuery(apiKey, GFW_ALERTS_DATASET, alertsSummarySql(dateFrom, minConfidence, dateTo), geometry),
    gfwQuery(apiKey, GFW_ALERTS_DATASET, alertsDailySql(dateFrom, minConfidence, dateTo), geometry),
  ]);
  return { summary: parseSummaryRows(summaryRows), daily: parseDailyRows(dailyRows) };
}

// ---- A place against its own past ---------------------------------------------------------------

/** One day's alerts at one confidence level. */
export interface GfwDayRow {
  date: string; // YYYY-MM-DD
  confidence: GfwConfidence;
  count: number;
  areaHa: number;
}

/** Alert count and area per day and confidence level: one query answers for a window and for the years before it. */
export function alertsByDaySql(dateFrom: string, minConfidence: GfwConfidence, dateTo: string): string {
  return (
    `SELECT ${DATE_FIELD}, ${CONF_FIELD}, COUNT(*), SUM(area__ha) FROM results ` +
    `WHERE ${alertsWhere(dateFrom, minConfidence, dateTo)} GROUP BY ${DATE_FIELD}, ${CONF_FIELD} ORDER BY ${DATE_FIELD}`
  );
}

export function parseDayRows(rows: Array<Record<string, unknown>>): GfwDayRow[] {
  const out: GfwDayRow[] = [];
  for (const row of rows) {
    const m = String(row[DATE_FIELD] ?? "").match(/^(\d{4}-\d{2}-\d{2})/);
    const confidence = String(row[CONF_FIELD] ?? "") as GfwConfidence;
    const count = Number(row.count ?? NaN);
    const areaHa = Number(row.area__ha ?? 0);
    if (!m || !Number.isFinite(count) || !GFW_CONFIDENCES.includes(confidence)) continue;
    out.push({ date: m[1]!, confidence, count, areaHa: Number.isFinite(areaHa) ? areaHa : 0 });
  }
  return out;
}

/** The radar alerts (RADD) joined the integrated layer in January 2020 outside Africa; earlier years are not comparable. */
export const GFW_HISTORY_START = "2020-01-01";

export interface GfwOwnHistory {
  /** First and last day of the history: the years before the window, never overlapping it. */
  from: string;
  to: string;
  years: number;
  /** The window of the same length with the most alerted area in that history (null: no alerts at all). */
  record: { areaHa: number; from: string; to: string } | null;
  /** The same dates one, two, … years earlier (windows that fit inside the history). */
  sameSeason: { from: string; to: string; areaHa: number }[];
}

const DAY_MS = 86_400_000;
const dayNo = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const dayOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/**
 * Where a window [windowFrom, windowTo] stands against the history before it: the highest total of
 * any window of the same length in [historyFrom, windowFrom), and the same dates in earlier years. Pure.
 */
export function ownHistory(days: { date: string; areaHa: number }[], historyFrom: string, windowFrom: string, windowTo: string): GfwOwnHistory {
  const first = dayNo(historyFrom);
  const end = dayNo(windowFrom) - 1; // last day of the history
  const len = dayNo(windowTo) - dayNo(windowFrom) + 1;
  const n = Math.max(0, end - first + 1);
  // sum[i] = area on the first i days of the history
  const sum = new Float64Array(n + 1);
  for (const d of days) {
    const i = dayNo(d.date) - first;
    if (i >= 0 && i < n) sum[i + 1]! += d.areaHa;
  }
  for (let i = 1; i <= n; i++) sum[i]! += sum[i - 1]!;
  const total = (startIdx: number) => sum[startIdx + len]! - sum[startIdx]!;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  let best = -1;
  let bestHa = 0;
  for (let i = 0; i + len <= n; i++) {
    const v = total(i);
    if (v > bestHa) [best, bestHa] = [i, v];
  }
  const sameSeason: GfwOwnHistory["sameSeason"] = [];
  for (let k = 1; ; k++) {
    const i = dayNo(windowFrom) - 365 * k - first;
    if (i < 0 || i + len > n) break;
    sameSeason.push({ from: dayOf(first + i), to: dayOf(first + i + len - 1), areaHa: r2(total(i)) });
  }
  return {
    from: historyFrom,
    to: dayOf(end),
    years: Math.round((n / 365.25) * 10) / 10,
    record: best < 0 ? null : { areaHa: r2(bestHa), from: dayOf(first + best), to: dayOf(first + best + len - 1) },
    sameSeason,
  };
}

/**
 * Integrated alerts for a window and, from the same query, the place's own history before it
 * (up to `historyYears` years back, never before GFW_HISTORY_START).
 */
export async function integratedAlertsWithHistory(
  apiKey: string,
  bbox: BBox,
  dateFrom: string,
  minConfidence: GfwConfidence,
  dateTo: string,
  historyYears: number,
): Promise<{ summary: GfwAlertsSummary; daily: GfwDailyCount[]; history: GfwOwnHistory }> {
  assertBBox(bbox);
  const pinned = asOfDay();
  if (pinned) {
    if (dateTo > pinned) dateTo = pinned;
    asOfCaveat("gfw-integrated-alerts", "today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.");
  }
  const back = dayOf(dayNo(dateFrom) - Math.round(historyYears * 365.25));
  const historyFrom = back < GFW_HISTORY_START ? GFW_HISTORY_START : back;
  const rows = parseDayRows(await gfwQuery(apiKey, GFW_ALERTS_DATASET, alertsByDaySql(historyFrom, minConfidence, dateTo), bboxToPolygon(bbox)));
  const inWindow = rows.filter((r) => r.date >= dateFrom);
  const byConfidence: GfwAlertsSummary["byConfidence"] = {};
  const perDay = new Map<string, number>();
  for (const r of inWindow) {
    const c = (byConfidence[r.confidence] ??= { alertCount: 0, areaHa: 0 });
    c.alertCount += r.count;
    c.areaHa = Math.round((c.areaHa! + r.areaHa) * 100) / 100;
    perDay.set(r.date, (perDay.get(r.date) ?? 0) + r.count);
  }
  const perDayArea = new Map<string, number>();
  for (const r of rows) if (r.date < dateFrom) perDayArea.set(r.date, (perDayArea.get(r.date) ?? 0) + r.areaHa);
  return {
    summary: {
      alertCount: inWindow.reduce((a, r) => a + r.count, 0),
      areaHa: inWindow.length ? Math.round(inWindow.reduce((a, r) => a + r.areaHa, 0) * 100) / 100 : null,
      byConfidence,
    },
    daily: [...perDay].map(([date, count]) => ({ date, count })),
    history: ownHistory([...perDayArea].map(([date, areaHa]) => ({ date, areaHa })), historyFrom, dateFrom, dateTo),
  };
}

// ---- VIIRS active fires, all years in one request -------------------------------------------------

export const GFW_FIRES_DATASET = "nasa_viirs_fire_alerts";
/** Suomi NPP's VIIRS (NASA product VNP14IMGT), which this table holds, began in January 2012. */
export const GFW_FIRES_START = "2012-01-20";

/** Detections at or above `minFrp` megawatts in a box between two days: [longitude, latitude, day]. */
export async function viirsHotDetections(apiKey: string, bbox: BBox, dateFrom: string, dateTo: string, minFrp: number): Promise<[lon: number, lat: number, day: string][]> {
  assertBBox(bbox);
  if (!Number.isFinite(minFrp)) throw new OverviewError("minFrp must be a number");
  // `frp__MW` needs its quotes: the engine lower-cases bare names (verified live 2026-12-22).
  const sql = `SELECT longitude, latitude, alert__date FROM results WHERE alert__date >= '${dateFrom}' AND alert__date <= '${dateTo}' AND "frp__MW" >= ${minFrp}`;
  const rows = await gfwQuery(apiKey, GFW_FIRES_DATASET, sql, bboxToPolygon(bbox));
  const out: [number, number, string][] = [];
  for (const r of rows) {
    const [lon, lat, day] = [Number(r.longitude), Number(r.latitude), String(r.alert__date ?? "").slice(0, 10)];
    if (Number.isFinite(lon) && Number.isFinite(lat) && /^\d{4}-\d{2}-\d{2}$/.test(day)) out.push([lon, lat, day]);
  }
  return out;
}

/**
 * The same, with each detection's time of day: [longitude, latitude, day, HHMM (UTC)]. A separate query so the
 * requests `viirsHotDetections` makes stay as they are. The table stores the time as text without leading zeros
 * ("750" is 07:50, "30" is 00:30; verified live 2026-12-22), so it is padded here and never compared in SQL.
 */
export async function viirsHotDetectionsTimed(apiKey: string, bbox: BBox, dateFrom: string, dateTo: string, minFrp: number): Promise<[lon: number, lat: number, day: string, hhmm: string][]> {
  assertBBox(bbox);
  if (!Number.isFinite(minFrp)) throw new OverviewError("minFrp must be a number");
  const sql = `SELECT longitude, latitude, alert__date, alert__time_utc FROM results WHERE alert__date >= '${dateFrom}' AND alert__date <= '${dateTo}' AND "frp__MW" >= ${minFrp}`;
  const rows = await gfwQuery(apiKey, GFW_FIRES_DATASET, sql, bboxToPolygon(bbox));
  const out: [number, number, string, string][] = [];
  for (const r of rows) {
    const [lon, lat, day, time] = [Number(r.longitude), Number(r.latitude), String(r.alert__date ?? "").slice(0, 10), String(r.alert__time_utc ?? "").trim()];
    if (Number.isFinite(lon) && Number.isFinite(lat) && /^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d{1,4}$/.test(time)) out.push([lon, lat, day, time.padStart(4, "0")]);
  }
  return out;
}
