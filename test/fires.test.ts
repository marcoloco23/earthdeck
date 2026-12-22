// fires_in_protected@2.0, offline: the legal boundary, the second signal, the density and
// volcano tests, what the evidence must hold, how open 1.0 cases are judged again — and a
// replay of the 22 cases the 2026-12-22 audit checked by hand.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { templateNarration } from "../src/analyst/template.js";
import { dossier, faithfulness } from "../src/analyst/checks.js";
import { firesOn, resetFirmsAvailability } from "../src/clients/nasa.js";
import { inPolygon, pointsInAreas, polygonKm2In, resetWdpaMemory } from "../src/clients/wdpa.js";
import { Ledger } from "../src/ledger/store.js";
import type { FireDetection } from "../src/types.js";
import { Journal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { RULES, ToolError, type Candidate, type Confirmation, type ToolCall } from "../src/watch/rules/index.js";
import type { StoredDetection } from "../src/watch/rules/firesInProtected.js";
import { parseWatchlist } from "../src/watch/watchlist.js";
import { jsonResponse, mockFetch, textResponse } from "./helpers.js";

const rule = RULES.get("fires_in_protected")!;

// ---- A small world: detections by satellite, and one rectangular park -------------------

type Det = [lon: number, lat: number, frp: number, at: string];
interface World {
  fires: Record<string, Det[]>;
  /** Satellites FIRMS has no data for. */
  dark?: string[];
  inside: (lon: number, lat: number) => boolean;
  area?: { wdpaId: string; name: string; designation?: string; indigenous?: boolean; areaKm2?: number[] } | null;
}

const asFire = ([lon, lat, frp, at]: Det): FireDetection => ({ lon, lat, frp, acqDate: at.slice(0, 10), acqTime: at.slice(11, 16).replace(":", ""), brightness: null, confidence: "nominal", satellite: null, daynight: null });
const addDay = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

function callOf(w: World): { call: ToolCall; calls: { tool: string; args: Record<string, unknown> }[] } {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const call: ToolCall = async (tool, args) => {
    calls.push({ tool, args });
    if (tool === "fires_in") {
      const [west, south, east, north] = args.bbox as number[];
      const source = String(args.source);
      const from = String(args.date);
      const to = addDay(from, (args.dayRange as number) - 1);
      if (w.dark?.includes(source)) return { fires: [], sources: [] };
      const fires = (w.fires[source] ?? []).filter(([x, y, , at]) => x >= west! && x <= east! && y >= south! && y <= north! && at.slice(0, 10) >= from && at.slice(0, 10) <= to);
      return { fires: fires.map(asFire), sources: [{ source: `${source}_NRT`, date: from, dayRange: args.dayRange }] };
    }
    if (tool === "points_in_protected_areas") {
      const points = args.points as [number, number][];
      const inside = points.flatMap(([x, y], i) => (w.inside(x, y) ? [i] : []));
      const a = w.area === undefined ? { wdpaId: "1", name: "Test Park" } : w.area;
      const areas = a && (args.wdpaId || inside.length) ? [{ designation: "National Park", iucn: "II", iso3: "XXX", indigenous: false, url: `https://www.protectedplanet.net/${a.wdpaId}`, areaKm2: [6000, 6000], ...a, inside }] : [];
      return { areas, source: { service: "https://example.test/wdpa", release: "October 2026", generalisedDeg: 0.003 } };
    }
    if (tool === "enso") return { phase: "Neutral", latest: { oni: 0 } };
    if (tool === "events") return { events: [] };
    throw new ToolError(tool, "not scripted");
  };
  return { call, calls };
}

// Box 10–11°E, 0–1°N (≈ 12,360 km²); the park is its western half.
const aoi = parseWatchlist({ version: 1, name: "t", aois: [{ id: "wdpa-1", name: "Test Park (XXX)", bbox: [10, 0, 11, 1], rules: [{ name: "fires_in_protected" }], cooldownDays: 14 }] }).aois[0]!;
const west = (lon: number) => lon < 10.5;
const at = (lon: number, lat: number, n: number, when: string, frp = 40): Det[] => Array.from({ length: n }, (_, i) => [Math.round((lon + i * 0.004) * 1e4) / 1e4, lat, frp + i, when]);
const NOW = "2026-10-10T18:00:00Z";
const T = "2026-10-10T11:30Z";

async function detect(w: World, o: { aoi?: typeof aoi; now?: string } = {}) {
  let why = "";
  const { call, calls } = callOf(w);
  const candidate = await rule.detect({ aoi: o.aoi ?? aoi, params: {}, now: o.now ?? NOW, since: null, call, note: (s) => void (why = s) });
  return { candidate, why, calls };
}
const confirm = (w: World, candidate: Candidate, now = NOW) => rule.confirm({ aoi, params: {}, now, since: null, call: callOf(w).call }, candidate);

test("fires: only detections inside the legal boundary count, and the case says which boundary", async () => {
  const inPark = at(10.2, 0.5, 6, T);
  const outside = at(10.8, 0.5, 3, T);
  const { candidate: c, calls } = await detect({ fires: { VIIRS_NOAA20: [...inPark, ...outside] }, inside: west });
  assert.ok(c);
  assert.equal(c.values.detections, 6);
  assert.equal(c.values.watchBoxDetections, 9);
  assert.equal(c.values.maxFrp, 45);
  assert.match(c.title, /^Fires inside Test Park: 6 hot detections$/);
  assert.deepEqual(calls[0]!.args.date, "2026-10-09", "an explicit window, so the query can be repeated");
  assert.deepEqual(calls[1]!.args.wdpaId, "1", "the site the box was drawn for");
  assert.ok(west((c.geometry as { coordinates: number[] }).coordinates[0]!), "the pin is inside too");

  const none = await detect({ fires: { VIIRS_NOAA20: at(10.8, 0.5, 9, T) }, inside: west });
  assert.equal(none.candidate, null);
  assert.match(none.why, /^None of the 9 strong heat detections in the watched box was inside the legal boundary of Test Park; a case needs 5\.$/);
});

test("fires: a box without a WDPA id names the designated area that holds the fire, or opens nothing", async () => {
  const hand = { ...aoi, id: "br-somewhere", name: "Some frontier" };
  const w: World = { fires: { VIIRS_NOAA20: at(10.2, 0.5, 6, T) }, inside: west, area: { wdpaId: "77", name: "Other Reserve" } };
  const { candidate: c, calls } = await detect(w, { aoi: hand });
  assert.match(c!.title, /inside Other Reserve/);
  assert.equal(calls[1]!.args.wdpaId, undefined);
  const nowhere = await detect({ ...w, inside: () => false }, { aoi: hand });
  assert.equal(nowhere.candidate, null);
  assert.match(nowhere.why, /None of the 6 .* inside the legal boundary of a protected area/);
});

test("fires: no case unless the area burns at least 1.5× as densely as the land around it", async () => {
  // Park 6,000 km² with 6 detections = 1 per 1,000 km²; the rest of the 30 km ring is ≈ 23,300 km².
  const w = (outside: number): World => ({ fires: { VIIRS_NOAA20: [...at(10.2, 0.5, 6, T), ...at(10.6, 0.9, outside, T)] }, inside: west });
  const dense = await detect(w(12));
  assert.ok(dense.candidate && dense.candidate.values.densityRatio! > 1.5, dense.why);
  const same = await detect(w(24));
  assert.equal(same.candidate, null);
  assert.match(same.why, /^Real fire inside the legal boundary of Test Park \(6 of the \d+ .*\), but not clearly above the surrounding rate: [\d.]+ times as dense as around it, and a case needs 1\.5 times\.$/);
  const alone = await detect(w(0));
  assert.equal(alone.candidate!.baseline!.ratio, null, "nothing burns around it: no ratio, still a case");
});

test("fires: heat at an active volcano is not a fire", async () => {
  // Nyamulagira (1.408° S, 29.20° E): the retracted Virunga case.
  const virunga = { ...aoi, id: "wdpa-166889-2", bbox: [29.02, -1.65, 30.01, -0.355] as [number, number, number, number] };
  const r = await detect({ fires: { VIIRS_NOAA20: at(29.19, -1.41, 8, T) }, inside: () => true }, { aoi: virunga });
  assert.equal(r.candidate, null);
  assert.match(r.why, /8 of the 8 strong heat detections in the watched box are within 10 km of an active volcano/);
});

test("fires: no satellite data is an error, never a quiet day", async () => {
  await assert.rejects(detect({ fires: {}, dark: ["VIIRS_NOAA20"], inside: west }), /FIRMS serves no VIIRS_NOAA20 data for 2026-10-09/);
  await assert.rejects(rule.detect({ aoi, params: {}, now: NOW, since: null, call: async (tool) => { throw new ToolError(tool, "FIRMS request failed (500)"); } }), /500/);
});

test("fires: earlier years are compared and reported", async () => {
  const w: World = { fires: { VIIRS_NOAA20: [...at(10.2, 0.5, 6, T), ...at(10.3, 0.4, 15, "2025-10-09T12:00Z"), ...at(10.8, 0.4, 9, "2024-10-09T12:00Z")] }, inside: west };
  const { candidate: c } = await detect(w);
  // 15 inside the park in one 5-day window of three → 2 per 2 days on average; the 9 of 2024 are outside it.
  assert.equal(c!.values.earlierYearsDetections, 2);
  assert.equal(c!.values.earlierYears, 3);
  assert.deepEqual((c!.evidence[0]!.method.params as { priorYears: { detections: number }[] }).priorYears.map((y) => y.detections), [15, 0, 0]);
});

test("fires confirm: another satellite nearby, or the same one later nearby — not a detection somewhere in the box", async () => {
  const base = at(10.2, 0.5, 6, T);
  const world = (more: World["fires"], dark?: string[]): World => ({ fires: { ...more, VIIRS_NOAA20: [...base, ...(more.VIIRS_NOAA20 ?? [])] }, inside: west, dark });
  const c = (await detect(world({}))).candidate!;
  assert.equal(await confirm(world({}), c), null, "nothing else saw it");

  const sensor = await confirm(world({ VIIRS_NOAA21: at(10.21, 0.51, 4, "2026-10-10T12:20Z") }), c);
  assert.equal(sensor?.independence, "sensor");
  assert.equal(sensor?.signal.source, "firms-viirs-noaa21");
  assert.equal(sensor?.signal.values?.detections, 4);
  assert.equal(sensor?.signal.values?.hoursApart, 0.8);
  assert.ok(sensor!.signal.values!.maxKm! < 5);
  assert.equal(sensor?.signal.datetime, "2026-10-10T12:20:00Z");

  assert.equal(await confirm(world({ VIIRS_NOAA21: at(10.21, 0.62, 9, "2026-10-10T12:20Z") }), c), null, "13 km away is another fire");
  assert.equal(await confirm(world({ VIIRS_NOAA21: at(10.21, 0.51, 2, "2026-10-10T12:20Z") }), c), null, "two are too few");
  assert.equal(await confirm(world({ VIIRS_NOAA21: at(10.21, 0.51, 4, "2026-10-14T12:20Z") }), c), null, "four days later is too late");

  const later = world({ VIIRS_NOAA20: at(10.2, 0.49, 5, "2026-10-11T00:10Z") }, ["VIIRS_NOAA21", "VIIRS_SNPP", "MODIS"]);
  const revisit = await confirm(later, c);
  assert.equal(revisit?.independence, "revisit");
  assert.equal(revisit?.signal.source, "firms-viirs-noaa20");
  assert.equal(await confirm(world({ VIIRS_NOAA20: at(10.2, 0.49, 5, "2026-10-10T13:10Z") }), c), null, "the next orbit is not a later pass");

  // Near the first ones but across the line: not the same claim.
  const edge = (await detect({ fires: { VIIRS_NOAA20: at(10.47, 0.5, 6, T) }, inside: west })).candidate!;
  assert.equal(await confirm({ fires: { VIIRS_NOAA21: at(10.505, 0.5, 6, T) }, inside: west }, edge), null);

  await assert.rejects(rule.confirm({ aoi, params: {}, now: NOW, since: null, call: callOf(world({})).call }, { ...c, evidence: [{ ...c.evidence[0]!, method: { name: "fires_in", version: "1.0" } }] }), /stores no detections/);
});

test("fires: coordinates on Indigenous land are stored and pinned coarsely", async () => {
  const w: World = { fires: { VIIRS_NOAA20: at(10.2123, 0.5123, 6, T) }, inside: west, area: { wdpaId: "1", name: "Test Territory", designation: "Indigenous Area", indigenous: true } };
  const c = (await detect(w)).candidate!;
  assert.deepEqual((c.geometry as { coordinates: number[] }).coordinates, [10.2, 0.5]);
  const p = c.evidence[0]!.method.params as { detections: StoredDetection[]; coordinatesRoundedDeg: number };
  assert.equal(p.coordinatesRoundedDeg, 0.01);
  assert.deepEqual(p.detections[0]!.slice(0, 2), [10.21, 0.51]);
});

// ---- The 22 audited cases ----------------------------------------------------------------

interface AuditCase {
  findingId: string;
  audit: "holds" | "text" | "weak" | "retract";
  aoi: { id: string; name: string; bbox: [number, number, number, number] };
  minFrp: number;
  observed: string;
  area: { wdpaId: string; name: string; designation: string; iucn: string; iso3: string; indigenous: boolean; url: string; areaKm2: [number, number] } | null;
  detections: Record<string, [number, number, number, string, 0 | 1][]>;
}
const AUDIT = (JSON.parse(readFileSync(new URL("./fixtures/fires-audit-2026-12-22.json", import.meta.url), "utf8")) as { cases: AuditCase[] }).cases;

async function replay(c: AuditCase): Promise<{ outcome: string; candidate: Candidate | null; confirmation: Confirmation | null }> {
  const inside = new Set(Object.values(c.detections).flat().filter((d) => d[4] === 1).map((d) => `${d[0]},${d[1]}`));
  const { call } = callOf({ fires: Object.fromEntries(Object.entries(c.detections).map(([k, ds]) => [k, ds.map((d) => d.slice(0, 4) as Det)])), inside: (x, y) => inside.has(`${x},${y}`), area: c.area });
  let why = "";
  let refuted = false;
  const params = { dayRange: 2, minFrp: c.minFrp, minDetections: 5 };
  const ctx = { aoi: { ...aoi, ...c.aoi }, params, claim: params, since: null, call, note: (s: string, r?: boolean) => void ([why, refuted] = [s, r === true]) };
  const candidate = await rule.detect({ ...ctx, now: `${c.observed}T23:59:59Z` });
  if (!candidate) return { outcome: `${refuted ? "contradicted" : "below the bar"}: ${why}`, candidate, confirmation: null };
  const confirmation = await rule.confirm({ ...ctx, now: "2026-12-22T00:00:00Z" }, candidate);
  return { outcome: confirmation ? `confirmed (${confirmation.independence}): ${confirmation.signal.summary}` : "case, not confirmed", candidate, confirmation };
}

test("fires replay: of the 22 audited cases, none the audit rejects or doubts is confirmed", async () => {
  const confirmed: string[] = [];
  const reasons: Record<string, string> = {};
  for (const c of AUDIT) {
    const r = await replay(c);
    reasons[c.findingId.slice(0, 13)] = r.outcome;
    if (process.env.PRINT_REPLAY) console.log(`| \`${c.findingId.slice(0, 13)}\` | ${c.aoi.name} | ${c.audit} | ${r.outcome} |`);
    if (r.confirmation) {
      confirmed.push(c.findingId.slice(0, 13));
      assert.ok(c.audit === "holds", `${c.aoi.name}: the audit says ${c.audit}`);
      assert.ok(r.candidate!.values.densityRatio! >= 1.5);
    }
  }
  assert.equal(AUDIT.length, 22);
  // Selous 2/4, Araguaia, Tsavo West.
  assert.deepEqual(confirmed, ["01a0e074-e18a", "01a0e6c9-e566", "01a136ae-d0ce"]);
  // The six outside-boundary retractions and the volcano.
  for (const id of ["01a0e060-4c7e", "01a0e078-f120", "01a0e96e-fd2c", "01a0ea8b-fc7f", "01a10326-a113", "01a1032f-44cc"]) assert.match(reasons[id]!, /^contradicted: .* inside the legal boundary/, id);
  assert.match(reasons["01a0e6ae-8c99"]!, /^contradicted: .*active volcano/);
  // Where this rule is stricter than the audit's "holds", and why.
  assert.match(reasons["01a0e078-d57b"]!, /^below the bar: Real fire .*Mavinga .* 1\.\d+ times as dense/);
  assert.match(reasons["01a0e1aa-8fcb"]!, /^below the bar: Real fire .*Mavinga .* [01]\.?\d* times as dense/);
  assert.match(reasons["01a0e938-9a2c"]!, /^contradicted: 4 of the 5 /);
  assert.match(reasons["01a101ff-910d"]!, /^contradicted: None of the 8 /);
  assert.match(reasons["01a106f1-d32c"]!, /^contradicted: 4 of the 7 /);
  const n = (p: string) => Object.values(reasons).filter((r) => r.startsWith(p)).length;
  assert.deepEqual([n("contradicted"), n("below the bar"), n("confirmed")], [16, 3, 3]);
});

// ---- Evidence, narration, and the life of a case ------------------------------------------

function kernelSetup(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-fires-"));
  const fm = mockFetch(() => new Response("{}", { status: 200 })); // dashboard push → swallowed
  t.after(fm.restore);
  const ledger = Ledger.open(dir);
  const journal = new Journal(join(dir, "watch"));
  const run = (w: World, now: string, more: { dryRun?: boolean } = {}) =>
    sweep({ watchlists: [{ version: 1, name: "t", aois: [aoi] }], rules: RULES, ledger, journal, call: callOf(w).call, now, hasKey: () => true, ...more });
  return { dir, ledger, run };
}

test("fires evidence: the case JSON alone reproduces its numbers; the narration claims only what was tested", async (t) => {
  const c = AUDIT.find((x) => x.aoi.id === "wdpa-58")!;
  const r = await replay(c);
  const s = kernelSetup(t);
  const id = "01a0e6c9-e566-7000-8000-000000000058";
  const actor = "system:fires_in_protected@2.0";
  const k = r.candidate!;
  s.ledger.append({ kind: "created", findingId: id, actor, rule: { name: rule.name, version: rule.version, params: { ...rule.defaults } }, title: k.title, summary: k.summary, tier: 1, geometry: k.geometry!, bbox: c.aoi.bbox, aoi: { id: c.aoi.id, name: c.aoi.name, tags: [] }, observedAt: k.observedAt, evidence: k.evidence, context: { baseline: k.baseline }, blindSpots: rule.blindSpots, at: "2026-09-28T00:00:00Z" });
  s.ledger.append({ kind: "confirmed", findingId: id, actor, signal: r.confirmation!.signal, independence: r.confirmation!.independence, at: "2026-09-29T00:00:00Z" });
  const f = s.ledger.get(id)!;

  const file = join(s.dir, "case.json");
  writeFileSync(file, JSON.stringify({ finding: f }));
  const script = new URL("../scripts/check-fire-case.mjs", import.meta.url).pathname;
  const out = execFileSync(process.execPath, [script, file], { encoding: "utf8" });
  assert.equal(out.match(/✓/g)?.length, 5, out);
  const forged = structuredClone(f);
  forged.evidence[0]!.values!.detections! += 4;
  writeFileSync(file, JSON.stringify({ finding: forged }));
  assert.throws(() => execFileSync(process.execPath, [script, file], { stdio: "pipe" }), /Command failed/);

  const query = f.evidence[0]!.method.params as Record<string, unknown>;
  assert.deepEqual(query.query, { sources: [{ source: "VIIRS_NOAA20_NRT", date: "2026-09-26", dayRange: 2 }], bbox: (query.query as { bbox: unknown }).bbox, date: "2026-09-26", dayRange: 2, minFrp: 20 });
  assert.equal((query.boundary as { wdpaId: string }).wdpaId, "58");

  const n = templateNarration(f);
  assert.deepEqual(faithfulness(f, n), []);
  assert.equal(n.headline, "Fires inside Parque Nacional Do Araguaia: 16 strong heat detections in 2 days");
  assert.match(n.narrative, /inside the legal boundary of Parque Nacional Do Araguaia in the 2 days to 27 September 2026\./);
  assert.match(n.narrative, /The second signal is another satellite: VIIRS on the NOAA-21 satellite recorded 53 strong heat detections inside the same boundary, all within 5 kilometres of the first ones, starting on 26 September 2026\./);
  assert.doesNotMatch(JSON.stringify(dossier(f)), /"detections":\[/, "raw rows are not offered as facts");
  assert.throws(() => templateNarration({ ...f, evidence: [{ ...f.evidence[0]!, method: { name: "fires_in", version: "1.0" } }] }), /which legal boundary/);
});

test("fires: a candidate without a second signal in time expires, and the place can be watched again", async (t) => {
  const s = kernelSetup(t);
  const w: World = { fires: { VIIRS_NOAA20: at(10.2, 0.5, 6, T) }, inside: west };
  const [id] = (await s.run(w, NOW)).created;
  assert.deepEqual((await s.run(w, "2026-10-14T18:00:00Z")).expired, [], "still inside the window");
  const r = await s.run(w, "2026-10-15T06:00:00Z");
  assert.deepEqual(r.expired, [id]);
  assert.equal(s.ledger.get(id!)!.status, "expired");
  const again = { ...w, fires: { VIIRS_NOAA20: at(10.2, 0.5, 6, "2026-10-20T11:30Z") } };
  assert.equal((await s.run(again, "2026-10-20T18:00:00Z")).created.length, 1);
});

test("fires: open 1.0 cases are judged again on their own dates — rejected, expired or re-issued, never carried over", async (t) => {
  const s = kernelSetup(t);
  const open = (id: string, day: string, confirmed: boolean) => {
    const actor = "system:fires_in_protected@1.0";
    const ev = (x: string) => ({ id: x, kind: "alert" as const, source: "firms-viirs_noaa20_nrt", datetime: `${day}T00:00:00Z`, method: { name: "fires_in", version: "1.0" }, values: { detections: 6, maxFrp: 45 } });
    s.ledger.append({ kind: "created", findingId: id, actor, rule: { name: "fires_in_protected", version: "1.0", params: {} }, title: "Fire cluster inside Test Park (XXX): 6 hot detections", summary: "old", tier: 1, geometry: { type: "Point", coordinates: [10.5, 0.5] }, bbox: aoi.bbox, aoi: { id: aoi.id, name: aoi.name, tags: [] }, observedAt: `${day}T00:00:00Z`, evidence: [ev(`${id}-1`)], context: { enso: { phase: "El Niño", oni: 0.9 } }, at: `${day}T18:00:00Z` });
    if (confirmed) s.ledger.append({ kind: "confirmed", findingId: id, actor, signal: ev(`${id}-2`), independence: "revisit", at: `${day}T19:00:00Z` });
  };
  const ids = { outside: "01a00000-0000-7000-8000-000000000001", lone: "01a00000-0000-7000-8000-000000000002", good: "01a00000-0000-7000-8000-000000000003" };
  open(ids.outside, "2026-10-01", true);
  open(ids.lone, "2026-10-05", false);
  open(ids.good, "2026-10-10", true);
  const w: World = {
    fires: {
      VIIRS_NOAA20: [...at(10.8, 0.5, 6, "2026-10-01T11:30Z"), ...at(10.2, 0.5, 6, "2026-10-05T11:30Z"), ...at(10.2, 0.5, 6, T)],
      VIIRS_NOAA21: at(10.2, 0.51, 4, "2026-10-10T12:20Z"),
    },
    inside: west,
  };
  const LATER = "2026-12-22T18:00:00Z";

  // An outage decides nothing: the cases stay as they are and the gap is on record.
  const down = await s.run({ ...w, dark: ["VIIRS_NOAA20"] }, LATER);
  assert.equal(down.gaps.length, 1);
  assert.equal(s.ledger.get(ids.outside)!.status, "confirmed");

  const dry = await s.run(w, LATER, { dryRun: true });
  assert.deepEqual([dry.rejected.length, dry.expired.length, dry.created.length], [1, 2, 1]);
  assert.equal(s.ledger.get(ids.outside)!.status, "confirmed", "a dry run writes nothing");

  const r = await s.run(w, LATER);
  assert.deepEqual(r.gaps, []);
  assert.deepEqual(r.rejected, [ids.outside]);
  assert.equal(s.ledger.get(ids.outside)!.status, "false_positive");
  const reasons = Object.fromEntries(Object.values(ids).map((id) => [id, (s.ledger.eventsOf(id).at(-1) as { reason?: string }).reason!]));
  assert.match(reasons[ids.outside]!, /^Checked again for 2026-10-01 under version 2\.0 of this rule\. None of the 6 strong heat detections in the watched box was inside the legal boundary of Test Park/);
  assert.equal(s.ledger.get(ids.lone)!.status, "expired");
  assert.match(reasons[ids.lone]!, /Strong heat inside the legal boundary of Test Park \(6 of the 6 .*\), but no second look: .* within 5 km .* Checked: VIIRS on NOAA-21, .*NOAA-20 on later passes\.$/);

  assert.equal(r.created.length, 1);
  const reissued = s.ledger.get(r.created[0]!)!;
  assert.equal(s.ledger.get(ids.good)!.status, "expired");
  assert.match(reasons[ids.good]!, new RegExp(`It holds, and is re-issued as case ${reissued.findingId}`));
  assert.equal(reissued.status, "confirmed");
  assert.equal(reissued.rule.version, "2.0");
  assert.equal(reissued.observedAt, "2026-10-10T00:00:00Z");
  assert.equal(reissued.confirmed?.signal.source, "firms-viirs-noaa21");
  assert.equal(reissued.context?.enso?.phase, "El Niño", "the context of the original dates");
  assert.match(reissued.context!.notes!.join(" "), new RegExp(`Re-issue of case ${ids.good}`));
  assert.equal(s.ledger.verify().ok, true);

  // Settled once: the next sweep has nothing left to judge.
  const next = await s.run(w, "2026-12-23T00:00:00Z");
  assert.deepEqual([next.rejected, next.expired, next.created], [[], [], []]);
});

test("fires: a 1.0 case is a false positive only when the evidence contradicts it, not when it misses a stricter bar", async (t) => {
  const volcano = { ...aoi, id: "wdpa-166889-2", bbox: [29.02, -1.65, 30.01, -0.355] as [number, number, number, number] };
  const actor = "system:fires_in_protected@1.0";
  const judge = async (w: World, o: { on?: typeof aoi; min?: number } = {}) => {
    const on = { ...(o.on ?? aoi), rules: [{ name: "fires_in_protected", params: {} }] };
    const s = kernelSetup(t);
    const id = "01a00000-0000-7000-8000-000000000009";
    s.ledger.append({ kind: "created", findingId: id, actor, rule: { name: "fires_in_protected", version: "1.0", params: { minDetections: o.min ?? 5 } }, title: "old", summary: "old", tier: 1, geometry: { type: "Point", coordinates: [10.5, 0.5] }, bbox: on.bbox, aoi: { id: on.id, name: on.name, tags: [] }, observedAt: "2026-10-10T00:00:00Z", evidence: [{ id: "x", kind: "alert", source: "firms", datetime: "2026-10-10T00:00:00Z", method: { name: "fires_in", version: "1.0" } }], at: "2026-10-10T18:00:00Z" });
    await sweep({ watchlists: [{ version: 1, name: "t", aois: [on] }], rules: RULES, ledger: s.ledger, journal: new Journal(join(s.dir, "watch")), call: callOf(w).call, now: "2026-12-22T18:00:00Z", hasKey: () => true });
    return [s.ledger.get(id)!.status, (s.ledger.eventsOf(id).at(-1) as { reason?: string }).reason!] as const;
  };
  const four: World = { fires: { VIIRS_NOAA20: [...at(10.2, 0.5, 4, T), ...at(10.8, 0.5, 3, T)] }, inside: west };
  const [few, fewWhy] = await judge(four);
  assert.equal(few, "false_positive", "it said at least 5 were inside");
  assert.match(fewWhy, /4 of the 7 strong heat detections .* were inside the legal boundary of Test Park; a case needs 5\.$/);
  assert.equal((await judge(four, { min: 4 }))[0], "expired", "it said 4, and 4 are there: only the bar rose");
  assert.equal((await judge({ fires: { VIIRS_NOAA20: at(29.19, -1.41, 8, T) }, inside: () => true }, { on: volcano }))[0], "false_positive");
  const [dense, denseWhy] = await judge({ fires: { VIIRS_NOAA20: [...at(10.2, 0.5, 6, T), ...at(10.6, 0.9, 24, T)] }, inside: west });
  assert.equal(dense, "expired");
  assert.match(denseWhy, /version 2\.0 of this rule\. Real fire inside .* times as dense as around it, and a case needs 1\.5 times\.$/);
});

// ---- Clients -------------------------------------------------------------------------------

test("firesOn: old days come from the archive, recent ones from the live feed, a gap is said to be one", async (t) => {
  resetFirmsAvailability();
  const csv = (d: string) => `latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n-10.1,-50.2,340,0.4,0.4,${d},408,N20,VIIRS,n,2.0,290,25.5,N\n`;
  const fm = mockFetch((url) => textResponse(url.includes("data_availability") ? "data_id,min_date,max_date\nVIIRS_NOAA20_NRT,2026-10-01,2026-12-22\nVIIRS_NOAA20_SP,2018-04-01,2026-09-30\nVIIRS_SNPP_NRT,2026-10-01,2026-11-02\nVIIRS_SNPP_SP,2012-01-20,2026-09-30" : csv(url.split("/").pop()!)));
  t.after(() => {
    fm.restore();
    resetFirmsAvailability();
  });
  const box = [-51, -11, -50, -10] as [number, number, number, number];
  const r = await firesOn("KEY", "VIIRS_NOAA20", box, "2026-09-29", 4);
  assert.deepEqual(r.sources, [{ source: "VIIRS_NOAA20_SP", date: "2026-09-29", dayRange: 2 }, { source: "VIIRS_NOAA20_NRT", date: "2026-10-01", dayRange: 2 }]);
  assert.equal(r.fires.length, 2);
  assert.match(fm.calls[1]!.url, /VIIRS_NOAA20_SP\/-51,-11,-50,-10\/2\/2026-09-29$/);
  assert.deepEqual((await firesOn("KEY", "VIIRS_NOAA20", box, "2026-12-21", 5)).sources, [{ source: "VIIRS_NOAA20_NRT", date: "2026-12-21", dayRange: 2 }], "the future is not asked for");
  assert.deepEqual(await firesOn("KEY", "VIIRS_SNPP", box, "2026-12-01", 2), { sources: [], fires: [] });
  assert.equal(fm.calls.filter((c) => c.url.includes("data_availability")).length, 1);
});

test("WDPA: point in polygon with holes and parts, area inside a box, one fetch per site, failures are errors", async (t) => {
  const square = (w: number, s: number, e: number, n: number) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
  assert.equal(inPolygon([0.5, 0.5], [square(0, 0, 2, 2)]), true);
  assert.equal(inPolygon([0.5, 0.5], [square(0, 0, 2, 2), square(0.25, 0.25, 0.75, 0.75)]), false, "in a hole");
  const whole = polygonKm2In([square(0, 0, 2, 2)], [-1, -1, 3, 3]);
  assert.ok(Math.abs(whole - 49_450) < 100, `2° × 2° at the equator is about 49,450 km² (got ${whole})`);
  assert.ok(Math.abs(polygonKm2In([square(0, 0, 2, 2)], [1, 0, 5, 2]) / whole - 0.5) < 1e-6);
  assert.equal(polygonKm2In([square(0, 0, 2, 2)], [5, 5, 6, 6]), 0);

  const oldTmp = process.env.TMPDIR;
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), "earthdeck-wdpa-test-"));
  resetWdpaMemory();
  const feature = (id: number, name: string, geometry: unknown, desig = "National Park") => ({ type: "Feature", properties: { site_id: id, name, desig_eng: desig, desig_type: "National", iucn_cat: "II", status: "Designated", iso3: "XXX" }, geometry });
  const fm = mockFetch((url, c) => {
    if (!url.endsWith("/query")) return jsonResponse({ copyrightText: "UNEP-WCMC and IUCN (2026), Protected Planet: … [On-line], [October 2026], Cambridge" });
    const q = new URLSearchParams(c.body!);
    if (q.get("where") === "site_id=58") return jsonResponse({ features: [feature(58, "Araguaia", { type: "MultiPolygon", coordinates: [[square(0, 0, 1, 1)], [square(2, 0, 3, 1)]] })] });
    if (q.get("where") === "site_id=404") return jsonResponse({ features: [] });
    if (q.get("where") === "site_id=500") return jsonResponse({ error: { code: 400, message: "Unable to complete operation." } });
    return jsonResponse({ features: [feature(7, "Small", { type: "Polygon", coordinates: [square(0, 0, 1, 1)] }), feature(9, "Terra Teste", { type: "Polygon", coordinates: [square(0, 0, 3, 1)] }, "Indigenous Area")] });
  });
  t.after(() => {
    fm.restore();
    resetWdpaMemory();
    if (oldTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = oldTmp;
  });
  const points: [number, number][] = [[0.5, 0.5], [1.5, 0.5], [2.5, 0.5]];
  const named = await pointsInAreas({ points, boxes: [[0, 0, 1, 1]], wdpaId: "58" });
  assert.deepEqual(named.areas[0]!.inside, [0, 2]);
  assert.ok(Math.abs(named.areas[0]!.areaKm2[0]! - 12_363) < 30);
  assert.deepEqual(named.source.release, "October 2026");
  assert.doesNotMatch(JSON.stringify(named), /coordinates/, "no geometry leaves the client");
  resetWdpaMemory();
  await pointsInAreas({ points, boxes: [], wdpaId: "58" });
  assert.equal(fm.calls.filter((c) => c.body?.includes("site_id%3D58")).length, 1, "the second time it comes from the disk cache");

  const any = await pointsInAreas({ points, boxes: [] });
  assert.deepEqual(any.areas.map((a) => [a.name, a.inside.length, a.indigenous]), [["Terra Teste", 3, true], ["Small", 1, false]]);
  assert.match(new URLSearchParams(fm.calls.at(-1)!.body!).get("where")!, /desig_type <> 'International'/);
  await assert.rejects(pointsInAreas({ points, boxes: [], wdpaId: "404" }), /no boundary for site 404/);
  await assert.rejects(pointsInAreas({ points, boxes: [], wdpaId: "500" }), /WDPA boundary service failed \(200 Unable to complete operation/);
});
