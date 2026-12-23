// `analyst --shadow`: the reviewer is measured on real cases and nothing is recorded — no event,
// no journal line, no cap. Same prompt and same fixed rules as a real run. Offline.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REVIEWER_SYSTEM } from "../src/analyst/analyst.js";
import type { Provider } from "../src/analyst/providers.js";
import { runShadow, shadowQueue } from "../src/analyst/shadow.js";
import type { Evidence } from "../src/ledger/schema.js";
import { Ledger } from "../src/ledger/store.js";

const ID = (c: string) => `01923e5a-0000-7000-8000-00000000000${c}`;
const alerts: Evidence = { id: "gfw-1", kind: "alert", source: "gfw-integrated-alerts", datetime: "2026-12-01T00:00:00Z", method: { name: "forest_alerts", version: "1.0" }, summary: "420 alerts (≥ high confidence), 38.2 ha.", values: { alerts: 420, ha: 38.2 } };
const ndvi: Evidence = { id: "s2-1", kind: "scene", source: "sentinel-2-l2a", datetime: "2026-12-10T00:00:00Z", method: { name: "eo_compare", version: "1.0" }, summary: "NDVI changed -0.21; valid pixels 95% / 95%.", values: { deltaNdvi: -0.21, validPctA: 95, validPctB: 95 } };

function open(l: Ledger, findingId: string, o: { version?: string; tags?: string[]; confirm?: boolean } = {}): void {
  const n = findingId.slice(-1);
  const version = o.version ?? "2.0";
  l.append({ kind: "created", findingId, actor: `system:forest_loss@${version}`, rule: { name: "forest_loss", version, params: { days: 90 } }, title: `Forest loss ${n}`, summary: "420 alerts over 38.2 ha.", tier: 1, geometry: { type: "Point", coordinates: [-52, -6.6] }, bbox: [-52.1, -6.7, -52.0, -6.6], aoi: { id: `aoi-${n}`, name: "São Félix do Xingu", tags: o.tags ?? ["amazon"] }, observedAt: alerts.datetime, evidence: [{ ...alerts, id: `gfw-${n}` }], at: `2026-12-0${n === "a" ? 1 : 2}T06:00:00Z` });
  if (o.confirm !== false) l.append({ kind: "confirmed", findingId, actor: `system:forest_loss@${version}`, signal: { ...ndvi, id: `s2-${n}` }, independence: "sensor" });
}

/** Answers by case: the user prompt names the finding. */
function reviewer(answers: Record<string, { verdict: "publish" | "hold" | "reject"; ok?: boolean }>, seen: { system: string; user: string }[] = []): Provider {
  return {
    name: "test",
    model: "claude-haiku-5-5",
    call: async (o) => {
      seen.push({ system: o.system, user: o.user });
      const id = Object.keys(answers).find((k) => o.user.includes(k))!;
      const a = answers[id]!;
      const data = { verdict: a.verdict, reasons: [`says ${a.verdict}`], checks: { evidenceSupportsClaims: a.ok ?? a.verdict === "publish", blindSpotsAcknowledged: a.ok ?? a.verdict === "publish", noIndividualsNamed: true } };
      return { data, text: JSON.stringify(data), model: "claude-haiku-5-5", usage: { input_tokens: 3000, output_tokens: 200 }, costUsd: 0.0004, ms: 1, requestSha256: "a".repeat(64), responseSha256: "b".repeat(64) };
    },
  };
}

test("shadow: verdict before and after the fixed rules, per case; nothing is appended and no file is written", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terrakeep-shadow-"));
  const l = Ledger.open(dir);
  open(l, ID("a"));
  open(l, ID("b"));
  open(l, ID("c"), { tags: ["control"] });
  open(l, ID("d"));
  open(l, ID("e"), { version: "1.0" }); // a superseded rule version: not what a run would take today
  open(l, ID("f"), { confirm: false }); // a candidate: not reviewable
  const before = { size: l.size, files: readdirSync(dir).sort(), entries: readFileSync(join(dir, "entries.jsonl"), "utf8") };

  // Read-only, as on a copy of the production ledger that has no signing key.
  const ro = Ledger.open(dir, { createKey: false });
  assert.deepEqual(shadowQueue(ro, ["confirmed"]).map((f) => f.findingId.slice(-1)).sort(), ["a", "b", "c", "d"]);
  const seen: { system: string; user: string }[] = [];
  const lines: string[] = [];
  const r = await runShadow({
    ledger: ro,
    reviewer: reviewer({ [ID("a")]: { verdict: "publish" }, [ID("b")]: { verdict: "reject" }, [ID("c")]: { verdict: "publish" }, [ID("d")]: { verdict: "publish", ok: false } }, seen),
    log: (s) => lines.push(s),
  });
  const by = Object.fromEntries(r.cases.map((c) => [c.findingId.slice(-1), c]));
  assert.deepEqual([by.a!.verdict, by.a!.enforced, by.a!.outcome], ["publish", "publish", "published"]);
  assert.deepEqual([by.b!.verdict, by.b!.enforced, by.b!.outcome], ["reject", "hold", "held"], "a model's reject holds, it does not close");
  assert.deepEqual([by.c!.verdict, by.c!.enforced, by.c!.outcome, by.c!.control], ["publish", "reject", "false_positive", true], "only a control area closes");
  assert.deepEqual([by.d!.verdict, by.d!.enforced], ["publish", "hold"], "publish against its own checks is held");
  assert.equal(r.costUsd.toFixed(4), "0.0016");
  assert.deepEqual([by.a!.inputTokens, by.a!.outputTokens, by.a!.model], [3000, 200, "claude-haiku-5-5"]);
  assert.match(by.a!.headline, /^Forest loss at São Félix do Xingu/);
  // The reviewer saw what a real run shows it.
  assert.ok(seen.every((s) => s.system === REVIEWER_SYSTEM && s.user.includes("<finding>") && s.user.includes('<narration written_by="template:forest_loss@')));
  assert.match(lines.join("\n"), /verdict reject → hold \(fixed rule\)/);
  assert.match(lines.at(-2)!, /4 cases · would publish 1 · hold 2 · close \(control area\) 1/);
  // Nothing changed on disk.
  assert.deepEqual({ size: Ledger.open(dir, { createKey: false }).size, files: readdirSync(dir).sort(), entries: readFileSync(join(dir, "entries.jsonl"), "utf8") }, before);
});

test("shadow: stops at the spend limit and at --max; chosen ids are taken whatever their status", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terrakeep-shadow-"));
  const l = Ledger.open(dir);
  for (const c of ["a", "b", "c"]) open(l, ID(c));
  l.append({ kind: "status_changed", findingId: ID("c"), actor: "model:claude-haiku-5-5", from: "confirmed", to: "false_positive", reason: "analyst review: forced reject" });
  const all = { [ID("a")]: { verdict: "publish" as const }, [ID("b")]: { verdict: "publish" as const }, [ID("c")]: { verdict: "hold" as const } };
  const capped = await runShadow({ ledger: l, reviewer: reviewer(all), maxUsd: 0.0003 });
  assert.equal(capped.cases.length, 1, "the limit is checked before each call");
  assert.match(capped.stopped!, /spend limit reached/);
  assert.equal((await runShadow({ ledger: l, reviewer: reviewer(all), max: 1 })).cases.length, 1);
  const closed = await runShadow({ ledger: l, reviewer: reviewer(all), ids: [ID("c")] });
  assert.deepEqual(closed.cases.map((c) => [c.status, c.enforced]), [["false_positive", "hold"]]);
  assert.deepEqual((await runShadow({ ledger: l, reviewer: reviewer(all), statuses: ["confirmed", "false_positive"] })).cases.map((c) => c.status), ["confirmed", "confirmed", "false_positive"]);
});
