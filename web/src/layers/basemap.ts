// The zoom-dependent basemap shared by the public site's map (web/src/site/map/explore.ts) and the
// live dashboard map (web/src/map.ts): today's NASA imagery (filling in over yesterday's) when zoomed out, a sharp 10 m
// cloud-free Sentinel-2 mosaic when zoomed in, and light OpenStreetMap place names + roads on top.
//
//   new maplibregl.Map({ style: basemapStyle(), … });   // sources + layers + glyphs, globe
//   mountBasemapCaption(map);                            // "what am I looking at" note, per zoom
//
// Keyless only by default. Sources (verified live 2026-09-27):
//   z0–9   NASA GIBS VIIRS NOAA-20 Corrected Reflectance true colour, by day (Level9 = 375 m) — public
//          domain. (Not SNPP: GIBS has had no SNPP true colour since Nov 2026, checked 2026-12-22.)
//          With `live: true` the last complete UTC day (yesterday; two days back before 06 UTC) and
//          the passes since are drawn over NASA's cloud-free Blue Marble, through the `gibs-live://`
//          protocol, which turns GIBS's no-data black transparent in the browser. So a missing day,
//          a gap or the polar night shows the Blue Marble, never a black hole, and the globe fills in
//          with today as the satellite passes. Without it (old browsers): the last complete day alone.
//   z6–14  EOxCloudless (Sentinel-2 cloudless) 2025, 10 m, whole Earth — CC BY-NC-SA 4.0, free for
//          non-commercial use with the attribution below, verbatim (https://cloudless.eox.at/license-non-commercial).
//          The 2016 layer (`s2cloudless_3857`) is CC BY 4.0 if the site ever becomes commercial.
//          Fades in over GIBS across z6–8 (raster-opacity by zoom, no pop).
//   labels OpenFreeMap vector tiles (OpenMapTiles schema, OSM data, ODbL) — only the `place` and
//          `transportation` layers are drawn; no basemap style is fetched (one TileJSON + tiles + glyphs).
//          Below z3.5 only country names are shown, and those come from a short list in the bundle
//          (countries.ts, taken from the same tiles), so the first view of the globe loads no vector tile:
//          MapLibre fetches a source's tiles only while one of its layers is inside its zoom range.
//
// Deep zoom (public site only, off without a key): Esri World Imagery, the ONE source here that is not
// open data. It is commercial, its pictures are undated and can be years old, and it is never evidence.
// Nothing of it is in the style: the site adds it at run time (web/src/site/map/explore.ts) from Esri's
// own style document, so the tile address and the credit line are always Esri's current ones. See
// "deep zoom" below and docs/runbook.md ("Deep-zoom imagery").

import type { ExpressionSpecification, IControl, LayerSpecification, Map as MlMap, SourceSpecification, StyleSpecification } from "maplibre-gl";
import { COUNTRIES } from "./countries.js";

export interface BasemapEntry {
  id: string;
  tiles: string[];
  /** Deepest zoom the provider has real tiles for — MapLibre overzooms past it instead of requesting 404s. */
  maxzoom: number;
  /** Zoom span over which this layer fades in over the one below. Absent = the base, always opaque. */
  fadeIn?: [number, number];
  attribution: string;
  /** Map-corner note while this layer is the one you see — so a mosaic is never taken for today. */
  caption: string;
  /** Dated layers with holes, drawn right above this one (bottom → top), same zoom span. */
  overlays?: { id: string; tiles: string[]; maxzoom: number }[];
  /** Stay drawn under the sharper entry at every zoom: that one has holes (the EOX mosaic is empty over open ocean), and a hole must show sea, not nothing. */
  keep?: boolean;
  /** The caption while none of the overlays has a single tile to show. */
  bareCaption?: string;
}

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const EOX_YEAR = 2025;
const OFM = "https://tiles.openfreemap.org";
const DAY_MS = 86_400_000;

/** The GIBS day to show: the last UTC day whose passes are all in (yesterday; two days back before 06 UTC). */
export function gibsDay(now: Date): string {
  const back = now.getUTCHours() < 6 ? 2 : 1;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - back * DAY_MS).toISOString().slice(0, 10);
}

const fmtDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** URL scheme whose tiles get GIBS's no-data black made transparent (see `registerLiveImagery`). */
export const LIVE_SCHEME = "gibs-live";
/** One day of true colour from NOAA-20 (daily passes, whole Earth). */
export const dayTiles = (day: string, scheme = "https") =>
  `${scheme}://${GIBS.slice("https://".length)}/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${day}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`;
const BLUE_MARBLE = `${GIBS}/BlueMarble_ShadedRelief_Bathymetry/default/2004-08/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`;
const OVERLAY = "bm-day-";

/** The UTC days after the complete base day, up to today (oldest first): today's passes, and yesterday's
 *  too before 06 UTC — the partial days drawn over the base. */
export function liveDays(now: Date): string[] {
  const out: string[] = [];
  const today = now.toISOString().slice(0, 10);
  for (let t = Date.parse(`${gibsDay(now)}T00:00:00Z`) + DAY_MS; ; t += DAY_MS) {
    const d = new Date(t).toISOString().slice(0, 10);
    out.push(d);
    if (d >= today) return out;
  }
}

/** The days `todayOverlays` draws, as a reader is told them ("Dec 22 to today"). */
export const liveSpan = (now: Date = new Date()): string => `${fmtDay(gibsDay(now))} to today`;

/**
 * Today's real picture as its own stack of layers (oldest first), for a map whose base is the
 * cloud-free one: the last complete day and the passes since, each with GIBS's no-data made clear
 * (`gibs-live://`, needs `registerLiveImagery`), so a gap shows the land below, not a black hole.
 */
export function todayOverlays(now: Date = new Date()): { id: string; tiles: string[]; maxzoom: number }[] {
  return [gibsDay(now), ...liveDays(now)].map((d) => ({ id: `${OVERLAY}${d}`, tiles: [dayTiles(d, LIVE_SCHEME)], maxzoom: 9 }));
}

/**
 * Bottom → top. Later entries fade in over earlier ones as you zoom in. `live` adds today's passes.
 * `clear` is the public site's default: NASA's cloud-free Blue Marble when zoomed out, so the land
 * is always visible and the first picture never changes under the reader; the day's real, cloudy
 * picture is then a layer the reader switches on (`todayOverlays`).
 */
export function basemaps(now: Date = new Date(), live = false, clear = false): BasemapEntry[] {
  const day = gibsDay(now);
  const daily: BasemapEntry = { id: "bm-gibs", tiles: [dayTiles(day)], maxzoom: 9, attribution: `NASA EOSDIS GIBS, VIIRS ${day}`, caption: `Satellite view, ${fmtDay(day)} (NASA)` };
  return [
    clear
      ? { id: "bm-gibs", tiles: [live ? BLUE_MARBLE.replace("https", CAP_SCHEME) : BLUE_MARBLE], maxzoom: 8, keep: true, attribution: "NASA Blue Marble (EOSDIS GIBS)", caption: "Cloud-free composite, not a recent image (NASA Blue Marble)" }
      : !live
      ? daily
      : {
          ...daily,
          tiles: [BLUE_MARBLE],
          maxzoom: 8,
          attribution: `NASA EOSDIS GIBS, VIIRS ${day} to today, over Blue Marble`,
          caption: `Satellite view, ${fmtDay(day)} to today (NASA)`,
          bareCaption: "NASA Blue Marble, not a recent image",
          overlays: [day, ...liveDays(now)].map((d) => ({ id: `${OVERLAY}${d}`, tiles: [dayTiles(d, LIVE_SCHEME)], maxzoom: 9 })),
        },
    {
      id: "bm-eox",
      tiles: [`https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-${EOX_YEAR}_3857/default/g/{z}/{y}/{x}.jpg`],
      maxzoom: 14,
      fadeIn: [6, 8],
      attribution: `<a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data ${EOX_YEAR})</a> · CC BY-NC-SA 4.0`,
      caption: `Cloud-free mosaic, Sentinel-2 ${EOX_YEAR} (EOX)`,
    },
  ];
}

/** raster-opacity for an entry: a zoom ramp from 0 to 1 over its fade span, or 1 for the base. */
export function opacityFor(b: BasemapEntry): number | ExpressionSpecification {
  return b.fadeIn ? ["interpolate", ["linear"], ["zoom"], b.fadeIn[0], 0, b.fadeIn[1], 1] : 1;
}

/** Which entry you are mostly looking at: the topmost one past the middle of its fade. */
export function activeAt(zoom: number, list: BasemapEntry[]): BasemapEntry | undefined {
  let on = list[0];
  for (const b of list) if (b.fadeIn && zoom >= (b.fadeIn[0] + b.fadeIn[1]) / 2) on = b;
  return on;
}

/** What the reader is looking at; `daily` = at least one dated tile has arrived. */
export function captionAt(zoom: number, list: BasemapEntry[], daily = true): string {
  const b = activeAt(zoom, list);
  return (daily ? undefined : b?.bareCaption) ?? b?.caption ?? "";
}

/** Raster layers: each drawn from its fade start, and dropped (no more fetching) once the next one is opaque.
 *  An entry's overlays sit right above it with the same zoom span. */
function rasterLayers(list: BasemapEntry[]): LayerSpecification[] {
  return list.flatMap((b, i) => {
    const next = list[i + 1];
    const layer = (id: string): LayerSpecification => {
      const l: LayerSpecification = { id, type: "raster", source: id, paint: { "raster-opacity": opacityFor(b), "raster-fade-duration": 200 } };
      if (b.fadeIn) l.minzoom = b.fadeIn[0];
      if (next?.fadeIn && !b.keep) l.maxzoom = next.fadeIn[1] + 1;
      return l;
    };
    return [layer(b.id), ...(b.overlays ?? []).map((o) => layer(o.id))];
  });
}

/** Make GIBS's no-data (pure black, give or take JPEG noise) transparent, in place. Returns pixels changed. */
export function knockOutNoData(rgba: Uint8ClampedArray, max = 8): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i]! <= max && rgba[i + 1]! <= max && rgba[i + 2]! <= max) {
      rgba[i + 3] = 0;
      n++;
    }
  }
  return n;
}

/**
 * URL scheme for layers that are looked at from above a pole. A web-map tile ends at 85°, and MapLibre's
 * globe fills the cap beyond by stretching the tile's last row of pixels up to the pole: a fan of streaks
 * that is not data. Tiles of this scheme lose that fan. An overlay (PNG) gets its last rows cleared, so the
 * cap shows the Earth below; the base picture (JPEG) gets them evened out to one colour, their own average.
 * Sixteen rows, because the far-away cap is drawn from the tile's reduced copies, where rows are averaged.
 */
export const CAP_SCHEME = "gibs-cap";
const CAP_ROWS = 16;

/** Which edge of the world a `…/{z}/{y}/{x}.png` tile touches, if any. */
export function poleEdge(url: string): "north" | "south" | null {
  const m = /\/(\d+)\/(\d+)\/\d+\.\w+$/.exec(url);
  if (!m) return null;
  const [z, y] = [Number(m[1]), Number(m[2])];
  return y === 0 ? "north" : y === 2 ** z - 1 ? "south" : null;
}

/** Make the `rows` pixel rows at a tile's polar edge transparent. */
export function clearPoleRows(rgba: Uint8ClampedArray, width: number, edge: "north" | "south", rows = CAP_ROWS): void {
  const from = edge === "north" ? 0 : rgba.length - rows * width * 4;
  for (let i = from + 3; i < from + rows * width * 4; i += 4) rgba[i] = 0;
}

/**
 * Even out the `rows` pixel rows at a tile's polar edge: the outermost row becomes the average colour of
 * the first row left alone, and the rows between blend into it, so no seam shows where the picture ends.
 */
export function evenPoleRows(rgba: Uint8ClampedArray, width: number, edge: "north" | "south", rows = CAP_ROWS): void {
  const height = rgba.length / 4 / width;
  const row = (k: number) => (edge === "north" ? k : height - 1 - k) * width * 4; // k counts in from the pole
  const mean = [0, 0, 0];
  for (let x = 0, at = row(rows); x < width; x++) for (let c = 0; c < 3; c++) mean[c]! += rgba[at + x * 4 + c]! / width;
  for (let k = 0; k < rows; k++) {
    const own = k / rows; // 0 at the pole's edge, towards 1 where the picture goes on
    for (let x = 0, at = row(k), src = row(rows); x < width; x++) for (let c = 0; c < 3; c++) rgba[at + x * 4 + c] = mean[c]! * (1 - own) + rgba[src + x * 4 + c]! * own;
  }
}

// Browser canvas APIs, typed locally: the test build has no DOM lib.
interface Bmp { width: number; height: number; close(): void }
interface Ctx2d {
  drawImage(b: Bmp, x: number, y: number): void;
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
  putImageData(d: { data: Uint8ClampedArray }, x: number, y: number): void;
}
interface Canvas { width: number; height: number; getContext(k: "2d", o: object): Ctx2d | null; convertToBlob(o: { type: string }): Promise<Blob> }
const web = globalThis as unknown as { OffscreenCanvas?: new (w: number, h: number) => Canvas; createImageBitmap?: (b: Blob) => Promise<Bmp> };

/** Can this browser run the `gibs-live://` protocol? (OffscreenCanvas + createImageBitmap.) */
export const liveImagerySupported = (): boolean => !!web.OffscreenCanvas && !!web.createImageBitmap;

type AddProtocol = (name: string, load: (req: { url: string }, abort: AbortController) => Promise<{ data: ArrayBuffer }>) => void;
let registered = false;

/**
 * Register `gibs-live://` (and `gibs-cap://`) once: fetch the https tile, make its no-data black transparent, hand MapLibre a
 * PNG. Returns whether live imagery can be used (pass it to basemapStyle/mountBasemapCaption as `live`).
 */
export function registerLiveImagery(ml: { addProtocol: AddProtocol }): boolean {
  if (!liveImagerySupported()) return false;
  if (registered) return true;
  registered = true;
  ml.addProtocol(LIVE_SCHEME, async (req, abort) => {
    const res = await fetch(`https${req.url.slice(LIVE_SCHEME.length)}`, { signal: abort.signal });
    if (!res.ok) throw new Error(`${res.status} ${req.url}`);
    const bmp = await web.createImageBitmap!(await res.blob());
    const canvas = new web.OffscreenCanvas!(bmp.width, bmp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    knockOutNoData(img.data);
    ctx.putImageData(img, 0, 0);
    return { data: await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer() };
  });
  ml.addProtocol(CAP_SCHEME, async (req, abort) => {
    const res = await fetch(`https${req.url.slice(CAP_SCHEME.length)}`, { signal: abort.signal });
    if (!res.ok) throw new Error(`${res.status} ${req.url}`);
    const edge = poleEdge(req.url);
    if (!edge) return { data: await res.arrayBuffer() };
    const bmp = await web.createImageBitmap!(await res.blob());
    const canvas = new web.OffscreenCanvas!(bmp.width, bmp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (/\.png$/.test(req.url)) clearPoleRows(img.data, canvas.width, edge);
    else evenPoleRows(img.data, canvas.width, edge);
    ctx.putImageData(img, 0, 0);
    return { data: await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer() };
  });
  return true;
}

// ---- labels + roads (OpenFreeMap, OpenMapTiles schema) --------------------------------------------------

const LABEL_SRC = "bm-ofm";
const FAR_SRC = "bm-countries";
/** Below this zoom the country names come from the bundle, from it on from the tiles. */
const FAR_BELOW = 3.5;
/** Insert per-case overlays below this layer so roads and names stay on top. */
export const BASEMAP_LABELS_BELOW = "bm-roads";
const NAME: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];
const FG_1 = "#e7ecf3"; // --fg-1
const FG_2 = "#c3cbd6"; // between --fg-1 and --fg-2: secondary, still legible over bright imagery
const HALO = "rgba(7, 9, 13, 0.85)"; // --bg-0
const text = { "text-color": FG_1, "text-halo-color": HALO, "text-halo-width": 1.4, "text-halo-blur": 0.4 };
const place = (id: string, cls: string[], minzoom: number, maxzoom: number, font: string, size: ExpressionSpecification, extra: Record<string, unknown> = {}): LayerSpecification =>
  ({
    id,
    type: "symbol",
    source: LABEL_SRC,
    "source-layer": "place",
    minzoom,
    maxzoom,
    filter: ["in", ["get", "class"], ["literal", cls]],
    layout: { "text-field": NAME, "text-font": [font], "text-size": size, "text-max-width": 8, "symbol-sort-key": ["coalesce", ["get", "rank"], 99], ...extra },
    paint: text,
  }) as LayerSpecification;

function labelLayers(): LayerSpecification[] {
  const z = (...stops: number[]) => ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification;
  return [
    {
      id: BASEMAP_LABELS_BELOW,
      type: "line",
      source: LABEL_SRC,
      "source-layer": "transportation",
      minzoom: 10,
      filter: ["all", ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary", "tertiary", "minor"]]], ["!=", ["get", "brunnel"], "tunnel"]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": FG_1,
        "line-opacity": z(10, 0.25, 13, 0.45),
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["match", ["get", "class"], ["motorway", "trunk"], 0.9, 0.4], 16, ["match", ["get", "class"], ["motorway", "trunk", "primary"], 2.4, 1.2]],
      },
    },
    place("bm-village", ["village"], 11, 24, "Noto Sans Regular", z(11, 10.5, 15, 13)),
    place("bm-town", ["town"], 8, 24, "Noto Sans Regular", z(8, 11, 14, 14)),
    place("bm-city", ["city"], 3.5, 24, "Noto Sans Regular", z(4, 11, 10, 16)),
    { ...place("bm-state", ["state"], 4, 8, "Noto Sans Italic", z(4, 10, 7, 12), { "text-transform": "uppercase", "text-letter-spacing": 0.08 }), paint: { ...text, "text-color": FG_2 } } as LayerSpecification,
    place("bm-country", ["country"], FAR_BELOW, 7, "Noto Sans Bold", z(2, 10, 6, 14), { "text-transform": "uppercase", "text-letter-spacing": 0.1 }),
    farCountries(place("bm-country-far", ["country"], 1.5, FAR_BELOW, "Noto Sans Bold", z(2, 10, 6, 14), { "text-transform": "uppercase", "text-letter-spacing": 0.1 })),
  ];
}

/** The same names from the bundled list, each from the zoom at which the tiles would first carry it. */
function farCountries(like: LayerSpecification): LayerSpecification {
  const { "source-layer": _tiles, ...rest } = like as LayerSpecification & { "source-layer"?: string };
  return { ...rest, source: FAR_SRC, filter: ["<=", ["get", "z"], ["zoom"]] } as LayerSpecification;
}

export interface BasemapOptions {
  now?: Date;
  /** Draw today's passes over the base day (needs `registerLiveImagery` to have returned true). */
  live?: boolean;
  /** The cloud-free base (see `basemaps`); `live` then only says that its polar rows can be evened out (`gibs-cap://`). */
  clear?: boolean;
}

/** A complete globe style: imagery stack + OpenFreeMap names/roads. Callers may spread extra fields (sky). */
export function basemapStyle(opts: BasemapOptions = {}): StyleSpecification {
  const list = basemaps(opts.now, opts.live, opts.clear);
  const sources: Record<string, SourceSpecification> = {};
  for (const b of list) {
    sources[b.id] = { type: "raster", tiles: b.tiles, tileSize: 256, maxzoom: b.maxzoom, attribution: b.attribution };
    for (const o of b.overlays ?? []) sources[o.id] = { type: "raster", tiles: o.tiles, tileSize: 256, maxzoom: o.maxzoom };
  }
  sources[LABEL_SRC] = {
    type: "vector",
    url: `${OFM}/planet`, // TileJSON → dated tile path; its attribution: OpenFreeMap © OpenMapTiles, OpenStreetMap
  };
  sources[FAR_SRC] = {
    type: "geojson",
    data: { type: "FeatureCollection", features: COUNTRIES.map(([name, lon, lat, rank, z]) => ({ type: "Feature", properties: { name, rank, z }, geometry: { type: "Point", coordinates: [lon, lat] } })) },
  };
  return {
    version: 8,
    projection: { type: "globe" },
    glyphs: `${OFM}/fonts/{fontstack}/{range}.pbf`,
    sources,
    layers: [...rasterLayers(list), ...labelLayers()],
  };
}

/**
 * A small map-corner note naming the imagery in view ("Satellite view, Sep 26 to today (NASA)" /
 * "Cloud-free mosaic, Sentinel-2 2025 (EOX)"), updated as the zoom crosses a fade midpoint. Until a
 * dated tile has really arrived it says what is on screen: the undated Blue Marble.
 */
export function mountBasemapCaption(map: MlMap, opts: BasemapOptions = {}): IControl & { deep(entry: BasemapEntry | null): void } {
  const base = basemaps(opts.now, opts.live, opts.clear);
  let list = base;
  const box = map.getContainer().ownerDocument.createElement("div"); // (no DOM lib in the test build)
  box.className = "maplibregl-ctrl bm-caption";
  let daily = false;
  const seen = (e: { sourceId?: string; tile?: { state?: string } }) => {
    if (daily || !e.sourceId?.startsWith(OVERLAY) || e.tile?.state !== "loaded") return;
    daily = true;
    sync();
  };
  // The words stand in a fresh element each time: the box keeps its place, and a browser does not
  // count a label that changed its text as content that jumped.
  const sync = () => {
    const t = captionAt(map.getZoom(), list, daily);
    if (box.textContent === t) return;
    const words = box.ownerDocument.createElement("span");
    words.textContent = t;
    box.replaceChildren(words);
  };
  const ctrl = {
    /** The deep-zoom entry while it is drawn at this place (see `deepEntry`), null while it is not. */
    deep(entry: BasemapEntry | null) {
      list = entry ? [...base, entry] : base;
      box.classList.toggle("bm-caption--deep", !!entry);
      sync();
    },
    onAdd() {
      sync();
      map.on("zoom", sync);
      map.on("sourcedata", seen);
      return box;
    },
    onRemove() {
      map.off("zoom", sync);
      map.off("sourcedata", seen);
      box.remove();
    },
  };
  map.addControl(ctrl, "bottom-right");
  return ctrl;
}

// ---- deep zoom: Esri World Imagery (commercial, needs the site owner's ArcGIS key) ---------------------
//
// Checked against Esri's documentation on 2026-12-23 (links and quotes: docs/runbook.md, "Deep-zoom imagery"):
//   - The picture comes from the ArcGIS Basemap Styles service. Esri says to read the style document and
//     not to address the tile service behind it directly, so the tile URL, its deepest level and the
//     credit line are taken from that document each time (`deepEntry`).
//   - Required on screen: the words "Powered by Esri" and the names of the data providers.
//   - Where Esri has no picture at a level it answers with a grey "Map data not yet available" tile.
//     Such a tile is never drawn: the `esri-deep://` protocol recognises it and reports the tile as
//     missing, MapLibre keeps the sharper level it already has, and the site stops the zoom there.
//   - Tiles are asked for only while the layer is drawn: from the crossfade zoom up, nothing ahead of need.

export const DEEP_ID = "bm-esri";
export const DEEP_SCHEME = "esri-deep";
/** The deepest Esri level asked for, about 0.3 m a pixel. The service lists more; few places have it. */
export const DEEP_MAX_TILE_ZOOM = 19;
/** Map zooms over which Esri fades in over the Sentinel-2 mosaic, which is 1:1 at 13 and ends at 13.5. */
const DEEP_FADE: [number, number] = [13, 14];
export const DEEP_CAPTION = "Commercial imagery, not our evidence · dates vary by place, can be years old · Powered by Esri";

/** What an ArcGIS API key looks like: one long token, nothing that would need quoting in a URL or a page. */
export const validArcgisKey = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9._~-]{20,2048}$/.test(k);

/** Esri's style document for World Imagery without labels (ArcGIS Basemap Styles service, v2). */
export const deepStyleUrl = (key: string): string => `https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/imagery/standard?token=${encodeURIComponent(key)}`;

const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface DeepImagery {
  entry: BasemapEntry;
  /** The real https tile address, with the key: used by the `esri-deep://` protocol only. */
  template: string;
  tileSize: number;
}

/**
 * The deep-zoom layer as Esri's style document describes it, or null when the document is not what
 * Esri documents (no raster source on an arcgis.com host, or no credit line: without the credit the
 * picture may not be shown).
 */
export function deepEntry(style: unknown, key: string): DeepImagery | null {
  type Src = { type?: unknown; tiles?: unknown; tileSize?: unknown; maxzoom?: unknown; copyrightText?: unknown; attribution?: unknown };
  const sources = (style as { sources?: Record<string, Src> } | null)?.sources;
  if (!sources || typeof sources !== "object") return null;
  for (const src of Object.values(sources)) {
    const url = src?.type === "raster" && Array.isArray(src.tiles) ? src.tiles[0] : null;
    const credit = [src?.copyrightText, src?.attribution].find((c): c is string => typeof c === "string" && c.trim() !== "");
    if (typeof url !== "string" || !/^https:\/\/[a-z0-9.-]+\.arcgis\.com\//.test(url) || !["{z}", "{x}", "{y}"].every((t) => url.includes(t)) || !credit) continue;
    const max = typeof src.maxzoom === "number" && src.maxzoom > 0 ? Math.min(src.maxzoom, DEEP_MAX_TILE_ZOOM) : DEEP_MAX_TILE_ZOOM;
    return {
      template: /[?&]token=/.test(url) ? url : `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(key)}`,
      tileSize: src.tileSize === 512 ? 512 : 256,
      entry: {
        id: DEEP_ID,
        tiles: [`${DEEP_SCHEME}://t/{z}/{x}/{y}`],
        maxzoom: max,
        fadeIn: DEEP_FADE,
        attribution: `Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | ${escHtml(credit.trim())}`,
        caption: DEEP_CAPTION,
      },
    };
  }
  return null;
}

/** Esri's "Map data not yet available" tile (World Imagery, measured 2026-12-23): its size and SHA-1. */
const PLACEHOLDER = { bytes: 2521, sha1: "1660d86a87f57ef0ff580822e0e62f0feb48deee" };

/** Is this tile body Esri's placeholder? Only a body of exactly its size is hashed. */
export async function isPlaceholderTile(body: ArrayBuffer, known = PLACEHOLDER): Promise<boolean> {
  if (body.byteLength !== known.bytes) return false;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return true; // cannot tell (no secure context): better one sharp tile less than a placeholder shown
  const hex = [...new Uint8Array(await subtle.digest("SHA-1", body))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === known.sha1;
}

export interface DeepEvents {
  /** Esri has no picture for this tile (its placeholder, or 404). */
  missing(z: number, x: number, y: number): void;
  /** Esri turned the request away (key invalid, expired, not allowed from this address, or the month's free tiles used up). */
  refused(status: number): void;
}
let deepTemplate: string | null = null;
let deepEvents: DeepEvents | null = null;
let deepRegistered = false;

/**
 * Register `esri-deep://t/{z}/{x}/{y}` (once) for the given real tile address. A tile Esri has no
 * picture for fails as a tile, so it is never drawn, and so does anything that is not an image (ArcGIS
 * reports a refused key as JSON, with status 200). The request names the page's origin as referrer,
 * whatever the page's own policy: the key is restricted to the site's addresses.
 */
export function registerDeepImagery(ml: { addProtocol: AddProtocol }, template: string, events: DeepEvents): void {
  deepTemplate = template;
  deepEvents = events;
  if (deepRegistered) return;
  deepRegistered = true;
  ml.addProtocol(DEEP_SCHEME, async (req, abort) => {
    const m = /\/(\d+)\/(\d+)\/(\d+)$/.exec(req.url);
    if (!m || !deepTemplate) throw new Error(`no deep imagery for ${req.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const res = await fetch(deepTemplate.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)), { signal: abort.signal, referrerPolicy: "strict-origin-when-cross-origin" });
    const image = res.ok && (res.headers.get("content-type") ?? "").startsWith("image/");
    const data = image ? await res.arrayBuffer() : null;
    if (res.status === 404 || (data && (await isPlaceholderTile(data)))) {
      deepEvents?.missing(z, x, y);
      throw new Error(`no picture at level ${z} here`);
    }
    if (!data) {
      if (res.ok || (res.status >= 400 && res.status < 500)) deepEvents?.refused(res.status);
      throw new Error(`${res.status} deep imagery`);
    }
    return { data };
  });
}
