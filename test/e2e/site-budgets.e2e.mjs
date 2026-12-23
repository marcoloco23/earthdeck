// Browser test (not part of the offline `pnpm test`): the budgets the public site's map must keep.
// Nothing blank at the deepest zoom, on land or at sea; nothing on the page shifting while it loads;
// the transitions a reader waits for inside a set time. Same setup as site-layout.e2e.mjs.
//   E2E_BASE=http://127.0.0.1:8080 pnpm test:e2e
// The full, measured tour (video, frame pacing) is scripts/ui-capture.mjs: docs/ui-capture.md.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:8080";
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const WAIT = { timeout: 90_000 };
/** = MAX_MAP_ZOOM in web/src/site/map/model.ts */
const MAX_ZOOM = 13.5;
let browser;
before(async () => (browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })));
after(() => browser?.close());

async function open(path, size) {
  const context = await browser.newContext(size);
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT.timeout);
  // Collected from the first byte on, so shifts during loading count.
  await page.addInitScript(() => {
    window.__cls = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(`${BASE}/${path}`, { waitUntil: "load", timeout: WAIT.timeout });
  return page;
}
const mapReady = (page) => page.waitForFunction(() => document.querySelector(".xp")?.xpMap?.getLayer("pt") && document.querySelector("figure.world.is-live"), null, WAIT);
const idle = (page) => page.evaluate(() => new Promise((done) => (document.querySelector(".xp").xpMap.loaded() && document.querySelector(".xp").xpMap.areTilesLoaded() ? done() : document.querySelector(".xp").xpMap.once("idle", done))));

/** What the map's own area looks like: the share of its pixels in the one most common colour, and that colour. */
async function mapPixels(page) {
  const clip = await page.evaluate(() => {
    const p = document.getElementById("panel").getBoundingClientRect();
    const m = document.querySelector(".xp").getBoundingClientRect();
    // The middle of what the panel leaves free, clear of the controls at the edges.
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
      const k = `${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`; // 8-step buckets: JPEG noise is one colour
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    const [top, n] = [...seen].sort((a, b) => b[1] - a[1])[0];
    const [r, gr, b] = top.split(",").map((x) => Number(x) << 3);
    return { share: n / (d.length / 16), rgb: [r, gr, b] };
  }, png);
}

test("zoom stops where the imagery does: no blank or blurred frame at the limit, on land or at sea", { timeout: 300_000 }, async () => {
  const page = await open("#map:v=1&c=38.16,-3.41&z=22", DESKTOP);
  await mapReady(page);
  const limits = await page.evaluate(() => {
    const map = document.querySelector(".xp").xpMap;
    map.jumpTo({ center: [38.16, -3.41], zoom: 22 });
    return { zoom: map.getZoom(), max: map.getMaxZoom(), eox: map.getSource("bm-eox").maxzoom, base: map.getLayer("bm-gibs").maxzoom };
  });
  assert.equal(limits.max, MAX_ZOOM, "the map itself refuses to go deeper");
  assert.ok(limits.zoom <= MAX_ZOOM, `a link or a script asking for zoom 22 lands at ${limits.zoom}`);
  // 256 px tiles drawn at map zoom z come from source zoom z + 1: at the limit that is still a real tile.
  assert.ok(Math.floor(limits.max + 1) <= limits.eox, `at the limit the map asks for zoom ${Math.floor(limits.max + 1)} tiles; the mosaic has ${limits.eox}`);
  await idle(page);
  await page.waitForTimeout(800);
  const land = await mapPixels(page);
  assert.ok(land.share < 0.85, `land at the zoom limit is one flat colour (${Math.round(land.share * 100)} % ${land.rgb})`);
  // Open ocean, where the sharp mosaic has no picture at all: the sea must still be drawn, not the backdrop.
  await page.evaluate(() => document.querySelector(".xp").xpMap.jumpTo({ center: [-30, -15], zoom: 22 }));
  await idle(page);
  await page.waitForTimeout(800);
  // Deep water in Blue Marble is a flat navy close to black, so the colour alone proves nothing: take
  // the base picture away and the same spot must change, to the page's backdrop.
  const sea = await mapPixels(page);
  await page.evaluate(() => document.querySelector(".xp").xpMap.setLayoutProperty("bm-gibs", "visibility", "none"));
  await idle(page);
  await page.waitForTimeout(400);
  const bare = await mapPixels(page);
  assert.notDeepEqual(sea.rgb, bare.rgb, `open ocean at the zoom limit shows the bare backdrop (${sea.rgb}), not water`);
  const [r, , b] = sea.rgb;
  assert.ok(b > r, `open ocean at the zoom limit is not sea-coloured (${sea.rgb})`);
  await page.context().close();
});

test("nothing shifts while the page loads and the live map takes over", { timeout: 300_000 }, async () => {
  for (const [name, size] of [["desktop", DESKTOP], ["phone", PHONE]]) {
    const page = await open("", size);
    await mapReady(page);
    await page.waitForTimeout(2500);
    const cls = await page.evaluate(() => window.__cls);
    assert.ok(cls <= 0.02, `${name}: cumulative layout shift ${cls.toFixed(4)} (budget 0.02)`);
    await page.context().close();
  }
});

test("transitions keep to their time: a mode switch at once, the flight to a case in under 2.5 s, the sheet in under 0.7 s", { timeout: 300_000 }, async () => {
  const page = await open("", DESKTOP);
  await mapReady(page);
  await idle(page);
  // A mode switch changes the panel in the same frame; what animates is a fade of at most 300 ms.
  // And it leaves the map alone: a reader who had zoomed in to a place is still there.
  const camera = () => page.evaluate(() => ((m) => [m.getCenter().lng, m.getCenter().lat, m.getZoom()].map((n) => +n.toFixed(3)))(document.querySelector(".xp").xpMap));
  await page.mouse.move(900, 400); // a reader's hand on the map ends the idle turn of the globe
  await page.evaluate(() => document.querySelector(".xp").xpMap.jumpTo({ center: [37.35, -3.07], zoom: 9 }));
  const was = await camera();
  await page.click('.mode[data-mode="planet"]');
  const sw = await page.evaluate(() => ({
    on: document.getElementById("pane-planet").classList.contains("is-on"),
    longest: Math.max(0, ...document.getElementById("panel").getAnimations({ subtree: true }).map((a) => Number(a.effect.getComputedTiming().duration) || 0)),
  }));
  assert.equal(sw.on, true);
  assert.ok(sw.longest <= 300, `the panel animates for ${sw.longest} ms on a mode switch (budget 300)`);
  await page.waitForTimeout(700);
  assert.deepEqual(await camera(), was, "switching to Planet moved the map");
  // Opening a case: the camera is there, and at rest, inside 2.5 s.
  await page.click('.mode[data-mode="cases"]');
  await page.waitForSelector(".pane.is-on a.case-row", WAIT);
  const took = await page.evaluate(
    () =>
      new Promise((done) => {
        const map = document.querySelector(".xp").xpMap;
        const t0 = performance.now();
        let last = 0;
        map.on("moveend", () => (last = performance.now() - t0));
        document.querySelector(".pane.is-on a.case-row").click();
        const poll = setInterval(() => {
          if (last && !map.isMoving()) (clearInterval(poll), done(last));
        }, 100);
        setTimeout(() => (clearInterval(poll), done(last || Infinity)), 8000);
      }),
  );
  assert.ok(took <= 2500, `the flight to a case took ${Math.round(took)} ms (budget 2500)`);
  assert.equal(await page.evaluate(() => document.querySelector(".case-view").hidden), false);
  await page.context().close();

  const phone = await open("", PHONE);
  await phone.waitForSelector("#panel[data-snap]", WAIT);
  const sheet = await phone.evaluate(
    () =>
      new Promise((done) => {
        const panel = document.getElementById("panel");
        const t0 = performance.now();
        document.querySelector(".panel-toggle").click();
        const poll = () => (panel.getBoundingClientRect().top < 80 && !panel.getAnimations().length ? done(performance.now() - t0) : performance.now() - t0 > 3000 ? done(Infinity) : requestAnimationFrame(poll));
        poll();
      }),
  );
  assert.ok(sheet <= 700, `the sheet took ${Math.round(sheet)} ms to rise (budget 700)`);
  await phone.context().close();
});
