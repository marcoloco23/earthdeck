// The Earth Engine confirmer (gee_query forest_change) and the quota rules around it — offline.
// The result shapes are recorded from live value:compute answers (2026-12-22).

import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alertCellsExpression, cellStatsExpression, compositeWindows, forestChange, surfaceStats, topCells } from "../src/clients/forestchange.js";
import { GeeClient } from "../src/clients/gee.js";
import { Ledger } from "../src/ledger/store.js";
import type { BBox } from "../src/types.js";
import { Journal, readJournal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { countRefusals } from "../src/runner/metrics.js";
import { capsFromEnv, isMonthlyExhaustion, QuotaExceeded, QuotaGovernor } from "../src/watch/quota.js";
import { RULES, ToolError, type ToolCall } from "../src/watch/rules/index.js";
import { parseWatchlist } from "../src/watch/watchlist.js";
import { jsonResponse, mockFetch } from "./helpers.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const client = () => new GeeClient({ clientEmail: "x@y.iam.gserviceaccount.com", privateKey, project: "p" }, "https://ee.test/v1");
const BOX: BBox = [-52.4, -6.9, -51.9, -6.4];
const WINDOW = { dateFrom: "2026-06-28", dateTo: "2026-09-26", asOf: "2026-10-20" };

test("forest change: composites sit strictly outside the alert window and never pass asOf", () => {
  assert.deepEqual(compositeWindows(WINDOW), { before: { from: "2026-04-29", to: "2026-06-27" }, after: { from: "2026-09-27", to: "2026-10-20" } });
  assert.equal(compositeWindows({ ...WINDOW, asOf: "2027-01-01" }).after.to, "2026-11-25");
  // The negative test reads the same season a year earlier, on this year's alerted pixels.
  assert.deepEqual(compositeWindows({ ...WINDOW, yearsBack: 1 }), { before: { from: "2025-04-29", to: "2025-06-27" }, after: { from: "2025-09-27", to: "2025-10-20" } });
  const now = JSON.stringify(cellStatsExpression([BOX], WINDOW).values.newAlerts);
  assert.equal(JSON.stringify(cellStatsExpression([BOX], { ...WINDOW, yearsBack: 1 }).values.newAlerts), now, "same alert mask");
});

test("forest change: the fullest cells become boxes, stable on ties, clipped to the area", () => {
  // cell = column + 1000 × row, 0.02° each
  const cells = topCells({ cell: { "3001": 12.5, "24": 40, "24024": 12.5, "0": 1 } }, [0, 0, 0.485, 0.49], 3);
  assert.deepEqual(cells, [
    [0.48, 0, 0.485, 0.02],
    [0.02, 0.06, 0.04, 0.08],
    [0.48, 0.48, 0.485, 0.49],
  ]);
  assert.deepEqual(topCells({ cell: {} }, BOX), []);
  assert.deepEqual(topCells(null, BOX), []);
});

test("forest change: the graph uses the three alert systems, Cloud Score+ and encoded dates", () => {
  const cells = JSON.stringify(alertCellsExpression(BOX, WINDOW.dateFrom, WINDOW.dateTo));
  for (const id of ["projects/radar-wur/raddalert/v1", "projects/glad/alert/UpdResult", "projects/glad/S2alert/alertDate", "UMD/hansen/"]) assert.ok(cells.includes(id), id);
  assert.ok(cells.includes("26179") && cells.includes("26269"), "RADD dates are YYDOY");
  assert.ok(cells.includes('"constantValue":2736') && cells.includes('"constantValue":2826'), "GLAD-S2 dates count from 2018-12-31");
  assert.ok(cells.includes("alertDate26") && !cells.includes("alertDate25"));
  const newYear = JSON.stringify(alertCellsExpression(BOX, "2025-11-15", "2026-02-15"));
  assert.ok(newYear.includes("alertDate25") && newYear.includes("alertDate26"), "a window over New Year reads both GLAD-L years");

  const e = cellStatsExpression([[-52.38, -6.88, -52.36, -6.86]], WINDOW);
  const stats = JSON.stringify(e);
  assert.ok(stats.includes("GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED") && stats.includes("COPERNICUS/S2_SR_HARMONIZED"));
  assert.ok(stats.includes('"end":{"constantValue":"2026-10-21"}'), "EE date ranges exclude their end");
  // Every function a map() points at is defined in the expression.
  for (const [, body] of stats.matchAll(/"body":"([^"]+)"/g)) assert.ok(e.values[body!], `definition ${body}`);
  for (const [, name] of stats.matchAll(/"valueReference":"([^"]+)"/g)) assert.ok(e.values[name!], `value ${name}`);
  // EE rejects JSON nested deeper than ~100 levels ("Message too deep", seen live 2026-12-22).
  const depth = (v: unknown): number => (v && typeof v === "object" ? 1 + Math.max(0, ...Object.values(v).map(depth)) : 0);
  assert.ok(depth(e) < 80 && depth(alertCellsExpression(BOX, "2025-11-15", "2026-02-15")) < 80, `depth ${depth(e)}`);
});

test("forest change: per-cell sums → hectares, means, valid %", () => {
  const s = surfaceStats(
    [
      { properties: { alert_n: 200, alert_okB: 200, alert_okA: 180, alert_ok: 180, alert_before: 153, alert_after: 54, alert_drop: 170 } },
      { properties: { alert_n: 50, alert_okB: 50, alert_okA: 20, alert_ok: 20, alert_before: 17, alert_after: 6, alert_drop: 15 } },
    ],
    "alert",
  );
  assert.deepEqual(s, { pixels: 250, clearPixels: 200, ha: 10, ndviBefore: 0.85, ndviAfter: 0.3, delta: -0.55, droppedHa: 7.4, validPctBefore: 100, validPctAfter: 80 });
  assert.deepEqual(surfaceStats([], "ref"), { pixels: 0, clearPixels: 0, ha: 0, ndviBefore: null, ndviAfter: null, delta: null, droppedHa: 0, validPctBefore: 0, validPctAfter: 0 });
});

test("forest change: two requests; one when nothing is alerted; refuses a window without later scenes", async (t) => {
  const answers: unknown[] = [
    { cell: { "1001": 40 } },
    {
      stats: [{ type: "Feature", properties: { alert_n: 312.8, alert_okB: 312.8, alert_okA: 312.8, alert_ok: 312.8, alert_before: 236.2, alert_after: 62.3, alert_drop: 238.8, alert_radar: 120, alert_optical: 290, alert_both: 97.2, alert_fire: 156.4, ref_n: 7000, ref_okB: 7000, ref_okA: 7000, ref_ok: 7000, ref_before: 5224.6, ref_after: 4925.7, ref_drop: 86 } }],
      scenesBefore: ["20260501T135121_20260501T135124_T22MCT"],
      scenesAfter: ["20261001T135131_20261001T135137_T22MCT"],
      layers: [["sa_20261216"], ["12_22_SA"]],
    },
    {},
  ];
  const m = mockFetch((url) => (url.includes("oauth2") ? jsonResponse({ access_token: "t", expires_in: 3600 }) : jsonResponse({ result: answers.shift() })));
  t.after(m.restore);
  const c = client();
  const r = await forestChange(BOX, WINDOW, c);
  assert.deepEqual(r.cells, [[-52.38, -6.88, -52.36, -6.86]]);
  assert.equal(r.alerted.delta, -0.556);
  assert.equal(r.reference.delta, -0.043);
  assert.equal(r.netDelta, -0.513);
  assert.deepEqual(r.overlap, { radarPixels: 120, opticalPixels: 290, bothPixels: 97 }, "pixels flagged by radar and optical both, not systems per box");
  assert.deepEqual([r.alerted.pixels, r.alerted.clearPixels, r.reference.pixels, r.firePct], [313, 313, 7000, 50]);
  assert.match(r.computedAt, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(r.alertLayers, ["sa_20261216", "12_22_SA"]);
  assert.deepEqual(r.method, { name: "gee_forest_change", version: "1.0" });
  const none = await forestChange(BOX, WINDOW, c);
  assert.deepEqual([none.cells, none.netDelta, none.alerted.ha], [[], null, 0]);
  assert.equal(m.calls.filter((x) => x.url.includes("value:compute")).length, 3);
  await assert.rejects(forestChange(BOX, { ...WINDOW, asOf: WINDOW.dateTo }, c), /no later scene/);
});

// ── quota: Copernicus' monthly exhaustion, and whose turn it is ──────────────────────────

const REFUSED = '{"error":{"status":403,"reason":"Forbidden","message":"Insufficient processing units or requests available in your account.","code":"ACCESS_INSUFFICIENT_PROCESSING_UNITS"}}';
const NOW = "2026-12-22T06:00:00Z";
const DAY = "2026-12-22";
const alerts = { window: { from: "2026-06-28", to: "2026-09-26" }, alertCount: 900, areaHa: 60, history: { from: "2021-06-28", to: "2026-06-27", years: 5, record: { areaHa: 10, from: "2024-07-03", to: "2024-10-01" }, sameSeason: [] } };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-gee-"));
  const fm = mockFetch(() => new Response("{}", { status: 200 }));
  return { dir, ledger: Ledger.open(dir), journal: new Journal(join(dir, "watch")), restore: fm.restore };
}
const list = (rule: string, n: number, params: Record<string, unknown> = {}) =>
  parseWatchlist({ version: 1, name: "t", aois: Array.from({ length: n }, (_, i) => ({ id: `a-${i}`, name: `Area ${i}`, bbox: [10 + i, 0, 10.5 + i, 0.5], rules: [{ name: rule, params }] })) });

test("quota: Copernicus' spent monthly quota stops the calls until the 1st and is one recorded gap per run", async (t) => {
  const s = setup();
  t.after(s.restore);
  assert.equal(isMonthlyExhaustion("Copernicus Statistics failed (403)", REFUSED), true);
  assert.equal(isMonthlyExhaustion("Copernicus Process failed (429)", "rate limit"), false);
  let reached = 0;
  const raw: ToolCall = async (tool) => {
    reached++;
    throw new ToolError(tool, "Copernicus Statistics failed (403)", 403, REFUSED);
  };
  const run = async (day: string) => {
    const q = new QuotaGovernor(s.journal.dir, capsFromEnv({}), day);
    const lines: string[] = [];
    const r = await sweep({ watchlists: [list("methane_anomaly", 4)], rules: RULES, ledger: s.ledger, journal: s.journal, call: q.wrap(raw), quota: q, now: `${day}T06:00:00Z`, hasKey: () => true, log: (l) => lines.push(l) });
    return { q, r, lines };
  };
  const first = await run(DAY);
  assert.equal(reached, 1, "one refusal is enough");
  assert.equal(first.r.skipped.length, 4);
  assert.deepEqual(first.r.gaps, [{ aoi: "*", rule: "*", message: "cdse: monthly quota used up — no calls until 2027-01-01; checks that need it are not being done" }]);
  assert.equal(first.lines.filter((l) => l.includes("monthly quota used up")).length, 1);
  assert.equal(JSON.parse(readFileSync(join(s.journal.dir, "quota.json"), "utf8"))[DAY].exhaustedUntil.cdse, "2027-01-01");

  const journal = () => readJournal(s.journal.dir);
  assert.deepEqual(countRefusals(journal()), { cdse: 1 }, "the refusal still reaches the runner's alarm");

  const later = await run("2026-12-31");
  assert.equal(reached, 1, "later runs this month don't ask");
  assert.equal(later.r.gaps.length, 1, "and say so");
  assert.equal(s.journal.watermark("a-0", "methane_anomaly"), null, "nothing is marked as swept");

  await run("2027-01-01");
  assert.equal(reached, 2, "the new month is tried again");
  assert.equal(new QuotaGovernor(s.journal.dir, capsFromEnv({}), "2027-01-15").exhaustedUntil("cdse"), "2027-02-01");
});

test("quota: a 429 stays a run-long stop — nothing is carried into the next run", async () => {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-gee-"));
  const q = new QuotaGovernor(dir, capsFromEnv({}), DAY);
  await assert.rejects(q.wrap(async (tool) => { throw new ToolError(tool, "Copernicus Process failed (429)", 429); })("eo_compare", {}), (e) => !(e instanceof QuotaExceeded));
  assert.equal(q.blocked("cdse"), "quota:cdse");
  assert.equal(new QuotaGovernor(dir, capsFromEnv({}), DAY).blocked("cdse"), null);
});

test("kernel: capped confirmations rotate oldest-unchecked-first, and a checked candidate waits its turn", async (t) => {
  const s = setup();
  t.after(s.restore);
  const checked: number[] = [];
  const raw: ToolCall = async (tool, args) => {
    if (tool === "forest_alerts") return alerts;
    if (tool === "enso") return { phase: "Neutral", latest: { oni: 0 } };
    if (tool === "events") return { events: [] };
    if (tool === "gee_query" && args.query === "forest_change") {
      checked.push((args.bbox as number[])[0]! - 10);
      return { alerted: { delta: null }, reference: { delta: null }, netDelta: null }; // no clear view yet
    }
    throw new ToolError(tool, "not scripted");
  };
  const run = (now: string) => {
    const q = new QuotaGovernor(null, { ...capsFromEnv({}), gee: 2, cdse: 0 }, now.slice(0, 10));
    return sweep({ watchlists: [list("forest_loss", 5, { minAlerts: 10, minHa: 1 })], rules: RULES, ledger: s.ledger, journal: s.journal, call: q.wrap(raw), quota: q, now, hasKey: () => true });
  };
  // Opened the day the window closed: no later pass, so nothing is asked.
  assert.equal((await run("2026-09-26T06:00:00Z")).created.length, 5);
  assert.deepEqual(checked, []);
  const seen = async (now: string) => {
    checked.length = 0;
    await run(now);
    return [...checked];
  };
  assert.deepEqual(await seen("2026-10-10T06:00:00Z"), [0, 1]);
  assert.deepEqual(await seen("2026-10-10T12:00:00Z"), [2, 3], "the ones the cap cut off go first");
  assert.deepEqual(await seen("2026-10-11T06:00:00Z"), [4], "checked candidates wait for the next pass (5 days)");
  assert.deepEqual(await seen("2026-10-15T06:00:00Z"), [0, 1]);
  // Once the after-composite is full, a re-check can only pick up a revised alert layer: monthly.
  const rule = RULES.get("forest_loss")!;
  assert.equal(rule.recheckDays!("2026-09-26T00:00:00Z", "2026-11-20T00:00:00Z"), 5);
  assert.equal(rule.recheckDays!("2026-09-26T00:00:00Z", NOW), 30);
});

test("kernel: a failed confirmation is a gap and is due again after a day, not after the full wait", async (t) => {
  const s = setup();
  t.after(s.restore);
  let tries = 0;
  const call: ToolCall = async (tool, args) => {
    if (tool === "forest_alerts") return alerts;
    if (tool === "gee_query" && args.query === "forest_change") {
      tries++;
      throw new ToolError(tool, "Earth Engine compute failed (503)", 503, "memory capacity exceeded");
    }
    return { phase: "Neutral", latest: { oni: 0 }, events: [] };
  };
  const run = (now: string) => sweep({ watchlists: [list("forest_loss", 1, { minAlerts: 10, minHa: 1 })], rules: RULES, ledger: s.ledger, journal: s.journal, call, now, hasKey: () => true });
  await run("2026-09-26T06:00:00Z");
  const failed = await run("2026-12-22T06:00:00Z");
  assert.match(failed.gaps[0]!.message, /503/);
  assert.equal(tries, 1);
  await run("2026-12-22T12:00:00Z");
  assert.equal(tries, 1, "not hammered");
  await run("2026-12-23T06:00:00Z");
  assert.equal(tries, 2, "retried the next day");
});

test("kernel: an open methane case still asks EMIT (keyless) while Copernicus is spent", async (t) => {
  const s = setup();
  t.after(s.restore);
  const wl = list("methane_anomaly", 1);
  const anomaly = { recentPpb: 1930, baselinePpb: 1900, deltaPpb: 30, baselineSdPpb: 5, z: 6, validPct: 80, baselineValidPct: 80, bucketsUsed: 6 };
  const w = { from: "2026-12-08", to: "2026-12-21" };
  let plumes: unknown[] = [];
  const raw: ToolCall = async (tool, args) => {
    if (tool === "methane_plumes" && args.include === "plumes") return { plumeWindow: w, plumes };
    if (tool === "methane_plumes") return { ch4: { window: w, baselineWindow: w, anomaly } };
    return { phase: "Neutral", latest: { oni: 0 }, events: [] };
  };
  const run = (now: string, cdse: number) => {
    const q = new QuotaGovernor(null, { ...capsFromEnv({}), cdse }, now.slice(0, 10));
    return sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call: q.wrap(raw), quota: q, now, hasKey: () => true });
  };
  const opened = await run(NOW, 60);
  assert.equal(opened.created.length, 1);
  plumes = [{ source: "EMIT", id: "P1", datetime: "2026-12-20T10:00:00Z", lat: 0.2, lon: 10.2, emissionRateKgHr: 900, emissionRateUncertaintyKgHr: 100, href: null }];
  assert.deepEqual((await run("2026-12-23T06:00:00Z", 0)).confirmed, opened.created);
});
