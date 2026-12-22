import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alertsDailySql,
  alertsSummarySql,
  alertsWhere,
  bboxToPolygon,
  GFW_ALERTS_DATASET,
  gfwQuery,
  integratedAlerts,
  integratedAlertsWithHistory,
  ownHistory,
  parseDailyRows,
  parseSummaryRows,
  viirsHotDetections,
} from "../src/clients/gfw.js";
import { drainAsOfNotes, pinClock } from "../src/clock.js";
import { judgeOwnHistory } from "../src/watch/rules/forestLoss.js";
import type { BBox } from "../src/types.js";
import { jsonResponse, mockFetch, textResponse } from "./helpers.js";

const BBOX: BBox = [-52.2, -6.75, -51.8, -6.45];

test("bboxToPolygon builds a closed GeoJSON ring in lon/lat order", () => {
  const p = bboxToPolygon(BBOX);
  assert.equal(p.type, "Polygon");
  const ring = p.coordinates[0]!;
  assert.equal(ring.length, 5);
  assert.deepEqual(ring[0], [-52.2, -6.75], "starts at [west, south]");
  assert.deepEqual(ring[0], ring[4], "ring is closed");
  assert.deepEqual(ring[2], [-51.8, -6.45], "[east, north] corner present");
});

test("alertsWhere: nominal means no confidence filter; high/highest OR-chain upward", () => {
  assert.equal(alertsWhere("2026-03-14", "nominal"), "gfw_integrated_alerts__date >= '2026-03-14'");
  // GFW's SQL dialect rejects IN — string-equality OR chains are the accepted form.
  assert.ok(
    alertsWhere("2026-03-14", "high").includes(
      "(gfw_integrated_alerts__confidence = 'high' OR gfw_integrated_alerts__confidence = 'highest')",
    ),
  );
  assert.ok(alertsWhere("2026-03-14", "highest").includes("(gfw_integrated_alerts__confidence = 'highest')"));
  assert.ok(!alertsWhere("2026-03-14", "high").includes("'nominal'"));
  assert.ok(!alertsWhere("2026-03-14", "high").includes(" IN "));
});

test("summary/daily SQL group by confidence and date, alias-free (GFW ignores AS)", () => {
  const summary = alertsSummarySql("2026-03-14", "nominal");
  assert.ok(summary.includes("FROM results"));
  assert.ok(summary.includes("SUM(area__ha)"));
  assert.ok(summary.includes("GROUP BY gfw_integrated_alerts__confidence"));
  const daily = alertsDailySql("2026-03-14", "high");
  assert.ok(daily.includes("GROUP BY gfw_integrated_alerts__date"));
  assert.ok(daily.includes("ORDER BY gfw_integrated_alerts__date"));
  assert.ok(!summary.includes(" AS ") && !daily.includes(" AS "), "aliases are ignored upstream — don't use them");
});

test("parseSummaryRows folds confidence rows into totals (live response column names)", () => {
  const s = parseSummaryRows([
    { gfw_integrated_alerts__confidence: "high", count: 120, area__ha: 10.567 },
    { gfw_integrated_alerts__confidence: "highest", count: 30, area__ha: 2.5 },
  ]);
  assert.equal(s.alertCount, 150);
  assert.equal(s.areaHa, 13.07);
  assert.equal(s.byConfidence.high?.alertCount, 120);
  assert.equal(s.byConfidence.highest?.areaHa, 2.5);
  assert.equal(s.byConfidence.nominal, undefined);
});

test("parseSummaryRows: empty rows → zero alerts, null area", () => {
  const s = parseSummaryRows([]);
  assert.equal(s.alertCount, 0);
  assert.equal(s.areaHa, null);
  assert.deepEqual(s.byConfidence, {});
});

test("parseDailyRows normalizes timestamps to dates, drops malformed rows, sorts", () => {
  const d = parseDailyRows([
    { gfw_integrated_alerts__date: "2026-05-02T00:00:00", count: 4 },
    { gfw_integrated_alerts__date: "2026-05-01", count: 7 },
    { gfw_integrated_alerts__date: "garbage", count: 1 },
    { gfw_integrated_alerts__date: "2026-05-03", count: "nope" },
  ]);
  assert.deepEqual(d, [
    { date: "2026-05-01", count: 7 },
    { date: "2026-05-02", count: 4 },
  ]);
});

test("gfwQuery POSTs {sql, geometry} with x-api-key + origin headers to the latest version", async (t) => {
  const mock = mockFetch(() => jsonResponse({ data: [{ count: 1 }] }));
  t.after(mock.restore);
  const rows = await gfwQuery("KEY123", GFW_ALERTS_DATASET, "SELECT 1", bboxToPolygon(BBOX));
  assert.deepEqual(rows, [{ count: 1 }]);
  const call = mock.calls[0]!;
  assert.equal(call.method, "POST");
  assert.ok(call.url.endsWith(`/dataset/${GFW_ALERTS_DATASET}/latest/query/json`));
  assert.equal(call.headers["x-api-key"], "KEY123");
  assert.equal(call.headers["origin"], "localhost", "origin header is required by the GFW gateway");
  const body = JSON.parse(call.body!);
  assert.equal(body.sql, "SELECT 1");
  assert.equal(body.geometry.type, "Polygon");
});

test("gfwQuery retries one transient 403, then succeeds", async (t) => {
  let n = 0;
  const mock = mockFetch(() => (++n === 1 ? textResponse("denied", { status: 403 }) : jsonResponse({ data: [{ count: 5 }] })));
  t.after(mock.restore);
  const rows = await gfwQuery("K", GFW_ALERTS_DATASET, "SELECT 1", null);
  assert.deepEqual(rows, [{ count: 5 }]);
  assert.equal(mock.calls.length, 2, "exactly one retry");
});

test("gfwQuery surfaces a persistently rejected key (403×2) with the key guide, other errors plainly", async (t) => {
  const mock = mockFetch((url, call) =>
    JSON.parse(call.body!).sql.includes("teapot")
      ? textResponse("boom", { status: 500 })
      : textResponse("denied", { status: 403 }),
  );
  t.after(mock.restore);
  await assert.rejects(
    () => gfwQuery("BAD", GFW_ALERTS_DATASET, "SELECT 1", null),
    /GFW API key was rejected.*create-and-use-an-api-key/s,
  );
  await assert.rejects(() => gfwQuery("K", GFW_ALERTS_DATASET, "SELECT teapot", null), /GFW query failed \(500\)/);
});

test("integratedAlerts runs summary + daily queries and returns both parsed", async (t) => {
  const mock = mockFetch((url, call) => {
    const sql = JSON.parse(call.body!).sql as string;
    return sql.includes("GROUP BY gfw_integrated_alerts__confidence")
      ? jsonResponse({
          data: [{ gfw_integrated_alerts__confidence: "high", count: 9, area__ha: 0.8 }],
        })
      : jsonResponse({ data: [{ gfw_integrated_alerts__date: "2026-06-01", count: 9 }] });
  });
  t.after(mock.restore);
  const { summary, daily } = await integratedAlerts("K", BBOX, "2026-03-14", "high");
  assert.equal(mock.calls.length, 2);
  assert.equal(summary.alertCount, 9);
  assert.deepEqual(daily, [{ date: "2026-06-01", count: 9 }]);
  for (const call of mock.calls) {
    assert.ok(
      JSON.parse(call.body!).sql.includes("= 'high' OR gfw_integrated_alerts__confidence = 'highest'"),
      "confidence filter applied",
    );
  }
});

// ---- a place against its own past ------------------------------------------------------------

test("ownHistory: the record is the highest total of any window of the same length wholly before the window", () => {
  // A 3-day window (10–12 March 2026) against history from 1 January 2024.
  const days = [
    { date: "2024-06-01", areaHa: 5 },
    { date: "2024-06-03", areaHa: 7 }, // 1–3 June 2024: 12
    { date: "2025-03-10", areaHa: 2 },
    { date: "2025-03-12", areaHa: 1 }, // the same dates a year earlier: 3
    { date: "2026-03-08", areaHa: 20 },
    { date: "2026-03-09", areaHa: 20 }, // 7–9 March 2026, the last window that ends before ours: 40
    { date: "2026-03-10", areaHa: 999 }, // inside the window itself: never part of its own past
  ];
  const h = ownHistory(days, "2024-01-01", "2026-03-10", "2026-03-12");
  assert.deepEqual([h.from, h.to, h.years], ["2024-01-01", "2026-03-09", 2.2]);
  assert.deepEqual(h.record, { areaHa: 40, from: "2026-03-07", to: "2026-03-09" });
  assert.deepEqual(h.sameSeason, [
    { from: "2025-03-10", to: "2025-03-12", areaHa: 3 },
    { from: "2024-03-10", to: "2024-03-12", areaHa: 0 },
  ]);
  assert.equal(ownHistory([], "2024-01-01", "2026-03-10", "2026-03-12").record, null, "no alerts at all is not a record of zero");
  assert.equal(ownHistory(days, "2026-03-09", "2026-03-10", "2026-03-12").record, null, "a history shorter than the window holds no window");
});

test("integratedAlertsWithHistory: one request answers for the window and for the years before it", async (t) => {
  const row = (date: string, confidence: string, count: number, ha: number) => ({ gfw_integrated_alerts__date: date, gfw_integrated_alerts__confidence: confidence, count, area__ha: ha });
  const mock = mockFetch(() =>
    jsonResponse({
      data: [row("2024-09-01", "high", 4000, 300), row("2024-09-02", "highest", 2000, 145.5), row("2026-07-01", "high", 500, 40), row("2026-08-15", "highest", 300, 21.25), row("2026-08-15", "high", 100, 8)],
    }),
  );
  t.after(mock.restore);
  const { summary, daily, history } = await integratedAlertsWithHistory("K", BBOX, "2026-06-28", "high", "2026-09-26", 5);
  assert.equal(mock.calls.length, 1);
  const sql = JSON.parse(mock.calls[0]!.body!).sql as string;
  assert.match(sql, /^SELECT gfw_integrated_alerts__date, gfw_integrated_alerts__confidence, COUNT\(\*\), SUM\(area__ha\) FROM results WHERE gfw_integrated_alerts__date >= '2021-06-28' AND gfw_integrated_alerts__date <= '2026-09-26' AND \(.*'high'.*'highest'\) GROUP BY gfw_integrated_alerts__date, gfw_integrated_alerts__confidence ORDER BY gfw_integrated_alerts__date$/);
  assert.deepEqual(summary, { alertCount: 900, areaHa: 69.25, byConfidence: { high: { alertCount: 600, areaHa: 48 }, highest: { alertCount: 300, areaHa: 21.25 } } });
  assert.deepEqual(daily, [{ date: "2026-07-01", count: 500 }, { date: "2026-08-15", count: 400 }]);
  assert.deepEqual([history.from, history.to, history.years], ["2021-06-28", "2026-06-27", 5]);
  assert.equal(history.record!.areaHa, 445.5);
  assert.ok(history.record!.from <= "2024-09-01" && history.record!.to >= "2024-09-02");
  assert.deepEqual(history.sameSeason.map((y) => y.from.slice(0, 4)), ["2025", "2024", "2023", "2022", "2021"]);
  assert.equal(history.sameSeason[1]!.areaHa, 445.5, "the same dates in 2024");
  // The rule's reading of it (São Félix do Xingu's shape: a quiet season after a record one).
  assert.equal(judgeOwnHistory(69.25, history, {}).pass, false);
  assert.equal(judgeOwnHistory(600, history, {}).pass, true);

  // The radar alerts joined the layer in 2020: the past is never read from before that.
  await integratedAlertsWithHistory("K", BBOX, "2022-06-28", "high", "2022-09-26", 5);
  assert.match(JSON.parse(mock.calls[1]!.body!).sql, />= '2020-01-01' AND gfw_integrated_alerts__date <= '2022-09-26'/);

  // Replaying a past day: the request never reaches beyond it (the backtest guard checks the same bound).
  pinClock("2025-07-15T23:59:59Z");
  t.after(() => (pinClock(null), drainAsOfNotes()));
  await integratedAlertsWithHistory("K", BBOX, "2025-04-17", "high", "2025-12-01", 5);
  assert.match(JSON.parse(mock.calls[2]!.body!).sql, /<= '2025-07-15'/);
  assert.match(JSON.stringify(drainAsOfNotes()), /confidence upgrades and late-arriving alerts/);
});

test("judgeOwnHistory: 1.25 times the record and 40 ha over it, on at least 3 years", () => {
  const h = (record: number | null, years = 5) => ({ from: "2021-06-28", to: "2026-06-27", years, record: record === null ? null : { areaHa: record, from: "2024-07-03", to: "2024-10-01" }, sameSeason: [] });
  // Measured on 2026-12-22 (weekly, 32 areas, 2023 to 2026): what each condition is for.
  assert.equal(judgeOwnHistory(10_408, h(6703), {}).pass, true, "São Félix do Xingu, 14 September 2024: 1.55 times its record");
  assert.equal(judgeOwnHistory(952, h(16_020), {}).pass, false, "São Félix do Xingu, 30 September 2025");
  assert.equal(judgeOwnHistory(116, h(106), {}).pass, false, "Salonga control at its highest: 1.09 times");
  assert.equal(judgeOwnHistory(363, h(289), {}).pass, true, "Jaú control in the 2023 drought: 1.26 times and 74 ha over");
  for (const [now, record] of [[59, 41], [91, 68], [131, 95], [77, 61], [32, 8]] as const) assert.equal(judgeOwnHistory(now, h(record), {}).pass, false, `intact-forest control: ${now} ha against ${record}`);
  assert.equal(judgeOwnHistory(100, h(58), {}).pass, true, "42 ha over a record of 58: the smallest control opening left");
  assert.equal(judgeOwnHistory(45, h(null), {}).pass, true, "no alerts in five years, then 45 ha");
  assert.equal(judgeOwnHistory(39, h(null), {}).pass, false);
  assert.equal(judgeOwnHistory(10_408, h(6703, 2.9), {}).pass, false, "under three years of past");
  assert.equal(judgeOwnHistory(10_408, h(6703), { recordFactor: 2 }).pass, false);
  assert.equal(judgeOwnHistory(50, h(10), { minLossHa: 60 }).pass, false);
});

test("viirsHotDetections: one bounded request for every year, quoted power column, malformed rows dropped", async (t) => {
  const mock = mockFetch(() => jsonResponse({ data: [{ longitude: 37.5, latitude: -8.2, alert__date: "2017-09-14" }, { longitude: "x", latitude: 1, alert__date: "2017-09-14" }, { longitude: 37.6, latitude: -8.3, alert__date: "2019-10-02T00:00:00Z" }, { longitude: 1, latitude: 1 }] }));
  t.after(mock.restore);
  assert.deepEqual(await viirsHotDetections("K", BBOX, "2012-01-20", "2025-12-31", 20), [[37.5, -8.2, "2017-09-14"], [37.6, -8.3, "2019-10-02"]]);
  assert.match(mock.calls[0]!.url, /\/dataset\/nasa_viirs_fire_alerts\/latest\/query\/json$/);
  assert.equal(JSON.parse(mock.calls[0]!.body!).sql, `SELECT longitude, latitude, alert__date FROM results WHERE alert__date >= '2012-01-20' AND alert__date <= '2025-12-31' AND "frp__MW" >= 20`);
  await assert.rejects(viirsHotDetections("K", BBOX, "2012-01-20", "2025-12-31", Number.NaN), /minFrp/);
});
