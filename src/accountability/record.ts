// How an attribution reaches the ledger, and what the ledger then says about it (docs/accountability.md).
//
// The ledger is public, so whatever is appended is published. An operator is therefore written into it only
// when it may be public: at least 72 hours after it was told (TRUST.md, "If you are named, you are told
// privately first"), or once two attempts to reach it are on record. Until then an attribution is a private
// proposal (cli.ts writes it to a local folder) and the public pages do not name the operator.
//
// A reviewed "record file" lists what happened outside this program: a notice the owner sent, attempts that
// failed, a reply that came back. This module turns it into the events the ledger would append, in this order:
//
//   evidence_added   the operator record and the commitments, each with its source, date and method
//   attributed       subject = the listed flare, party = the operator the record names, two reviewers
//   notified         to the party, with `sentAt` (when the notice left) and `proof` (the hash of its exact text)
//   replied          the operator's answer, verbatim
//   status_changed   notified → no_response, once 30 days have passed without a reply
//
// The signed text of the case is never rewritten. The whole file is planned against the ledger first; one
// refusal and nothing is appended; applying it twice appends nothing the second time. Nothing here sends
// anything: sending a notice is done by hand, by the owner.

import { z } from "zod";
import { applyEvent, checkAppend, eventPayload, NOTICE_PRIVATE_HOURS, NOTICE_PUBLIC_DAYS, type Evidence, type Finding, type FindingEvent } from "../ledger/schema.js";
import type { EventInput, Ledger } from "../ledger/store.js";
import { uuidv7 } from "../util.js";
import { attribute, type Attribution } from "./attribute.js";
import { governmentCommitment, operatorCommitments, ZRF, type Commitment } from "./commitments.js";
import { OGIM, WORLD_BANK, type OperatorRegistry } from "./operators.js";
import { siteRecord } from "./site.js";

export const ACCOUNTABILITY_ACTOR = "system:accountability@1.0";
const HOUR_MS = 3_600_000;

type RegistryParams = { record?: { id?: string; country?: string }; catalogue?: { id?: string; country?: string } };
const registryOf = (f: Finding) => f.evidence[0]?.method.params?.registry as RegistryParams | undefined;
/** The country code the case's own registry evidence gives its site ("IRQ"). */
export const countryOf = (f: Finding): string | undefined => (registryOf(f)?.record?.country ?? registryOf(f)?.catalogue?.country)?.replace(/CROP$/, "");
/** The flare id of the Earth Observation Group's catalogue the case sits on, when its evidence holds one. */
export const catalogueIdOf = (f: Finding): string | undefined => registryOf(f)?.catalogue?.id;

/** A flaring case that describes one source and stores its detections (rule 2.0): the only kind that can be attributed. */
export const isSiteCase = (f: Finding): boolean => siteRecord(f)?.perSite === true;

/** What the operator records say about a case's site; null for a case that is not about one source. */
export function proposeAttribution(f: Finding, reg: OperatorRegistry): Attribution | null {
  const s = siteRecord(f);
  if (!s) return null;
  return attribute({ lat: s.lat, lon: s.lon, catalogueId: catalogueIdOf(f) }, reg);
}

/** The commitments that go with a case: the operator's own (when one is named) and the government's of the place. */
export function commitmentsFor(f: Finding, operator: string | undefined): Commitment[] {
  const gov = governmentCommitment(countryOf(f), f.aoi?.name);
  return [...(operator ? operatorCommitments(operator) : []), ...(gov ? [gov] : [])];
}

const LIMITS =
  "The record names an operator, not owners. It is one snapshot: it does not say who ran the site in earlier years, and it can be out of date after a sale. Heat at a listed flare is not a finding about why gas was burned.";

/** The operator record as a piece of evidence: the file, its hash, the row, how it was matched, what the second file says. */
export function attributionEvidence(a: Attribution, at: string): Evidence {
  if (a.confidence !== "record" || !a.operator || !a.asset) throw new Error("only an attribution of confidence \"record\" becomes evidence");
  return {
    id: `operator-record:${OGIM.id}:${a.asset.id}`,
    kind: "record",
    source: OGIM.id,
    dataset: "Natural_Gas_Flaring_Detections",
    datetime: `${OGIM.published}T00:00:00Z`,
    href: OGIM.page,
    digest: OGIM.sha256,
    asOf: at,
    method: {
      name: "operator_record",
      version: "1.0",
      params: {
        confidence: a.confidence,
        match: a.method,
        operator: a.operator,
        record: a.asset,
        file: { title: OGIM.title, url: OGIM.url, sha256: OGIM.sha256, published: OGIM.published, retrieved: OGIM.retrieved, licence: OGIM.licence, extractSha256: OGIM.extract.sha256 },
        crossCheck: a.crossCheck && { ...a.crossCheck, title: WORLD_BANK.title, url: WORLD_BANK.url, sha256: WORLD_BANK.sha256, retrieved: WORLD_BANK.retrieved },
        limits: LIMITS,
      },
    },
    summary: `${OGIM.title} lists flare ${a.asset.id}${a.asset.name ? ` (${a.asset.name})` : ""}, ${a.distanceKm} km from the source, with the operator ${a.operator}. The World Bank's flare file of ${WORLD_BANK.published} names the same operator for it. ${LIMITS} Credit: ${OGIM.credit}.`,
    values: { distanceKm: a.distanceKm ?? 0 },
  };
}

const slug = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A listed commitment as a piece of evidence: the list, its hash on the day it was read, and what it does not cover. */
export function commitmentEvidence(c: Commitment): Evidence {
  const who = c.by === "operator" ? `the company ${c.endorser}` : `the government of ${c.endorser}`;
  return {
    id: `commitment:${c.list}:${c.by}:${slug(c.endorser)}`,
    kind: "document",
    source: "worldbank-zrf",
    datetime: `${c.retrieved}T00:00:00Z`,
    href: c.url,
    digest: c.sha256,
    method: { name: "commitment_list", version: "1.0", params: { ...c, promise: ZRF.promise, limits: ZRF.limits } },
    summary: `The World Bank's list of endorsers of “${c.title}”, read on ${c.retrieved}, names ${who}${c.since ? ` (endorsed ${c.since})` : ""}. ${ZRF.promise} ${ZRF.limits} A lit flare is therefore not shown here as a broken commitment.`,
  };
}

/** What the signed ledger says about who operates a case's site and what happened after it was told. */
export interface LedgerAttribution {
  operator: string;
  asset: { id: string; name: string };
  source: string;
  sourceDate: string;
  method: string;
  distanceKm: number | null;
  confidence: "record";
  commitments: Commitment[];
  notice: null | { sentAt: string | null; recordedAt: string; unreachable: boolean };
  replies: { receivedAt: string }[];
}

const isCommitment = (p: unknown): p is Commitment => !!p && typeof p === "object" && typeof (p as Commitment).list === "string" && typeof (p as Commitment).endorser === "string";

/** Commitments already on a case's ledger record (operator and government). */
export const ledgerCommitments = (f: Finding): Commitment[] => f.evidence.filter((e) => e.method.name === "commitment_list").map((e): unknown => e.method.params).filter(isCommitment);

/** The attribution a case carries on the ledger, with its notice and replies; null when no party is named there. */
export function onLedger(f: Finding): LedgerAttribution | null {
  const party = f.attribution?.party;
  const e = f.evidence.find((x) => x.method.name === "operator_record");
  if (!party || !e) return null;
  const p = e.method.params as { match?: string; record?: { id?: string; name?: string | null } } | undefined;
  const n = f.notifications.filter((x) => x.to.kind === "party").at(-1);
  return {
    operator: party.name,
    asset: { id: p?.record?.id ?? party.registry.id, name: f.attribution!.subject.name },
    source: e.source,
    sourceDate: e.datetime.slice(0, 10),
    method: p?.match ?? "flare-record",
    distanceKm: e.values?.distanceKm ?? null,
    confidence: "record",
    commitments: ledgerCommitments(f),
    notice: n ? { sentAt: n.unreachable ? null : (n.sentAt ?? n.at), recordedAt: n.at, unreachable: n.unreachable === true } : null,
    replies: f.replies.map((r) => ({ receivedAt: r.receivedAt })),
  };
}

// ---- the record file -----------------------------------------------------------------------------------------

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "findingId must be a full UUID");
const rfc3339 = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, "RFC 3339 UTC timestamp required");
const sha = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in hex");

const sent = z
  .object({
    findingId: uuid,
    /** When the notice left. */
    sentAt: rfc3339,
    /** How it travelled, and the public address of that channel (a contact form's URL), if it has one. */
    channelKind: z.enum(["web_form", "email", "post", "regulator", "other"]),
    channel: z.string().url().optional(),
    /** SHA-256 of the exact notice text that was sent (the draft's hash when it was sent unchanged). */
    noticeSha256: sha,
    /** The channel's own receipt (a ticket number), never a person's name. */
    receipt: z.string().max(300).optional(),
  })
  .strict();
const unreachable = z
  .object({ findingId: uuid, unreachable: z.literal(true), attempts: z.array(z.object({ channel: z.string().min(1), at: rfc3339, note: z.string().max(500).optional() })).min(2, "list at least two attempted channels") })
  .strict();
const reply = z.object({ findingId: uuid, receivedAt: rfc3339, text: z.string().trim().min(1).max(20_000) }).strict();

export const recordFile = z
  .object({ version: z.literal(1), notices: z.array(z.union([sent, unreachable])).max(500).default([]), replies: z.array(reply).max(500).default([]) })
  .strict();
export type RecordFile = z.infer<typeof recordFile>;

export function parseRecordFile(raw: unknown): RecordFile {
  const r = recordFile.safeParse(raw);
  if (!r.success) throw new Error(`record file: ${r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  return r.data;
}

export interface RecordOptions {
  /** `reviewer:<handle>`: who decided. */
  actor: string;
  /** Two distinct identities who checked the attribution against the record (`reviewer:` or `model:`). */
  reviewers: readonly string[];
  registry: OperatorRegistry;
  now: Date;
}

export interface RecordPlan {
  ok: boolean;
  items: { findingId: string; what: string; title: string; events: EventInput[] }[];
  refused: { findingId: string; what: string; message: string }[];
}

type Reader = Pick<Ledger, "get" | "list">;
const iso = (ms: number) => new Date(ms).toISOString();
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

function noticeEvents(f: Finding, n: RecordFile["notices"][number], o: RecordOptions): EventInput[] {
  const { findingId } = f;
  const now = o.now.getTime();
  if (!isSiteCase(f)) throw new Error("this case is not about one flare source with stored detections (flaring rule 2.0), so no operator is attributed to it");
  if (!["published", "notified", "replied", "no_response"].includes(f.status)) throw new Error(`only a published, standing case is taken to an operator (status is ${f.status})`);
  const done = f.notifications.find((x) => x.to.kind === "party" && ("unreachable" in n ? x.unreachable === true : x.proof?.noticeSha256 === n.noticeSha256 && x.sentAt === n.sentAt));
  if (done && f.attribution?.party) return []; // already applied
  if (f.notifications.some((x) => x.to.kind === "party")) throw new Error("this case already records a different notice to its operator");
  const a = proposeAttribution(f, o.registry)!;
  if (a.confidence !== "record" || !a.operator || !a.asset) throw new Error(`not attributed (${a.confidence}): ${a.reason ?? "no record"}`);
  let publicAt = iso(now);
  if (!("unreachable" in n)) {
    const sentMs = Date.parse(n.sentAt);
    if (sentMs > now) throw new Error("sentAt is in the future");
    publicAt = iso(sentMs + NOTICE_PRIVATE_HOURS * HOUR_MS);
    const hours = (now - sentMs) / HOUR_MS;
    if (hours < NOTICE_PRIVATE_HOURS) throw new Error(`the operator was told ${Math.floor(hours)} h ago; it is named no earlier than ${NOTICE_PRIVATE_HOURS} h after the notice (from ${publicAt})`);
  }
  const have = new Set(f.evidence.map((e) => e.id));
  const evidence = [attributionEvidence(a, iso(now)), ...commitmentsFor(f, a.operator).map(commitmentEvidence)].filter((e) => !have.has(e.id));
  const registry = { name: `${OGIM.title} (${OGIM.licence})`, url: OGIM.page, id: a.asset.id };
  const to = { kind: "party" as const, name: a.operator, ...("unreachable" in n || !n.channel ? {} : { channel: n.channel }) };
  return [
    ...(evidence.length ? [{ kind: "evidence_added", findingId, actor: ACCOUNTABILITY_ACTOR, evidence } satisfies EventInput] : []),
    { kind: "attributed", findingId, actor: o.actor, subject: { kind: "asset", name: a.asset.name ? `${a.asset.name} (flare ${a.asset.id})` : `flare ${a.asset.id}`, registry }, party: { name: a.operator, registry }, reviewers: [...o.reviewers] },
    "unreachable" in n
      ? { kind: "notified", findingId, actor: o.actor, to, publicAt, unreachable: true, attempts: n.attempts }
      : { kind: "notified", findingId, actor: o.actor, to, publicAt, sentAt: n.sentAt, proof: { noticeSha256: n.noticeSha256, channelKind: n.channelKind, ...(n.receipt ? { receipt: n.receipt } : {}) } },
  ];
}

function replyEvents(f: Finding, r: RecordFile["replies"][number], o: RecordOptions): EventInput[] {
  if (f.replies.some((x) => x.receivedAt === r.receivedAt && x.text === r.text)) return []; // already applied
  const party = f.attribution?.party;
  if (!party || !f.notifications.some((x) => x.to.kind === "party")) throw new Error("a reply is recorded only for a case whose operator is named and was told");
  if (EMAIL.test(r.text)) throw new Error("the reply contains an e-mail address: remove contact details and personal names before it is published (it is shown word for word)");
  if (Date.parse(r.receivedAt) > o.now.getTime()) throw new Error("receivedAt is in the future");
  // The sender is the company the record names, never a person.
  return [{ kind: "replied", findingId: f.findingId, actor: o.actor, from: party.name, text: r.text, receivedAt: r.receivedAt }];
}

/** Cases whose operator was told 30 days ago or more and has not answered: the status move that says so. */
function dueEvents(f: Finding, o: RecordOptions): EventInput[] {
  if (f.status !== "notified" || f.replies.length) return [];
  const n = f.notifications.find((x) => x.to.kind === "party" && !x.unreachable);
  if (!n) return [];
  const sentAt = n.sentAt ?? n.at;
  const days = Math.floor((o.now.getTime() - Date.parse(sentAt)) / (24 * HOUR_MS));
  if (days < NOTICE_PUBLIC_DAYS) return [];
  return [{ kind: "status_changed", findingId: f.findingId, actor: o.actor, from: "notified", to: "no_response", reason: `No reply recorded ${days} days after the notice of ${sentAt.slice(0, 10)}.` }];
}

function simulate(f: Finding, inputs: EventInput[], at: string): Finding {
  let cur = f;
  for (const input of inputs) {
    const ev: FindingEvent = eventPayload.parse({ ...input, v: 1, eventId: uuidv7(), at, prev: cur.lastEventHash });
    checkAppend(cur, ev);
    cur = applyEvent(cur, ev);
  }
  return cur;
}

/** Plan a record file against the ledger. `ok` only when every entry is acceptable. Appends nothing. */
export function planRecord(ledger: Reader, file: RecordFile, o: RecordOptions): RecordPlan {
  if (new Set(o.reviewers).size < 2 || o.reviewers.some((r) => !/^(reviewer|model):\S/.test(r))) throw new Error("naming an operator takes two distinct reviewers (reviewer:<handle> or model:<id>)");
  const plan: RecordPlan = { ok: true, items: [], refused: [] };
  const at = o.now.toISOString();
  const state = new Map<string, Finding>();
  const step = (findingId: string, what: string, make: (f: Finding) => EventInput[]) => {
    const f = state.get(findingId) ?? ledger.get(findingId);
    try {
      if (!f) throw new Error("no such finding in this ledger");
      const events = make(f);
      state.set(findingId, simulate(f, events, at));
      plan.items.push({ findingId, what, title: f.title, events });
    } catch (e) {
      plan.refused.push({ findingId, what, message: e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : e instanceof Error ? e.message : String(e) });
    }
  };
  for (const n of file.notices) step(n.findingId, "unreachable" in n ? "unreachable" : "notice", (f) => noticeEvents(f, n, o));
  for (const r of file.replies) step(r.findingId, "reply", (f) => replyEvents(f, r, o));
  for (const f of ledger.list()) {
    const cur = state.get(f.findingId) ?? f;
    if (dueEvents(cur, o).length) step(f.findingId, "no reply", (g) => dueEvents(g, o));
  }
  plan.ok = plan.refused.length === 0;
  return plan;
}

/** Append a plan's events. Refuses a plan with refusals. */
export function applyRecord(ledger: Pick<Ledger, "append">, plan: RecordPlan): { findingId: string; kind: string; index: number }[] {
  if (!plan.ok) throw new Error(`record refused: ${plan.refused.length} entr${plan.refused.length === 1 ? "y" : "ies"} cannot be applied; nothing was appended`);
  const appended: { findingId: string; kind: string; index: number }[] = [];
  for (const item of plan.items) {
    for (const input of item.events) {
      const { event, index } = ledger.append(input);
      appended.push({ findingId: event.findingId, kind: event.kind, index });
    }
  }
  return appended;
}
