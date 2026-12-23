// The shared zoom-dependent basemap (web/src/layers/basemap.ts), pure parts: which layers are
// usable with the keys at hand, the zoom crossfade, the "what imagery is this" caption, the GIBS day.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DEEP_CAPTION, DEEP_MAX_TILE_ZOOM, activeAt, basemaps, basemapStyle, captionAt, deepEntry, deepStyleUrl, isPlaceholderTile, validArcgisKey, clearPoleRows, evenPoleRows, gibsDay, knockOutNoData, poleEdge, liveDays, liveSpan, opacityFor, todayOverlays } from "../web/src/layers/basemap.js";

const NOW = new Date("2026-09-27T12:00:00Z");

// What Esri documents as the answer to GET …/styles/v2/styles/arcgis/imagery/standard?token=… (shape and
// credit line from developers.arcgis.com/documentation/esri-and-data-attribution/interactive-maps/, 2026-12-23).
const ESRI_STYLE = {
  version: 8,
  sources: {
    "10df2279f9684e4a9f6a7f08febac2a9": {
      type: "raster",
      tiles: ["https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=KEY-FROM-ESRI"],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 23,
      attribution: "Source: Esri, Vantor, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community",
      copyrightText: "Source: Esri, Vantor, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community",
    },
  },
  layers: [],
};
const KEY = "AAPTtest-key_0123456789.abcdefghij";

test("without a key the map is the open one: no Esri source, layer, address or word anywhere in the style", () => {
  assert.deepEqual(basemaps(NOW).map((b) => b.id), ["bm-gibs", "bm-eox"]);
  for (const opts of [{}, { live: true }, { clear: true }, { clear: true, live: true }]) {
    const style = JSON.stringify(basemapStyle({ now: NOW, ...opts }));
    assert.ok(!/esri|arcgis/i.test(style), `Esri in the keyless style (${JSON.stringify(opts)})`);
  }
});

test("deep zoom: the layer is built from Esri's own style document, with the required credit", () => {
  const d = deepEntry(ESRI_STYLE, KEY)!;
  assert.equal(d.template, "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=KEY-FROM-ESRI", "Esri's address as given, token included");
  assert.deepEqual(d.entry.tiles, ["esri-deep://t/{z}/{x}/{y}"], "MapLibre asks through the protocol that refuses placeholder tiles; no key in the style");
  assert.equal(d.entry.id, "bm-esri");
  assert.equal(d.entry.maxzoom, DEEP_MAX_TILE_ZOOM, "Esri lists 23; we stop at 19");
  assert.equal(d.tileSize, 256);
  assert.equal(
    d.entry.attribution,
    'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | Source: Esri, Vantor, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community',
    "“Powered by Esri”, linked, and Esri's provider names word for word",
  );
  assert.match(d.entry.caption, /Commercial imagery/);
  assert.match(d.entry.caption, /not our evidence/);
  assert.match(d.entry.caption, /can be years old/);
  assert.match(d.entry.caption, /Powered by Esri/);
  // A tile address without a token gets the key; markup in a credit line is text, not markup.
  const bare = deepEntry({ sources: { a: { type: "raster", tiles: ["https://x.arcgis.com/t/{z}/{y}/{x}"], maxzoom: 17, copyrightText: "A <b>&</b> B" } } }, "a b&c")!;
  assert.equal(bare.template, "https://x.arcgis.com/t/{z}/{y}/{x}?token=a%20b%26c");
  assert.equal(bare.entry.maxzoom, 17, "a shallower service is believed");
  assert.match(bare.entry.attribution, /\| A &lt;b&gt;&amp;&lt;\/b&gt; B$/);
});

test("deep zoom: a style document that is not what Esri documents gives no layer", () => {
  const src = ESRI_STYLE.sources["10df2279f9684e4a9f6a7f08febac2a9"];
  const withSrc = (patch: object) => ({ sources: { a: { ...src, ...patch } } });
  assert.equal(deepEntry(null, KEY), null);
  assert.equal(deepEntry({ error: { code: 498, message: "Invalid token." } }, KEY), null, "an error body");
  assert.equal(deepEntry({ sources: { v: { type: "vector", url: "https://basemaps-api.arcgis.com/x" } } }, KEY), null, "no raster source");
  assert.equal(deepEntry(withSrc({ tiles: ["https://evil.example/{z}/{y}/{x}"] }), KEY), null, "the key only ever goes to arcgis.com");
  assert.equal(deepEntry(withSrc({ tiles: ["https://arcgis.com.evil.example/{z}/{y}/{x}"] }), KEY), null);
  assert.equal(deepEntry(withSrc({ tiles: ["http://ibasemaps-api.arcgis.com/{z}/{y}/{x}"] }), KEY), null, "https only");
  assert.equal(deepEntry(withSrc({ copyrightText: " ", attribution: undefined }), KEY), null, "no credit line, no picture: the credit is required");
  assert.equal(deepEntry(withSrc({ tiles: ["https://ibasemaps-api.arcgis.com/tile"] }), KEY), null, "not a tile template");
});

test("deep zoom: the key's shape, and the address of Esri's style document", () => {
  assert.ok(validArcgisKey(KEY));
  for (const bad of [undefined, null, "", "  ", "off", "short", `${KEY} `, `${KEY}"`, `${KEY}<`, `${KEY}&x=1`, 42]) assert.ok(!validArcgisKey(bad), `${JSON.stringify(bad)} taken for a key`);
  assert.equal(deepStyleUrl(KEY), `https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/imagery/standard?token=${KEY}`);
});

test("deep zoom: Esri's “Map data not yet available” tile is recognised by size and hash, nothing else is", async () => {
  const body = new Uint8Array(2521).fill(7).buffer;
  const sha1 = [...new Uint8Array(await crypto.subtle.digest("SHA-1", body))].map((b) => b.toString(16).padStart(2, "0")).join("");
  assert.equal(await isPlaceholderTile(body, { bytes: 2521, sha1 }), true);
  assert.equal(await isPlaceholderTile(body), false, "a real tile that happens to have the placeholder's size");
  assert.equal(await isPlaceholderTile(new Uint8Array(2520).buffer, { bytes: 2521, sha1 }), false);
});

test("basemap config: tile URLs, native max zooms and the EOX attribution", () => {
  const [gibs, eox] = basemaps(NOW);
  assert.equal(gibs!.tiles[0], "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/2026-09-26/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg");
  assert.equal(gibs!.maxzoom, 9, "Level9 tile matrix — overzoom past it, no 404s");
  assert.equal(eox!.tiles[0], "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg");
  assert.equal(eox!.maxzoom, 14, "10 m Sentinel-2 ≈ z14");
  assert.match(eox!.attribution, /EOxCloudless https:\/\/cloudless\.eox\.at by EOX IT Services GmbH \(Contains modified Copernicus Sentinel data 2025\)/);
});

test("crossfade: opacity ramps over the fade span; the base is always opaque", () => {
  const [gibs, eox] = basemaps(NOW);
  assert.equal(opacityFor(gibs!), 1);
  assert.deepEqual(opacityFor(eox!), ["interpolate", ["linear"], ["zoom"], 6, 0, 8, 1]);
  const style = basemapStyle({ now: NOW });
  const layer = (id: string) => style.layers.find((l) => l.id === id)!;
  assert.equal(layer("bm-eox").minzoom, 6, "EOX is not fetched before its fade starts");
  assert.equal(layer("bm-gibs").maxzoom, 9, "GIBS stops drawing once EOX is fully opaque");
  assert.equal(layer("bm-eox").maxzoom, undefined, "the mosaic is drawn at every deeper zoom, also under the deep-zoom picture: where that has nothing, this shows");
  // Imagery first, then roads, then place names on top.
  const ids = style.layers.map((l) => l.id);
  assert.ok(ids.indexOf("bm-eox") < ids.indexOf("bm-roads") && ids.indexOf("bm-roads") < ids.indexOf("bm-city"));
  assert.equal((style.sources["bm-ofm"] as { url?: string }).url, "https://tiles.openfreemap.org/planet");
  // Zoomed far out, no layer of the tile source is in range (so MapLibre loads none of its tiles): the
  // country names come from the bundled list until the tiles take over at the same zoom.
  const ofm = style.layers.filter((l) => (l as { source?: string }).source === "bm-ofm") as { id: string; minzoom?: number }[];
  assert.ok(ofm.length >= 5 && ofm.every((l) => (l.minzoom ?? 0) >= 3.5), `a tile layer starts below zoom 3.5: ${ofm.map((l) => `${l.id} ${l.minzoom}`).join(", ")}`);
  const far = style.layers.find((l) => l.id === "bm-country-far") as { source: string; minzoom: number; maxzoom: number; "source-layer"?: string };
  assert.deepEqual([far.source, far.minzoom, far.maxzoom, far["source-layer"]], ["bm-countries", 1.5, 3.5, undefined]);
  const names = (style.sources["bm-countries"] as unknown as { data: { features: { properties: { name: string; z: number }; geometry: { coordinates: number[] } }[] } }).data.features;
  assert.ok(names.length > 150 && names.every((f) => f.properties.name && [1, 2, 3].includes(f.properties.z) && f.geometry.coordinates.every(Number.isFinite)));
  const kenya = names.find((f) => f.properties.name === "Kenya")!;
  assert.ok(Math.abs(kenya.geometry.coordinates[0]! - 38) < 3 && Math.abs(kenya.geometry.coordinates[1]!) < 3, "a name sits in its country");
  assert.equal(style.glyphs, "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf");
});

test("caption by zoom: today-ish NASA view zoomed out, the dated mosaic zoomed in", () => {
  const list = basemaps(NOW);
  assert.equal(captionAt(2, list), "Satellite view, Sep 26 (NASA)");
  assert.equal(captionAt(6.9, list), "Satellite view, Sep 26 (NASA)");
  assert.equal(captionAt(7, list), "Cloud-free mosaic, Sentinel-2 2025 (EOX)", "switches at the middle of the fade");
  assert.equal(captionAt(13, list), "Cloud-free mosaic, Sentinel-2 2025 (EOX)");
  // With the deep-zoom picture: it crossfades in over map zoom 13 to 14, where the mosaic runs out (1:1 at 13).
  const deep = deepEntry(ESRI_STYLE, KEY)!.entry;
  const keyed = [...list, deep];
  assert.deepEqual(opacityFor(deep), ["interpolate", ["linear"], ["zoom"], 13, 0, 14, 1]);
  assert.equal(captionAt(13.4, keyed), "Cloud-free mosaic, Sentinel-2 2025 (EOX)");
  assert.equal(activeAt(13.5, keyed)!.id, "bm-esri");
  assert.equal(captionAt(16, keyed), DEEP_CAPTION);
  assert.equal(captionAt(16, list), "Cloud-free mosaic, Sentinel-2 2025 (EOX)", "and never without it");
  assert.equal(captionAt(3, []), "");
});

test("GIBS day: the last complete UTC day", () => {
  assert.equal(gibsDay(new Date("2026-09-27T12:00:00Z")), "2026-09-26");
  assert.equal(gibsDay(new Date("2026-09-27T03:00:00Z")), "2026-09-25", "early UTC: yesterday's last passes may still be processing");
  assert.equal(gibsDay(new Date("2026-03-01T08:00:00Z")), "2026-02-28");
});

test("live days: the partial days above the complete base day, oldest first", () => {
  assert.deepEqual(liveDays(new Date("2026-09-27T12:00:00Z")), ["2026-09-27"]);
  assert.deepEqual(liveDays(new Date("2026-09-27T03:00:00Z")), ["2026-09-26", "2026-09-27"], "before 06 UTC yesterday is partial too");
  assert.deepEqual(liveDays(new Date("2026-03-01T00:30:00Z")), ["2026-02-28", "2026-03-01"]);
});

test("live imagery: the last full day and today over the Blue Marble; the caption says which is on screen", () => {
  const style = basemapStyle({ now: NOW, live: true });
  const ids = style.layers.map((l) => l.id);
  assert.deepEqual(ids.slice(0, 4), ["bm-gibs", "bm-day-2026-09-26", "bm-day-2026-09-27", "bm-eox"]);
  assert.match((style.sources["bm-gibs"] as { tiles: string[] }).tiles[0]!, /BlueMarble/, "a missing day shows the Earth, not a black hole");
  const overlay = style.layers[2]!;
  assert.equal(overlay.maxzoom, 9, "fetched no deeper than the base");
  assert.equal(
    (style.sources[overlay.id] as { tiles: string[] }).tiles[0],
    "gibs-live://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/2026-09-27/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg",
  );
  assert.equal(captionAt(2, basemaps(NOW, true)), "Satellite view, Sep 26 to today (NASA)");
  assert.equal(captionAt(2, basemaps(NOW, true), false), "NASA Blue Marble, not a recent image", "until a dated tile has arrived");
  assert.ok(!basemapStyle({ now: NOW }).layers.some((l) => l.id.startsWith("bm-day")), "off unless the browser can do it");
});

test("knockOutNoData: black (with JPEG noise) goes transparent, dark ocean stays", () => {
  const px = new Uint8ClampedArray([0, 0, 0, 255, 6, 3, 8, 255, 12, 20, 45, 255, 200, 200, 200, 255]);
  assert.equal(knockOutNoData(px), 2);
  assert.deepEqual([px[3], px[7], px[11], px[15]], [0, 0, 255, 255]);
});

test("clear base (the public site): the cloud-free Earth is always the picture, stays under the sharper mosaic, and the day's passes are a separate layer", () => {
  const [bm, eox] = basemaps(NOW, false, true);
  assert.match(bm!.tiles[0]!, /BlueMarble_ShadedRelief_Bathymetry\/default\/[^/]+\/GoogleMapsCompatible_Level8\//);
  assert.equal(bm!.maxzoom, 8);
  assert.equal(bm!.overlays, undefined, "nothing dated is drawn unasked");
  assert.match(bm!.caption, /^Cloud-free composite, not a recent image/, "the caption never passes it off as today's picture");
  assert.equal(eox!.id, "bm-eox");
  const style = basemapStyle({ now: NOW, clear: true });
  const base = style.layers.find((l) => l.id === "bm-gibs")!;
  assert.equal(base.maxzoom, undefined, "kept at every zoom: where the mosaic has a hole (open ocean) the sea shows, not nothing");
  assert.notEqual(basemapStyle({ now: NOW }).layers.find((l) => l.id === "bm-gibs")!.maxzoom, undefined, "the daily base is still dropped once covered");
  const days = todayOverlays(NOW);
  assert.deepEqual(days.map((d) => d.id), ["bm-day-2026-09-26", ...liveDays(NOW).map((d) => `bm-day-${d}`)]);
  assert.ok(days.every((d) => d.maxzoom === 9 && d.tiles[0]!.startsWith("gibs-live://")));
  assert.equal(liveSpan(NOW), "Sep 26 to today");
});

test("pole cap: only the tiles that touch 85° are changed, and only their last rows", () => {
  const u = (z: number, y: number) => `gibs-cap://gibs.earthdata.nasa.gov/wmts/epsg3857/best/X/default/default/GoogleMapsCompatible_Level7/${z}/${y}/3.png`;
  assert.equal(poleEdge(u(3, 0)), "north");
  assert.equal(poleEdge(u(3, 7)), "south");
  assert.equal(poleEdge(u(3, 4)), null);
  assert.equal(poleEdge(u(0, 0)), "north", "the single world tile touches both; its north edge is the one the Arctic view sees");
  const px = () => new Uint8ClampedArray(4 * 4 * 4).fill(255); // 4 × 4, opaque white
  const alpha = (d: Uint8ClampedArray) => [0, 1, 2, 3].map((row) => d[row * 16 + 3]);
  const n = px();
  clearPoleRows(n, 4, "north", 2);
  assert.deepEqual(alpha(n), [0, 0, 255, 255]);
  const s = px();
  clearPoleRows(s, 4, "south", 2);
  assert.deepEqual(alpha(s), [255, 255, 0, 0]);
  assert.equal(n[0], 255, "colour is left alone, only the cover goes");
  // The base picture: the edge row becomes one colour (the average of the first row left alone), the next blends into it.
  const b = new Uint8ClampedArray(4 * 4 * 4).fill(255);
  for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) b[(y * 4 + x) * 4] = x * 40 + y; // red differs along and across
  evenPoleRows(b, 4, "north", 2);
  const red = (y: number) => [0, 1, 2, 3].map((x) => b[(y * 4 + x) * 4]);
  assert.deepEqual(red(0), [62, 62, 62, 62], "no streaks left to stretch");
  assert.deepEqual(red(1), [32, 52, 72, 92], "half way between the average and the picture");
  assert.deepEqual(red(2), [2, 42, 82, 122], "the picture itself is untouched");
  assert.match(basemaps(NOW, true, true)[0]!.tiles[0]!, /^gibs-cap:\/\//, "the public site's base goes through it when the browser can");
});
