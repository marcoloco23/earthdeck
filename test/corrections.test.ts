// Corrections: the reviewed, idempotent, dry-runnable path by which the ledger says "we were
// wrong" — retract, supersede, expire, renarrate — and what a reader is shown meanwhile.
// Offline: a throwaway ledger, a fake narrator, a fake reviewer model.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { select, templateNarrated } from "../src/analyst/analyst.js";
import { runCorrectionsCli } from "../src/corrections/cli.js";
import { accountOf } from "../src/ledger/account.js";
import { applyCorrections, parseCorrections, planCorrections, reviewerActor, type CorrectionsFile, type NarratedBody } from "../src/ledger/corrections.js";
import { PUBLISH_POLICY_VERSION, publishGates, type Evidence, type Finding } from "../src/ledger/schema.js";
import { Ledger, type EventInput } from "../src/ledger/store.js";

const A = "01923e5a-0000-7000-8000-00000000000a";
const B = "01923e5a-0000-7000-8000-00000000000b";
const C = "01923e5a-0000-7000-8000-00000000000c";
const UNKNOWN = "01923e5a-0000-7000-8000-0000000000ff";
const ACTOR = reviewerActor("audit-2026-12-22");

const ev = (id: string, datetime: string, values: Record<string, number> = { alerts: 412, ha: 38.2 }): Evidence => ({
  id,
  kind: "alert",
  source: "gfw-integrated-alerts",
  datetime,
  method: { name: "forest_alerts", version: "1.0" },
  summary: `${values.alerts ?? 0} alerts, ${values.ha ?? 0} ha.`,
  values,
});
const signal: Evidence = { id: "s2-ndvi", kind: "scene", source: "sentinel-2-l2a", datetime: "2026-09-03T00:00:00Z", method: { name: "eo_compare", version: "1.0" }, summary: "NDVI fell 0.31.", values: { deltaNdvi: -0.31 } };

function open(findingId: string, l: Ledger): void {
  l.append({
    kind: "created",
    findingId,
    actor: "system:forest_loss@1.0",
    rule: { name: "forest_loss", version: "1.0" },
    title: `Forest loss ${findingId.slice(-1)}`,
    summary: "412 alerts over 38 ha.",
    tier: 1,
    geometry: { type: "Point", coordinates: [-52, -6.6] },
    bbox: [-52.1, -6.7, -52.0, -6.6],
    aoi: { id: `aoi-${findingId.slice(-1)}`, name: "São Félix do Xingu" },
    observedAt: "2026-09-01T00:00:00Z",
    evidence: [ev(`gfw-${findingId.slice(-1)}`, "2026-09-01T00:00:00Z")],
    at: "2026-09-01T06:00:00Z",
  });
}

/** created → confirmed → narrated (model) → reviewed (other model) → published. */
function publish(findingId: string, l: Ledger): void {
  open(findingId, l);
  l.append({ kind: "confirmed", findingId, actor: "system:forest_loss@1.0", signal: { ...signal, id: `s2-${findingId.slice(-1)}` }, independence: "sensor", at: "2026-09-03T06:00:00Z" });
  l.append({ kind: "narrated", findingId, actor: "model:writer-1", text: "Old headline\n\nOld account of 412 alerts.\n\nKey numbers:\n- alerts: 412\n\nConfidence: medium", model: { id: "writer-1", provider: "test" }, promptSha256: "a".repeat(64), evidenceRefs: [`gfw-${findingId.slice(-1)}`], at: "2026-09-03T07:00:00Z" } as EventInput);
  l.append({ kind: "reviewed", findingId, actor: "model:reviewer-1", decision: "approve", verdict: "publish", tier: 1, at: "2026-09-03T07:05:00Z" } as EventInput);
  const gates = publishGates(l.get(findingId)!, "2026-09-03T07:06:00Z");
  assert.ok(gates.ok, gates.missing.join("; "));
  l.append({ kind: "status_changed", findingId, actor: "model:reviewer-1", from: "confirmed", to: "published", reason: "Approved by an independent review.", gates: gates.gates, at: "2026-09-03T07:06:00Z" } as EventInput);
}

function seeded(): Ledger {
  const l = Ledger.open(mkdtempSync(join(tmpdir(), "earthdeck-corr-")));
  publish(A, l);
  publish(B, l);
  open(C, l); // a candidate
  return l;
}

const narrate = (f: Finding): NarratedBody => ({ actor: "template:forest_loss@1.0", text: `New headline\n\nRebuilt from ${f.evidence.length} readings.`, template: { name: "forest_loss", version: "1.0" }, promptSha256: "b".repeat(64), evidenceRefs: [f.evidence[0]!.id] });
const file = (...corrections: CorrectionsFile["corrections"]): CorrectionsFile => ({ version: 1, corrections });
const REASON = "The alerts were outside the park boundary.";

test("corrections file: shape, full ids, real reasons, neutral reviewer handle", () => {
  assert.equal(parseCorrections({ version: 1, corrections: [{ findingId: A, action: "retract", reason: REASON }] }).corrections.length, 1);
  assert.throws(() => parseCorrections({ version: 1, corrections: [{ findingId: "01a0e6b5-a503", action: "retract", reason: REASON }] }), /full UUID/);
  assert.throws(() => parseCorrections({ version: 1, corrections: [{ findingId: A, action: "delete", reason: REASON }] }), /corrections file/);
  assert.throws(() => parseCorrections({ version: 1, corrections: [{ findingId: A, action: "retract", reason: "wrong" }] }), /reason a reader can understand/);
  assert.throws(() => parseCorrections({ version: 1, corrections: [{ findingId: A, action: "supersede", reason: REASON }] }), /supersededBy/);
  assert.throws(() => parseCorrections({ version: 1, corrections: [{ findingId: A, action: "retract", reason: REASON, note: "x" }] }), /corrections file/);
  assert.throws(() => parseCorrections({ version: 1, corrections: [] }), /corrections file/);
  assert.equal(reviewerActor("audit-2026-12-22"), "reviewer:audit-2026-12-22");
  assert.throws(() => reviewerActor("Jane Doe"), /neutral handle/);
  assert.throws(() => reviewerActor("jane@example.org"), /neutral handle/);
});

test("retract: one signed event with the reason and who decided; nothing deleted; applying twice appends nothing", () => {
  const l = seeded();
  const before = l.size;
  const plan = planCorrections(l, file({ findingId: A, action: "retract", reason: REASON }), { actor: ACTOR });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.items[0]!.events, [{ kind: "retracted", findingId: A, actor: ACTOR, reason: REASON }]);
  assert.equal(l.size, before, "planning appends nothing");
  assert.equal(applyCorrections(l, plan).length, 1);
  const f = l.get(A)!;
  assert.equal(f.status, "retracted");
  assert.equal(f.retracted?.reason, REASON);
  assert.equal(l.eventsOf(A).at(-1)!.actor, ACTOR);
  assert.equal(l.eventsOf(A).length, 6, "every earlier event is still there");
  // Idempotent: the same file again plans no event.
  const again = planCorrections(l, file({ findingId: A, action: "retract", reason: REASON }), { actor: ACTOR });
  assert.equal(again.ok, true);
  assert.deepEqual(again.items[0]!.events, []);
  assert.equal(applyCorrections(l, again).length, 0);
  assert.equal(l.size, before + 1);
  assert.deepEqual(l.verify().problems, []);
});

test("supersede: the old case points at its replacement; old entries (without supersededBy) keep verifying", () => {
  const l = seeded();
  const plan = planCorrections(l, file({ findingId: A, action: "supersede", supersededBy: B, reason: "The source revised this series; a newer case reports the current data." }), { actor: ACTOR });
  assert.equal(plan.ok, true);
  applyCorrections(l, plan);
  assert.equal(l.get(A)!.retracted?.supersededBy, B);
  assert.equal(l.get(A)!.status, "retracted");
  assert.equal(l.get(B)!.status, "published");
  // A plain retraction carries no supersededBy key at all: its bytes are what they always were.
  applyCorrections(l, planCorrections(l, file({ findingId: C, action: "retract", reason: REASON }), { actor: ACTOR }));
  assert.ok(!("supersededBy" in l.eventsOf(C).at(-1)!));
  assert.deepEqual(Ledger.open(l.dir, { createKey: false }).verify().problems, []);
  assert.deepEqual(planCorrections(l, file({ findingId: A, action: "supersede", supersededBy: B, reason: "The source revised this series; a newer case reports the current data." }), { actor: ACTOR }).items[0]!.events, []);
});

test("refusals: unknown id, a forbidden move, a bad replacement, a duplicate — and then nothing at all is appended", () => {
  const l = seeded();
  const before = l.size;
  const refused = (c: CorrectionsFile["corrections"][number]) => planCorrections(l, file(c), { actor: ACTOR, narrate }).refused[0]?.message ?? "";
  assert.match(refused({ findingId: UNKNOWN, action: "retract", reason: REASON }), /no such finding/);
  assert.match(refused({ findingId: A, action: "expire", reason: REASON }), /illegal transition published → expired/);
  assert.match(refused({ findingId: A, action: "supersede", supersededBy: A, reason: REASON }), /superseded by itself/);
  assert.match(refused({ findingId: A, action: "supersede", supersededBy: UNKNOWN, reason: REASON }), /no such finding/);
  assert.match(refused({ findingId: A, action: "supersede", supersededBy: C, reason: REASON }), /is candidate, not a published case/);
  assert.match(refused({ findingId: C, action: "renarrate", reason: REASON }), /only a confirmed or published case/);
  assert.match(planCorrections(l, file({ findingId: A, action: "renarrate", reason: REASON }), { actor: ACTOR }).refused[0]!.message, /needs the template narrator/);
  // The ledger itself refuses a dangling supersededBy, whoever asks.
  assert.throws(() => l.append({ kind: "retracted", findingId: A, actor: ACTOR, reason: REASON, supersededBy: UNKNOWN }), /does not exist/);

  // One bad line refuses the whole file.
  const mixed = planCorrections(l, file({ findingId: A, action: "retract", reason: REASON }, { findingId: UNKNOWN, action: "retract", reason: REASON }, { findingId: A, action: "retract", reason: REASON }), { actor: ACTOR });
  assert.equal(mixed.ok, false);
  assert.deepEqual(mixed.refused.map((r) => r.index), [1, 2]);
  assert.match(mixed.refused[1]!.message, /listed twice/);
  assert.throws(() => applyCorrections(l, mixed), /nothing was appended/);
  assert.equal(l.size, before);

  // A withdrawn case takes no second, different retraction.
  applyCorrections(l, planCorrections(l, file({ findingId: A, action: "retract", reason: REASON }), { actor: ACTOR }));
  assert.match(refused({ findingId: A, action: "retract", reason: "A different reason than the first one." }), /already withdrawn/);
  assert.match(refused({ findingId: A, action: "renarrate", reason: REASON }), /only a confirmed or published case/);
});

test("expire: an unpublished case is closed with the reason, by the reviewer, once", () => {
  const l = seeded();
  const c = file({ findingId: C, action: "expire", reason: "Checked again with the current method: alerts here are no denser than in the surrounding region." });
  const plan = planCorrections(l, c, { actor: ACTOR });
  assert.deepEqual(plan.items[0]!.events, [{ kind: "status_changed", findingId: C, actor: ACTOR, from: "candidate", to: "expired", reason: c.corrections[0]!.reason }]);
  applyCorrections(l, plan);
  assert.equal(l.get(C)!.status, "expired");
  assert.deepEqual(planCorrections(l, c, { actor: ACTOR }).items[0]!.events, []);
  assert.deepEqual(l.verify().problems, []);
});

test("renarrate: hold + new template text; the page keeps the reviewed text until an independent review approves the new one", () => {
  const l = seeded();
  // Evidence that arrived after publication.
  l.append({ kind: "evidence_added", findingId: A, actor: "system:forest_loss@1.0", evidence: [ev("gfw-later", "2026-10-01T00:00:00Z", { alerts: 9, ha: 1 })], at: "2026-10-01T06:00:00Z" });
  const c = file({ findingId: A, action: "renarrate", reason: "The text named the wrong unit." });
  const plan = planCorrections(l, c, { actor: ACTOR, narrate });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.items[0]!.events.map((e) => e.kind), ["reviewed", "narrated"]);
  assert.deepEqual(plan.items[0]!.events[0], { kind: "reviewed", findingId: A, actor: ACTOR, decision: "reject", verdict: "hold", tier: 1, note: "correction: The text named the wrong unit." });
  applyCorrections(l, plan);
  assert.equal(l.get(A)!.status, "published", "a text correction changes no status");
  assert.equal(l.get(A)!.narration!.actor, "template:forest_loss@1.0");

  // Until reviewed: the old, approved text is what is shown, with the correction pending.
  let acct = accountOf(l.eventsOf(A));
  assert.match(acct.narration!.text, /^Old headline/);
  assert.equal(acct.reviewed, true);
  assert.deepEqual(acct.pending && { reason: acct.pending.reason, rewritten: acct.pending.rewritten }, { reason: "The text named the wrong unit.", rewritten: true });
  assert.deepEqual(acct.evidence.map((e) => e.id), ["gfw-a"]);
  assert.deepEqual(acct.since.map((e) => e.id), ["gfw-later"]);
  // The analyst picks exactly this case up for review, ahead of everything else.
  assert.deepEqual(select(l, 5).map((s) => [s.finding.findingId, s.needs]), [[A, "review"]]);
  // Same file again: nothing.
  assert.deepEqual(planCorrections(l, c, { actor: ACTOR, narrate }).items[0]!.events, []);

  // A model that did not write it approves: the new text is now the account, marked as corrected.
  l.append({ kind: "reviewed", findingId: A, actor: "model:reviewer-1", decision: "approve", verdict: "publish", tier: 1 } as EventInput);
  acct = accountOf(l.eventsOf(A));
  assert.match(acct.narration!.text, /^New headline/);
  assert.equal(acct.pending, null);
  assert.equal(acct.corrected?.reason, "The text named the wrong unit.");
  assert.deepEqual(acct.evidence.map((e) => e.id), ["gfw-a", "gfw-later"], "the corrected text was written from everything on record then");
  assert.deepEqual(acct.since, []);
  assert.deepEqual(select(l, 5), []);
  assert.equal(l.get(A)!.status, "published");
  assert.deepEqual(l.verify().problems, []);
});

test("renarrate refuses a rewrite that changes nothing, and a text the checks reject", () => {
  const l = seeded();
  const same = (f: Finding): NarratedBody => ({ actor: f.narration!.actor, text: f.narration!.text, template: { name: "forest_loss", version: "1.0" }, promptSha256: "b".repeat(64), evidenceRefs: [] });
  assert.match(planCorrections(l, file({ findingId: A, action: "renarrate", reason: REASON }), { actor: ACTOR, narrate: same }).refused[0]!.message, /same text/);
  const failing = (): NarratedBody => {
    throw new Error("template narration fails the checks: number 99 is not in the evidence");
  };
  assert.match(planCorrections(l, file({ findingId: A, action: "renarrate", reason: REASON }), { actor: ACTOR, narrate: failing }).refused[0]!.message, /fails the checks/);
  // The real template narrator writes this forest case, and what it writes is a valid `narrated` event.
  const body = templateNarrated(l.get(A)!);
  assert.equal(body.actor, "template:forest_loss@2.0");
  assert.ok(body.text.includes("412") || body.text.includes("38"));
  assert.equal(planCorrections(l, file({ findingId: A, action: "renarrate", reason: REASON }), { actor: ACTOR, narrate: templateNarrated }).ok, true);
});

test("corrections CLI: verifies before and after; a dry run prints exactly the events and appends nothing; then applies; then is a no-op", async () => {
  const l = seeded();
  const path = join(l.dir, "..", `corrections-${Date.now()}.json`);
  writeFileSync(path, JSON.stringify(file({ findingId: A, action: "retract", reason: REASON }, { findingId: C, action: "expire", reason: "Checked again: no longer confirmed by the current method." })));
  const run = async (args: string[]) => {
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    const prevDir = process.env.EARTHDECK_LEDGER_DIR;
    process.env.EARTHDECK_LEDGER_DIR = l.dir;
    process.exitCode = 0;
    (process.stdout as unknown as { write: (s: string) => boolean }).write = (s: string) => (lines.push(s), true);
    try {
      await runCorrectionsCli(args);
    } finally {
      process.stdout.write = write;
      if (prevDir === undefined) delete process.env.EARTHDECK_LEDGER_DIR;
      else process.env.EARTHDECK_LEDGER_DIR = prevDir;
    }
    const code = process.exitCode;
    process.exitCode = 0;
    return { text: lines.join(""), code };
  };
  const entries = () => readFileSync(join(l.dir, "entries.jsonl"), "utf8");
  const before = entries();

  const dry = await run(["apply", path, "--reviewer", "audit-2026-12-22", "--dry-run"]);
  assert.equal(dry.code, 0);
  assert.match(dry.text, /ledger verify \(before\): OK/);
  assert.match(dry.text, /ledger verify \(after\): OK/);
  assert.ok(dry.text.includes(`+ ${JSON.stringify({ kind: "retracted", findingId: A, actor: ACTOR, reason: REASON })}`), "the dry run prints the exact event");
  assert.match(dry.text, /would append 2 event\(s\)/);
  assert.equal(entries(), before, "a dry run appends nothing");

  const real = await run(["apply", path, "--reviewer", "audit-2026-12-22"]);
  assert.equal(real.code, 0);
  assert.match(real.text, /appended 2 event\(s\)/);
  assert.equal(Ledger.open(l.dir, { createKey: false }).get(A)!.status, "retracted");
  const after = entries();
  assert.ok(after.startsWith(before), "history is only ever extended");

  const again = await run(["apply", path, "--reviewer", "audit-2026-12-22"]);
  assert.match(again.text, /appended 0 event\(s\)/);
  assert.equal(entries(), after);

  // An unknown id refuses the whole file with exit 1; usage errors exit 2; a person's name is not a handle.
  writeFileSync(path, JSON.stringify(file({ findingId: B, action: "retract", reason: REASON }, { findingId: UNKNOWN, action: "retract", reason: REASON })));
  const refused = await run(["apply", path, "--reviewer", "audit-2026-12-22"]);
  assert.equal(refused.code, 1);
  assert.match(refused.text, /REFUSED: 1 of 2/);
  assert.equal(entries(), after);
  assert.equal((await run(["apply", path])).code, 2);
  await assert.rejects(run(["apply", path, "--reviewer", "Jane Doe"]), /neutral handle/);

  // `payload` prints what the runner is sent: the file inline, the handle, the job.
  const payload = JSON.parse((await run(["payload", path, "--reviewer", "audit-2026-12-22", "--dry-run"])).text) as Record<string, unknown>;
  assert.deepEqual(Object.keys(payload).sort(), ["corrections", "dryRun", "job", "reviewer"]);
  assert.equal(payload.job, "corrections");
});

test("the shipped corrections file parses, names 12 distinct cases, and reads as plain sentences", () => {
  const shipped = parseCorrections(JSON.parse(readFileSync(new URL("../docs/audits/2026-12-22_corrections.json", import.meta.url), "utf8")));
  assert.equal(shipped.corrections.length, 12);
  assert.equal(new Set(shipped.corrections.map((c) => c.findingId)).size, 12);
  assert.equal(shipped.corrections.filter((c) => c.action === "retract").length, 9);
  assert.equal(shipped.corrections.filter((c) => c.action === "supersede").length, 3);
  for (const c of shipped.corrections) {
    assert.match(c.reason, /^[A-Z].*\.$/, "a sentence");
    assert.ok(!/NDVI|FRP|AOI|tile \d|bbox|\bkt\b/.test(c.reason), `jargon in: ${c.reason}`);
  }
  assert.equal(PUBLISH_POLICY_VERSION, "2026-12-22-published-statistics"); // corrections add no policy
  // The forest recheck's proposals are a second file for review: same shape, no case in both (a second, different withdrawal is refused).
  const proposed = parseCorrections(JSON.parse(readFileSync(new URL("../docs/audits/2026-12-22_forest-recheck.proposed.json", import.meta.url), "utf8")));
  assert.deepEqual([proposed.corrections.filter((c) => c.action === "retract").length, proposed.corrections.filter((c) => c.action === "expire").length], [9, 7]);
  assert.ok(proposed.corrections.every((c) => !shipped.corrections.some((x) => x.findingId === c.findingId)));
});

test("the recheck proposals of 2026-12-22 (fires, flaring, forest candidates) parse, overlap nothing already decided, and read as plain sentences", () => {
  const file = (name: string) => parseCorrections(JSON.parse(readFileSync(new URL(`../docs/audits/${name}`, import.meta.url), "utf8")));
  const decided = new Set(["2026-12-22_corrections.json", "2026-12-22_forest-recheck.proposed.json"].flatMap((n) => file(n).corrections.map((c) => c.findingId)));
  const retract = file("2026-12-22_recheck-fires-flaring.proposed.json").corrections;
  const renarrate = file("2026-12-22_recheck-fires-flaring.renarrate.proposed.json").corrections;
  const expire = file("2026-12-22_forest-candidates.proposed.json").corrections;
  assert.deepEqual([retract.length, renarrate.length, expire.length], [13, 8, 306]);
  assert.ok(retract.every((c) => c.action === "retract") && renarrate.every((c) => c.action === "renarrate") && expire.every((c) => c.action === "expire"));
  const all = [...retract, ...renarrate, ...expire];
  assert.equal(new Set(all.map((c) => c.findingId)).size, all.length, "no case twice");
  assert.ok(all.every((c) => !decided.has(c.findingId)), "no case that an earlier file already decided");
  for (const c of all) {
    assert.match(c.reason, /^[A-Z].*[.”']$/, "a sentence");
    assert.ok(!/NDVI|FRP|AOI|bbox|\bMW\b|\bkt\b/.test(c.reason), `jargon in: ${c.reason}`);
  }
  // Every retraction says which of the two it is, and what still holds.
  for (const c of retract) assert.match(c.reason, /^Checked again on 2026-12-22 .*(headline|standard|not a registered gas flare).* What still holds: /, c.reason);
  // The per-case comparison with the audit covers exactly these cases plus the one left alone.
  const rows = JSON.parse(readFileSync(new URL("../docs/audits/2026-12-22_recheck-fires-flaring.rows.json", import.meta.url), "utf8")) as { cases: { findingId: string; decision: string; audit: string; comparedWithAudit: string }[] };
  assert.deepEqual(rows.cases.filter((c) => c.decision !== "nothing").map((c) => c.findingId).sort(), [...retract, ...renarrate].map((c) => c.findingId).sort());
  assert.ok(rows.cases.every((c) => c.audit && c.comparedWithAudit.length > 20));
});

test("scripts/run-job.sh corrections: the file and the reviewer travel as one payload the runner accepts; no handle, no call", async () => {
  const { spawnSync } = await import("node:child_process");
  const { chmodSync } = await import("node:fs");
  const { parsePayload } = await import("../src/runner/core.js");
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-runjob-"));
  const sent = join(dir, "sent.json");
  // A stand-in `aws`: keeps the payload of `lambda invoke`, answers like the CLI, touches nothing.
  writeFileSync(
    join(dir, "aws"),
    `#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do case "$1" in --payload) cp "\${2#file://}" "${sent}"; shift ;; esac; last=$1; shift; done\ncase "$last" in short) ;; *) echo '{"ok":true}' > "$last"; echo '{"StatusCode":200}' ;; esac\n`,
  );
  chmodSync(join(dir, "aws"), 0o755);
  const run = (...args: string[]) => spawnSync("bash", ["scripts/run-job.sh", ...args], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });

  const file = "docs/audits/2026-12-22_corrections.json";
  const ok = run("corrections", file, "--reviewer", "audit-2026-12", "--dry-run");
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /12 correction\(s\) from docs\/audits\/2026-12-22_corrections\.json, decided by reviewer:audit-2026-12 \(dry run\)/);
  const payload = parsePayload(JSON.parse(readFileSync(sent, "utf8")));
  assert.deepEqual([payload.job, payload.dryRun, payload.reviewer], ["corrections", true, "audit-2026-12"]);
  assert.deepEqual(parseCorrections(payload.corrections), parseCorrections(JSON.parse(readFileSync(file, "utf8"))));

  for (const bad of [["corrections", file], ["corrections", file, "--reviewer", "Jane Doe"], ["corrections", "nope.json", "--reviewer", "audit-2026-12"], ["sweep", "controls", "--reviewer", "audit-2026-12"]]) {
    writeFileSync(sent, "");
    assert.equal(run(...bad).status, 2, bad.join(" "));
    assert.equal(readFileSync(sent, "utf8"), "", "nothing was sent");
  }
});
