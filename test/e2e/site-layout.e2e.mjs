// Browser test (not part of the offline `pnpm test`): the public site's layout on a phone and a
// desktop. Same setup as marker-click.e2e.mjs: a served export and a Playwright browser.
//   E2E_BASE=http://127.0.0.1:8080 pnpm test:e2e

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:8080";
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const WAIT = { timeout: 90_000 };
let browser;
before(async () => (browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })));
after(() => browser?.close());

async function open(path, size) {
  const context = await browser.newContext(size);
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT.timeout);
  await page.goto(`${BASE}/${path}`, { waitUntil: "load", timeout: WAIT.timeout });
  return page;
}
const mapReady = (page) => page.waitForFunction(() => document.querySelector(".xp")?.xpMap?.getLayer("pt"), null, WAIT);
const aCase = async () => (await (await fetch(`${BASE}/api/map.json`)).json()).cases.find((c) => c.group === "published").id;

test("credits never cover Replay, folded or open, with the ocean-heat layer on", { timeout: 240_000 }, async () => {
  const page = await open("#map:v=1&m=p&l=cl-sst", DESKTOP);
  await mapReady(page);
  await page.waitForFunction(() => /GHRSST/.test(document.querySelector(".maplibregl-ctrl-attrib-inner")?.textContent ?? ""), null, WAIT);
  const look = () =>
    page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const [a, b] = [r(".maplibregl-ctrl-attrib"), r(".xp-btn--replay")];
      const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      return {
        open: document.querySelector(".maplibregl-ctrl-attrib").classList.contains("maplibregl-compact-show"),
        overlap: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        onTop: document.elementFromPoint(c.x, c.y)?.classList.contains("xp-btn--replay"),
      };
    });
  assert.deepEqual(await look(), { open: false, overlap: false, onTop: true }, "a new layer's credit does not unfold the box");
  await page.click(".maplibregl-ctrl-attrib-button");
  assert.deepEqual(await look(), { open: true, overlap: false, onTop: true }, "the reader can open it, and it stays clear of the time bar");
  await page.context().close();
});

test("Live offers only layers whose data this edition carries", { timeout: 240_000 }, async () => {
  const { files } = await (await fetch(`${BASE}/api/map.json`)).json();
  const page = await open("#map:v=1&m=l", DESKTOP);
  await page.waitForSelector(".lg-row", WAIT);
  const titles = await page.$$eval(".lg-title", (n) => n.map((x) => x.textContent));
  for (const [file, title] of [["api/storms.json", "Tropical cyclones"], ["api/marine/fishing.json", "Fishing effort (30 days)"]]) assert.equal(titles.includes(title), files.includes(file), title);
  assert.equal(await page.$$eval(".lg-group", (n) => n.filter((g) => !g.querySelector(".lg-row")).length), 0, "no empty group");
  await page.context().close();
});

test("without WebGL the cases still open, and Live says why it is empty", { timeout: 240_000 }, async () => {
  const noGl = await chromium.launch({ args: ["--disable-3d-apis"] });
  try {
    const page = await noGl.newPage(DESKTOP);
    page.setDefaultTimeout(WAIT.timeout);
    await page.goto(`${BASE}/#map:v=1&m=l`, { waitUntil: "load", timeout: WAIT.timeout });
    await page.waitForFunction(() => /could not start/.test(document.querySelector("#layer-groups")?.textContent ?? ""), null, WAIT);
    await page.click('.mode >> text="Cases"');
    await page.click(".pane.is-on .case-row >> nth=0");
    await page.waitForSelector(".case-view h1, .case-view h2", WAIT);
  } finally {
    await noGl.close();
  }
});

test("phone: no page is wider than the screen", { timeout: 240_000 }, async () => {
  for (const path of ["", "watch/", `watch/case/${await aCase()}/`, "developers/", "trust.html"]) {
    const page = await open(path, PHONE);
    const [w, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(w <= 390 && inner === 390, `${path || "landing"} is ${w}px wide`);
    await page.context().close();
  }
});

test("phone: the controls are in sight, big enough and not covered; the sheet can be read to its end", { timeout: 240_000 }, async () => {
  const page = await open("", PHONE);
  await mapReady(page);
  await page.waitForSelector(".pick", { ...WAIT, state: "attached" });
  const bad = await page.evaluate(() => {
    const out = [];
    for (const s of [".mode", ".panel-toggle", ".xp-input", ".xp-btn--world", ".maplibregl-ctrl-zoom-in", ".maplibregl-ctrl-zoom-out"])
      for (const n of document.querySelectorAll(s)) {
        const r = n.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (r.width < 44 || r.height < 44) out.push(`${s} ${Math.round(r.width)}×${Math.round(r.height)}`);
        if (!n.contains(top) && !top?.contains(n)) out.push(`${s} is covered by ${top?.className}`);
      }
    for (const n of document.querySelectorAll("input:not([type=range]):not([type=checkbox]), select, textarea")) if (parseFloat(getComputedStyle(n).fontSize) < 16) out.push(`${n.className} would zoom the page`);
    return out;
  });
  assert.deepEqual(bad, []);
  // Half open, the globe keeps the larger part of the screen, and the last line of the panel can still be scrolled into view.
  const sheetTop = await page.evaluate(() => document.getElementById("panel").getBoundingClientRect().top);
  assert.ok(sheetTop >= 844 * 0.5, `the half-open sheet starts at ${Math.round(sheetTop)}px: the globe must keep at least half the screen`);
  const last = await page.evaluate(() => {
    const b = document.getElementById("panel-body");
    b.scrollTop = b.scrollHeight;
    return document.querySelector(".pane.is-on").lastElementChild.getBoundingClientRect().bottom;
  });
  assert.ok(last <= 844, `the end of the panel sits at ${Math.round(last)}px`);
  await page.tap(".panel-toggle");
  await page.waitForFunction(() => document.getElementById("panel").getBoundingClientRect().top < 80, null, WAIT);
  // Raised all the way, nothing of the map's lies over the sheet: its tabs and its filter buttons can be pressed.
  await page.tap('.mode[data-mode="cases"]');
  await page.waitForSelector(".pane.is-on .tally-b", WAIT);
  const covered = await page.evaluate(() => {
    const out = [];
    for (const s of [".panel-grip", ".mode", ".panel-toggle", ".pane.is-on .tally-b"])
      for (const n of document.querySelectorAll(s)) {
        const r = n.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (s !== ".panel-grip" && (r.width < 44 || r.height < 44)) out.push(`${s} ${Math.round(r.width)}×${Math.round(r.height)}`);
        if (!n.contains(top) && !top?.contains(n)) out.push(`${s} is covered by ${top?.className}`);
      }
    return out;
  });
  assert.deepEqual(covered, []);
  // Under the raised sheet the map's own search field and buttons are out of reach, not just out of sight.
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".xp-top")).visibility), "hidden");
  await page.context().close();
});

test("phone: a case opens in the sheet where the sheet is, the map stays in sight, and closing puts the sheet and the map back", { timeout: 240_000 }, async () => {
  const page = await open("", PHONE);
  await mapReady(page);
  await page.waitForSelector(".pane.is-on a.case-row", WAIT);
  const state = () =>
    page.evaluate(() => ({ snap: document.getElementById("panel").dataset.snap, top: Math.round(document.getElementById("panel").getBoundingClientRect().top), scrollY: Math.round(scrollY), open: !document.querySelector(".case-view")?.hidden }));
  const settle = (snap) => page.waitForFunction((want) => document.getElementById("panel").dataset.snap === want && document.getElementById("panel").getAnimations().length === 0, snap, WAIT);
  const before = await state();
  assert.equal(before.snap, "half");
  // Where the reader was looking: a place of their own, not the opening view.
  const camera = () => page.evaluate(() => ((m) => ({ lng: m.getCenter().lng, lat: m.getCenter().lat, zoom: m.getZoom(), pad: m.getPadding().bottom }))(document.querySelector(".xp").xpMap));
  await page.evaluate(() => document.querySelector(".xp").xpMap.jumpTo({ center: [-8, 24], zoom: 4 }));
  const was = await camera();
  // A row below the fold of the half-open sheet: bringing it into view must scroll the sheet's text, never the page.
  const row = page.locator(".pane.is-on a.case-row").nth(2);
  await row.scrollIntoViewIfNeeded();
  await row.tap();
  await page.waitForSelector(".case-view article.case .case-h", WAIT);
  await page.waitForTimeout(600);
  const opened = await state();
  assert.deepEqual({ snap: opened.snap, scrollY: opened.scrollY }, { snap: "half", scrollY: 0 }, "opening a case leaves the sheet half open and the page where it was");
  assert.ok(Math.abs(opened.top - before.top) <= 2, `the sheet moved from ${before.top}px to ${opened.top}px`);
  // Raised to read, then closed: back to the half-open sheet over the map.
  await page.tap(".panel-toggle");
  await settle("full");
  await page.tap(".case-view .cv-bar button");
  await settle("half");
  const closed = await state();
  assert.deepEqual({ snap: closed.snap, scrollY: closed.scrollY, open: closed.open }, { snap: "half", scrollY: 0, open: false });
  // The sheet coming down in the same moment must not stop the flight back half-way. Waits for the map to
  // arrive, however long the machine takes over the flight; the message says where it was left if it never does.
  const back = async (what) => {
    await page
      .waitForFunction(
        (to) => ((m) => !m.isMoving() && Math.abs(m.getCenter().lng - to.lng) < 0.5 && Math.abs(m.getCenter().lat - to.lat) < 0.5 && Math.abs(m.getZoom() - to.zoom) < 0.05 && Math.abs(m.getPadding().bottom - to.pad) <= 1)(document.querySelector(".xp").xpMap),
        was,
        { timeout: 30_000 },
      )
      .catch(() => null);
    const now = await camera();
    assert.ok(Math.abs(now.lng - was.lng) < 0.5 && Math.abs(now.lat - was.lat) < 0.5 && Math.abs(now.zoom - was.zoom) < 0.05, `${what}, the map is at ${now.lng.toFixed(2)}, ${now.lat.toFixed(2)} z${now.zoom.toFixed(2)}; the reader was at ${was.lng.toFixed(2)}, ${was.lat.toFixed(2)} z${was.zoom.toFixed(2)}`);
    assert.ok(Math.abs(now.pad - was.pad) <= 1, `${what}, the map keeps ${Math.round(now.pad)} px clear at the bottom, the half-open sheet needs ${Math.round(was.pad)}`);
  };
  await back("after closing");
  // The same with no pause anywhere: the sheet raised and the case closed while the camera is still on its
  // way to the case. (The flight it replaced once counted as a camera named by a link, and the map stayed.)
  await row.tap();
  await page.waitForSelector(".case-view .cv-bar button", WAIT);
  await page.evaluate(
    () =>
      new Promise((done) => {
        const map = document.querySelector(".xp").xpMap;
        document.querySelector(".panel-toggle").click();
        // Closed once the camera has visibly gone on (three frames of it), or after 1.2 s on a machine too busy to draw them.
        let frames = 0;
        const close = () => (map.off("move", step), document.querySelector(".case-view .cv-bar button").click(), done());
        const step = () => ++frames === 3 && close();
        map.on("move", step);
        setTimeout(() => frames < 3 && close(), 1200);
      }),
  );
  await settle("half");
  await back("after closing a case in mid-flight");
  await page.context().close();
});

test("a case page stands on its own: no redirect, no map code", { timeout: 240_000 }, async () => {
  // As a person's browser: the site once sent those, but not headless ones, away from this page.
  const context = await browser.newContext({ ...PHONE, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  const page = await context.newPage();
  const scripts = [];
  page.on("request", (r) => r.resourceType() === "script" && scripts.push(r.url()));
  const url = `${BASE}/watch/case/${await aCase()}/`;
  await page.goto(url, { waitUntil: "load", timeout: WAIT.timeout });
  await page.waitForTimeout(1000);
  assert.equal(page.url(), url);
  assert.deepEqual(scripts.filter((s) => /maplibre|explore/.test(s)), []);
  await context.close();
});
