// flaring: FIRMS night persistence math, the hash-pinned EOG registry (files, parsers, verdicts),
// the report the tool returns (fetch-mocked against fixtures recorded live on 2026-09-26), and the
// flaring@2.0 watch rules end to end through the kernel with a scripted tool caller. The 50
// published cases are replayed in flaring-replay.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { mirroredText, parseFlareCatalogue, registryText, type RegistryFile } from "../src/clients/flareRegistry.js";
import { areaAt, areaLabel, clearAreaCache } from "../src/clients/geo.js";
import { industrialHeatNear } from "../src/clients/industry.js";
import { clusterFlares, clusterFromHits, flaringReport, matchRegistry, nightKey, parseVnfKml, sitesIn, stoppedSites, windowChunks, type FlareRegistry, type Hit, type SourcedDetection, type VnfSite } from "../src/clients/vnf.js";
import { parseFiresCsv } from "../src/clients/nasa.js";
import { faithfulness } from "../src/analyst/checks.js";
import { templateNarration } from "../src/analyst/template.js";
import { Ledger } from "../src/ledger/store.js";
import { Journal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { RULES, ToolError, type ToolCall } from "../src/watch/rules/index.js";
import { parseWatchlist } from "../src/watch/watchlist.js";
import { addDays } from "../src/util.js";
import type { BBox } from "../src/types.js";
import { jsonResponse, mockFetch, textResponse } from "./helpers.js";

process.env.EARTHDECK_LEDGER_DIR = mkdtempSync(join(tmpdir(), "earthdeck-no-mirror-")); // never a developer's real mirror

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");
// Real FIRMS VIIRS_NOAA20_NRT, Rumaila [47.0,30.2,47.6,30.8], 2026-09-20 + 5 days (455 rows).
const RUMAILA_CSV = fixture("firms-rumaila-noaa20-2026-09-20.csv");
// Real EOG 2024 flare summary (NOAA-20): the 25 sites inside the Rumaila bbox + 2 others.
const VNF_KML = fixture("vnf-2024-flare-summary-sample.kml");
const RUMAILA: BBox = [47.0, 30.2, 47.6, 30.8];
const HEADER = RUMAILA_CSV.split("\n")[0]!;

const det = (lat: number, lon: number, frp: number, acqDate: string, acqTime = "2230", daynight = "N"): SourcedDetection => ({
  lat, lon, frp, acqDate, acqTime, daynight, brightness: 340, confidence: "nominal", satellite: "N20", source: "VIIRS_NOAA20_NRT",
});

test("windowChunks splits a window into FIRMS-sized (≤5 day) requests ending on the end date", () => {
  const c = windowChunks("2026-09-26", 30);
  assert.equal(c.length, 6);
  assert.deepEqual(c[0], { date: "2026-08-28", dayRange: 5 });
  assert.deepEqual(c[5], { date: "2026-09-22", dayRange: 5 });
  assert.deepEqual(windowChunks("2026-09-26", 7), [{ date: "2026-09-20", dayRange: 5 }, { date: "2026-09-25", dayRange: 2 }]);
});

test("nightKey: one local night counts once, even across UTC midnight and time zones", () => {
  // Rumaila, two passes on the same night (seen live: 2150 and 2329 UTC on 2026-09-24).
  assert.equal(nightKey({ acqDate: "2026-09-24", acqTime: "2150", lon: 47.3 }), "2026-09-24");
  assert.equal(nightKey({ acqDate: "2026-09-24", acqTime: "2329", lon: 47.3 }), "2026-09-24");
  // Niger Delta: passes straddling UTC midnight → same night.
  assert.equal(nightKey({ acqDate: "2026-09-24", acqTime: "2350", lon: 6.5 }), nightKey({ acqDate: "2026-09-25", acqTime: "40", lon: 6.5 }));
  // Bakken: 08:00 UTC is ~01:00 local — the night that began on the previous evening.
  assert.equal(nightKey({ acqDate: "2026-09-25", acqTime: "800", lon: -103.1 }), "2026-09-24");
  assert.equal(nightKey({ acqDate: "", acqTime: "800", lon: 0 }), null);
});

test("clusterFlares: persistence separates a flare from a (brighter) one-night fire", () => {
  const flare = ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-05", "2026-09-06", "2026-09-08"].map((d, i) =>
    det(30.5 + (i % 2) * 0.003, 47.3 + (i % 3) * 0.003, 8 + i, d), // ≤ ~0.5 km jitter
  );
  const fire = Array.from({ length: 12 }, (_, i) => det(30.7 + i * 0.0005, 47.1, 60, "2026-09-04"));
  const noise = [
    det(30.5, 47.3, 90, "2026-09-07", "1030", "D"), // day pass: ignored
    det(30.5, 47.3, 1.2, "2026-09-09"), // below minFrp: ignored
    det(30.5, 47.34, 7, "2026-09-09"), // ~3.8 km east: its own cluster
  ];
  const r = clusterFlares([...flare, ...fire, ...noise], { minFrp: 3, clusterKm: 1 });
  assert.equal(r.nightDetections, 20);
  assert.equal(r.hotNightDetections, 19);
  assert.equal(r.clusters.length, 3);
  const [top, wild] = r.clusters;
  assert.equal(top!.nights, 6); // sorted by nights first
  assert.equal(top!.detections, 6);
  assert.equal(top!.maxFrp, 13);
  assert.equal(top!.meanFrp, 10.5);
  assert.equal(top!.firstNight, "2026-09-01");
  assert.equal(top!.lastNight, "2026-09-08");
  assert.equal(wild!.nights, 1); // 12 detections, 60 MW, but one night
  assert.equal(wild!.detections, 12);
  assert.equal(r.clusters.filter((c) => c.nights >= 5).length, 1);
});

test("clusterFlares on the real Rumaila pull: bookkeeping holds and the field is persistent", () => {
  const dets = parseFiresCsv(RUMAILA_CSV).map((f) => ({ ...f, source: "VIIRS_NOAA20_NRT" }));
  assert.equal(dets.length, 455);
  assert.equal(dets.filter((d) => d.daynight === "N").length, 326);
  const r = clusterFlares(dets, { minFrp: 3, clusterKm: 1 });
  assert.equal(r.nightDetections, 326);
  assert.equal(r.clusters.reduce((a, c) => a + c.detections, 0), r.hotNightDetections);
  assert.ok(r.clusters.every((c) => c.nights >= 1 && c.nights <= 5), "a 5-day pull has at most 5 nights");
  assert.ok(r.clusters.filter((c) => c.nights >= 4).length >= 5, "Rumaila has several near-nightly flares");
  // Clusters are ≤ ~1 km: every member within clusterKm of the seed ⇒ centroid within the bbox.
  for (const c of r.clusters) assert.ok(c.lat >= 30.2 && c.lat <= 30.8 && c.lon >= 47 && c.lon <= 47.6);
});

test("parseVnfKml reads the EOG annual flare summary; non-KML (login wall) throws", () => {
  const sites = parseVnfKml(VNF_KML);
  assert.equal(sites.length, 27);
  assert.deepEqual(sites[0], {
    id: "USA_UPS_2024_150.9261W_70.3428N_v0.2", country: "USA", type: "oil upstream", lat: 70.34276, lon: -150.926137, bcm: 0.005, clearObs: 56, clearPct: 44.643, tAvgK: 2004.83,
  });
  assert.equal(sites[1]!.type, "unknown"); // Hawaii: EOG leaves volcano/other heat as "unknown"
  const local = sitesIn(RUMAILA, sites);
  assert.equal(local.length, 25);
  assert.equal(Math.round(local.reduce((a, s) => a + s.bcm, 0) * 1000) / 1000, 3.201);
  assert.throws(() => parseVnfKml("<!DOCTYPE html><title>Sign in to eog</title>"), /not KML/);
});

const SAMPLE = parseVnfKml(VNF_KML);
const site = (o: Partial<VnfSite> & { lat: number; lon: number }): VnfSite => ({ id: "IRQ_UPS_X", country: "IRQ", type: "oil upstream", bcm: 0.1, clearObs: 100, clearPct: 50, tAvgK: 1700, ...o });
const registryOf = (o: { y2024?: VnfSite[]; y2023?: VnfSite[]; catalogue?: FlareRegistry["catalogue"] } = {}): FlareRegistry => ({ annual: { 2024: o.y2024 ?? SAMPLE, 2023: o.y2023 ?? SAMPLE }, catalogue: o.catalogue ?? [] });

const mockUpstream = () =>
  mockFetch((url) => (url.includes("/VIIRS_NOAA20_NRT/") && url.endsWith("/5/2026-09-20") ? textResponse(RUMAILA_CSV) : textResponse(`${HEADER}\n`)));

// ---- the registry: pinned files, parsers, verdicts ------------------------------------------

test("registry files: only the pinned bytes count, from the mirror (.gz or plain) or the URL; by-hand files are never requested", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-mirror-"));
  const before = process.env.EARTHDECK_LEDGER_DIR;
  process.env.EARTHDECK_LEDGER_DIR = dir;
  const body = "flare_id,year\n";
  const file = (o: Partial<RegistryFile> = {}): RegistryFile => ({ name: "f.csv", url: "https://example.org/f.csv", publisherUrl: "", sha256: createHash("sha256").update(body).digest("hex"), retrieved: "2026-12-22", licence: "", ...o });
  let served = "tampered";
  const fm = mockFetch(() => textResponse(served));
  t.after(() => { fm.restore(); process.env.EARTHDECK_LEDGER_DIR = before; });

  await assert.rejects(registryText(file()), /does not match its pinned SHA-256/);
  assert.equal(existsSync(join(dir, "registry")), false, "wrong bytes are not kept");
  served = body;
  assert.equal(await registryText(file()), body);
  assert.equal(fm.calls.length, 2);
  assert.equal(await registryText(file()), body);
  assert.equal(fm.calls.length, 2, "second read comes from the mirror");

  mkdirSync(join(dir, "registry"), { recursive: true });
  const byHand = file({ name: "g.kml", byHand: true });
  await assert.rejects(registryText(byHand), /not in the mirror: download https:\/\/example\.org\/f\.csv once/);
  writeFileSync(join(dir, "registry", "g.kml"), "other bytes");
  assert.equal(mirroredText(byHand), null);
  writeFileSync(join(dir, "registry", "g.kml.gz"), gzipSync(body));
  assert.equal(await registryText(byHand), body);
  assert.equal(fm.calls.length, 2, "a by-hand file is never requested");
});

test("parseFlareCatalogue folds 14 annual rows into one site with the years it burned", () => {
  const csv = [
    "flare_id,year,lat,lon,country_iso,upstream_class,n_clear,n_det,months_detected,months_observable,bcm,regime",
    "s_1,2023,61.4,112.9,RUS,oil,200,0,0,12,0,inactive",
    "s_1,2024,61.4,112.9,RUS,oil,200,6,2,12,0.001,sporadic",
    "s_1,2025,61.4,112.9,RUS,oil,200,347,12,12,0.206,persistent",
    "s_2,2025,10,10,NGA,gas,200,0,0,12,0,inactive",
    "",
  ].join("\n");
  assert.deepEqual(parseFlareCatalogue(csv), [
    { id: "s_1", type: "oil", country: "RUS", lat: 61.4, lon: 112.9, activeYears: [2024, 2025], bcm: 0.206 },
    { id: "s_2", type: "gas", country: "NGA", lat: 10, lon: 10, activeYears: [], bcm: 0 },
  ]);
  assert.throws(() => parseFlareCatalogue("<html>login</html>"), /unexpected flare catalogue/);
});

test("matchRegistry: a flare needs type, volume and a flame's temperature, on the nearest record; every year is asked before 'none'", () => {
  const at = (km: number) => 30 + km / 111.2; // km north of 30° N
  const status = (o: Parameters<typeof registryOf>[0]) => matchRegistry(30, 47, registryOf({ y2024: [], y2023: [], ...o }), 2024).status;
  const cat = (km: number) => [{ id: "s_1", type: "oil", country: "IRQ", lat: at(km), lon: 47, activeYears: [2025], bcm: 0.2 }];
  assert.equal(status({ y2024: [site({ lat: at(0.5), lon: 47 })] }), "flare");
  // Atascosa: EOG's own record there is untyped, 0 BCM, 1059 K (a steelworks).
  assert.equal(status({ y2024: [site({ lat: at(0.14), lon: 47, type: "unknown", bcm: 0, tAvgK: 1059 })] }), "other_heat");
  // Qatar: a real flare 0.93 km away does not vouch for the untyped heat source 0.77 km away.
  assert.equal(status({ y2024: [site({ lat: at(0.77), lon: 47, type: "unknown", bcm: 0, tAvgK: 1251 }), site({ lat: at(0.93), lon: 47 })] }), "other_heat");
  assert.equal(status({ y2024: [site({ lat: at(0.3), lon: 47, tAvgK: 1399 })] }), "other_heat", "typed but too cool");
  assert.equal(status({ y2024: [site({ lat: at(0.3), lon: 47, bcm: 0 })] }), "catalogued", "typed and hot, no volume: known, not a confirmation");
  assert.equal(status({ y2024: [site({ lat: at(1.5), lon: 47 })] }), "catalogued", "a flare 1.5 km off is a neighbour: no match, but not 'new' either");
  assert.equal(status({ y2023: [site({ lat: at(0.2), lon: 47 })] }), "catalogued");
  assert.equal(status({ catalogue: cat(0.06) }), "catalogued", "Mirninsky: only the multi-year catalogue has it");
  assert.equal(status({ catalogue: cat(2.5), y2024: [site({ lat: at(12), lon: 47 })] }), "none");
  assert.equal(matchRegistry(30, 47, registryOf({ y2024: [site({ lat: at(0.3), lon: 47, tAvgK: 1500 })] }), 2024, { minTempK: 1600 }).status, "other_heat", "the threshold is a parameter");
});

test("clusterFromHits: a case's stored detections alone give back its headline numbers", () => {
  const dets = parseFiresCsv(RUMAILA_CSV).map((f) => ({ ...f, source: "VIIRS_NOAA20_NRT" }));
  const { clusters } = clusterFlares(dets, { minFrp: 5, clusterKm: 1, hits: true });
  assert.ok(clusters.length > 5);
  for (const c of clusters) {
    const hits = JSON.parse(JSON.stringify(c.hits)) as Hit[]; // as a reader gets them: from JSON
    const { lat, lon, nights, detections, maxFrp, firstNight, lastNight } = c;
    assert.deepEqual(clusterFromHits(hits), { lat, lon, nights, detections, maxFrp, firstNight, lastNight });
    assert.ok(hits.every((h) => /^2026-09-2\dT\d\d:\d\d:00Z$/.test(h[2]) && h[3] >= 5 && h[4]! > 200));
  }
  assert.equal(clusterFlares(dets, { minFrp: 5, clusterKm: 1 }).clusters[0]!.hits, undefined, "left out unless asked for");
});

test("areaAt / place_at: the point's own area, admin words kept, no facility name, cached; hot industry by kind only, a silent map is a gap", async (t) => {
  clearAreaCache();
  let overpass = () => jsonResponse({ elements: [{ type: "way", id: 7, center: { lat: 28.07, lon: -97.44 }, tags: { industrial: "steelworks", name: "Some Named Mill", operator: "Some Operator" } }] });
  const fm = mockFetch((url) =>
    url.includes("nominatim")
      ? jsonResponse({ name: "Some Named Mill", address: { industrial: "Some Named Mill", county: "San Patricio County", state: "Texas", country: "United States", country_code: "us" } })
      : overpass(),
  );
  t.after(fm.restore);
  const area = await areaAt(28.0584, -97.4382, 0);
  assert.equal(areaLabel(area), "San Patricio County, Texas (United States)");
  await areaAt(28.0584, -97.4382, 0);
  assert.equal(fm.calls.length, 1);
  assert.equal(areaLabel({ county: "Усть-Кутский район", state: "Irkutsk Oblast", country: "Russia" }), "Irkutsk Oblast (Russia)", "an oblast is not the city");
  assert.equal(areaLabel({}), null, "at sea nobody answers");

  const near = await industrialHeatNear(28.0584, -97.4382, 2);
  assert.deepEqual(near, { available: true, radiusKm: 2, found: [{ kind: "steelworks", km: 1.3, osm: "way/7" }] });
  overpass = () => textResponse("busy", { status: 504 });
  assert.deepEqual(await industrialHeatNear(28.0584, -97.4382, 2), { available: false, reason: "Overpass answered 504", radiusKm: 2, found: [] });
  overpass = () => jsonResponse({ elements: [], remark: "runtime error: Query timed out" });
  assert.equal((await industrialHeatNear(28.0584, -97.4382, 2)).available, false, "an empty answer from a timed-out query is not 'nothing there'");
});

test("flaringReport: NOAA-20/21 in ≤5-day chunks, persistent clusters matched to VNF sites", async (t) => {
  const fm = mockUpstream();
  t.after(fm.restore);
  const r = await flaringReport("KEY", RUMAILA, { days: 10, end: "2026-09-24", minFrp: 3, minNights: 4, registry: registryOf() });
  const firms = fm.calls.filter((c) => c.url.includes("firms.modaps"));
  assert.equal(firms.length, 4); // 2 sources × 2 chunks
  assert.ok(firms.every((c) => !c.url.includes("SNPP")), "S-NPP is not a default");
  assert.ok(firms.some((c) => c.url.includes("/VIIRS_NOAA21_NRT/47,30.2,47.6,30.8/5/2026-09-15")));
  assert.equal(r.provenance.firmsRequests, 4);
  assert.deepEqual(r.window, { from: "2026-09-15", to: "2026-09-24", days: 10 });
  assert.equal(r.counts.detections, 455);
  assert.ok(r.counts.persistentClusters >= 5);
  assert.ok(r.clusters.every((c) => c.nights >= 4));
  assert.equal(r.vnf.available, true);
  assert.equal(r.vnf.sitesInBbox, 25);
  assert.ok((r.vnf.matchedClusters as number) >= 1, "Rumaila's persistent clusters sit on known VNF sites");
  assert.ok(r.clusters.some((c) => c.vnf && c.vnf.km <= 1 && c.registry?.status === "flare"));
});

test("flaringReport: an unreadable registry is reported as unavailable, never as 'no match'", async (t) => {
  const fm = mockUpstream();
  t.after(fm.restore);
  const r = await flaringReport("KEY", RUMAILA, { days: 5, end: "2026-09-24" });
  assert.equal(r.vnf.available, false);
  assert.match(String(r.vnf.reason), /not in the mirror/);
  assert.match(String(r.vnf.href), /eogdata\.mines\.edu/);
  assert.ok(r.counts.persistentClusters >= 1);
  assert.ok(r.clusters.every((c) => c.registry === undefined && c.novel === undefined && c.vnf === undefined), "nothing claimed either way");
});

// ---- flaring@2.0 through the kernel -------------------------------------------------------

const NOW = "2026-09-26T12:00:00Z";
const aoi = { id: "iq-rumaila", name: "Rumaila", bbox: RUMAILA as [number, number, number, number], rules: [{ name: "flaring", params: {} }] };

function fakeCall(script: Record<string, (args: Record<string, unknown>) => unknown>): { call: ToolCall; calls: { tool: string; args: Record<string, unknown> }[] } {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const call: ToolCall = async (tool, args) => {
    calls.push({ tool, args });
    const fn = script[tool];
    if (!fn) throw new ToolError(tool, "not scripted");
    return JSON.parse(JSON.stringify(await fn(args))); // what run.ts's `call` sees: parsed JSON text
  };
  return { call, calls };
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-flaring-"));
  return { ledger: Ledger.open(dir), journal: new Journal(join(dir, "watch")) };
}

const SENSORS = ["VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT"];
const FLARE = { status: "flare", record: { id: "IRN_UPS_2024_X", year: 2024, type: "oil upstream", country: "IRN", lat: 32.5, lon: 47.2, bcm: 0.2, tempK: 1720, km: 0.3 } };
const NONE = { status: "none" };
const CATALOGUED = { status: "catalogued", catalogue: { id: "s_9", type: "oil", country: "IRN", lat: 32.5, lon: 47.2, activeYears: [2021, 2025], bcm: 0.206, km: 0.06 } };
const cluster = (lat: number, lon: number, extra: Record<string, unknown> = {}) => ({
  lat, lon, nights: 9, detections: 20, meanFrp: 12, maxFrp: 30, firstNight: "2026-08-30", lastNight: "2026-09-25", sources: SENSORS, hits: [], registry: FLARE, ...extra,
});
const report = (o: { to?: string; clusters?: unknown[]; stopped?: { lat: number; lon: number; bcm: number }[]; unavailable?: boolean } = {}) => {
  const to = o.to ?? "2026-09-26";
  const st = o.stopped ?? [];
  return {
    window: { from: addDays(to, -29), to, days: 30 },
    counts: { nightDetections: 40, hotNightDetections: 30, persistentClusters: (o.clusters ?? []).length },
    clusters: o.clusters ?? [],
    vnf: o.unavailable
      ? { available: false, reason: "registry file missing" }
      : { available: true, year: 2024, stopped: { count: st.length, bcm: 0, sites: st.map((s, i) => ({ id: `IRN_UPS_2024_S${i}`, type: "oil upstream", country: "IRN", tAvgK: 1700, ...s })) } },
    provenance: { sensors: SENSORS },
  };
};
const IRN_AOI = {
  id: "flare-irn-32p4n-47p2e",
  name: "Flare field near Dehloran, Ilam (Iran) — 5 registered sites",
  bbox: [46.9, 32.2, 48.6, 33.2] as [number, number, number, number],
  rules: [{ name: "flaring", params: {} }],
};
const PLACE = { label: "Dehloran County, Ilam Province (Iran)" };
const context = { enso: () => ({ phase: "Neutral", latest: { oni: 0.1 } }), events: () => ({ events: [] }) };
const list = (...aois: object[]) => [parseWatchlist({ version: 1, name: "t", aois })];
type Setup = ReturnType<typeof setup>;
const run = (s: Setup, call: ToolCall, now = NOW, wls = list(IRN_AOI)) => sweep({ watchlists: wls, rules: RULES, ledger: s.ledger, journal: s.journal, call: (tool, args) => call(tool, args), now, hasKey: () => true }); // a fresh `call` per sweep, as run.ts builds it
const quietNetwork = (t: { after: (f: () => void) => void }) => t.after(mockFetch(() => new Response("{}", { status: 200 })).restore); // dashboard push → swallowed

test("flaring@2.0: real report → a case confirmed by the registry record (provider), re-checkable from its own JSON", async (t) => {
  const fm = mockUpstream();
  t.after(fm.restore);
  // The one Rumaila cluster the 2024 sample lacks is in the multi-year catalogue → nothing is "new".
  const registry = registryOf({ catalogue: [{ id: "s_5", type: "oil", country: "IRQ", lat: 30.4035, lon: 47.335, activeYears: [2023, 2025], bcm: 0.02 }] });
  const r0 = await flaringReport("KEY", RUMAILA, { days: 10, end: "2026-09-24", minFrp: 5, minNights: 4, detections: true, registry });
  assert.equal(r0.vnf.newClusters, 0);
  const s = setup();
  const { call, calls } = fakeCall({ ...context, flaring: () => r0, place_at: () => ({ label: "Al-Zubair District, Basra Governorate (Iraq)" }) });
  const wl = list(aoi); // the recording holds 5 nights, so its case is one of the bright ones
  const r = await run(s, call, NOW, wl);
  assert.deepEqual([r.created.length, r.confirmed.length], [1, 1]);
  const f = s.ledger.get(r.created[0]!)!;
  assert.equal(f.rule.version, "2.0");
  assert.equal(f.aoi?.name, "Al-Zubair District, Basra Governorate (Iraq)");
  assert.equal(f.confirmed?.independence, "provider");
  const sig = f.confirmed!.signal;
  const rec = sig.method.params!.record as { id: string; tempK: number; bcm: number; type: string; lat: number; lon: number };
  assert.equal(sig.id, `eog-vnf-annual-2024:${rec.id}`);
  assert.ok(rec.tempK >= 1400 && rec.bcm > 0 && rec.type !== "unknown");
  assert.match(sig.href!, /^https:\/\/web\.archive\.org\/web\/\d+id_\/.*2024_flare_summary/);
  assert.match(sig.digest!, /^[0-9a-f]{64}$/, "source URL + hash");
  assert.equal(calls.filter((c) => c.tool === "flaring").length, 1, "the registry confirmation costs no extra FIRMS pull");

  // A stranger with nothing but the case: headline numbers from the stored detections, the exact query beside them.
  const e = f.evidence[0]!;
  const again = clusterFromHits(e.method.params!.detections as Hit[]);
  assert.deepEqual([again.nights, again.maxFrp, again.detections, again.lat, again.lon], ["maxNights", "maxFrp", "detections", "lat", "lon"].map((k) => e.values![k]));
  assert.ok(f.title.includes(`lit ${again.nights} of 10 nights`), f.title);
  const file = join(mkdtempSync(join(tmpdir(), "earthdeck-case-")), "case.json");
  const script = (c: unknown, ...more: string[]) => (writeFileSync(file, JSON.stringify(c)), spawnSync(process.execPath, ["scripts/verify-flaring-case.mjs", file, ...more], { encoding: "utf8" }));
  const ok = script({ finding: f });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /✓ nights lit.*\n✓ strongest reading.*\n✓ detections.*\n✓ position.*\n✓ nights in the title.*\n✓ distance to .*\n✓ record is a flare/);
  assert.equal(script({ ...f, evidence: [{ ...e, values: { ...e.values, maxNights: e.values!.maxNights! + 1 } }] }).status, 1, "a wrong headline number is caught");
  assert.match(script(f, "test/fixtures/vnf-2024-flare-summary-sample.kml").stdout, /✗ registry file SHA-256.*\n✓ record is in the registry file/);
  const q = e.method.params!.query as { args: Record<string, unknown>; firmsUrl: string };
  assert.deepEqual([q.args.endDate, q.args.minFrp, q.args.bbox], ["2026-09-24", 5, RUMAILA]);
  assert.match(q.firmsUrl, /\{MAP_KEY\}/);
  assert.equal(s.ledger.verify().ok, true);
});

test("flaring@2.0: persistence — ≥ 7 nights, or ≥ 5 with a peak ≥ 20 MW", async () => {
  const detect = async (nights: number, maxFrp: number, params = {}) => {
    const { call } = fakeCall({ flaring: () => report({ clusters: [cluster(32.5, 47.2, { nights, maxFrp })] }), place_at: () => PLACE });
    return (await RULES.get("flaring")!.detect({ aoi: list(IRN_AOI)[0]!.aois[0]!, params, now: NOW, since: null, call })) !== null;
  };
  assert.deepEqual(await Promise.all([detect(7, 5.1), detect(6, 19.9), detect(5, 20), detect(4, 300)]), [true, false, true, false]);
  assert.deepEqual([await detect(3, 8.81, { minNights: 3 }), await detect(9, 8, { minNights: 10 })], [false, false], "a list can raise the floor, not lower it");
  for (const wl of ["watchlists/flaring.json", "watchlists/generated/flaring-fields.json"]) assert.ok(!readFileSync(wl, "utf8").includes("minNights"), `${wl} must not override the floor`);
});

test("flaring@2.0: the case is about one source — its place, its box, its numbers; heat EOG calls something else opens nothing", async (t) => {
  quietNetwork(t);
  const clusters = [
    cluster(32.9, 48.5, { nights: 30, registry: { status: "other_heat", record: { ...FLARE.record, type: "unknown", bcm: 0, tempK: 1059 } } }),
    cluster(32.5, 47.2, { nights: 12 }),
    cluster(32.51, 47.3, { nights: 8 }),
    cluster(33.1, 48.4, { nights: 9 }), // ~120 km east: a different place in the same watch box
  ];
  const s = setup();
  const { call, calls } = fakeCall({ ...context, flaring: () => report({ clusters }), place_at: () => PLACE });
  const r = await run(s, call);
  const f = s.ledger.get(r.created[0]!)!;
  assert.deepEqual(calls.find((c) => c.tool === "place_at")!.args, { lat: 32.5, lon: 47.2 }, "a registered flare needs no industry check");
  assert.equal(f.title, "Recurring night-time heat at a registered gas flare in Dehloran County, Ilam Province (Iran): lit 12 of 30 nights");
  assert.deepEqual(f.bbox, [46.95, 32.25, 47.45, 32.75]);
  // The counts about the box are named for what they are; nothing in the opening evidence reads as "this source matched".
  const v = f.evidence[0]!.values!;
  assert.deepEqual([v.sourcesInCaseBox, v.registeredFlaresInCaseBox, v.registryYear], [2, 2, 2024], "only what lies in the case's own box");
  assert.deepEqual([v.persistentClusters, v.vnfMatched, v.vnfYear], [undefined, undefined, undefined]);
  assert.match(f.evidence[0]!.summary!, /The case box around it \(at most 0\.5° on a side\) holds 2 recurring heat sources in all, this one included; 2 of them are on a flare of the 2024 annual summary\./);

  const only = fakeCall({ ...context, flaring: () => report({ clusters: [clusters[0]] }), place_at: () => PLACE });
  const r2 = await run(setup(), only.call);
  assert.deepEqual([r2.created, r2.gaps], [[], []]);
});

test("flaring@2.0: an unread registry is a recorded gap that is retried, not a case without a match", async (t) => {
  quietNetwork(t);
  const s = setup();
  let unavailable = true;
  const { call } = fakeCall({ ...context, flaring: () => report({ clusters: [cluster(32.5, 47.2, unavailable ? { registry: undefined } : {})], unavailable }), place_at: () => PLACE });
  const wls = list({ ...IRN_AOI, rules: [{ name: "flaring", params: {} }, { name: "flaring_stopped", params: {} }] });
  const r = await run(s, call, NOW, wls);
  assert.equal(r.created.length, 0);
  assert.deepEqual(r.gaps.map((g) => g.rule).sort(), ["flaring", "flaring_stopped"]);
  assert.ok(r.gaps.every((g) => /flare registry unavailable \(registry file missing\)/.test(g.message)));
  assert.equal(s.journal.watermark(IRN_AOI.id, "flaring"), null);
  unavailable = false;
  assert.equal((await run(s, call, "2026-09-26T18:00:00Z", wls)).confirmed.length, 1);
});

test("flaring@2.0: in no registry → possible new flare, confirmed only by a later pass over the same spot; a map that did not answer is noted and asked again", async (t) => {
  quietNetwork(t);
  const s = setup();
  let later: unknown[] = [];
  let industry: unknown = { available: false, reason: "Overpass answered 504", radiusKm: 2, found: [] };
  const { call, calls } = fakeCall({
    ...context,
    flaring: (a) => (a.days === 2 ? report({ clusters: later }) : report({ clusters: [cluster(32.5, 47.2), cluster(32.61, 47.41, { registry: NONE })] })),
    place_at: (a) => ({ ...PLACE, ...(a.industryKm ? { industry } : {}) }),
  });
  const r1 = await run(s, call);
  const id = r1.created[0]!;
  const f = () => s.ledger.get(id)!;
  assert.deepEqual([r1.created.length, r1.confirmed.length], [1, 0], "a registered flare elsewhere in the box cannot confirm it");
  assert.match(f().title, /^Possible new gas flare in Dehloran County/);
  assert.ok(f().aoi!.tags!.includes("new-flare"));
  assert.deepEqual(f().geometry, { type: "Point", coordinates: [47.41, 32.61] });
  assert.ok(f().context!.notes!.some((n) => /^Not checked: whether OpenStreetMap maps hot industry within 2 km \(Overpass answered 504\)/.test(n)));

  later = [cluster(32.7, 47.45, { nights: 1, lastNight: "2026-09-27" })];
  assert.equal((await run(s, call, "2026-09-28T12:00:00Z")).confirmed.length, 0, "heat 10 km away is not this source");
  later = [cluster(32.612, 47.41, { nights: 1, lastNight: "2026-09-28" })];
  industry = { available: true, radiusKm: 2, found: [{ kind: "steelworks", km: 1.4, osm: "way/1" }] };
  assert.equal((await run(s, call, "2026-09-29T12:00:00Z")).confirmed.length, 0, "the map now shows a steelworks: not confirmed");
  industry = { available: true, radiusKm: 2, found: [] };
  assert.equal((await run(s, call, "2026-09-30T12:00:00Z")).confirmed.length, 1);
  assert.equal(f().confirmed!.independence, "revisit");
  assert.ok(calls.some((c) => c.tool === "flaring" && c.args.days === 2 && c.args.vnf === false), "a short, FIRMS-only pull");
});

test("flaring@2.0: a site only the multi-year catalogue has is known, not new, and the registry does not confirm it", async (t) => {
  quietNetwork(t);
  const s = setup();
  const { call } = fakeCall({ ...context, flaring: (a) => report({ clusters: a.days === 2 ? [] : [cluster(32.5, 47.2, { registry: CATALOGUED })] }), place_at: () => ({ ...PLACE, industry: { available: true, radiusKm: 2, found: [] } }) });
  const r = await run(s, call);
  const f = s.ledger.get(r.created[0]!)!;
  assert.match(f.title, /^Recurring night-time heat at a catalogued flare site in /);
  assert.deepEqual([f.evidence[0]!.values!.new_flare, f.evidence[0]!.values!.catalogueLastYear, f.status], [0, 2025, "candidate"]);
});

test("flaring@2.0: overlapping boxes open one case per source; an open case gets one reading per window, about its own source", async (t) => {
  quietNetwork(t);
  const s = setup();
  let clusters = [cluster(32.5, 47.2, { nights: 13 })];
  let to = "2026-09-26";
  const { call, calls } = fakeCall({ ...context, flaring: () => report({ to, clusters }), place_at: () => PLACE });
  const wls = list(IRN_AOI, { ...IRN_AOI, id: "flare-overlap", bbox: [47.0, 32.0, 48.0, 33.0] });
  const r1 = await run(s, call, NOW, wls);
  assert.equal(r1.created.length, 1, "the same source, two boxes, one sweep");
  const pulls = calls.filter((c) => c.tool === "flaring").length;

  // Next day: the first box is not pulled again; the second still finds only the source that is taken.
  clusters = [cluster(32.5, 47.2, { nights: 14 })];
  const r2 = await run(s, call, "2026-09-27T12:00:00Z", wls);
  assert.deepEqual([r2.created.length, r2.evidenceAdded.length], [0, 0]);
  assert.equal(calls.filter((c) => c.tool === "flaring").length, pulls + 1);

  // A full window later the case gets one more reading; another source in the box never lands on it.
  to = "2026-10-27";
  clusters = [cluster(32.8, 47.9, { nights: 30, lastNight: "2026-10-26" }), cluster(32.501, 47.2, { nights: 14, lastNight: "2026-10-26" })];
  const r3 = await run(s, call, "2026-10-27T12:00:00Z", list(IRN_AOI));
  assert.deepEqual([r3.created.length, r3.evidenceAdded.length], [0, 1]);
  const f = s.ledger.get(r1.created[0]!)!;
  assert.deepEqual(f.evidence.map((e) => e.values!.maxNights), [13, 14]);
  // The audit's "14 against 13" case: what is written keeps the numbers the case was opened with.
  const n = templateNarration(f);
  assert.match(n.headline, /lit on 13 of 30 nights/);
  assert.equal(n.keyNumbers.find((k) => k.label === "Nights lit")!.value, 13);
  assert.deepEqual(faithfulness(f, n), []);
});

test("2.0 replaces 1.0: unpublished v1 cases are closed and judged again, a published one stays the place's case", async (t) => {
  quietNetwork(t);
  const v1 = new Map(RULES);
  for (const name of ["flaring", "flaring_stopped"]) v1.set(name, { ...RULES.get(name)!, version: "1.0", supersedes: undefined });
  const weak = { ...IRN_AOI, id: "weak" }, good = { ...IRN_AOI, id: "good", bbox: [10, 10, 11, 11] }, shown = { ...IRN_AOI, id: "shown", bbox: [20, 20, 21, 21] };
  const wls = list(weak, good, shown);
  const s = setup();
  const scripted = (weakNights: number) =>
    fakeCall({
      ...context,
      flaring: (a) => {
        const [w, south] = a.bbox as BBox;
        return report({ clusters: [cluster(south + 0.4, w + 0.4, w === 46.9 ? { nights: weakNights, maxFrp: 9 } : { nights: 20 })] });
      },
      place_at: () => PLACE,
    });
  const old = scripted(20);
  const r1 = await sweep({ watchlists: wls, rules: v1, ledger: s.ledger, journal: s.journal, call: old.call, now: NOW, hasKey: () => true });
  assert.equal(r1.created.length, 3);
  const of = (id: string) => s.ledger.list().filter((f) => f.aoi!.id === id);
  const publicCase = of("shown")[0]!;
  for (const who of ["a", "b"]) s.ledger.append({ kind: "reviewed", findingId: publicCase.findingId, actor: `reviewer:${who}`, decision: "approve", tier: 2, at: NOW });
  s.ledger.append({ kind: "status_changed", findingId: publicCase.findingId, actor: "reviewer:test", from: "confirmed", to: "published", reason: "test", at: NOW });

  // Under 2.0 the weak place no longer passes; the good one opens and confirms afresh; the public one is left alone.
  const r2 = await run(s, scripted(5).call, "2026-09-27T12:00:00Z", wls);
  assert.equal(r2.expired.length, 2);
  assert.deepEqual(of("weak").map((f) => f.status), ["expired"]);
  assert.deepEqual(of("good").map((f) => [f.rule.version, f.status]).sort(), [["1.0", "expired"], ["2.0", "confirmed"]]);
  assert.deepEqual(of("shown").map((f) => [f.rule.version, f.status]), [["1.0", "published"]]);
  assert.match(s.ledger.eventsOf(of("weak")[0]!.findingId).map((e) => (e as { reason?: string }).reason ?? "").join(), /judged again under flaring@2\.0/);
  assert.equal(s.ledger.verify().ok, true);
  const r3 = await run(s, scripted(5).call, "2026-09-27T18:00:00Z", wls);
  assert.equal(r3.expired.length, 0, "closed once");
});

// ---- stopped flares -----------------------------------------------------------------------

test("flaringReport: heat in no registry file is new; a registered flare dark all window is stopped, an untyped record never is", async (t) => {
  const y2024 = [
    ...SAMPLE,
    site({ id: "IRQ_UPS_2024_47.0500E_30.2500N_v0.2", lat: 30.25, lon: 47.05, bcm: 0.3 }), // no detection near it: stopped
    site({ id: "small", lat: 30.26, lon: 47.06, bcm: 0.01 }), // dark too, but under 0.05 BCM
    site({ id: "untyped", lat: 30.27, lon: 47.07, bcm: 0.4, type: "unknown" }), // dark, but EOG never called it a flare
  ];
  const fm = mockUpstream();
  t.after(fm.restore);
  const r = await flaringReport("KEY", RUMAILA, { days: 10, end: "2026-09-24", minFrp: 5, minNights: 4, registry: registryOf({ y2024 }) });
  const fresh = r.clusters.filter((c) => c.novel);
  assert.deepEqual(fresh.map((c) => [c.lat, c.lon, c.vnf]), [[30.4032, 47.3347, null]], "one Rumaila cluster has no record within 2 km in any file");
  assert.equal(r.vnf.newClusters, 1);
  assert.equal((r.vnf.previous as { year: number }).year, 2023);
  const stopped = r.vnf.stopped as { count: number; bcm: number; sites: { id: string }[] };
  assert.deepEqual([stopped.count, stopped.bcm, stopped.sites.map((x) => x.id)], [1, 0.3, ["IRQ_UPS_2024_47.0500E_30.2500N_v0.2"]]);

  // A window with no night detection at all proves nothing: no stopped claim.
  assert.equal(stoppedSites(y2024, []), null);
  assert.equal(stoppedSites(y2024, [{ lat: 0, lon: 0, daynight: "D" }]), null);
  assert.equal(stoppedSites(y2024, [{ lat: 30.2501, lon: 47.0502, daynight: "N" }])!.some((x) => x.lat === 30.25), false, "one detection within 2 km keeps a site lit");
});

test("flaring_stopped@2.0: dark registered sites → a separate good-news case, confirmed by the next dark window", async (t) => {
  quietNetwork(t);
  const both = [
    { lat: 32.45, lon: 47.1, bcm: 0.25 },
    { lat: 32.6, lon: 47.3, bcm: 0.1 },
  ];
  const far = { lat: 33.1, lon: 48.5, bcm: 0.08 }; // dark as well, but a different place in the box
  let next = [both[0]!]; // the second window: one site relit
  const s = setup();
  const { call, calls } = fakeCall({
    ...context,
    flaring: (a) => (a.endDate ? report({ to: String(a.endDate), stopped: next }) : report({ clusters: [cluster(32.5, 47.2)], stopped: [...both, far] })),
    place_at: () => PLACE,
  });
  const wls = list({ ...IRN_AOI, rules: [{ name: "flaring", params: {} }, { name: "flaring_stopped", params: {} }] });
  const r1 = await run(s, call, NOW, wls);
  assert.equal(r1.created.length, 2, "the flaring case and a separate stopped case for the same AOI");
  assert.equal(calls.filter((c) => c.tool === "flaring" && c.args.days === 30).length, 1, "both rules share one detect-time FIRMS pull per sweep");
  const stopped = r1.created.map((id) => s.ledger.get(id)!).find((f) => f.rule.name === "flaring_stopped")!;
  assert.equal(stopped.title, "Flaring stopped at 2 registered sites in Dehloran County, Ilam Province (Iran)");
  assert.match(stopped.summary, /^Good news, if it holds: 2 gas-flare sites in Dehloran County, Ilam Province \(Iran\) that burned 0\.35 billion m³/);
  assert.equal(stopped.evidence[0]!.values?.stopped_sites, 2);
  assert.equal(stopped.evidence[0]!.values?.stopped_bcm, 0.35);
  assert.deepEqual(stopped.evidence[0]!.method.params!.records, both.map((x, i) => ({ id: `IRN_UPS_2024_S${i}`, type: "oil upstream", bcm: x.bcm, tempK: 1700 })));
  assert.deepEqual(stopped.geometry, { type: "Point", coordinates: [47.1, 32.45] });
  assert.ok(stopped.blindSpots!.some((b) => /cloud/i.test(b)) && stopped.blindSpots!.some((b) => /seasonal/i.test(b)) && stopped.blindSpots!.some((b) => /sensor/i.test(b)));
  assert.ok(stopped.context?.notes?.some((n) => /improvement/.test(n)));
  assert.ok(stopped.aoi!.tags!.includes("improvement"));
  assert.equal(stopped.status, "candidate");

  // Mid-way through the next window: nothing to check yet, no extra pull for the stopped case.
  const r2 = await run(s, call, "2026-10-10T12:00:00Z", wls);
  assert.equal(r2.confirmed.length, 0);
  assert.ok(!calls.some((c) => c.args.endDate), "no confirmation pull before the next window has elapsed");

  // Next window over, but one of the two sites relit: not confirmed.
  const r3 = await run(s, call, "2026-10-27T06:00:00Z", wls);
  assert.ok(!r3.confirmed.includes(stopped.findingId));
  const pull = calls.find((c) => c.args.endDate)!;
  assert.deepEqual([pull.args.endDate, pull.args.days], ["2026-10-26", 30], "exactly the consecutive 30-night window");

  // Both still dark on the next sweep → confirmed by revisit, and the text holds up.
  next = both;
  const r4 = await run(s, call, "2026-10-28T06:00:00Z", wls);
  assert.ok(r4.confirmed.includes(stopped.findingId));
  const f = s.ledger.get(stopped.findingId)!;
  assert.equal(f.confirmed?.independence, "revisit");
  assert.equal(f.confirmed?.signal.datetime, "2026-10-26T00:00:00Z");
  assert.equal(f.confirmed?.signal.values?.stopped_sites, 2);
  assert.deepEqual(faithfulness(f, templateNarration(f)), []);
  assert.equal(s.ledger.verify().ok, true);
});

// ---- a window in the past: the archive, never a silent gap -----------------------------------

test("flaringReport archive: a past window comes from the archive and the live feed by date; a day no feed holds is an error, not 'dark'", async (t) => {
  const { resetFirmsAvailability } = await import("../src/clients/nasa.js");
  resetFirmsAvailability();
  const table = (noaa21 = "VIIRS_NOAA21_SP,2023-03-01,2026-09-30\nVIIRS_NOAA21_NRT,2024-01-17,2026-12-22") => `data_id,min_date,max_date\nVIIRS_NOAA20_NRT,2026-10-01,2026-12-22\nVIIRS_NOAA20_SP,2018-04-01,2026-09-30\n${noaa21}`;
  let served = table();
  const fm = mockFetch((url) => textResponse(url.includes("data_availability") ? served : `${HEADER}\n`));
  t.after(() => (fm.restore(), resetFirmsAvailability()));
  const asked = () => fm.calls.map((c) => c.url).filter((u) => !u.includes("data_availability")).map((u) => u.split("/").slice(-4).filter((_, i) => i !== 1).join(" "));

  // 6 nights ending 2 Oct: the archive ends on 30 Sep, the live feed starts on 1 Oct.
  const r = await flaringReport("KEY", RUMAILA, { days: 6, end: "2026-10-02", vnf: false, archive: true });
  assert.deepEqual(asked(), ["VIIRS_NOAA20_SP 4 2026-09-27", "VIIRS_NOAA20_NRT 1 2026-10-01", "VIIRS_NOAA20_NRT 1 2026-10-02", "VIIRS_NOAA21_SP 4 2026-09-27", "VIIRS_NOAA21_NRT 1 2026-10-01", "VIIRS_NOAA21_NRT 1 2026-10-02"]);
  assert.equal(r.provenance.firmsRequests, 6);
  assert.deepEqual((r.provenance as { feeds?: unknown[] }).feeds?.[1], { source: "VIIRS_NOAA20_NRT", date: "2026-10-01", dayRange: 1 });

  // Without `archive` a sweep asks exactly what it always did.
  fm.calls.length = 0;
  await flaringReport("KEY", RUMAILA, { days: 6, end: "2026-10-02", vnf: false });
  assert.deepEqual(asked(), ["VIIRS_NOAA20_NRT 5 2026-09-27", "VIIRS_NOAA20_NRT 1 2026-10-02", "VIIRS_NOAA21_NRT 5 2026-09-27", "VIIRS_NOAA21_NRT 1 2026-10-02"]);

  // One satellite has nothing for part of the window: the report fails instead of counting fewer nights.
  resetFirmsAvailability();
  served = table("VIIRS_NOAA21_NRT,2026-10-01,2026-12-22");
  await assert.rejects(flaringReport("KEY", RUMAILA, { days: 6, end: "2026-10-02", vnf: false, archive: true }), /FIRMS serves no VIIRS_NOAA21 data for all of 2026-09-2\d/);
});
