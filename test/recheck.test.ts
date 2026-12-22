// `earthdeck recheck`: today's rule asked about yesterday's cases. It only reports — and where
// a rule explains itself, it proposes a correction a person reviews. Offline: stub rules, a
// scripted tool caller, and the real forest rule on scripted Earth Engine answers.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCorrections, planCorrections, reviewerActor } from "../src/ledger/corrections.js";
import type { Evidence } from "../src/ledger/schema.js";
import { Ledger, type EventInput } from "../src/ledger/store.js";
import { recheckTable } from "../src/recheck/cli.js";
import { proposedCorrections, recheck, type RecheckOptions } from "../src/recheck/recheck.js";
import { QuotaExceeded } from "../src/watch/quota.js";
import { RULES, defineRule, type Rule, type ToolCall } from "../src/watch/rules/index.js";
import type { RuleContext } from "../src/watch/rules/types.js";

const NOW = "2026-12-22T12:00:00Z";
const id = (n: number) => `01923e5a-0000-7000-8000-00000000000${n}`;
const alert = (n: number, datetime = "2026-09-26T00:00:00Z"): Evidence => ({ id: `gfw-${n}`, kind: "alert", source: "gfw-integrated-alerts", datetime, method: { name: "forest_alerts", version: "1.0" }, summary: "412 alerts, 120 ha.", values: { alerts: 412, ha: 120 } });
const signal: Evidence = { id: "s2-old", kind: "scene", source: "sentinel-2-l2a", datetime: "2026-09-27T00:00:00Z", method: { name: "eo_compare", version: "1.0" }, values: { deltaNdvi: -0.13 } };

/** A forest case as rule version 1.0 opened it. */
function open(l: Ledger, n: number, o: { rule?: string; publish?: boolean; confirm?: boolean } = {}): string {
  const findingId = id(n);
  const rule = o.rule ?? "forest_loss";
  l.append({
    kind: "created",
    findingId,
    actor: `system:${rule}@1.0`,
    rule: { name: rule, version: "1.0", params: { minAlerts: 100 } },
    title: `Forest loss ${n}`,
    summary: "412 alerts over 120 ha.",
    tier: 1,
    geometry: { type: "Point", coordinates: [-52.15, -6.65] },
    bbox: [-52.4, -6.9, -51.9, -6.4],
    aoi: { id: `aoi-${n}`, name: `Place ${n}`, tags: ["amazon"] },
    observedAt: "2026-09-26T00:00:00Z",
    evidence: [alert(n)],
    at: "2026-09-26T06:00:00Z",
  } as EventInput);
  if (o.confirm || o.publish) l.append({ kind: "confirmed", findingId, actor: `system:${rule}@1.0`, signal: { ...signal, id: `s2-old-${n}` }, independence: "sensor", at: "2026-09-27T06:00:00Z" });
  if (o.publish) {
    l.append({ kind: "reviewed", findingId, actor: "reviewer:demo-ana", decision: "approve", tier: 1, at: "2026-09-28T06:00:00Z" } as EventInput);
    l.append({ kind: "status_changed", findingId, actor: "reviewer:demo-ana", from: "confirmed", to: "published", at: "2026-09-28T06:01:00Z" } as EventInput);
    // Evidence that arrived after confirmation must not be what the rule is asked about.
    l.append({ kind: "evidence_added", findingId, actor: `system:${rule}@1.0`, evidence: [{ ...alert(n, "2026-11-01T00:00:00Z"), id: `gfw-later-${n}`, values: { alerts: 5, ha: 1 } }], at: "2026-11-01T06:00:00Z" });
  }
  return findingId;
}

const ledger = () => Ledger.open(mkdtempSync(join(tmpdir(), "earthdeck-recheck-")));
const base = (l: Ledger, over: Partial<RecheckOptions>): RecheckOptions => ({ ledger: l, rules: RULES, call: async () => ({}), now: NOW, statuses: ["published", "confirmed", "candidate"], hasKey: () => true, ...over });

function stubRule(name: string, confirm: Rule["confirm"], extra: Partial<Rule> = {}): Rule {
  return defineRule({ name, version: "1.0", tier: 1, description: "stub", blindSpots: ["none"], requires: [], ringKm: 25, defaults: {}, detect: async () => null, confirm, ...extra });
}

test("recheck is generic: it calls the rule's own confirm with the case's area, params, date and the evidence it held at confirmation", async () => {
  const l = ledger();
  open(l, 1, { rule: "stub_rule", publish: true });
  let seen: { ctx: RuleContext; evidence: string[]; values: Record<string, number> } | undefined;
  const rule = stubRule("stub_rule", async (ctx, c) => {
    seen = { ctx, evidence: c.evidence.map((e) => e.id), values: c.values };
    await ctx.call("some_tool", { q: 1 });
    return { independence: "sensor", signal: { ...signal, id: "s2-new", summary: "Still there." } };
  });
  const size = l.size;
  const [row] = await recheck(base(l, { rules: new Map([[rule.name, rule]]) }));
  assert.equal(row!.verdict, "confirms");
  assert.equal(row!.why, "Still there.");
  assert.deepEqual(row!.calls, [{ tool: "some_tool", args: { q: 1 } }]);
  assert.equal(row!.aoiId, "aoi-1");
  assert.equal(row!.proposal, undefined);
  assert.deepEqual(seen!.evidence, ["gfw-1"], "the evidence at confirmation, not what arrived after it");
  assert.deepEqual(seen!.values, { alerts: 412, ha: 120 });
  assert.deepEqual([seen!.ctx.aoi.id, seen!.ctx.aoi.bbox, seen!.ctx.params, seen!.ctx.now, seen!.ctx.since], ["aoi-1", [-52.4, -6.9, -51.9, -6.4], { minAlerts: 100 }, NOW, null]);
  assert.equal(l.size, size, "recheck appends nothing");
  assert.equal(row!.params, "case");

  // Today's rule is asked with today's params for the watch area, when it is still watched; a case of an
  // older rule version is passed along as the claim being judged.
  const v2 = { ...rule, version: "2.0" };
  const [again] = await recheck(base(l, { rules: new Map([[v2.name, v2]]), paramsFor: (aoiId, name) => (aoiId === "aoi-1" && name === "stub_rule" ? { minAlerts: 500 } : undefined) }));
  assert.equal(again!.params, "watchlist");
  assert.deepEqual([seen!.ctx.params, seen!.ctx.claim], [{ minAlerts: 500 }, { minAlerts: 100 }]);
});

test("a rule that only notes why (ctx.note): the reason is reported; a proposal only when the evidence contradicts the case", async () => {
  const l = ledger();
  open(l, 1, { rule: "notes", publish: true });
  open(l, 2, { rule: "refutes", publish: true });
  const rules = new Map(
    [stubRule("notes", async (ctx) => (ctx.note?.("No second look within 5 km in the days after."), null)), stubRule("refutes", async (ctx) => (ctx.note?.("None of the detections was inside the legal boundary.", true), null))].map((r) => [r.name, r] as const),
  );
  const rows = await recheck(base(l, { rules }));
  assert.deepEqual(rows.map((r) => [r.verdict, r.why, r.proposal?.action]), [
    ["no_longer_confirms", "No second look within 5 km in the days after.", undefined],
    ["no_longer_confirms", "None of the detections was inside the legal boundary.", "retract"],
  ]);
});

test("three answers, each with a reason; only an explicit failed check becomes a proposal", async () => {
  const l = ledger();
  open(l, 1, { rule: "silent", publish: true });
  open(l, 2, { rule: "explains", publish: true });
  open(l, 3, { rule: "explains", confirm: true });
  open(l, 4, { rule: "clouded", publish: true });
  open(l, 5, { rule: "broke", publish: true });
  open(l, 6, { rule: "quota", publish: true });
  open(l, 7, { rule: "needs_key", publish: true });
  open(l, 8, { rule: "gone", publish: true });
  open(l, 9, { rule: "half", publish: true });
  const rules = new Map(
    [
      stubRule("silent", async () => null),
      stubRule("explains", async (ctx) => (ctx.explain?.("first", "pass", "The alerts are there."), ctx.explain?.("second", "fail", "The second look shows no change."), null)),
      stubRule("clouded", async (ctx) => (ctx.explain?.("second", "unknown", "Clouds: nothing was seen clearly."), null)),
      stubRule("broke", async () => Promise.reject(new Error("upstream 502"))),
      stubRule("quota", async () => Promise.reject(new QuotaExceeded("gee_query", "gee"))),
      stubRule("needs_key", async () => null, { confirmRequires: ["SOME_KEY"] }),
      stubRule("half", async (ctx) => (ctx.explain?.("first", "fail", "The first check fails."), Promise.reject(new Error("upstream 502")))),
    ].map((r) => [r.name, r] as const),
  );
  const rows = await recheck(base(l, { rules, hasKey: (k) => k !== "SOME_KEY" }));
  const by = (n: number) => rows.find((r) => r.findingId === id(n))!;
  assert.deepEqual([by(1).verdict, by(1).proposal], ["no_longer_confirms", undefined]);
  assert.match(by(1).why, /gives no reason/);

  assert.equal(by(2).verdict, "no_longer_confirms");
  assert.equal(by(2).why, "The second look shows no change. What still holds: The alerts are there.");
  assert.deepEqual(by(2).proposal, { findingId: id(2), action: "retract", reason: "Checked again on 2026-12-22 with the current, stricter method, and it no longer confirms. The second look shows no change. What still holds: The alerts are there." });
  assert.equal(by(3).proposal?.action, "expire", "an unpublished case is closed, not withdrawn");

  assert.deepEqual([by(4).verdict, by(4).why, by(4).proposal], ["cannot_recheck", "Clouds: nothing was seen clearly.", undefined]);
  assert.deepEqual([by(5).verdict, by(5).why], ["cannot_recheck", "upstream 502"]);
  assert.deepEqual([by(6).verdict, by(6).why], ["cannot_recheck", "today's quota for gee is spent"]);
  assert.deepEqual([by(7).verdict, by(7).why], ["cannot_recheck", "missing SOME_KEY"]);
  assert.deepEqual([by(8).verdict, by(8).why], ["cannot_recheck", "the rule gone is not in this build"]);
  assert.equal(by(9).verdict, "no_longer_confirms", "one failed check settles it, even when a later one could not run");
  assert.match(by(9).why, /A further check could not be run: upstream 502/);

  // Filters: by rule, by id prefix, by status, capped.
  assert.deepEqual((await recheck(base(l, { rules, rule: "explains" }))).map((r) => r.findingId), [id(2), id(3)]);
  assert.deepEqual((await recheck(base(l, { rules, statuses: ["confirmed"] }))).map((r) => r.findingId), [id(3)]);
  assert.deepEqual((await recheck(base(l, { rules, ids: [id(5).slice(0, 36)], max: 1 }))).map((r) => r.findingId), [id(5)]);

  // The proposals are a corrections file the corrections path accepts as is.
  const file = parseCorrections(proposedCorrections(rows, "recheck test"));
  assert.deepEqual(file.corrections.map((c) => [c.findingId, c.action]), [[id(2), "retract"], [id(3), "expire"], [id(9), "retract"]]);
  assert.equal(planCorrections(l, file, { actor: reviewerActor("audit-2026-12-22") }).ok, true);
  assert.equal(proposedCorrections(rows.filter((r) => !r.proposal), "x"), null);
  const table = recheckTable(rows);
  assert.equal(table.length, rows.length + 2);
  assert.ok(table[2]!.includes("| aoi-1 |") && table[2]!.includes("no longer confirms"));
});

// The forest rule on scripted Earth Engine answers: the reason must say WHICH test failed, in plain words.
const forestChange = (delta: number, refDelta: number, droppedHa = 100) => ({
  method: { name: "gee_forest_change", version: "1.0" },
  before: { from: "2026-04-29", to: "2026-06-27" },
  after: { from: "2026-09-27", to: "2026-10-20" },
  cells: [[-52.38, -6.88, -52.36, -6.86]],
  alerted: { pixels: 3000, clearPixels: 2910, ha: 120, ndviBefore: 0.85, ndviAfter: 0.85 + delta, delta, droppedHa, validPctBefore: 100, validPctAfter: 97 },
  reference: { pixels: 45000, clearPixels: 43650, ha: 1800, ndviBefore: 0.84, ndviAfter: 0.84 + refDelta, delta: refDelta, droppedHa: 20, validPctBefore: 100, validPctAfter: 97 },
  netDelta: Math.round((delta - refDelta) * 1000) / 1000,
  scenes: { before: ["a"], after: ["b"] },
  overlap: { radarPixels: 1200, opticalPixels: 2700, bothPixels: 900 },
  firePct: 40,
  computedAt: "2026-12-22T12:00:01.000Z",
  yearsBack: 0,
  alertLayers: ["sa_20261216"],
  source: "ee",
});

test("forest_loss: 'real loss, but not above the place's own record' and 'no loss on the alerted pixels' are told apart", async () => {
  const l = ledger();
  // These cases were opened under 1.0, so the rule asks for each place's own record: its 120 ha against the most it had before.
  const record: Record<string, number> = { "aoi-1": 60, "aoi-2": 100, "aoi-3": 60, "aoi-4": 200, "aoi-5": 60 };
  const both = open(l, 1, { publish: true }); // twice its record, real loss
  const regional = open(l, 2, { publish: true }); // real loss, 1.2 times its record
  const noLoss = open(l, 3, { publish: true }); // twice its record, no loss on the pixels
  const neither = open(l, 4, { confirm: true });
  const small = open(l, 5, { publish: true }); // loss on too small an area
  const answers: Record<string, unknown> = { "aoi-1": forestChange(-0.5, -0.05), "aoi-2": forestChange(-0.4, -0.18), "aoi-3": forestChange(-0.17, -0.07), "aoi-4": forestChange(-0.17, -0.07), "aoi-5": forestChange(-0.31, -0.03, 28.4) };
  let current = "";
  const calls: string[] = [];
  const call: ToolCall = async (tool, args) => {
    if (tool === "forest_alerts") {
      assert.deepEqual([args.days, args.endDate, args.historyYears], [90, "2026-09-26", 5], "the original observation window and the years before it");
      return { window: { from: "2026-06-28", to: "2026-09-26" }, alertCount: 412, areaHa: 120, history: { from: "2021-06-28", to: "2026-06-27", years: 5, record: { areaHa: record[current], from: "2024-07-03", to: "2024-10-01" }, sameSeason: [] } };
    }
    calls.push(`${current}:${tool}:${String(args.query)}`);
    assert.deepEqual([args.dateFrom, args.dateTo, args.asOf], ["2026-06-28", "2026-09-26", "2026-12-22"], "the original observation window, as of today");
    return answers[current];
  };
  const run = (thorough: boolean) =>
    recheck(base(l, { call: async (t, a) => call(t, a), thorough, log: () => {}, ledger: { list: (f) => l.list(f), eventsOf: (fid) => ((current = l.get(fid)!.aoi!.id), l.eventsOf(fid)) } }));

  const rows = await run(true);
  const by = (fid: string) => rows.find((r) => r.findingId === fid)!;
  assert.equal(by(both).verdict, "confirms");
  assert.equal(by(both).proposal, undefined);

  assert.equal(by(regional).verdict, "no_longer_confirms");
  assert.match(by(regional).why, /^120 hectares of forest alerts in the 90 days to 2026-09-26\. That is above the most this area had in any period of the same length in the 5 years before \(2021-06-28 to 2026-06-27\), 100 ha, from 2024-07-03 to 2024-10-01, but not clearly: a case needs at least 140 ha here, 1\.25 times that record and 40 ha more than it\. What still holds: Later satellite passes show real loss of canopy on the alerted pixels: 100 hectares/);
  assert.equal(by(regional).proposal?.action, "retract");

  assert.match(by(noLoss).why, /^Later satellite passes show no clear loss of canopy on the alerted pixels\. .*a net change of -0\.1\. A net drop of at least 0\.2 is required.* What still holds: 120 hectares of forest alerts in the 90 days to 2026-09-26\. That is 2 times the most this area had/);
  assert.deepEqual(by(neither).checks.map((c) => [c.check, c.outcome]), [["own record", "fail"], ["alerted pixels", "fail"]]);
  assert.match(by(neither).why, /^120 hectares of forest alerts in the 90 days to 2026-09-26\. That is not unusual for this area: it had 200 ha, from 2024-07-03 to 2024-10-01, the most in any period of the same length/);
  assert.equal(by(neither).proposal?.action, "expire");
  assert.match(by(small).why, /too small an area to count: 28\.4 hectares, where at least 40 are required/);
  assert.equal(calls.length, 5, "thorough: the pixel test runs for every case, above its record or not");
  for (const r of rows) if (r.proposal) assert.ok(!/NDVI|AOI|bbox|recordFactor|netDelta/.test(r.proposal.reason), r.proposal.reason);

  // Without --thorough the rule stops at the first failed test (as in a sweep): fewer data calls, same verdicts.
  calls.length = 0;
  const quick = await run(false);
  assert.deepEqual(quick.map((r) => r.verdict), rows.map((r) => r.verdict));
  assert.deepEqual(calls.map((c) => c.split(":")[0]), ["aoi-1", "aoi-3", "aoi-5"]);
  assert.equal(quick.find((r) => r.findingId === regional)!.checks.length, 1);
  assert.deepEqual(l.verify().problems, []);
  assert.ok(readFileSync(join(l.dir, "entries.jsonl"), "utf8").trim().split("\n").length === l.size);
});
