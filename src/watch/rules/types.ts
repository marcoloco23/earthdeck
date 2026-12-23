// A rule is the deterministic layer's definition of "what counts". It names its primary
// detector, the *independent* signal that confirms it, the neighbourhood it baselines
// against, and — required — what it cannot see. No LLM is involved in any of this.

import type { Evidence, Finding, Geometry, Status } from "../../ledger/schema.js";
import type { BBox } from "../../types.js";
import type { WatchAoi } from "../watchlist.js";

/** Calls a TerraKeep tool by name and returns its parsed JSON result. Throws ToolError. */
export type ToolCall = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

export class ToolError extends Error {
  constructor(
    readonly tool: string,
    message: string,
    /** Upstream HTTP status / body when the tool reported one (quota detection). */
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(`${tool}: ${message}`);
    this.name = "ToolError";
  }
}

export interface RuleContext {
  aoi: WatchAoi;
  params: Record<string, unknown>;
  /** RFC 3339 "now" of the sweep — injected so runs are reproducible. */
  now: string;
  /** Last time this AOI×rule was swept successfully, or null. */
  since: string | null;
  call: ToolCall;
  /** The case this rule already has open on the AOI, if any. */
  open?: Finding;
  /** This rule's cases that are still open, on every AOI (its own included). */
  cases?: readonly Finding[];
  /** Set when an open case of a replaced version is judged again: the params it was opened with. */
  claim?: Record<string, unknown>;
  /** Say in plain words why there is no case or no second signal (sweep log; public reason on a case that is
   *  closed). `refuted`: the evidence contradicts what `claim` said, rather than falling short of a stricter bar. */
  note?(why: string, refuted?: boolean): void;
  /**
   * Optional: a rule says, in plain words a reader can be shown, how each check of its
   * confirmation came out — `fail` (this case does not pass it), `pass`, or `unknown` (cannot be
   * decided now: clouds, too early). Reporting only; it never changes what `confirm` returns.
   * `terrakeep recheck` listens; the sweep does not.
   */
  explain?: (check: string, outcome: "pass" | "fail" | "unknown", detail: string) => void;
  /**
   * Optional: evaluate every check even after one has failed, so `explain` can report all of
   * them (`terrakeep recheck --thorough`). The verdict must be the same either way.
   */
  thorough?: boolean;
}

export interface Candidate {
  title: string;
  summary: string;
  observedAt: string;
  evidence: Evidence[];
  /** Headline numbers the narration verifier can check against. */
  values: Record<string, number>;
  geometry?: Geometry;
  /** Regional baseline (the "did it move?" question). */
  baseline?: { metric: string; ringKm: number; aoiValue: number; regionalValue: number; ratio: number | null };
  /** Extra context lines the kernel appends to the finding's `context.notes`. */
  notes?: string[];
  /** Case-type tags for the finding on top of the AOI's (e.g. "new-flare", "improvement"). */
  tags?: string[];
  /** Where the candidate itself is, when that is more exact than the AOI's name. */
  place?: string;
  /** The candidate's own extent, when smaller than the AOI's box. */
  bbox?: BBox;
  /** More about the source of the AOI's open case: always added to it, whatever its cooldown. */
  followUp?: boolean;
}

export interface Confirmation {
  signal: Evidence;
  /** `method`: same provider, a different product or check (e.g. USGS review status, a data-stability re-read).
   *  `statistic`: no second measurement at all: the publisher's own release record of a reported statistic. */
  independence: "sensor" | "provider" | "revisit" | "method" | "human" | "statistic";
}

/** What `Rule.review` decided about a case that is already open: close it, with the reason and, if known, the outcome. */
export interface CaseReview {
  to: Extract<Status, "expired" | "false_positive" | "resolved" | "retracted">;
  reason: string;
  /** What happened, recorded on the case before it is closed. */
  evidence?: Evidence[];
}

export interface Rule {
  name: string;
  version: string;
  /**
   * Earlier versions whose checks no longer count. Their unpublished cases are closed at the next
   * sweep (or judged again, see `rechecksSuperseded`) and the places judged afresh under this version; a published one stays the AOI's open case.
   */
  supersedes?: string[];
  tier: 0 | 1 | 2 | 3;
  description: string;
  /** Required. What this rule cannot see, in plain words. */
  blindSpots: string[];
  /** Optional: narrow `blindSpots` to what applies to one case's params (e.g. one indicator). */
  blindSpotsFor?: (params: Record<string, unknown>) => string[];
  /** Env keys the rule needs (for doctor / graceful skip). */
  requires: string[];
  /** Subset of `requires` only the confirmation step spends (e.g. optical checks): when that
   *  provider is out of quota, detection still runs and confirmation is deferred. */
  confirmRequires?: string[];
  /** Alternative confirmers as env-key groups, preferred first (not part of `requires`): the
   *  confirmation is attempted while any one group has its keys and its provider has quota left. */
  confirmAnyOf?: string[][];
  /**
   * Look at each place once in this many hours instead of at every sweep: for sources that publish daily or slower.
   * Each place has its own fixed time in the cycle, so the calls spread over the day; a late sweep catches up, and a
   * failed or skipped check stays due. A candidate waiting for a second signal keeps the pace of `recheckDays`, if set.
   */
  everyHours?: number;
  /** Days before an open candidate's confirmation is worth retrying (default: every sweep). */
  recheckDays?(observedAt: string, now: string): number;
  /**
   * Look again at a case this rule (any version of it) still has open on the AOI, before anything
   * else runs: too old to act on, forecast window over, opened under checks since replaced. Null
   * leaves it alone. Runs every sweep, so keep it free of calls unless a case really needs one.
   */
  review?(ctx: RuleContext, finding: Finding): Promise<CaseReview | null>;
  /** Why no case may be opened with these params (reported as skipped, no calls made); null when one may. */
  skip?(params: Record<string, unknown>): string | null;
  /** Days after `observedAt` when a second signal can no longer count: a candidate that was
   *  checked and not confirmed by then expires, instead of waiting out the general TTL. Not for rules
   *  with `confirmRequires`/`confirmAnyOf`: a check put off for quota would look like a failed one. */
  confirmWithinDays?: number;
  /** With `supersedes`: instead of being closed unread, each unpublished case is judged again on its original
   *  dates when its pair comes up, then closed with what was found, or re-issued. `detect` must work for any past `now`. */
  rechecksSuperseded?: boolean;
  /** The cases describe another time than the sweep (last year's statistic): attach no El Niño state or current events. */
  noSweepContext?: boolean;
  /** `detect` asks its sources about the day in `ctx.now`, whatever its age (always so with `rechecksSuperseded`):
   *  `terrakeep recheck` then judges a case again from its first test on, not only from its second signal. */
  detectsPastDates?: boolean;
  /** Default neighbourhood ring for the regional baseline, km. */
  ringKm: number;
  defaults: Record<string, unknown>;
  detect(ctx: RuleContext): Promise<Candidate | null>;
  /** Try to confirm with an independent signal; null = not (yet) confirmable. */
  confirm(ctx: RuleContext, candidate: Pick<Candidate, "observedAt" | "evidence" | "values" | "geometry" | "baseline">): Promise<Confirmation | null>;
}

export function defineRule(rule: Rule): Rule {
  if (rule.blindSpots.length === 0) throw new Error(`rule ${rule.name}: blindSpots[] is required — every rule must say what it cannot see`);
  if (!/^\d+\.\d+$/.test(rule.version)) throw new Error(`rule ${rule.name}: version must be MAJOR.MINOR`);
  return rule;
}

/** Scene ids of eo_compare's provenance blocks (its `scenes` are `{ id, datetime, … }` objects). */
export function sceneIds(...provenance: ({ scenes?: { id: string }[] } | undefined)[]): string[] {
  return provenance.flatMap((p) => p?.scenes ?? []).map((s) => s.id);
}

// ---- small geo helpers shared by rules ---------------------------------------------------

/** Pad a bbox by `km` on every side (longitude padding corrected for latitude). */
export function ringBBox(bbox: BBox, km: number): BBox {
  const [w, s, e, n] = bbox;
  const lat = (s + n) / 2;
  const dLat = km / 111;
  const dLon = km / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return [Math.max(-180, w - dLon), Math.max(-90, s - dLat), Math.min(180, e + dLon), Math.min(90, n + dLat)];
}

export function bboxArea(bbox: BBox): number {
  return (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
}

export function bboxPolygon(bbox: BBox): Geometry {
  const [w, s, e, n] = bbox;
  return { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
}

export function dayStart(date: string): string {
  return `${date}T00:00:00Z`;
}

export function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
