// The backtest report: one JSON file per event (what a public "would we have caught it" page
// renders) plus a summary across events, as JSON and as Markdown a person can read.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CallCount } from "./fetch.js";
import type { EventResult, Outcome } from "./replay.js";

export const REPORT_SCHEMA = "terrakeep-backtest/1";

export interface BacktestSummary {
  schema: typeof REPORT_SCHEMA;
  generatedAt: string;
  /** Rule versions the results were produced with. */
  rules: Record<string, string>;
  totals: {
    events: number;
    shouldDetect: { total: number; caught: number; openedNotConfirmed: number; missed: number; notJudged: number };
    shouldNotDetect: { total: number; quiet: number; falseCandidates: number; falseConfirmations: number; notJudged: number };
    apiCalls: Record<string, CallCount>;
  };
  notBacktestable: { source: string; reason: string; events: string[] }[];
  events: EventResult[];
}

export function summarize(events: EventResult[], rules: Record<string, string>, generatedAt = new Date().toISOString()): BacktestSummary {
  const want = (e: EventResult) => e.expected === "should_detect";
  const n = (xs: EventResult[], ...o: Outcome[]) => xs.filter((e) => o.includes(e.outcome)).length;
  const detect = events.filter(want);
  const quiet = events.filter((e) => !want(e));
  const apiCalls: Record<string, CallCount> = {};
  for (const e of events)
    for (const [p, c] of Object.entries(e.apiCalls)) {
      const t = (apiCalls[p] ??= { network: 0, cached: 0, distinct: 0 });
      t.network += c.network;
      t.cached += c.cached;
      t.distinct += c.distinct ?? c.network;
    }
  const nb = new Map<string, { source: string; reason: string; events: string[] }>();
  for (const e of events)
    for (const x of e.notBacktestable) {
      const k = `${x.source}\n${x.reason}`;
      const row = nb.get(k) ?? { ...x, events: [] };
      row.events.push(e.id);
      nb.set(k, row);
    }
  const sorted = [...events].sort((a, b) => Number(!want(a)) - Number(!want(b)) || a.window.from.localeCompare(b.window.from) || a.id.localeCompare(b.id));
  return {
    schema: REPORT_SCHEMA,
    generatedAt,
    rules,
    totals: {
      events: events.length,
      shouldDetect: { total: detect.length, caught: n(detect, "caught"), openedNotConfirmed: n(detect, "opened_not_confirmed"), missed: n(detect, "missed"), notJudged: n(detect, "not_run", "not_backtestable", "incomplete") },
      shouldNotDetect: { total: quiet.length, quiet: n(quiet, "quiet"), falseCandidates: n(quiet, "false_candidate"), falseConfirmations: n(quiet, "false_confirmation"), notJudged: n(quiet, "not_run", "not_backtestable", "incomplete") },
      apiCalls,
    },
    notBacktestable: [...nb.values()].sort((a, b) => a.source.localeCompare(b.source)),
    events: sorted,
  };
}

const OUTCOME: Record<Outcome, string> = {
  caught: "caught",
  opened_not_confirmed: "opened, never confirmed",
  missed: "MISSED",
  quiet: "quiet (correct)",
  false_candidate: "false candidate",
  false_confirmation: "FALSE CONFIRMATION",
  not_run: "not run",
  not_backtestable: "not backtestable",
  incomplete: "incomplete",
};

const lag = (v: number | null): string => (v === null ? "–" : v > 0 ? `+${v}` : String(v));
const cell = (s: string | null | undefined): string => (s ?? "–").replace(/\|/g, "\\|").replace(/\s+/g, " ");
const calls = (c: Record<string, CallCount>): string =>
  Object.entries(c)
    .map(([p, v]) => [p, v.distinct ?? v.network] as const)
    .filter(([p, n]) => p !== "auth" && n > 0) // 0: an earlier event of the same run already asked for it
    .map(([p, n]) => `${p} ${n}`)
    .join(", ") || "–";

export function renderMarkdown(s: BacktestSummary): string {
  const L: string[] = [];
  const d = s.totals.shouldDetect;
  const q = s.totals.shouldNotDetect;
  L.push("# Would we have caught it? Backtest results", "");
  L.push(`Generated ${s.generatedAt.slice(0, 16).replace("T", " ")} UTC by \`earthdeck backtest\`. Each event below was replayed day by day through the production rules with the clock set to the past; no data from after each simulated day was used. How to read and re-run this: [README](../README.md).`, "");
  L.push(`- **Documented events (${d.total}):** ${d.caught} caught (opened and confirmed by a second signal), ${d.openedNotConfirmed} opened but never confirmed, ${d.missed} missed, ${d.notJudged} could not be judged.`);
  L.push(`- **Controls and known non-events (${q.total}):** ${q.quiet} stayed quiet, ${q.falseCandidates} opened a false candidate, ${q.falseConfirmations} confirmed a false case, ${q.notJudged} could not be judged.`);
  L.push(`- **API requests needed** (distinct requests, i.e. what a run with an empty cache sends; a re-run answers them from the cache): ${calls(s.totals.apiCalls)}.`, "");
  L.push("Lag is in days, counted from the documented start of the event and from the day it was widely reported, to the simulated day our sweep acted (negative = before). “Opened” is a candidate; “confirmed” is what could have been published.", "");

  const table = (rows: EventResult[], controls: boolean) => {
    L.push(
      controls
        ? "| Place and period | Rule(s) | Result | First false case | Confirmed | Second signal | API requests |"
        : "| Event | Rule(s) | Result | Opened | Confirmed | Opened: lag vs start / vs reported | Confirmed: lag vs start / vs reported | Second signal | API requests |",
    );
    L.push(controls ? "|---|---|---|---|---|---|---|" : "|---|---|---|---|---|---|---|---|---|");
    for (const e of rows) {
      const rules = e.rules.map((r) => `${r.rule}@${r.version ?? "?"}`).join(", ");
      const sig = e.secondSignal ? `${e.secondSignal.independence}: ${e.secondSignal.source}` : "–";
      const name = `${cell(e.title)} (${e.window.from} … ${e.window.to})`;
      L.push(
        controls
          ? `| ${name} | ${rules} | ${OUTCOME[e.outcome]} | ${cell(e.firstOpened)} | ${cell(e.firstConfirmed)} | ${cell(sig)} | ${calls(e.apiCalls)} |`
          : `| ${name} | ${rules} | ${OUTCOME[e.outcome]} | ${cell(e.firstOpened)} | ${cell(e.firstConfirmed)} | ${lag(e.lagDays.openedVsOnset)} / ${lag(e.lagDays.openedVsReported)} | ${lag(e.lagDays.confirmedVsOnset)} / ${lag(e.lagDays.confirmedVsReported)} | ${cell(sig)} | ${calls(e.apiCalls)} |`,
      );
    }
    L.push("");
  };
  const detect = s.events.filter((e) => e.expected === "should_detect");
  const quiet = s.events.filter((e) => e.expected === "should_not_detect");
  if (detect.length) {
    L.push("## Documented events", "");
    table(detect, false);
  }
  if (quiet.length) {
    L.push("## Controls and known non-events (nothing should be confirmed)", "");
    table(quiet, true);
  }

  L.push("## Per event", "");
  for (const e of s.events) {
    L.push(`### ${e.title}`, "");
    L.push(`\`${e.id}\` · ${e.place.name} · box ${JSON.stringify(e.place.bbox)} · replayed ${e.window.from} … ${e.window.to} every ${e.window.stepHours} h (${e.sweeps.run} of ${e.sweeps.planned} sweeps${e.sweeps.stoppedEarly ? `; stopped: ${e.sweeps.stoppedEarly}` : ""}).`, "");
    L.push(e.summary, "");
    L.push(`- Documented start: ${e.onset ?? `none (${e.onsetNote ?? "n/a"})`}; widely reported: ${e.widelyReported ?? "–"}.`);
    if (e.notes) L.push(`- How to read it: ${e.notes}`);
    L.push(`- Expected: ${e.expected === "should_detect" ? "detect" : "stay quiet"}. Result: **${OUTCOME[e.outcome]}**.`);
    for (const r of e.rules) {
      const bits = [`status ${r.status.replace(/_/g, " ")}`, `${r.cases.opened} case(s) opened, ${r.cases.confirmed} confirmed, ${r.cases.expired} expired`, `ran in ${r.sweeps.ran} sweep(s), failed in ${r.sweeps.gaps}, skipped in ${r.sweeps.skipped}`];
      L.push(`- \`${r.rule}@${r.version ?? "?"}\`: ${bits.join("; ")}.`);
      if (r.title) L.push(`  - First case: “${r.title}” — opened ${r.firstOpened}, data dated ${r.firstObservedAt}${r.firstConfirmed ? `, confirmed ${r.firstConfirmed}` : ", not confirmed"}.`);
      if (r.baseline) L.push(`  - Against its surroundings (${r.baseline.ringKm} km ring, ${r.baseline.metric}): ${r.baseline.aoiValue} here, ${r.baseline.regionalValue} around${r.baseline.ratio != null ? `, ratio ${r.baseline.ratio}` : ""}.`);
      if (r.secondSignal) L.push(`  - Second signal (${r.secondSignal.independence}, ${r.secondSignal.source}): ${r.secondSignal.summary}`);
      for (const p of r.problems.slice(0, 3)) L.push(`  - ${p.kind === "gap" ? "Failed" : "Skipped"} in ${p.sweeps} sweep(s): ${p.message}`);
    }
    for (const x of e.notBacktestable) L.push(`- Not backtestable — ${x.source}: ${x.reason}`);
    for (const x of e.caveats) L.push(`- Caveat — ${x.source}: ${x.reason}`);
    L.push(`- Sources: ${e.citations.map((c) => `[${c.title}](${c.url})${c.publisher ? ` (${c.publisher})` : ""} — ${c.supports}`).join("; ")}.`);
    L.push(`- API requests: ${calls(e.apiCalls)}.`, "");
  }

  if (s.notBacktestable.length) {
    L.push("## What could not be replayed", "");
    for (const x of s.notBacktestable) L.push(`- **${x.source}** — ${x.reason} (${x.events.join(", ")})`);
    L.push("");
  }
  return `${L.join("\n")}\n`;
}

/** Write one event's result; returns its path. */
export function writeEventResult(outDir: string, r: EventResult): string {
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${r.id}.json`);
  writeFileSync(file, `${JSON.stringify(r, null, 2)}\n`);
  return file;
}

/** Rebuild `summary.json` + `summary.md` from every event result in the directory (so one re-run updates the whole). */
export function writeSummary(outDir: string, rules: Record<string, string>): BacktestSummary {
  const events: EventResult[] = existsSync(outDir)
    ? readdirSync(outDir)
        .filter((f) => f.endsWith(".json") && f !== "summary.json")
        .sort()
        .map((f) => JSON.parse(readFileSync(join(outDir, f), "utf8")) as EventResult)
    : [];
  const s = summarize(events, rules);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "summary.json"), `${JSON.stringify(s, null, 2)}\n`);
  writeFileSync(join(outDir, "summary.md"), renderMarkdown(s));
  return s;
}
