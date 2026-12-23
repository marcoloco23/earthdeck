#!/usr/bin/env node
// Dev-only: takes a scripted tour of the public site in a real, GPU-backed Chromium. Writes one video per
// tour, a screenshot and a film strip per step, and metrics.json (load, frame pacing, layout shift, long
// tasks, bytes, blank-map checks), so two versions of the UI can be compared. This file is only the
// engine; what the tour does is data, in ui-capture.tour.mjs. How to: docs/ui-capture.md
//
// Usage: node scripts/ui-capture.mjs (--dir <exported site> | --url <base>) --out <dir>
//          [--tour <file>] [--tours desktop,phone] [--schemes dark,light] [--headed] [--no-video] [--ffmpeg <path>]
// With ARCGIS_API_KEY in the environment the site is told it has that key for the deep-zoom background (Esri
// World Imagery), whatever the export says, so "wheel-to-limit" goes on to the deep limit. It uses the key's tiles.

import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { inflateSync } from "node:zlib";
import { chromium } from "playwright";

const { values: arg } = parseArgs({
  options: {
    dir: { type: "string" },
    url: { type: "string" },
    out: { type: "string" },
    tour: { type: "string", default: new URL("./ui-capture.tour.mjs", import.meta.url).pathname },
    tours: { type: "string" },
    schemes: { type: "string" },
    headed: { type: "boolean", default: false },
    "no-video": { type: "boolean", default: false },
    ffmpeg: { type: "string", default: "/opt/homebrew/bin/ffmpeg" },
  },
});
const plan = await import(pathToFileURL(resolve(arg.tour)).href);
const kinds = arg.tours?.split(",") ?? Object.keys(plan.tours);
const schemes = arg.schemes?.split(",") ?? plan.schemes;
if (!arg.out || !arg.dir === !arg.url || kinds.some((t) => !plan.tours[t]) || schemes.some((s) => s !== "dark" && s !== "light")) {
  console.error("usage: node scripts/ui-capture.mjs (--dir <exported site> | --url <base>) --out <dir> [--tour <file>] [--tours desktop,phone] [--schemes dark,light] [--headed] [--no-video] [--ffmpeg <path>]");
  process.exit(2);
}
const out = resolve(arg.out);
/** A key for the deep-zoom background, to tour the site as it is with one (docs/runbook.md, "Deep-zoom imagery"). */
const DEEP_KEY = process.env.ARCGIS_API_KEY || null;
const STRIPS = "strips";
mkdirSync(join(out, STRIPS), { recursive: true });
const hasFfmpeg = existsSync(arg.ffmpeg);
/** Film strips and the early load frames come out of the video; without ffmpeg, from screenshots taken meanwhile. */
const fromVideo = hasFfmpeg && !arg["no-video"];
const burst = !hasFfmpeg;

const IDLE_CAP = 30_000; // longest wait for the map to go idle
const STEP_CAP = 100_000; // longest a whole step may take
const BLANK_OVER = 0.97;
const HOLES_OVER = 0.1; // share of bare backdrop, once the globe fills the map
const FILLS_FROM_ZOOM = 5;
const VIDEO_FPS = 25; // what Playwright records at
const STRIP = { cols: 8, maxFrames: 96 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);

// ---- a static server for --dir ------------------------------------------------------------------
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".geojson": "application/geo+json", ".jsonl": "application/jsonl",
  ".webmanifest": "application/manifest+json", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
};
async function serve(dir) {
  const root = resolve(dir);
  readFileSync(join(root, "index.html")); // fail now, not in the browser
  const server = createServer((req, res) => {
    try {
      let file = resolve(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
      if (file !== root && !file.startsWith(root + sep)) throw new Error("outside");
      if (statSync(file).isDirectory()) file = join(file, "index.html");
      const body = readFileSync(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "content-length": body.length });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    }
  });
  await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => (server.closeAllConnections(), server.close()) };
}

// ---- pixels ---------------------------------------------------------------------------------------
/** Minimal PNG decoder: 8-bit RGB/RGBA, not interlaced, which is what Chromium writes. */
function decodePng(buf) {
  const [w, h, depth, type, interlace] = [buf.readUInt32BE(16), buf.readUInt32BE(20), buf[24], buf[25], buf[28]];
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace) throw new Error(`unsupported PNG (depth ${depth}, type ${type})`);
  const idat = [];
  for (let p = 8; p < buf.length; ) {
    const len = buf.readUInt32BE(p);
    if (buf.toString("latin1", p + 4, p + 8) === "IDAT") idat.push(buf.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = type === 6 ? 4 : 3;
  const row = w * bpp;
  const px = Buffer.alloc(row * h);
  for (let y = 0, i = 0; y < h; y++) {
    const filter = raw[i++];
    for (let x = 0, o = y * row; x < row; x++, o++) {
      const a = x >= bpp ? px[o - bpp] : 0;
      const b = y ? px[o - row] : 0;
      const c = x >= bpp && y ? px[o - row - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[o] = raw[i++] + add;
    }
  }
  return { w, h, bpp, px };
}
/** Share of the map's own pixels within ±6 per channel of its most common colour, and of the backdrop's. */
function flatness({ w, h, bpp, px }, cells, cell, backdrop) {
  const seen = new Map();
  const each = (fn) => {
    for (const [cx, cy] of cells) for (let y = cy; y < Math.min(h, cy + cell); y++) for (let x = cx; x < Math.min(w, cx + cell); x++) fn((y * w + x) * bpp);
  };
  let n = 0;
  each((o) => {
    const k = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2];
    seen.set(k, (seen.get(k) ?? 0) + 1);
    n++;
  });
  if (!n) return null;
  let [mode, top] = [0, 0];
  for (const [k, c] of seen) if (c > top) [mode, top] = [k, c];
  const share = ([r, g, b]) => {
    let near = 0;
    each((o) => Math.abs(px[o] - r) <= 6 && Math.abs(px[o + 1] - g) <= 6 && Math.abs(px[o + 2] - b) <= 6 && near++);
    return near / n;
  };
  const colour = [mode >> 16, (mode >> 8) & 255, mode & 255];
  return { ratio: share(colour), colour, colours: seen.size, backdrop: backdrop ? share(backdrop) : null };
}

// ---- in the page: observers, map hooks, frame sampler (addInitScript) ---------------------------------
function inject(site) {
  if (window.top !== window) return;
  const now = () => performance.now();
  const map = () => document.querySelector(site.map.host)?.[site.map.property] ?? null;
  const t = {}; // load milestones, ms since navigation start
  const shifts = [];
  const tasks = [];
  let renders = 0;
  const watch = (type, take) => {
    const po = new PerformanceObserver((l) => l.getEntries().forEach(take));
    po.observe({ type, buffered: true });
    return () => po.takeRecords().forEach(take);
  };
  const flush = [
    watch("layout-shift", (e) => {
      if (e.hadRecentInput) return;
      const n = (e.sources ?? []).map((s) => s.node).filter((x) => x?.nodeType === 1);
      shifts.push({ at: e.startTime, value: e.value, nodes: n.slice(0, 3).map((x) => x.tagName.toLowerCase() + (x.id ? `#${x.id}` : "") + (typeof x.className === "string" && x.className ? `.${x.className.trim().split(/\s+/)[0]}` : "")) });
    }),
    watch("longtask", (e) => tasks.push({ at: e.startTime, ms: e.duration })),
  ];
  const hook = (m) => {
    t.mounted = now();
    m.on("render", () => {
      renders++;
      t.firstFrame ??= now();
    });
    if (m.loaded()) t.loaded = now();
    else m.once("load", () => (t.loaded = now()));
    m.on("idle", () => {
      if (t.settled === undefined && t.loaded !== undefined && m.areTilesLoaded()) t.settled = now();
    });
  };
  const poll = () => {
    const m = map();
    if (m && t.mounted === undefined && m.getCanvas().isConnected) hook(m);
    if (t.live === undefined && document.querySelector(site.mapShown)) t.live = now();
    if ((t.mounted === undefined || t.live === undefined) && now() < 90_000) requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);

  let run = null;
  const cap = {
    t,
    map,
    start() {
      const r = (run = { t0: now(), renders0: renders, deltas: [], last: 0 });
      const tick = (ts) => {
        if (run !== r) return;
        if (r.last) r.deltas.push(ts - r.last);
        r.last = ts;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    stop() {
      const r = run;
      run = null;
      if (!r) return null;
      return { windowMs: now() - r.t0, deltas: r.deltas, mapRenders: renders - r.renders0, cssAnimations: document.getAnimations().filter((a) => a.playState === "running").length, ...cap.since(r.t0) };
    },
    since(t0) {
      flush.forEach((f) => f());
      const s = shifts.filter((x) => x.at >= t0);
      const l = tasks.filter((x) => x.at + x.ms >= t0);
      return { cls: s.reduce((a, x) => a + x.value, 0), shifts: s, longTasks: { count: l.length, totalMs: l.reduce((a, x) => a + x.ms, 0) } };
    },
    /** Resolves when the camera has stood still for three frames. */
    moveEnd: (max) =>
      new Promise((done) => {
        const t0 = now();
        let still = 0;
        const f = () => {
          still = map()?.isMoving() ? 0 : still + 1;
          if (still >= 3 || now() - t0 > max) done({ ok: still >= 3, ms: now() - t0 });
          else requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      }),
    /** Resolves at the second `idle` in a row (the first one can itself add layers), or after `max`. */
    settle: (max) =>
      new Promise((done) => {
        const m = map();
        if (!m) return done({ idle: false, ms: 0, noMap: true });
        const t0 = now();
        let n = 0;
        const end = (idle) => {
          clearTimeout(timer);
          m.off("idle", onIdle);
          done({ idle, ms: now() - t0 });
        };
        const again = () => m.triggerRepaint();
        const onIdle = () => (++n >= 2 ? end(true) : setTimeout(again, 150));
        const timer = setTimeout(() => end(false), max);
        m.on("idle", onIdle);
        again();
      }),
    camera() {
      const m = map();
      if (!m) return null;
      const c = m.getCenter();
      return { zoom: m.getZoom(), maxZoom: m.getMaxZoom(), center: [c.lng, c.lat], tilesLoaded: m.areTilesLoaded() };
    },
    /** What shows where the map draws nothing: the style's background, else the page's behind the canvas. */
    backdrop() {
      const m = map();
      const css = m?.getStyle()?.layers?.find((l) => l.type === "background")?.paint?.["background-color"];
      const rgb = (c) => {
        const x = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
        x.fillStyle = c;
        x.fillRect(0, 0, 1, 1);
        const d = x.getImageData(0, 0, 1, 1).data;
        return d[3] === 255 ? [d[0], d[1], d[2]] : null;
      };
      if (typeof css === "string" && rgb(css)) return rgb(css);
      for (let e = m?.getCanvas(); e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c) return c;
      }
      return null;
    },
    placeAt(x, y) {
      const r = map().getCanvas().getBoundingClientRect();
      const c = map().unproject([x - r.left, y - r.top]);
      return [c.lng, c.lat];
    },
    /** A place's point on screen, and whether it is on the near side and not under the UI. */
    pointOf(lon, lat) {
      const m = map();
      const canvas = m.getCanvas();
      const r = canvas.getBoundingClientRect();
      const p = m.project([lon, lat]);
      const b = m.unproject(p);
      const [x, y] = [p.x + r.left, p.y + r.top];
      const near = Math.abs(b.lat - lat) < 0.5 && Math.abs(((b.lng - lon + 540) % 360) - 180) < 0.5;
      return { x, y, reachable: near && document.elementFromPoint(x, y) === canvas };
    },
    /** The map box on screen and the cells of it that no other element covers. */
    openCells(cell) {
      const canvas = map()?.getCanvas();
      if (!canvas) return null;
      const r = canvas.getBoundingClientRect();
      const [x0, y0, x1, y1] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)].map(Math.round);
      const cells = [];
      for (let y = 0; y + cell <= y1 - y0; y += cell) for (let x = 0; x + cell <= x1 - x0; x += cell) if (document.elementFromPoint(x0 + x + cell / 2, y0 + y + cell / 2) === canvas) cells.push([x, y]);
      return { clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, cells };
    },
  };
  window.__cap = cap;
}

// ---- browser ------------------------------------------------------------------------------------------
const GPU_ARGS = ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl"];
/** The WebGL renderer and the frame interval of an empty page. */
async function probe(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async () => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      const renderer = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : "no WebGL";
      const d = [];
      await new Promise((done) => {
        let last = 0;
        const f = (ts) => {
          if (last) d.push(ts - last);
          last = ts;
          d.length < 90 ? requestAnimationFrame(f) : done();
        };
        requestAnimationFrame(f);
      });
      return { renderer, refreshMs: d.sort((a, b) => a - b)[45] };
    });
  } finally {
    await page.close();
  }
}
const isSoftware = (r) => /swiftshader|llvmpipe|no webgl/i.test(r);
async function launch() {
  for (const headless of arg.headed ? [false] : [true, false]) {
    const browser = await chromium.launch({ headless, args: GPU_ARGS, ...(headless ? { channel: "chromium" } : {}) });
    try {
      const { renderer, refreshMs } = await probe(browser);
      const backed = !isSoftware(renderer);
      if (backed || !headless) return { browser, gpu: { renderer, backed }, headless, refreshMs };
      console.warn(`headless draws in software (${renderer}); trying a real window`);
    } catch (e) {
      await browser.close();
      throw e;
    }
    await browser.close();
  }
}

// ---- the video: its clock, stills and film strips ---------------------------------------------------------
const ffmpeg = (...a) => execFileSync(arg.ffmpeg, ["-v", "error", "-y", ...a], { timeout: 60_000, maxBuffer: 1 << 26 });
/** Second of the video in which the magenta start mark first shows (see `mark` in tour()). */
function findMark(video) {
  const px = ffmpeg("-t", "10", "-i", video, "-vf", `fps=${VIDEO_FPS},scale=1:1`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
  for (let i = 0; i + 2 < px.length; i += 3) if (px[i] > 180 && px[i + 1] < 90 && px[i + 2] > 180) return i / 3 / VIDEO_FPS;
  return null;
}
function cutStrip(video, file, { startS, endS }, width) {
  const dur = Math.max(0.2, endS - startS);
  const fps = Math.min(VIDEO_FPS, STRIP.maxFrames / dur);
  const frames = Math.max(1, Math.min(STRIP.maxFrames, Math.floor(dur * fps)));
  const rows = Math.ceil(frames / STRIP.cols);
  ffmpeg("-ss", String(Math.max(0, startS)), "-t", String(dur), "-i", video, "-vf", `fps=${fps},scale=${width}:-1,tile=${STRIP.cols}x${rows}`, "-frames:v", "1", join(out, file));
  return { file, fps: round(fps, 2), cols: STRIP.cols, rows };
}

// ---- one tour: the interpreter ----------------------------------------------------------------------------
class Skip extends Error {}
const fill = (x, cases) => JSON.parse(JSON.stringify(x ?? {}).replace(/\{([AB])\.(\w+)\}/g, (_, c, k) => JSON.stringify(String(cases[c][k])).slice(1, -1)));

async function tour({ browser, base, kind, scheme, refreshMs, cases }) {
  const name = `${kind}-${scheme}`;
  const { steps: todo, ...device } = plan.tours[kind];
  const phone = !!device.hasTouch;
  const steps = [];
  const result = { tour: name, ...device, colorScheme: scheme, deepImagery: !!DEEP_KEY, load: null, steps };
  const tmp = join(out, `.video-${name}`);
  const context = await browser.newContext({ ...device, colorScheme: scheme, ...(arg["no-video"] ? {} : { recordVideo: { dir: tmp, size: device.viewport } }) });
  if (DEEP_KEY) {
    await context.route("**/api/map.json", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), deepImagery: { provider: "esri", key: DEEP_KEY } } });
    });
  }
  let page;
  let markAt = 0; // wall clock of the start mark
  const cuts = []; // to take from the video once it is closed
  try {
    page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    // A magenta blink before anything loads ties the video's clock to ours; then white, as a new tab is.
    markAt = await page.evaluate(async () => {
      const paint = (c) => new Promise((ok) => {
        document.documentElement.style.background = c;
        requestAnimationFrame(() => requestAnimationFrame(() => ok(Date.now())));
      });
      const at = await paint("#ff00ff");
      await new Promise((ok) => setTimeout(ok, 200));
      await paint("#fff");
      await new Promise((ok) => setTimeout(ok, 200));
      return at;
    });
    await page.addInitScript(inject, plan.site);

    // Network and console. Playwright's request sizes are CDP's encodedDataLength, and unlike a page-level
    // CDP session they include what MapLibre's workers fetch.
    const own = new URL(base).host;
    const net = { firstParty: { requests: 0, bytes: 0 }, thirdParty: { requests: 0, bytes: 0 }, hosts: {} };
    const errors = (result.errors = { console: [], failed: {}, cancelled: 0 });
    const pending = new Set();
    page.on("requestfinished", (r) => {
      if (!/^https?:/.test(r.url())) return;
      const host = new URL(r.url()).host;
      const p = r.sizes().then(({ responseBodySize: b }) => {
        for (const x of [host === own ? net.firstParty : net.thirdParty, (net.hosts[host] ??= { requests: 0, bytes: 0 })]) {
          x.requests++;
          x.bytes += Math.max(0, b);
        }
      }).catch(() => {}).finally(() => pending.delete(p));
      pending.add(p);
    });
    const fail = (why, url) => {
      const f = (errors.failed[`${why} ${new URL(url).host}`] ??= { count: 0, examples: [] });
      if (f.count++ < 3) f.examples.push(url);
    };
    page.on("response", (r) => r.status() >= 400 && fail(r.status(), r.url()));
    page.on("requestfailed", (r) => {
      const why = r.failure()?.errorText ?? "failed";
      if (why === "net::ERR_ABORTED") errors.cancelled++; // MapLibre drops tiles it no longer needs
      else fail(why, r.url());
    });
    page.on("console", (m) => m.type() === "error" && errors.console.length < 50 && errors.console.push(m.text().slice(0, 300)));
    page.on("pageerror", (e) => errors.console.push(`uncaught: ${String(e).slice(0, 300)}`));

    // ---- helpers
    const cap = (fn, ...a) => page.evaluate(([f, x]) => window.__cap[f](...x), [fn, a]);
    /** Straight to CDP: page.screenshot() also waits for fonts. */
    const grab = async (clip = { x: 0, y: 0, ...device.viewport }) => {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, clip: { ...clip, scale: 1 } });
      return Buffer.from(data, "base64"); // one pixel per CSS pixel, whatever the device's density
    };
    let nn = 0;
    const shotName = (rec, label) => {
      const file = `${name}-${String(++nn).padStart(2, "0")}-${label}.png`;
      (rec.screenshots ??= []).push(file);
      return file;
    };
    const frameStats = (s) => {
      if (!s) return null;
      const d = [...s.deltas].sort((a, b) => a - b);
      const q = (p) => round(d[Math.min(d.length - 1, Math.floor(d.length * p))]);
      const dropped = d.filter((x) => x > 1.5 * refreshMs).length;
      return {
        windowMs: round(s.windowMs, 0), count: d.length, medianMs: q(0.5), p95Ms: q(0.95), maxMs: round(d.at(-1)), dropped,
        droppedPct: round((100 * dropped) / Math.max(1, d.length)), mapRenders: s.mapRenders, cssAnimations: s.cssAnimations,
        cls: round(s.cls, 4), shifts: s.shifts.slice(0, 5).map((x) => ({ ...x, at: round(x.at, 0), value: round(x.value, 4) })),
        longTasks: { count: s.longTasks.count, totalMs: round(s.longTasks.totalMs, 0) },
      };
    };
    /** Runs the measured stretch: frames sampled in the page, wall clock noted for the strip. */
    const sampled = async (rec, label, action) => {
      let on = true;
      await cap("start");
      const from = Date.now();
      const extra = burst && (async () => {
        rec.strip = { files: [], atMs: [] };
        while (on && rec.strip.files.length < STRIP.maxFrames) {
          const at = Date.now() - from;
          const png = await grab().catch(() => null);
          if (!png) break;
          const file = `${STRIPS}/${name}-${label}-${String(rec.strip.files.length + 1).padStart(2, "0")}.png`;
          writeFileSync(join(out, file), png);
          rec.strip.files.push(file);
          rec.strip.atMs.push(at);
          await sleep(100);
        }
      })();
      try {
        await action();
      } finally {
        rec.frames = frameStats(await cap("stop"));
        const to = Date.now();
        on = false;
        await extra;
        cuts.push({ rec, label, from, to });
      }
    };
    /** End of a camera move: wait for idle, then look at what the map shows. */
    const checkMap = async (rec) => {
      const s = await cap("settle", IDLE_CAP);
      const cam = await cap("camera");
      if (!cam) return void (rec.map = null);
      const cell = 12;
      const box = await cap("openCells", cell);
      const flat = box?.cells.length ? flatness(decodePng(await grab(box.clip)), box.cells, cell, await cap("backdrop")) : null;
      rec.map = {
        idle: s.idle, settleMs: round(s.ms, 0), tilesLoaded: cam.tilesLoaded, zoom: round(cam.zoom, 2), maxZoom: cam.maxZoom, center: cam.center.map((x) => round(x, 4)),
        blankRatio: flat && round(flat.ratio, 4), blank: flat ? flat.ratio > BLANK_OVER : null,
        backdropRatio: flat && round(flat.backdrop, 4), holes: flat?.backdrop == null || cam.zoom < FILLS_FROM_ZOOM ? null : flat.backdrop > HOLES_OVER,
        flatColour: flat?.colour ?? null, distinctColours: flat?.colours ?? null,
      };
    };
    /** The first match (or the nth) that can really be hit, as a point: on the phone half the sheet is off screen. */
    const hitPoint = (sel, nth) =>
      page.evaluate(([s, n]) => {
        const all = [...document.querySelectorAll(s)];
        for (const e of n === undefined ? all : all.slice(n, n + 1)) {
          const r = e.getBoundingClientRect();
          const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
          const top = document.elementFromPoint(x, y);
          if (r.width && top && (e.contains(top) || top.contains(e))) return { x, y };
        }
        return null;
      }, [sel, nth]);
    const centreOf = async (sel) => {
      const b = (await page.locator(sel).count()) ? await page.locator(sel).first().boundingBox() : null;
      if (!b) throw new Skip(`no ${sel}`);
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    /** The middle of the free map: where a hand would grab it. */
    const mapMiddle = async () => {
      const box = await cap("openCells", 12);
      if (!box?.cells.length) throw new Skip("no free map on screen");
      const mid = (i) => box.cells.map((c) => c[i]).sort((a, b) => a - b)[box.cells.length >> 1];
      return { x: box.clip.x + mid(0) + 6, y: box.clip.y + mid(1) + 6 };
    };
    const needMap = async () => {
      if (!(await cap("camera"))) throw new Skip("no live map");
    };
    const setCamera = async (to) => {
      await needMap();
      await page.evaluate((x) => void window.__cap.map().jumpTo(x), to);
      await cap("settle", IDLE_CAP);
    };
    let cursor = null; // where the last wheelMap pointed

    // ---- what a step can do. `rec` is the step's entry in metrics.json.
    const ACTIONS = {
      wait: ({ ms }) => sleep(ms),
      settle: () => cap("settle", IDLE_CAP),
      camera: (to) => setCamera(to),
      hash: ({ hash }) => page.evaluate((h) => void (location.hash = h), hash),
      async key({ key, times = 1, gapMs = 0 }) {
        for (let i = 0; i < times; i++) {
          await page.keyboard.press(key);
          await sleep(gapMs);
        }
      },
      async focus({ selector }) {
        if (!(await page.locator(selector).count())) throw new Skip(`no ${selector}`);
        await page.locator(selector).first().focus({ timeout: 4000 });
      },
      async tap({ selector, nth, or }, rec) {
        const loc = page.locator(selector).nth(nth ?? 0);
        let p = await hitPoint(selector, nth);
        if (!p && phone && (await loc.count())) {
          // Scroll its own list only, and to the top of it: scrollIntoView would also shift the page's
          // clipped boxes, and the middle of a half-raised sheet is below the screen.
          await loc.evaluate((e) => {
            let box = e.parentElement;
            while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
            if (box) box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
          });
          p = await hitPoint(selector, nth);
        }
        if (p && phone) await page.touchscreen.tap(p.x, p.y);
        else if (await loc.count()) await (phone ? loc.tap({ timeout: 4000 }) : loc.click({ timeout: 4000 }));
        else if (or) {
          rec.instead = or.action;
          await ACTIONS[or.action](or.args, rec);
        } else throw new Skip(`no ${selector}`);
      },
      async drag({ selector, map, dx, dy, steps: n, holdMs = 0 }, rec) {
        const p = map ? await mapMiddle() : await centreOf(selector);
        if (!map && !(await hitPoint(selector, 0))) rec.covered = `something lies over ${selector}; dragged there all the same`;
        const x = map ? p.x - dx / 2 : p.x; // across the middle, so a wide drag stays on the map
        const y = map ? p.y - dy / 2 : p.y;
        const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
        if (phone) await touch("touchStart", [{ x, y }]);
        else {
          await page.mouse.move(x, y);
          await page.mouse.down();
        }
        for (let i = 1; i <= n; i++) {
          await sleep(16);
          const to = { x: x + (dx * i) / n, y: y + (dy * i) / n };
          await (phone ? touch("touchMove", [to]) : page.mouse.move(to.x, to.y));
        }
        await sleep(holdMs); // a finger that rests before it lifts: a placed drag, not a throw
        await (phone ? touch("touchEnd", []) : page.mouse.up());
      },
      async wheelOver({ selector, ticks, deltaY, gapMs }) {
        const p = await centreOf(selector);
        await page.mouse.move(p.x, p.y);
        for (let i = 0; i < ticks; i++) {
          await page.mouse.wheel(0, deltaY);
          await sleep(gapMs);
        }
      },
      async wheelMap({ ticks, deltaY, gapMs, stopAtLimit }, rec) {
        if (!cursor) throw new Skip("no place on the map to point at");
        await page.mouse.move(cursor.x, cursor.y);
        let z = (await cap("camera")).zoom;
        for (let i = 1; i <= ticks; i++) {
          await page.mouse.wheel(0, deltaY);
          await sleep(gapMs);
          rec.ticks = i;
          if (stopAtLimit && i % 20 === 0) {
            const next = (await cap("camera")).zoom;
            if ((rec.stoppedAtLimit = Math.abs(next - z) < 0.02)) break;
            z = next;
          }
        }
      },
    };
    /** Before a wheelMap: point at a place, turning the globe first if it is behind it or under the UI. */
    const aim = async ({ at }, rec) => {
      await needMap();
      if (!at) return;
      const [lon, lat] = at.case ? [cases[at.case].lon, cases[at.case].lat] : at.lonLat;
      let p = await cap("pointOf", lon, lat);
      if (!p.reachable) {
        rec.turnedFirst = true;
        await setCamera({ center: [lon, lat] });
        p = await cap("pointOf", lon, lat);
      }
      cursor = { x: p.x, y: p.y, place: [lon, lat] };
    };

    const load = async (rec, args) => {
      await page.goto(base + args.path, { waitUntil: "commit", timeout: 30_000 });
      const origin = await page.evaluate(() => performance.timeOrigin);
      for (const at of args.shotsAtMs) {
        const file = shotName(rec, `load-${String(at).padStart(4, "0")}ms`);
        if (fromVideo) {
          cuts.push({ still: file, from: origin + at });
          continue;
        }
        await sleep(Math.max(0, origin + at - Date.now()));
        const asked = Date.now() - origin; // a busy page answers late: note both
        writeFileSync(join(out, file), await grab());
        (rec.takenAtMs ??= []).push([round(asked, 0), round(Date.now() - origin, 0)]);
      }
      cuts.push({ rec, label: rec.step, from: origin, to: origin + args.stripMs });
      await sleep(Math.max(0, origin + Math.max(args.stripMs, ...args.shotsAtMs) - Date.now()));
      // The page may hold the live map back (data saving, a slow line): it waits for an idle moment after `load`.
      await page.waitForFunction(() => window.__cap.t.settled !== undefined, null, { timeout: IDLE_CAP }).catch(() => (rec.timedOut = "imagery did not settle within the cap"));
      const m = await page.evaluate(() => ({ t: window.__cap.t, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime, dcl: performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd, ...window.__cap.since(0) }));
      await Promise.race([Promise.allSettled([...pending]), sleep(2000)]);
      result.load = {
        firstContentfulPaintMs: round(m.fcp, 0), domContentLoadedMs: round(m.dcl, 0), mapMountedMs: round(m.t.mounted, 0), firstGlobeFrameMs: round(m.t.firstFrame, 0),
        mapLoadedMs: round(m.t.loaded, 0), globeShownMs: round(m.t.live, 0), imagerySettledMs: round(m.t.settled, 0),
        cls: round(m.cls, 4), shifts: m.shifts.slice(0, 10).map((x) => ({ ...x, at: round(x.at, 0), value: round(x.value, 4) })),
        longTasks: { count: m.longTasks.count, totalMs: round(m.longTasks.totalMs, 0) },
        bytes: structuredClone(net),
      };
    };

    const run = async (s, rec) => {
      const measure = s.measure ?? ["frames", "map", "shot"];
      const args = fill(s.args, cases);
      for (const b of s.before ?? []) await ACTIONS[b.action](fill(b.args, cases), rec);
      const act = async () => {
        await ACTIONS[s.action](args, rec);
        if (s.until === "still") {
          await sleep(100);
          await cap("moveEnd", 8000);
        }
        if (s.tailMs) await sleep(s.tailMs);
      };
      if (s.action === "load") await load(rec, args);
      else {
        if (s.action === "wheelMap") await aim(args, rec);
        await (measure.includes("frames") ? sampled(rec, s.name, act) : act());
        if (s.action === "wheelMap") rec.cursor = { at: [round(cursor.x, 0), round(cursor.y, 0)], aimedAt: cursor.place, endedOver: (await cap("placeAt", cursor.x, cursor.y)).map((x) => round(x, 3)) };
      }
      if (measure.includes("map")) await checkMap(rec);
      if (measure.includes("shot")) writeFileSync(join(out, shotName(rec, s.name)), await grab());
      if (s.read) rec.read = await page.evaluate((r) => Object.fromEntries(Object.entries(r).map(([k, [sel, path]]) => [k, path.split(".").reduce((o, p) => o?.[p], document.querySelector(sel)) ?? null])), s.read);
      for (const b of s.after ?? []) await ACTIONS[b.action](fill(b.args, cases), rec);
      for (const [k, want] of Object.entries(s.expect ?? {})) if (rec.read[k] !== want) throw new Error(`expected ${k} to be ${want}, it is ${rec.read[k]}`);
    };

    for (const s of todo) {
      const rec = { step: s.name, ok: true };
      const t0 = Date.now();
      let timer;
      try {
        await Promise.race([run(s, rec), new Promise((_, no) => (timer = setTimeout(() => no(new Error(`step took over ${STEP_CAP / 1000} s`)), STEP_CAP)))]);
      } catch (e) {
        rec.ok = false;
        if (e instanceof Skip) rec.skipped = true;
        rec.error = String(e.message ?? e).split("\n")[0].slice(0, 300);
      } finally {
        clearTimeout(timer);
      }
      rec.stepMs = Date.now() - t0;
      steps.push(rec);
      const f = rec.frames;
      console.log(`  ${rec.ok ? "ok  " : rec.skipped ? "skip" : "FAIL"} ${s.name}${f ? `  median ${f.medianMs} p95 ${f.p95Ms} max ${f.maxMs} dropped ${f.dropped}/${f.count}` : ""}${rec.map ? `  z ${rec.map.zoom} flat ${rec.map.blankRatio}${rec.map.blank ? " BLANK" : ""}${rec.map.holes ? ` HOLES ${rec.map.backdropRatio}` : ""}` : ""}${rec.error ? `  ${rec.error}` : ""}`);
    }

    await Promise.race([Promise.allSettled([...pending]), sleep(3000)]);
    const whole = await cap("since", 0).catch(() => null);
    result.total = { cls: round(whole?.cls, 4), longTasks: whole && { count: whole.longTasks.count, totalMs: round(whole.longTasks.totalMs, 0) }, bytes: net };
  } finally {
    const video = page?.video();
    await context.close();
    if (video) {
      result.video = `${name}.webm`;
      const file = join(out, result.video);
      renameSync(await video.path(), file);
      rmSync(tmp, { recursive: true, force: true });
      const mark = hasFfmpeg ? findMark(file) : null;
      result.videoClock = mark === null ? "approximate: the video is taken to start at the start mark" : "from the start mark, good to about one video frame (40 ms)";
      const second = (wall) => round((wall - markAt) / 1000 + (mark ?? 0), 3);
      for (const c of cuts) {
        if (c.rec) c.rec.video = { startS: second(c.from), endS: second(c.to) };
        if (!fromVideo) continue;
        try {
          if (c.still) ffmpeg("-ss", String(second(c.from)), "-i", file, "-frames:v", "1", join(out, c.still));
          else c.rec.strip = cutStrip(file, `${STRIPS}/${name}-${c.label}.png`, c.rec.video, phone ? 180 : 360);
        } catch (e) {
          console.warn(`  could not cut ${c.still ?? c.label}: ${String(e.message).split("\n")[0]}`);
        }
      }
    }
  }
  return result;
}

// ---- which two cases -----------------------------------------------------------------------------------
async function pickCases(base, { url, list, where }) {
  const r = await fetch(`${base}/${url}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${base}/${url} answered ${r.status}`);
  const fit = (await r.json())[list].filter((c) => Object.entries(where).every(([k, v]) => c[k] === v) && Number.isFinite(c.lon) && Number.isFinite(c.lat));
  if (!fit.length) throw new Error(`no fitting case in ${url}`);
  const rad = Math.PI / 180;
  const cosDist = (a, b) => Math.sin(a.lat * rad) * Math.sin(b.lat * rad) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((a.lon - b.lon) * rad);
  const A = fit[0];
  return { A, B: fit.reduce((far, c) => (cosDist(A, c) < cosDist(A, far) ? c : far), A) };
}

// ---- run ----------------------------------------------------------------------------------------------------
let server = null;
let browser = null;
const stop = async () => {
  await browser?.close().catch(() => {});
  server?.close();
};
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => void stop().then(() => process.exit(130)));
try {
  if (arg.dir) server = await serve(arg.dir);
  const base = (server?.base ?? arg.url).replace(/\/+$/, "");
  const cases = await pickCases(base, plan.cases);
  const b = await launch();
  browser = b.browser;
  console.log(`renderer: ${b.gpu.renderer} (${b.headless ? "headless" : "window"}), empty-page frame interval ${round(b.refreshMs, 2)} ms`);
  if (!b.gpu.backed) console.warn("\n!!! NOT GPU-BACKED: the frame numbers of this run say nothing about real devices !!!\n");
  const metrics = {
    startedAt: new Date().toISOString(),
    source: arg.dir ? { dir: resolve(arg.dir) } : { url: base },
    gpu: b.gpu,
    headless: b.headless,
    browser: browser.version(),
    refreshMs: round(b.refreshMs, 2),
    video: !arg["no-video"],
    strips: fromVideo ? "cut from the video" : burst ? "screenshots taken during the step (no ffmpeg): they slow the frames being measured" : "none (--no-video)",
    loadAverage: { start: round(loadavg()[0]) },
    definitions: {
      frames: "requestAnimationFrame timestamps while the interaction runs; medianMs/p95Ms/maxMs are the gaps between them",
      dropped: `gaps longer than 1.5 x refreshMs, the median gap on an empty page (${round(1.5 * b.refreshMs)} ms here)`,
      mapRenders: "frames the map itself drew in that window; 0 at idle means nothing on the map is animating",
      cls: "sum of layout-shift values without hadRecentInput",
      longTasks: "main-thread tasks over 50 ms",
      firstGlobeFrameMs: "first MapLibre render event, since navigation start (may be drawn before any imagery, and before the still globe gives way: see globeShownMs)",
      imagerySettledMs: "first idle after the map's load with every tile in view loaded",
      bytes: "response bodies as sent over the network; firstParty = the site's own host",
      window: "video.startS/endS: the measured stretch, in seconds from the start of the video; strip frame i shows startS + i / fps",
      holes: `share of uncovered map pixels in the backdrop colour (nothing drawn there) over ${HOLES_OVER}, counted from zoom ${FILLS_FROM_ZOOM} up, where the globe fills the map`,
      blankRatio: `share of uncovered map pixels within 6/255 per channel of their most common colour; blank = over ${BLANK_OVER}`,
    },
    cases: Object.fromEntries(Object.entries(cases).map(([k, c]) => [k, { id: c.id, title: c.title, lon: c.lon, lat: c.lat }])),
    tours: [],
  };
  const save = () => writeFileSync(join(out, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
  for (const scheme of schemes)
    for (const kind of kinds) {
      console.log(`\n${kind}-${scheme}`);
      try {
        const r = await tour({ browser, base, kind, scheme, refreshMs: b.refreshMs, cases });
        metrics.tours.push(r);
        const l = r.load;
        if (l) console.log(`  first globe frame ${l.firstGlobeFrameMs} ms, shown ${l.globeShownMs} ms, imagery settled ${l.imagerySettledMs} ms, CLS ${l.cls}`);
      } catch (e) {
        metrics.tours.push({ tour: `${kind}-${scheme}`, error: String(e.message ?? e).split("\n")[0] });
        console.error(`  tour stopped: ${e.message ?? e}`);
        process.exitCode = 1;
      }
      metrics.loadAverage.end = round(loadavg()[0]);
      save();
    }
  console.log(`\nwrote ${out}`);
} finally {
  await stop();
}
