// The finding-event schema (predicate `https://earthdeck.dev/finding-event/v1`) and the
// trust contract as code: which events exist, which status transitions are legal, and
// what a publication needs before it can happen. Plain-language version: TRUST.md.
//
// Publishing (policy `PUBLISH_POLICY_VERSION`; every version ever enforced is in
// `PUBLISH_POLICIES`, so older entries keep verifying) runs on its own and is verified
// afterwards. A move `confirmed → published` takes one of two routes:
//
//   autonomous (any `model:` actor; a `reviewer:` actor that passes `gates`):
//     - an independent second signal (`confirmed`), or (policy 2026-12-22-published-statistics)
//       the publisher's release record of a yearly statistic, labelled `statistic`;
//     - a `narrated` event — by a model, or (policy 2026-12-22-template-narration) by a
//       fixed `template:<rule>@<version>` that writes from the evidence alone — and after it a
//       `reviewed` event with `verdict: "publish"` by a DIFFERENT identity (a `model:<id>`
//       or a `reviewer:`; a template can never review) — four eyes;
//     - tier ≤ 2; tier 3 needs a `reviewer:` (human) actor;
//     - the move carries `gates` naming who narrated / reviewed, which the ledger checks
//       against its own events (a `model:` actor MUST pass them).
//   human (a `reviewer:` actor, no `gates`): the original v1 rule — tier ≥ 1 one human
//     approval, tier ≥ 2 two distinct ones. Kept so pre-policy ledgers still verify.
//
// On every route: naming a party (`attributed.party`) needs two distinct reviewer
// identities (not the narrator) and a private notice to the party ≥ NOTICE_PRIVATE_HOURS
// before publication (or a recorded `unreachable` notice); tier 3 also waits out the
// right-of-reply clock. Subjects and parties are never natural persons — there is no
// "person" kind anywhere in this schema, on purpose.
//
// The ledger is event-sourced: a Finding is a fold over its events (`applyEvent`), never a
// mutable row. Rules that need the finding's current state live in `checkAppend`, which
// the store calls with the projection before it signs anything. Schema changes are
// additive only — v2 gets a new predicateType beside v1.

import { z } from "zod";
import { canonicalize } from "./jcs.js";
import { createHash } from "node:crypto";

export const PREDICATE_TYPE = "https://earthdeck.dev/finding-event/v1";
export const STATEMENT_TYPE = "https://in-toto.io/Statement/v1";
export const PAYLOAD_TYPE = "application/vnd.in-toto+json";

/** Days an unconfirmed candidate lives before it should be expired (GLAD's rule). */
export const CANDIDATE_TTL_DAYS = 180;
/** The two clocks: private notice to the party/authority, then public release. */
export const NOTICE_PRIVATE_HOURS = 72;
export const NOTICE_PUBLIC_DAYS = 30;
/** The publication policy new `gates`-carrying publish moves are made under (TRUST.md). */
export const PUBLISH_POLICY_VERSION = "2026-12-22-published-statistics";
/**
 * Every policy version this ledger has published under. History is never rewritten: a publish
 * move stays valid under the policy it names, so the list only ever grows.
 */
export const PUBLISH_POLICIES: Readonly<Record<string, { templateNarration: boolean; publishedStatistic: boolean }>> = {
  /** A model narrates, a different identity reviews. */
  "2026-09-26-autonomous": { templateNarration: false, publishedStatistic: false },
  /** As above, and a fixed template may narrate instead of a model; the review stays a model or a human. */
  "2026-12-22-template-narration": { templateNarration: true, publishedStatistic: false },
  /** As above, and an official yearly statistic may rest on its publisher's release record instead of a second signal. */
  "2026-12-22-published-statistics": { templateNarration: true, publishedStatistic: true },
};

// ---- Building blocks ---------------------------------------------------------------------

const rfc3339 = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, "RFC 3339 UTC timestamp required");
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
/** Who did it: the deterministic layer, a human reviewer, a model, or a narration template. Never anonymous. */
export const actor = z
  .string()
  .regex(/^(system|reviewer|model|template):[^\s].*$/, "actor must be system:<rule@ver> | reviewer:<handle> | model:<id> | template:<rule@ver>");
/** An identity that can review: a human `reviewer:<handle>` or a `model:<id>`. */
const reviewerIdentity = z.string().regex(/^(reviewer|model):\S/, "must be reviewer:<handle> or model:<id>");
/** An identity that can narrate: a reviewer, a model, or a `template:<rule>@<version>`. */
const narratorIdentity = z.string().regex(/^(reviewer|model|template):\S/, "must be reviewer:<handle>, model:<id> or template:<rule@ver>");

/**
 * What a publish move records about the gates it passed. The ledger re-checks every field
 * against its own events (`checkAppend`); a mismatch is refused.
 */
export const gates = z.object({
  /** Actor of the `narrated` event being published. */
  narratedBy: narratorIdentity,
  /** Actors of the `reviewed` events (verdict "publish", after that narration) relied on. */
  reviewedBy: z.array(reviewerIdentity).min(1),
  /** Hours between the private notice to the named party and this publication. */
  noticeHours: z.number().min(0).optional(),
  policy: z.string().min(1),
});
export type Gates = z.infer<typeof gates>;

const position = z.tuple([z.number(), z.number()]).rest(z.number());
const ring = z.array(position).min(4);
/** GeoJSON (RFC 7946) geometry — the subset findings use. */
export const geometry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Point"), coordinates: position }),
  z.object({ type: z.literal("Polygon"), coordinates: z.array(ring).min(1) }),
  z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(ring).min(1)).min(1) }),
]);
export type Geometry = z.infer<typeof geometry>;

export const bbox = z.tuple([z.number(), z.number(), z.number(), z.number()]);

/** The method that produced a piece of evidence — versioned so a number is never orphaned. */
export const method = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
});

const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/);
/**
 * The exact request behind a piece of evidence, so a stranger can ask the source again
 * (`terrakeep reproduce`). Either an HTTP request or a TerraKeep tool call. A secret is never
 * stored: write `{KEY}` where the key goes in the URL and name its env var in `keyEnv`.
 * `recordsPath` / `valuePaths` say where the stored `records` / `values` are in the answer
 * (dot paths, e.g. `features` or `data.0.area__ha`). Documented in schema/README.md.
 */
export const evidenceQuery = z.union([
  z.object({
    url: z.string().url().regex(/^https?:\/\//, "an http(s) URL"),
    method: z.enum(["GET", "POST"]).optional(),
    body: z.string().max(10_000).optional(),
    keyEnv: envName.optional(),
    recordsPath: z.string().max(200).optional(),
    valuePaths: z.record(z.string(), z.string().max(200)).optional(),
  }),
  z.object({
    tool: z.string().min(1).max(100),
    args: z.record(z.string(), z.unknown()),
    keyEnv: envName.optional(),
    recordsPath: z.string().max(200).optional(),
    valuePaths: z.record(z.string(), z.string().max(200)).optional(),
  }),
]);
export type EvidenceQuery = z.infer<typeof evidenceQuery>;

/**
 * One piece of evidence, STAC-Item-shaped. `id` + `source` must let a third party fetch
 * the same input; `digest` pins any derived artifact we produced from it. The optional
 * `query`, `asOf`, `records` (and `dataset`, `validUntil`) make it re-fetchable and honest
 * about its date; entries written before they existed simply lack them.
 */
export const evidence = z.object({
  id: z.string().min(1),
  kind: z.enum(["scene", "alert", "series", "raster", "record", "document"]),
  source: z.string().min(1), // provider / dataset, e.g. "sentinel-2-l2a", "gfw-integrated-alerts"
  collection: z.string().optional(),
  /** The provider's dataset or layer id, when `source` names only the provider. */
  dataset: z.string().max(200).optional(),
  datetime: rfc3339,
  href: z.string().url().optional(),
  digest: sha256Hex.optional(),
  method,
  summary: z.string().max(2000).optional(),
  values: z.record(z.string(), z.number()).optional(),
  /** The exact request that returned this evidence. */
  query: evidenceQuery.optional(),
  /** When the source was asked. Providers revise and backfill, so a total only holds as of a moment. */
  asOf: rfc3339.optional(),
  /** The records the source returned (detections with coordinates, table rows), as flat objects. */
  records: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).max(2000).optional(),
  /** For a forecast or other time-limited observation: when it stops being current. */
  validUntil: rfc3339.optional(),
});
export type Evidence = z.infer<typeof evidence>;

export const tier = z.number().int().min(0).max(3);

/**
 * "View the world whole": the state of the wider system when the finding was opened, so a
 * forest loss during an El Niño drought is never narrated (or routed) like a bulldozer.
 * Everything optional — context collection is best-effort and must never block a finding.
 */
export const context = z.object({
  enso: z.object({ phase: z.string(), oni: z.number() }).optional(),
  events: z.array(z.object({ id: z.string(), title: z.string(), category: z.string() })).max(20).optional(),
  /** Regional baseline: the AOI's value vs its neighbourhood ring, to tell "stopped" from "moved". */
  baseline: z
    .object({ metric: z.string(), ringKm: z.number(), aoiValue: z.number(), regionalValue: z.number(), ratio: z.number().nullable() })
    .optional(),
  notes: z.array(z.string().max(500)).max(20).optional(),
});
export type Context = z.infer<typeof context>;

export const STATUSES = [
  "candidate",
  "confirmed",
  "published",
  "notified",
  "replied",
  "no_response",
  "resolved",
  "ignored",
  "expired",
  "false_positive",
  "retracted",
] as const;
export type Status = (typeof STATUSES)[number];
const status = z.enum(STATUSES);

/**
 * Legal `status_changed` moves. `confirmed`, `notified`, `replied`, `retracted` are their own events,
 * and so is the one way back out of a closed status: `reinstated` (see `checkReinstate`).
 */
export const TRANSITIONS: Readonly<Record<Status, readonly Status[]>> = {
  candidate: ["expired", "false_positive"],
  confirmed: ["published", "expired", "false_positive"],
  published: ["resolved", "ignored", "false_positive"],
  notified: ["no_response", "resolved", "ignored", "false_positive"],
  replied: ["resolved", "ignored", "false_positive"],
  no_response: ["resolved", "ignored", "false_positive"],
  resolved: [],
  ignored: ["resolved"],
  expired: [],
  false_positive: [],
  retracted: [],
};

/** Statuses visible on the public site. Candidates and confirmed-but-unreviewed are not. */
export const PUBLIC_STATUSES: readonly Status[] = ["published", "notified", "replied", "no_response", "resolved", "ignored", "retracted"];
/**
 * Nothing more can happen to these (except that `retracted` is reachable from any non-terminal state,
 * and that a never-published `false_positive` or `expired` a machine closed by mistake can be `reinstated`).
 */
export const TERMINAL_STATUSES: readonly Status[] = ["resolved", "ignored", "expired", "false_positive", "retracted"];

// ---- Events ------------------------------------------------------------------------------

const base = z.object({
  v: z.literal(1),
  eventId: uuid,
  findingId: uuid,
  at: rfc3339,
  actor,
  /** Hash of the previous event of this finding (null for `created`) — cheap fork detection. */
  prev: sha256Hex.nullable(),
});

const registryRef = z.object({ name: z.string().min(1), url: z.string().url(), id: z.string().min(1) });

export const eventPayload = z.discriminatedUnion("kind", [
  base.extend({
    kind: z.literal("created"),
    rule: method,
    title: z.string().min(1).max(200),
    summary: z.string().min(1).max(2000),
    tier,
    geometry,
    bbox,
    aoi: z.object({ id: z.string(), name: z.string().optional(), tags: z.array(z.string()).optional() }).optional(),
    observedAt: rfc3339,
    evidence: z.array(evidence).min(1, "a finding cannot exist without evidence"),
    context: context.optional(),
    /** What the detecting rule cannot see — copied from the rule so the finding carries it. */
    blindSpots: z.array(z.string().max(300)).max(20).optional(),
  }),
  base.extend({ kind: z.literal("evidence_added"), evidence: z.array(evidence).min(1) }),
  base.extend({
    kind: z.literal("confirmed"),
    /** The independent second signal — different sensor physics, provider, or a later revisit. */
    signal: evidence,
    independence: z.enum(["sensor", "provider", "revisit", "method", "human", "statistic"]),
  }),
  base.extend({
    kind: z.literal("status_changed"),
    from: status,
    to: status,
    reason: z.string().max(2000).optional(),
    /** Present on an autonomous `→ published` move: the gates it passed (see `publishGates`). */
    gates: gates.optional(),
  }),
  base.extend({
    kind: z.literal("attributed"),
    /** What the finding is about. Assets, places, institutions — never natural persons (no such kind exists). */
    subject: z.object({
      kind: z.enum(["asset", "place", "institution"]),
      name: z.string().min(1),
      registry: registryRef.optional(),
    }),
    /** A responsible party, only via a cited registry (Climate TRACE / GEM ownership, etc.). */
    party: z
      .object({ name: z.string().min(1), registry: registryRef, stake: z.number().min(0).max(1).optional() })
      .optional(),
    /**
     * Distinct reviewer identities who signed off on the attribution — humans or models. Two
     * when a party is named, distinct from each other, the opener and the narrator.
     */
    reviewers: z.array(z.string().regex(/^(reviewer|model):/)).default([]),
  }),
  base.extend({
    kind: z.literal("narrated"),
    text: z.string().min(1).max(20_000),
    /** The model that wrote it. Absent only when a `template:` actor did (then `template` is set). */
    model: z.object({ id: z.string().min(1), provider: z.string().optional() }).optional(),
    /** The fixed template that wrote it (actor `template:<name>@<version>`); no model was involved. */
    template: z.object({ name: z.string().min(1), version: z.string().min(1) }).optional(),
    /** SHA-256 of what the writer was given: the model's request, or the dossier a template read. */
    promptSha256: sha256Hex,
    transcriptSha256: sha256Hex.optional(),
    /** Every claim must point at evidence the finding actually holds. */
    evidenceRefs: z.array(z.string().min(1)).min(1),
    reviewedBy: z.string().regex(/^reviewer:/).optional(),
  }),
  base.extend({
    kind: z.literal("reviewed"),
    decision: z.enum(["approve", "reject"]),
    tier,
    note: z.string().max(2000).optional(),
    /**
     * The publication verdict (policy 2026-09-26-autonomous). Optional only for events
     * written before it existed; required on every `model:` review, and only "publish"
     * counts toward the autonomous gate. Must agree with `decision` (publish ⇔ approve).
     */
    verdict: z.enum(["publish", "hold", "reject"]).optional(),
  }),
  base.extend({
    kind: z.literal("notified"),
    to: z.object({ kind: z.enum(["party", "authority", "public"]), name: z.string().min(1), channel: z.string().url().optional() }),
    /** When the finding may go public (the 30-day clock), set at notification time. */
    publicAt: rfc3339,
    /** The party could not be reached through any channel — recorded instead of a 72 h notice. */
    unreachable: z.boolean().optional(),
    /** Required with `unreachable`: the channels actually tried (≥ 2), so "unreachable" is a record, not a claim. */
    attempts: z.array(z.object({ channel: z.string().min(1), at: rfc3339, note: z.string().max(500).optional() })).optional(),
    /**
     * When the notice left, if this entry was written later (docs/accountability.md: a notice to a party is
     * recorded only once it may be public, so the entry is younger than the notice). Never after `at`. The
     * private-notice clock runs from here.
     */
    sentAt: rfc3339.optional(),
    /** What was sent: the SHA-256 of the exact notice text, how it travelled, and the channel's own receipt if it gave one. */
    proof: z
      .object({
        noticeSha256: sha256Hex,
        channelKind: z.enum(["web_form", "email", "post", "regulator", "other"]),
        receipt: z.string().max(300).optional(),
      })
      .optional(),
  }),
  base.extend({
    kind: z.literal("replied"),
    from: z.string().min(1),
    text: z.string().min(1).max(20_000),
    receivedAt: rfc3339,
  }),
  base.extend({
    kind: z.literal("retracted"),
    reason: z.string().min(1).max(2000),
    /** Set when the finding is withdrawn because another one replaces it (a revised source, a duplicate). */
    supersededBy: uuid.optional(),
  }),
  base.extend({
    /**
     * Undoes a closure that was a processing error: the finding returns to `confirmed`. Only a
     * `reviewer:` actor, only from `false_positive` or `expired`, only when a `model:` or `system:`
     * actor wrote the closing move and the finding was never public (`checkAppend`). The closing
     * events stay in the log; the case page shows both dates and this reason.
     */
    kind: z.literal("reinstated"),
    from: z.enum(["false_positive", "expired"]),
    reason: z.string().trim().min(10).max(2000),
  }),
  base.extend({
    kind: z.literal("commented"),
    /**
     * A public reply left under a public case (the site's reply wall), accepted by the
     * reviewer model. Only a hash of the text is signed — the text itself lives beside the
     * site (replies/public/), so the ledger never carries what a stranger wrote. No status
     * change; unlike `replied` it needs no prior notice.
     */
    reply: z.object({
      id: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "reply id must be a ULID"),
      role: z.enum(["resident", "operator", "company", "official", "researcher", "other"]),
      receivedAt: rfc3339,
      textSha256: sha256Hex,
    }),
    verdict: z.object({
      accept: z.literal(true),
      reason: z.string().min(1).max(500),
      flags: z.array(z.string()).max(0, "an accepted reply carries no flags"),
    }),
  }),
]);
export type FindingEvent = z.infer<typeof eventPayload>;
export type EventKind = FindingEvent["kind"];

// ---- in-toto Statement + DSSE envelope ---------------------------------------------------

export const statement = z.object({
  _type: z.literal(STATEMENT_TYPE),
  subject: z.array(z.object({ name: z.string(), digest: z.object({ sha256: sha256Hex }) })).length(1),
  predicateType: z.literal(PREDICATE_TYPE),
  predicate: eventPayload,
});
export type Statement = z.infer<typeof statement>;

export const envelope = z.object({
  payloadType: z.literal(PAYLOAD_TYPE),
  payload: z.string().min(1), // base64 of the JCS-canonical Statement
  signatures: z.array(z.object({ keyid: z.string(), sig: z.string() })).min(1),
});
export type Envelope = z.infer<typeof envelope>;

/** SHA-256 of an event's canonical form — what the next event's `prev` points at. */
export function eventHash(ev: FindingEvent): string {
  return createHash("sha256").update(canonicalize(ev)).digest("hex");
}

/** Wrap an event as an in-toto Statement whose subject is the finding. */
export function toStatement(ev: FindingEvent): Statement {
  return {
    _type: STATEMENT_TYPE,
    subject: [{ name: ev.findingId, digest: { sha256: eventHash(ev) } }],
    predicateType: PREDICATE_TYPE,
    predicate: ev,
  };
}

/** DSSE pre-authentication encoding: what actually gets signed. */
export function dssePae(payloadType: string, payload: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(`DSSEv1 ${Buffer.byteLength(payloadType)} ${payloadType} ${payload.length} `, "utf8"),
    payload,
  ]);
}

// ---- Projection --------------------------------------------------------------------------

export interface Finding {
  findingId: string;
  status: Status;
  tier: number;
  rule: z.infer<typeof method>;
  title: string;
  summary: string;
  geometry: Geometry;
  bbox: [number, number, number, number];
  aoi?: { id: string; name?: string; tags?: string[] };
  context?: Context;
  blindSpots?: string[];
  observedAt: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  confirmed: null | { at: string; independence: string; signal: Evidence };
  evidence: Evidence[];
  attribution: null | Extract<FindingEvent, { kind: "attributed" }>;
  narration: null | Extract<FindingEvent, { kind: "narrated" }>;
  reviews: Extract<FindingEvent, { kind: "reviewed" }>[];
  notifications: Extract<FindingEvent, { kind: "notified" }>[];
  replies: Extract<FindingEvent, { kind: "replied" }>[];
  retracted: null | { at: string; reason: string; supersededBy?: string };
  /** Set when a wrong closure was undone (`reinstated`): what it was closed as, when and by whom, and why it is open again. */
  reinstated?: { at: string; by: string; reason: string; from: Status; closedAt: string; closedBy: string };
  history: { at: string; kind: EventKind; status: Status; actor: string }[];
  eventCount: number;
  lastEventHash: string;
}

/**
 * Check that `ev` may be appended given the finding's current projection (`f` is null for
 * `created`). Throws with a plain-English reason. This is the trust contract's teeth.
 */
export function checkAppend(f: Finding | null, ev: FindingEvent): void {
  if (ev.actor.startsWith("template:") && ev.kind !== "narrated") throw new Error("a template: actor only writes narrations");
  if (ev.kind === "created") {
    if (f) throw new Error(`finding ${ev.findingId} already exists`);
    if (ev.prev !== null) throw new Error("created event must have prev = null");
    return;
  }
  if (!f) throw new Error(`finding ${ev.findingId} does not exist`);
  if (ev.prev !== f.lastEventHash) throw new Error(`prev hash mismatch for ${ev.findingId} (fork or stale writer)`);
  if (f.status === "retracted") throw new Error("finding is retracted; no further events");

  switch (ev.kind) {
    case "confirmed":
      if (f.status !== "candidate") throw new Error(`can only confirm a candidate (status is ${f.status})`);
      if (f.evidence.some((e) => e.id === ev.signal.id && e.source === ev.signal.source)) {
        throw new Error("the confirming signal must be independent of the existing evidence");
      }
      return;
    case "status_changed": {
      if (ev.from !== f.status) throw new Error(`status is ${f.status}, not ${ev.from}`);
      if (!TRANSITIONS[f.status].includes(ev.to)) throw new Error(`illegal transition ${f.status} → ${ev.to}`);
      const isModel = ev.actor.startsWith("model:");
      if (isModel && (PUBLIC_STATUSES.includes(f.status) || PUBLIC_STATUSES.includes(ev.to)) && !ev.reason?.trim()) {
        throw new Error("a model: actor must give a reason for any move into or out of a public status");
      }
      if (ev.to !== "published") {
        if (ev.gates) throw new Error("gates belong only on a move into published");
        return;
      }
      if (isModel && !ev.gates) throw new Error("a model: actor's publish must carry gates (see publishGates)");
      if (ev.gates) checkAutonomousPublish(f, ev.actor, ev.gates, ev.at);
      else checkHumanPublish(f);
      checkNamedPartyNotice(f, ev.at);
      checkTier3Clock(f, ev.at);
      return;
    }
    case "attributed": {
      const distinct = new Set(ev.reviewers);
      if (distinct.size !== ev.reviewers.length) throw new Error("attribution reviewers must be distinct");
      if (ev.reviewers.includes(f.createdBy)) throw new Error("the actor who opened the finding cannot review its attribution");
      if (ev.party) {
        if (f.tier < 2) throw new Error("naming a party requires tier ≥ 2");
        if (distinct.size < 2) throw new Error("naming a party requires two distinct reviewers");
        const narrators = narratorIdentities(f);
        const clash = ev.reviewers.filter((r) => narrators.has(r));
        if (clash.length) throw new Error(`the narrator cannot review the attribution it narrates (${clash.join(", ")})`);
      }
      return;
    }
    case "narrated": {
      if (ev.actor.startsWith("template:")) {
        if (!ev.template || ev.model) throw new Error("a template: narration must name its template and no model");
        if (ev.actor !== `template:${ev.template.name}@${ev.template.version}`) throw new Error(`a template: narration's actor must be template:${ev.template.name}@${ev.template.version}`);
      } else if (!ev.model || ev.template) {
        throw new Error("a narration must name the model that wrote it (only a template: actor names a template instead)");
      }
      const known = new Set(f.evidence.map((e) => e.id));
      if (f.confirmed) known.add(f.confirmed.signal.id);
      const missing = ev.evidenceRefs.filter((r) => !known.has(r));
      if (missing.length) throw new Error(`narration cites evidence the finding does not hold: ${missing.join(", ")}`);
      return;
    }
    case "reviewed":
      if (!/^(reviewer|model):/.test(ev.actor)) throw new Error("reviews must come from a reviewer: or model: actor");
      if (ev.actor === f.createdBy) throw new Error("the actor who opened the finding cannot review it");
      if (ev.actor.startsWith("model:") && !ev.verdict) throw new Error("a model: review must carry a verdict (publish | hold | reject)");
      if (ev.verdict && (ev.verdict === "publish") !== (ev.decision === "approve")) {
        throw new Error(`verdict "${ev.verdict}" contradicts decision "${ev.decision}" (publish ⇔ approve)`);
      }
      return;
    case "notified":
      if (!["confirmed", "published"].includes(f.status)) throw new Error(`cannot notify from status ${f.status}`);
      if (ev.sentAt && ev.sentAt > ev.at) throw new Error("a notice cannot have been sent after it was recorded (sentAt is later than at)");
      if (ev.sentAt && ev.unreachable) throw new Error("an unreachable notice was never sent: it lists attempts, not sentAt");
      if (ev.unreachable && ev.to.kind !== "party") throw new Error("only a notice to a party can record it as unreachable");
      if (ev.unreachable && (ev.attempts?.length ?? 0) < 2) throw new Error("an unreachable notice must list at least two attempted channels (attempts[])");
      return;
    case "replied":
      // A reply can only follow a notice — but it may arrive before publication (the
      // private-notice window is exactly when we hope to hear back).
      if (f.notifications.length === 0) throw new Error("cannot record a reply: nobody was notified");
      if (!["confirmed", "published", "notified", "no_response"].includes(f.status)) throw new Error(`cannot record a reply from status ${f.status}`);
      return;
    case "commented":
      if (!/^(model|reviewer):/.test(ev.actor)) throw new Error("a public reply must be accepted by a model: or reviewer: actor");
      if (!PUBLIC_STATUSES.includes(f.status)) throw new Error(`public replies are only taken on public cases (status is ${f.status})`);
      return;
    case "retracted":
      if (ev.supersededBy === ev.findingId) throw new Error("a finding cannot be superseded by itself");
      return;
    case "reinstated":
      checkReinstate(f, ev.actor, ev.from);
      return;
    case "evidence_added":
      return;
  }
}

/** The closing move of a finding that is `false_positive` or `expired` now: the last entry of its history with that status change. */
function closure(f: Finding): { at: string; actor: string } | null {
  for (let i = f.history.length - 1; i > 0; i--) {
    if (f.history[i]!.status === f.status && f.history[i - 1]!.status !== f.status) return { at: f.history[i]!.at, actor: f.history[i]!.actor };
  }
  return null;
}

/**
 * `reinstated` repairs one thing only: a machine closed, by mistake, a confirmed case that nobody
 * had published. Everything else has its own path (a published case is retracted or corrected; a
 * person's closure is that person's decision; a candidate that ran out of time was never confirmed).
 */
function checkReinstate(f: Finding, actorId: string, from: Status): void {
  if (!actorId.startsWith("reviewer:")) throw new Error("only a reviewer: actor can reinstate a closed finding");
  if (f.status !== "false_positive" && f.status !== "expired") throw new Error(`only a finding closed as false_positive or expired can be reinstated (status is ${f.status})`);
  if (from !== f.status) throw new Error(`status is ${f.status}, not ${from}`);
  if (f.history.some((h) => PUBLIC_STATUSES.includes(h.status))) throw new Error("this finding was published before it was closed; a published case is corrected or retracted, not reinstated");
  if (!f.confirmed) throw new Error("this finding never had a second signal, so there is no confirmed state to return it to");
  const closed = closure(f);
  if (!closed || !/^(model|system):/.test(closed.actor)) throw new Error(`the closure was decided by ${closed?.actor ?? "an unknown actor"}, not by a model: or system: actor; a person's decision is not undone as a processing error`);
}

/**
 * The one rule that looks beyond a single finding: a `supersededBy` must name a finding that
 * already exists in the log. The store calls this (append and verify) with its own findings.
 */
export function checkReferences(ev: FindingEvent, exists: (findingId: string) => boolean): void {
  if (ev.kind === "retracted" && ev.supersededBy && !exists(ev.supersededBy)) {
    throw new Error(`supersededBy names a finding that does not exist (${ev.supersededBy})`);
  }
}

/** The identities behind the latest narration: its actor and, when a model wrote it, its `model:<id>`. */
function narratorIdentities(f: Finding): Set<string> {
  if (!f.narration) return new Set();
  return new Set([f.narration.actor, ...(f.narration.model ? [`model:${f.narration.model.id}`] : [])]);
}

/** Reviews appended after the latest narration (`reviews` and `history` are both in log order). */
function reviewsSinceNarration(f: Finding): Finding["reviews"] {
  let lastNarrated = -1;
  f.history.forEach((h, i) => {
    if (h.kind === "narrated") lastNarrated = i;
  });
  const before = f.history.slice(0, lastNarrated + 1).filter((h) => h.kind === "reviewed").length;
  return f.reviews.slice(before);
}

/**
 * True when the finding's latest narration has had no model review yet — a confirmed case
 * waiting for its first review, or a public case whose text a correction rewrote.
 */
export function awaitsReview(f: Finding): boolean {
  return f.narration !== null && !reviewsSinceNarration(f).some((r) => r.actor.startsWith("model:"));
}

/**
 * True when a wrong closure was undone and no review has been recorded since: the review that
 * came with the closure does not stand, so the case is read again before anything else happens.
 */
export function awaitsReviewAfterReinstatement(f: Finding): boolean {
  if (!f.reinstated || f.status !== "confirmed" || f.narration === null) return false;
  const at = f.history.map((h) => h.kind).lastIndexOf("reinstated");
  return !f.history.slice(at + 1).some((h) => h.kind === "reviewed" || h.kind === "narrated");
}

const HOUR_MS = 3_600_000;

/** Age in hours (at `at`) of the oldest timed private notice to the party; whether one recorded `unreachable`. */
function partyNotice(f: Finding, at: string): { hours: number | null; unreachable: boolean } {
  const notices = f.notifications.filter((n) => n.to.kind === "party");
  const ages = notices.filter((n) => !n.unreachable).map((n) => (Date.parse(at) - Date.parse(n.sentAt ?? n.at)) / HOUR_MS);
  return { hours: ages.length ? Math.max(...ages) : null, unreachable: notices.some((n) => n.unreachable === true) };
}

/** Qualifying reviewers: verdict "publish", tier ≥ the finding's, after the latest narration, not the narrator. */
function publishReviewers(f: Finding): string[] {
  const narrators = narratorIdentities(f);
  const ok = reviewsSinceNarration(f).filter((r) => r.verdict === "publish" && r.tier >= f.tier && !narrators.has(r.actor));
  return [...new Set(ok.map((r) => r.actor))];
}

/**
 * Evaluate the autonomous publication gates for `finding` as of `at` (default: now) — what
 * the analyst step calls before asking `ledger_advance` to publish. `gates` is filled when a
 * narration and at least one qualifying review exist; `ok` only when nothing is `missing`.
 * Tier 3 is always reported missing: publishing it takes a human (`reviewer:`) actor.
 */
export function publishGates(finding: Finding, at: string = new Date().toISOString()): { ok: boolean; missing: string[]; gates?: Gates } {
  const f = finding;
  const missing: string[] = [];
  if (f.status !== "confirmed") missing.push(`status is ${f.status}; only a confirmed finding can be published`);
  if (!f.confirmed) missing.push("no independent second signal (confirmed event)");
  if (f.tier >= 3) missing.push("tier 3 needs a human reviewer: actor to publish");
  if (!f.narration) missing.push("no narrated event");
  const reviewedBy = publishReviewers(f);
  if (f.narration && reviewedBy.length === 0) {
    missing.push(`no review with verdict "publish" (tier ≥ ${f.tier}) after the latest narration by an identity other than the narrator`);
  }
  const latest = f.reviews[f.reviews.length - 1];
  if (latest?.decision === "reject") missing.push(`latest review ${latest.verdict === "hold" ? "holds" : "rejects"} publication (${latest.actor})`);
  let noticeHours: number | undefined;
  if (f.attribution?.party) {
    if (new Set(f.attribution.reviewers).size < 2) missing.push("a named party needs two distinct attribution reviewers");
    const narrators = narratorIdentities(f);
    const clash = f.attribution.reviewers.filter((r) => narrators.has(r));
    if (clash.length) missing.push(`the narrator also reviewed the attribution (${clash.join(", ")})`);
    const notice = partyNotice(f, at);
    if (notice.hours !== null) noticeHours = Math.floor(notice.hours);
    if (!notice.unreachable) {
      if (notice.hours === null) missing.push(`a named party needs private notice ≥ ${NOTICE_PRIVATE_HOURS} h before publication (or recorded unreachable)`);
      else if (notice.hours < NOTICE_PRIVATE_HOURS) missing.push(`private notice to the party is only ${Math.floor(notice.hours)} h old (needs ${NOTICE_PRIVATE_HOURS} h)`);
    }
  }
  const gates: Gates | undefined =
    f.narration && reviewedBy.length
      ? { narratedBy: f.narration.actor, reviewedBy, ...(noticeHours !== undefined ? { noticeHours } : {}), policy: PUBLISH_POLICY_VERSION }
      : undefined;
  return { ok: missing.length === 0, missing, ...(gates ? { gates } : {}) };
}

/** The autonomous route: the gates must hold, and the recorded `gates` must match the ledger's events. */
function checkAutonomousPublish(f: Finding, actorId: string, g: Gates, at: string): void {
  const policy = Object.hasOwn(PUBLISH_POLICIES, g.policy) ? PUBLISH_POLICIES[g.policy] : undefined;
  if (!policy) throw new Error(`unknown publish policy "${g.policy}" (this ledger enforces ${PUBLISH_POLICY_VERSION})`);
  if (f.narration?.actor.startsWith("template:") && !policy.templateNarration) throw new Error(`policy ${g.policy} does not allow a template-written narration (use ${PUBLISH_POLICY_VERSION})`);
  if (f.confirmed?.independence === "statistic" && !policy.publishedStatistic) throw new Error(`policy ${g.policy} does not allow a published statistic without a second signal (use ${PUBLISH_POLICY_VERSION})`);
  const { missing } = publishGates(f, at);
  // A human (reviewer:) actor may publish tier 3 through the same gates; a model may not.
  const blocking = actorId.startsWith("reviewer:") ? missing.filter((m) => !m.startsWith("tier 3")) : missing;
  if (blocking.length) throw new Error(`cannot publish: ${blocking.join("; ")}`);
  const narrators = narratorIdentities(f);
  if (g.narratedBy !== f.narration!.actor) throw new Error(`gates inconsistent: narratedBy ${g.narratedBy} ≠ narration actor ${f.narration!.actor}`);
  if (new Set(g.reviewedBy).size !== g.reviewedBy.length) throw new Error("gates inconsistent: reviewedBy has duplicates");
  const qualifying = new Set(publishReviewers(f));
  for (const r of g.reviewedBy) {
    if (narrators.has(r)) throw new Error(`gates inconsistent: ${r} narrated this finding and cannot be its reviewer`);
    if (!qualifying.has(r)) throw new Error(`gates inconsistent: no "publish" review by ${r} after the latest narration`);
  }
  const notice = partyNotice(f, at);
  if (g.noticeHours !== undefined) {
    if (notice.hours === null || g.noticeHours > notice.hours) {
      throw new Error(`gates inconsistent: noticeHours ${g.noticeHours} but the party notice is ${notice.hours === null ? "absent" : `${Math.floor(notice.hours)} h old`}`);
    }
  } else if (f.attribution?.party && notice.hours !== null) {
    throw new Error("gates inconsistent: a named party was notified, so noticeHours must be recorded");
  }
}

/** The human route (a `reviewer:` actor, no `gates` — policy v1): distinct human approvals by tier. */
function checkHumanPublish(f: Finding): void {
  if (!f.confirmed) throw new Error("cannot publish an unconfirmed finding (no independent second signal)");
  const approvers = new Set(f.reviews.filter((r) => r.decision === "approve" && r.tier >= f.tier && r.actor.startsWith("reviewer:")).map((r) => r.actor));
  const latest = f.reviews[f.reviews.length - 1];
  if (f.tier >= 1 && approvers.size < 1) throw new Error("tier ≥ 1 needs a human approval before publishing");
  if (f.tier >= 2 && approvers.size < 2) throw new Error("tier ≥ 2 needs two distinct human approvals before publishing");
  if (latest?.decision === "reject") throw new Error("latest review rejected publication");
}

/** Every route: a named party needs two attribution reviewers and ≥ 72 h private notice (or a recorded `unreachable`). */
function checkNamedPartyNotice(f: Finding, at: string): void {
  if (!f.attribution?.party) return;
  if (new Set(f.attribution.reviewers).size < 2) throw new Error("a named party needs two attribution reviewers");
  const { hours, unreachable } = partyNotice(f, at);
  if (unreachable) return;
  if (hours === null) throw new Error(`a named party needs private notice ≥ ${NOTICE_PRIVATE_HOURS} h before publication (or recorded unreachable)`);
  if (hours < NOTICE_PRIVATE_HOURS) throw new Error(`private notice to the party is only ${Math.floor(hours)} h old (needs ${NOTICE_PRIVATE_HOURS} h)`);
}

/** Tier 3, every route: private notice first, then the right-of-reply clock must have run out. */
function checkTier3Clock(f: Finding, at: string): void {
  if (f.tier < 3) return;
  const notice = f.notifications.find((n) => n.to.kind !== "public");
  if (!notice) throw new Error("tier 3 requires private notice (right of reply) before publishing");
  if (at < notice.publicAt) throw new Error(`right-of-reply clock runs until ${notice.publicAt}`);
}

/** Fold one event into the projection. Assumes `checkAppend` passed. */
export function applyEvent(f: Finding | null, ev: FindingEvent): Finding {
  const hash = eventHash(ev);
  if (ev.kind === "created") {
    const created: Finding = {
      findingId: ev.findingId,
      status: "candidate",
      tier: ev.tier,
      rule: ev.rule,
      title: ev.title,
      summary: ev.summary,
      geometry: ev.geometry,
      bbox: ev.bbox,
      aoi: ev.aoi,
      context: ev.context,
      blindSpots: ev.blindSpots,
      observedAt: ev.observedAt,
      createdAt: ev.at,
      updatedAt: ev.at,
      createdBy: ev.actor,
      confirmed: null,
      evidence: [...ev.evidence],
      attribution: null,
      narration: null,
      reviews: [],
      notifications: [],
      replies: [],
      retracted: null,
      history: [],
      eventCount: 0,
      lastEventHash: hash,
    };
    created.history.push({ at: ev.at, kind: ev.kind, status: created.status, actor: ev.actor });
    created.eventCount = 1;
    return created;
  }
  if (!f) throw new Error("applyEvent: missing finding");
  const n: Finding = { ...f, evidence: [...f.evidence], reviews: [...f.reviews], notifications: [...f.notifications], replies: [...f.replies], history: [...f.history] };
  switch (ev.kind) {
    case "evidence_added":
      n.evidence.push(...ev.evidence);
      break;
    case "confirmed":
      n.confirmed = { at: ev.at, independence: ev.independence, signal: ev.signal };
      n.status = "confirmed";
      break;
    case "status_changed":
      n.status = ev.to;
      break;
    case "attributed":
      n.attribution = ev;
      break;
    case "narrated":
      n.narration = ev;
      break;
    case "reviewed":
      n.reviews.push(ev);
      break;
    case "notified":
      n.notifications.push(ev);
      if (n.status === "published") n.status = "notified";
      break;
    case "replied":
      n.replies.push(ev);
      // Before publication the reply is recorded (and shown verbatim later); status moves
      // to `replied` only once the finding is in its public phase.
      if (n.status === "notified" || n.status === "no_response") n.status = "replied";
      break;
    case "retracted":
      n.retracted = { at: ev.at, reason: ev.reason, ...(ev.supersededBy ? { supersededBy: ev.supersededBy } : {}) };
      n.status = "retracted";
      break;
    case "reinstated": {
      const closed = closure(f);
      n.reinstated = { at: ev.at, by: ev.actor, reason: ev.reason, from: ev.from, closedAt: closed?.at ?? f.updatedAt, closedBy: closed?.actor ?? "" };
      n.status = "confirmed";
      break;
    }
  }
  n.updatedAt = ev.at;
  n.eventCount = f.eventCount + 1;
  n.lastEventHash = hash;
  n.history.push({ at: ev.at, kind: ev.kind, status: n.status, actor: ev.actor });
  return n;
}
