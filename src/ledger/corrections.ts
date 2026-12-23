// Corrections: how the ledger says "we were wrong" (TRUST.md, "Correcting a case"). A reviewed
// corrections file lists `{ findingId, action, reason }`; this module turns it into the events
// the ledger would append, and appends them. Nothing is ever deleted or rewritten:
//
//   retract    → `retracted` (reason)                      the case is withdrawn, and stays public
//   supersede  → `retracted` (reason, supersededBy)        withdrawn because another case replaces it
//   expire     → `status_changed` candidate|confirmed → expired (reason)   an unpublished case is dropped
//   reinstate  → `reinstated` (from, reason)                a never-published case a machine closed by mistake
//                is open again as `confirmed`; the closing events stay in the log (schema.ts, checkReinstate)
//   renarrate  → `reviewed` (hold, "correction: <reason>") by the deciding reviewer, then a fresh
//                `narrated` by the fixed template. The new text is NOT current until an independent
//                review approves it; until then the page keeps the last reviewed text and says a
//                correction is pending (src/ledger/account.ts decides what is shown).
//
// The whole file is planned against the ledger first. If any entry is refused — an unknown id,
// a move the trust contract forbids, a finding listed twice — nothing is appended at all.
// Applying a file twice appends nothing the second time. Every event is signed by the ledger
// key and records who decided: the actor `reviewer:<handle>`.

import { z } from "zod";
import { applyEvent, checkAppend, checkReferences, eventPayload, TERMINAL_STATUSES, type Finding, type FindingEvent } from "./schema.js";
import type { EventInput, Ledger } from "./store.js";
import { nowIso, uuidv7 } from "../util.js";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "findingId must be a full UUID");
/** Shown on the case page, so: plain sentences, facts only. */
const reason = z.string().trim().min(10, "give a reason a reader can understand").max(1000);

export const correction = z.discriminatedUnion("action", [
  z.object({ findingId: uuid, action: z.literal("retract"), reason }).strict(),
  z.object({ findingId: uuid, action: z.literal("supersede"), supersededBy: uuid, reason }).strict(),
  z.object({ findingId: uuid, action: z.literal("expire"), reason }).strict(),
  z.object({ findingId: uuid, action: z.literal("renarrate"), reason }).strict(),
  z.object({ findingId: uuid, action: z.literal("reinstate"), reason }).strict(),
]);
export type Correction = z.infer<typeof correction>;

export const correctionsFile = z
  .object({
    version: z.literal(1),
    /** Where the decisions come from (an audit, a recheck run): free text, not signed. */
    source: z.string().max(500).optional(),
    corrections: z.array(correction).min(1).max(2000),
  })
  .strict();
export type CorrectionsFile = z.infer<typeof correctionsFile>;

/** A neutral handle for whoever decided — a role or a review id, never a person's name. */
export const REVIEWER_HANDLE = /^[a-z0-9][a-z0-9._-]{1,62}$/;

/** `audit-2026-12-22` → `reviewer:audit-2026-12-22`. */
export function reviewerActor(handle: string): string {
  if (!REVIEWER_HANDLE.test(handle)) throw new Error(`--reviewer must be a neutral handle like "audit-2026-12-22" (lower-case letters, digits, . _ -), got "${handle}"`);
  return `reviewer:${handle}`;
}

/** Parse a corrections file; throws one readable message. */
export function parseCorrections(raw: unknown): CorrectionsFile {
  const r = correctionsFile.safeParse(raw);
  if (!r.success) throw new Error(`corrections file: ${r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  return r.data;
}

/** What a template narration contributes to a `narrated` event (src/analyst/analyst.ts builds it). */
export interface NarratedBody {
  actor: string;
  text: string;
  template: { name: string; version: string };
  promptSha256: string;
  evidenceRefs: string[];
}

export interface PlanOptions {
  /** `reviewer:<handle>` — who decided. */
  actor: string;
  /** The template narrator; `renarrate` is refused without it. Throws when it cannot write the case. */
  narrate?: (f: Finding) => NarratedBody;
}

export interface PlannedCorrection {
  index: number;
  correction: Correction;
  title: string;
  status: Finding["status"];
  /** Events to append, in order. Empty = already applied. */
  events: EventInput[];
}
export interface CorrectionsPlan {
  ok: boolean;
  items: PlannedCorrection[];
  refused: { index: number; findingId: string; action: string; message: string }[];
}

/** The note that marks a text correction in the ledger (and that the case page shows, without the prefix). */
export const CORRECTION_NOTE = "correction: ";

type Reader = Pick<Ledger, "get" | "eventsOf" | "list">;

/** Would the ledger accept `inputs`, one after the other, on finding `f`? Throws the contract's own words if not. */
function simulate(ledger: Reader, f: Finding, inputs: EventInput[]): void {
  let cur = f;
  for (const input of inputs) {
    const ev: FindingEvent = eventPayload.parse({ ...input, v: 1, eventId: uuidv7(), at: nowIso(), prev: cur.lastEventHash });
    checkAppend(cur, ev);
    checkReferences(ev, (id) => ledger.get(id) !== undefined);
    cur = applyEvent(cur, ev);
  }
}

function eventsFor(ledger: Reader, f: Finding, c: Correction, o: PlanOptions): EventInput[] {
  const { findingId } = c;
  switch (c.action) {
    case "retract":
    case "supersede": {
      const target = c.action === "supersede" ? c.supersededBy : undefined;
      if (f.retracted) {
        if (f.retracted.reason === c.reason && f.retracted.supersededBy === target) return []; // already applied
        throw new Error(`already withdrawn on ${f.retracted.at.slice(0, 10)} with a different reason; a withdrawn case takes no further events`);
      }
      if (target) {
        const by = ledger.get(target);
        if (!by) throw new Error(`supersededBy: no such finding ${target}`);
        if (by.status !== "published" && by.status !== "notified" && by.status !== "replied" && by.status !== "no_response") {
          throw new Error(`supersededBy: the replacement ${target} is ${by.status}, not a published case a reader can be sent to`);
        }
      }
      return [{ kind: "retracted", findingId, actor: o.actor, reason: c.reason, ...(target ? { supersededBy: target } : {}) }];
    }
    case "expire": {
      const last = [...ledger.eventsOf(findingId)].reverse().find((e) => e.kind === "status_changed");
      if (f.status === "expired" && last?.kind === "status_changed" && last.to === "expired" && last.reason === c.reason) return []; // already applied
      return [{ kind: "status_changed", findingId, actor: o.actor, from: f.status, to: "expired", reason: c.reason }];
    }
    case "reinstate": {
      if (f.reinstated && f.reinstated.reason === c.reason && f.reinstated.by === o.actor && f.status !== "false_positive" && f.status !== "expired") return []; // already applied
      if (f.status !== "false_positive" && f.status !== "expired") throw new Error(`only a case closed as a false alarm or dropped can be reinstated (status is ${f.status})`);
      // The watch keeps one open case per rule and area. If it has opened a new one since the closure, reopening the old one would make two.
      const successor = f.aoi && ledger.list().find((g) => g.findingId !== findingId && g.rule.name === f.rule.name && g.aoi?.id === f.aoi!.id && !TERMINAL_STATUSES.includes(g.status) && g.createdAt > f.updatedAt);
      if (successor) throw new Error(`since this case was closed the watch has opened a new one for the same rule and area (${successor.findingId}, ${successor.status}): reinstating would leave two open cases about one thing — leave this one closed, or close the new one first`);
      return [{ kind: "reinstated", findingId, actor: o.actor, from: f.status, reason: c.reason }];
    }
    case "renarrate": {
      if (f.status === "candidate" || f.retracted || f.status === "expired" || f.status === "false_positive") {
        throw new Error(`only a confirmed or published case has a text to rewrite (status is ${f.status})`);
      }
      const note = `${CORRECTION_NOTE}${c.reason}`;
      const events = ledger.eventsOf(findingId);
      const held = events.findIndex((e) => e.kind === "reviewed" && e.actor === o.actor && e.note === note);
      if (held >= 0 && events.slice(held + 1).some((e) => e.kind === "narrated")) return []; // already applied
      if (!o.narrate) throw new Error("renarrate needs the template narrator");
      const fresh = o.narrate(f);
      if (held < 0 && f.narration && f.narration.actor === fresh.actor && f.narration.text === fresh.text) {
        throw new Error("the template writes the same text the case already has: there is nothing to correct by renarrating");
      }
      return [
        // The reviewer who decided puts the published text on hold, with the reason: that is the record of who and why.
        ...(held < 0 ? [{ kind: "reviewed", findingId, actor: o.actor, decision: "reject", verdict: "hold", tier: f.tier, note } satisfies EventInput] : []),
        { kind: "narrated", findingId, actor: fresh.actor, text: fresh.text, template: fresh.template, promptSha256: fresh.promptSha256, evidenceRefs: fresh.evidenceRefs },
      ];
    }
  }
}

/** Plan a whole file against the ledger. `ok` only when every entry is acceptable. Appends nothing. */
export function planCorrections(ledger: Reader, file: CorrectionsFile, o: PlanOptions): CorrectionsPlan {
  const items: PlannedCorrection[] = [];
  const refused: CorrectionsPlan["refused"] = [];
  const seen = new Set<string>();
  file.corrections.forEach((c, index) => {
    const refuse = (message: string) => refused.push({ index, findingId: c.findingId, action: c.action, message });
    if (seen.has(c.findingId)) return refuse("this finding is listed twice in the file");
    seen.add(c.findingId);
    const f = ledger.get(c.findingId);
    if (!f) return refuse("no such finding in this ledger");
    try {
      const events = eventsFor(ledger, f, c, o);
      simulate(ledger, f, events);
      items.push({ index, correction: c, title: f.title, status: f.status, events });
    } catch (e) {
      refuse(e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : e instanceof Error ? e.message : String(e));
    }
  });
  return { ok: refused.length === 0, items, refused };
}

/** Append a plan's events. Refuses a plan with refusals; returns what was appended. */
export function applyCorrections(ledger: Pick<Ledger, "append">, plan: CorrectionsPlan): { findingId: string; kind: string; index: number }[] {
  if (!plan.ok) throw new Error(`corrections refused: ${plan.refused.length} entr${plan.refused.length === 1 ? "y" : "ies"} cannot be applied — nothing was appended`);
  const appended: { findingId: string; kind: string; index: number }[] = [];
  for (const item of plan.items) {
    for (const input of item.events) {
      const { event, index } = ledger.append(input);
      appended.push({ findingId: event.findingId, kind: event.kind, index });
    }
  }
  return appended;
}
