// `terrakeep accountability …`: the owner's side of the flaring record (docs/accountability.md).
//
//   attribute                          what the operator records say about every flaring case (printed; private)
//   notices [--out <dir>]              notice drafts for published cases whose operator has not been told (files; private)
//   record <file.json> --reviewer <handle> --second <identity> [--dry-run]
//                                      write what happened into the ledger: a notice that was sent, a reply, silence
//
// Nothing here sends anything, and nothing here writes to the public site. `record` is the only command that
// appends to the ledger, and it refuses to name an operator that was told less than 72 hours ago.
// Exit codes: 0 done · 1 refused / verification failed · 2 usage.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ledgerDir } from "../config.js";
import { reviewerActor } from "../ledger/corrections.js";
import { Ledger } from "../ledger/store.js";
import { emptyProblems } from "../ledger/verify.js";
import { noticeDraft } from "./notice.js";
import { operatorRegistry } from "./operators.js";
import { applyRecord, commitmentsFor, isSiteCase, onLedger, parseRecordFile, planRecord, proposeAttribution } from "./record.js";

const out = (s: string): void => void process.stdout.write(`${s}\n`);

export const ACCOUNTABILITY_USAGE = [
  "usage: terrakeep accountability attribute [--json]",
  "       terrakeep accountability notices [--out <dir>] [--base-url https://…]",
  "       terrakeep accountability record <file.json> --reviewer <handle> --second <reviewer:handle | model:id> [--dry-run]",
  "       attribute: what the pinned operator records say about every flaring case. Printed, never published.",
  "       notices: one plain-text draft per published case whose operator a record names and who has not been told. Nothing is sent.",
  "       record: { \"version\": 1, \"notices\": [ { findingId, sentAt, channelKind, noticeSha256 } ], \"replies\": [ { findingId, receivedAt, text } ] }",
  "               names an operator in the ledger no earlier than 72 h after its notice; --dry-run prints the events and needs no key.",
];

function verified(ledger: Ledger, when: string): boolean {
  const r = ledger.verify();
  const problems = [...r.problems, ...emptyProblems(r)];
  out(`ledger verify (${when}): ${problems.length ? `FAILED: ${problems.slice(0, 5).map((p) => p.message).join("; ")}` : `OK, ${r.size} entries, root ${r.root.slice(0, 16)}…`}`);
  return problems.length === 0;
}

export async function runAccountabilityCli(args: string[]): Promise<void> {
  const [sub] = args;
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const usage = () => {
    for (const l of ACCOUNTABILITY_USAGE) out(l);
    process.exitCode = 2;
  };
  if (sub !== "attribute" && sub !== "notices" && sub !== "record") return usage();
  const dir = ledgerDir();
  const ledger = Ledger.open(dir, { createKey: false });
  const registry = operatorRegistry(join(dir, "registry"));
  const flaring = ledger.list().filter((f) => f.rule.name === "flaring");

  if (sub === "attribute") {
    const rows = flaring.flatMap((f) => {
      const a = proposeAttribution(f, registry);
      return a ? [{ findingId: f.findingId, rule: `${f.rule.name}@${f.rule.version}`, status: f.status, place: f.aoi?.name ?? f.title, ...a, commitments: commitmentsFor(f, a.confidence === "record" ? a.operator : undefined).map((c) => `${c.by}: ${c.endorser}`) }] : [];
    });
    if (args.includes("--json")) return out(JSON.stringify(rows, null, 1));
    const n = (c: string) => rows.filter((r) => r.confidence === c).length;
    out(`${rows.length} flaring case(s): record ${n("record")} · likely ${n("likely")} · unknown ${n("unknown")}   (private: nothing here is published)`);
    for (const r of rows) out(`${r.findingId.slice(0, 8)} ${r.status.padEnd(14)} ${r.confidence.padEnd(7)} ${(r.operator ?? "not attributed").padEnd(28)} ${r.place.slice(0, 48)}${r.reason ? `  [${r.reason}]` : ""}`);
    return;
  }

  if (sub === "notices") {
    const to = resolve(opt("--out") ?? join(dirname(resolve(dir)), "accountability", "notices"));
    mkdirSync(to, { recursive: true });
    const index: { findingId: string; operator: string; file: string; noticeSha256: string }[] = [];
    for (const f of flaring) {
      if (f.status !== "published" || !isSiteCase(f) || onLedger(f) || f.notifications.length) continue;
      const a = proposeAttribution(f, registry);
      if (a?.confidence !== "record") continue;
      const d = noticeDraft(f, a, commitmentsFor(f, a.operator), opt("--base-url"));
      writeFileSync(join(to, `${f.findingId}.txt`), d.text);
      index.push({ findingId: f.findingId, operator: d.operator, file: `${f.findingId}.txt`, noticeSha256: d.sha256 });
    }
    writeFileSync(join(to, "index.json"), `${JSON.stringify({ note: "Drafts. Nothing was sent. Check each operator against a third source before sending (docs/accountability.md).", drafts: index }, null, 1)}\n`);
    out(`${index.length} notice draft(s) written to ${to} (private folder; nothing was sent)`);
    return;
  }

  const file = args[1];
  const handle = opt("--reviewer");
  const second = opt("--second");
  if (!file || file.startsWith("--") || !handle || !second) return usage();
  const dryRun = args.includes("--dry-run");
  const actor = reviewerActor(handle);
  const record = parseRecordFile(JSON.parse(readFileSync(file, "utf8")));
  out(`terrakeep accountability record: ledger ${dir}, decided by ${actor}, attribution also checked by ${second}${dryRun ? " (DRY RUN, nothing appended)" : ""}`);
  if (!verified(ledger, "before")) {
    process.exitCode = 1;
    return;
  }
  const plan = planRecord(ledger, record, { actor, reviewers: [actor, second], registry, now: new Date() });
  for (const item of plan.items) {
    out(`• ${item.what} ${item.findingId} ${item.title}`);
    if (!item.events.length) out("    already applied: nothing to append");
    for (const ev of item.events) out(`    + ${JSON.stringify(ev)}`);
  }
  for (const r of plan.refused) out(`✗ ${r.what} ${r.findingId}: ${r.message}`);
  const events = plan.items.reduce((n, i) => n + i.events.length, 0);
  if (!plan.ok) {
    out(`REFUSED: ${plan.refused.length} entr${plan.refused.length === 1 ? "y" : "ies"} cannot be applied; nothing was appended.`);
    process.exitCode = 1;
    return;
  }
  if (dryRun) return out(`dry run: would append ${events} event(s).`);
  if (events > 0 && ledger.publicKeyBase64 === null) throw new Error("this ledger has no signing key here (EARTHDECK_LEDGER_KEY or <ledger>/ledger.key)");
  const appended = applyRecord(ledger, plan);
  out(`appended ${appended.length} event(s).`);
  if (!verified(Ledger.open(dir, { createKey: false }), "after")) process.exitCode = 1;
}
