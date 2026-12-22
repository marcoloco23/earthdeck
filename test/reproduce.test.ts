// `terrakeep reproduce`: re-ask the source what the evidence cites and compare. Generic over
// the evidence schema — no rule is involved. Offline: stub fetch, stub tool caller.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evidence as evidenceSchema, type Evidence } from "../src/ledger/schema.js";
import { atPath, parseCase, parseCsv, reproduceCase, reproduceEvidence } from "../src/reproduce/reproduce.js";

const base: Evidence = { id: "firms-1", kind: "alert", source: "firms-viirs", datetime: "2026-09-26T00:00:00Z", method: { name: "fires_in", version: "1.0" }, values: { detections: 2 } };
const answer = (body: unknown, status = 200) => (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as typeof fetch;
const records = [
  { lat: -7.85, lon: -52.95, frp: 40.2, acqDate: "2026-09-26" },
  { lat: -7.86, lon: -52.95, frp: 12, acqDate: "2026-09-26" },
];

test("evidence without a stored query is 'not reproducible'; old evidence still parses", async () => {
  assert.equal(evidenceSchema.parse(base).query, undefined);
  const r = await reproduceEvidence(base, "evidence");
  assert.deepEqual([r.outcome, r.detail], ["not_reproducible", "no query stored"]);
  const q = await reproduceEvidence({ ...base, query: { url: "https://example.org/x" } }, "evidence", { fetch: answer({}) });
  assert.equal(q.outcome, "not_reproducible");
  assert.match(q.detail, /no records, value paths or digest/);
});

test("records: the same records in any order match; a changed, missing or new record is drift", async () => {
  const e = evidenceSchema.parse({ ...base, asOf: "2026-09-26T06:00:00Z", query: { url: "https://example.org/fires?bbox=1,2,3,4", recordsPath: "data.fires" }, records });
  const same = await reproduceEvidence(e, "evidence", { fetch: answer({ data: { fires: [{ ...records[1], satellite: "N20" }, { ...records[0], satellite: "N20" }] } }) });
  assert.equal(same.outcome, "match", same.detail);
  assert.equal(same.asOf, "2026-09-26T06:00:00Z");
  const more = await reproduceEvidence(e, "evidence", { fetch: answer({ data: { fires: [...records, { lat: -7.9, lon: -52.9, frp: 5, acqDate: "2026-09-26" }] } }) });
  assert.equal(more.outcome, "drift");
  assert.match(more.detail, /2 recorded, 3 returned now \(2 unchanged, 0 gone or changed, 1 new\)/);
  const changed = await reproduceEvidence(e, "evidence", { fetch: answer({ data: { fires: [records[0], { ...records[1], frp: 13 }] } }) });
  assert.match(changed.detail, /1 unchanged, 1 gone or changed, 1 new/);
  assert.equal((await reproduceEvidence(e, "evidence", { fetch: answer({ data: {} }) })).outcome, "drift");
});

test("values: each value is read at its path; a revised number is drift and says which", async () => {
  const e = evidenceSchema.parse({ ...base, source: "owid-grapher", values: { value: 0.2677, year: 2022 }, query: { url: "https://example.org/lpi.csv", valuePaths: { value: "[Year=2022].lpi", year: "[Year=2022].Year" } } });
  const csv = 'Entity,Year,lpi\nWorld,2021,0.2722\n"World",2022,0.2677\n';
  assert.equal((await reproduceEvidence(e, "evidence", { fetch: answer(csv) })).outcome, "match");
  const revised = await reproduceEvidence(e, "evidence", { fetch: answer(csv.replace("0.2677", "0.2701")) });
  assert.deepEqual([revised.outcome, revised.detail], ["drift", "value: 0.2677 recorded, 0.2701 now"]);
});

test("digest: with nothing else stored, the raw answer's hash is compared", async () => {
  const raw = '{"a":1}';
  const e = evidenceSchema.parse({ ...base, digest: createHash("sha256").update(raw).digest("hex"), query: { url: "https://example.org/a" } });
  assert.equal((await reproduceEvidence(e, "evidence", { fetch: answer(raw) })).outcome, "match");
  assert.equal((await reproduceEvidence(e, "evidence", { fetch: answer('{"a":2}') })).outcome, "drift");
});

test("keys, tools and failures: the key is filled from the environment and never stored; what cannot be asked says why", async () => {
  const e = evidenceSchema.parse({ ...base, query: { url: "https://example.org/api/{KEY}/fires", keyEnv: "FIRMS_MAP_KEY", recordsPath: "" }, records });
  assert.deepEqual((await reproduceEvidence(e, "evidence", { env: {}, fetch: answer(records) })).detail, "needs the key FIRMS_MAP_KEY (not set here)");
  let asked = "";
  const spy = (async (url: string) => ((asked = url), new Response(JSON.stringify(records)))) as unknown as typeof fetch;
  assert.equal((await reproduceEvidence(e, "evidence", { env: { FIRMS_MAP_KEY: "s3cret" }, fetch: spy })).outcome, "match");
  assert.equal(asked, "https://example.org/api/s3cret/fires");
  assert.equal((await reproduceEvidence(e, "evidence", { env: { FIRMS_MAP_KEY: "k" }, fetch: answer("gone", 503) })).detail, "the source answered HTTP 503");

  const viaTool = evidenceSchema.parse({ ...base, values: { ha: 38.2 }, query: { tool: "forest_alerts", args: { days: 90 }, valuePaths: { ha: "areaHa" } } });
  assert.equal((await reproduceEvidence(viaTool, "evidence")).outcome, "could_not_ask");
  assert.equal((await reproduceEvidence(viaTool, "evidence", { call: async (tool, args) => (assert.deepEqual([tool, args], ["forest_alerts", { days: 90 }]), { areaHa: 38.2 }) })).outcome, "match");
  assert.equal((await reproduceEvidence(viaTool, "evidence", { call: async () => Promise.reject(new Error("upstream timeout")) })).detail, "upstream timeout");
  assert.throws(() => evidenceSchema.parse({ ...base, query: { url: "ftp://example.org/x" } }));
});

test("a case JSON is reproduced piece by piece, confirming signal included", async () => {
  const caseJson = { finding: { findingId: "01923e5a-0000-7000-8000-000000000001", title: "t", evidence: [base, { ...base, id: "firms-2", query: { url: "https://example.org/f", recordsPath: "" }, records }], confirmed: { signal: { ...base, id: "s2" } } }, events: [] };
  const r = await reproduceCase(caseJson, { fetch: answer(records) });
  assert.deepEqual(r.rows.map((x) => [x.evidenceId, x.role, x.outcome]), [["firms-1", "evidence", "not_reproducible"], ["firms-2", "evidence", "match"], ["s2", "confirming signal", "not_reproducible"]]);
  assert.throws(() => parseCase({ nope: 1 }), /not a case JSON/);
  assert.equal(atPath({ a: [{ k: "x", v: 1 }, { k: "y", v: 2 }] }, "a.[k=y].v"), 2);
  assert.equal(atPath({ a: 1 }, "a.b.c"), undefined);
  assert.deepEqual(parseCsv('a,b\n1,"x, ""y"""\n'), [{ a: 1, b: 'x, "y"' }]);
});

test("fires and flaring 2.0 keep their question under method.params: asked again, every stored detection must still be there", async () => {
  const { storedQuestion } = await import("../src/reproduce/reproduce.js");
  // flaring@2.0: { tool, args } beside the detection rows the tool returned.
  const hits = [[30.5, 47.2, "2026-09-24T22:41:00Z", 12.1, 331.2, "VIIRS_NOAA20_NRT"], [30.5, 47.2, "2026-09-25T22:22:00Z", 9.4, 330.1, "VIIRS_NOAA21_NRT"]];
  const flaring = evidenceSchema.parse({ ...base, id: "firms-flaring-x", method: { name: "flaring", version: "2.0", params: { query: { tool: "flaring", args: { bbox: [47, 30.2, 47.6, 30.8], days: 30, endDate: "2026-09-25", detections: true }, firmsUrl: "…" }, detectionColumns: ["lat", "lon", "time_utc", "frp_mw", "brightness_k", "firms_source"], detections: hits } } });
  const asked: { tool: string; args: Record<string, unknown> }[] = [];
  const call = (body: unknown) => async (tool: string, args: Record<string, unknown>) => (asked.push({ tool, args }), body);
  const same = await reproduceEvidence(flaring, "evidence", { call: call({ clusters: [{ lat: 1, hits: [[0, 0, "x", 1, 1, "y"]] }, { lat: 30.5, hits: [...hits].reverse() }] }) });
  assert.deepEqual([same.outcome, same.detail], ["match", "all 2 stored detection(s) are in the source's answer now (1 request(s) to flaring)"]);
  assert.deepEqual(asked[0], { tool: "flaring", args: { bbox: [47, 30.2, 47.6, 30.8], days: 30, endDate: "2026-09-25", detections: true } });
  const revised = await reproduceEvidence(flaring, "evidence", { call: call({ clusters: [{ hits: [hits[0]] }] }) });
  assert.deepEqual([revised.outcome, revised.detail], ["drift", "1 of the 2 stored detection(s) are not in the source's answer now (1 request(s) to flaring)"]);
  assert.equal((await reproduceEvidence(flaring, "evidence")).outcome, "could_not_ask");

  // fires_in_protected@2.0: the exact feeds and days asked; detections stored as [lon, lat, MW, time], coarsened on Indigenous land.
  const params = { query: { sources: [{ source: "VIIRS_NOAA20_SP", date: "2026-09-29", dayRange: 2 }, { source: "VIIRS_NOAA20_NRT", date: "2026-10-01", dayRange: 1 }], bbox: [-53, -8, -52, -7], date: "2026-09-29", dayRange: 3, minFrp: 20 }, detections: [[-52.95, -7.85, 40.2, "2026-09-30T04:31Z"], [-52.94, -7.86, 22, "2026-10-01T04:12Z"]] };
  const fires = evidenceSchema.parse({ ...base, method: { name: "fires_in_protected.detect", version: "2.0", params } });
  asked.length = 0;
  const fire = (lon: number, lat: number, frp: number, acqDate: string, acqTime: string) => ({ lon, lat, frp, acqDate, acqTime, brightness: 330, confidence: "n", satellite: "N20", daynight: "N" });
  const answers = [{ fires: [fire(-52.95, -7.85, 40.2, "2026-09-30", "431"), fire(-52.5, -7.5, 3, "2026-09-30", "431")] }, { fires: [fire(-52.94, -7.86, 22, "2026-10-01", "412")] }];
  let n = 0;
  const feeds = async (tool: string, args: Record<string, unknown>) => (asked.push({ tool, args }), answers[n++]);
  const ok = await reproduceEvidence(fires, "evidence", { call: feeds });
  assert.deepEqual([ok.outcome, ok.detail], ["match", "all 2 stored detection(s) are in the source's answer now (2 request(s) to fires_in)"]);
  assert.deepEqual(asked, [{ tool: "fires_in", args: { bbox: [-53, -8, -52, -7], source: "VIIRS_NOAA20", date: "2026-09-29", dayRange: 2 } }, { tool: "fires_in", args: { bbox: [-53, -8, -52, -7], source: "VIIRS_NOAA20", date: "2026-10-01", dayRange: 1 } }]);
  const coarse = evidenceSchema.parse({ ...base, method: { name: "fires_in_protected.confirm", version: "2.0", params: { ...params, coordinatesRoundedDeg: 0.01, detections: [[-52.95, -7.85, 40.2, "2026-09-30T04:31Z"]] } } });
  n = 0;
  const fine = [{ fires: [fire(-52.9512, -7.8533, 40.2, "2026-09-30", "431")] }, { fires: [] }];
  assert.equal((await reproduceEvidence(coarse, "evidence", { call: async () => fine[n++] })).outcome, "match");

  // Their first versions kept the settings but not the day asked about: said as that, never guessed.
  const v1 = evidenceSchema.parse({ ...base, method: { name: "fires_in", version: "1.0", params: { bbox: [-53, -8, -52, -7], dayRange: 2, minFrp: 20, source: "VIIRS_NOAA20_NRT" } } });
  assert.equal(storedQuestion(v1), null);
  const old = await reproduceEvidence(v1, "evidence", { call: feeds });
  assert.deepEqual([old.outcome, old.detail], ["not_reproducible", "no query stored (the evidence keeps its method's settings — bbox, dayRange, minFrp, source — but not a request that can be sent again)"]);
});
