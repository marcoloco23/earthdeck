// `terrakeep backtest --event <file.json> | --all` — would we have caught it? Replays the
// production rules over documented past events with the clock set to the past, and writes a
// report per event plus a summary (JSON + Markdown). See backtest/README.md.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { dashboardUrl } from "../config.js";
import { RULES } from "../watch/rules/index.js";
import { inProcessToolCall } from "../watch/toolcall.js";
import { eventAoi, loadEvent, loadEvents, type BacktestEvent } from "./event.js";
import { GuardedFetch } from "./fetch.js";
import { DENIABLE, replayEvent, type EventResult } from "./replay.js";
import { writeEventResult, writeSummary } from "./report.js";
import type { Provider } from "./sources.js";

const out = (s: string) => process.stdout.write(`${s}\n`);

const USAGE = [
  "usage: terrakeep backtest --event <file.json> [--event <file.json>]... | --all",
  "         [--events-dir backtest/events] [--out backtest/results] [--cache <dir>] [--offline]",
  "         [--max-calls firms=600,gfw=150,gee=40] [--deny cdse,gee] [--full-window] [--verbose]",
  "  Replays the real rules with the clock set to past dates over documented events, against a",
  "  scratch ledger. Responses are cached (default ~/.cache/earthdeck/backtest, or",
  "  EARTHDECK_BACKTEST_CACHE); --offline fails on any request the cache cannot answer.",
].join("\n");

/** Where fetched historical responses are kept (outside the repository). */
export function defaultCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.EARTHDECK_BACKTEST_CACHE ?? join(env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "earthdeck", "backtest");
}

/** `firms=600,gfw=150` → { firms: 600, gfw: 150 }. */
export function parseMaxCalls(s: string | undefined): Partial<Record<Provider, number>> {
  const o: Partial<Record<Provider, number>> = {};
  for (const part of (s ?? "").split(",").filter(Boolean)) {
    const [k, v] = part.split("=");
    const n = Number(v);
    if (!k || !Number.isInteger(n) || n < 0) throw new Error(`--max-calls: expected provider=N, got "${part}"`);
    o[k as Provider] = n;
  }
  return o;
}

export async function runBacktestCli(args: string[]): Promise<void> {
  const flag = (name: string) => args.includes(name);
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const files = args.flatMap((a, i) => (a === "--event" && args[i + 1] ? [args[i + 1]!] : []));
  const eventsDir = opt("--events-dir") ?? "backtest/events";
  if ((!files.length && !flag("--all")) || flag("--help")) {
    out(USAGE);
    process.exitCode = flag("--help") ? 0 : 2;
    return;
  }
  const events: BacktestEvent[] = flag("--all") ? loadEvents(eventsDir) : files.map((f) => loadEvent(existsSync(f) ? f : join(eventsDir, f)));
  const outDir = opt("--out") ?? "backtest/results";
  const offline = flag("--offline");
  const deny = (opt("--deny") ?? "").split(",").filter(Boolean);
  for (const d of deny) if (!(DENIABLE as readonly string[]).includes(d)) throw new Error(`--deny: unknown provider "${d}" (know ${DENIABLE.join(", ")})`);
  const verbose = flag("--verbose");

  const net = new GuardedFetch({ cacheDir: opt("--cache") ?? defaultCacheDir(), offline, maxCalls: parseMaxCalls(opt("--max-calls")), dashboardUrl: dashboardUrl() });
  const tools = await inProcessToolCall("terrakeep-backtest");
  net.install();
  const versions = Object.fromEntries([...RULES.values()].map((r) => [r.name, r.version]));
  const results: EventResult[] = [];
  try {
    for (const e of events) {
      out(`▶ ${e.id} — ${e.title} (${e.window.from} … ${e.window.to}, every ${e.window.stepHours} h)`);
      const r = await replayEvent(e, eventAoi(e), { rules: RULES, call: tools.call, net, deny: deny as (typeof DENIABLE)[number][], fullWindow: flag("--full-window"), log: verbose ? (l) => out(`    ${l}`) : undefined });
      results.push(r);
      writeEventResult(outDir, r);
      const calls = Object.entries(r.apiCalls).map(([p, c]) => `${p} ${c.network}+${c.cached}c`).join(" ");
      out(`  ${r.outcome}${r.firstOpened ? ` · opened ${r.firstOpened}` : ""}${r.firstConfirmed ? ` · confirmed ${r.firstConfirmed}` : ""} · ${r.sweeps.run}/${r.sweeps.planned} sweeps · ${calls || "no requests"}`);
      for (const x of r.notBacktestable) out(`  ⚠ not backtestable — ${x.source}: ${x.reason}`);
      if (net.budgetSpent) {
        out(`✗ call budget for ${net.budgetSpent} is spent — stopping; events not listed above were not run`);
        break;
      }
    }
  } finally {
    net.uninstall();
    await tools.close();
  }
  const s = writeSummary(outDir, versions);
  const d = s.totals.shouldDetect;
  const q = s.totals.shouldNotDetect;
  out("");
  out(`events: ${d.caught}/${d.total} caught, ${d.openedNotConfirmed} opened only, ${d.missed} missed, ${d.notJudged} not judged · controls: ${q.quiet}/${q.total} quiet, ${q.falseCandidates} false candidates, ${q.falseConfirmations} false confirmations, ${q.notJudged} not judged`);
  out(`requests this run: ${Object.entries(net.snapshot()).map(([p, c]) => `${p} ${c!.network} sent, ${c!.cached} from cache`).join(" · ") || "none"}`);
  out(`wrote ${join(outDir, "summary.md")} and ${results.length} event file(s)`);
  if (offline && net.offlineMisses > 0) {
    out(`✗ offline: ${net.offlineMisses} request(s) had no cached response — the results above are incomplete`);
    process.exitCode = 1;
  }
}
