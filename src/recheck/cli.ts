// `earthdeck recheck --published [--confirmed] [--status a,b] [--rule x] [--id prefix]... [--max N]
//                    [--thorough] [--dry-run] [--json] [--emit <file.json>]`
// Re-runs the current rules' confirmation on cases already in the ledger and prints, per case,
// still confirms / no longer confirms (why) / cannot be rechecked (why). It never appends to
// the ledger. `--emit` writes the proposed corrections (retract for public cases, expire for
// unpublished ones) as a corrections file for a person to review; nothing applies it.
// `--dry-run` makes the same data calls but leaves the quota file and the journal untouched.
// Exit codes: 0 done · 2 usage.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ledgerDir } from "../config.js";
import { PUBLIC_STATUSES, STATUSES, type Status } from "../ledger/schema.js";
import { Ledger } from "../ledger/store.js";
import { capsFromEnv, QuotaGovernor } from "../watch/quota.js";
import { RULES } from "../watch/rules/index.js";
import { inProcessToolCall } from "../watch/toolcall.js";
import { generatedListsDir, loadWatchlists, type WatchAoi } from "../watch/watchlist.js";
import { proposedCorrections, recheck, VERDICT_WORDS, type RecheckRow } from "./recheck.js";

const out = (s: string) => process.stdout.write(`${s}\n`);

export const RECHECK_USAGE = [
  "usage: earthdeck recheck --published [--confirmed] [--status candidate,…] [--rule <name>] [--id <prefix>]... [--max N]",
  "                         [--thorough] [--dry-run] [--json] [--emit <corrections.json>] [--watchlist <file|dir>]...",
  "                         [--max-calls N] [--after <findingId>] [--around-km N]",
  "       Re-runs the CURRENT rule's confirmation for cases already in the ledger, at their original observation window,",
  "       and reports per case: still confirms / no longer confirms (why) / cannot be rechecked (why). Appends nothing.",
  "       --published: public cases that are not withdrawn.  --confirmed: confirmed, unpublished.  --status: any statuses.",
  "       A rule whose first test can be asked about a past day is judged from that test on, on the case's own day; for the",
  "       others only the second check is run again. A source that cannot answer for that day: cannot be rechecked.",
  "       --thorough: rules evaluate every check even after one failed (more data calls, fuller reasons).",
  "       --max-calls: at most N data calls in this run; cases that need none are still judged. --after <id>: resume behind that case.",
  "       --around-km: ask about a box N km around the case's own point (an older case may cover a whole watch area,",
  "                    where today's rule can answer about another source).",
  "       --emit: write the proposed corrections (retract for public cases, expire for unpublished) for review; see `earthdeck corrections`.",
  "       --dry-run: same data calls, but the quota file and journal are left untouched.",
];

/** A markdown table of the result — what a person reads. */
export function recheckTable(rows: readonly RecheckRow[]): string[] {
  const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ");
  return [
    "| case | status | place | watch area | observed | result | why |",
    "|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.findingId.slice(0, 13)} | ${r.status} | ${cell(r.place)} | ${r.aoiId ?? "—"} | ${r.observedAt.slice(0, 10)} | ${VERDICT_WORDS[r.verdict]} | ${cell(r.why)} |`),
  ];
}

export async function runRecheckCli(args: string[]): Promise<void> {
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const statuses = new Set<Status>();
  if (args.includes("--published")) for (const s of PUBLIC_STATUSES) if (s !== "retracted") statuses.add(s);
  if (args.includes("--confirmed")) statuses.add("confirmed");
  for (const s of (opt("--status") ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    if (!(STATUSES as readonly string[]).includes(s)) throw new Error(`--status: unknown status "${s}" (one of ${STATUSES.join(", ")})`);
    statuses.add(s as Status);
  }
  if (!statuses.size) {
    for (const l of RECHECK_USAGE) out(l);
    process.exitCode = 2;
    return;
  }
  const max = opt("--max") ? Number(opt("--max")) : undefined;
  if (max !== undefined && (!Number.isInteger(max) || max < 1)) throw new Error("--max must be a positive integer");
  const dryRun = args.includes("--dry-run");
  const json = args.includes("--json");
  const dir = ledgerDir();
  const ledger = Ledger.open(dir, { createKey: false });
  // A dry run counts its calls in memory only; otherwise they count against today's caps like a sweep's.
  const quota = new QuotaGovernor(dryRun ? null : join(dir, "watch"), capsFromEnv());
  // Today's params per watch area: the watchlists a sweep would use (--watchlist, else ./watchlists and the generated lists in force).
  const wlPaths = args.flatMap((a, i) => (a === "--watchlist" && args[i + 1] ? [args[i + 1]!] : []));
  if (!wlPaths.length) for (const p of ["watchlists", generatedListsDir(dir)]) if (existsSync(p)) wlPaths.push(p);
  const today = new Map<string, WatchAoi>();
  for (const wl of wlPaths.flatMap((p) => loadWatchlists(p))) for (const aoi of wl.aois) today.set(aoi.id, aoi);
  const maxCalls = opt("--max-calls") ? Number(opt("--max-calls")) : undefined;
  if (maxCalls !== undefined && (!Number.isInteger(maxCalls) || maxCalls < 0)) throw new Error("--max-calls must be a whole number");
  const aroundKm = opt("--around-km") ? Number(opt("--around-km")) : undefined;
  if (aroundKm !== undefined && !(aroundKm > 0 && aroundKm <= 100)) throw new Error("--around-km must be between 0 and 100");
  let stopped: { notReached: number; last?: string } | undefined;
  const tools = await inProcessToolCall("earthdeck-recheck");
  const now = new Date().toISOString();
  const log = json ? () => {} : out;
  log(`earthdeck recheck — ledger ${dir} — statuses ${[...statuses].join(", ")}${opt("--rule") ? ` — rule ${opt("--rule")}` : ""}${dryRun ? " — DRY RUN" : ""} — nothing is appended`);
  let rows: RecheckRow[];
  try {
    rows = await recheck({
      ledger,
      rules: RULES,
      call: quota.wrap(tools.call),
      now,
      statuses: [...statuses],
      rule: opt("--rule"),
      ids: args.flatMap((a, i) => (a === "--id" && args[i + 1] ? [args[i + 1]!] : [])),
      max,
      thorough: args.includes("--thorough"),
      aoiFor: (aoiId) => today.get(aoiId),
      maxCalls,
      aroundKm,
      after: opt("--after"),
      stopped: (info) => void (stopped = info),
      delayMs: opt("--delay-ms") ? Number(opt("--delay-ms")) : 500,
      log,
    });
  } finally {
    await tools.close();
  }
  const count = (v: RecheckRow["verdict"]) => rows.filter((r) => r.verdict === v).length;
  const proposed = proposedCorrections(rows, `earthdeck recheck ${now.slice(0, 10)}${opt("--rule") ? ` --rule ${opt("--rule")}` : ""}: cases the current confirmation no longer confirms. Review before applying.`);
  if (json) out(JSON.stringify({ at: now, rows, proposed, ...(stopped ? { budgetSpent: { maxCalls, notRechecked: stopped.notReached, resumeAfter: stopped.last ?? null } } : {}) }, null, 2));
  else {
    out("");
    for (const l of recheckTable(rows)) out(l);
    out("");
    const stored = rows.filter((r) => r.params !== "watchlist").length;
    if (stored) out(`${stored} case(s) are on watch areas that are no longer in the watchlists: judged on the box stored in the case, with the case's own params (same rule version) or today's defaults (an earlier version).`);
    const second = rows.filter((r) => r.ran === "confirm").length;
    if (second) out(`${second} case(s): only the second check was run again — that rule's first test cannot be asked about a past day.`);
    out(`${rows.length} case(s): ${count("confirms")} still confirm · ${count("no_longer_confirms")} no longer confirm · ${count("cannot_recheck")} cannot be rechecked — data calls: gee ${quota.used("gee")}, cdse ${quota.used("cdse")}, gfw ${quota.used("gfw")}, firms ${quota.used("firms")}`);
  }
  if (stopped) log(`the budget of ${maxCalls} data call(s) ran out: ${stopped.notReached} case(s) were not rechecked. Resume on a later day with the same options${stopped.last ? ` and --after ${stopped.last}` : ""}.`);
  const emit = opt("--emit");
  if (emit) {
    if (proposed) writeFileSync(emit, `${JSON.stringify(proposed, null, 2)}\n`);
    log(proposed ? `wrote ${proposed.corrections.length} proposed correction(s) to ${emit} — review, then: earthdeck corrections apply ${emit} --reviewer <handle> --dry-run` : "no corrections to propose — nothing written");
  }
}
