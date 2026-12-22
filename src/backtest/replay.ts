// Replay one documented event: pin the clock to each day of its window in turn and run the
// production kernel (`sweep`, with that day as `now`) over a one-AOI watchlist, against a
// scratch ledger in a temp directory. No rule logic lives here — whatever a rule does on a live
// sweep it does here, through the same tools; only the clock and the network door differ.

import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { drainAsOfNotes, NOT_BACKTESTABLE, pinClock, type AsOfNote } from "../clock.js";
import { ledgerDir } from "../config.js";
import { Ledger } from "../ledger/store.js";
import { Journal } from "../watch/journal.js";
import { sweep } from "../watch/kernel.js";
import { PROVIDERS, QuotaGovernor, type Provider as QuotaProvider, type QuotaCaps } from "../watch/quota.js";
import type { Rule, ToolCall } from "../watch/rules/index.js";
import type { WatchAoi } from "../watch/watchlist.js";
import type { BacktestEvent } from "./event.js";
import type { CallCount, GuardedFetch } from "./fetch.js";

export type RuleStatus = "confirmed" | "opened" | "quiet" | "not_run" | "not_backtestable";
export type Outcome = "caught" | "opened_not_confirmed" | "missed" | "quiet" | "false_candidate" | "false_confirmation" | "not_run" | "not_backtestable" | "incomplete";

export interface RuleResult {
  rule: string;
  version: string | null;
  status: RuleStatus;
  /** Simulated day the first case was opened / confirmed. */
  firstOpened: string | null;
  firstConfirmed: string | null;
  /** What the rule dated its first observation (the data's own date). */
  firstObservedAt: string | null;
  title: string | null;
  secondSignal: { independence: string; source: string; datetime: string; summary: string } | null;
  /** The first case's value against its surroundings, when the rule measured one. */
  baseline: { metric: string; ringKm: number; aoiValue: number; regionalValue: number; ratio: number | null } | null;
  cases: { opened: number; confirmed: number; expired: number };
  /** Sweeps in which the rule ran / failed (a coverage gap) / was skipped (key or budget). */
  sweeps: { ran: number; gaps: number; skipped: number };
  /** Distinct reasons for gaps and skips, most frequent first. */
  problems: { kind: "gap" | "skipped"; message: string; sweeps: number }[];
}

export interface EventResult {
  id: string;
  title: string;
  kind: BacktestEvent["kind"];
  expected: BacktestEvent["expected"];
  summary: string;
  citations: BacktestEvent["citations"];
  place: { name: string; bbox: [number, number, number, number] };
  onset: string | null;
  onsetNote: string | null;
  /** The event file's note for readers: what the result does and does not say. */
  notes: string | null;
  widelyReported: string | null;
  window: { from: string; to: string; stepHours: number };
  outcome: Outcome;
  /** true = did what was expected, false = did not, null = could not be judged. */
  pass: boolean | null;
  detected: boolean;
  firstOpened: string | null;
  firstConfirmed: string | null;
  /** Days from the documented onset / the day it was widely reported to the simulated day of each step (negative = before). */
  lagDays: { openedVsOnset: number | null; confirmedVsOnset: number | null; openedVsReported: number | null; confirmedVsReported: number | null };
  secondSignal: RuleResult["secondSignal"];
  rules: RuleResult[];
  /** Sources that could not answer for these dates, and limits on those that could. */
  notBacktestable: { source: string; reason: string }[];
  caveats: { source: string; reason: string }[];
  apiCalls: Record<string, CallCount>;
  sweeps: { planned: number; run: number; stoppedEarly: string | null };
  /** What changed, day by day (quiet days are not listed). */
  timeline: { day: string; rule: string; what: "opened" | "confirmed" | "expired" }[];
  ranAt: string;
}

export interface ReplayOptions {
  rules: ReadonlyMap<string, Rule>;
  /** The real tools (see `inProcessToolCall`), or a stub in tests. */
  call: ToolCall;
  /** Counts and budget of the guarded fetch, when one is installed. */
  net?: Pick<GuardedFetch, "snapshot" | "budgetSpent" | "offlineMisses">;
  watchlistsDir?: string;
  /** Providers switched off for this run (their calls are skipped, never sent). */
  deny?: QuotaProvider[];
  /** Keep sweeping after the expected rules have confirmed (default: stop, to save calls). */
  fullWindow?: boolean;
  hasKey?: (name: string) => boolean;
  log?: (line: string) => void;
  /** Keep the scratch ledger and return its path in the log (debugging). */
  keepScratch?: boolean;
}

/** The simulated instants of an event's window: the end of each day, `stepHours` apart. */
export function stepInstants(w: { from: string; to: string; stepHours: number }): string[] {
  const out: string[] = [];
  const end = Date.parse(`${w.to}T23:59:59Z`);
  for (let t = Date.parse(`${w.from}T23:59:59Z`); t <= end; t += w.stepHours * 3_600_000) out.push(new Date(t).toISOString().replace(".000Z", "Z"));
  return out;
}

const dayDiff = (a: string | null, b: string | null): number | null => (a && b ? Math.round((Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${b.slice(0, 10)}T00:00:00Z`)) / 86_400_000) : null);

export async function replayEvent(event: BacktestEvent, aoi: WatchAoi, o: ReplayOptions): Promise<EventResult> {
  const log = o.log ?? (() => {});
  const scratch = mkdtempSync(join(tmpdir(), "earthdeck-backtest-"));
  const realLedger = resolve(ledgerDir());
  if (resolve(scratch) === realLedger) throw new Error("backtest: scratch ledger resolved to the real ledger directory");
  // The flare registry's hash-pinned files live beside the ledger (clients/flareRegistry.ts). They are
  // reference data, not ledger state: the scratch ledger gets its own copy.
  if (existsSync(join(realLedger, "registry"))) cpSync(join(realLedger, "registry"), join(scratch, "registry"), { recursive: true });
  // Tools that read "the ledger" (ledger_list) must see the scratch one, never the real one.
  const savedEnv = { e: process.env.EARTHDECK_LEDGER_DIR, o: process.env.OVERVIEW_LEDGER_DIR, k: process.env.EARTHDECK_LEDGER_KEY };
  process.env.EARTHDECK_LEDGER_DIR = scratch;
  delete process.env.OVERVIEW_LEDGER_DIR;
  delete process.env.EARTHDECK_LEDGER_KEY; // a throwaway key is generated in the scratch dir

  const instants = stepInstants(event.window);
  const names = aoi.rules.map((r) => r.name);
  const tally = new Map(names.map((n) => [n, { ran: 0, gaps: 0, skipped: 0, problems: new Map<string, { kind: "gap" | "skipped"; message: string; sweeps: number }>() }]));
  const opened = new Map<string, string>(); // findingId → simulated day
  const confirmed = new Map<string, string>();
  const expired = new Set<string>();
  const timeline: EventResult["timeline"] = [];
  const notes = new Map<string, AsOfNote>();
  const before = o.net?.snapshot() ?? {};
  let run = 0;
  let stoppedEarly: string | null = null;

  try {
    const ledger = Ledger.open(scratch);
    const journal = new Journal(join(scratch, "watch"));
    const huge = 1e12;
    const caps: QuotaCaps = { cdse: huge, gfw: huge, firms: huge, gfw_fishing: huge, gee: huge, analystCases: 0, analystUsd: 0 };
    for (const p of o.deny ?? []) caps[p] = 0;
    const quota = new QuotaGovernor(null, caps, event.window.from);
    const ruleOf = (findingId: string) => ledger.get(findingId)?.rule.name ?? "?";
    drainAsOfNotes();

    for (const now of instants) {
      const day = now.slice(0, 10);
      pinClock(now);
      // A new function each sweep: rules memoise per sweep on the identity of `call`.
      const call: ToolCall = (tool, args) => o.call(tool, args);
      const r = await sweep({ watchlists: [{ version: 1, name: `backtest ${event.id}`, aois: [aoi] }], rules: o.rules, ledger, journal, call, now, delayMs: 0, quota, hasKey: o.hasKey, log: (l) => log(`${day} ${l}`) });
      run++;
      for (const n of names) {
        const t = tally.get(n)!;
        const gap = r.gaps.find((g) => g.rule === n);
        const skip = r.skipped.find((s) => s.rule === n);
        const bump = (kind: "gap" | "skipped", message: string) => {
          const key = `${kind}\n${message}`;
          const p = t.problems.get(key) ?? { kind, message, sweeps: 0 };
          p.sweeps++;
          t.problems.set(key, p);
        };
        if (gap) {
          t.gaps++;
          bump("gap", gap.message.slice(0, 300));
        } else if (skip) {
          t.skipped++;
          bump("skipped", skip.reason);
        } else t.ran++;
      }
      for (const id of r.created) {
        opened.set(id, day);
        timeline.push({ day, rule: ruleOf(id), what: "opened" });
      }
      for (const id of r.confirmed) {
        confirmed.set(id, day);
        timeline.push({ day, rule: ruleOf(id), what: "confirmed" });
      }
      for (const id of r.expired) {
        expired.add(id);
        timeline.push({ day, rule: ruleOf(id), what: "expired" });
      }
      // One note per source and reason: the same reason on another simulated day is not a new one.
      for (const n of drainAsOfNotes()) {
        const key = `${n.kind}\n${n.source}\n${n.reason.replace(/\d{4}-\d{2}-\d{2}/g, "#")}`;
        if (!notes.has(key)) notes.set(key, n);
      }

      if (o.net?.budgetSpent) {
        stoppedEarly = `call budget for ${o.net.budgetSpent} spent`;
        break;
      }
      const done = (n: string) => [...confirmed.keys()].some((id) => ruleOf(id) === n);
      if (!o.fullWindow && event.expected === "should_detect" && names.every(done)) {
        if (now !== instants[instants.length - 1]) stoppedEarly = "every expected rule confirmed";
        break;
      }
    }

    const findings = ledger.list();
    const rules: RuleResult[] = names.map((n) => {
      const rule = o.rules.get(n);
      const mine = findings.filter((f) => f.rule.name === n).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
      const firstConf = mine.filter((f) => f.confirmed).sort((a, b) => (confirmed.get(a.findingId)! < confirmed.get(b.findingId)! ? -1 : 1))[0];
      const first = mine[0];
      const t = tally.get(n)!;
      const problems = [...t.problems.values()].sort((a, b) => b.sweeps - a.sweeps);
      const neverRan = t.ran === 0 && mine.length === 0;
      const status: RuleStatus = firstConf ? "confirmed" : first ? "opened" : neverRan ? (problems.length > 0 && problems.every((p) => p.message.includes(NOT_BACKTESTABLE)) ? "not_backtestable" : "not_run") : "quiet";
      const sig = firstConf?.confirmed;
      return {
        rule: n,
        version: rule?.version ?? null,
        status,
        firstOpened: first ? (opened.get(first.findingId) ?? null) : null,
        firstConfirmed: firstConf ? (confirmed.get(firstConf.findingId) ?? null) : null,
        firstObservedAt: first?.observedAt.slice(0, 10) ?? null,
        title: (firstConf ?? first)?.title ?? null,
        secondSignal: sig ? { independence: sig.independence, source: sig.signal.source, datetime: sig.signal.datetime, summary: sig.signal.summary ?? "" } : null,
        baseline: first?.context?.baseline ?? null,
        cases: { opened: mine.length, confirmed: mine.filter((f) => f.confirmed).length, expired: mine.filter((f) => expired.has(f.findingId)).length },
        sweeps: { ran: t.ran, gaps: t.gaps, skipped: t.skipped },
        problems,
      };
    });

    const min = (xs: (string | null)[]) => xs.filter((x): x is string => x !== null).sort()[0] ?? null;
    const firstOpened = min(rules.map((r) => r.firstOpened));
    const firstConfirmed = min(rules.map((r) => r.firstConfirmed));
    const any = (s: RuleStatus) => rules.some((r) => r.status === s);
    const all = (...s: RuleStatus[]) => rules.every((r) => s.includes(r.status));
    const incomplete = stoppedEarly?.startsWith("call budget") ?? false;
    let outcome: Outcome;
    if (event.expected === "should_detect") outcome = any("confirmed") ? "caught" : incomplete ? "incomplete" : any("opened") ? "opened_not_confirmed" : all("not_backtestable") ? "not_backtestable" : all("not_run", "not_backtestable") ? "not_run" : "missed";
    else outcome = any("confirmed") ? "false_confirmation" : any("opened") ? "false_candidate" : incomplete ? "incomplete" : all("not_backtestable") ? "not_backtestable" : all("not_run", "not_backtestable") ? "not_run" : "quiet";
    const pass = outcome === "caught" || outcome === "quiet" ? true : outcome === "incomplete" || outcome === "not_run" || outcome === "not_backtestable" ? null : false;

    const after = o.net?.snapshot() ?? {};
    const apiCalls: Record<string, CallCount> = {};
    for (const [p, c] of Object.entries(after)) {
      const b = (before as Record<string, CallCount>)[p] ?? { network: 0, cached: 0, distinct: 0 };
      const d = { network: c!.network - b.network, cached: c!.cached - b.cached, distinct: c!.distinct - b.distinct };
      if (d.network || d.cached) apiCalls[p] = d;
    }
    const placeName = "name" in event.place ? event.place.name : aoi.name;
    const sorted = [...notes.values()].sort((a, b) => a.source.localeCompare(b.source) || a.reason.localeCompare(b.reason));
    return {
      id: event.id,
      title: event.title,
      kind: event.kind,
      expected: event.expected,
      summary: event.summary,
      citations: event.citations,
      place: { name: placeName, bbox: aoi.bbox },
      onset: event.onset,
      onsetNote: event.onsetNote ?? null,
      notes: event.notes ?? null,
      widelyReported: event.widelyReported,
      window: event.window,
      outcome,
      pass,
      detected: firstOpened !== null,
      firstOpened,
      firstConfirmed,
      lagDays: {
        openedVsOnset: dayDiff(firstOpened, event.onset),
        confirmedVsOnset: dayDiff(firstConfirmed, event.onset),
        openedVsReported: dayDiff(firstOpened, event.widelyReported),
        confirmedVsReported: dayDiff(firstConfirmed, event.widelyReported),
      },
      secondSignal: rules.find((r) => r.firstConfirmed === firstConfirmed && r.secondSignal)?.secondSignal ?? null,
      rules,
      notBacktestable: sorted.filter((n) => n.kind === "unavailable").map(({ source, reason }) => ({ source, reason })),
      caveats: sorted.filter((n) => n.kind === "caveat").map(({ source, reason }) => ({ source, reason })),
      apiCalls,
      sweeps: { planned: instants.length, run, stoppedEarly },
      timeline,
      ranAt: new Date().toISOString(),
    };
  } finally {
    pinClock(null);
    drainAsOfNotes();
    restore("EARTHDECK_LEDGER_DIR", savedEnv.e);
    restore("OVERVIEW_LEDGER_DIR", savedEnv.o);
    restore("EARTHDECK_LEDGER_KEY", savedEnv.k);
    if (o.keepScratch) log(`scratch ledger kept: ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true });
  }
}

function restore(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/** Providers the kernel's quota governor knows — the values `--deny` accepts. */
export const DENIABLE: readonly QuotaProvider[] = PROVIDERS;
