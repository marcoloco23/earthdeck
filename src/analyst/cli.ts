// `earthdeck analyst --once` — narrate, review and (when the gates pass) publish confirmed
// findings. Like `watch`, there is no loop: schedule `--once` after each sweep.
// Exit codes: 0 done · 1 one or more cases failed on their own · 2 usage ·
// 3 the model provider failed (bad key, no credit, quota spent, outage) and the run stopped.

import { dirname, join, resolve } from "node:path";
import { anthropicApiKey, ledgerDir } from "../config.js";
import { OverviewError } from "../errors.js";
import { Ledger } from "../ledger/store.js";
import { Journal } from "../watch/journal.js";
import { capsFromEnv, QuotaGovernor } from "../watch/quota.js";
import { runAnalyst } from "./analyst.js";
import { anthropicProvider, DEFAULT_MODEL_NARRATOR, DEFAULT_REVIEWER, REVIEW_PROVIDERS, reviewProvider } from "./providers.js";
import { fetchIndicatorInputs } from "./situation.js";
import { TEMPLATE_VERSION } from "./template.js";

const out = (s: string) => process.stdout.write(`${s}\n`);

export async function runAnalystCli(args: string[]): Promise<void> {
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (!args.includes("--once")) {
    out("usage: earthdeck analyst --once [--max N] [--dry-run] [--model-reviewer id] [--model-narrator id] [--replies dir]");
    out("                                [--no-situation | --situation-only] [--situation-model]");
    out(`       Narrates confirmed findings with the fixed templates (v${TEMPLATE_VERSION}: no model, no cost), has a model review each one,`);
    out("       and publishes those that pass the gates.");
    out(`       Reviewer: EARTHDECK_REVIEW_PROVIDER = ${Object.keys(REVIEW_PROVIDERS).join(" | ")} (default anthropic, ${DEFAULT_REVIEWER}); the key is read from`);
    out(`       ${Object.values(REVIEW_PROVIDERS).map((p) => p.key).join(" / ")}. --model-reviewer or EARTHDECK_REVIEW_MODEL picks the model.`);
    out(`       --model-narrator id (or EARTHDECK_NARRATOR_MODEL): a Claude model writes the narration instead of the template (e.g. ${DEFAULT_MODEL_NARRATOR}).`);
    out("       Situation: after the cases, the daily briefing is written to <ledger>/situation/<date>.json — level and text by fixed rules.");
    out("       --situation-model (or EARTHDECK_SITUATION_MODEL=1): a Claude model writes the text instead, at most once per UTC day.");
    out("       --replies: the reply wall mirror (inbox/ public/ rejected/); default <ledger>/../replies. Up to 50 inbox replies");
    out("       per run are screened by the reviewer model, inside the same daily $ budget.");
    out("       --max defaults to EARTHDECK_MAX_ANALYST_CASES (10), which is also the per-UTC-day case cap (failed attempts do not count);");
    out("       the run stops once today's API spend reaches EARTHDECK_MAX_ANALYST_USD (3).");
    out("       --dry-run with the template narrator calls no model at all.");
    process.exitCode = 2;
    return;
  }
  const caps = capsFromEnv();
  const max = opt("--max") ? Number(opt("--max")) : caps.analystCases;
  // 0 is the paused state (AnalystCasesPerDay=0): no case is taken up, replies and the briefing still run.
  if (!Number.isInteger(max) || max < 0) throw new Error("--max must be a whole number, 0 or more");
  const dryRun = args.includes("--dry-run");
  const dir = ledgerDir();
  const ledger = Ledger.open(dir, { createKey: !dryRun });
  const journal = new Journal(join(dir, "watch"));
  const quota = new QuotaGovernor(journal.dir, caps);
  const repliesDir = opt("--replies") ?? process.env.EARTHDECK_REPLIES_DIR ?? join(dirname(resolve(dir)), "replies");
  out(`earthdeck analyst — ledger ${dir}${dryRun ? " — DRY RUN (nothing appended)" : ""}`);
  let r: Awaited<ReturnType<typeof runAnalyst>>;
  try {
    const situationModel = args.includes("--situation-model") || /^(1|true)$/i.test(process.env.EARTHDECK_SITUATION_MODEL ?? "");
    const situation = args.includes("--no-situation")
      ? undefined
      : { ledgerDir: dir, only: args.includes("--situation-only"), indicators: () => fetchIndicatorInputs(join(dirname(resolve(dir)), "pulse.json"), 45_000, out) };
    // A model writes only when asked to (narration and/or briefing); the writer is always a Claude model.
    const narratorModel = opt("--model-narrator") ?? process.env.EARTHDECK_NARRATOR_MODEL;
    const writerModel = narratorModel ?? (situationModel && situation ? DEFAULT_MODEL_NARRATOR : undefined);
    const key = anthropicApiKey();
    if (writerModel && !key) throw new OverviewError("ANTHROPIC_API_KEY is not set — a model narrator or model briefing needs it (nothing was changed)");
    const writer = writerModel ? anthropicProvider(key!, writerModel) : undefined;
    r = await runAnalyst({
      ledger,
      journal,
      reviewer: reviewProvider(process.env, opt("--model-reviewer")),
      narrator: narratorModel ? writer : undefined,
      max,
      dryRun,
      quota,
      repliesDir: args.includes("--situation-only") ? undefined : repliesDir,
      situation: situation && { ...situation, briefer: situationModel ? writer : undefined },
      log: out,
    });
  } catch (err) {
    if (!(err instanceof OverviewError)) throw err;
    process.stderr.write(`earthdeck analyst: ${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  out("");
  out(`analyst ${r.runId}: ${r.selected} selected · ${r.narrated.length} narrated · ${r.published.length} published · ${r.held.length} held · ${r.rejected.length} rejected · ${r.errors.length} errors${r.stopped ? ` · STOPPED ${r.stopped.reason}` : ""} · ${r.calls} API calls ≈ $${r.costUsd.toFixed(4)} · today $${quota.analystUsd().toFixed(4)} of $${caps.analystUsd}${r.replies ? ` · replies ${r.replies.accepted} accepted / ${r.replies.rejected} rejected / ${r.replies.left} waiting` : ""}`);
  if (r.situation) out(`situation: ${r.situation.level} (${r.situation.source}${r.situation.skipped ? ", unchanged" : ""}) — ${r.situation.headline}`);
  if (r.errors.length) process.exitCode = 1;
  if (r.stopped) process.exitCode = 3;
}
