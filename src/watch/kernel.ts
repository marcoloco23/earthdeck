// The Watch Kernel: deterministic, journaled, no LLM. For every AOI × rule it (1) tries to
// confirm an open candidate with the rule's independent signal, (2) otherwise runs the
// detector, (3) opens a finding with context + blind spots + regional baseline, (4) expires
// stale candidates, and (5) advances the watermark only on success — so a failed or late
// sweep self-heals next time instead of leaving a silent hole.

import { asOf } from "../clock.js";
import { pushFindingCard } from "../dashboard/push.js";
import { CANDIDATE_TTL_DAYS, TERMINAL_STATUSES, eventPayload, type Context, type Finding } from "../ledger/schema.js";
import type { Ledger } from "../ledger/store.js";
import { uuidv7 } from "../util.js";
import { createHash } from "node:crypto";
import type { ResponseCache } from "./cache.js";
import { Journal } from "./journal.js";
import { costOf, providersForRequires, PROVIDERS, QuotaExceeded, type QuotaGovernor } from "./quota.js";
import { bboxPolygon, ringBBox, ToolError, type Candidate, type Confirmation, type Rule, type RuleContext, type ToolCall } from "./rules/types.js";
import type { WatchAoi, Watchlist } from "./watchlist.js";

export interface SweepOptions {
  watchlists: Watchlist[];
  rules: ReadonlyMap<string, Rule>;
  ledger: Ledger;
  journal: Journal;
  call: ToolCall;
  now?: string;
  dryRun?: boolean;
  /** Only these rule names (default all). */
  onlyRules?: string[];
  /** Cap on AOI×rule pairs per sweep (quota protection). */
  maxPairs?: number;
  /** Pause between pairs, ms (be polite to the data APIs). */
  delayMs?: number;
  /** Env presence check for rule.requires; default reads process.env. */
  hasKey?: (name: string) => boolean;
  log?: (line: string) => void;
  /** Only pairs in this shard: stable hash(aoi.id, rule) mod count === index. */
  shard?: Shard;
  /** Wall-clock deadline (ms since epoch): stop opening new pairs when the next might not fit. */
  deadline?: number;
  /** Clock for the deadline (default Date.now). */
  clock?: () => number;
  /** Per-day provider caps; pairs needing an exhausted provider are skipped `quota:<provider>`. */
  quota?: QuotaGovernor;
  /** Answers kept from earlier sweeps, asked before the quota is. */
  cache?: ResponseCache;
}

export interface Shard {
  index: number;
  count: number;
}

/** `"3/8"` → { index: 3, count: 8 }. */
export function parseShard(s: string): Shard {
  const m = /^(\d+)\/(\d+)$/.exec(s.trim());
  const index = m ? Number(m[1]) : NaN;
  const count = m ? Number(m[2]) : NaN;
  if (!m || count < 1 || index >= count) throw new Error(`--shard must be i/n with 0 ≤ i < n (got "${s}")`);
  return { index, count };
}

/** Deterministic shard of an AOI×rule pair (sha256, first 32 bits). */
export function shardOf(aoiId: string, rule: string, count: number): number {
  return createHash("sha256").update(`${aoiId}\n${rule}`).digest().readUInt32BE(0) % count;
}

/**
 * With one check per `everyHours`, is a place last checked at `last` due at `now`? Each place has its own fixed time in the
 * cycle (from the same hash as its shard, other bits) and is due once that time has passed since the last check.
 */
export function dueAgain(aoiId: string, rule: string, everyHours: number, last: string, now: string): boolean {
  const cycle = everyHours * 3_600_000;
  const phase = (createHash("sha256").update(`${aoiId}\n${rule}`).digest().readUInt32BE(4) / 2 ** 32) * cycle;
  const nth = (at: string) => Math.floor((Date.parse(at) - phase) / cycle);
  return nth(now) > nth(last);
}

export interface SweepReport {
  sweepId: string;
  startedAt: string;
  finishedAt: string;
  pairs: number;
  /** Pairs left out because their rule looks once in `everyHours` and has done so. */
  notDue: number;
  created: string[];
  confirmed: string[];
  evidenceAdded: string[];
  expired: string[];
  /** Open cases of a replaced rule version that the current one contradicts (closed as false positives). */
  rejected: string[];
  gaps: { aoi: string; rule: string; message: string }[];
  skipped: { aoi: string; rule: string; reason: string }[];
  dryRun: boolean;
  /** Set when the deadline stopped the sweep early: `done` of `total` pairs were visited. */
  budgetExhausted?: { done: number; total: number };
}

export async function sweep(o: SweepOptions): Promise<SweepReport> {
  const now = o.now ?? new Date().toISOString();
  const sweepId = uuidv7();
  const log = o.log ?? (() => {});
  const hasKey = o.hasKey ?? ((n) => Boolean(process.env[n]));
  const report: SweepReport = { sweepId, startedAt: now, finishedAt: now, pairs: 0, notDue: 0, created: [], confirmed: [], evidenceAdded: [], expired: [], rejected: [], gaps: [], skipped: [], dryRun: Boolean(o.dryRun) };
  o.journal.append({ t: now, sweepId, kind: "sweep_start", dryRun: report.dryRun });

  // Memoize per-sweep context that doesn't depend on the AOI (ENSO is global).
  let enso: Context["enso"] | null | undefined;
  // One wrapper per rule: the rule's per-provider sub-cap (quota.caps.perRule) is enforced
  // here, since only the kernel knows which rule a tool call is spent for.
  const callFor = (rule: string): ToolCall => {
    const wrapped: ToolCall & { base?: ToolCall } = async (tool, args) => {
    const t0 = Date.now();
    const kept = o.cache?.get(tool, args);
    if (kept) {
      o.journal.append({ t: new Date().toISOString(), sweepId, kind: "tool_call", tool, args, ms: 0, responseSha256: Journal.hash(kept.value), cachedFrom: kept.fetchedAt });
      return kept.value;
    }
    const cost = o.quota ? costOf(tool, args) : null;
    try {
      if (cost) {
        if (o.quota!.blocked(cost.provider, cost.units, rule)) throw new QuotaExceeded(tool, cost.provider);
        o.quota!.chargeRule(rule, cost.provider, cost.units);
      }
      const res = await o.call(tool, args);
      o.journal.append({ t: new Date().toISOString(), sweepId, kind: "tool_call", tool, args, ms: Date.now() - t0, responseSha256: Journal.hash(res) });
      o.cache?.put(tool, args, res);
      return res;
    } catch (err) {
      o.journal.append({ t: new Date().toISOString(), sweepId, kind: "tool_call", tool, args, ms: Date.now() - t0, message: String(err) });
      throw err instanceof ToolError ? err : new ToolError(tool, err instanceof Error ? err.message : String(err));
    }
    };
    wrapped.base = o.call; // lets rules memoise per sweep across their per-rule wrappers
    return wrapped;
  };

  // Housekeeping first: candidates past their TTL expire (GLAD's rule), regardless of watchlists.
  for (const f of o.ledger.list({ status: ["candidate"] })) {
    if (Date.parse(now) - Date.parse(f.createdAt) > CANDIDATE_TTL_DAYS * 86_400_000) {
      if (!report.dryRun) o.ledger.append({ kind: "status_changed", findingId: f.findingId, actor: `system:kernel@1.0`, from: "candidate", to: "expired", reason: `no independent confirmation within ${CANDIDATE_TTL_DAYS} days`, at: now });
      report.expired.push(f.findingId);
      o.journal.append({ t: now, sweepId, kind: "expired", findingId: f.findingId });
    }
  }

  /** Cases a rule's review closed this sweep (a dry run leaves them open in the ledger). */
  const closed = new Set<string>();

  // Unpublished cases of a superseded rule version are closed, not carried over: the new version
  // judges the place from scratch when its pair comes up.
  for (const f of o.ledger.list({ status: ["candidate", "confirmed"] })) {
    if (!superseded(f) || o.rules.get(f.rule.name)!.rechecksSuperseded) continue;
    const reason = `opened under ${f.rule.name}@${f.rule.version}, whose checks were replaced; the place is judged again under ${f.rule.name}@${o.rules.get(f.rule.name)!.version}`;
    if (!report.dryRun) o.ledger.append({ kind: "status_changed", findingId: f.findingId, actor: `system:kernel@1.0`, from: f.status, to: "expired", reason, at: now });
    report.expired.push(f.findingId);
    o.journal.append({ t: now, sweepId, kind: "expired", findingId: f.findingId, message: reason });
  }

  const pairs: { aoi: WatchAoi; ruleName: string; params: Record<string, unknown> }[] = [];
  for (const wl of o.watchlists)
    for (const aoi of wl.aois)
      for (const r of aoi.rules) {
        if (o.onlyRules && !o.onlyRules.includes(r.name)) continue;
        if (o.shard && shardOf(aoi.id, r.name, o.shard.count) !== o.shard.index) continue;
        if (!due(aoi.id, r.name)) {
          report.notDue++;
          continue;
        }
        pairs.push({ aoi, ruleName: r.name, params: r.params });
      }
  // Least-recently-swept first (never-swept first of all), so a budget- or quota-cut sweep
  // rotates through the list instead of starving its tail. Stable for equal watermarks.
  // Open candidates rank by their last confirmation attempt instead: a deferred one is swept
  // every time, so its watermark can't tell it apart from one that was really checked.
  const lastSwept = ({ aoi, ruleName }: (typeof pairs)[number]) => {
    const rule = o.rules.get(ruleName);
    const waiting = rule !== undefined && openFinding(rule, aoi.id)?.status === "candidate";
    return o.journal.watermark(aoi.id, waiting ? confirmKey(ruleName) : ruleName) ?? "";
  };
  pairs.sort((a, b) => (lastSwept(a) < lastSwept(b) ? -1 : lastSwept(a) > lastSwept(b) ? 1 : 0));
  const capped = o.maxPairs ? pairs.slice(0, o.maxPairs) : pairs;
  report.pairs = capped.length;

  const exhaustionNoted = new Set<string>();
  const clock = o.clock ?? Date.now;
  let longestPairMs = 0;
  for (const [i, { aoi, ruleName, params }] of capped.entries()) {
    if (i > 0 && o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
    // Budget: open the next pair only if one more (as long as the slowest so far) still fits.
    const pairStart = clock();
    if (o.deadline !== undefined && pairStart + longestPairMs > o.deadline) {
      report.budgetExhausted = { done: i, total: capped.length };
      o.journal.append({ t: new Date().toISOString(), sweepId, kind: "budget_exhausted", done: i, total: capped.length });
      log(`budget exhausted: ${i} of ${capped.length} pairs done`);
      break;
    }
    try {
      await runPair(aoi, ruleName, params);
    } finally {
      longestPairMs = Math.max(longestPairMs, clock() - pairStart);
    }
  }

  /** Is it time to look at this pair? A replay asks about every instant it is given. */
  function due(aoiId: string, ruleName: string): boolean {
    const rule = o.rules.get(ruleName);
    const last = o.journal.watermark(aoiId, ruleName);
    if (!rule?.everyHours || !last || asOf() !== null) return true;
    if (rule.recheckDays && openFinding(rule, aoiId)?.status === "candidate") return true;
    return dueAgain(aoiId, ruleName, rule.everyHours, last, now);
  }

  /** The non-terminal finding this rule already has on the AOI, if any. */
  function openFinding(rule: Rule, aoiId: string): Finding | undefined {
    for (const version of [rule.version, ...(rule.supersedes ?? [])]) {
      const id = o.journal.findingFor(Journal.findingKey(rule.name, version, aoiId));
      const f = id ? o.ledger.get(id) : undefined;
      if (f && !TERMINAL_STATUSES.includes(f.status) && !superseded(f) && !closed.has(f.findingId)) return f;
    }
    return undefined;
  }

  /** An unpublished case of a rule version that its successor replaced. */
  function superseded(f: Finding): boolean {
    return (f.status === "candidate" || f.status === "confirmed") && o.rules.get(f.rule.name)?.supersedes?.includes(f.rule.version) === true;
  }

  /** Let the rule look again at every case it still has open here, whichever version opened it. */
  async function reviewOpen(rule: Rule, ctx: RuleContext, actor: string): Promise<void> {
    if (!rule.review) return;
    for (const f of o.ledger.list()) {
      if (f.rule.name !== rule.name || f.aoi?.id !== ctx.aoi.id || TERMINAL_STATUSES.includes(f.status) || superseded(f)) continue;
      const r = await rule.review(ctx, f);
      if (!r) continue;
      if (!report.dryRun) {
        const known = new Set(f.evidence.map((e) => e.id));
        const evidence = (r.evidence ?? []).filter((e) => !known.has(e.id));
        if (evidence.length) o.ledger.append({ kind: "evidence_added", findingId: f.findingId, actor, evidence, at: now });
        if (r.to === "retracted") o.ledger.append({ kind: "retracted", findingId: f.findingId, actor, reason: r.reason, at: now });
        else o.ledger.append({ kind: "status_changed", findingId: f.findingId, actor, from: f.status, to: r.to, reason: r.reason, at: now });
      }
      closed.add(f.findingId);
      report.expired.push(f.findingId);
      o.journal.append({ t: now, sweepId, kind: "expired", aoi: ctx.aoi.id, rule: rule.name, findingId: f.findingId, message: `${f.status} → ${r.to}: ${r.reason}` });
      log(`– ${rule.name} @ ${ctx.aoi.id}: ${f.status} → ${r.to} (${r.reason})`);
    }
  }

  /** If `reason` ("quota:<provider>", "; "-joined) is a spent monthly quota, record that gap once per sweep. */
  function noteExhausted(reason: string): void {
    for (const p of PROVIDERS) {
      const until = o.quota?.exhaustedUntil(p);
      if (!until || exhaustionNoted.has(p) || !reason.split("; ").includes(`quota:${p}`)) continue;
      exhaustionNoted.add(p);
      const message = `${p}: monthly quota used up — no calls until ${until}; checks that need it are not being done`;
      report.gaps.push({ aoi: "*", rule: "*", message });
      o.journal.append({ t: now, sweepId, kind: "gap", message, provider: p, until });
      log(`✗ ${message}`);
    }
  }

  /** Why no confirmer of this rule can be asked right now, or null when one can. */
  function confirmBlocked(rule: Rule): string | null {
    const spent = (keys: readonly string[]) => (o.quota ? (providersForRequires(keys).map((p) => o.quota!.blocked(p, 1, rule.name)).find(Boolean) ?? null) : null);
    const required = spent(rule.confirmRequires ?? []);
    if (required || !rule.confirmAnyOf) return required;
    const reasons = rule.confirmAnyOf.map((keys) => {
      const missing = keys.filter((key) => !hasKey(key));
      return missing.length ? `missing ${missing.join(", ")}` : spent(keys);
    });
    return reasons.includes(null) ? null : reasons.join("; ");
  }

  /** Ask for the independent signal; null = not confirmed, or put off because no quota is left. */
  async function tryConfirm(rule: Rule, ctx: RuleContext, candidate: Parameters<Rule["confirm"]>[1]): Promise<Confirmation | null> {
    const defer = (reason: string): null => {
      log(`· ${rule.name} @ ${ctx.aoi.id}: confirmation deferred (${reason})`);
      noteExhausted(reason);
      return null;
    };
    const blocked = confirmBlocked(rule);
    if (blocked) return defer(blocked);
    try {
      const conf = await rule.confirm(ctx, candidate);
      stampConfirm(now);
      return conf;
    } catch (err) {
      // Only a confirm-only provider running dry is a deferral; otherwise the whole pair is skipped.
      if (err instanceof QuotaExceeded) {
        if (rule.confirmAnyOf || rule.confirmRequires) return defer(`quota:${err.provider}`);
        throw err;
      }
      // A failed check is due again after a day, behind the candidates never checked at all.
      const wait = Math.max(0, (rule.recheckDays?.(candidate.observedAt, now) ?? 0) - 1);
      stampConfirm(new Date(Date.parse(now) - wait * 86_400_000).toISOString());
      throw err;
    }
    function stampConfirm(at: string): void {
      if (!report.dryRun) o.journal.setWatermark(ctx.aoi.id, confirmKey(rule.name), at);
    }
  }

  /** The AOI's superseded cases that this rule judges again. */
  function toRecheck(rule: Rule, aoiId: string): Finding[] {
    return rule.rechecksSuperseded ? o.ledger.list().filter((f) => f.rule.name === rule.name && f.aoi?.id === aoiId && superseded(f)) : [];
  }

  /** Is the rule's window for a second signal over? */
  function tooLate(rule: Rule, observedAt: string): boolean {
    return rule.confirmWithinDays !== undefined && Date.parse(now) - Date.parse(observedAt) > rule.confirmWithinDays * 86_400_000;
  }

  function close(rule: Rule, aoiId: string, f: Finding, to: "expired" | "false_positive", reason: string): void {
    if (!report.dryRun) o.ledger.append({ kind: "status_changed", findingId: f.findingId, actor: `system:${rule.name}@${rule.version}`, from: f.status, to, reason: reason.slice(0, 2000), at: now });
    report[to === "expired" ? "expired" : "rejected"].push(f.findingId);
    o.journal.append({ t: now, sweepId, kind: "expired", aoi: aoiId, rule: rule.name, findingId: f.findingId, to, message: reason });
    log(`− ${rule.name} @ ${aoiId}: ${f.status} case closed as ${to} — ${reason}`);
  }

  /**
   * Judge an open case of a replaced rule version by the current one, on its original dates, and close
   * it: `false_positive` only if the new evidence contradicts what it said, `expired` if it merely
   * misses the stricter bar, or re-issued with the new evidence if it passes every test. False = still
   * waiting for a second signal. A failed call throws: the case stays open and is tried again next sweep.
   */
  async function recheckSuperseded(rule: Rule, sweepCtx: RuleContext, old: Finding): Promise<boolean> {
    const version = `${rule.name}@${rule.version}`;
    const day = old.observedAt.slice(0, 10);
    const again = `Checked again for ${day} under version ${rule.version} of this rule.`;
    let why = "It does not meet the current standard.";
    let refuted = false;
    const ctx: RuleContext = { ...sweepCtx, claim: old.rule.params ?? {}, note: (w, r) => void ([why, refuted] = [w, r === true]) };
    const candidate = await rule.detect({ ...ctx, now: `${day}T23:59:59Z` });
    if (!candidate) {
      close(rule, ctx.aoi.id, old, refuted ? "false_positive" : "expired", `${again} ${why}`);
      return true;
    }
    why = "No second signal in time.";
    const conf = await rule.confirm(ctx, candidate);
    if (!conf) {
      if (!tooLate(rule, candidate.observedAt)) {
        log(`· ${rule.name} @ ${ctx.aoi.id}: ${old.rule.version} case passes ${version}, no second signal yet`);
        return false;
      }
      close(rule, ctx.aoi.id, old, "expired", `${again} ${why}`);
      return true;
    }
    const findingId = uuidv7();
    // The wider picture belongs to the original dates; the regional baseline is the new measurement.
    const context: Context = { ...old.context, baseline: candidate.baseline, notes: [...(old.context?.notes ?? []).slice(0, 18), `Re-issue of case ${old.findingId}, checked again under ${version}`] };
    const created = createdEvent(rule, ctx, findingId, candidate, context);
    if (report.dryRun) eventPayload.parse({ ...created, v: 1, eventId: uuidv7(), prev: null });
    else {
      o.ledger.append(created);
      o.ledger.append({ kind: "confirmed", findingId, actor: created.actor, signal: conf.signal, independence: conf.independence, at: now });
    }
    report.created.push(findingId);
    report.confirmed.push(findingId);
    o.journal.append({ t: now, sweepId, kind: "created", aoi: ctx.aoi.id, rule: rule.name, findingId, reissueOf: old.findingId });
    o.journal.append({ t: now, sweepId, kind: "confirmed", aoi: ctx.aoi.id, rule: rule.name, findingId });
    close(rule, ctx.aoi.id, old, "expired", `${again} It holds, and is re-issued as case ${findingId} with evidence anyone can fetch again.`);
    return true;
  }

  function createdEvent(rule: Rule, { aoi, params }: RuleContext, findingId: string, candidate: Candidate, context: Context) {
    return {
      kind: "created" as const,
      findingId,
      actor: `system:${rule.name}@${rule.version}`,
      rule: { name: rule.name, version: rule.version, params: { ...rule.defaults, ...params } },
      title: candidate.title,
      summary: candidate.summary,
      tier: rule.tier,
      geometry: candidate.geometry ?? bboxPolygon(aoi.bbox),
      bbox: candidate.bbox ?? aoi.bbox,
      // Case tags = the AOI tags + what the rule learned about this candidate (e.g. new-flare, improvement).
      aoi: { id: aoi.id, name: candidate.place ?? aoi.name, tags: [...(aoi.control ? [...aoi.tags, "control"] : aoi.tags), ...(candidate.tags ?? [])] },
      observedAt: candidate.observedAt,
      evidence: candidate.evidence,
      context,
      blindSpots: rule.blindSpotsFor?.({ ...rule.defaults, ...params }) ?? rule.blindSpots,
      at: now,
    };
  }

  async function runPair(aoi: WatchAoi, ruleName: string, params: Record<string, unknown>): Promise<void> {
    const rule = o.rules.get(ruleName);
    if (!rule) {
      report.gaps.push({ aoi: aoi.id, rule: ruleName, message: "unknown rule" });
      o.journal.append({ t: now, sweepId, kind: "gap", aoi: aoi.id, rule: ruleName, message: "unknown rule" });
      return;
    }
    const missing = rule.requires.filter((k) => !hasKey(k));
    if (missing.length) {
      report.skipped.push({ aoi: aoi.id, rule: ruleName, reason: `missing ${missing.join(", ")}` });
      o.journal.append({ t: now, sweepId, kind: "skip", aoi: aoi.id, rule: ruleName, message: `missing ${missing.join(", ")}` });
      return;
    }
    const call = callFor(rule.name);
    try {
      await reviewOpen(rule, { aoi, params, now, since: o.journal.watermark(aoi.id, rule.name), call }, `system:${rule.name}@${rule.version}`);
    } catch (err) {
      // The case stays as it is and is looked at again next sweep; the place is still judged now.
      const message = `review of an open case failed: ${err instanceof Error ? err.message : String(err)}`;
      report.gaps.push({ aoi: aoi.id, rule: rule.name, message });
      o.journal.append({ t: now, sweepId, kind: "gap", aoi: aoi.id, rule: rule.name, message });
    }
    const unfit = rule.skip?.(params);
    if (unfit) {
      report.skipped.push({ aoi: aoi.id, rule: ruleName, reason: unfit });
      o.journal.append({ t: now, sweepId, kind: "skip", aoi: aoi.id, rule: ruleName, message: unfit });
      return;
    }
    // Only detect-time providers gate the pair; confirm-only providers defer confirmation instead.
    const detectRequires = rule.requires.filter((k) => !(rule.confirmRequires ?? []).includes(k));
    const open = openFinding(rule, aoi.id);
    // An open candidate is only confirmed, not detected: its calls are gated one by one instead.
    const quotaBlock = o.quota && open?.status !== "candidate" ? providersForRequires(detectRequires).map((p) => o.quota!.blocked(p, 1, rule.name)).find(Boolean) : null;
    if (quotaBlock) {
      noteExhausted(quotaBlock);
      report.skipped.push({ aoi: aoi.id, rule: ruleName, reason: quotaBlock });
      o.journal.append({ t: now, sweepId, kind: "skip", aoi: aoi.id, rule: ruleName, message: quotaBlock });
      return;
    }
    let why = "";
    const ctx: RuleContext = { aoi, params, now, since: o.journal.watermark(aoi.id, rule.name), call, open, cases: o.ledger.list().filter((f) => f.rule.name === rule.name && !TERMINAL_STATUSES.includes(f.status) && !superseded(f)), note: (w) => void (why = w) };
    const key = Journal.findingKey(rule.name, rule.version, aoi.id);
    const actor = `system:${rule.name}@${rule.version}`;

    try {
      for (const old of toRecheck(rule, aoi.id)) {
        // One open case at a time: a case still inside its confirmation window is settled before looking for a new one.
        if (await recheckSuperseded(rule, ctx, old)) continue;
        o.journal.setWatermark(aoi.id, rule.name, now);
        return;
      }

      if (open?.status === "candidate") {
        // An unconfirmed candidate: try the independent signal again.
        const lastCheck = o.journal.watermark(aoi.id, confirmKey(rule.name));
        const every = rule.recheckDays?.(open.observedAt, now) ?? 0;
        if (lastCheck && Date.parse(now) - Date.parse(lastCheck) < every * 86_400_000) {
          log(`· ${rule.name} @ ${aoi.id}: candidate, checked ${lastCheck.slice(0, 10)}, next check after ${every} d`);
          o.journal.setWatermark(aoi.id, rule.name, now);
          return;
        }
        const conf = await tryConfirm(rule, ctx, confirmInput(open));
        if (conf) {
          if (!report.dryRun) o.ledger.append({ kind: "confirmed", findingId: open.findingId, actor, signal: conf.signal, independence: conf.independence, at: now });
          report.confirmed.push(open.findingId);
          o.journal.append({ t: now, sweepId, kind: "confirmed", aoi: aoi.id, rule: rule.name, findingId: open.findingId });
          log(`✓ confirmed ${rule.name} @ ${aoi.id} (${conf.independence})`);
          await card(open.findingId, o.ledger, report.dryRun);
        } else if (tooLate(rule, open.observedAt)) {
          close(rule, aoi.id, open, "expired", why || `No second signal within ${rule.confirmWithinDays} days.`);
        } else log(`· ${rule.name} @ ${aoi.id}: candidate, no independent signal yet`);
        o.journal.setWatermark(aoi.id, rule.name, now);
        return;
      }

      const candidate = await rule.detect(ctx);
      if (!candidate) {
        log(`· ${rule.name} @ ${aoi.id}: quiet${why ? ` (${why})` : ""}`);
        o.journal.setWatermark(aoi.id, rule.name, now);
        return;
      }
      o.journal.append({ t: now, sweepId, kind: "candidate", aoi: aoi.id, rule: rule.name, values: candidate.values });

      const withinCooldown = open && Date.parse(now) - Date.parse(open.updatedAt) < aoi.cooldownDays * 86_400_000;
      if (open && (withinCooldown || candidate.followUp)) {
        // Same story continuing: add evidence to the open case, don't open a duplicate.
        const fresh = candidate.evidence.filter((e) => !open.evidence.some((x) => x.id === e.id));
        if (fresh.length && !report.dryRun) o.ledger.append({ kind: "evidence_added", findingId: open.findingId, actor, evidence: fresh, at: now });
        if (fresh.length) {
          report.evidenceAdded.push(open.findingId);
          o.journal.append({ t: now, sweepId, kind: "evidence_added", aoi: aoi.id, rule: rule.name, findingId: open.findingId });
        }
        log(`+ ${rule.name} @ ${aoi.id}: ${fresh.length} new evidence on open case`);
        if (!report.dryRun) o.journal.setWatermark(aoi.id, rule.name, now);
        return;
      }

      // New finding: context first (best-effort), then the created event, then a confirmation attempt.
      const context: Context = { notes: [] };
      if (candidate.baseline) context.baseline = candidate.baseline;
      if (!rule.noSweepContext && enso === undefined) {
        try {
          const e = (await call("enso", { months: 12 })) as { phase: string; latest: { oni: number } };
          enso = { phase: e.phase, oni: e.latest.oni };
        } catch {
          enso = null;
        }
      }
      if (enso && !rule.noSweepContext) context.enso = enso;
      if (!rule.noSweepContext) try {
        const ev = (await call("events", { bbox: ringBBox(candidate.bbox ?? aoi.bbox, 100), days: 30, limit: 20 })) as { events: { id: string; title: string; category: string }[] };
        context.events = ev.events.slice(0, 20).map((e) => ({ id: e.id, title: e.title, category: e.category }));
      } catch {
        context.notes!.push("EONET context unavailable at sweep time");
      }
      for (const note of candidate.notes ?? []) context.notes!.push(note.slice(0, 500));
      if (aoi.control) context.notes!.push("CONTROL AOI: expected quiet — this finding counts against the rule's error rate");
      if (context.notes!.length === 0) delete context.notes;

      const findingId = uuidv7();
      const created = createdEvent(rule, ctx, findingId, candidate, context);
      if (report.dryRun) {
        // A dry run must still fail where the real run would: validate against the contract
        // (with the envelope fields Ledger.append would add).
        eventPayload.parse({ ...created, v: 1, eventId: uuidv7(), prev: null });
      } else {
        o.ledger.append(created);
        o.journal.setFinding(key, findingId);
      }
      report.created.push(findingId);
      o.journal.append({ t: now, sweepId, kind: "created", aoi: aoi.id, rule: rule.name, findingId, control: aoi.control });
      log(`● ${rule.name} @ ${aoi.id}: candidate opened${aoi.control ? " (CONTROL — counts as a false positive)" : ""}`);

      const conf = await tryConfirm(rule, ctx, candidate);
      if (conf) {
        if (!report.dryRun) o.ledger.append({ kind: "confirmed", findingId, actor, signal: conf.signal, independence: conf.independence, at: now });
        report.confirmed.push(findingId);
        o.journal.append({ t: now, sweepId, kind: "confirmed", aoi: aoi.id, rule: rule.name, findingId });
        log(`✓ confirmed ${rule.name} @ ${aoi.id} (${conf.independence})`);
      }
      await card(findingId, o.ledger, report.dryRun);
      // A dry run opened nothing: the pair stays due, so the next real sweep does.
      if (!report.dryRun) o.journal.setWatermark(aoi.id, rule.name, now);
    } catch (err) {
      if (err instanceof QuotaExceeded) {
        // Cap reached mid-pair: a skip, not a gap — watermark untouched, retried on a later day.
        noteExhausted(`quota:${err.provider}`);
        report.skipped.push({ aoi: aoi.id, rule: rule.name, reason: `quota:${err.provider}` });
        o.journal.append({ t: now, sweepId, kind: "skip", aoi: aoi.id, rule: rule.name, message: `quota:${err.provider}` });
        log(`○ ${rule.name} @ ${aoi.id}: quota:${err.provider}`);
        return;
      }
      // A failed pair is a coverage gap: recorded, watermark untouched, sweep continues.
      const message = err instanceof Error ? err.message : String(err);
      report.gaps.push({ aoi: aoi.id, rule: rule.name, message });
      o.journal.append({ t: now, sweepId, kind: "gap", aoi: aoi.id, rule: rule.name, message });
      log(`✗ ${rule.name} @ ${aoi.id}: ${message}`);
    }
  }

  report.finishedAt = new Date().toISOString();
  o.journal.append({ t: report.finishedAt, sweepId, kind: "sweep_end", ...summary(report) });
  o.journal.heartbeat(sweepId, report.finishedAt, summary(report));
  return report;
}

/** Journal watermark name for "last time this rule's confirmation was tried on the AOI". */
const confirmKey = (rule: string): string => `${rule}#confirm`;

function summary(r: SweepReport): Record<string, unknown> {
  return { pairs: r.pairs, notDue: r.notDue, created: r.created.length, confirmed: r.confirmed.length, evidenceAdded: r.evidenceAdded.length, expired: r.expired.length, rejected: r.rejected.length, gaps: r.gaps.length, skipped: r.skipped.length, dryRun: r.dryRun, ...(r.budgetExhausted ? { budgetExhausted: r.budgetExhausted } : {}) };
}

function valuesOf(f: Pick<Finding, "evidence">): Record<string, number> {
  return Object.assign({}, ...f.evidence.map((e) => e.values ?? {})) as Record<string, number>;
}

/**
 * What a rule's `confirm` is given for an open finding. `terrakeep recheck` builds its question
 * with this too (passing the evidence the case held when it was first confirmed), so a recheck
 * asks the rule exactly what the sweep asked.
 */
export function confirmInput(f: Finding, evidence: Finding["evidence"] = f.evidence): Parameters<Rule["confirm"]>[1] {
  return { observedAt: f.observedAt, evidence, values: valuesOf({ evidence }), geometry: f.geometry, baseline: f.context?.baseline };
}

/** Best-effort dashboard card for a finding (never blocks the sweep). */
async function card(findingId: string, ledger: Ledger, dryRun: boolean): Promise<void> {
  if (dryRun) return;
  const f = ledger.get(findingId);
  if (!f) return;
  await pushFindingCard(f);
}
