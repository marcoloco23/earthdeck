// What a job did, read from the files it leaves behind — the signed ledger entries it appended,
// the journal records it wrote and the quota counters it moved — never from its printed text.
// Pure and AWS-free: `core.ts` measures a step with this and `aws.ts` ships the datapoints.

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { journalFiles } from "../watch/journal.js";
import { costOf, isQuotaError } from "../watch/quota.js";

/** One CloudWatch datapoint in namespace `earthdeck`. */
export interface Metric {
  name: string;
  value: number;
  unit: "Count" | "None";
  dims?: Record<string, string>;
}

// ── ledger entries → cases opened / confirmed / published ────────────────────────────────

export interface CaseCounts {
  opened: number;
  confirmed: number;
  published: number;
}

/** The finding event inside one entries.jsonl line (a DSSE envelope), or null if it is not one. */
function eventOf(line: string): { kind?: string; to?: string; at?: string } | null {
  try {
    const { payload } = JSON.parse(line) as { payload: string };
    return (JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as { predicate?: { kind?: string } }).predicate ?? null;
  } catch {
    return null;
  }
}

/** Count case events in entries.jsonl text: lines from `fromEntry` on, and/or events at or after `since`. */
export function countCases(entries: string, o: { fromEntry?: number; since?: Date } = {}): CaseCounts {
  const n: CaseCounts = { opened: 0, confirmed: 0, published: 0 };
  for (const line of entries.split("\n").filter((l) => l !== "").slice(o.fromEntry ?? 0)) {
    const e = eventOf(line);
    if (!e || (o.since && !(Date.parse(e.at ?? "") >= o.since.getTime()))) continue;
    if (e.kind === "created") n.opened++;
    else if (e.kind === "confirmed") n.confirmed++;
    else if (e.kind === "status_changed" && e.to === "published") n.published++;
  }
  return n;
}

// ── quota.json → calls and model spend ───────────────────────────────────────────────────

/** `watch/quota.json`: per-UTC-day counters (`cdse`, `firms`, …, `analystUsd`). Missing or unreadable → {}. */
export type QuotaDays = Record<string, Record<string, unknown>>;

export function parseQuotaDays(text: string): QuotaDays {
  try {
    const j = JSON.parse(text) as unknown;
    return j && typeof j === "object" && !Array.isArray(j) ? (j as QuotaDays) : {};
  } catch {
    return {};
  }
}

export const quotaValue = (days: QuotaDays, day: string, key: string): number => {
  const v = days[day]?.[key];
  return typeof v === "number" ? v : 0;
};

/** Model spend between two snapshots, USD (day by day, so a run over midnight or a pruned day is right). */
export function spendBetween(before: QuotaDays, after: QuotaDays): number {
  const usd = Object.keys(after).reduce((sum, d) => sum + Math.max(0, quotaValue(after, d, "analystUsd") - quotaValue(before, d, "analystUsd")), 0);
  return Math.round(usd * 1e6) / 1e6;
}

// ── journal → providers that turned us away ──────────────────────────────────────────────

const REFUSED = /(?:\(|HTTP |API )(?:401|402|403|429)\b|credit balance/i;

/**
 * Calls a provider itself refused (out of quota or credit, throttled, key rejected), by provider.
 * Our own daily caps (`quota:<provider>`) are normal operation and are not counted.
 */
export function countRefusals(journal: string): Record<string, number> {
  const n: Record<string, number> = {};
  for (const line of journal.split("\n")) {
    if (!line.includes('"message"')) continue;
    let r: { kind?: string; tool?: string; args?: Record<string, unknown>; provider?: string; message?: unknown };
    try {
      r = JSON.parse(line) as typeof r;
    } catch {
      continue;
    }
    const provider = r.kind === "analyst_call" ? (r.provider ?? "anthropic") : r.kind === "tool_call" && r.tool ? costOf(r.tool, r.args ?? {})?.provider : undefined;
    if (provider && typeof r.message === "string" && (REFUSED.test(r.message) || isQuotaError(r.message))) n[provider] = (n[provider] ?? 0) + 1;
  }
  return n;
}

// ── one step's outcome ───────────────────────────────────────────────────────────────────

/** Where the ledger dir stood before a job, so only what the job added is counted. */
export interface Baseline {
  entries: number;
  /** Size of the whole journal, all segments together. */
  journalBytes: number;
  quota: QuotaDays;
}

export interface Outcome extends CaseCounts {
  modelSpendUsd: number;
  refused: Record<string, number>;
}

const readOr = (path: string, fallback: string) => (existsSync(path) ? readFileSync(path, "utf8") : fallback);

export function baseline(ledgerDir: string, entries: number): Baseline {
  const journalBytes = journalFiles(join(ledgerDir, "watch")).reduce((n, f) => n + statSync(f).size, 0);
  return { entries, journalBytes, quota: parseQuotaDays(readOr(join(ledgerDir, "watch", "quota.json"), "{}")) };
}

/** What the journal gained after its first `from` bytes: the end of one segment, plus any newer ones. */
function appendedJournal(ledgerDir: string, from: number): string {
  let text = "";
  for (const f of journalFiles(join(ledgerDir, "watch"))) {
    const { size } = statSync(f);
    if (size > from) text += readFrom(f, Math.max(0, from));
    from -= size;
  }
  return text;
}

function readFrom(path: string, from: number): string {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, fstatSync(fd).size - from));
    readSync(fd, buf, 0, buf.length, from);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export function outcomeSince(ledgerDir: string, b: Baseline): Outcome {
  return {
    ...countCases(readOr(join(ledgerDir, "entries.jsonl"), ""), { fromEntry: b.entries }),
    modelSpendUsd: spendBetween(b.quota, parseQuotaDays(readOr(join(ledgerDir, "watch", "quota.json"), "{}"))),
    refused: countRefusals(appendedJournal(ledgerDir, b.journalBytes)),
  };
}

// ── step result → datapoints ─────────────────────────────────────────────────────────────

/**
 * The datapoints for one finished, non-dry step. Success and failure are always sent as a 0/1
 * pair, so "ran and was fine" differs from "did not run". Case counts are sent as 0 too.
 * `JobSuccess` without dimensions is the 14 h heartbeat; the weekly digest does not feed it.
 */
export function metricsFor(r: { job: string; status: "ok" | "failed" | "unavailable"; outcome?: Outcome; watchlistAgeDays?: number }): Metric[] {
  const dims = { Job: r.job };
  const out: Metric[] = [
    { name: "JobSuccess", value: r.status === "ok" ? 1 : 0, unit: "Count", dims },
    { name: "JobFailure", value: r.status === "failed" ? 1 : 0, unit: "Count", dims },
  ];
  if (r.status === "ok" && r.job !== "digest") out.push({ name: "JobSuccess", value: 1, unit: "Count" });
  if (r.outcome) {
    out.push(
      { name: "CasesOpened", value: r.outcome.opened, unit: "Count" },
      { name: "CasesConfirmed", value: r.outcome.confirmed, unit: "Count" },
      { name: "CasesPublished", value: r.outcome.published, unit: "Count" },
      { name: "ModelSpendUsd", value: r.outcome.modelSpendUsd, unit: "None" },
    );
    for (const [Provider, value] of Object.entries(r.outcome.refused)) out.push({ name: "ProviderRefused", value, unit: "Count", dims: { Provider } });
  }
  if (r.watchlistAgeDays !== undefined) out.push({ name: "WatchlistAgeDays", value: r.watchlistAgeDays, unit: "None" });
  return out;
}
