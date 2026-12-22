import { asOf, asOfCaveat, asOfDay } from "../clock.js";
import { USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";
import type { BBox, EonetEvent, FireDetection } from "../types.js";
import { addDays, assertBBox, clampWidth, heightFor } from "../util.js";

const WORLDVIEW_SNAPSHOT = "https://wvs.earthdata.nasa.gov/api/v1/snapshot";
const EONET_EVENTS = "https://eonet.gsfc.nasa.gov/api/v3/events";
const FIRMS_AREA = "https://firms.modaps.eosdis.nasa.gov/api/area/csv";

const FIRMS_AVAILABILITY = "https://firms.modaps.eosdis.nasa.gov/api/data_availability/csv";

/** NASA FIRMS data sources (near-real-time). */
export const FIRMS_SOURCES = [
  "VIIRS_SNPP_NRT",
  "VIIRS_NOAA20_NRT",
  "VIIRS_NOAA21_NRT",
  "MODIS_NRT",
] as const;

/** A satellite's whole record: `firesOn` picks the archive (`_SP`) or live (`_NRT`) feed by date. */
export const FIRMS_PLATFORMS = ["VIIRS_NOAA20", "VIIRS_NOAA21", "VIIRS_SNPP", "MODIS"] as const;
export type FirmsPlatform = (typeof FIRMS_PLATFORMS)[number];

/**
 * Friendly view name → ordered GIBS layer ids (first = bottom). No API key needed.
 * VIIRS layers are preferred over MODIS where possible: VIIRS has a wider daily swath, so
 * single-day snapshots avoid the black "no-data" wedges MODIS leaves at low latitudes.
 */
export const SNAPSHOT_LAYERS: Record<string, string[]> = {
  trueColor: ["VIIRS_SNPP_CorrectedReflectance_TrueColor"],
  trueColorModis: ["MODIS_Terra_CorrectedReflectance_TrueColor"],
  // VIIRS vegetation false-color (M11-I2-I1): healthy vegetation reds/oranges, water dark.
  falseColor: ["VIIRS_SNPP_CorrectedReflectance_BandsM11-I2-I1"],
  falseColorModis: ["MODIS_Terra_CorrectedReflectance_Bands721"],
  fires: [
    "VIIRS_SNPP_CorrectedReflectance_TrueColor",
    "VIIRS_SNPP_Thermal_Anomalies_375m_All",
  ],
};

export type SnapshotLayer = keyof typeof SNAPSHOT_LAYERS;

export interface SnapshotResult {
  dataBase64: string;
  mimeType: string;
  width: number;
  height: number;
  layers: string[];
  date: string;
  attribution: string;
}

/**
 * Render a true/false-color (or fire-overlay) snapshot from NASA Worldview / GIBS.
 * EPSG:4326 BBOX axis order is `south,west,north,east`.
 */
export async function snapshot(
  bbox: BBox,
  date: string,
  layerKey: string = "trueColor",
  width = 1024,
): Promise<SnapshotResult> {
  assertBBox(bbox);
  const layers = SNAPSHOT_LAYERS[layerKey];
  if (!layers) {
    throw new OverviewError(
      `unknown layer '${layerKey}'. Options: ${Object.keys(SNAPSHOT_LAYERS).join(", ")}`,
    );
  }
  const w = clampWidth(width);
  const h = heightFor(bbox, w);
  const [west, south, east, north] = bbox;

  const params = new URLSearchParams({
    REQUEST: "GetSnapshot",
    TIME: date,
    BBOX: `${south},${west},${north},${east}`,
    CRS: "EPSG:4326",
    LAYERS: layers.join(","),
    FORMAT: "image/jpeg",
    WIDTH: String(w),
    HEIGHT: String(h),
  });

  const url = `${WORLDVIEW_SNAPSHOT}?${params.toString()}`;
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  const contentType = res.headers.get("content-type") ?? "";
  if (!res.ok || !contentType.startsWith("image/")) {
    const body = await res.text().catch(() => "");
    throw new OverviewError(
      `Worldview snapshot failed (${res.status} ${contentType})`,
      res.status,
      body.slice(0, 500),
    );
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    dataBase64: buf.toString("base64"),
    mimeType: "image/jpeg",
    width: w,
    height: h,
    layers,
    date,
    attribution: "NASA EOSDIS GIBS / Worldview",
  };
}

export interface EventsQuery {
  status?: "open" | "closed" | "all";
  category?: string;
  bbox?: BBox;
  days?: number;
  limit?: number;
}

export interface RawGeometry {
  date?: string;
  type?: string;
  coordinates?: unknown;
  magnitudeValue?: number | null;
  magnitudeUnit?: string | null;
}
export interface RawEvent {
  id: string;
  title: string;
  closed?: string | null;
  link: string;
  categories?: Array<{ id?: string; title?: string }>;
  geometry?: RawGeometry[];
}

/** Fetch and normalize live natural-disaster events from NASA EONET v3. No key needed. */
export async function events(query: EventsQuery = {}): Promise<EonetEvent[]> {
  const params = new URLSearchParams();
  const pinned = asOf();
  if (pinned) {
    // As of a past date: ask by date window (EONET's `days` counts back from today), take open
    // and closed events alike, and decide below what was known and still open at that instant.
    params.set("status", "all");
    if (query.days != null) params.set("start", addDays(pinned.slice(0, 10), -query.days));
    params.set("end", pinned.slice(0, 10));
    asOfCaveat("eonet", "EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.");
  } else {
    params.set("status", query.status ?? "open");
    if (query.days != null) params.set("days", String(query.days));
  }
  if (query.limit != null) params.set("limit", String(query.limit));
  if (query.category) params.set("category", query.category);
  if (query.bbox) {
    assertBBox(query.bbox);
    const [west, south, east, north] = query.bbox;
    // EONET bbox: upper-left (lon,lat), lower-right (lon,lat) → west,north,east,south
    params.set("bbox", `${west},${north},${east},${south}`);
  }

  const url = `${EONET_EVENTS}?${params.toString()}`;
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new OverviewError(`EONET request failed (${res.status})`, res.status, body.slice(0, 500));
  }
  const data = (await res.json()) as { events?: RawEvent[] };
  const raw = pinned ? eventsAsOf(data.events ?? [], pinned, query.status ?? "open") : (data.events ?? []);
  return raw.map(normalizeEvent);
}

/** Pure: the events as they stood at `instant` — later positions dropped, a later closing undone. */
export function eventsAsOf(raw: RawEvent[], instant: string, status: "open" | "closed" | "all"): RawEvent[] {
  const at = Date.parse(instant);
  const out: RawEvent[] = [];
  for (const e of raw) {
    const geometry = (e.geometry ?? []).filter((g) => g.date != null && Date.parse(g.date) <= at);
    if (geometry.length === 0) continue; // not yet seen
    const closed = e.closed != null && Date.parse(e.closed) <= at ? e.closed : null;
    if ((status === "open" && closed) || (status === "closed" && !closed)) continue;
    out.push({ ...e, geometry, closed });
  }
  return out;
}

export interface FiresQuery {
  dayRange?: number;
  source?: string;
  date?: string;
}

/**
 * Fetch active-fire detections from NASA FIRMS for a bbox. Requires a (free) map key.
 * Area axis order is west,south,east,north — same as our internal BBox.
 */
export async function fires(
  mapKey: string,
  bbox: BBox,
  query: FiresQuery = {},
): Promise<FireDetection[]> {
  assertBBox(bbox);
  const [west, south, east, north] = bbox;
  const source = query.source ?? "VIIRS_SNPP_NRT";
  // FIRMS area API rejects day ranges above 5 ("Invalid day range. Expects [1..5]") — observed 2026-09-26.
  const dayRange = Math.max(1, Math.min(5, Math.round(query.dayRange ?? 1)));
  const area = `${west},${south},${east},${north}`;
  const pinned = asOf();
  if (pinned) return firesAsOf(mapKey, area, source, dayRange, query.date, pinned);
  let url = `${FIRMS_AREA}/${mapKey}/${source}/${area}/${dayRange}`;
  if (query.date) url += `/${query.date}`;

  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  const text = await res.text();
  if (!res.ok) {
    throw new OverviewError(`FIRMS request failed (${res.status})`, res.status, text.slice(0, 300));
  }
  return parseFiresCsv(text);
}

let availability: { day: string; ranges: Map<string, [from: string, to: string]> } | null = null;

/** First and last day each FIRMS source serves; fetched once per process and UTC day. */
async function firmsAvailability(mapKey: string): Promise<Map<string, [string, string]>> {
  const day = new Date().toISOString().slice(0, 10);
  if (availability?.day === day) return availability.ranges;
  const res = await fetch(`${FIRMS_AVAILABILITY}/${mapKey}/all`, { headers: { "user-agent": USER_AGENT } });
  const text = await res.text();
  if (!res.ok || !text.startsWith("data_id")) throw new OverviewError(`FIRMS data availability failed (${res.status})`, res.status, text.slice(0, 300));
  const ranges = new Map(text.trim().split(/\r?\n/).slice(1).map((l) => l.split(",")).map(([id, from, to]) => [id!, [from!, to!]] as [string, [string, string]]));
  availability = { day, ranges };
  return ranges;
}

/** Test hook: forget the cached availability table. */
export function resetFirmsAvailability(): void {
  availability = null;
}

/**
 * One satellite's detections for `dayRange` days from `date`, whatever their age: the live feed
 * only goes back a couple of months, older days come from the reprocessed archive. `sources`
 * says which feeds were asked, for which days; empty = FIRMS has no data for that satellite
 * then, which is not the same as "no fire".
 */
export async function firesOn(mapKey: string, platform: FirmsPlatform, bbox: BBox, date: string, dayRange: number): Promise<{ sources: { source: string; date: string; dayRange: number }[]; fires: FireDetection[] }> {
  const ranges = await firmsAvailability(mapKey);
  const sources: { source: string; date: string; dayRange: number }[] = [];
  const out: FireDetection[] = [];
  let from = date;
  const last = addDays(date, dayRange - 1);
  for (const source of [`${platform}_SP`, `${platform}_NRT`]) {
    const [min, max] = ranges.get(source) ?? ["9999", "0000"];
    const a = from > min ? from : min;
    const b = last < max ? last : max;
    if (a > b) continue;
    const days = Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
    sources.push({ source, date: a, dayRange: days });
    out.push(...(await fires(mapKey, bbox, { source, date: a, dayRange: days })));
    from = addDays(b, 1);
  }
  return { sources, fires: out };
}

// ---- FIRMS as of a past date ------------------------------------------------------------

/** Pure: the dataset that serves `source`'s sensor on `day` — the feed asked for, else its archive twin (`_SP`). */
export function firmsDatasetFor(source: string, day: string, ranges: ReadonlyMap<string, readonly [string, string]>): string | null {
  for (const id of [source, source.replace(/_NRT$/, "_SP")]) {
    const r = ranges.get(id);
    if (r && day >= r[0] && day <= r[1]) return id;
  }
  return null;
}

/**
 * The same query as of a past instant: one request per UTC day (so a replay stepping day by
 * day asks for each day once), from whichever dataset serves that day — near-real-time keeps
 * about two months, the standard-processing archive the years before. Nothing acquired after
 * the instant is returned, and no day after it is asked for.
 */
async function firesAsOf(mapKey: string, area: string, source: string, dayRange: number, date: string | undefined, instant: string): Promise<FireDetection[]> {
  const today = instant.slice(0, 10);
  const start = date ?? addDays(today, -(dayRange - 1));
  const ranges = await firmsAvailability(mapKey);
  const at = Date.parse(instant);
  const out: FireDetection[] = [];
  for (let i = 0; i < dayRange; i++) {
    const day = addDays(start, i);
    if (day > today) break;
    const dataset = firmsDatasetFor(source, day, ranges);
    if (!dataset) {
      asOfCaveat("firms", `no ${source.replace(/_NRT$/, "")} data is served for ${day.slice(0, 7)} (sensor not flying yet, or outside the archive); the query returned nothing for it.`);
      continue;
    }
    if (dataset.endsWith("_SP")) asOfCaveat("firms", `${dataset} (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.`);
    const res = await fetch(`${FIRMS_AREA}/${mapKey}/${dataset}/${area}/1/${day}`, { headers: { "user-agent": USER_AGENT } });
    const text = await res.text();
    if (!res.ok) throw new OverviewError(`FIRMS request failed (${res.status})`, res.status, text.slice(0, 300));
    for (const f of parseFiresCsv(text)) if (acquiredMs(f) <= at) out.push(f);
  }
  return out;
}

/** Acquisition instant of a detection (acq_time is HHMM UTC; missing → start of day). */
function acquiredMs(f: Pick<FireDetection, "acqDate" | "acqTime">): number {
  const t = (f.acqTime ?? "").padStart(4, "0");
  return Date.parse(`${f.acqDate}T${/^\d{4}$/.test(t) ? `${t.slice(0, 2)}:${t.slice(2)}` : "00:00"}:00Z`);
}

function toNum(s: string | undefined): number | null {
  if (s == null || s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// VIIRS reports confidence as single letters; MODIS reports 0–100. Normalize the letters
// to readable labels and keep numeric confidence as a number.
const VIIRS_CONF: Record<string, string> = { l: "low", n: "nominal", h: "high" };
function normalizeConfidence(raw: string): string | number | null {
  if (raw === "") return null;
  const n = Number(raw);
  if (Number.isFinite(n)) return n;
  return VIIRS_CONF[raw.toLowerCase()] ?? raw;
}

/** Parse a FIRMS CSV (VIIRS or MODIS) by header name so one parser handles both sensors. */
export function parseFiresCsv(csv: string): FireDetection[] {
  const lines = csv.trim().split(/\r?\n/);
  const head = lines[0];
  if (!head) return [];
  const header = head.split(",").map((h) => h.trim().toLowerCase());
  if (!header.includes("latitude") || !header.includes("longitude")) {
    // FIRMS returns plain-text errors (e.g. "Invalid MAP_KEY") instead of CSV.
    throw new OverviewError(`unexpected FIRMS response: ${head.slice(0, 200)}`);
  }
  const at = (name: string) => header.indexOf(name);
  const iLat = at("latitude");
  const iLon = at("longitude");
  const iBright = header.includes("bright_ti4") ? at("bright_ti4") : at("brightness");
  const iConf = at("confidence");
  const iDate = at("acq_date");
  const iTime = at("acq_time");
  const iFrp = at("frp");
  const iSat = at("satellite");
  const iDn = at("daynight");

  const out: FireDetection[] = [];
  for (let i = 1; i < lines.length; i++) {
    const row = lines[i];
    if (!row) continue;
    const c = row.split(",");
    const lat = toNum(c[iLat]);
    const lon = toNum(c[iLon]);
    if (lat === null || lon === null) continue;
    const rawConf = iConf >= 0 ? (c[iConf]?.trim() ?? "") : "";
    out.push({
      lat,
      lon,
      brightness: iBright >= 0 ? toNum(c[iBright]) : null,
      confidence: normalizeConfidence(rawConf),
      acqDate: iDate >= 0 ? (c[iDate]?.trim() ?? "") : "",
      acqTime: iTime >= 0 ? (c[iTime]?.trim() ?? null) : null,
      frp: iFrp >= 0 ? toNum(c[iFrp]) : null,
      satellite: iSat >= 0 ? (c[iSat]?.trim() ?? null) : null,
      daynight: iDn >= 0 ? (c[iDn]?.trim() || null) : null,
    });
  }
  return out;
}

function normalizeEvent(e: RawEvent): EonetEvent {
  const geos = e.geometry ?? [];
  const last = geos.length > 0 ? geos[geos.length - 1] : undefined;
  let coordinates: [number, number] | null = null;
  if (last?.type === "Point" && Array.isArray(last.coordinates) && last.coordinates.length >= 2) {
    const [lon, lat] = last.coordinates as number[];
    if (typeof lon === "number" && typeof lat === "number") coordinates = [lon, lat];
  }
  const ring = last?.type === "Polygon" && Array.isArray(last.coordinates) ? (last.coordinates as unknown[][])[0] : undefined;
  const pts = (Array.isArray(ring) ? ring : []).filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number");
  const edge = (i: 0 | 1, pick: (a: number, b: number) => number) => pts.reduce((m, p) => pick(m, p[i]), pts[0]![i]);
  const extent: BBox | undefined = pts.length ? [edge(0, Math.min), edge(1, Math.min), edge(0, Math.max), edge(1, Math.max)] : undefined;
  const magnitude =
    last?.magnitudeValue != null
      ? `${last.magnitudeValue}${last.magnitudeUnit ? " " + last.magnitudeUnit : ""}`
      : null;
  return {
    id: e.id,
    title: e.title,
    category: e.categories?.[0]?.title ?? "Unknown",
    closed: e.closed != null,
    lastDate: last?.date ?? null,
    coordinates,
    magnitude,
    link: e.link,
    ...(extent ? { extent } : {}),
  };
}
