// The flaring record (docs/accountability.md): who a public record names as a flare's operator, what was
// pledged, and what the ledger says happened after the operator was told. Offline: small operator files, a
// throwaway ledger. Every rule the document states has its refusal tested here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attribute } from "../src/accountability/attribute.js";
import { governmentCommitment, operatorCommitments, ZRF_COMPANIES, ZRF_GOVERNMENTS } from "../src/accountability/commitments.js";
import { accountabilityMode } from "../src/accountability/mode.js";
import { noticeDraft } from "../src/accountability/notice.js";
import { EXTRACT_COLUMNS, mirroredExtract, OGIM, operatorRegistry, parseOperatorExtract, type OperatorRegistry } from "../src/accountability/operators.js";
import { applyRecord, commitmentsFor, onLedger, parseRecordFile, planRecord, proposeAttribution, type RecordOptions } from "../src/accountability/record.js";
import { buildPlacesRecord, countryNameOf } from "../src/accountability/places.js";
import { buildScoreboard } from "../src/accountability/scoreboard.js";
import { siteRecord } from "../src/accountability/site.js";
import { eventPayload, publishGates, type Finding } from "../src/ledger/schema.js";
import { Ledger, type EventInput } from "../src/ledger/store.js";
import { exportSite } from "../src/watch/export.js";

const tsv = (rows: string[][]) => `${EXTRACT_COLUMNS.join("\t")}\n${rows.map((r) => r.join("\t")).join("\n")}\n`;
// One flare per situation. s_1: both files agree. s_2: no operator. s_3/s_4: two operators within 1 km.
// s_5: the files disagree. s_6: only OGIM lists it. s_7/s_8: neighbours of an unlisted source, same operator.
const OGIM_ROWS = [
  ["s_1", "31.0830", "47.6260", "IRAQ", "Basra Oil Company", "MAJNOON (TSC)", "OIL", "ONSHORE"],
  ["s_2", "10.0000", "10.0000", "NIGERIA", "N/A", "N/A", "N/A", "ONSHORE"],
  ["s_3", "20.0000", "20.0000", "LIBYA", "Agoco", "SARIR", "OIL", "ONSHORE"],
  ["s_4", "20.0040", "20.0000", "LIBYA", "Sirte Oil Company", "NASSER", "OIL", "ONSHORE"],
  ["s_5", "4.2900", "8.1680", "NIGERIA", "ExxonMobil", "UNAM", "OIL", "OFFSHORE"],
  ["s_6", "40.0000", "40.0000", "IRAQ", "North Oil Company (Iraq)", "KHABBAZ", "OIL", "ONSHORE"],
  ["s_7", "50.0200", "50.0000", "RUSSIA", "Dulisma", "DULISMINSKOYE", "OIL", "ONSHORE"],
  ["s_8", "49.9800", "50.0000", "RUSSIA", "Dulisma", "DULISMINSKOYE", "OIL", "ONSHORE"],
  ["s_9", "25.0010", "49.1500", "SAUDI ARABIA", "Saudi Aramco", "GHAWAR (OIL)", "OIL", "ONSHORE"],
];
const WB_ROWS = OGIM_ROWS.filter((r) => r[0] !== "s_6").map((r) => (r[0] === "s_5" ? [...r.slice(0, 4), "Seplat Energy", ...r.slice(5)] : r[0] === "s_2" ? [...r.slice(0, 4), "NA", "NA", "NA", r[7]!] : r));
const REG: OperatorRegistry = { ogim: parseOperatorExtract(tsv(OGIM_ROWS)), worldBank: parseOperatorExtract(tsv(WB_ROWS)) };

test("attribute: a record only when both files name the same operator for a listed flare within 1 km; otherwise it refuses", () => {
  const a = attribute({ lat: 31.0835, lon: 47.6262, catalogueId: "s_1" }, REG);
  assert.equal(a.confidence, "record");
  assert.equal(a.operator, "Basra Oil Company");
  assert.deepEqual([a.asset?.id, a.asset?.name, a.source, a.sourceDate, a.method], ["s_1", "MAJNOON (TSC)", "ogim", OGIM.published, "flare-record"]);
  assert.ok(a.distanceKm !== null && a.distanceKm < 0.1);
  assert.equal(a.crossCheck?.agrees, true);
  assert.equal(a.owners, undefined, "the files hold no owners; none is derived");

  const none = attribute({ lat: 0, lon: 0 }, REG);
  assert.deepEqual([none.confidence, none.operator, none.method], ["unknown", undefined, "none"]);
  assert.match(none.reason!, /No listed flare within 5 km/);
  const blank = attribute({ lat: 10, lon: 10 }, REG);
  assert.equal(blank.confidence, "unknown");
  assert.match(blank.reason!, /names no operator/);
  const two = attribute({ lat: 20.002, lon: 20 }, REG);
  assert.equal(two.confidence, "unknown");
  assert.match(two.reason!, /different operators \(Agoco; Sirte Oil Company\)/);
  assert.equal(two.operator, undefined);
  const conflict = attribute({ lat: 4.29, lon: 8.168 }, REG);
  assert.equal(conflict.confidence, "unknown");
  assert.match(conflict.reason!, /disagree.*ExxonMobil.*Seplat Energy/);

  // Not confirmed by the second file: never more than "likely".
  assert.equal(attribute({ lat: 40, lon: 40 }, REG).confidence, "likely");
  assert.equal(attribute({ lat: 31.0835, lon: 47.6262 }, { ...REG, worldBank: null }).confidence, "likely");
  // No flare at the spot, neighbours 2 km north and south with one operator: likely. With a second operator in range: unknown.
  const near = attribute({ lat: 50, lon: 50 }, REG);
  assert.deepEqual([near.confidence, near.operator, near.method], ["likely", "Dulisma", "neighbouring-flares"]);
  const mixed = attribute({ lat: 50, lon: 50 }, { ...REG, ogim: [...REG.ogim, { ...REG.ogim[6]!, id: "s_x", lat: 50.03, operator: "Other Co" }] });
  assert.equal(mixed.confidence, "unknown");
});

test("operator files: only the pinned bytes are accepted, and a missing OGIM extract is an error", () => {
  assert.throws(() => parseOperatorExtract("id,lat\n"), /unexpected operator extract/);
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-ops-"));
  assert.equal(mirroredExtract(OGIM, dir), null);
  assert.throws(() => operatorRegistry(dir), /is not in the mirror/);
  assert.match(OGIM.sha256, /^[0-9a-f]{64}$/);
  assert.equal(REG.ogim[1]!.operator, null, "N/A is no operator");
});

test("commitments: the list as published, matched on the record's own name only", () => {
  assert.equal(ZRF_COMPANIES.length, 60);
  assert.equal(Object.keys(ZRF_GOVERNMENTS).length, 37);
  const names = (op: string) => operatorCommitments(op).map((c) => c.endorser);
  assert.deepEqual(names("Saudi Aramco"), ["Saudi Aramco"]);
  assert.equal(operatorCommitments("Saudi Aramco")[0]!.since, "2019-11-06");
  assert.deepEqual(names("QatarEnergy LNG"), ["QatarEnergy"]);
  assert.deepEqual(names("EXXON"), ["ExxonMobil"]);
  assert.deepEqual(names("Shell Petroleum Development Company of Nigeria"), ["Shell"]);
  assert.equal(operatorCommitments("NNPC Limited")[0]!.since, null, "no date is published, so none is shown");
  // A joint venture or a successor under another name carries no pledge, whoever owns it; a fragment of a word never matches.
  for (const op of ["Basra Energy Company", "Renaissance Africa Energy", "Seashell Resources", "Benin Oil", "Krasnoyarskneftegaz"]) assert.deepEqual(names(op), [], op);
  assert.equal(governmentCommitment("IRQ")?.endorser, "Iraq");
  assert.equal(governmentCommitment("SAUCROP")?.endorser, "Saudi Arabia");
  assert.equal(governmentCommitment(undefined, "Al-Basrah District, Basra Governorate (Iraq)")?.endorser, "Iraq");
  assert.equal(governmentCommitment("IRN", "Khuzestan Province (Iran)"), null);
});

// ---- a published rule 2.0 case in a throwaway ledger ---------------------------------------------------------

const A = "01a29f1b-0000-7000-8000-00000000000a";
const B = "01a29f1b-0000-7000-8000-00000000000b";
const C = "01a29f1b-0000-7000-8000-00000000000c";
const OLD = "01a0df46-0000-7000-8000-00000000000d";
const nights = (days: number[], lat: number, lon: number) => days.flatMap((d) => [[lat, lon, `2026-12-${String(d).padStart(2, "0")}T22:10:00Z`, 12 + d, 331.2, "VIIRS_NOAA20_NRT"]]);

function publishFlare(l: Ledger, findingId: string, o: { lat: number; lon: number; place: string; country?: string; catalogue?: string; lit?: number[]; v1?: boolean }): void {
  const sys = o.v1 ? "system:flaring@1.0" : "system:flaring@2.0";
  const slug = findingId.slice(-1);
  l.append({
    kind: "created",
    findingId,
    actor: sys,
    rule: { name: "flaring", version: o.v1 ? "1.0" : "2.0" },
    title: `Recurring night-time heat at a registered gas flare in ${o.place}`,
    summary: "A VIIRS night-time heat source was lit on most nights of the window.",
    tier: 2,
    geometry: { type: "Point", coordinates: [o.lon, o.lat] },
    bbox: [o.lon - 0.25, o.lat - 0.15, o.lon + 0.25, o.lat + 0.15],
    aoi: { id: `flare-${slug}`, name: o.place },
    observedAt: "2026-12-20T00:00:00Z",
    evidence: [
      {
        id: `firms-flaring-flare-${slug}-2026-11-21-2026-12-20`,
        kind: "alert",
        source: "firms-viirs_noaa20_nrt+viirs_noaa21_nrt",
        datetime: "2026-12-20T00:00:00Z",
        method: {
          name: "flaring",
          version: o.v1 ? "1.0" : "2.0",
          params: o.v1 ? { days: 30 } : { detections: nights(o.lit ?? [1, 2, 3, 5, 8, 13, 20], o.lat, o.lon), window: { from: "2026-11-21", to: "2026-12-20", days: 30 }, registry: { record: { id: "REC", bcm: 0.25, year: 2024, km: 0.1, ...(o.country ? { country: o.country } : {}) }, ...(o.catalogue ? { catalogue: { id: o.catalogue } } : {}) } },
        },
        values: { maxNights: (o.lit ?? [1, 2, 3, 5, 8, 13, 20]).length, maxFrp: 32, vnfTopBcm: 0.25, vnfYear: 2024, vnfTopKm: 0.1 },
      },
    ],
    at: "2026-12-20T06:00:00Z",
  });
  l.append({ kind: "confirmed", findingId, actor: sys, signal: { id: `eog-${slug}`, kind: "record", source: "eog-vnf-annual", datetime: "2024-12-31T00:00:00Z", method: { name: "flaring", version: "2.0" }, values: { bcm: 0.25 } }, independence: "provider", at: "2026-12-20T06:00:00Z" });
  l.append({ kind: "narrated", findingId, actor: "model:writer-1", text: "Headline\n\nLit on 7 of 30 nights.\n\nConfidence: medium", model: { id: "writer-1" }, promptSha256: "a".repeat(64), evidenceRefs: [`eog-${slug}`], at: "2026-12-20T07:00:00Z" } as EventInput);
  l.append({ kind: "reviewed", findingId, actor: "model:reviewer-1", decision: "approve", verdict: "publish", tier: 2, at: "2026-12-20T07:05:00Z" } as EventInput);
  const gates = publishGates(l.get(findingId)!, "2026-12-20T07:06:00Z");
  assert.ok(gates.ok, gates.missing.join("; "));
  l.append({ kind: "status_changed", findingId, actor: "model:reviewer-1", from: "confirmed", to: "published", reason: "Approved by an independent review.", gates: gates.gates, at: "2026-12-20T07:06:00Z" } as EventInput);
}

function ledgerWithCases(): { dir: string; l: Ledger } {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-acc-ledger-"));
  const l = Ledger.open(dir);
  publishFlare(l, A, { lat: 31.0835, lon: 47.6262, place: "Al-Qurnah District, Basra Governorate (Iraq)", country: "IRQ", catalogue: "s_1" });
  publishFlare(l, B, { lat: 25.001, lon: 49.1502, place: "Eastern Province (Saudi Arabia)", country: "SAUCROP", catalogue: "s_9", lit: [1, 2, 3] });
  publishFlare(l, C, { lat: 0.5, lon: 0.5, place: "Somewhere without a listed flare (Mexico)" });
  publishFlare(l, OLD, { lat: 31.0835, lon: 47.6262, place: "Rumaila field (Basra, Iraq)", v1: true });
  return { dir, l };
}

const NOW = new Date("2026-12-24T12:00:00Z");
const OPTS: RecordOptions = { actor: "reviewer:owner-2026-12", reviewers: ["reviewer:owner-2026-12", "model:attribution-check-1"], registry: REG, now: NOW };
const sentNotice = (findingId: string, sentAt: string) => ({ findingId, sentAt, channelKind: "web_form" as const, channel: "https://operator.example/contact", noticeSha256: "b".repeat(64), receipt: "ticket 4711" });

test("site record: nights lit are counted from the case's stored detections, per checked night", () => {
  const { l } = ledgerWithCases();
  const s = siteRecord(l.get(A)!, "2026-12-24")!;
  assert.equal(s.perSite, true);
  assert.deepEqual(s.nights, { asOf: "2026-12-24", d30: { lit: 7, checked: 26 }, d90: { lit: 7, checked: 30 }, lastLit: "2026-12-20" });
  assert.deepEqual(s.strongest, { mw: 32, night: "2026-12-20" });
  assert.deepEqual(s.survey, { bcm: 0.25, year: 2024, id: "REC", km: 0.1 });
  const old = siteRecord(l.get(OLD)!)!;
  assert.deepEqual([old.perSite, old.nights], [false, null]);
});

test("record: an operator is named in the ledger only 72 hours after it was told, with the record, the pledges and proof of the notice", () => {
  const { l } = ledgerWithCases();
  const file = (sentAt: string) => parseRecordFile({ version: 1, notices: [sentNotice(A, sentAt)] });

  const early = planRecord(l, file("2026-12-23T12:00:00Z"), OPTS);
  assert.equal(early.ok, false);
  assert.match(early.refused[0]!.message, /told 24 h ago; it is named no earlier than 72 h after the notice \(from 2026-12-26T12:00:00.000Z\)/);
  assert.throws(() => applyRecord(l, early), /nothing was appended/);
  assert.equal(planRecord(l, file("2026-12-25T00:00:00Z"), OPTS).refused[0]!.message, "sentAt is in the future");
  // Not attributed, an earlier whole-field case, one reviewer: all refused.
  assert.match(planRecord(l, parseRecordFile({ version: 1, notices: [sentNotice(C, "2026-12-20T12:00:00Z")] }), OPTS).refused[0]!.message, /not attributed \(unknown\): No listed flare/);
  assert.match(planRecord(l, parseRecordFile({ version: 1, notices: [sentNotice(OLD, "2026-12-20T12:00:00Z")] }), OPTS).refused[0]!.message, /not about one flare source/);
  assert.throws(() => planRecord(l, file("2026-12-20T12:00:00Z"), { ...OPTS, reviewers: [OPTS.actor] }), /two distinct reviewers/);
  assert.throws(() => parseRecordFile({ version: 1, notices: [{ findingId: A, unreachable: true, attempts: [{ channel: "web form", at: "2026-12-20T12:00:00Z" }] }] }), /at least two attempted channels/);

  const plan = planRecord(l, file("2026-12-21T09:00:00Z"), OPTS);
  assert.ok(plan.ok, JSON.stringify(plan.refused));
  assert.deepEqual(plan.items[0]!.events.map((e) => e.kind), ["evidence_added", "attributed", "notified"]);
  const before = l.get(A)!.narration!.text;
  applyRecord(l, plan);
  const f = l.get(A)!;
  assert.equal(f.status, "notified");
  assert.equal(f.narration!.text, before, "the signed text of the case is not rewritten");
  assert.equal(f.attribution!.party!.name, "Basra Oil Company");
  assert.equal(f.attribution!.subject.kind, "asset");
  assert.deepEqual(f.attribution!.reviewers, OPTS.reviewers);
  const rec = f.evidence.find((e) => e.method.name === "operator_record")!;
  assert.deepEqual([rec.id, rec.source, rec.digest, rec.datetime], ["operator-record:ogim:s_1", "ogim", OGIM.sha256, `${OGIM.published}T00:00:00Z`]);
  assert.match(rec.summary!, /names an operator, not owners/);
  assert.deepEqual(f.evidence.filter((e) => e.method.name === "commitment_list").map((e) => e.id), ["commitment:zrf-2030:government:iraq"]);
  const n = f.notifications[0]!;
  assert.deepEqual([n.to.name, n.sentAt, n.publicAt, n.proof], ["Basra Oil Company", "2026-12-21T09:00:00Z", "2026-12-24T09:00:00.000Z", { noticeSha256: "b".repeat(64), channelKind: "web_form", receipt: "ticket 4711" }]);
  assert.equal(l.verify().problems.length, 0);
  assert.deepEqual(onLedger(f)!.notice, { sentAt: "2026-12-21T09:00:00Z", recordedAt: n.at, unreachable: false });

  // Applying the same file again appends nothing; a second, different notice is refused.
  assert.deepEqual(planRecord(l, file("2026-12-21T09:00:00Z"), OPTS).items[0]!.events, []);
  assert.match(planRecord(l, file("2026-12-20T09:00:00Z"), OPTS).refused[0]!.message, /already records a different notice/);

  // A reply is shown under the company's name, word for word; contact details are refused.
  const withMail = planRecord(l, parseRecordFile({ version: 1, replies: [{ findingId: A, receivedAt: "2026-12-24T10:00:00Z", text: "Write to press@operator.example." }] }), OPTS);
  assert.match(withMail.refused[0]!.message, /e-mail address/);
  assert.match(planRecord(l, parseRecordFile({ version: 1, replies: [{ findingId: B, receivedAt: "2026-12-24T10:00:00Z", text: "We do not operate it." }] }), OPTS).refused[0]!.message, /named and was told/);
  applyRecord(l, planRecord(l, parseRecordFile({ version: 1, replies: [{ findingId: A, receivedAt: "2026-12-24T10:00:00Z", text: "The flare is used for safety." }] }), OPTS));
  assert.deepEqual([l.get(A)!.status, l.get(A)!.replies[0]!.from], ["replied", "Basra Oil Company"]);
});

test("record: unreachable needs two attempts and names at once; silence becomes no_response after 30 days", () => {
  const { l } = ledgerWithCases();
  applyRecord(l, planRecord(l, parseRecordFile({ version: 1, notices: [{ findingId: A, unreachable: true, attempts: [{ channel: "web form", at: "2026-12-22T09:00:00Z" }, { channel: "post", at: "2026-12-23T09:00:00Z" }] }, sentNotice(B, "2026-12-21T09:00:00Z")] }), OPTS));
  assert.equal(l.get(A)!.notifications[0]!.unreachable, true);
  assert.equal(l.get(B)!.status, "notified");
  assert.deepEqual(l.get(B)!.evidence.filter((e) => e.method.name === "commitment_list").map((e) => e.id), ["commitment:zrf-2030:operator:saudi-aramco", "commitment:zrf-2030:government:saudi-arabia"]);
  const later = { ...OPTS, now: new Date("2027-01-21T09:00:00Z") };
  const due = planRecord(l, parseRecordFile({ version: 1 }), later);
  assert.deepEqual(due.items.map((i) => [i.findingId, i.what, i.events[0]!.kind]), [[B, "no reply", "status_changed"]]);
  applyRecord(l, due);
  assert.equal(l.get(B)!.status, "no_response");
  assert.deepEqual(planRecord(l, parseRecordFile({ version: 1 }), later).items, []);
});

test("ledger: a notice cannot have been sent after it was recorded, and an unreachable one was never sent", () => {
  const { l } = ledgerWithCases();
  const base = { kind: "notified", findingId: A, actor: "reviewer:owner-2026-12", to: { kind: "party", name: "X" }, publicAt: "2026-12-30T00:00:00Z" } as const;
  assert.throws(() => l.append({ ...base, sentAt: "2026-12-25T00:00:00Z", at: "2026-12-24T00:00:00Z" } as EventInput), /sent after it was recorded/);
  assert.throws(() => l.append({ ...base, unreachable: true, attempts: [{ channel: "a", at: "2026-12-22T00:00:00Z" }, { channel: "b", at: "2026-12-23T00:00:00Z" }], sentAt: "2026-12-22T00:00:00Z", at: "2026-12-24T00:00:00Z" } as EventInput), /never sent/);
  assert.throws(() => eventPayload.parse({ ...base, v: 1, eventId: A, at: "2026-12-24T00:00:00Z", prev: null, proof: { noticeSha256: "short", channelKind: "web_form" } }));
});

test("scoreboard: the public one names only operators the ledger names; the owner preview marks the rest; unattributed stays unattributed", () => {
  const { l } = ledgerWithCases();
  const pub = buildScoreboard(l.list(), { registry: REG, now: NOW });
  assert.deepEqual(pub.counts, { sites: 3, named: 0, notAttributed: 3, told: 0, replied: 0, withOperatorCommitment: 0, withGovernmentCommitment: 3 });
  assert.ok(!JSON.stringify(pub).includes("Basra Oil Company") && !JSON.stringify(pub).includes("Aramco"), "nobody is named before being told");
  assert.match(pub.sites.find((r) => r.caseId === A)!.unattributed!, /has not been told yet, so it is not named here/);
  assert.match(pub.sites.find((r) => r.caseId === C)!.unattributed!, /^Not attributed\. No listed flare within 5 km/);
  assert.deepEqual(pub.fieldCases.map((f) => f.caseId), [OLD]);
  assert.equal(buildScoreboard(l.list(), { now: NOW }).sites[0]!.unattributed, "Not attributed yet.");

  const pre = buildScoreboard(l.list(), { registry: REG, preview: true, now: NOW });
  assert.equal(pre.mode, "preview");
  // Sites of operators that have pledged come first, even with fewer nights lit; unattributed sites last.
  assert.deepEqual(pre.sites.map((r) => [r.caseId, r.operator?.name ?? null, r.operator?.preview ?? null, r.response.state]), [[B, "Saudi Aramco", true, "not_told"], [A, "Basra Oil Company", true, "not_told"], [C, null, null, "not_told"]]);
  assert.deepEqual(pre.operators.map((o) => [o.name, o.mostLit30, o.commitments.map((c) => c.endorser)]), [["Saudi Aramco", 3, ["Saudi Aramco"]], ["Basra Oil Company", 7, []]]);

  applyRecord(l, planRecord(l, parseRecordFile({ version: 1, notices: [sentNotice(A, "2026-12-21T09:00:00Z")] }), OPTS));
  const after = buildScoreboard(l.list(), { registry: REG, now: NOW });
  const row = after.sites.find((r) => r.caseId === A)!;
  assert.deepEqual([row.operator?.name, row.operator?.preview, row.operator?.source, row.operator?.confidence], ["Basra Oil Company", undefined, "ogim", "record"]);
  assert.deepEqual(row.response, { state: "told", toldOn: "2026-12-21", days: 3 });
  assert.equal(after.counts.named, 1);
  assert.ok(!JSON.stringify(after).includes("Aramco"));
  // A withdrawn case is held against nobody.
  l.append({ kind: "retracted", findingId: A, actor: "reviewer:owner-2026-12", reason: "The record named the wrong operator." });
  assert.equal(buildScoreboard(l.list(), { registry: REG, now: NOW }).sites.some((r) => r.caseId === A), false);
});

test("notice draft: facts, sources, how to reply; no accusation; nothing is sent", () => {
  const { l } = ledgerWithCases();
  const f = l.get(B)!;
  const a = proposeAttribution(f, REG)!;
  const d = noticeDraft(f, a, commitmentsFor(f, a.operator), "https://vital.example.org");
  const flat = d.text.replace(/\n/g, " ");
  assert.match(flat, /Saudi Aramco/);
  assert.match(flat, /on 3 of the 30 nights checked in the 30 days to 2026-12-20/);
  assert.match(flat, /https:\/\/vital\.example\.org\/watch\/case\/01a29f1b-0000-7000-8000-00000000000b\//);
  assert.match(flat, /cannot tell routine flaring from safety or emergency flaring/);
  assert.match(flat, /No earlier than 72 hours/);
  assert.match(flat, /endorser of "Zero Routine Flaring by 2030"/);
  assert.match(flat, /"is not legally binding"/);
  assert.ok(!/illegal|violat|breach|you (have )?(broke|failed)/i.test(flat));
  assert.ok(d.text.split("\n").every((line) => line.length <= 110));
  assert.match(d.sha256, /^[0-9a-f]{64}$/);
  assert.throws(() => noticeDraft(l.get(C)!, proposeAttribution(l.get(C)!, REG)!, []), /only for an attribution of confidence "record"/);
});

// ---- the switch ------------------------------------------------------------------------------------------------

function walk(root: string, rel = ""): string[] {
  return readdirSync(join(root, rel)).flatMap((n) => (statSync(join(root, rel, n)).isDirectory() ? walk(root, join(rel, n)) : [join(rel, n)]));
}
const textOf = (out: string) => walk(out).filter((f) => /\.(html|json|xml|txt)$/.test(f) && !f.startsWith("ledger/")).map((f) => readFileSync(join(out, f), "utf8")).join("\n");

test("switch: off (the default) exports nothing of the flaring record; on adds the page, the data and the links, and names nobody who was not told", async () => {
  const { dir } = ledgerWithCases();
  const run = async (accountability?: "off" | "places" | "on" | "preview") => {
    const out = join(mkdtempSync(join(tmpdir(), "earthdeck-acc-site-")), "s");
    await exportSite({ out, ledgerDir: dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", accountability, operators: REG, now: NOW });
    return out;
  };
  const off = await run();
  assert.equal(existsSync(join(off, "flaring")), false);
  assert.equal(existsSync(join(off, "api/flaring")), false);
  // What the export itself writes. TRUST.md (and its page) is the standing policy text, copied as it is: it describes the record by place.
  const offText = walk(off).filter((f) => /\.(html|json|xml|txt)$/.test(f) && !f.startsWith("ledger/") && f !== "trust.html").map((f) => readFileSync(join(off, f), "utf8")).join("\n");
  assert.ok(!/flaring\/|Flaring record|scoreboard|OGIM|Zero Routine Flaring|Basra Oil Company|Aramco/.test(offText), "off: no page, no link, no source line, no operator");
  assert.equal(JSON.parse(readFileSync(join(off, "api/stats.json"), "utf8")).site.accountability, false);

  const on = await run("on");
  const page = readFileSync(join(on, "flaring/index.html"), "utf8");
  assert.match(page, /<h1 class="page-h">Gas flaring: the record<\/h1>/);
  assert.match(page, /cannot tell routine flaring from safety or emergency flaring/);
  assert.match(page, /No operator is named yet/);
  assert.match(page, /href="\.\.\/watch\/case\/01a29f1b-0000-7000-8000-00000000000a\/"/);
  assert.match(page, /Government of Iraq: <a class="link" href="https:\/\/www\.worldbank\.org\/en\/programs\/zero-routine-flaring-by-2030\/endorsers"/);
  assert.ok(!page.includes("noindex"));
  const onText = textOf(on);
  assert.ok(!/Basra Oil Company|Aramco/.test(onText), "on: an operator that was not told is named nowhere on the site");
  assert.ok(!/marc|sperzel|marcoloco|github\.com|mailto:/i.test(page) && !/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(page), "the page is anonymous");
  assert.match(readFileSync(join(on, "index.html"), "utf8"), /href="flaring\/"[^>]*>Flaring record</);
  assert.match(readFileSync(join(on, "sitemap.xml"), "utf8"), /https:\/\/vital\.example\.org\/flaring\//);
  assert.match(readFileSync(join(on, "developers/index.html"), "utf8"), /api\/flaring\/scoreboard\.json/);
  const board = JSON.parse(readFileSync(join(on, "api/flaring/scoreboard.json"), "utf8"));
  assert.deepEqual([board.mode, board.counts.sites, board.counts.named, board.sources.length, board.limits.length], ["published", 3, 0, 3, 4]);

  const preview = await run("preview");
  const pre = readFileSync(join(preview, "flaring/index.html"), "utf8");
  assert.match(pre, /Owner preview\. Not published\./);
  assert.match(pre, /noindex/);
  assert.match(pre, /<b>Saudi Aramco<\/b> <span class="board-flag">preview: not told, not published<\/span>/);
  assert.ok(!readFileSync(join(preview, "sitemap.xml"), "utf8").includes("flaring/"));
});

// ---- places: the safe record. Countries, sites, governments' pledges. No company anywhere ----------------------

const D = "01a29f1b-0000-7000-8000-00000000000e";
const E = "01a29f1b-0000-7000-8000-00000000000f";
const F = "01a29f1b-0000-7000-8000-000000000010";
/** Every operator string of both extracts: what must never reach a published byte in `places`. */
const OPERATOR_STRINGS = [...new Set([...REG.ogim, ...REG.worldBank!].map((r) => r.operator).filter((o): o is string => o !== null))];

/** The four cases above, plus: a site where the two files disagree, one with only neighbours, a second site in Iraq. */
function ledgerForPlaces(): { dir: string; l: Ledger } {
  const { dir, l } = ledgerWithCases();
  publishFlare(l, D, { lat: 4.29, lon: 8.168, place: "Ramshir County, Khuzestan Province (Iran)", country: "IRN", catalogue: "s_5", lit: [1, 2] });
  publishFlare(l, E, { lat: 50, lon: 50, place: "Evenkiysky Rayon, Krasnoyarsk Krai (Russia)", lit: [4] });
  publishFlare(l, F, { lat: 40, lon: 40, place: "Kirkuk District, Kirkuk Governorate (Iraq)", lit: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
  return { dir, l };
}

test("places: countries whose government endorsed come first, each with its sites; a site carries a flare id and never a name", () => {
  const { l } = ledgerForPlaces();
  assert.deepEqual(OPERATOR_STRINGS.length, 8);
  const r = buildPlacesRecord(l.list(), { registry: REG, now: NOW });
  assert.equal(r.mode, "places");
  assert.deepEqual(r.countries.map((c) => [c.country, c.endorsement?.listedAs ?? null, c.sites.map((s) => s.caseId)]), [
    ["Iraq", "Iraq", [F, A]], // most nights lit first
    ["Mexico", "Mexico", [C]],
    ["Russia", "Russia", [E]],
    ["Saudi Arabia", "Saudi Arabia", [B]],
    ["Iran", null, [D]],
  ]);
  assert.deepEqual(r.counts, { sites: 6, countries: 5, endorsedCountries: 4, sitesInEndorsedCountries: 5, withPublicRecord: 2 });
  const e = r.countries[0]!.endorsement!;
  assert.deepEqual([e.title, e.since, e.url, e.retrieved], ["Zero Routine Flaring by 2030", null, "https://www.worldbank.org/en/programs/zero-routine-flaring-by-2030/endorsers", "2026-12-24"]);
  const site = (id: string) => r.countries.flatMap((c) => c.sites).find((s) => s.caseId === id)!;
  // A pointer only for confidence "record": the dataset, the flare's id, the public page. Nothing else from the match.
  assert.deepEqual(site(A).publicRecord, { dataset: "OGIM v3.1", flareId: "s_1", publisher: "EDF / MethaneSAT", licence: "CC BY 4.0", url: OGIM.page });
  assert.equal(site(B).publicRecord?.flareId, "s_9");
  for (const id of [C, D, E, F]) assert.equal(site(id).publicRecord, null, id); // nothing listed, files disagree, neighbours only, one file only
  assert.deepEqual(site(A).nights, { asOf: "2026-12-24", d30: { lit: 7, checked: 26 }, d90: { lit: 7, checked: 30 }, lastLit: "2026-12-20" });
  assert.deepEqual([site(A).caseUrl, site(A).evidenceUrl], [`watch/case/${A}/`, `api/ledger/${A}.json`]);
  assert.deepEqual(r.fieldCases.map((f) => f.caseId), [OLD]);
  assert.match(r.limits.join(" "), /We do not name companies\. A government's pledge is voluntary and covers routine flaring only\./);
  assert.match(r.limits.join(" "), /not an estimate of how much that country flares\. Countries are listed in alphabetical order, not ranked\./);

  const json = JSON.stringify(r);
  for (const op of OPERATOR_STRINGS) assert.ok(!json.includes(op), op);
  assert.ok(!/operator|told|replied|"name"|"field"/i.test(json), "no operator, no response, no field name: not even as a key");

  // Without the pinned records nothing is matched, and the record says that it did not look.
  const bare = buildPlacesRecord(l.list(), { now: NOW });
  assert.deepEqual([bare.recordsChecked, bare.counts.withPublicRecord, bare.counts.sites], [false, 0, 6]);
  // An attribution on the ledger is not read: the row is the same as before it.
  applyRecord(l, planRecord(l, parseRecordFile({ version: 1, notices: [sentNotice(A, "2026-12-21T09:00:00Z")] }), OPTS));
  const after = buildPlacesRecord(l.list(), { registry: REG, now: NOW });
  assert.ok(!JSON.stringify(after).includes("Basra Oil Company"));
  // The country is the one the case's own place name ends with; a bare code falls back to the listed name.
  assert.equal(countryNameOf(l.get(E)!), "Russia");
  assert.equal(countryNameOf({ ...l.get(A)!, aoi: { id: "x", name: "Flare field near 26.68, 52.12 (IRQ)" } }), "Iraq");
  assert.equal(countryNameOf({ ...l.get(D)!, aoi: { id: "x", name: "offshore" } }), "Iran");
  assert.equal(countryNameOf({ ...l.get(C)!, aoi: { id: "x", name: "A place without a country" } }), "Country not stated");
});

const everyByte = (out: string) => walk(out).map((f) => `${f}\n${readFileSync(join(out, f)).toString("latin1")}`).join("\n");

test("switch: places publishes the record by country with no operator string in any exported byte, and appends nothing", async () => {
  const { dir } = ledgerForPlaces();
  const sizeBefore = Ledger.open(dir, { createKey: false }).size;
  const out = join(mkdtempSync(join(tmpdir(), "earthdeck-acc-places-")), "s");
  await exportSite({ out, ledgerDir: dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", accountability: "places", operators: REG, now: NOW });
  assert.equal(Ledger.open(dir, { createKey: false }).size, sizeBefore, "the export appends nothing: no attribution evidence reaches the ledger");

  // The whole export: pages, JSON, feeds, the copied ledger, file names. Case-insensitive.
  const all = everyByte(out).toLowerCase();
  assert.ok(walk(out).some((f) => f.startsWith("ledger/")) && walk(out).some((f) => f.startsWith("feeds/")), "the ledger copy and the feeds are part of what is searched");
  for (const op of OPERATOR_STRINGS) assert.ok(!all.includes(op.toLowerCase()), `operator string in the export: ${op}`);

  const page = readFileSync(join(out, "flaring/index.html"), "utf8");
  assert.match(page, /<h1 class="page-h">Gas flaring: the record<\/h1>/);
  assert.match(page, /We do not name companies\. A government&#39;s pledge is voluntary and covers routine flaring only\.|We do not name companies\. A government's pledge is voluntary and covers routine flaring only\./);
  assert.match(page, /cannot tell routine flaring from safety or emergency flaring/);
  assert.match(page, /It is not an estimate of that country's flaring\./);
  // Endorsing countries first, then the rest.
  const order = ["Countries whose government has endorsed", "<h3>Iraq<", "<h3>Mexico<", "<h3>Russia<", "<h3>Saudi Arabia<", "Countries without a listed endorsement", "<h3>Iran<", "Earlier cases about a whole flare field"].map((x) => page.indexOf(x));
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]!)), JSON.stringify(order));
  assert.match(page, /The World Bank lists the government as an endorser of <a class="link" href="https:\/\/www\.worldbank\.org\/en\/programs\/zero-routine-flaring-by-2030\/endorsers" rel="noopener">“Zero Routine Flaring by 2030”<\/a>: endorsement date not published; list read 2026-12-24\./);
  assert.match(page, /The open public record for this flare: <a class="link" href="https:\/\/doi\.org\/10\.5281\/zenodo\.24505991" rel="noopener">OGIM v3\.1, flare s_1<\/a> \(EDF \/ MethaneSAT, CC BY 4\.0\)\./);
  assert.match(page, /The open public record: no listed flare matched\./);
  assert.match(page, /<b>7<\/b> of 26 nights checked/);
  assert.match(page, new RegExp(`href="\\.\\./watch/case/${A}/"`));
  assert.match(page, new RegExp(`href="\\.\\./api/ledger/${A}\\.json"`));
  assert.ok(!/operator|\btold\b|replied|reply is expected|not attributed|<table/i.test(page), "no operator column, no told or replied, no table of companies, no deadline for anyone");
  assert.ok(!page.includes("noindex"));
  assert.ok(!/marc|sperzel|marcoloco|github\.com|mailto:/i.test(page) && !/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(page), "the page is anonymous");

  const board = JSON.parse(readFileSync(join(out, "api/flaring/scoreboard.json"), "utf8"));
  assert.deepEqual([board.mode, board.counts.sites, board.counts.countries, board.recordsChecked, board.limits.length, board.operators, board.sites], ["places", 6, 5, true, 5, undefined, undefined]);
  assert.equal(JSON.parse(readFileSync(join(out, "api/stats.json"), "utf8")).site.accountability, "places");
  // Navigation, the landing's Today view, the sitemap, the developers page; the case pages name nobody either (searched above).
  const landing = readFileSync(join(out, "index.html"), "utf8");
  assert.match(landing, /href="flaring\/"[^>]*>Flaring record</);
  assert.match(landing, /<p class="pane-note"><a class="link" href="flaring\/">Gas flaring, country by country: the record<\/a><\/p>/);
  assert.match(readFileSync(join(out, "sitemap.xml"), "utf8"), /https:\/\/vital\.example\.org\/flaring\//);
  assert.match(readFileSync(join(out, "developers/index.html"), "utf8"), /no company is named/);
  assert.ok(!/operator and field names|cross-check of operator names/.test(landing), "the credits do not speak of operator names");
});

test("owner preview: refused where a site is deployed from, and marked so that it cannot be uploaded by mistake", async () => {
  const { dir } = ledgerWithCases();
  const base = { ledgerDir: dir, siteDir: null, pulse: "off" as const, operators: REG, now: NOW };
  const root = mkdtempSync(join(tmpdir(), "earthdeck-acc-preview-"));
  const pub = join(root, "public");
  await exportSite({ ...base, out: pub, accountability: "places" });
  await assert.rejects(exportSite({ ...base, out: pub, accountability: "preview" }), /holds a public export/);
  assert.ok(existsSync(join(pub, "flaring/index.html")) && !readFileSync(join(pub, "flaring/index.html"), "utf8").includes("Aramco"), "the public export is untouched");
  const saved = process.env.EARTHDECK_SITE_BUCKET;
  process.env.EARTHDECK_SITE_BUCKET = "some-bucket";
  try {
    await assert.rejects(exportSite({ ...base, out: join(root, "p1"), accountability: "preview" }), /this process deploys the site/);
  } finally {
    if (saved === undefined) delete process.env.EARTHDECK_SITE_BUCKET;
    else process.env.EARTHDECK_SITE_BUCKET = saved;
  }
  const pre = join(root, "preview");
  await exportSite({ ...base, out: pre, accountability: "preview" });
  assert.ok(existsSync(join(pre, "OWNER-PREVIEW-DO-NOT-PUBLISH")));
  await exportSite({ ...base, out: pre, accountability: "preview" }); // a preview may be written over a preview
  assert.equal(existsSync(join(pub, "OWNER-PREVIEW-DO-NOT-PUBLISH")), false);
});

test("mode: only the exact words switch anything on", () => {
  assert.deepEqual([undefined, "", "off", "places", "on", "ON", "preview", "true"].map((v) => accountabilityMode(v)), ["off", "off", "off", "places", "on", "off", "off", "off"]);
});
