// Browser test (not part of the offline `pnpm test`): the map's deep-zoom background, Esri World Imagery.
// Same setup as site-budgets.e2e.mjs (a served export without a key):
//   E2E_BASE=http://127.0.0.1:8080 pnpm test:e2e
// The first tests need no key and never reach Esri: the key is put into api/map.json on the way to the
// page, and Esri's two hosts are answered here, with Esri's documented style document and drawn tiles
// (levels up to 18; level 19 "missing"). The last test runs only with a real key:
//   ARCGIS_API_KEY=… E2E_BASE=http://127.0.0.1:8080 pnpm test:e2e
// (the key must allow the address in E2E_BASE as referrer). It uses a few dozen of the month's free tiles.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:8080";
const REAL_KEY = process.env.ARCGIS_API_KEY;
const FAKE_KEY = "AAPTfake-key_for-the-browser-test.0123456789";
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const WAIT = { timeout: 90_000 };
/** = MAX_MAP_ZOOM and DEEP_MAX_MAP_ZOOM in web/src/site/map/model.ts */
const OPEN_MAX = 13.5;
const DEEP_MAX = 18.5;
const CREDIT = "Source: Esri, Vantor, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community";
const LAND = [38.16, -3.41];

let browser;
before(async () => (browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })));
after(() => browser?.close());

/** A 256 px PNG of coloured squares: a picture that is plainly neither blank nor the mosaic. */
function tilePng() {
  const n = 256;
  const raw = Buffer.alloc(n * (1 + n * 3));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) raw.set(((x >> 4) + (y >> 4)) % 2 ? [226, 74, 51] : [40, 160, 90], y * (1 + n * 3) + 1 + x * 3);
  const table = Array.from({ length: 256 }, (_, i) => {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => (b.reduce((c, v) => table[(c ^ v) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(n, 0);
  head.writeUInt32BE(n, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const TILE = tilePng();
const CORS = { "access-control-allow-origin": "*" };

/** A page on the keyless export, told it has a key. `esri` answers Esri's hosts; without it they are reached for real. */
async function open(hash, key, esri) {
  const context = await browser.newContext(DESKTOP);
  const asked = { style: 0, tiles: [] };
  await context.route("**/api/map.json", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), ...(key ? { deepImagery: { provider: "esri", key } } : {}) } });
  });
  if (esri) {
    await context.route("https://basemapstyles-api.arcgis.com/**", (route) => {
      asked.style++;
      assert.match(route.request().url(), new RegExp(`/styles/v2/styles/arcgis/imagery/standard\\?token=${key}$`));
      return route.fulfill({
        headers: CORS,
        json: {
          version: 8,
          sources: { "10df2279f9684e4a9f6a7f08febac2a9": { type: "raster", tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${key}`], tileSize: 256, minzoom: 0, maxzoom: 23, attribution: CREDIT, copyrightText: CREDIT } },
          layers: [],
        },
      });
    });
    await context.route("https://ibasemaps-api.arcgis.com/**", (route) => {
      const z = Number(/\/tile\/(\d+)\//.exec(route.request().url())?.[1]);
      asked.tiles.push(z);
      return esri(route, z);
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT.timeout);
  await page.goto(`${BASE}/${hash}`, { waitUntil: "load", timeout: WAIT.timeout });
  await page.waitForFunction(() => document.querySelector(".xp")?.xpMap?.getLayer("pt") && document.querySelector("figure.world.is-live"), null, WAIT);
  return { page, asked };
}
const tiles = (route, z) => (z <= 18 ? route.fulfill({ headers: CORS, contentType: "image/png", body: TILE }) : route.fulfill({ status: 404, headers: CORS, body: "" }));
const idle = (page) => page.evaluate(() => new Promise((done) => ((m) => (m.loaded() && m.areTilesLoaded() && !m.isMoving() ? done() : m.once("idle", done)))(document.querySelector(".xp").xpMap)));
const state = (page) =>
  page.evaluate(() => {
    const m = document.querySelector(".xp").xpMap;
    return {
      zoom: +m.getZoom().toFixed(2),
      max: m.getMaxZoom(),
      esri: !!m.getLayer("bm-esri"),
      eox: !!m.getLayer("bm-eox"),
      caption: document.querySelector(".xp .bm-caption").textContent,
      credits: document.querySelector(".xp .maplibregl-ctrl-attrib-inner").innerHTML,
      toggle: document.querySelector(".xp .xp-open-only input")?.checked ?? null,
      hash: location.hash,
    };
  });
const settle = async (page, ms = 900) => {
  await idle(page);
  await page.waitForTimeout(ms);
  await idle(page);
};
/** The most common colour in the middle of the free part of the map, and its share. */
async function mapPixels(page) {
  const clip = await page.evaluate(() => {
    const p = document.getElementById("panel").getBoundingClientRect();
    const m = document.querySelector(".xp").getBoundingClientRect();
    return { x: Math.round(p.right + 120), y: Math.round(m.top + 140), width: Math.round(m.right - p.right - 320), height: Math.round(m.height - 320) };
  });
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const seen = new Map();
    for (let i = 0; i < d.length; i += 16) {
      const k = `${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    const [top, n] = [...seen].sort((a, b) => b[1] - a[1])[0];
    return { share: n / (d.length / 16), rgb: top.split(",").map((x) => Number(x) << 3) };
  }, png);
}

test("without a key: no switch, no Esri, the open limit (the keyless site is unchanged)", { timeout: 300_000 }, async () => {
  const { page, asked } = await open("#map:v=1&c=38.16,-3.41&z=17", null, tiles);
  await settle(page);
  const s = await state(page);
  assert.deepEqual([s.zoom, s.max, s.esri, s.toggle], [OPEN_MAX, OPEN_MAX, false, null]);
  assert.ok(!/esri/i.test(s.caption + s.credits), "Esri is named on a map that does not use it");
  assert.deepEqual(asked, { style: 0, tiles: [] });
  await page.context().close();
});

test("with a key: nothing is asked of Esri until the reader zooms in; then a crossfade, the credit, the honest caption, and a stop where the picture ends", { timeout: 300_000 }, async () => {
  const { page, asked } = await open("", FAKE_KEY, tiles);
  await settle(page);
  let s = await state(page);
  assert.deepEqual(asked, { style: 0, tiles: [] }, "the whole Earth in view and Esri was already asked");
  assert.deepEqual([s.max, s.esri, s.toggle], [OPEN_MAX, false, false], "zoomed out the map is the open one, with the switch offered");
  assert.ok(!/esri/i.test(s.caption));

  // Near the crossfade: the style document, once; the layer; still no tile below the crossfade zoom.
  await page.mouse.move(900, 400);
  await page.mouse.wheel(0, -1); // a reader's hand: from now on the address follows the view
  await page.evaluate((c) => document.querySelector(".xp").xpMap.jumpTo({ center: c, zoom: 12.4 }), LAND);
  await page.waitForFunction(() => document.querySelector(".xp").xpMap.getLayer("bm-esri"), null, WAIT);
  await settle(page);
  s = await state(page);
  assert.equal(asked.style, 1);
  assert.deepEqual(asked.tiles, [], "Esri tiles were fetched before the layer is drawn (map zoom 13)");
  assert.equal(s.max, DEEP_MAX);
  assert.equal(s.caption, "Cloud-free mosaic, Sentinel-2 2025 (EOX)", "below the crossfade the picture is still the open mosaic, and the caption says so");
  const paint = await page.evaluate(() => ((m) => ({ opacity: m.getPaintProperty("bm-esri", "raster-opacity"), min: m.getLayer("bm-esri").minzoom, order: m.getStyle().layers.map((l) => l.id) }))(document.querySelector(".xp").xpMap));
  assert.deepEqual(paint.opacity, ["interpolate", ["linear"], ["zoom"], 13, 0, 14, 1], "a crossfade over one zoom level, no pop");
  assert.equal(paint.min, 13);
  assert.equal(paint.order.indexOf("bm-esri"), paint.order.indexOf("bm-eox") + 1, "right above the mosaic, below roads, names and every evidence layer");

  // Deep: as far as the pictures go. Level 19 is missing here, so the last sharp level is 18: map zoom 17.5.
  await page.evaluate(() => document.querySelector(".xp").xpMap.jumpTo({ zoom: 22 }));
  await page.waitForFunction(() => document.querySelector(".xp").xpMap.getMaxZoom() === 17.5, null, WAIT);
  await settle(page);
  s = await state(page);
  assert.deepEqual([s.zoom, s.max], [17.5, 17.5], "the zoom stops half a level past the last level Esri has a picture for");
  assert.ok(Math.min(...asked.tiles) >= 14, `an Esri tile of level ${Math.min(...asked.tiles)} was fetched: below the crossfade`);
  assert.equal(s.caption, "Commercial imagery, not our evidence · dates vary by place, can be years old · Powered by Esri");
  assert.ok(s.credits.includes(`Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | ${CREDIT}`), `Esri's credit line is not in the map's credits: ${s.credits}`);
  assert.ok(s.eox, "the mosaic stays below");
  const seen = await mapPixels(page);
  assert.ok(seen.share < 0.85, `the deep view is one flat colour (${Math.round(seen.share * 100)} % ${seen.rgb})`);
  assert.match(s.hash, /&z=17\.5/, "the address holds the deep view");
  const box = await page.evaluate(() => ((c, m) => ({ right: c.right, width: c.width, map: m.right }))(document.querySelector(".xp .bm-caption > span").getBoundingClientRect(), document.querySelector(".xp").getBoundingClientRect()));
  assert.ok(box.right <= box.map && box.width > 100, "the caption is cut off at the map's edge");

  // The reader's switch: back to open imagery at once, remembered, and nothing more asked of Esri.
  await page.click(".xp .maplibregl-ctrl-attrib-button");
  await page.click(".xp .xp-open-only");
  await page.waitForFunction(() => !document.querySelector(".xp").xpMap.getLayer("bm-esri") && !document.querySelector(".xp").xpMap.isMoving() && document.querySelector(".xp").xpMap.getMaxZoom() === 13.5, null, WAIT);
  await settle(page);
  s = await state(page);
  assert.deepEqual([s.zoom, s.max, s.esri, s.toggle], [OPEN_MAX, OPEN_MAX, false, true]);
  assert.equal(s.caption, "Cloud-free mosaic, Sentinel-2 2025 (EOX)");
  assert.ok(!/esri/i.test(s.credits), "Esri is still credited after its picture is gone");
  assert.equal(await page.evaluate(() => localStorage.getItem("tk-open-imagery")), "1");
  const before = { style: asked.style, tiles: asked.tiles.length };
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector(".xp")?.xpMap?.getLayer("pt"), null, WAIT);
  await settle(page);
  s = await state(page);
  assert.deepEqual([s.zoom, s.max, s.esri, s.toggle], [OPEN_MAX, OPEN_MAX, false, true], "the choice did not survive a reload");
  assert.deepEqual({ style: asked.style, tiles: asked.tiles.length }, before, "Esri was asked although the reader chose open imagery only");
  // …and back on.
  await page.click(".xp .maplibregl-ctrl-attrib-button");
  await page.click(".xp .xp-open-only");
  await page.waitForFunction(() => document.querySelector(".xp").xpMap.getLayer("bm-esri"), null, WAIT);
  assert.equal(await page.evaluate(() => localStorage.getItem("tk-open-imagery")), null);
  await page.context().close();
});

test("with a key: a link to a deep view lands there", { timeout: 300_000 }, async () => {
  const { page } = await open("#map:v=1&c=38.16,-3.41&z=16.2", FAKE_KEY, tiles);
  await page.waitForFunction(() => document.querySelector(".xp").xpMap.getLayer("bm-esri"), null, WAIT);
  await settle(page);
  const s = await state(page);
  assert.equal(s.zoom, 16.2);
  assert.match(s.hash, /&z=16\.2/);
  await page.context().close();
});

test("with a key Esri refuses (not valid here, expired, the free month used up): the open map, no blank, no placeholder", { timeout: 300_000 }, async () => {
  // ArcGIS reports a refused token as JSON with status 200.
  const { page } = await open("#map:v=1&c=38.16,-3.41&z=16", FAKE_KEY, (route) => route.fulfill({ headers: CORS, contentType: "text/plain", body: '{"error":{"code":498,"message":"Invalid token.","details":[]}}' }));
  await page.waitForFunction(() => document.querySelector(".xp .bm-caption").textContent.includes("EOX") && document.querySelector(".xp").xpMap.getMaxZoom() === 13.5 && !document.querySelector(".xp").xpMap.isMoving(), null, WAIT);
  await settle(page);
  const s = await state(page);
  assert.deepEqual([s.zoom, s.max, s.esri], [OPEN_MAX, OPEN_MAX, false]);
  const seen = await mapPixels(page);
  assert.ok(seen.share < 0.85, `the map is one flat colour after Esri refused (${Math.round(seen.share * 100)} % ${seen.rgb})`);
  await page.context().close();
});

test("with the real key (ARCGIS_API_KEY): Esri's own style document and tiles, deep over a city, and no placeholder where the pictures end", { timeout: 600_000, skip: REAL_KEY ? false : "ARCGIS_API_KEY is not set" }, async () => {
  const { page } = await open("#map:v=1&c=36.8219,-1.2921&z=17", REAL_KEY, null);
  const placeholders = [];
  page.on("response", (r) => {
    if (r.url().includes("arcgis.com") && r.headers()["content-length"] === "2521") placeholders.push(r.url().replace(/token=[^&]+/, "token=…"));
  });
  await page.waitForFunction(() => document.querySelector(".xp").xpMap.getLayer("bm-esri"), null, WAIT);
  await settle(page, 3000);
  let s = await state(page);
  assert.ok(s.esri && s.zoom > OPEN_MAX, `Nairobi at zoom ${s.zoom}: no deep picture`);
  assert.match(s.caption, /Powered by Esri/);
  assert.match(s.credits, /Powered by <a href="https:\/\/www\.esri\.com"[^>]*>Esri<\/a> \| \S/);
  const city = await mapPixels(page);
  assert.ok(city.share < 0.85, `the city is one flat colour (${Math.round(city.share * 100)} % ${city.rgb})`);
  // As deep as it goes, then somewhere remote: wherever a level is missing the zoom comes back to the last sharp one.
  for (const centre of [[36.8219, -1.2921], [23.5, -18.9], [-30, -15]]) {
    await page.evaluate((c) => document.querySelector(".xp").xpMap.jumpTo({ center: c, zoom: 22 }), centre);
    await settle(page, 4000);
    s = await state(page);
    assert.ok(s.zoom <= s.max && s.max <= DEEP_MAX && s.max >= OPEN_MAX, `${centre}: zoom ${s.zoom}, limit ${s.max}`);
    const seen = await mapPixels(page);
    const [r, g, b] = seen.rgb;
    const grey = seen.share > 0.5 && r > 150 && Math.max(r, g, b) - Math.min(r, g, b) < 12; // the placeholder is a pale grey sheet
    assert.ok(!grey, `${centre}: the map shows a flat pale grey (${seen.rgb}, ${Math.round(seen.share * 100)} %): a placeholder tile was drawn`);
    console.log(`  real key: ${centre} → zoom ${s.zoom}, limit ${s.max}, caption "${s.caption}"`);
  }
  console.log(`  real key: ${placeholders.length} placeholder tiles were answered and none drawn`);
  await page.context().close();
});
