// `terrakeep recheck` — ask TODAY's rule whether an old case would still be confirmed.
//
// Two paths, chosen by what the rule declares, never by its name:
//   - a rule whose first test can be asked about a past day (`rechecksSuperseded` / `detectsPastDates`)
//     is judged as the kernel judges a case of a replaced version: `detect` on the case's own day,
//     then `confirm` on what it found. Its own `ctx.note` says why a test failed, and whether the
//     data contradicts the case or merely misses a stricter standard;
//   - for any other rule only `confirm` is called (same RuleContext, same candidate shape —
//     kernel.confirmInput), with the evidence the case held when it was first confirmed.
// Nothing here knows any rule: a rule that is hardened tomorrow is rechecked by tomorrow's code
// without a change to this file. A source that cannot answer for the original day is an error
// from the rule's own tool, reported as "cannot be rechecked" — never read as "nothing there".
//
// It only reports. One of three answers per case:
//   still confirms        the rule returned a confirming signal
//   no longer confirms    it did not, and (when the rule explains itself) why
//   cannot be rechecked   and why: rule gone, keys missing, quota spent, clouds, a source error
//
// A rule may say how each of its checks came out (`ctx.explain`, rules/types.ts), or just why it
// returned nothing (`ctx.note`). Only a case with an explicit failed check — or a note that the
// evidence contradicts it — gets a proposed correction — retract for a public case, expire
// for an unpublished one — for a person to review and apply with `terrakeep corrections`.
// A caveat no code can lift: a confirmer that asks its source about "the last N days" answers
// about today, not about the original window; the calls each case made are listed so that shows.

import type { Correction } from "../ledger/corrections.js";
import { PUBLIC_STATUSES, type Finding, type FindingEvent, type Status } from "../ledger/schema.js";
import { kmBetween } from "../watch/discover/geo.js";
import { confirmInput } from "../watch/kernel.js";
import { QuotaExceeded } from "../watch/quota.js";
import type { Confirmation, Rule, RuleContext, ToolCall } from "../watch/rules/types.js";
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
  /** Where the rule's params came from: today's watchlists; the case itself (same rule version, area no longer
   *  watched); or today's defaults alone (a case of an earlier version, area no longer watched). */
  params: "watchlist" | "case" | "defaults";
  /** What was run again: the rule's first test on the case's own day and then its second signal, or the second signal only
   *  (a rule whose first test cannot be asked about a past day). */
  ran: "detect+confirm" | "confirm";
  /** What today's rule finds for the case's own day, when its first test passes: to compare with the published text. */
  candidate?: { title: string; summary: string; observedAt: string; values: Record<string, number>; place?: string; tags?: string[]; /** Between the case's point and the point today's rule names, when both are points. */ kmFromCase?: number };
  /** What today's rule would record for the case's own day — its evidence and, if found, its second signal (to reproduce or compare). */
  found?: { evidence: Finding["evidence"]; signal?: Finding["evidence"][number] };
  /** With `ran: "detect+confirm"` and a failed first test: true = the data contradicts the case, false = it misses a stricter standard. */
  contradicted?: boolean;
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
   * The watch area as today's watchlists have it (box, params). A case stores the params it was opened
   * with, old defaults included; today's rule is asked with today's. Undefined = no longer watched:
   * the area is rebuilt from the case, and the row says where the params came from.
   */
  aoiFor?: (aoiId: string) => WatchAoi | undefined;
  /** Ask the rule about a box this many km around the case's own point, not the box the case stored. */
  aroundKm?: number;
  /**
   * At most this many data calls in this run (a daily cap shared with the sweeps). Once spent, the run goes on:
   * cases a rule can judge without a call are still judged, the others are reported as not rechecked.
   */
  maxCalls?: number;
  /** Skip every case up to and including this one, in run order: resumes a run whose `maxCalls` ran out. */
  after?: string;
  /** Told once at the end, if the budget ran out: how many cases went without their calls, and the case to resume `after`. */
  stopped?: (info: { notReached: number; last?: string }) => void;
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
  const rule = o.rules.get(f.rule.name);
  const watched = f.aoi ? o.aoiFor?.(f.aoi.id) : undefined;
  const current = watched?.rules.find((r) => r.name === f.rule.name)?.params;
  // A case of an earlier rule version stored that version's defaults: today's rule is asked with today's.
  const sameVersion = rule?.version === f.rule.version;
  const params = current ?? (sameVersion ? (f.rule.params ?? {}) : {});
  // A rule whose first test can be asked about a past day is judged from that test on, as the kernel judges a superseded case.
  const fromDetect = Boolean(rule && (rule.rechecksSuperseded || rule.detectsPastDates));
  const checks: RecheckCheck[] = [];
  const calls: RecheckRow["calls"] = [];
  const row = (verdict: RecheckVerdict, why: string, rest: Partial<RecheckRow> = {}): RecheckRow => ({
    findingId: f.findingId,
    rule: f.rule.name,
    status: f.status,
    place: f.aoi?.name ?? f.aoi?.id ?? "(no watch area)",
    ...(f.aoi ? { aoiId: f.aoi.id } : {}),
    observedAt: f.observedAt,
    verdict,
    why,
    checks,
    calls,
    params: current ? "watchlist" : sameVersion ? "case" : "defaults",
    ran: fromDetect ? "detect+confirm" : "confirm",
    ...rest,
  });
  if (!rule) return row("cannot_recheck", `the rule ${f.rule.name} is not in this build`);
  // Today's watch area (its id, name, tags and params), on the box the case itself is about.
  let aoi = watched ? { ...watched, bbox: f.bbox } : aoiOf(f, params);
  if (!aoi) return row("cannot_recheck", "the case records no watch area to ask the rule about");
  if (o.aroundKm !== undefined) {
    // An older case may cover a whole watch area: asked about that, today's rule may answer about another source in it.
    if (f.geometry?.type !== "Point") return row("cannot_recheck", "--around-km: the case names no point to ask about");
    const [lon, lat] = f.geometry.coordinates as number[];
    const dLat = o.aroundKm / 111.32;
    const dLon = dLat / Math.max(0.01, Math.cos((lat! * Math.PI) / 180));
    aoi = { ...aoi, bbox: [lon! - dLon, lat! - dLat, lon! + dLon, lat! + dLat].map((x) => Math.round(x * 1e4) / 1e4) as WatchAoi["bbox"] };
  }
  const hasKey = o.hasKey ?? ((n: string) => Boolean(process.env[n]));
  const missing = [...new Set([...rule.requires, ...(rule.confirmRequires ?? [])])].filter((k) => !hasKey(k));
  if (missing.length) return row("cannot_recheck", `missing ${missing.join(", ")}`);
  if (rule.confirmAnyOf && !rule.confirmAnyOf.some((keys) => keys.every(hasKey))) {
    return row("cannot_recheck", `missing ${rule.confirmAnyOf.map((keys) => keys.join(" + ")).join(", or ")}`);
  }

  // A rule may also just say why it returned nothing (`ctx.note`): its reason, and whether the evidence contradicts the case.
  let noted: { why: string; refuted: boolean } | undefined;
  const ctx: RuleContext = {
    aoi,
    params,
    now: o.now,
    since: null,
    call: (tool, args) => {
      const answer = o.call(tool, args); // a spent run budget throws here, before the call is counted
      calls.push({ tool, args });
      return answer;
    },
    // The rule is told what the case being judged again claimed.
    ...(fromDetect || !sameVersion ? { claim: f.rule.params ?? {} } : {}),
    note: (why, refuted) => void (noted = { why, refuted: refuted === true }),
    explain: (check, outcome, detail) => checks.push({ check, outcome, detail }),
    ...(o.thorough ? { thorough: true } : {}),
  };
  const failed = () => checks.filter((c) => c.outcome === "fail");
  // Retract what is public, expire what is still open; a case already closed needs no correction.
  const action = PUBLIC_STATUSES.includes(f.status) ? "retract" : f.status === "candidate" || f.status === "confirmed" ? "expire" : null;
  const noLonger = (extra = ""): RecheckRow => {
    const held = checks.filter((c) => c.outcome === "pass").map((c) => c.detail);
    const why = failed().map((c) => c.detail).join(" ") + (held.length ? ` What still holds: ${held.join(" ")}` : "") + extra;
    return row("no_longer_confirms", why, action ? { proposal: { findingId: f.findingId, action, reason: proposalReason(o.now, checks) } } : {});
  };
  // Said whenever both name a point: a confirmation some way off may be about another source in the same watch area.
  const apart = (c?: RecheckRow["candidate"]) => (c?.kmFromCase ? ` (The point today's rule names is ${c.kmFromCase} km from this case's own.)` : "");
  const confirmed = (conf: Confirmation, rest: Partial<RecheckRow> = {}) =>
    row("confirms", (conf.signal.summary ?? `confirmed by ${conf.signal.source}`) + apart(rest.candidate), { signal: { id: conf.signal.id, independence: conf.independence, ...(conf.signal.summary ? { summary: conf.signal.summary } : {}) }, ...rest });
  try {
    if (fromDetect) {
      // The kernel's own path for a case judged again (kernel.ts, recheckSuperseded): the first test on the case's own day, then the second signal.
      const on = day(f.observedAt);
      const again = `Checked again on ${day(o.now)}, for ${on}, under version ${rule.version} of this rule.`;
      const stands = (kind: string, why: string, held = ""): RecheckRow =>
        row("no_longer_confirms", `${kind} ${why}${held}`, { ...(action ? { proposal: { findingId: f.findingId, action, reason: clip(`${again} ${kind} ${why}${held}`, 1000) } } : {}) });
      const candidate = await rule.detect({ ...ctx, now: `${on}T23:59:59Z` });
      if (!candidate) {
        if (!noted) return row("no_longer_confirms", `${rule.name} v${rule.version} opens no case here for ${on} and gives no reason`);
        return { ...stands(noted.refuted ? CONTRADICTED : NOT_MET, noted.why), contradicted: noted.refuted };
      }
      const [a, b] = [f.geometry, candidate.geometry].map((g) => (g?.type === "Point" ? (g.coordinates as number[]) : null));
      const found: RecheckRow["candidate"] = {
        title: candidate.title,
        summary: candidate.summary,
        observedAt: candidate.observedAt,
        values: candidate.values,
        ...(candidate.place ? { place: candidate.place } : {}),
        ...(candidate.tags ? { tags: candidate.tags } : {}),
        ...(a && b ? { kmFromCase: Math.round(kmBetween(a[1]!, a[0]!, b[1]!, b[0]!) * 10) / 10 } : {}),
      };
      noted = undefined;
      const conf = await rule.confirm(ctx, candidate);
      if (conf) return confirmed(conf, { candidate: found, found: { evidence: candidate.evidence, signal: conf.signal } });
      const late = rule.confirmWithinDays !== undefined && Date.parse(o.now) - Date.parse(candidate.observedAt) > rule.confirmWithinDays * 86_400_000;
      // Only a rule with a deadline for its second signal can say that none came; without one, "nothing now" is not a verdict.
      if (!late) return row("cannot_recheck", `The first test passes for ${on} (${candidate.summary}) No second signal was found now, and this rule sets no deadline for one, so this is not a verdict.${apart(found)}`, { candidate: found, found: { evidence: candidate.evidence } });
      return { ...stands(NOT_MET, (noted as { why: string } | undefined)?.why ?? `No second signal within ${rule.confirmWithinDays} days.`, noted ? "" : ` What still holds: ${candidate.summary}`), candidate: found, contradicted: false };
    }
    const conf = await rule.confirm(ctx, confirmInput(f, evidenceAtConfirmation(o.ledger.eventsOf(f.findingId))));
    if (conf) return confirmed(conf);
    if (failed().length) return noLonger();
    if (noted) {
      // Contradicted by the evidence: an explicit failure. Otherwise the rule's reason is reported and a person decides.
      if (noted.refuted) checks.push({ check: "rule", outcome: "fail", detail: noted.why });
      return noted.refuted ? noLonger() : row("no_longer_confirms", noted.why);
    }
    const open = checks.filter((c) => c.outcome === "unknown");
    if (open.length) return row("cannot_recheck", open.map((c) => c.detail).join(" "));
    // The rule declined and did not say why: reported, but never turned into a proposed correction.
    return row("no_longer_confirms", `${rule.name} v${rule.version} returned no confirming signal and gives no reason (it does not explain its checks)`);
  } catch (err) {
    const message = err instanceof QuotaExceeded ? `today's quota for ${err.provider} is spent` : err instanceof Error ? err.message : String(err);
    // One failed check settles it, even if a later check could not be run.
    if (failed().length) return noLonger(` (A further check could not be run: ${message}.)`);
    return row("cannot_recheck", message);
  }
}

const CONTRADICTED = "The data contradicts what this case said.";
const NOT_MET = "It does not meet the current, stricter standard.";

/** Recheck every selected case, oldest first. Reads the ledger; appends nothing. */
export async function recheck(o: RecheckOptions): Promise<RecheckRow[]> {
  let selected = o.ledger
    .list({ status: [...o.statuses] })
    .filter((f) => !o.rule || f.rule.name === o.rule)
    .filter((f) => !o.ids?.length || o.ids.some((id) => f.findingId.startsWith(id)))
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.findingId < b.findingId ? -1 : 1));
  if (o.after) {
    const i = selected.findIndex((f) => f.findingId.startsWith(o.after!));
    if (i < 0) throw new Error(`--after: no selected case starts with "${o.after}"`);
    selected = selected.slice(i + 1);
  }
  if (o.max !== undefined) selected = selected.slice(0, o.max);
  const rows: RecheckRow[] = [];
  let made = 0;
  let refused = 0;
  let resumeAfter: string | undefined;
  let before: string | undefined;
  const call: ToolCall = (tool, args) => {
    if (o.maxCalls !== undefined && made >= o.maxCalls) throw new BudgetSpent(o.maxCalls);
    made++;
    return o.call(tool, args);
  };
  for (const f of selected) {
    const r = await recheckOne(f, { ...o, call });
    if (r.verdict === "cannot_recheck" && r.why === new BudgetSpent(o.maxCalls ?? 0).message) {
      if (refused++ === 0) resumeAfter = before;
    }
    before = f.findingId;
    rows.push(r);
    o.log?.(`${VERDICT_WORDS[r.verdict].padEnd(19)} ${r.findingId.slice(0, 13)} [${r.status}] ${r.place} — ${r.why}`);
    if (o.delayMs && r.calls.length) await new Promise((res) => setTimeout(res, o.delayMs));
  }
  if (refused) o.stopped?.({ notReached: refused, ...(resumeAfter ? { last: resumeAfter } : {}) });
  return rows;
}

class BudgetSpent extends Error {
  constructor(n: number) {
    super(`this run's budget of ${n} data call(s) is spent`);
  }
}

export const VERDICT_WORDS: Record<RecheckVerdict, string> = {
  confirms: "still confirms",
  no_longer_confirms: "no longer confirms",
  cannot_recheck: "cannot be rechecked",
};

/** The proposals as a corrections file a person reviews, then applies with `terrakeep corrections`. */
export function proposedCorrections(rows: readonly RecheckRow[], source: string): { version: 1; source: string; corrections: Correction[] } | null {
  const corrections = rows.flatMap((r) => (r.proposal ? [r.proposal] : []));
  return corrections.length ? { version: 1, source, corrections } : null;
}
