// The reviewed account of a case: which text a reader is shown, what it rests on, and its date.
//
// A case keeps receiving evidence after it is published (the watch re-reads the place on every
// sweep), and its text can be rewritten by a correction. Neither may silently change what was
// reviewed. So the page never shows "the latest narration over all the evidence"; it shows
//
//   - the latest narration that an independent review approved (never an unreviewed rewrite),
//   - with the evidence that existed when that narration was written,
//   - dated by the latest observation in that evidence ("situation as of"),
//
// and everything appended later goes into a separate "since then" list that is explicitly not
// part of the reviewed text. Derived from the events alone, so anyone can recompute it.

import { CORRECTION_NOTE } from "./corrections.js";
import type { Evidence, FindingEvent } from "./schema.js";

type Narrated = Extract<FindingEvent, { kind: "narrated" }>;

export interface Account {
  /** The narration to show; null when the case has none. */
  narration: Narrated | null;
  /** True when an independent review approved `narration` after it was written. */
  reviewed: boolean;
  /** When that approving review was recorded. */
  reviewedAt: string | null;
  /** Evidence on record when `narration` was written (all of it when there is no narration), in log order. */
  evidence: Evidence[];
  /** The confirming signal, when it was recorded before `narration` (or there is no narration). */
  signal: Evidence | null;
  /** Evidence (and a confirming signal) appended after `narration` was written: not part of the reviewed text. */
  since: Evidence[];
  /** Date of the latest observation in the account's evidence: what "situation as of" prints. */
  asOf: string | null;
  /** A correction asked for a new text that no independent review has approved yet. */
  pending: null | { at: string; reason: string; rewritten: boolean };
  /** The shown narration was written because of this correction. */
  corrected: null | { at: string; reason: string };
  /** The latest moment a time-limited observation in this case was valid (evidence `validUntil`), if any. */
  validUntil: string | null;
}

const correctionReason = (e: FindingEvent): string | null =>
  e.kind === "reviewed" && e.actor.startsWith("reviewer:") && typeof e.note === "string" && e.note.startsWith(CORRECTION_NOTE) ? e.note.slice(CORRECTION_NOTE.length) : null;

/** Derive the account from a finding's events (log order). */
export function accountOf(events: readonly FindingEvent[]): Account {
  // Index of each narration, and of the review that approved it (same rule as the publish gate:
  // a publish verdict, after the narration, by someone other than its writer).
  const narrations: { i: number; ev: Narrated; approvedAt: number | null }[] = [];
  events.forEach((e, i) => {
    if (e.kind === "narrated") narrations.push({ i, ev: e, approvedAt: null });
    else if (e.kind === "reviewed" && narrations.length) {
      const last = narrations[narrations.length - 1]!;
      const approves = e.verdict ? e.verdict === "publish" : e.decision === "approve";
      if (approves && e.actor !== last.ev.actor && last.approvedAt === null) last.approvedAt = i;
    }
  });
  const published = events.findIndex((e) => e.kind === "status_changed" && e.to === "published");
  // The latest approved narration; before any approval exists, the text the case was published
  // with (older publish policies), else whatever was written last.
  const approved = [...narrations].reverse().find((n) => n.approvedAt !== null);
  const shown = approved ?? (published >= 0 ? [...narrations].reverse().find((n) => n.i < published) : undefined) ?? narrations[narrations.length - 1] ?? null;
  const cut = shown ? shown.i : events.length;

  const evidence: Evidence[] = [];
  const since: Evidence[] = [];
  let signal: Evidence | null = null;
  events.forEach((e, i) => {
    const into = i < cut ? evidence : since;
    if (e.kind === "created" || e.kind === "evidence_added") into.push(...e.evidence);
    else if (e.kind === "confirmed") {
      if (i < cut) signal = e.signal;
      else since.push(e.signal);
    }
  });

  const sig = signal as Evidence | null;
  const dates = [...evidence, ...(sig ? [sig] : [])].map((e) => e.datetime).sort();
  const limits = [...evidence, ...(sig ? [sig] : []), ...since].map((e) => e.validUntil).filter((x): x is string => !!x).sort();

  // Corrections: the last one before the shown narration explains why it was rewritten; one after it is still open.
  let corrected: Account["corrected"] = null;
  let pending: Account["pending"] = null;
  events.forEach((e, i) => {
    const reason = correctionReason(e);
    if (reason === null) return;
    if (shown && i < shown.i) corrected = { at: e.at, reason };
    else pending = { at: e.at, reason, rewritten: narrations.some((n) => n.i > i) };
  });

  return {
    narration: shown?.ev ?? null,
    reviewed: !!approved && shown === approved,
    reviewedAt: approved && shown === approved ? events[approved.approvedAt!]!.at : null,
    evidence,
    signal: sig,
    since,
    asOf: dates[dates.length - 1] ?? null,
    pending,
    corrected,
    validUntil: limits[limits.length - 1] ?? null,
  };
}
