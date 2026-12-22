// `earthdeck recheck` — ask TODAY's rule whether an old case would still be confirmed.
//
// For every selected case the rule's own `confirm` is called through the interface the sweep
// uses (same RuleContext, same candidate shape — kernel.confirmInput, same ToolCall), with what
// the ledger says the case held when it was first confirmed: its watch area, its rule params,
// its original observation date and evidence. Nothing here knows any rule: a rule that is
// hardened tomorrow is rechecked by tomorrow's code without a change to this file.
//
// It only reports. One of three answers per case:
//   still confirms        the rule returned a confirming signal
//   no longer confirms    it did not, and (when the rule explains itself) why
//   cannot be rechecked   and why: rule gone, keys missing, quota spent, clouds, a source error
//
// A rule may say how each of its checks came out (`ctx.explain`, rules/types.ts), or just why it
// returned nothing (`ctx.note`). Only a case with an explicit failed check — or a note that the
// evidence contradicts it — gets a proposed correction — retract for a public case, expire
// for an unpublished one — for a person to review and apply with `earthdeck corrections`.
// A caveat no code can lift: a confirmer that asks its source about "the last N days" answers
// about today, not about the original window; the calls each case made are listed so that shows.

import type { Correction } from "../ledger/corrections.js";
import { PUBLIC_STATUSES, type Finding, type FindingEvent, type Status } from "../ledger/schema.js";
import { confirmInput } from "../watch/kernel.js";
import { QuotaExceeded } from "../watch/quota.js";
import type { Rule, RuleContext, ToolCall } from "../watch/rules/types.js";
import type { WatchAoi } from "../watch/watchlist.js";

export type RecheckVerdict = "confirms" | "no_longer_confirms" | "cannot_recheck";

export interface RecheckCheck {
  check: string;
  outcome: "pass" | "fail" | "unknown";
  detail: string;
}

export interface RecheckRow {
  findingId: string;
  rule: string;
  status: Status;
  place: string;
  /** The watch area's id in the watchlist, when the case records one. */
  aoiId?: string;
  observedAt: string;
  verdict: RecheckVerdict;
  /** One or two sentences: the reason for the verdict. */
  why: string;
  /** What the rule said about each of its checks (empty for rules that do not explain). */
  checks: RecheckCheck[];
  /** The data calls the rule made: what was asked, of which tool. */
  calls: { tool: string; args: Record<string, unknown> }[];
  /** The confirming signal, when it still confirms. */
  signal?: { id: string; independence: string; summary?: string };
  /** Where the rule's params came from: today's watchlists, or (the area is no longer watched) the case itself. */
  params: "watchlist" | "case";
  /** A correction a person may review and apply. Only for an explicit failed check. */
  proposal?: Correction;
}

export interface RecheckOptions {
  ledger: { list(filter?: { status?: Status[] }): Finding[]; eventsOf(findingId: string): readonly FindingEvent[] };
  rules: ReadonlyMap<string, Rule>;
  call: ToolCall;
  /** RFC 3339 "now": what the rule sees as the present (later satellite passes exist up to here). */
  now: string;
  statuses: readonly Status[];
  rule?: string;
  /** Only these findings (full ids or prefixes). */
  ids?: readonly string[];
  max?: number;
  /** Ask rules to evaluate every check even after one failed (more data calls, fuller reasons). */
  thorough?: boolean;
  hasKey?: (name: string) => boolean;
  /**
   * Today's params for a watch area and rule, from the watchlists in force. A case stores the
   * params it was opened with, old defaults included; today's rule is asked with today's.
   * Undefined (the area is no longer watched) → the case's stored params are used, and the row says so.
   */
  paramsFor?: (aoiId: string, rule: string) => Record<string, unknown> | undefined;
  delayMs?: number;
  log?: (line: string) => void;
}

/** The watch area as the ledger recorded it — enough for a rule's `confirm`. */
function aoiOf(f: Finding, params: Record<string, unknown>): WatchAoi | null {
  if (!f.aoi) return null;
  const tags = f.aoi.tags ?? [];
  return { id: f.aoi.id, name: f.aoi.name ?? f.aoi.id, bbox: f.bbox, tags, control: tags.includes("control"), cooldownDays: 30, rules: [{ name: f.rule.name, params }] };
}

/** Evidence the case held when it was first confirmed (all of it for a case never confirmed). */
function evidenceAtConfirmation(events: readonly FindingEvent[]): Finding["evidence"] {
  const out: Finding["evidence"] = [];
  for (const e of events) {
    if (e.kind === "confirmed") break;
    if (e.kind === "created" || e.kind === "evidence_added") out.push(...e.evidence);
  }
  return out;
}

const day = (iso: string) => iso.slice(0, 10);
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

/** The reason a reader of the case page is shown: what failed, then what still holds. */
export function proposalReason(now: string, checks: readonly RecheckCheck[]): string {
  const failed = checks.filter((c) => c.outcome === "fail").map((c) => c.detail);
  const held = checks.filter((c) => c.outcome === "pass").map((c) => c.detail);
  return clip(`Checked again on ${day(now)} with the current, stricter method, and it no longer confirms. ${failed.join(" ")}${held.length ? ` What still holds: ${held.join(" ")}` : ""}`, 1000);
}

async function recheckOne(f: Finding, o: RecheckOptions): Promise<RecheckRow> {
  const row = (verdict: RecheckVerdict, why: string, rest: Partial<RecheckRow> = {}): RecheckRow => ({
    findingId: f.findingId,
    rule: f.rule.name,
    status: f.status,
    place: f.aoi?.name ?? f.aoi?.id ?? "(no watch area)",
    ...(f.aoi ? { aoiId: f.aoi.id } : {}),
    observedAt: f.observedAt,
    verdict,
    why,
    checks: [],
    calls: [],
    params: current ? "watchlist" : "case",
    ...rest,
  });
  const current = f.aoi ? o.paramsFor?.(f.aoi.id, f.rule.name) : undefined;
  const params = current ?? f.rule.params ?? {};
  const rule = o.rules.get(f.rule.name);
  if (!rule) return row("cannot_recheck", `the rule ${f.rule.name} is not in this build`);
  const aoi = aoiOf(f, params);
  if (!aoi) return row("cannot_recheck", "the case records no watch area to ask the rule about");
  const hasKey = o.hasKey ?? ((n: string) => Boolean(process.env[n]));
  const missing = [...new Set([...rule.requires, ...(rule.confirmRequires ?? [])])].filter((k) => !hasKey(k));
  if (missing.length) return row("cannot_recheck", `missing ${missing.join(", ")}`);
  if (rule.confirmAnyOf && !rule.confirmAnyOf.some((keys) => keys.every(hasKey))) {
    return row("cannot_recheck", `missing ${rule.confirmAnyOf.map((keys) => keys.join(" + ")).join(", or ")}`);
  }

  const checks: RecheckCheck[] = [];
  const calls: RecheckRow["calls"] = [];
  // A rule may also just say why it returned nothing (`ctx.note`): its reason, and whether the evidence contradicts the case.
  let noted: { why: string; refuted: boolean } | undefined;
  const ctx: RuleContext = {
    aoi,
    params,
    now: o.now,
    since: null,
    call: (tool, args) => {
      calls.push({ tool, args });
      return o.call(tool, args);
    },
    // A case of an earlier rule version is judged again: the rule is told what that case claimed.
    ...(f.rule.version !== rule.version ? { claim: f.rule.params ?? {} } : {}),
    note: (why, refuted) => void (noted = { why, refuted: refuted === true }),
    explain: (check, outcome, detail) => checks.push({ check, outcome, detail }),
    ...(o.thorough ? { thorough: true } : {}),
  };
  const failed = () => checks.filter((c) => c.outcome === "fail");
  const noLonger = (extra = ""): RecheckRow => {
    const held = checks.filter((c) => c.outcome === "pass").map((c) => c.detail);
    const why = failed().map((c) => c.detail).join(" ") + (held.length ? ` What still holds: ${held.join(" ")}` : "") + extra;
    // Retract what is public, expire what is still open; a case already closed needs no correction.
    const action = PUBLIC_STATUSES.includes(f.status) ? "retract" : f.status === "candidate" || f.status === "confirmed" ? "expire" : null;
    return row("no_longer_confirms", why, { checks, calls, ...(action ? { proposal: { findingId: f.findingId, action, reason: proposalReason(o.now, checks) } } : {}) });
  };
  try {
    const conf = await rule.confirm(ctx, confirmInput(f, evidenceAtConfirmation(o.ledger.eventsOf(f.findingId))));
    if (conf) return row("confirms", conf.signal.summary ?? `confirmed by ${conf.signal.source}`, { checks, calls, signal: { id: conf.signal.id, independence: conf.independence, ...(conf.signal.summary ? { summary: conf.signal.summary } : {}) } });
    if (failed().length) return noLonger();
    if (noted) {
      // Contradicted by the evidence: an explicit failure. Otherwise the rule's reason is reported and a person decides.
      if (noted.refuted) checks.push({ check: "rule", outcome: "fail", detail: noted.why });
      return noted.refuted ? noLonger() : row("no_longer_confirms", noted.why, { checks, calls });
    }
    const open = checks.filter((c) => c.outcome === "unknown");
    if (open.length) return row("cannot_recheck", open.map((c) => c.detail).join(" "), { checks, calls });
    // The rule declined and did not say why: reported, but never turned into a proposed correction.
    return row("no_longer_confirms", `${rule.name} v${rule.version} returned no confirming signal and gives no reason (it does not explain its checks)`, { checks, calls });
  } catch (err) {
    const message = err instanceof QuotaExceeded ? `today's quota for ${err.provider} is spent` : err instanceof Error ? err.message : String(err);
    // One failed check settles it, even if a later check could not be run.
    if (failed().length) return noLonger(` (A further check could not be run: ${message}.)`);
    return row("cannot_recheck", message, { checks, calls });
  }
}

/** Recheck every selected case, oldest first. Reads the ledger; appends nothing. */
export async function recheck(o: RecheckOptions): Promise<RecheckRow[]> {
  let selected = o.ledger
    .list({ status: [...o.statuses] })
    .filter((f) => !o.rule || f.rule.name === o.rule)
    .filter((f) => !o.ids?.length || o.ids.some((id) => f.findingId.startsWith(id)))
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.findingId < b.findingId ? -1 : 1));
  if (o.max !== undefined) selected = selected.slice(0, o.max);
  const rows: RecheckRow[] = [];
  for (const f of selected) {
    const r = await recheckOne(f, o);
    rows.push(r);
    o.log?.(`${VERDICT_WORDS[r.verdict].padEnd(19)} ${r.findingId.slice(0, 13)} [${r.status}] ${r.place} — ${r.why}`);
    if (o.delayMs && r.calls.length) await new Promise((res) => setTimeout(res, o.delayMs));
  }
  return rows;
}

export const VERDICT_WORDS: Record<RecheckVerdict, string> = {
  confirms: "still confirms",
  no_longer_confirms: "no longer confirms",
  cannot_recheck: "cannot be rechecked",
};

/** The proposals as a corrections file a person reviews, then applies with `earthdeck corrections`. */
export function proposedCorrections(rows: readonly RecheckRow[], source: string): { version: 1; source: string; corrections: Correction[] } | null {
  const corrections = rows.flatMap((r) => (r.proposal ? [r.proposal] : []));
  return corrections.length ? { version: 1, source, corrections } : null;
}
