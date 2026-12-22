// `earthdeck reproduce <case.json | https://…/api/ledger/<id>.json | findingId> [--json]`
// Re-fetches what a case's evidence cites and reports, per piece of evidence:
// match / drift / not reproducible (no query stored) / could not ask. Works from the case's
// public JSON alone; a bare id is looked up in the local ledger. Reads only.
// Exit codes: 0 everything asked matched (or nothing could be asked) · 1 drift · 2 usage.

import { existsSync, readFileSync } from "node:fs";
import { ledgerDir } from "../config.js";
import { Ledger } from "../ledger/store.js";
import { inProcessToolCall } from "../watch/toolcall.js";
import { OUTCOME_WORDS, parseCase, reproduceCase, storedQuestion } from "./reproduce.js";

const out = (s: string) => process.stdout.write(`${s}\n`);

async function load(arg: string): Promise<unknown> {
  if (/^https?:\/\//.test(arg)) {
    const res = await fetch(arg);
    if (!res.ok) throw new Error(`${arg}: HTTP ${res.status}`);
    return res.json();
  }
  if (existsSync(arg)) return JSON.parse(readFileSync(arg, "utf8"));
  const ledger = Ledger.open(ledgerDir(), { createKey: false });
  const f = ledger.list().find((x) => x.findingId === arg || x.findingId.startsWith(arg));
  if (!f) throw new Error(`${arg}: not a file, not a URL, and no finding with that id in ${ledgerDir()}`);
  return { finding: f };
}

export async function runReproduceCli(args: string[]): Promise<void> {
  const target = args.find((a) => !a.startsWith("--"));
  if (!target) {
    out("usage: earthdeck reproduce <case.json | https://<site>/api/ledger/<id>.json | findingId> [--json]");
    out("       Asks each source again with the exact query the evidence stores and compares the answer with what the case recorded:");
    out("       match · drift (what changed) · not reproducible (no query stored) · could not ask (missing key, source down).");
    process.exitCode = 2;
    return;
  }
  const raw = await load(target);
  // Only start the tool server when some evidence stores a tool query.
  const needsTools = parseCase(raw).items.some((i) => (i.evidence.query ? "tool" in i.evidence.query : storedQuestion(i.evidence) !== null));
  const tools = needsTools ? await inProcessToolCall("earthdeck-reproduce") : null;
  try {
    const r = await reproduceCase(raw, tools ? { call: tools.call } : {});
    if (args.includes("--json")) out(JSON.stringify(r, null, 2));
    else {
      out(`reproduce ${r.findingId}${r.title ? ` — ${r.title}` : ""}`);
      for (const row of r.rows) out(`  ${OUTCOME_WORDS[row.outcome].padEnd(16)} ${row.role}: ${row.evidenceId} (${row.source})${row.asOf ? ` — asked ${row.asOf}` : ""} — ${row.detail}`);
      const n = (o: string) => r.rows.filter((x) => x.outcome === o).length;
      out(`${r.rows.length} piece(s) of evidence: ${n("match")} match · ${n("drift")} drift · ${n("not_reproducible")} not reproducible · ${n("could_not_ask")} could not ask`);
    }
    if (r.rows.some((x) => x.outcome === "drift")) process.exitCode = 1;
  } finally {
    await tools?.close();
  }
}
