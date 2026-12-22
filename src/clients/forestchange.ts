// Did alerted forest really lose its canopy? Before/after Sentinel-2 NDVI on the alerted
// pixels themselves, computed server-side in Earth Engine (no Copernicus processing units).
//
// Why not the mean over the watch area: the areas are 0.25–4 deg² and the clearings a few
// hundred hectares, so a box-wide mean cannot see them — it sees the dry season instead.
// Two small requests keep it cheap (measured 2026-12-22: 60–70 EECU-seconds together on average, n = 52):
//
//   1. alertCells — bin newly alerted pixels (GLAD-L, GLAD-S2, RADD: the three systems
//      behind GFW's integrated layer) into 0.02° (~2 km) cells, keep the CELLS fullest.
//   2. cellStats — in those cells, the median Cloud-Score+-masked NDVI before the alert
//      window and after it, for alerted pixels and for un-alerted intact forest beside them.
//      The second group is the control: a seasonal or haze-driven change moves both.
//      Also counted there: alerted pixels flagged by radar and by an optical system both,
//      and alerted pixels where MODIS saw fire.
//
// `yearsBack` is the negative test: the same pixels and the same season, N years earlier,
// when the forest still stood. It must not show a loss.
//
// Every "after" scene is acquired after the alert window closed, so it is a later pass. The
// output names the cells, windows, scenes and alert layers: step 2 can be re-run from it.

import { asOfCaveat, asOfDay } from "../clock.js";
import type { BBox } from "../types.js";
import { addDays, assertBBox } from "../util.js";
import { ee, expression, call, geeClient, k, pickScale, type Expression, type GeeClient, type ValueNode } from "./gee.js";

export const FOREST_CHANGE_METHOD = { name: "gee_forest_change", version: "1.0" } as const;

export const S2_SR = "COPERNICUS/S2_SR_HARMONIZED";
export const CLOUD_SCORE = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED";
const HANSEN = "UMD/hansen/global_forest_change_2024_v1_12";
const HANSEN_LAST_YEAR = 2024; // `lossyear` runs 1…24
const RADD = "projects/radar-wur/raddalert/v1"; // Alert 2|3 (3 = confirmed), Date YYDOY
const GLAD_L = "projects/glad/alert/UpdResult"; // conf<YY> 2|3, alertDate<YY> = day of year
const GLAD_S2 = "projects/glad/S2alert"; // alert 1–4 (≥2 = seen again), alertDate = days since 2018-12-31

/** Cloud Score+ `cs_cdf` at or above this counts as a clear view (the catalog's own example value). */
const CLEAR = 0.6;
const CELL_DEG = 0.02;
const CELLS = 5;
const STATS_SCALE_M = 20;
/** Scenes are taken from this many days before the window, and up to as many after it. */
export const COMPOSITE_DAYS = 60;
/** A pixel "lost vegetation" when its NDVI fell by at least this much. */
export const PIXEL_DROP = 0.15;
const NODATA = -9;
const FIRE = "FIRMS"; // MODIS active fire, daily, 1 km

export const FOREST_CHANGE_SOURCE =
  "Copernicus Sentinel-2 L2A + Cloud Score+ (CC-BY 4.0, Google) on alerts from RADD (WUR), GLAD-L and GLAD-S2 (UMD), via Google Earth Engine";

export interface ForestChangeOpts {
  /** The alert window, inclusive (YYYY-MM-DD). */
  dateFrom: string;
  dateTo: string;
  /** Last day scenes may come from (YYYY-MM-DD) — "today" for the caller. */
  asOf: string;
  /** Negative test: read the composites this many years earlier, on the same alerted pixels (default 0). */
  yearsBack?: number;
}

export interface SurfaceStats {
  /** 20 m pixels of this group inside the checked cells, and how many are clear in both composites. */
  pixels: number;
  clearPixels: number;
  ha: number;
  ndviBefore: number | null;
  ndviAfter: number | null;
  delta: number | null;
  /** Hectares whose NDVI fell by ≥ PIXEL_DROP. */
  droppedHa: number;
  /** % of the group with at least one clear observation in each composite. */
  validPctBefore: number;
  validPctAfter: number;
}

export interface ForestChange {
  method: { name: string; version: string };
  alertWindow: { from: string; to: string };
  before: { from: string; to: string };
  after: { from: string; to: string };
  cells: BBox[];
  alerted: SurfaceStats;
  /** Un-alerted intact forest in the same cells. */
  reference: SurfaceStats;
  /** alerted.delta − reference.delta: the change the season does not explain. */
  netDelta: number | null;
  /** Alerted pixels by who flagged them: radar (RADD), optical (GLAD-L or GLAD-S2), or both. */
  overlap: { radarPixels: number; opticalPixels: number; bothPixels: number };
  /** % of alerted pixels inside a 1 km MODIS fire detection between the window's start and the last scene day. */
  firePct: number;
  /** When this was computed (RFC 3339): alert layers are revised later, so totals hold as of now. */
  computedAt: string;
  yearsBack: number;
  scenes: { before: string[]; after: string[] };
  alertLayers: string[];
  source: string;
}

// ------------------------------------------------------------------ expression helpers

const img = (v: unknown): ValueNode => call("Image.constant", { value: k(v) });
const op = (name: string, a: ValueNode, b: ValueNode): ValueNode => call(`Image.${name}`, { image1: a, image2: b });
const and = (first: ValueNode, ...rest: ValueNode[]): ValueNode => rest.reduce((a, b) => op("and", a, b), first);
const unmask = (input: ValueNode, value = 0): ValueNode => call("Image.unmask", { input, value: img(value), sameFootprint: k(false) });
const rename = (input: ValueNode, name: string): ValueNode => call("Image.rename", { input, names: k([name]) });
const cast = (type: "Int" | "Float", value: ValueNode): ValueNode => call(`Image.to${type}`, { value }); // merged collections need one band type
const ref = (name: string): ValueNode => ({ valueReference: name });
const list = (values: ValueNode[]): ValueNode => ({ arrayValue: { values } });
const cat = (images: ValueNode[]): ValueNode => call("Image.cat", { images: list(images) });
const ids = (collection: ValueNode): ValueNode => call("AggregateFeatureCollection.array", { collection, property: k("system:index") });
const features = (boxes: BBox[]): ValueNode => call("Collection", { features: list(boxes.map((b) => call("Feature", { geometry: ee.rect(b) }))) });

const dayNumber = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const dayOfYear = (d: string): number => dayNumber(d) - dayNumber(`${d.slice(0, 4)}-01-01`) + 1;
const yydoy = (d: string): number => Number(d.slice(2, 4)) * 1000 + dayOfYear(d);
const gladS2Day = (d: string): number => dayNumber(d) - dayNumber("2018-12-31");

/** The newest `n` images over `geometry` that carry `band` (alert layers are cumulative re-issues),
 *  newest last: a mosaic draws the last image on top. */
function newest(collection: string, geometry: ValueNode, band: string, n: number, dateKey: string): ValueNode {
  const hasBand = call("Filter.listContains", { leftField: k("system:band_names"), rightValue: k(band) });
  const sorted = (coll: ValueNode, ascending: boolean) => call("Collection.limit", { collection: coll, limit: k(n), key: k(dateKey), ascending: k(ascending) });
  return sorted(sorted(ee.filter(ee.filter(ee.collection(collection), ee.boundsFilter(geometry)), hasBand), false), true);
}

/** Named graph pieces for one alert layer: the collection, and its mosaic with 0 where nothing
 *  covers (also when the collection is empty). Named, not inlined: EE refuses deeply nested JSON. */
function layerDefs(collection: ValueNode, bands: string[]): Record<string, ValueNode> {
  const name = bands[0]!;
  const zero = cast("Int", call("Image.rename", { input: img(bands.map(() => 0)), names: k(bands) }));
  const only = call("Collection.map", { collection: ref(`layer_${name}`), baseAlgorithm: { functionDefinitionValue: { argumentNames: ["i"], body: `select_${name}` } } });
  return {
    [`layer_${name}`]: collection,
    [`select_${name}`]: cast("Int", ee.select({ argumentReference: "i" }, bands)),
    [`mosaic_${name}`]: ee.mosaic(call("ImageCollection.merge", { collection1: call("ImageCollection.fromImages", { images: list([zero]) }), collection2: only })),
  };
}

/**
 * Tree cover in 2000 (≥30 % canopy) with no loss mapped before the alert window — GFW applies the
 * same mask to GLAD-L. For a window after the loss map's last year that is "no loss mapped at all".
 * For an older window (a backtest), loss mapped in the window's year or later had not happened yet:
 * without this the map would mask out exactly the pixels the alerts are about.
 */
const intactForest = (from: string): ValueNode => {
  const loss = unmask(ee.select(ee.image(HANSEN), ["lossyear"]));
  const year = Number(from.slice(0, 4));
  const untouched = year > HANSEN_LAST_YEAR ? op("eq", loss, img(0)) : op("or", op("eq", loss, img(0)), op("gte", loss, img(year - 2000)));
  return and(op("gte", unmask(ee.select(ee.image(HANSEN), ["treecover2000"])), img(30)), untouched);
};

interface AlertGraph {
  /** 1 where a system confirmed an alert dated in the window and none had alerted before it. */
  mask: ValueNode;
  /** 1 where RADD / where GLAD-L or GLAD-S2 confirmed an alert in the window. */
  radar: ValueNode;
  optical: ValueNode;
  defs: Record<string, ValueNode>;
  /** The image collections the mask was built from (for provenance). */
  layers: ValueNode[];
}

/** Pure: newly alerted pixels in [from, to], mirroring GFW's integrated layer at ≥ high confidence. */
function newAlerts(geometry: ValueNode, from: string, to: string): AlertGraph {
  const inWindow = (conf: ValueNode, min: number, date: ValueNode, a: number, b: number) => and(op("gte", conf, img(min)), op("gte", date, img(a)), op("lte", date, img(b)));
  const before = (date: ValueNode, a: number) => and(op("gt", date, img(0)), op("lt", date, img(a)));

  const raddBands = ["Alert", "Date"];
  const [raddConf, raddDate] = raddBands.map((b) => ee.select(ref("mosaic_Alert"), [b])) as [ValueNode, ValueNode];
  const s2Conf = unmask(ee.image(`${GLAD_S2}/alert`));
  const s2Date = unmask(ee.image(`${GLAD_S2}/alertDate`));

  const radar = inWindow(raddConf, 3, raddDate, yydoy(from), yydoy(to));
  let optical = inWindow(s2Conf, 2, s2Date, gladS2Day(from), gladS2Day(to));
  let old = op("or", before(raddDate, yydoy(from)), before(s2Date, gladS2Day(from)));
  const defs = layerDefs(newest(RADD, geometry, "Alert", 2, "system:time_end"), raddBands);
  const layers = [ref("layer_Alert")];
  // GLAD-L keeps one band pair per year; a window over New Year needs both.
  const [y0, y1] = [Number(from.slice(0, 4)), Number(to.slice(0, 4))];
  for (let y = y0; y <= y1; y++) {
    const yy = String(y).slice(2);
    const bands = [`conf${yy}`, `alertDate${yy}`];
    const [conf, date] = bands.map((b) => ee.select(ref(`mosaic_conf${yy}`), [b])) as [ValueNode, ValueNode];
    optical = op("or", optical, and(inWindow(conf, 3, date, y === y0 ? dayOfYear(from) : 1, y === y1 ? dayOfYear(to) : 366), intactForest(from)));
    if (y === y0) old = op("or", old, before(date, dayOfYear(from)));
    Object.assign(defs, layerDefs(newest(GLAD_L, geometry, bands[0]!, 4, "system:time_start"), bands));
    layers.push(ref(`layer_conf${yy}`));
  }
  const newAlerts = and(op("or", ref("radar"), ref("optical")), op("eq", old, img(0)));
  return { mask: ref("newAlerts"), radar: ref("radar"), optical: ref("optical"), defs: { ...defs, radar, optical, newAlerts }, layers };
}

/** Pure: histogram of newly alerted pixels per 0.02° cell (cell = column + 1000 × row). */
export function alertCellsExpression(bbox: BBox, from: string, to: string): Expression {
  const region = ee.rect(bbox);
  const alerts = newAlerts(region, from, to);
  const index = (band: string, origin: number) =>
    call("Image.floor", { value: op("divide", op("subtract", ee.select(call("Image.pixelLonLat"), [band]), img(origin)), img(CELL_DEG)) });
  const cell = rename(call("Image.toInt", { value: op("add", index("longitude", bbox[0]), op("multiply", index("latitude", bbox[1]), img(1000))) }), "cell");
  const masked = call("Image.updateMask", { image: cell, mask: alerts.mask });
  return expression(ee.reduceRegion(masked, ee.reducer("frequencyHistogram"), region, pickScale(bbox, 30, 2.5e6), false), alerts.defs);
}

/** Pure: the fullest cells of that histogram as boxes (ties by cell index, so the pick is stable). */
export function topCells(result: unknown, bbox: BBox, n = CELLS): BBox[] {
  const hist = (result as { cell?: Record<string, number> } | null)?.cell ?? {};
  const [w, s, e, nn] = bbox;
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  return Object.entries(hist)
    .map(([c, count]) => [Number(c), count] as const)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, n)
    .map(([c]) => {
      const [x, y] = [c % 1000, Math.floor(c / 1000)];
      return [r6(w + x * CELL_DEG), r6(s + y * CELL_DEG), r6(Math.min(e, w + (x + 1) * CELL_DEG)), r6(Math.min(nn, s + (y + 1) * CELL_DEG))] as BBox;
    });
}

export interface Windows {
  before: { from: string; to: string };
  after: { from: string; to: string };
}

/** Pure: composites end the day before the alert window and start the day after it (inclusive dates). */
export function compositeWindows(o: ForestChangeOpts): Windows {
  const last = addDays(o.dateTo, COMPOSITE_DAYS);
  const shift = (d: string) => addDays(d, -365 * (o.yearsBack ?? 0));
  return {
    before: { from: shift(addDays(o.dateFrom, -COMPOSITE_DAYS)), to: shift(addDays(o.dateFrom, -1)) },
    after: { from: shift(addDays(o.dateTo, 1)), to: shift(o.asOf < last ? o.asOf : last) },
  };
}

/** Pure: per-cell sums for alerted and reference pixels, plus the scene and alert-layer ids used. */
export function cellStatsExpression(cells: BBox[], o: ForestChangeOpts): Expression {
  const fc = features(cells);
  const region = call("Collection.geometry", { collection: fc });
  const alerts = newAlerts(region, o.dateFrom, o.dateTo);
  const w = compositeWindows(o);

  const scenes = (win: { from: string; to: string }) => ee.filter(ee.filter(ee.collection(S2_SR), ee.boundsFilter(region)), ee.dateFilter(win.from, addDays(win.to, 1)));
  const ndvi = (win: { from: string; to: string }) => {
    const masked = call("Collection.map", { collection: scenes(win), baseAlgorithm: { functionDefinitionValue: { argumentNames: ["s"], body: "clearNdvi" } } });
    // A fully masked image keeps the median defined when the window holds no scene at all.
    const empty = call("Image.updateMask", { image: cast("Float", rename(img(0), "nd")), mask: img(0) });
    const all = call("ImageCollection.merge", { collection1: call("ImageCollection.fromImages", { images: list([empty]) }), collection2: masked });
    return unmask(call("reduce.median", { collection: all }), NODATA);
  };
  const scene: ValueNode = { argumentReference: "s" };
  const linked = call("Image.linkCollection", { input: scene, imageCollection: ee.collection(CLOUD_SCORE), linkedBands: k(["cs_cdf"]) });
  const clearNdvi = call("Image.updateMask", {
    image: cast("Float", call("Image.normalizedDifference", { input: scene, bandNames: k(["B8", "B4"]) })),
    mask: op("gte", ee.select(linked, ["cs_cdf"]), img(CLEAR)),
  });

  const [ndviBefore, ndviAfter] = [ndvi(w.before), ndvi(w.after)];
  const [b, a] = [ref("ndviBefore"), ref("ndviAfter")];
  const [okB, okA] = [op("gt", b, img(NODATA)), op("gt", a, img(NODATA))];
  const dropped = op("lte", op("subtract", a, b), img(-PIXEL_DROP));
  const group = (prefix: string, mask: ValueNode): ValueNode[] => {
    const both = and(mask, okB, okA);
    return [
      rename(mask, `${prefix}_n`),
      rename(and(mask, okB), `${prefix}_okB`),
      rename(and(mask, okA), `${prefix}_okA`),
      rename(both, `${prefix}_ok`),
      rename(op("multiply", b, both), `${prefix}_before`),
      rename(op("multiply", a, both), `${prefix}_after`),
      rename(and(both, dropped), `${prefix}_drop`),
    ];
  };
  const fires = ee.filter(ee.filter(ee.collection(FIRE), ee.boundsFilter(region)), ee.dateFilter(o.dateFrom, addDays(compositeWindows({ ...o, yearsBack: 0 }).after.to, 1)));
  const noFire = cast("Float", rename(img(0), "T21"));
  const burned = op("gt", ee.mosaic(call("ImageCollection.merge", { collection1: call("ImageCollection.fromImages", { images: list([noFire]) }), collection2: call("Collection.map", { collection: fires, baseAlgorithm: { functionDefinitionValue: { argumentNames: ["f"], body: "fireBand" } } }) })), img(0));
  const bands = cat([
    ...group("alert", alerts.mask),
    ...group("ref", and(intactForest(o.dateFrom), op("eq", alerts.mask, img(0)))),
    rename(and(alerts.mask, alerts.radar), "alert_radar"),
    rename(and(alerts.mask, alerts.optical), "alert_optical"),
    rename(and(alerts.mask, alerts.radar, alerts.optical), "alert_both"),
    rename(and(alerts.mask, burned), "alert_fire"),
  ]);
  // Per cell, not over their union: one region spanning the watch area costs ~5× the compute.
  const perCell = call("Image.reduceRegions", { image: bands, collection: fc, reducer: ee.reducer("sum"), scale: k(STATS_SCALE_M) });
  const stats = call("Collection.toList", { collection: perCell, count: k(cells.length) });
  return expression(
    { dictionaryValue: { values: { stats, scenesBefore: ids(scenes(w.before)), scenesAfter: ids(scenes(w.after)), layers: list(alerts.layers.map(ids)) } } },
    { ...alerts.defs, clearNdvi, ndviBefore, ndviAfter, fireBand: cast("Float", ee.select({ argumentReference: "f" }, ["T21"])) },
  );
}

const round = (v: number, d: number): number => Math.round(v * 10 ** d) / 10 ** d;

type CellSums = { properties: Record<string, number | null> }[];
const total = (cells: CellSums, band: string): number => cells.reduce((t, c) => t + (c.properties[band] ?? 0), 0);

/** Pure: fold the per-cell sums of one group into its statistics. */
export function surfaceStats(cells: CellSums, prefix: "alert" | "ref"): SurfaceStats {
  const sum = (name: string) => total(cells, `${prefix}_${name}`);
  const haPerPixel = STATS_SCALE_M ** 2 / 10_000;
  const [n, ok] = [sum("n"), sum("ok")];
  const mean = (name: string) => (ok > 0 ? sum(name) / ok : null);
  const [before, after] = [mean("before"), mean("after")];
  const pct = (v: number) => (n > 0 ? Math.floor((100 * v) / n) : 0);
  return {
    pixels: Math.round(n),
    clearPixels: Math.round(ok),
    ha: round(n * haPerPixel, 1),
    ndviBefore: before === null ? null : round(before, 3),
    ndviAfter: after === null ? null : round(after, 3),
    delta: before === null || after === null ? null : round(after - before, 3),
    droppedHa: round(sum("drop") * haPerPixel, 1),
    validPctBefore: pct(sum("okB")),
    validPctAfter: pct(sum("okA")),
  };
}

/**
 * Before/after NDVI of newly alerted forest in the cells holding the most alerts, next to
 * un-alerted forest in the same cells. Zero alerted pixels → `cells: []` after one request.
 */
export async function forestChange(bbox: BBox, o: ForestChangeOpts, client: GeeClient = geeClient()): Promise<ForestChange> {
  assertBBox(bbox);
  const pinned = asOfDay();
  if (pinned) {
    if (o.asOf > pinned) o = { ...o, asOf: pinned }; // no scene from after a backtest's simulated day
    asOfCaveat("gee-forest-change", "the alert layers are today's (alert dates are honoured, later confidence upgrades are not undone; GLAD-S2 keeps about two years), on the Sentinel-2 archive as reprocessed since.");
  }
  if (o.dateFrom > o.dateTo) throw new Error(`forest_change: dateFrom (${o.dateFrom}) must not be after dateTo (${o.dateTo})`);
  if (o.asOf <= o.dateTo) throw new Error(`forest_change: asOf (${o.asOf}) must be after the alert window (${o.dateTo}) — there is no later scene yet`);
  const cells = topCells(await client.computeValue(alertCellsExpression(bbox, o.dateFrom, o.dateTo)), bbox);
  const r = cells.length
    ? ((await client.computeValue(cellStatsExpression(cells, o))) as {
        stats: CellSums;
        scenesBefore: string[];
        scenesAfter: string[];
        layers: string[][];
      })
    : null;
  const sums = r?.stats ?? [];
  const [alerted, reference] = [surfaceStats(sums, "alert"), surfaceStats(sums, "ref")];
  return {
    method: { ...FOREST_CHANGE_METHOD },
    alertWindow: { from: o.dateFrom, to: o.dateTo },
    ...compositeWindows(o),
    cells,
    alerted,
    reference,
    netDelta: alerted.delta === null || reference.delta === null ? null : round(alerted.delta - reference.delta, 3),
    overlap: { radarPixels: Math.round(total(sums, "alert_radar")), opticalPixels: Math.round(total(sums, "alert_optical")), bothPixels: Math.round(total(sums, "alert_both")) },
    firePct: alerted.pixels ? Math.round((100 * total(sums, "alert_fire")) / total(sums, "alert_n")) : 0,
    computedAt: new Date().toISOString(),
    yearsBack: o.yearsBack ?? 0,
    scenes: { before: r?.scenesBefore ?? [], after: r?.scenesAfter ?? [] },
    alertLayers: r?.layers.flat() ?? [],
    source: FOREST_CHANGE_SOURCE,
  };
}
