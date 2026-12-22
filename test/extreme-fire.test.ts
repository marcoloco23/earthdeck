// extreme_fire@1.0, offline: what counts as the night overpass, how detections become fires, the
// settlement test, the place's own record, what is left out (volcanoes, flares, furnaces), the
// hand-over to fires_in_protected, the second look, the one world request a sweep makes, its
// sub-cap, and what the case stores and says.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { faithfulness } from "../src/analyst/checks.js";
import { templateNarration } from "../src/analyst/template.js";
import { resetFirmsAvailability } from "../src/clients/nasa.js";
import { clusterHits, isNightPass, solarHour, type NightHit } from "../src/clients/nightFires.js";
import { builtUpKm, placeGrid, settlementAt, type Place } from "../src/clients/places.js";
import { Ledger } from "../src/ledger/store.js";
import { storedQuestion } from "../src/reproduce/reproduce.js";
import { parsePayload, watchlistPaths } from "../src/runner/core.js";
import { registerFireTools } from "../src/tools/fires.js";
import type { FireDetection } from "../src/types.js";
import { Journal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { capsFromEnv, costOf, QuotaGovernor } from "../src/watch/quota.js";
import { judgeRecord, placeBox } from "../src/watch/rules/extremeFire.js";
import { RULES, ToolError, type Candidate, type ToolCall } from "../src/watch/rules/index.js";
import { loadWatchlists, parseWatchlist } from "../src/watch/watchlist.js";
import { jsonResponse, mockFetch, textResponse } from "./helpers.js";

const rule = RULES.get("extreme_fire")!;

// ---- pure: night, groups, settlements ----------------------------------------------------

test("night overpass: by local solar time, whatever the UTC hour", () => {
  assert.equal(Math.round(solarHour(-156.68, "1215") * 100) / 100, 1.8, "Lahaina, 12:15 UTC is 01:48 by the sun");
  assert.equal(isNightPass(-156.68, "1215"), true);
  assert.equal(isNightPass(-156.68, "2326"), false, "the afternoon pass");
  assert.equal(isNightPass(128.6, "1730"), true, "Korea, 17:30 UTC is 02:04 by the sun");
  assert.equal(isNightPass(-8.2, "0230"), true);
  assert.equal(isNightPass(-8.2, "1330"), false);
  assert.equal(isNightPass(-8.2, "230"), true, "a time without its leading zero is read as 02:30");
});

const T = "2026-08-09T12:15Z";
/** `n` detections in a row running east from a point, about 420 m apart. */
const row = (lon: number, lat: number, n: number, at = T, frp = 40): NightHit[] => Array.from({ length: n }, (_, i) => [Math.round((lon + i * 0.004) * 1e4) / 1e4, lat, frp + i, at]);

test("fires: detections within 5 km of another are one fire; its extent is the longest distance inside it", () => {
  const groups = clusterHits([...row(10, 0, 8), ...row(10.07, 0, 3), ...row(11, 0.5, 2)], 5);
  assert.deepEqual(groups.map((g) => g.detections), [11, 2], "the row 4.7 km further east joins the first; the one 100 km away does not");
  assert.equal(groups[0]!.spanKm, 8.7);
  assert.equal(groups[0]!.maxFrp, 47);
  assert.equal(groups[0]!.hits.length, 11);
  assert.equal(clusterHits(row(10, 0, 6), 0.3).length, 6, "nothing links below the spacing");
});

const TOWN: Place = { lon: 10.02, lat: 0.01, population: 12_000, country: "XX", name: "Testville" };
const CITY: Place = { lon: 10.3, lat: 0, population: 900_000, country: "XX", name: "Big City" };
const HAMLET: Place = { lon: 12, lat: 0, population: 400, country: "XX", name: "Hamlet" };

test("settlements: a detection within the margin of a place's built-up circle; the largest such place is named", () => {
  assert.equal(Math.round(builtUpKm(11_704) * 100) / 100, 1.36, "Lahaina");
  assert.equal(builtUpKm(50_000_000), 12.6, "the circle stops growing at a million people");
  const grid = placeGrid([TOWN, CITY, HAMLET]);
  const at = settlementAt(row(10, 0, 8), 2, 1000, grid)!;
  assert.deepEqual([at.name, at.population, at.detectionsNear], ["Testville", 12_000, 8]);
  assert.equal(settlementAt(row(10.2, 0, 3), 2, 1000, grid)!.name, "Big City", "inside the 12 km circle of the city");
  assert.equal(settlementAt(row(12, 0, 8), 2, 1000, grid), null, "400 people are not a settlement here");
  assert.equal(settlementAt(row(10, 0.2, 8), 2, 1000, placeGrid([TOWN])), null, "22 km from the town");
  // The shipped list: Lahaina is in it, the open Pacific is not.
  const lahaina = settlementAt([[-156.68, 20.88]], 2, 1000)!;
  assert.deepEqual([lahaina.name, lahaina.country, lahaina.population], ["Lahaina", "US", 11_704]);
  assert.equal(settlementAt([[-140, 20]], 2, 1000), null);
});

test("own record: more than all but one earlier year; no earlier night fire at all passes; a short record does not", () => {
  const h = (peaks: number[]) => ({ source: "s", query: {}, days: 2, years: peaks.map((peak, i) => ({ year: 2012 + i, peak, peakDay: peak ? `${2012 + i}-08-01` : null, detections: peak })) });
  assert.equal(judgeRecord(9, h([0, 0, 4, 0, 0, 1]), rule.defaults).pass, true);
  assert.match(judgeRecord(9, h([0, 0, 4, 0, 0, 1]), rule.defaults).words, /more than in any 2 days of the 6 earlier years on record \(2012 to 2017\) in the same area, when the most was 4 \(2014\)\./);
  assert.match(judgeRecord(9, h([0, 0, 0, 0, 0, 0]), rule.defaults).words, /none of the 6 earlier years .* had any strong night fire/);
  const one = judgeRecord(9, h([0, 30, 4, 0, 0, 1]), rule.defaults);
  assert.equal(one.pass, true, "one extreme year does not blind a place");
  assert.equal(one.values.earlierYearsHigher, 1);
  const two = judgeRecord(9, h([0, 30, 9, 0, 0, 1]), rule.defaults);
  assert.equal(two.pass, false);
  assert.match(two.words, /not unusual for this area: 2 of the 6 earlier years/);
  assert.equal(judgeRecord(9, h([0, 0, 0, 0]), rule.defaults).pass, false, "four years are too few");
  assert.deepEqual(placeBox(row(10, 0, 8), 25), [9.7, -0.3, 10.3, 0.3], "the fire and 25 km around it, on a 0.1° grid");
});

// ---- the two tools -----------------------------------------------------------------------

const AVAILABILITY = "data_id,min_date,max_date\nVIIRS_NOAA20_NRT,2026-10-01,2026-12-22\nVIIRS_NOAA20_SP,2018-04-01,2026-09-30";
const HEAD = "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight";

async function ask(name: string, args: Record<string, unknown>) {
  const server = new McpServer({ name: "t", version: "0" });
  registerFireTools(server);
  const [st, ct] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  const res = await client.callTool({ name, arguments: args });
  await Promise.all([client.close(), server.close()]);
  const text = (res.content as { type: string; text: string }[]).find((x) => x.type === "text")!.text;
  return { isError: Boolean(res.isError), text };
}

function withEnv(t: { after(fn: () => void): void }, vars: Record<string, string>) {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  t.after(() => {
    for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
}

test("night_fires: one request, only strong detections of the night pass, grouped, with the settlement they are at", async (t) => {
  resetFirmsAvailability();
  withEnv(t, { FIRMS_MAP_KEY: "KEY", EARTHDECK_LEDGER_DIR: mkdtempSync(join(tmpdir(), "earthdeck-night-fires-")) });
  const lines = [
    ...Array.from({ length: 6 }, (_, i) => `20.88,${(-156.69 + i * 0.004).toFixed(3)},340,0.4,0.4,2023-08-09,1215,N20,VIIRS,n,2.0,290,${30 + i},N`), // the town, at night
    "20.88,-156.66,340,0.4,0.4,2023-08-09,1215,N20,VIIRS,n,2.0,290,8.5,N", // at night, but weak
    "20.88,-156.68,340,0.4,0.4,2023-08-09,2326,N20,VIIRS,n,2.0,290,90,D", // strong, but the afternoon pass
    "20.80,-156.30,340,0.4,0.4,2023-08-08,1233,N20,VIIRS,n,2.0,290,55,N", // another fire, 40 km away
  ];
  const fm = mockFetch((url) => (url.includes("data_availability") ? textResponse(AVAILABILITY) : url.includes("firms.modaps") ? textResponse([HEAD, ...lines].join("\n")) : new Response("not here", { status: 404 })));
  t.after(() => {
    fm.restore();
    resetFirmsAvailability();
  });
  const out = JSON.parse((await ask("night_fires", { bbox: [-157, 20.5, -156, 21.2], date: "2023-08-08", dayRange: 2, minCluster: 5, settlementKm: 2, flareSites: true })).text);
  assert.equal(fm.calls.filter((c) => /\/area\/csv\//.test(c.url)).length, 1);
  assert.match(fm.calls.find((c) => /\/area\/csv\//.test(c.url))!.url, /VIIRS_NOAA20_SP\/-157,20\.5,-156,21\.2\/2\/2023-08-08$/);
  assert.deepEqual(out.counts, { detections: 9, night: 8, strongNight: 7, groups: 2 });
  assert.equal(out.clusters.length, 1, "the single detection 40 km away is a group of one, below minCluster");
  const c = out.clusters[0];
  assert.deepEqual([c.detections, c.maxFrp, c.first, c.settlement.name, c.settlement.detectionsNear], [6, 35, "2023-08-09T12:15Z", "Lahaina", 6]);
  assert.deepEqual(c.hits[0], [-156.69, 20.88, 30, "2023-08-09T12:15Z"]);
  assert.deepEqual(out.detectionFields, ["longitude", "latitude", "frpMw", "utc"]);
  assert.equal(out.flareRegistry.read, false, "without the registry the groups still come back, and the answer says it was not read");
  assert.equal(out.settlements.source.licence, "CC BY 4.0 (geonames.org)");
  // The same fire asked for in its own box is the same group: what a case stores can be asked again.
  const again = JSON.parse((await ask("night_fires", { bbox: [-156.75, 20.82, -156.61, 20.94], date: "2023-08-08", dayRange: 2, minCluster: 5 })).text);
  assert.deepEqual(again.clusters[0].hits, c.hits);
  assert.equal(again.clusters[0].settlement, undefined, "settlements only when asked");
});

test("fire_history at night: the time comes with each row, unpadded, and no boundary is asked for", async (t) => {
  withEnv(t, { GFW_API_KEY: "test-key" });
  const fm = mockFetch((url) =>
    url.includes("globalforestwatch.org")
      ? jsonResponse({
          data: [
            { longitude: -156.68, latitude: 20.88, alert__date: "2018-08-24", alert__time_utc: "1140" }, // 01:13 by the sun
            { longitude: -156.68, latitude: 20.88, alert__date: "2018-08-25", alert__time_utc: "30" }, // 00:30 UTC is 14:03 by the sun: day
            { longitude: -156.67, latitude: 20.88, alert__date: "2018-08-25", alert__time_utc: "1121" },
            { longitude: -156.67, latitude: 20.88, alert__date: "2019-07-11", alert__time_utc: "2351" }, // afternoon
          ],
        })
      : new Response("not here", { status: 404 }),
  );
  t.after(fm.restore);
  const out = JSON.parse((await ask("fire_history", { bbox: [-157, 20.6, -156.4, 21.2], throughYear: 2022, days: 2, night: true })).text);
  assert.equal(fm.calls.length, 1, "one archive request, no boundary lookup");
  assert.equal(JSON.parse(fm.calls[0]!.body!).sql, `SELECT longitude, latitude, alert__date, alert__time_utc FROM results WHERE alert__date >= '2012-01-20' AND alert__date <= '2022-12-31' AND "frp__MW" >= 20`);
  assert.deepEqual(out.query, { dataset: "nasa_viirs_fire_alerts", bbox: [-157, 20.6, -156.4, 21.2], from: "2012-01-20", to: "2022-12-31", minFrp: 20, night: true });
  assert.equal(out.boundary, undefined);
  assert.deepEqual(out.years.filter((y: { peak: number }) => y.peak), [{ year: 2018, peak: 2, peakDay: "2018-08-25", detections: 2 }]);
});

// ---- the rule ----------------------------------------------------------------------------

type Det = [lon: number, lat: number, frp: number, at: string];
interface World {
  /** Strong detections of the first satellite at its night pass. */
  night: NightHit[];
  towns?: Place[];
  /** The flare registry: which detections are at a registered site (absent = it could not be read). */
  flares?: (h: NightHit) => boolean;
  /** The area's own record: [year, most strong night detections within two days]. Default: 14 years without any. */
  history?: [year: number, peak: number][];
  industry?: { kind: string; km: number; osm: string }[];
  /** Other satellites and passes, for the second look. */
  fires?: Record<string, Det[]>;
  /** Open cases of fires_in_protected, as the ledger tools return them. */
  protectedCases?: { findingId: string; detections: Det[] }[];
}

const addDay = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const asFire = ([lon, lat, frp, at]: Det): FireDetection => ({ lon, lat, frp, acqDate: at.slice(0, 10), acqTime: at.slice(11, 16).replace(":", ""), brightness: null, confidence: "nominal", satellite: null, daynight: null });

function callOf(w: World): { call: ToolCall; calls: { tool: string; args: Record<string, unknown> }[] } {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const grid = placeGrid(w.towns ?? [TOWN]);
  const call: ToolCall = async (tool, args) => {
    calls.push({ tool, args });
    const inBox = (x: number, y: number) => {
      const [west, south, east, north] = args.bbox as number[];
      return x >= west! && x <= east! && y >= south! && y <= north!;
    };
    const from = String(args.date);
    const inDays = (at: string) => at.slice(0, 10) >= from && at.slice(0, 10) <= addDay(from, ((args.dayRange as number) ?? 1) - 1);
    if (tool === "night_fires") {
      const hits = w.night.filter((h) => inBox(h[0], h[1]) && inDays(h[3]) && h[2] >= (args.minFrp as number));
      const clusters = clusterHits(hits, args.linkKm as number).filter((c) => c.detections >= (args.minCluster as number));
      return {
        source: args.source,
        sources: [{ source: `${args.source}_NRT`, date: from, dayRange: args.dayRange }],
        counts: { detections: hits.length * 9, night: hits.length * 3, strongNight: hits.length, groups: clusters.length },
        ...(args.flareSites ? { flareRegistry: w.flares ? { read: true } : { read: false, reason: "not published yet" } } : {}),
        clusters: clusters.map((c) => ({ ...c, ...(w.flares ? { atFlareSites: c.hits.filter(w.flares).length } : {}), ...(args.settlementKm !== undefined ? { settlement: settlementAt(c.hits, args.settlementKm as number, args.minPopulation as number, grid) } : {}) })),
      };
    }
    if (tool === "fire_history") {
      assert.equal(args.night, true, "the record is the night record");
      assert.equal(args.wdpaId, undefined);
      const years = (w.history ?? Array.from({ length: 14 }, (_, i): [number, number] => [2012 + i, 0])).filter(([y]) => y <= (args.throughYear as number));
      return { source: "VIIRS on Suomi NPP (NASA VNP14IMGT), via Global Forest Watch", query: { dataset: "nasa_viirs_fire_alerts", bbox: args.bbox, from: "2012-01-20", to: `${args.throughYear}-12-31`, minFrp: args.minFrp, night: true }, days: args.days, years: years.map(([year, peak]) => ({ year, peak, peakDay: peak ? `${year}-09-30` : null, detections: peak * 4 })) };
    }
    if (tool === "place_at") return { label: "Test County, Testland (Nowhere)", industry: { available: true, radiusKm: args.industryKm, found: w.industry ?? [] } };
    if (tool === "ledger_list") return { findings: (w.protectedCases ?? []).map((c) => ({ findingId: c.findingId })) };
    if (tool === "ledger_get") return { finding: { evidence: [{ method: { params: { detections: w.protectedCases!.find((c) => c.findingId === args.findingId)!.detections } } }] } };
    if (tool === "fires_in") {
      const fires = (w.fires?.[String(args.source)] ?? []).filter(([x, y, , at]) => inBox(x, y) && inDays(at));
      return { fires: fires.map(asFire), sources: w.fires?.[String(args.source)] ? [{ source: `${args.source}_NRT`, date: from, dayRange: args.dayRange }] : [] };
    }
    if (tool === "enso") return { phase: "Neutral", latest: { oni: 0 } };
    if (tool === "events") return { events: [] };
    throw new ToolError(tool, "not scripted");
  };
  return { call, calls };
}

// A box of its own (as the backtest uses): 9.5–10.5°E, 0.5°S–0.5°N, with Testville at 10.02°E.
const aoi = parseWatchlist({ version: 1, name: "t", aois: [{ id: "box", name: "Test box", bbox: [9.5, -0.5, 10.5, 0.5], rules: [{ name: "extreme_fire" }] }] }).aois[0]!;
const NOW = "2026-08-09T23:59:59Z";

async function detect(w: World, o: { aoi?: typeof aoi; now?: string; cases?: unknown[] } = {}) {
  let why = "";
  const { call, calls } = callOf(w);
  const candidate = await rule.detect({ aoi: o.aoi ?? aoi, params: o.aoi?.rules[0]?.params ?? {}, now: o.now ?? NOW, since: null, call, cases: (o.cases ?? []) as never, note: (s) => void (why = s) });
  return { candidate, why, calls };
}

test("extreme_fire: a fire of five strong night detections at a town, where no earlier year had any, opens a case that stores how to ask again", async () => {
  const { candidate: c, calls } = await detect({ night: row(10, 0, 8) });
  assert.ok(c);
  assert.equal(c.title, "Fire burning through the night at Testville, Test County, Testland (Nowhere): 8 strong detections");
  assert.deepEqual(c.values, { detections: 8, maxFrp: 47, spanKm: 3.1, lat: 0, lon: 10.01, detectionsAtSettlement: 8, settlementPopulation: 12_000, earlierYears: 14, earlierYearsFrom: 2012, earlierYearsHigher: 0, earlierYearsPeak: 0, earlierYearsPeakYear: 2025 });
  const p = c.evidence[0]!.method.params as Record<string, unknown> & { query: { tool: string; args: Record<string, unknown> }; detections: NightHit[] };
  assert.equal(p.query.tool, "night_fires");
  assert.deepEqual(p.query.args, { bbox: [9.9459, -0.0541, 10.0821, 0.0541], source: "VIIRS_NOAA20", date: "2026-08-08", dayRange: 2, minFrp: 20, linkKm: 5, minCluster: 5 });
  assert.equal(p.detections.length, 8);
  assert.deepEqual((p.place as { bbox: number[] }).bbox, [9.7, -0.3, 10.3, 0.3]);
  assert.equal((p.settlement as { name: string }).name, "Testville");
  assert.deepEqual(p.flareRegistry, { read: false, reason: "not published yet" });
  assert.deepEqual(calls.map((x) => x.tool), ["night_fires", "ledger_list", "fire_history", "place_at"], "the archive is asked only for a fire that is at a settlement");
  assert.deepEqual(calls[0]!.args.bbox, [9.2297, -0.7703, 10.7703, 0.7703], "a box of its own asks for itself and 30 km around, not for the world");
  // Asking again, as `earthdeck reproduce` does: every stored row is in the fresh answer.
  const fresh = JSON.stringify(await callOf({ night: row(10, 0, 8) }).call(p.query.tool, p.query.args));
  for (const d of p.detections) assert.ok(fresh.includes(JSON.stringify(d)));
});

test("extreme_fire: quiet for fewer than five, away from any settlement, in a place where night fire is normal, and for one compact source", async () => {
  assert.match((await detect({ night: row(10, 0, 4) })).why, /No fire here had 5 or more detections of 20 MW or more at the night overpass/);
  const open = await detect({ night: row(10, 0.3, 30) });
  assert.equal(open.candidate, null);
  assert.match(open.why, /A fire of 30 strong night detections at 0\.30, 10\.06, but none within 2 km of the built-up area of a place of 1000 people or more/);
  assert.deepEqual(open.calls.map((x) => x.tool), ["night_fires"], "a fire in open country costs nothing more");
  const usual = await detect({ night: row(10, 0, 8), history: [[2012, 0], [2013, 12], [2014, 0], [2015, 9], [2016, 40], [2017, 3]] });
  assert.equal(usual.candidate, null);
  assert.match(usual.why, /A fire of 8 strong night detections at Testville, but not unusual for this area: 3 of the 6 earlier years on record \(2012 to 2017\) had as many or more at night within 2 days \(40 in 2016, 12 in 2013, 9 in 2015\)\. A case needs more than 12\./);
  const flare = await detect({ night: Array.from({ length: 8 }, (_, i): NightHit => [10 + (i % 2) * 0.004, 0, 90, i < 4 ? "2026-08-08T12:30Z" : T]) });
  assert.match(flare.why, /lie within 0\.4 km of each other: a single source such as a flare or a plant/);
});

test("extreme_fire: volcanic heat, registered flares and a mapped furnace are not fires", async () => {
  // Nyiragongo (1.52°S, 29.25°E), with the city of Goma beside it.
  const goma = parseWatchlist({ version: 1, name: "t", aois: [{ id: "goma", name: "Goma", bbox: [28.8, -2, 29.8, -1], rules: [{ name: "extreme_fire" }] }] }).aois[0]!;
  const lava = await detect({ night: row(29.22, -1.55, 12), towns: [{ lon: 29.22, lat: -1.6, population: 600_000, country: "CD", name: "Goma" }] }, { aoi: goma });
  assert.match(lava.why, /12 of the 12 strong night detections at -1\.55, 29\.24 are within 10 km of an active volcano, or within 50 km of one that has erupted since 2000, and count as volcanic heat, not fire/);
  // Kīlauea's lower East Rift Zone, 2018: lava at Leilani Estates, 44 km from the summit.
  const puna = parseWatchlist({ version: 1, name: "t", aois: [{ id: "puna", name: "Puna", bbox: [-155.2, 19.2, -154.7, 19.8], rules: [{ name: "extreme_fire" }] }] }).aois[0]!;
  const rift = await detect({ night: row(-154.92, 19.46, 12), towns: [{ lon: -154.917, lat: 19.47, population: 1560, country: "US", name: "Leilani Estates" }] }, { aoi: puna });
  assert.match(rift.why, /12 of the 12 strong night detections .* within 50 km of one that has erupted since 2000/);
  // Lassen Peak last erupted in 1917: the town of Chester, 22 km away, is not volcanic ground.
  const lassen = parseWatchlist({ version: 1, name: "t", aois: [{ id: "chester", name: "Chester", bbox: [-121.5, 40, -121, 40.6], rules: [{ name: "extreme_fire" }] }] }).aois[0]!;
  assert.ok((await detect({ night: row(-121.25, 40.3, 12), towns: [{ lon: -121.23, lat: 40.31, population: 2144, country: "US", name: "Chester" }] }, { aoi: lassen })).candidate);
  const flares = await detect({ night: row(10, 0, 8), flares: (h) => h[0] < 10.02 });
  assert.match(flares.why, /5 of the 8 strong night detections at 0\.00, 10\.01 are at registered gas flares or other catalogued industrial heat sources/);
  assert.ok((await detect({ night: row(10, 0, 8), flares: (h) => h[0] < 10.01 })).candidate, "three of eight at a flare do not make the fire a flare");
  const works = await detect({ night: row(10, 0, 8), industry: [{ kind: "steel works", km: 0.8, osm: "way/1" }] });
  assert.match(works.why, /OpenStreetMap maps hot industry within 3 km of the 8 strong night detections at Testville \(steel works, 0\.8 km\), and they lie within 3\.1 km of each other: a furnace explains them/);
  assert.ok((await detect({ night: row(10, 0, 20), industry: [{ kind: "cement works", km: 0.8, osm: "way/1" }] })).candidate, "a fire 8 km across beside a plant is still a fire");
});

test("extreme_fire: one fire, one case — a fire fires_in_protected has a case on is left to it", async () => {
  const theirs = await detect({ night: row(10, 0, 8), protectedCases: [{ findingId: "far", detections: [[10.4, 0.3, 50, T]] }, { findingId: "near", detections: [[10.05, 0.05, 50, T]] }] });
  assert.equal(theirs.candidate, null);
  assert.match(theirs.why, /already has a case under fires_in_protected \(near\); one fire, one case/);
  assert.deepEqual(theirs.calls.map((x) => x.tool), ["night_fires", "ledger_list", "ledger_get", "ledger_get"], "no archive request for a fire that is not ours");
  const asked = theirs.calls[1]!.args as { rule: string; status: string[]; since: string };
  assert.deepEqual([asked.rule, asked.since], ["fires_in_protected", "2026-07-10T00:00:00Z"]);
  assert.ok(asked.status.includes("candidate") && asked.status.includes("published") && !asked.status.includes("expired") && !asked.status.includes("false_positive"), "every case that is still open, none that is closed");
  assert.ok((await detect({ night: row(10, 0, 8), protectedCases: [{ findingId: "far", detections: [[10.4, 0.3, 50, T]] }] })).candidate, "a park fire 40 km away is another fire");
});

async function opened(w: World): Promise<Candidate> {
  const c = (await detect(w)).candidate;
  assert.ok(c);
  return c;
}
const confirm = (w: World, candidate: Candidate, now = NOW) => rule.confirm({ aoi, params: {}, now, since: null, call: callOf(w).call }, candidate);

test("extreme_fire confirm: any heat within 5 km at least six hours apart — not a sister satellite minutes later, not the same pass", async () => {
  const w: World = { night: row(10, 0, 8) };
  const c = await opened(w);
  let why = "";
  const none = await rule.confirm({ aoi, params: {}, now: NOW, since: null, call: callOf({ ...w, fires: { VIIRS_NOAA21: row(10, 0, 6, "2026-08-09T12:40Z"), VIIRS_NOAA20: row(10, 0, 8) } }).call, note: (s) => void (why = s) }, c);
  assert.equal(none, null);
  assert.match(why, /A fire of 8 strong night detections, but no second look: no other overpass at least 6 hours earlier or later recorded 3 or more heat detections within 5 km of them, from 3 days before to 3 days after\. Checked: VIIRS on NOAA-21, VIIRS on NOAA-20 on other passes\./);
  // Lahaina's shape: by the afternoon pass the town fire is a few weak pixels.
  const weak = await confirm({ ...w, fires: { VIIRS_NOAA21: row(10, 0, 2, "2026-08-09T23:49Z", 5), VIIRS_NOAA20: [...row(10, 0, 8), ...row(10.004, 0.002, 4, "2026-08-09T23:26Z", 10)] } }, c);
  assert.ok(weak);
  assert.equal(weak.independence, "revisit");
  assert.deepEqual(weak.signal.values, { detections: 4, maxFrp: 13, medianKm: 0.2, maxKm: 0.2, hoursApart: 11.2 });
  assert.match(weak.signal.summary!, /4 detections of any strength by VIIRS on NOAA-20, 2026-08-09, each within 5 km of a first detection made at least 6 hours earlier or later/);
  const other = await confirm({ ...w, fires: { VIIRS_SNPP: row(10.03, 0.01, 3, "2026-08-10T00:17Z", 4) } }, c, "2026-08-10T23:59:59Z");
  assert.equal(other!.independence, "sensor");
  assert.equal(await confirm({ ...w, fires: { VIIRS_SNPP: row(10.2, 0.2, 9, "2026-08-10T00:17Z") } }, c), null, "fire 30 km away is not this fire seen again");
  // Before NOAA-20: Suomi NPP is the first satellite, and is then never counted as "another satellite".
  const snpp = await rule.confirm({ aoi, params: { source: "VIIRS_SNPP" }, now: NOW, since: null, call: callOf({ ...w, fires: { VIIRS_SNPP: [...row(10, 0, 8), ...row(10, 0, 3, "2026-08-09T23:30Z", 6)] } }).call }, c);
  assert.equal(snpp!.independence, "revisit");
});

// ---- in the kernel: tiles, one world request, one case per fire ---------------------------

const tiles = parseWatchlist({
  version: 1,
  name: "tiles",
  aois: [
    { id: "xf-e000-s20", name: "Tile 20°S to 0°, 0° to 20°E", bbox: [0, -20, 20, 0], cooldownDays: 1, rules: [{ name: "extreme_fire", params: { screen: "world" } }] },
    { id: "xf-e000-n00", name: "Tile 0° to 20°N, 0° to 20°E", bbox: [0, 0, 20, 20], cooldownDays: 1, rules: [{ name: "extreme_fire", params: { screen: "world" } }] },
  ],
});

function kernelSetup(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-extreme-fire-"));
  const fm = mockFetch(() => new Response("{}", { status: 200 })); // dashboard push → swallowed
  t.after(fm.restore);
  const ledger = Ledger.open(dir);
  const journal = new Journal(join(dir, "watch"));
  const run = async (w: World, now: string, quota?: QuotaGovernor) => {
    const { call, calls } = callOf(w);
    const report = await sweep({ watchlists: [tiles], rules: RULES, ledger, journal, call: quota ? quota.wrap(call) : call, now, hasKey: () => true, ...(quota ? { quota } : {}) });
    return { report, calls };
  };
  return { ledger, run };
}

test("extreme_fire in a sweep: every tile reads one world request; a fire is opened once, confirmed, and a second fire in the tile waits a day", async (t) => {
  const s = kernelSetup(t);
  const north = row(10, 0.001, 8);
  const second = row(15, 5, 9, "2026-08-10T01:10Z");
  const towns = [TOWN, { lon: 15.01, lat: 5.01, population: 30_000, country: "XX", name: "Otherton" }];
  const day1 = await s.run({ night: north, towns }, NOW);
  assert.equal(day1.calls.filter((c) => c.tool === "night_fires").length, 1, "two tiles, one request");
  assert.deepEqual(day1.calls.find((c) => c.tool === "night_fires")!.args.bbox, [-180, -90, 180, 90]);
  assert.equal(day1.report.created.length, 1);
  const f = s.ledger.get(day1.report.created[0]!)!;
  assert.deepEqual([f.aoi?.id, f.aoi?.name, f.status], ["xf-e000-n00", "Testville, Test County, Testland (Nowhere)", "candidate"]);
  assert.deepEqual(f.bbox, [9.9459, -0.0531, 10.0821, 0.0551], "the case's own box, not the tile");

  // Six hours later: the second look arrives, and another fire has started in the same tile.
  const later = { night: [...north, ...second], towns, fires: { VIIRS_NOAA21: row(10, 0.001, 4, "2026-08-09T23:40Z", 6) } };
  const day2 = await s.run(later, "2026-08-10T05:59:59Z");
  assert.deepEqual(day2.report.confirmed, [f.findingId]);
  assert.equal(day2.report.created.length, 0, "a tile with a case awaiting its second look opens nothing else");
  const day3 = await s.run(later, "2026-08-10T11:59:59Z");
  assert.equal(day3.report.created.length, 0);
  assert.equal(day3.report.evidenceAdded.length, 0, "the other fire is not filed under the first one's case");
  const day4 = await s.run({ ...later, night: [...north, ...row(15, 5, 9, "2026-08-11T01:10Z")] }, "2026-08-11T11:59:59Z");
  assert.equal(day4.report.created.length, 1, "a day after the first case was last touched, the second fire gets its own");
  assert.equal(s.ledger.get(day4.report.created[0]!)!.aoi?.name, "Otherton, Test County, Testland (Nowhere)");
  const day5 = await s.run({ ...later, night: [...row(10, 0.001, 8, "2026-08-12T12:15Z"), ...row(15, 5, 9, "2026-08-12T01:10Z")] }, "2026-08-13T11:59:59Z");
  assert.equal(day5.report.created.length, 0, "neither fire is opened twice while it burns on");
});

test("extreme_fire quota: a world request is charged as FIRMS counts it, inside a sub-cap that leaves the other rules their share", async (t) => {
  assert.deepEqual(costOf("night_fires", { bbox: [-180, -90, 180, 90], dayRange: 2 }), { provider: "firms", units: 72 });
  assert.deepEqual(costOf("night_fires", { bbox: [-180, -90, 0, 90], dayRange: 1 }), { provider: "firms", units: 18 });
  assert.deepEqual(costOf("night_fires", { bbox: [9.2, -0.8, 10.8, 0.8], dayRange: 2 }), { provider: "firms", units: 2 });
  const caps = capsFromEnv({ EARTHDECK_MAX_FIRMS_CALLS: "6400" });
  assert.deepEqual(caps.perRule!.EXTREME_FIRE, { firms: 400, gfw: 20 });
  const s = kernelSetup(t);
  const quota = new QuotaGovernor(null, { ...caps, perRule: { EXTREME_FIRE: { firms: 100, gfw: 20 } } }, "2026-08-09");
  const first = await s.run({ night: [] }, NOW, quota);
  assert.equal(first.calls.filter((c) => c.tool === "night_fires").length, 1);
  assert.equal(quota.ruleUsed("extreme_fire", "firms"), 72);
  assert.equal(quota.used("firms"), 72);
  const next = await s.run({ night: [] }, "2026-08-09T23:59:59Z", quota);
  assert.equal(next.calls.filter((c) => c.tool === "night_fires").length, 0, "a second screen would pass the rule's own 100");
  assert.ok(next.report.skipped.every((x) => x.reason === "quota:firms"));
  assert.equal(quota.blocked("firms", 1, "fires_in_protected"), null, "the other fire rule is not affected");
});

// ---- what the case says ------------------------------------------------------------------

test("extreme_fire narration: the town, the night, the record and the second look, each number from the evidence; and what it does not show", async (t) => {
  const s = kernelSetup(t);
  const w: World = { night: row(10, 0.001, 8), history: [[2012, 0], [2013, 0], [2014, 4], [2015, 0], [2016, 0], [2017, 1], [2018, 0]], fires: { VIIRS_NOAA21: row(10, 0.001, 4, "2026-08-09T23:40Z", 6) } };
  const id = (await s.run(w, NOW)).report.created[0]!;
  const f = s.ledger.get(id)!;
  assert.equal(f.status, "confirmed", "opened and confirmed in one sweep when the second look is already there");
  const n = templateNarration(f);
  assert.deepEqual(faithfulness(f, n), []);
  assert.equal(n.headline, "Fire burning through the night at Testville, Test County, Testland (Nowhere): 8 strong heat detections");
  assert.match(n.narrative, /recorded 8 strong heat detections at Testville, in Test County, Testland \(Nowhere\), on its night-time passes in the 2 days to 9 August 2026\./);
  assert.match(n.narrative, /They lie within 3\.1 kilometres of each other, 8 of them within 2 kilometres of the built-up area of Testville \(about 12,000 people\)\./);
  assert.match(n.narrative, /That is more than the same area \(the fire and 25 kilometres around it\) had at night in any 2 days of the 7 earlier years on record \(from 2012\), when the most was 4, in 2014\./);
  assert.match(n.narrative, /The second signal is another satellite: VIIRS on the NOAA-21 satellite recorded 4 heat detections, each within 5 kilometres of one of the first and at least 6 hours apart from it, starting on 9 August 2026\./);
  assert.match(n.narrative, /It does not show what was burning, how it started, whether it reached any building, whether anyone was harmed, or who is responsible\./);
  // Both pieces of evidence store a request `earthdeck reproduce` can send again.
  assert.deepEqual(storedQuestion(f.evidence[0]!)!.asks.map((q) => q.tool), ["night_fires"]);
  const again = storedQuestion(f.confirmed!.signal)!.asks;
  assert.ok(again.length >= 1 && again.every((q) => q.tool === "fires_in" && q.args.source === "VIIRS_NOAA21"));
  assert.throws(() => templateNarration({ ...f, evidence: [{ ...f.evidence[0]!, method: { name: "extreme_fire.detect", version: "1.0" } }] }), /which settlement/);
  for (const spot of rule.blindSpots) assert.ok(spot.length <= 300, spot);
});

// ---- the list and its run ----------------------------------------------------------------

test("watchlists/extreme-fire.json: tiles that do not overlap, all on the one world request, swept in a run of their own", () => {
  const [wl] = loadWatchlists("watchlists/extreme-fire.json");
  assert.equal(wl!.aois.length, 101);
  for (const a of wl!.aois) {
    assert.deepEqual(a.rules, [{ name: "extreme_fire", params: { screen: "world" } }]);
    assert.equal(a.cooldownDays, 1);
    assert.equal(a.bbox[2] - a.bbox[0], 20);
    assert.equal(Math.abs(a.bbox[0] % 20), 0);
    assert.equal(Math.abs(a.bbox[1] % 20), 0);
  }
  assert.equal(new Set(wl!.aois.map((a) => a.bbox.join())).size, 101);
  const tile = (lon: number, lat: number) => wl!.aois.filter((a) => lon >= a.bbox[0] && lon < a.bbox[2] && lat >= a.bbox[1] && lat < a.bbox[3]).map((a) => a.id);
  assert.deepEqual(tile(-156.68, 20.88), ["xf-w160-n20"], "Lahaina");
  assert.deepEqual(tile(-121.6, 39.76), ["xf-w140-n20"], "Paradise");
  assert.deepEqual(tile(-71.5, -33.05), ["xf-w080-s40"], "Viña del Mar");
  assert.deepEqual(parsePayload({ job: "sweep", watchlist: "extreme-fire" }).watchlist, "extreme-fire");
  assert.deepEqual(watchlistPaths("extreme-fire"), ["watchlists/extreme-fire.json"]);
  assert.ok(!watchlistPaths("all-handwritten").includes("watchlists/extreme-fire.json"), "not part of the hand-written run, which has no time left for it");
});
