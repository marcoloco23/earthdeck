// Reinstating a wrong machine closure (TRUST.md, "Reopened"): a never-published case that a model
// or a fixed rule closed by mistake returns to `confirmed` through one signed `reinstated` event.
// The contract (who, from where, why), the corrections file action, what the analyst does next,
// what the case page says, and that the public numbers stop counting it as a false alarm. Offline.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAnalyst, select, templateNarrated } from "../src/analyst/analyst.js";
import type { Provider } from "../src/analyst/providers.js";
import { templateActor } from "../src/analyst/template.js";
import { applyCorrections, parseCorrections, planCorrections, reviewerActor } from "../src/ledger/corrections.js";
import { awaitsReviewAfterReinstatement, publishGates, type Evidence } from "../src/ledger/schema.js";
import { Ledger, verifyLog, type EventInput } from "../src/ledger/store.js";
import { verifyingKey } from "../src/ledger/checkpoint.js";
import { exportSite } from "../src/watch/export.js";
import { Journal } from "../src/watch/journal.js";

const ID = (c: string) => `01923e5a-0000-7000-8000-00000000000${c}`;
const ACTOR = reviewerActor("audit-2026-12-23");
const MODEL = "model:claude-haiku-5-5";
const REASON = "Closed as a false alarm by a processing error: the reviewing model ticked 'control area' for an area that is not one. Nothing in the evidence was contradicted.";

const alerts: Evidence = { id: "gfw-1", kind: "alert", source: "gfw-integrated-alerts", datetime: "2026-12-01T00:00:00Z", method: { name: "forest_alerts", version: "1.0" }, summary: "420 alerts (≥ high confidence), 38.2 ha.", values: { alerts: 420, ha: 38.2 } };
const ndvi: Evidence = { id: "s2-1", kind: "scene", source: "sentinel-2-l2a", datetime: "2026-12-10T00:00:00Z", method: { name: "eo_compare", version: "1.0" }, summary: "NDVI changed -0.21; valid pixels 95% / 95%.", values: { deltaNdvi: -0.21, validPctA: 95, validPctB: 95 } };

/** A forest case the template can write: created, optionally confirmed. */
function open(l: Ledger, findingId: string, confirm = true): void {
  const n = findingId.slice(-1);
  l.append({
    kind: "created",
    findingId,
    actor: "system:forest_loss@2.0",
    rule: { name: "forest_loss", version: "2.0", params: { days: 90 } },
    title: `Forest loss ${n}`,
    summary: "420 alerts over 38.2 ha.",
    tier: 1,
    geometry: { type: "Point", coordinates: [-52, -6.6] },
    bbox: [-52.1, -6.7, -52.0, -6.6],
    aoi: { id: `aoi-${n}`, name: "São Félix do Xingu", tags: ["amazon"] },
    observedAt: alerts.datetime,
    evidence: [{ ...alerts, id: `gfw-${n}` }],
    at: "2026-12-01T06:00:00Z",
  });
  if (confirm) l.append({ kind: "confirmed", findingId, actor: "system:forest_loss@2.0", signal: { ...ndvi, id: `s2-${n}` }, independence: "sensor", at: "2026-12-10T06:00:00Z" });
}

/** What production wrote on 2026-12-23: narrated by the template, "rejected" by the model, closed by the model. */
function closedByModel(l: Ledger, findingId: string, narration: (id: string) => ReturnType<typeof templateNarrated> = (id) => templateNarrated(l.get(id)!)): void {
  open(l, findingId);
  l.append({ kind: "narrated", findingId, ...narration(findingId), at: "2026-12-23T10:27:09Z" } as EventInput);
  l.append({ kind: "reviewed", findingId, actor: MODEL, decision: "reject", verdict: "reject", tier: 1, note: "The counts match the evidence.; forced reject: control AOI (expected quiet) — counts against the rule's error rate", at: "2026-12-23T10:27:24Z" } as EventInput);
  l.append({ kind: "status_changed", findingId, actor: MODEL, from: "confirmed", to: "false_positive", reason: "analyst review: forced reject: control AOI", at: "2026-12-23T10:27:25Z" });
}

const ledger = () => Ledger.open(mkdtempSync(join(tmpdir(), "terrakeep-reinstate-")));
const reinstate = (findingId: string, over: Partial<{ actor: string; from: "false_positive" | "expired"; reason: string }> = {}): EventInput => ({ kind: "reinstated", findingId, actor: ACTOR, from: "false_positive", reason: REASON, ...over });

test("reinstated: a model's wrong closure of an unpublished case is undone by a reviewer; the old events stay and the log verifies", () => {
  const l = ledger();
  closedByModel(l, ID("a"));
  const before = l.eventsOf(ID("a"));
  const linesBefore = Array.from({ length: l.size }, (_, i) => l.entry(i)!);
  assert.equal(l.get(ID("a"))!.status, "false_positive");

  l.append({ ...reinstate(ID("a")), at: "2026-12-24T09:00:00Z" });
  const f = l.get(ID("a"))!;
  assert.equal(f.status, "confirmed");
  assert.deepEqual(f.reinstated, { at: "2026-12-24T09:00:00Z", by: ACTOR, reason: REASON, from: "false_positive", closedAt: "2026-12-23T10:27:25Z", closedBy: MODEL });
  assert.deepEqual(f.history.map((h) => `${h.kind}:${h.status}`), ["created:candidate", "confirmed:confirmed", "narrated:confirmed", "reviewed:confirmed", "status_changed:false_positive", "reinstated:confirmed"]);
  // Nothing was rewritten: the five earlier events are the same events, the earlier log lines the same bytes.
  assert.deepEqual(l.eventsOf(ID("a")).slice(0, before.length), before);
  assert.deepEqual(Array.from({ length: linesBefore.length }, (_, i) => l.entry(i)), linesBefore);
  assert.deepEqual(l.verify().problems, []);
  // A stranger's verifier (same code as verify.mjs) accepts the new event.
  const raw = readFileSync(join(l.dir, "entries.jsonl"), "utf8");
  const r = verifyLog(raw, l.checkpointText(), [verifyingKey(Buffer.from(l.publicKeyBase64!, "base64"))]);
  assert.deepEqual(r.problems, []);
  // The wrong review does not publish anything by itself: the gate still wants a fresh review.
  assert.equal(publishGates(f).ok, false);
  assert.equal(awaitsReviewAfterReinstatement(f), true);
});

test("reinstated: refused for a person's closure, a published case, a never-confirmed case, a non-reviewer, an open case, and without a reason", () => {
  const l = ledger();
  // Closed by a person: that is a decision, not a processing error.
  open(l, ID("a"));
  l.append({ kind: "status_changed", findingId: ID("a"), actor: ACTOR, from: "confirmed", to: "expired", reason: "Checked again: the alerts were outside the boundary." });
  assert.throws(() => l.append(reinstate(ID("a"), { from: "expired" })), /decided by reviewer:audit-2026-12-23, not by a model: or system: actor/);
  // Published, then called a false positive by a model: corrected or retracted, never reinstated.
  open(l, ID("b"));
  l.append({ kind: "narrated", findingId: ID("b"), actor: "model:writer-1", text: "t", model: { id: "writer-1" }, promptSha256: "a".repeat(64), evidenceRefs: ["gfw-b"] } as EventInput);
  l.append({ kind: "reviewed", findingId: ID("b"), actor: MODEL, decision: "approve", verdict: "publish", tier: 1 } as EventInput);
  l.append({ kind: "status_changed", findingId: ID("b"), actor: MODEL, from: "confirmed", to: "published", reason: "ok", gates: publishGates(l.get(ID("b"))!).gates } as EventInput);
  l.append({ kind: "status_changed", findingId: ID("b"), actor: MODEL, from: "published", to: "false_positive", reason: "later reading contradicts it" });
  assert.throws(() => l.append(reinstate(ID("b"))), /was published before it was closed/);
  // A candidate the kernel expired never had a second signal: there is no confirmed state to return to.
  open(l, ID("c"), false);
  l.append({ kind: "status_changed", findingId: ID("c"), actor: "system:kernel@1.0", from: "candidate", to: "expired", reason: "no independent confirmation within 180 days" });
  assert.throws(() => l.append(reinstate(ID("c"), { from: "expired" })), /never had a second signal/);
  // The right kind of case, the wrong hands or the wrong words.
  closedByModel(l, ID("d"));
  assert.throws(() => l.append(reinstate(ID("d"), { actor: MODEL })), /only a reviewer: actor can reinstate/);
  assert.throws(() => l.append(reinstate(ID("d"), { actor: "system:kernel@1.0" })), /only a reviewer: actor can reinstate/);
  assert.throws(() => l.append(reinstate(ID("d"), { from: "expired" })), /status is false_positive, not expired/);
  assert.throws(() => l.append(reinstate(ID("d"), { reason: "oops" })), /reason/);
  assert.throws(() => l.append({ kind: "reinstated", findingId: ID("d"), actor: ACTOR, from: "false_positive" } as unknown as EventInput), /reason/);
  // An open case has nothing to reinstate; a reinstated one is not reinstated twice.
  open(l, ID("e"));
  assert.throws(() => l.append(reinstate(ID("e"))), /only a finding closed as false_positive or expired can be reinstated \(status is confirmed\)/);
  l.append(reinstate(ID("d")));
  assert.throws(() => l.append(reinstate(ID("d"))), /status is confirmed/);
  // The status_changed route stays shut: `false_positive` has no legal move out.
  closedByModel(l, ID("f"));
  assert.throws(() => l.append({ kind: "status_changed", findingId: ID("f"), actor: ACTOR, from: "false_positive", to: "confirmed", reason: REASON }), /illegal transition false_positive → confirmed/);
  assert.deepEqual(l.verify().problems, []);
});

test("reinstated: a case a fixed rule dropped (system: actor, expired) can be reopened too", () => {
  const l = ledger();
  open(l, ID("a"));
  l.append({ kind: "status_changed", findingId: ID("a"), actor: "system:forest_loss@2.0", from: "confirmed", to: "expired", reason: "The last unusual reading was too old to publish as news.", at: "2026-12-20T00:00:00Z" });
  l.append(reinstate(ID("a"), { from: "expired", reason: "Dropped by a bug in the age check: the reading was two days old, not twelve." }));
  assert.equal(l.get(ID("a"))!.status, "confirmed");
  assert.equal(l.get(ID("a"))!.reinstated!.closedBy, "system:forest_loss@2.0");
});

test("corrections: `reinstate` plans one signed event, refuses what the contract refuses, and applying twice appends nothing", () => {
  const l = ledger();
  closedByModel(l, ID("a"));
  open(l, ID("b"));
  const file = parseCorrections({ version: 1, corrections: [{ findingId: ID("a"), action: "reinstate", reason: REASON }] });
  const plan = planCorrections(l, file, { actor: ACTOR });
  assert.equal(plan.ok, true, JSON.stringify(plan.refused));
  assert.deepEqual(plan.items[0]!.events, [{ kind: "reinstated", findingId: ID("a"), actor: ACTOR, from: "false_positive", reason: REASON }]);
  const size = l.size;
  assert.equal(applyCorrections(l, plan).length, 1);
  assert.equal(l.get(ID("a"))!.status, "confirmed");
  const again = planCorrections(l, file, { actor: ACTOR });
  assert.equal(again.ok, true);
  assert.deepEqual(again.items[0]!.events, [], "already applied");
  assert.equal(l.size, size + 1);
  // An open case, and a file without a reason, are refused whole.
  const bad = planCorrections(l, parseCorrections({ version: 1, corrections: [{ findingId: ID("b"), action: "reinstate", reason: REASON }] }), { actor: ACTOR });
  assert.equal(bad.ok, false);
  assert.match(bad.refused[0]!.message, /only a case closed as a false alarm or dropped can be reinstated \(status is confirmed\)/);
  assert.throws(() => parseCorrections({ version: 1, corrections: [{ findingId: ID("a"), action: "reinstate" }] }), /corrections file/);
});

test("corrections: `reinstate` is refused once the watch has opened a new case for the same rule and area", () => {
  const l = ledger();
  closedByModel(l, ID("a"));
  // The next sweep found the same thing again and, the old case being closed, opened a new one.
  l.append({ kind: "created", findingId: ID("b"), actor: "system:forest_loss@2.0", rule: { name: "forest_loss", version: "2.0", params: { days: 90 } }, title: "Forest loss again", summary: "431 alerts.", tier: 1, geometry: { type: "Point", coordinates: [-52, -6.6] }, bbox: [-52.1, -6.7, -52.0, -6.6], aoi: { id: "aoi-a", name: "São Félix do Xingu" }, observedAt: "2026-12-23T00:00:00Z", evidence: [{ ...alerts, id: "gfw-b2" }] });
  const file = parseCorrections({ version: 1, corrections: [{ findingId: ID("a"), action: "reinstate", reason: REASON }] });
  const plan = planCorrections(l, file, { actor: ACTOR });
  assert.equal(plan.ok, false);
  assert.match(plan.refused[0]!.message, /the watch has opened a new one for the same rule and area \(01923e5a-0000-7000-8000-00000000000b, candidate\): reinstating would leave two open cases about one thing/);
  // Once the newer case is closed, the older one can come back.
  l.append({ kind: "status_changed", findingId: ID("b"), actor: ACTOR, from: "candidate", to: "expired", reason: "Duplicate of the case being reinstated." });
  assert.equal(planCorrections(l, file, { actor: ACTOR }).ok, true);
});

test("the proposed reinstatement of 2026-12-23 parses, names the four wrongly closed cases once, and reads as plain sentences", () => {
  const file = parseCorrections(JSON.parse(readFileSync("docs/audits/2026-12-23_reinstate.proposed.json", "utf8")));
  const fx = JSON.parse(readFileSync("test/fixtures/analyst-reviews-2026-12-23.json", "utf8")) as { reviews: { findingId: string; recorded: { outcome: string } }[] };
  assert.deepEqual(file.corrections.map((c) => c.findingId).sort(), fx.reviews.filter((r) => r.recorded.outcome === "false_positive").map((r) => r.findingId).sort());
  for (const c of file.corrections) {
    assert.equal(c.action, "reinstate");
    assert.match(c.reason, /^Closed as a false alarm by a processing error: /);
    assert.doesNotMatch(c.reason, /controlAoi|enforce\(|AOI/);
  }
});

/** A reviewer model that answers every case the same way, as a Provider. */
const reviewer = (verdict: "publish" | "hold" | "reject", calls: string[] = []): Provider => ({
  name: "test",
  model: "claude-haiku-5-5",
  call: async (o) => {
    calls.push(o.user);
    const data = { verdict, reasons: [`reviewer says ${verdict}`], checks: { evidenceSupportsClaims: verdict === "publish", blindSpotsAcknowledged: verdict === "publish", noIndividualsNamed: true } };
    return { data, text: JSON.stringify(data), model: "claude-haiku-5-5", usage: { input_tokens: 10, output_tokens: 5 }, costUsd: 0, ms: 1, requestSha256: "a".repeat(64), responseSha256: "b".repeat(64) };
  },
});

test("analyst: a reinstated case is reviewed again; an approval publishes it; a hold leaves it for a person", async () => {
  const l = ledger();
  closedByModel(l, ID("a"));
  const journal = new Journal(mkdtempSync(join(tmpdir(), "terrakeep-reinstate-j-")));
  assert.deepEqual(select(l, 5), [], "a closed case is nobody's work");
  l.append(reinstate(ID("a")));
  // The text on record was written by the current template version here, so it is reviewed, not rewritten.
  assert.equal(l.get(ID("a"))!.narration!.actor, templateActor("forest_loss"));
  const work = select(l, 5);
  assert.deepEqual(work.map((w) => [w.finding.findingId, w.needs]), [[ID("a"), "review"]]);

  const held = await runAnalyst({ ledger: l, journal, reviewer: reviewer("hold") });
  assert.deepEqual(held.held, [ID("a")]);
  assert.equal(l.get(ID("a"))!.status, "confirmed");
  assert.deepEqual(select(l, 5), [], "held: it waits for a person, not the next run");

  // A second case, approved this time: it is published under the ordinary gates.
  closedByModel(l, ID("b"));
  l.append(reinstate(ID("b")));
  const ok = await runAnalyst({ ledger: l, journal, reviewer: reviewer("publish") });
  assert.deepEqual(ok.published, [ID("b")]);
  const b = l.get(ID("b"))!;
  assert.equal(b.status, "published");
  assert.ok(b.reinstated, "the reinstatement stays on the case after it is published");
  assert.deepEqual(l.verify().problems, []);
});

test("analyst: an unpublished case whose template has since been reworded is written again and reviewed again — held or reinstated", async () => {
  const l = ledger();
  const journal = new Journal(mkdtempSync(join(tmpdir(), "terrakeep-reinstate-j-")));
  const old = (id: string) => ({ ...templateNarrated(l.get(id)!), actor: "template:forest_loss@2.0", template: { name: "forest_loss", version: "2.0" }, text: "Forest loss at São Félix do Xingu\n\nThe old wording, about 420 alert pixels.\n\nKey numbers:\n- Alert pixels (count): 420 [gfw-" + id.slice(-1) + "]\n\nConfidence: medium" });
  // (a) held by the reviewer under the old text; (b) closed by mistake under the old text, then reinstated.
  open(l, ID("a"));
  l.append({ kind: "narrated", findingId: ID("a"), ...old(ID("a")), at: "2026-12-23T10:27:09Z" } as EventInput);
  l.append({ kind: "reviewed", findingId: ID("a"), actor: MODEL, decision: "reject", verdict: "hold", tier: 1, note: "The text overclaims.", at: "2026-12-23T10:27:24Z" } as EventInput);
  open(l, ID("b"));
  closedByModel(l, ID("c"), old);
  l.append(reinstate(ID("c")));
  assert.deepEqual(select(l, 9).map((w) => [w.finding.findingId.slice(-1), w.needs]).sort(), [["a", "narrate"], ["b", "narrate"], ["c", "narrate"]]);

  const calls: string[] = [];
  const run = await runAnalyst({ ledger: l, journal, reviewer: reviewer("hold", calls), max: 9 });
  assert.equal(calls.length, 3, "each new text is reviewed once");
  assert.deepEqual([...run.held].sort(), [ID("a"), ID("b"), ID("c")]);
  for (const id of [ID("a"), ID("c")]) {
    const f = l.get(id)!;
    assert.equal(f.narration!.actor, templateActor("forest_loss"));
    assert.doesNotMatch(f.narration!.text, /The old wording/);
    assert.equal(l.eventsOf(id).filter((e) => e.kind === "narrated").length, 2, "the old text stays in the log");
  }
  // Once per template version: held under today's text, the case waits for a person.
  assert.deepEqual(select(l, 9), []);
  assert.deepEqual(l.verify().problems, []);
});

test("site: the case page says 'Closed by mistake on …, reinstated on …: reason', and the false-alarm counts drop it", async () => {
  const l = ledger();
  closedByModel(l, ID("a"));
  open(l, ID("b")); // one confirmed case, so the rule has something decided besides the false alarm
  const out = (name: string) => join(mkdtempSync(join(tmpdir(), "terrakeep-reinstate-site-")), name);
  const now = new Date("2026-12-24T12:00:00Z");
  const stats = (dir: string) => JSON.parse(readFileSync(join(dir, "api/stats.json"), "utf8")) as { cases: { falsePositives: number; confirmed: number }; falsePositiveRate: { overall: { falsePositives: number; decided: number }; byRule: Record<string, { falsePositives: number; decided: number }> } };
  const metrics = (dir: string) => JSON.parse(readFileSync(join(dir, "api/metrics.json"), "utf8")) as { rules: { rule: string; falsePositives: number; decided: number }[] };

  const before = out("before");
  await exportSite({ out: before, ledgerDir: l.dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", now });
  assert.deepEqual(stats(before).falsePositiveRate.overall, { falsePositives: 1, decided: 2, rate: 0.5 });
  assert.equal(metrics(before).rules.find((r) => r.rule === "forest_loss")!.falsePositives, 1);

  l.append({ ...reinstate(ID("a")), at: "2026-12-24T09:00:00Z" });
  const after = out("after");
  await exportSite({ out: after, ledgerDir: l.dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", now });
  assert.deepEqual(stats(after).falsePositiveRate.overall, { falsePositives: 0, decided: 2, rate: 0 });
  assert.deepEqual(stats(after).falsePositiveRate.byRule.forest_loss, { falsePositives: 0, decided: 2, rate: 0 });
  assert.equal(stats(after).cases.falsePositives, 0);
  assert.equal(stats(after).cases.confirmed, 2);
  assert.equal(metrics(after).rules.find((r) => r.rule === "forest_loss")!.falsePositives, 0);

  const html = readFileSync(join(after, `watch/case/${ID("a")}/index.html`), "utf8");
  const text = html.slice(html.indexOf("<article"), html.indexOf("</article>")).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1");
  assert.ok(text.includes(`Closed by mistake on 23 Dec 2026, reinstated on 24 Dec 2026: ${REASON}`), text.slice(0, 600));
  assert.match(text, /Not published yet: a second check agreed, and it is now waiting for a reviewer\./);
  assert.doesNotMatch(text, /Never published: on a closer look it turned out wrong/);
  // The case JSON carries the event and the projection, so the page can be recomputed by anyone.
  const json = JSON.parse(readFileSync(join(after, `api/ledger/${ID("a")}.json`), "utf8")) as { finding: { status: string; reinstated?: { reason: string } }; events: { kind: string }[] };
  assert.equal(json.finding.status, "confirmed");
  assert.equal(json.finding.reinstated!.reason, REASON);
  assert.deepEqual(json.events.map((e) => e.kind).slice(-2), ["status_changed", "reinstated"]);
});
