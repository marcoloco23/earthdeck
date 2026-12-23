// The Watch Kernel end to end with a fake tool caller: candidates open with context and
// blind spots, independent signals confirm, cooldowns add evidence instead of duplicating,
// controls count, failures become gaps (watermark untouched), dry runs write nothing,
// stale candidates expire. Plus watchlist validation and the rule contract.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../src/ledger/store.js";
import { Journal, readJournal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { judgeOwnHistory } from "../src/watch/rules/forestLoss.js";
import { RULES, defineRule, ToolError, type ToolCall } from "../src/watch/rules/index.js";
import type { Candidate } from "../src/watch/rules/types.js";
import { loadWatchlists, parseWatchlist } from "../src/watch/watchlist.js";
import { mockFetch } from "./helpers.js";

const NOW = "2026-09-26T12:00:00Z";
const forestAoi = {
  id: "br-sfx",
  name: "São Félix do Xingu",
  bbox: [-52.4, -6.9, -51.9, -6.4] as [number, number, number, number],
  rules: [{ name: "forest_loss", params: { minAlerts: 100, minHa: 10 } }],
};
const fireAoi = {
  id: "br-kayapo",
  name: "TI Kayapó",
  bbox: [-53.2, -8.1, -52.7, -7.6] as [number, number, number, number],
  cooldownDays: 14,
  rules: [{ name: "fires_in_protected", params: {} }],
};

/** A scripted tool caller: responses keyed by tool, with a per-call override hook. */
function fakeCall(script: Record<string, (args: Record<string, unknown>) => unknown>): { call: ToolCall; calls: { tool: string; args: Record<string, unknown> }[] } {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const call: ToolCall = async (tool, args) => {
    calls.push({ tool, args });
    const fn = script[tool];
    if (!fn) throw new ToolError(tool, "not scripted");
    return fn(args);
  };
  return { call, calls };
}

// Same shape the live forest_alerts tool returns (nested per-confidence objects).
// `record`: the most the same area had in any 91 days of the five years before (0: no alerts at all).
const ownHistory = (record: number, years = 5) => ({ from: "2021-06-28", to: "2026-06-27", years, record: record ? { areaHa: record, from: "2024-07-03", to: "2024-10-01" } : null, sameSeason: [{ from: "2025-06-28", to: "2025-09-26", areaHa: record / 2 }] });
const alerts = (n: number, ha: number, record = 0) => ({ window: { from: "2026-06-28", to: "2026-09-26" }, alertCount: n, areaHa: ha, byConfidence: { high: { alertCount: n, areaHa: ha }, highest: { alertCount: 0, areaHa: null } }, history: ownHistory(record) });
const compare = (delta: number, valid = 95) => ({ dateA: "2026-05-14", dateB: "2026-09-26", validPctA: valid, validPctB: valid, delta: { meanChange: delta }, provenanceA: { scenes: [{ id: "S2A_X", datetime: "2026-05-14", cloudCover: 3 }] }, provenanceB: { scenes: [{ id: "S2B_Y", datetime: "2026-09-26", cloudCover: 1 }] } });
// Same shape the live gee_query forest_change returns (live-verified 2026-12-22).
const forestChange = (delta: number, refDelta: number, o: { droppedHa?: number; valid?: number } = {}) => ({
  method: { name: "gee_forest_change", version: "1.0" },
  before: { from: "2026-04-29", to: "2026-06-27" },
  after: { from: "2026-09-27", to: "2026-10-20" },
  cells: [[-52.38, -6.88, -52.36, -6.86]],
  alerted: { pixels: 3000, clearPixels: 2910, ha: 120, ndviBefore: 0.85, ndviAfter: 0.85 + delta, delta, droppedHa: o.droppedHa ?? 100, validPctBefore: 100, validPctAfter: o.valid ?? 97 },
  reference: { pixels: 45000, clearPixels: 43650, ha: 1800, ndviBefore: 0.84, ndviAfter: 0.84 + refDelta, delta: refDelta, droppedHa: 20, validPctBefore: 100, validPctAfter: 97 },
  netDelta: Math.round((delta - refDelta) * 1000) / 1000,
  scenes: { before: ["20260501T135121_20260501T135124_T22MCT"], after: ["20261001T135131_20261001T135137_T22MCT"] },
  overlap: { radarPixels: 1200, opticalPixels: 2700, bothPixels: 900 },
  firePct: 40,
  computedAt: "2026-10-20T12:00:01.000Z",
  yearsBack: 0,
  alertLayers: ["sa_20261216"],
  source: "ee",
});
const LATER = "2026-10-20T12:00:00Z"; // enough passes after the alert window (…2026-09-26)
const fires = (n: number, frp = 40, date = "2026-09-26") => ({ count: n, source: "VIIRS_NOAA20_NRT", fires: Array.from({ length: n }, (_, i) => ({ lat: -7.85 + i * 0.001, lon: -52.95, frp, brightness: 340, confidence: "h", acqDate: date, acqTime: "1730", satellite: "N20" })) });

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-watch-"));
  const fm = mockFetch(() => new Response("{}", { status: 200 })); // dashboard push → swallowed
  return { dir, ledger: Ledger.open(dir), journal: new Journal(join(dir, "watch")), restore: fm.restore };
}

test("kernel: forest loss opens with context + blind spots + baseline and is confirmed on later passes over the alerted pixels", async (t) => {
  const s = setup();
  t.after(s.restore);
  const { call, calls } = fakeCall({
    forest_alerts: (a) => ((a.bbox as number[])[0]! < -52.4 ? alerts(900, 260) : alerts(420, 138.2, 60)), // 2.3 times its own record; the ring gets more, the area is denser
    gee_query: (a) => (a.query === "forest_change" ? forestChange(-0.5, -0.05) : { classes: [] }),
    enso: () => ({ phase: "La Niña", latest: { oni: -0.7 } }),
    events: () => ({ events: [{ id: "EONET_1", title: "Drought, Pará", category: "Drought" }] }),
  });
  const wl = parseWatchlist({ version: 1, name: "t", aois: [forestAoi] });
  const r = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: NOW, hasKey: () => true });
  assert.equal(r.created.length, 1);
  assert.equal(r.confirmed.length, 0, "no later pass exists on the day the alert window closes");
  assert.ok(!calls.some((c) => c.args.query === "forest_change"), "and none is asked for");
  const r2 = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: LATER, hasKey: () => true });
  assert.deepEqual(r2.confirmed, r.created);
  assert.deepEqual(r2.gaps, []);
  assert.deepEqual(r.gaps, []);
  const f = s.ledger.get(r.created[0]!)!;
  assert.equal(f.status, "confirmed");
  assert.equal(f.tier, 1);
  assert.equal(f.confirmed?.independence, "revisit");
  assert.equal(f.evidence[0]!.source, "gfw-integrated-alerts");
  assert.equal(f.confirmed?.signal.source, "sentinel-2-l2a");
  assert.deepEqual(f.confirmed?.signal.method.name, "gee_forest_change");
  assert.equal(f.confirmed?.signal.values?.netDeltaNdvi, -0.45);
  assert.equal(f.confirmed?.signal.values?.confirmedLossHa, 100);
  const params = f.confirmed!.signal.method.params as { cells: unknown[]; scenes: { after: string[] }; alertLayers: string[]; asOf: string };
  assert.equal(params.asOf, "2026-10-20");
  const v = f.confirmed!.signal.values!;
  assert.deepEqual([v.alertedPixels, v.alertedClearPixels, v.controlPixels, v.controlClearPixels, v.radarAndOpticalPixels], [3000, 2910, 45000, 43650, 900]);
  assert.equal(v.deltaNdvi, undefined, "the narration reads deltaNdvi as a whole-area change; this is not one");
  assert.equal((f.evidence[0]!.method.params as { asOf?: string }).asOf, NOW, "alert totals say as of when");
  const first = calls[0]!.args;
  assert.deepEqual([first.endDate, first.historyYears], ["2026-09-26", 5], "the window ends on the sweep's day and brings the five years before it");
  assert.deepEqual([f.evidence[0]!.values!.record_ha, f.evidence[0]!.values!.times_record, f.evidence[0]!.values!.history_years], [60, 2.3, 5]);
  assert.deepEqual((f.evidence[0]!.method.params as { history: { record: unknown } }).history.record, { areaHa: 60, from: "2024-07-03", to: "2024-10-01" }, "the record it was compared with is stored with its dates");
  assert.match(f.summary, /covering 138\.2 ha between 2026-06-28 and 2026-09-26\. That is 2\.3 times the most this area had in any period of the same length in the 5 years before \(2021-06-28 to 2026-06-27\): 60 ha, from 2024-07-03 to 2024-10-01\. Alert density is [\d.]+× that of the surrounding 25 km\. Awaiting optical confirmation\.$/);
  assert.ok(params.cells.length && params.scenes.after.length && params.alertLayers.length, "the signal can be recomputed from its own params");
  assert.equal(f.context?.enso?.phase, "La Niña");
  assert.equal(f.context?.events?.[0]?.category, "Drought");
  assert.equal(f.context?.baseline?.metric, "alert ha per deg², ring without the area itself");
  assert.ok((f.context?.baseline?.ratio ?? 0) > 1, "AOI denser than its ring");
  assert.ok(f.blindSpots!.length >= 3);
  // Living value: flat numbers on the evidence + a context note (benefit transfer).
  assert.ok((f.evidence[0]!.values?.living_value_usd_yr ?? 0) > 0);
  assert.equal(f.evidence[0]!.values?.living_value_100y_usd, f.evidence[0]!.values!.living_value_usd_yr! * 100);
  assert.match(f.context?.notes?.join(" ") ?? "", /Living value .*38\.2 ha of tropical forest/);
  assert.match(f.summary, /0\.5 deg²|neighbourhood|Awaiting/);
  assert.equal(s.journal.watermark("br-sfx", "forest_loss"), LATER);
  assert.equal(s.ledger.verify().ok, true);
  assert.ok(!calls.some((c) => c.tool === "eo_compare"), "Copernicus is not spent when Earth Engine answers");
  // The journal records every call with a response hash.
  const journal = readJournal(join(s.dir, "watch"));
  assert.ok(journal.includes('"kind":"tool_call"') && journal.includes('"responseSha256"'));
  assert.ok(existsSync(join(s.dir, "watch/heartbeat.json")));
});

test("kernel: fires stay candidate without a second signal, then confirm on revisit; cooldown adds evidence", async (t) => {
  const s = setup();
  t.after(s.restore);
  let day = "2026-09-26";
  const { call } = fakeCall({
    // Only NOAA-20 sees it, this year only; every point is inside the territory.
    fires_in: (a) => fires(a.source === "VIIRS_NOAA20" && String(a.date) > "2026" ? 7 : 0, 40, day),
    // Its own record: one earlier year with more, thirteen with next to nothing.
    fire_history: (a) => ({ source: "VIIRS on Suomi NPP", query: { dataset: "nasa_viirs_fire_alerts", bbox: a.bbox, from: "2012-01-20", to: "2025-12-31", minFrp: 20 }, days: 2, years: Array.from({ length: 14 }, (_, i) => ({ year: 2012 + i, peak: i === 3 ? 9 : 2, peakDay: `${2012 + i}-09-01`, detections: 6 })) }),
    points_in_protected_areas: (a) => ({ areas: [{ wdpaId: "1", name: "TI Kayapó", designation: "Indigenous Area", iucn: "", iso3: "BRA", indigenous: true, url: "https://www.protectedplanet.net/1", inside: (a.points as unknown[]).map((_, i) => i), areaKm2: [2500, 2500] }], source: { service: "https://example.test", release: null, generalisedDeg: 0.003 } }),
    events: () => ({ events: [] }),
    enso: () => ({ phase: "Neutral", latest: { oni: 0.1 } }),
  });
  const wl = parseWatchlist({ version: 1, name: "t", aois: [fireAoi] });
  const r1 = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: NOW, hasKey: () => true });
  assert.equal(r1.created.length, 1);
  assert.equal(r1.confirmed.length, 0);
  const id = r1.created[0]!;
  assert.equal(s.ledger.get(id)!.status, "candidate");
  assert.equal(s.ledger.get(id)!.geometry.type, "Point");

  // Next day: same candidate, revisit detections after observedAt → confirmed (revisit).
  day = "2026-09-27";
  const r2 = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: "2026-09-27T14:00:00Z", hasKey: () => true });
  assert.equal(r2.created.length, 0);
  assert.deepEqual(r2.confirmed, [id]);
  assert.equal(s.ledger.get(id)!.confirmed?.independence, "revisit");

  // Day 3, still burning and inside the cooldown: evidence is added to the open case, no duplicate.
  day = "2026-09-28";
  const r3 = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: "2026-09-28T14:00:00Z", hasKey: () => true });
  assert.equal(r3.created.length, 0);
  assert.deepEqual(r3.evidenceAdded, [id]);
  assert.equal(s.ledger.get(id)!.evidence.length, 2);
  assert.equal(s.ledger.list().length, 1);
  assert.equal(s.ledger.verify().ok, true);
});

test("kernel: quiet AOIs, controls, missing keys, gaps, dry runs, expiry", async (t) => {
  const s = setup();
  t.after(s.restore);
  const control = { ...forestAoi, id: "ctl-jau", name: "Jaú core", control: true, rules: [{ name: "forest_loss", params: { minAlerts: 10, minHa: 1 } }] };
  const broken = { ...forestAoi, id: "br-broken", rules: [{ name: "forest_loss", params: {} }, { name: "no_such_rule", params: {} }] };
  const { call } = fakeCall({
    forest_alerts: (a) => {
      const w = (a.bbox as number[])[0]!;
      if (w > -52.4 && w < -52.39) throw new ToolError("forest_alerts", "429 Too Many Requests"); // br-broken AOI (exact bbox) fails
      return alerts(12, 61.5);
    },
    eo_compare: () => compare(-0.05),
    enso: () => ({ phase: "Neutral", latest: { oni: 0 } }),
    events: () => ({ events: [] }),
  });
  broken.bbox = [-52.395, -6.9, -51.9, -6.4];
  const wl = parseWatchlist({ version: 1, name: "t", aois: [forestAoi, control, broken] });

  // Dry run: nothing written, but the report says what would happen.
  const dry = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: NOW, dryRun: true, hasKey: () => true });
  assert.equal(dry.created.length, 1); // the control fires (12 alerts ≥ 10)
  assert.equal(s.ledger.size, 0);

  const r = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: NOW, hasKey: () => true });
  assert.equal(r.created.length, 1);
  const ctl = s.ledger.get(r.created[0]!)!;
  assert.ok(ctl.aoi?.tags?.includes("control"));
  assert.match(ctl.context?.notes?.join(" ") ?? "", /CONTROL AOI/);
  assert.equal(ctl.status, "candidate"); // NDVI delta too small to confirm
  assert.equal(r.gaps.length, 2);
  assert.ok(r.gaps.some((g) => g.rule === "no_such_rule"));
  assert.ok(r.gaps.some((g) => /429/.test(g.message)));
  assert.equal(s.journal.watermark("br-broken", "forest_loss"), null, "watermark untouched on failure");
  assert.equal(s.journal.watermark("br-sfx", "forest_loss"), NOW);

  // Missing keys → skipped, not a gap.
  const nextDay = new Date(Date.parse(NOW) + 86_400_000).toISOString(); // forest_loss looks once a day
  const rk = await sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: nextDay, hasKey: (k) => k !== "GFW_API_KEY" });
  assert.equal(rk.skipped.length, 3);
  assert.equal(rk.created.length, 0);

  // 181 days later the unconfirmed control candidate expires (GLAD's rule).
  const later = new Date(Date.parse(NOW) + 181 * 86_400_000).toISOString();
  const rx = await sweep({ watchlists: [], rules: RULES, ledger: s.ledger, journal: s.journal, call, now: later, hasKey: () => true });
  assert.deepEqual(rx.expired, [ctl.findingId]);
  assert.equal(s.ledger.get(ctl.findingId)!.status, "expired");
  assert.equal(s.ledger.verify().ok, true);
});

test("watchlists: seeds load and validate; bad input is rejected", () => {
  const lists = loadWatchlists("watchlists");
  assert.ok(lists.length >= 3);
  const aois = lists.flatMap((l) => l.aois);
  assert.ok(aois.some((a) => a.control));
  for (const a of aois) for (const r of a.rules) assert.ok(RULES.has(r.name), `${a.id} uses unknown rule ${r.name}`);
  assert.throws(() => parseWatchlist({ version: 1, name: "x", aois: [{ ...forestAoi, bbox: [1, 1, 0, 0] }] }), /west/);
  assert.throws(() => parseWatchlist({ version: 1, name: "x", aois: [forestAoi, forestAoi] }), /duplicate/);
  assert.throws(() => parseWatchlist({ version: 1, name: "x", aois: [{ ...forestAoi, id: "Bad Id" }] }), /id/);
});

test("forest_loss: a case opens only clearly above the place's own record; the surroundings are context, never a gate", async () => {
  const rule = RULES.get("forest_loss")!;
  const aoi = parseWatchlist({ version: 1, name: "t", aois: [forestAoi] }).aois[0]!;
  const detect = async (ha: number, record: number, o: { ring?: () => unknown; years?: number } = {}) => {
    let why = "";
    const { call, calls } = fakeCall({ forest_alerts: (a) => ((a.bbox as number[])[0]! < aoi.bbox[0] ? (o.ring ?? (() => alerts(90_000, 9000)))() : { ...alerts(420, ha), history: ownHistory(record, o.years) }), natural_value: () => ({}) });
    const candidate = await rule.detect({ aoi, params: {}, now: NOW, since: null, call, note: (w) => void (why = w) });
    return { candidate, why, calls };
  };
  // São Félix do Xingu in the 2025 backtest: 952 ha, where the 2024 season had 16,020. Its surroundings were never asked.
  const usual = await detect(952, 16_020);
  assert.equal(usual.candidate, null);
  assert.equal(usual.calls.length, 1, "no ring request for a place that is at its usual level");
  assert.equal(usual.why, "952 hectares of forest alerts in the 90 days to 2026-09-26. That is not unusual for this area: it had 16020 ha, from 2024-07-03 to 2024-10-01, the most in any period of the same length in the 5 years before (2021-06-28 to 2026-06-27). A case needs at least 20025 ha here: 1.25 times that record, and 40 ha more than it.");
  // The Salonga control at its highest: 1.09 times its record.
  const control = await detect(116, 106);
  assert.equal(control.candidate, null);
  assert.match(control.why, /That is above the most this area had .* 106 ha, from 2024-07-03 to 2024-10-01, but not clearly: a case needs at least 146 ha here, 1\.25 times that record and 40 ha more than it\.$/);
  assert.equal((await detect(59, 41)).candidate, null, "1.44 times a tiny record, 18 ha over it: an intact-forest control (ctl-ifl-sea-224-3)");
  assert.equal((await detect(38, 0)).candidate, null, "fewer hectares than would have to be confirmed");
  // São Félix do Xingu in September 2024: 10,408 ha against a record of 6,703 — while its surroundings lost as much per area.
  const record = await detect(10_408, 6703);
  assert.ok(record.candidate, record.why);
  assert.ok(record.candidate.baseline!.ratio! < 1.5, "version 1.0 opened no case here");
  assert.equal(record.candidate.values.times_record, 1.55);
  assert.match((await detect(55, 0)).candidate!.summary, /No alerts at all were recorded in this area in the 5 years before/);
  // The surroundings failing no longer stops a case; too short a past does.
  assert.equal((await detect(10_408, 6703, { ring: () => { throw new ToolError("forest_alerts", "504"); } })).candidate!.baseline, undefined);
  const short = await detect(10_408, 6703, { years: 2.4 });
  assert.equal(short.candidate, null);
  assert.match(short.why, /Only 2\.4 years of alerts exist to compare with .*; at least 3 are needed to call anything unusual\.$/);
  // No history in the answer is an error to retry, never a quiet area.
  await assert.rejects(rule.detect({ aoi, params: {}, now: NOW, since: null, call: fakeCall({ forest_alerts: () => ({ ...alerts(420, 500), history: undefined }) }).call }), /no history to compare with/);
  await assert.rejects(rule.detect({ aoi, params: {}, now: NOW, since: null, call: fakeCall({ forest_alerts: () => { throw new ToolError("forest_alerts", "504"); } }).call }), /504/);
  assert.equal(judgeOwnHistory(500, ownHistory(100), { recordFactor: 6 }).pass, false, "the factor is a rule parameter");
});

test("rules: every rule declares blind spots, a version and an independent confirmation path", async () => {
  for (const r of RULES.values()) {
    assert.ok(r.blindSpots.length >= 3, r.name);
    assert.match(r.version, /^\d+\.\d+$/);
    assert.ok(Array.isArray(r.requires), r.name); // keyless rules (weather_extreme) declare []
  }
  assert.throws(() => defineRule({ ...RULES.get("forest_loss")!, name: "x", blindSpots: [] }), /blindSpots/);
});

test("forest_loss confirm: what counts, and when the whole-box Copernicus check may stand in", async () => {
  const rule = RULES.get("forest_loss")!;
  const tiny = { ...forestAoi, bbox: [30, 0, 30.02, 0.02] as [number, number, number, number] }; // ≈ 494 ha
  // A case as detection leaves it: its own record (10 ha unless said) is stored in the evidence.
  const confirm = (script: Parameters<typeof fakeCall>[0], o: { aoi?: typeof forestAoi; ha?: number; record?: number | null } = {}) => {
    const { call, calls } = fakeCall(script);
    const aoi = parseWatchlist({ version: 1, name: "t", aois: [o.aoi ?? forestAoi] }).aois[0]!;
    const evidence: Candidate["evidence"] = o.record === null ? [] : [{ id: "gfw", kind: "alert", source: "gfw-integrated-alerts", datetime: NOW, method: { name: "forest_alerts", version: "2.0", params: { history: ownHistory(o.record ?? 10) } } }];
    return { calls, result: rule.confirm({ aoi, params: { minHa: 140 }, now: LATER, since: null, call }, { observedAt: NOW, evidence, values: { ha: o.ha ?? 60 }, geometry: undefined, baseline: undefined }) };
  };
  const gee = (c: unknown) => ({ gee_query: () => c });
  assert.ok(await confirm(gee(forestChange(-0.3, -0.05))).result);
  assert.equal(await confirm(gee(forestChange(-0.235, -0.225))).result, null, "the forest beside it fell as much: a dry season");
  assert.equal(await confirm(gee(forestChange(-0.29, -0.01, { droppedHa: 9.6 }))).result, null, "a real but tiny patch (Jaú control)");
  assert.equal(await confirm(gee(forestChange(-0.5, 0, { valid: 30 }))).result, null, "too cloudy");
  assert.equal(await confirm(gee(forestChange(-0.41, 0, { droppedHa: 31 }))).result, null, "31 ha: a generated control reached this on 2026-12-22");
  assert.equal(await confirm(gee(forestChange(-0.2, -0.02))).result, null, "net drop under 0.2");
  const none = { ...forestChange(0, 0), cells: [], netDelta: null };
  assert.equal(await confirm(gee({ ...none, alerted: { ...none.alerted, delta: null } })).result, null, "no alerted pixels found");

  // Negative test, recorded live 2026-12-22 on the published Velasco tile 3/4 (bol-8-14-3): the same
  // alerted pixels over the same dates in 2026 and in 2025, when nothing was alerted there yet.
  const velasco = (before: number, after: number, refBefore: number, refAfter: number, droppedHa: number) => {
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    const c = forestChange(r3(after - before), r3(refAfter - refBefore), { droppedHa, valid: 100 });
    return { ...c, alerted: { ...c.alerted, ha: 641.8, pixels: 16044, clearPixels: 16044, ndviBefore: before, ndviAfter: after }, reference: { ...c.reference, ndviBefore: refBefore, ndviAfter: refAfter } };
  };
  assert.equal((await confirm(gee(velasco(0.677, 0.324, 0.772, 0.701, 569.1))).result)?.signal.values?.netDeltaNdvi, -0.282);
  const lastYear = velasco(0.84, 0.648, 0.83, 0.624, 473.8);
  assert.ok(lastYear.alerted.delta < -0.1, "the dry season alone clears the old check's bar");
  assert.equal(await confirm(gee(lastYear)).result, null, "2025 must not confirm");

  // Not above its own record → not confirmed, and no Earth Engine call is spent on it.
  const usual = confirm(gee(forestChange(-0.5, 0)), { record: 55 });
  assert.equal(await usual.result, null);
  assert.deepEqual(usual.calls, []);
  // A case opened before 2.0 stores no history: it is asked for the case's own dates, then judged the same way.
  const old = (record: number) => confirm({ ...gee(forestChange(-0.5, 0)), forest_alerts: () => alerts(900, 60, record) }, { record: null });
  const kept = old(10);
  assert.ok(await kept.result);
  assert.deepEqual(kept.calls[0], { tool: "forest_alerts", args: { bbox: forestAoi.bbox, days: 90, endDate: "2026-09-26", minConfidence: "high", historyYears: 5 } });
  const dropped = old(445);
  assert.equal(await dropped.result, null, "Santa Rita do Tocantins: under its 2024 and 2025 seasons");
  assert.equal(dropped.calls.length, 1);

  // Earth Engine down: 60 ha in a 0.25 deg² box can't move its mean by 0.1 → no fallback, the error surfaces.
  const down = { gee_query: () => { throw new ToolError("gee_query", "Earth Engine compute failed (500)"); }, eo_compare: (a: Record<string, unknown>) => compare(String(a.dateB).startsWith("2026") ? -0.31 : -0.05) };
  const big = confirm(down);
  await assert.rejects(big.result, /Earth Engine compute failed/);
  assert.ok(!big.calls.some((c) => c.tool === "eo_compare"));
  // A small box mostly under alerts: the Copernicus path still works, cloud rule included.
  const small = await confirm(down, { aoi: tiny, ha: 200 }).result;
  assert.equal(small?.independence, "sensor");
  assert.equal(small?.signal.method.name, "eo_compare");
  assert.match(small!.signal.summary!, /Scenes: S2A_X, S2B_Y$/);
  assert.equal(small?.signal.values?.netDeltaNdvi, -0.26);
  assert.equal(await confirm({ ...down, eo_compare: () => compare(-0.31) }, { aoi: tiny, ha: 200 }).result, null, "last year's dry season fell as much");
  assert.equal(await confirm({ ...down, eo_compare: () => compare(-0.4, 30) }, { aoi: tiny, ha: 200 }).result, null);
});
