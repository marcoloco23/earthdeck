// `terrakeep corrections apply <file.json> --reviewer <handle> [--dry-run]` — apply a reviewed
// corrections file to the ledger (src/ledger/corrections.ts; TRUST.md "Correcting a case").
// `terrakeep corrections payload <file.json> --reviewer <handle> [--dry-run]` prints the runner
// payload that applies the same file in production, where only the runner holds the signing key.
//
// The ledger is verified before anything is planned and again after the last append. A dry run
// needs no signing key and prints exactly the events that would be appended.
// Exit codes: 0 done (or nothing to do) · 1 refused / verification failed · 2 usage.

import { readFileSync } from "node:fs";
import { templateNarrated } from "../analyst/analyst.js";
import { ledgerDir } from "../config.js";
import { applyCorrections, parseCorrections, planCorrections, reviewerActor, type CorrectionsPlan } from "../ledger/corrections.js";
import { Ledger } from "../ledger/store.js";
import { emptyProblems } from "../ledger/verify.js";

const out = (s: string) => process.stdout.write(`${s}\n`);

export const CORRECTIONS_USAGE = [
  "usage: terrakeep corrections apply <file.json> --reviewer <handle> [--dry-run]",
  "       terrakeep corrections payload <file.json> --reviewer <handle> [--dry-run]",
  "       <file.json>: { \"version\": 1, \"corrections\": [ { \"findingId\", \"action\", \"reason\" } ] }",
  "       action: retract | supersede (+ supersededBy) | expire | renarrate | reinstate. Nothing is deleted; every event is signed.",
  "       reinstate: reopens a never-published case that a model or a fixed rule closed by mistake; it returns to confirmed and is reviewed again.",
  "       --reviewer: a neutral handle for who decided (e.g. audit-2026-12-22), recorded as the actor reviewer:<handle>.",
  "       --dry-run: print exactly what would be appended; no signing key needed.",
  "       payload: print the JSON to send to the runner (job \"corrections\"), which applies the file in production.",
];

function verified(ledger: Ledger, when: string): boolean {
  const r = ledger.verify();
  const problems = [...r.problems, ...emptyProblems(r)];
  out(`ledger verify (${when}): ${problems.length ? `FAILED — ${problems.slice(0, 5).map((p) => p.message).join("; ")}` : `OK — ${r.size} entries, root ${r.root.slice(0, 16)}…`}`);
  return problems.length === 0;
}

/** One line per event, with everything the event will carry except the ids the ledger assigns. */
export function planLines(plan: CorrectionsPlan): string[] {
  const lines: string[] = [];
  for (const item of plan.items) {
    const c = item.correction;
    lines.push(`• ${c.action} ${c.findingId} [${item.status}] ${item.title}`);
    if (!item.events.length) lines.push("    already applied — nothing to append");
    for (const ev of item.events) lines.push(`    + ${JSON.stringify(ev)}`);
  }
  for (const r of plan.refused) lines.push(`✗ ${r.action} ${r.findingId} (entry ${r.index + 1}): ${r.message}`);
  return lines;
}

export async function runCorrectionsCli(args: string[]): Promise<void> {
  const [sub, file] = args;
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const handle = opt("--reviewer");
  if ((sub !== "apply" && sub !== "payload") || !file || file.startsWith("--") || !handle) {
    for (const l of CORRECTIONS_USAGE) out(l);
    process.exitCode = 2;
    return;
  }
  const dryRun = args.includes("--dry-run");
  const actor = reviewerActor(handle);
  const corrections = parseCorrections(JSON.parse(readFileSync(file, "utf8")));
  if (sub === "payload") {
    out(JSON.stringify({ job: "corrections", reviewer: handle, corrections, ...(dryRun ? { dryRun: true } : {}) }));
    return;
  }

  const dir = ledgerDir();
  const ledger = Ledger.open(dir, { createKey: false });
  out(`terrakeep corrections — ledger ${dir} — ${corrections.corrections.length} correction(s) decided by ${actor}${dryRun ? " — DRY RUN (nothing appended)" : ""}`);
  if (!verified(ledger, "before")) {
    process.exitCode = 1;
    return;
  }
  const plan = planCorrections(ledger, corrections, { actor, narrate: templateNarrated });
  for (const l of planLines(plan)) out(l);
  const events = plan.items.reduce((n, i) => n + i.events.length, 0);
  if (!plan.ok) {
    out(`REFUSED: ${plan.refused.length} of ${corrections.corrections.length} entries cannot be applied — nothing was appended.`);
    process.exitCode = 1;
    return;
  }
  if (dryRun) {
    out(`dry run: would append ${events} event(s) for ${plan.items.filter((i) => i.events.length).length} finding(s); ${plan.items.filter((i) => !i.events.length).length} already applied.`);
    if (!verified(ledger, "after")) process.exitCode = 1;
    return;
  }
  if (events > 0 && ledger.publicKeyBase64 === null) throw new Error("this ledger has no signing key here (EARTHDECK_LEDGER_KEY or <ledger>/ledger.key): corrections are applied by the runner — see `terrakeep corrections payload`");
  const appended = applyCorrections(ledger, plan);
  out(`appended ${appended.length} event(s)${appended.length ? ` (log entries ${appended[0]!.index}–${appended[appended.length - 1]!.index})` : " — the file was already applied"}.`);
  if (!verified(Ledger.open(dir, { createKey: false }), "after")) process.exitCode = 1;
}
