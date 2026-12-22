// indicator_threshold@2.0 + indicator_trend end to end through the kernel with a scripted tool
// caller. ind-seasonal-cases.json holds real seasonal_history / air_monitors / events responses
// recorded live on 2026-12-22 for audited cases of version 1.0 (which must now stay quiet) and
// for days that really were unusual; the other ind-*.json were recorded on 2026-09-27.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseOpenaqDay, parseWsvLevel } from "../src/clients/monitors.js";
import { INDICATORS, parseOwidCsv, parseOwidMeta } from "../src/clients/owid.js";
import { fullDayMeans, parseOsisaf, parseUsgsDaily, sameSeason, seasonalHistory, yearsBefore } from "../src/clients/seasonal.js";
import { parseEmsc } from "../src/clients/usgs.js";
import { Ledger } from "../src/ledger/store.js";
import { dailyMeans } from "../src/tools/climate.js";
import { Journal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { costOf } from "../src/watch/quota.js";
import { heatDays, iceRecord, indicatorBlindSpots, indicatorParams, indicatorThreshold, sstAnomalies } from "../src/watch/rules/indicatorThreshold.js";
import { fmtValue } from "../src/watch/rules/indicatorTrend.js";
import { RULES, ToolError, type ToolCall } from "../src/watch/rules/index.js";
import { loadWatchlists, parseWatchlist, type Watchlist } from "../src/watch/watchlist.js";
import { addDays, uuidv7 } from "../src/util.js";
import { mockFetch } from "./helpers.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const fx = (f: string): Json => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8"));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const ENSO = fx("ind-enso-2026-09-27.json"); // El Niño, 3 seasons: not yet an event
const QUAKES = fx("ind-quakes-japan-2026-09-27.json"); // two M5.0, sig 385, reviewed
const STATISTICS = fx("ind-owid-statistics-2026-12-22.json");
const NINO = { recent: fx("ind-sst-nino34-recent-2026-09-27.json"), base: fx("ind-sst-nino34-base-2016-2025.json") };

const NOW = "2026-09-27T06:00:00Z";
const NEXT = "2026-09-28T06:00:00Z";

function fakeCall(script: Record<string, (args: Record<string, unknown>) => unknown>): { call: ToolCall; calls: { tool: string; args: Record<string, unknown> }[] } {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const call: ToolCall = async (tool, args) => {
    calls.push({ tool, args });
    const fn = script[tool];
    if (!fn) throw new ToolError(tool, "not scripted");
    return JSON.parse(JSON.stringify(await fn(args)));
  };
  return { call, calls };
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-indicators-"));
  return { ledger: Ledger.open(dir), journal: new Journal(join(dir, "watch")) };
}

const context = { enso: () => ({ phase: "El Niño", latest: { oni: 1.8 } }), events: () => ({ events: [] }) };

function aoiList(params: Record<string, unknown>, extra: Record<string, unknown> = {}, rule = "indicator_threshold"): Watchlist {
  return parseWatchlist({ version: 1, name: "t", aois: [{ id: "t-aoi", name: "Test place", bbox: [5, 38, 6, 39], rules: [{ name: rule, params }], ...extra }] });
}

const run = (s: ReturnType<typeof setup>, wl: Watchlist, call: ToolCall, now: string) => sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now, hasKey: () => true });

/** The recorded responses of one case, expanded back to the tools' shape. */
const CASES = fx("ind-seasonal-cases.json");
function recorded(name: string): Record<string, Json> {
  const pts = (rows: [string, number | null][]) => rows.map(([t, v]) => ({ t, v }));
  return Object.fromEntries(Object.entries(clone(CASES[name])).map(([k, o]: [string, Json]) => [k, o.recent ? { ...o, recent: pts(o.recent), history: pts(o.history) } : o]));
}
/** A caller that answers from one recorded case; `patch` edits it first. */
function replaying(name: string, patch: (r: Record<string, Json>) => void = () => {}) {
  const r = recorded(name);
  patch(r);
  return fakeCall({
    seasonal_history: (a) => r[a.dataset as string] ?? assert.fail(`${name}: ${String(a.dataset)} was not recorded`),
    air_monitors: () => r.air_monitors,
    enso: context.enso,
    events: (a) => (a.category === "floods" ? (r.events ?? { events: [] }) : { events: [] }),
  });
}
const aoiFrom = (id: string) => {
  const [wl] = loadWatchlists(new URL("../watchlists/indicators.json", import.meta.url).pathname);
  return { ...wl!, aois: wl!.aois.filter((a) => a.id === id) };
};

/** Real days west of the Galápagos (not on the watchlist: El Niño, which is, drives the heat there). */
const galapagos = () => {
  const wl = aoiFrom("mhw-tasman-sea");
  return { ...wl, aois: wl.aois.map((a) => ({ ...a, id: "mhw-galapagos", name: "Galápagos (west of Isabela, Ecuador)", bbox: [-92.5, -1.5, -91.5, -0.5] as [number, number, number, number], rules: [{ name: "indicator_threshold", params: { indicator: "marine_heatwave", lat: -1.0, lon: -92.0, minAnomalyC: 1.5, minDays: 5 } }] })) };
};

// ---- the shared comparison ----------------------------------------------------------------

test("sameSeason: only earlier years, ± the half window, across New Year and 29 February", () => {
  assert.equal(yearsBefore("2028-02-29", 1), "2027-02-28");
  const h = ["2025-12-28", "2026-01-05", "2025-01-02", "2025-06-01", "2027-01-01"].map((t) => ({ t, v: 1 }));
  assert.deepEqual(sameSeason(h, "2027-01-01", 5, 2).map((p) => p.t), ["2025-12-28", "2026-01-05", "2025-01-02"]);
});

test("seasonal_history: asks for one window per earlier year and reports the exact URLs", async (t) => {
  const net = mockFetch(() => new Response(JSON.stringify({ daily: { time: ["2026-12-20"], river_discharge: [10] } }), { headers: { "content-type": "application/json" } }));
  t.after(() => net.restore());
  const r = await seasonalHistory({ dataset: "glofas-discharge", lat: 1, lon: 2, end: "2026-12-20", recentDays: 3, years: 2, halfDays: 15 });
  assert.match(r.recentUrl, /start_date=2026-12-18&end_date=2026-12-20$/);
  assert.deepEqual(r.historyUrls.map((u) => /start_date=(.*)$/.exec(u)![1]), ["2024-12-03&end_date=2025-01-04", "2025-12-03&end_date=2026-01-04"]);
  assert.deepEqual(net.calls.map((c) => c.url), [r.recentUrl, ...r.historyUrls]);
});

test("second-source parsers: OSI SAF, USGS gauge, OpenAQ station-day, Pegelonline, EMSC", () => {
  assert.deepEqual(parseOsisaf("# Format: x\n1978.8137 1978 10 25 10305000 OSI450A1\n1986.1 1986 2 7 -999 FILL\n"), [{ t: "1978-10-25", v: 10.305 }]);
  const usgs = (unit: string) => ({ features: [{ properties: { time: "2026-12-16", value: "645000", unit_of_measure: unit } }, { properties: { time: "2026-12-15", value: "619000", unit_of_measure: unit } }] });
  assert.deepEqual(parseUsgsDaily(usgs("ft^3/s")), [{ t: "2026-12-15", v: 17528 }, { t: "2026-12-16", v: 18264 }]);
  assert.throws(() => parseUsgsDaily(usgs("m^3/s")), /unexpected unit/);

  const row = (h: number, min: string, v: string) => `8118,23534,"New Delhi, 8118","2026-12-18T${String(h).padStart(2, "0")}:${min}:00+05:30","28.63","77.22","pm25","µg/m³","${v}"`;
  const head = '"location_id","sensors_id","location","datetime","lat","lon","parameter","units","value"';
  const hours = Array.from({ length: 18 }, (_, h) => row(h, "00", "100"));
  assert.deepEqual(parseOpenaqDay([head, ...hours, row(0, "30", "300"), row(1, "30", "-999")].join("\n")), { v: 105.6, hours: 18, lat: 28.63, lon: 77.22 }, "hours weigh the same; fill values are dropped");
  assert.equal(parseOpenaqDay([head, ...hours.slice(1)].join("\n")), null, "17 hours is not a day");

  const w = parseWsvLevel({ unit: "cm", currentMeasurement: { timestamp: "2026-12-22T17:00:00+01:00", value: 335, stateMnwMhw: "normal" }, characteristicValues: [{ shortname: "MHW", value: 835 }] }, "DUISBURG-RUHRORT", "u");
  assert.deepEqual([w.at, w.levelCm, w.meanHighWaterCm, w.state], ["2026-12-22T16:00:00Z", 335, 835, "normal"]);
  const [q] = parseEmsc({ features: [{ properties: { unid: "20261218_0000150", lat: 44.0332, lon: 147.5113, depth: 65.6, time: "2026-12-18T12:54:44.48Z", mag: 7.1, flynn_region: "KURIL ISLANDS" } }] });
  assert.deepEqual([q!.mag, q!.depthKm, q!.time], [7.1, 65.6, "2026-12-18T12:54:44.480Z"]);
  assert.deepEqual(fullDayMeans(Array.from({ length: 30 }, (_, i) => ({ t: i < 24 ? `2026-12-01T${String(i).padStart(2, "0")}:00` : `2026-12-02T0${i - 24}:00`, v: 10 }))), [{ t: "2026-12-01", v: 10 }]);
});

// ---- sea ice -----------------------------------------------------------------------------

test("sea_ice: a record low for the date by the margin opens a case; OSI SAF's own record confirms it at once", async () => {
  const s = setup();
  const { call, calls } = replaying("arctic_record");
  const r = await run(s, aoiFrom("seaice-arctic"), call, "2026-12-08T06:00:00Z");
  assert.equal(r.created.length, 1);
  assert.equal(r.confirmed.length, 1);
  const f = s.ledger.get(r.created[0]!)!;
  assert.equal(f.title, "Arctic sea ice is at a record low for the date — 10.26 M km², 0.20 M km² under the old record");
  assert.deepEqual(f.evidence[0]!.values, { extent_mkm2: 10.256, previous_low_mkm2: 10.458, previous_low_year: 2025, below_previous_mkm2: 0.203, average_mkm2: 11.947, years_compared: 47 });
  assert.match(f.evidence[0]!.href!, /N_seaice_extent_daily_v4\.0\.csv$/, "the exact file, not a landing page");
  assert.equal(f.confirmed!.independence, "provider");
  assert.equal(f.confirmed!.signal.source, "osisaf-sea-ice-index-v3");
  assert.equal(f.confirmed!.signal.datetime, f.observedAt, "the same date, not a later one");
  assert.ok(f.blindSpots?.every((b) => b.startsWith("Sea ice:") || b.startsWith("All:")), "only this indicator's blind spots (+ All)");
  assert.equal(calls.filter((c) => c.tool === "seasonal_history").length, 2);
});

test("sea_ice: the audited September case (below the 1981–2010 p10, 17th lowest on record) stays quiet", async () => {
  const s = setup();
  const { call } = replaying("arctic_audit");
  const r = await run(s, aoiFrom("seaice-arctic"), call, "2026-09-27T06:00:00Z");
  assert.deepEqual([r.created.length, r.gaps.length], [0, 0]);
});

test("sea_ice: if the second record has no low of its own, the case stays a candidate and then expires", async () => {
  const s = setup();
  const { call } = replaying("arctic_record", (r) => r["osisaf-sea-ice"].recent.forEach((p: Json) => (p.v += 1)));
  const wl = aoiFrom("seaice-arctic");
  const r1 = await run(s, wl, call, "2026-12-08T06:00:00Z");
  assert.equal(r1.confirmed.length, 0);
  const id = r1.created[0]!;
  assert.equal(s.ledger.get(id)!.status, "candidate");
  const stale = fakeCall({ seasonal_history: () => recorded("arctic_audit")["nsidc-sea-ice"], ...context });
  const r2 = await run(s, wl, stale.call, "2026-12-20T06:00:00Z");
  assert.deepEqual(r2.expired, [id]);
  assert.equal(s.ledger.get(id)!.status, "expired");
});

test("iceRecord: needs four of the five days and thirty earlier years", () => {
  const { "nsidc-sea-ice": r } = recorded("arctic_record");
  assert.equal(iceRecord(r, "2026-12-08")!.lowYear, 2025);
  assert.equal(iceRecord({ ...r, recent: r.recent.slice(-3) }, "2026-12-08"), null);
  assert.equal(iceRecord({ ...r, history: r.history.filter((p: Json) => p.t > "2005") }, "2026-12-08"), null);
});

// ---- marine heatwave ---------------------------------------------------------------------

test("sstAnomalies: day-of-year climatology from a strided baseline, trailing streak", () => {
  const base = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025].flatMap((y) => [`${y}-08-25`, `${y}-09-04`, `${y}-09-14`].map((t) => ({ t, v: 20 })));
  const recent = ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04"].map((t, i) => ({ t, v: [20.5, 22, 22, 21.6][i]! }));
  const a = sstAnomalies(recent, base, 1.5)!;
  assert.equal(a.latest.clim, 20);
  assert.equal(a.latest.anomaly, 1.6);
  assert.equal(a.streak, 3);
  assert.equal(a.wholeWindow, false);
  assert.equal(a.maxAnomaly, 2);
  assert.equal(sstAnomalies(recent, base.slice(0, 5), 1.5), null, "too thin a baseline");
});

/** The Niño3.4 pair of ocean_temp responses the ENSO confirmation reads. */
function sstScript(pair: { recent: Json; base: Json }) {
  return (args: Record<string, unknown>) => (args.end ? pair.base : pair.recent);
}

test("marine_heatwave: the Galápagos case holds, now confirmed by a second analysis for the same days", async () => {
  const s = setup();
  const { call } = replaying("galapagos");
  const r = await run(s, galapagos(), call, "2026-09-13T06:00:00Z");
  assert.equal(r.confirmed.length, 1);
  const f = s.ledger.get(r.created[0]!)!;
  assert.deepEqual(f.evidence[0]!.values, { sst_c: 26.32, climatology_c: 18.76, anomaly_c: 7.56, days_over: 14, max_anomaly_c: 7.67, threshold_c: 2.88 });
  assert.equal(f.evidence[0]!.source, "noaa-crw-coraltemp-v3.1");
  assert.deepEqual([f.confirmed!.independence, f.confirmed!.signal.source, f.confirmed!.signal.values!.anomaly_c], ["sensor", "noaa-oisst-v2.1", 6.55]);
  assert.match(f.title, /7\.6 °C warmer than normal, at least 14 days running$/);
});

test("marine_heatwave: an ordinary warm spell is under the strong line; a quiet week costs one call", async () => {
  const s = setup();
  const med = replaying("med_audit");
  assert.equal((await run(s, aoiFrom("mhw-mediterranean"), med.call, "2026-09-13T06:00:00Z")).created.length, 0);

  const q = setup();
  const cool = replaying("med_audit", (r) => (r["crw-sst-anomaly"].recent.at(-1).v = 0.4));
  assert.equal((await run(q, aoiFrom("mhw-mediterranean"), cool.call, "2026-09-13T06:00:00Z")).created.length, 0);
  assert.deepEqual(cool.calls.map((c) => c.args.dataset), ["crw-sst-anomaly"]);
});

test("marine_heatwave: a second analysis that is not hot on every shared day, or has too few, does not confirm", async () => {
  for (const patch of [(r: Record<string, Json>) => (r["oisst-sst"].recent.at(-1).v = 19), (r: Record<string, Json>) => (r["oisst-sst"].recent = r["oisst-sst"].recent.slice(0, 2))]) {
    const s = setup();
    const r = await run(s, galapagos(), replaying("galapagos", patch).call, "2026-09-13T06:00:00Z");
    assert.deepEqual([r.created.length, r.confirmed.length], [1, 0]);
  }
});

test("heatDays: the line is twice the gap to the 90th percentile, never under the floor", () => {
  const history = Array.from({ length: 10 }, (_, y) => [1, 2, 3, 4].map((d) => ({ t: `${2016 + y}-07-0${d}`, v: y < 8 ? 20 : 22 }))).flat();
  const [d] = heatDays({ recent: [{ t: "2026-07-02", v: 24 }], history }, 10, 8, 1.5);
  assert.deepEqual(d, { t: "2026-07-02", sst: 24, clim: 20.4, anomaly: 3.6, over: 3.2 });
  assert.equal(heatDays({ recent: [{ t: "2026-07-02", v: 24 }], history }, 10, 8, 4)[0]!.over, 4);
});

// ---- river discharge ---------------------------------------------------------------------

test("river_discharge: above every same-season day of 20 years opens a case; without a flood report it stays single-source", async () => {
  const s = setup();
  const { call } = replaying("patna_audit");
  const r = await run(s, aoiFrom("river-ganges-patna"), call, "2026-10-02T06:00:00Z");
  assert.deepEqual([r.created.length, r.confirmed.length], [1, 0]);
  const f = s.ledger.get(r.created[0]!)!;
  assert.deepEqual(f.evidence[0]!.values, { discharge_m3s: 47862, season_high_m3s: 45498, season_high_year: 2019, season_mean_m3s: 19850, seasonal_ratio: 2.41, days_over: 2, years_compared: 20 });
  // The same water in August, when the monsoon normally peaks, would be nothing special.
  const q = setup();
  const monsoon = replaying("patna_audit", (x) => x["glofas-discharge"].history.forEach((p: Json) => (p.v *= 1.2)));
  assert.equal((await run(q, aoiFrom("river-ganges-patna"), monsoon.call, "2026-10-02T06:00:00Z")).created.length, 0);
});

test("river_discharge: an EONET flood outline over the place confirms; a far one, or an old one, does not", async () => {
  const flood = (extent: number[], lastDate = "2026-09-28T00:00:00Z") => (r: Record<string, Json>) =>
    (r.events = { events: [{ id: "EONET_9999", title: "Flood in India", category: "Floods", closed: true, lastDate, coordinates: null, extent, magnitude: null, link: "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_9999" }] });
  const confirmed = async (patch: (r: Record<string, Json>) => void) => {
    const s = setup();
    const r = await run(s, aoiFrom("river-ganges-patna"), replaying("patna_audit", patch).call, "2026-10-02T06:00:00Z");
    return r.confirmed.length ? s.ledger.get(r.confirmed[0]!)!.confirmed : null;
  };
  const near = await confirmed(flood([84, 25, 86, 26]));
  assert.deepEqual([near!.independence, near!.signal.source, near!.signal.values!.flood_km], ["provider", "nasa-eonet", 0]);
  assert.equal(await confirmed(flood([88, 25, 89, 26])), null, "about 290 km away");
  assert.equal(await confirmed(flood([84, 25, 86, 26], "2026-09-10T00:00:00Z")), null, "three weeks earlier");
});

test("river_discharge: a real gauge overrules the model — April 2025 at Vicksburg was no record", async () => {
  const s = setup();
  const r = await run(s, aoiFrom("river-mississippi-vicksburg"), replaying("vicksburg_model_only").call, "2025-04-16T06:00:00Z");
  assert.deepEqual([r.created.length, r.confirmed.length], [1, 0], "model 66,068 m³/s, gauge 37,661");

  const high = setup();
  const r2 = await run(high, aoiFrom("river-mississippi-vicksburg"), replaying("vicksburg_model_only", (x) => (x["usgs-discharge"].recent.at(-1).v = 50000)).call, "2025-04-16T06:00:00Z");
  const c = high.ledger.get(r2.confirmed[0]!)!.confirmed!;
  assert.deepEqual([c.independence, c.signal.source, c.signal.values!.gauge_m3s], ["sensor", "usgs-water-data", 50000]);
});

test("river_discharge: the Rhine gauge confirms only while its operator rates the water high", async () => {
  for (const [state, n] of [["high", 1], ["normal", 0]] as const) {
    const s = setup();
    const { call } = fakeCall({ seasonal_history: () => recorded("patna_audit")["glofas-discharge"], river_level: () => ({ at: "2026-10-02T05:45:00Z", levelCm: 860, meanHighWaterCm: 835, state, url: "https://www.pegelonline.wsv.de/x" }), ...context });
    const r = await run(s, aoiFrom("river-rhine-duisburg"), call, "2026-10-02T06:00:00Z");
    assert.deepEqual([r.created.length, r.confirmed.length], [1, n], state);
  }
});

// ---- air quality -------------------------------------------------------------------------

test("dailyMeans: UTC-day means from hourly CAMS, forecast hours excluded", () => {
  const pts = [
    { t: "2026-09-26T22:00", v: 10 },
    { t: "2026-09-26T23:00", v: 20 },
    { t: "2026-09-27T00:00", v: 40 },
    { t: "2026-09-27T01:00", v: null },
    { t: "2026-09-27T07:00", v: 999 }, // forecast
  ];
  assert.deepEqual(dailyMeans(pts, "2026-09-27T06:30:00.000Z"), [
    { t: "2026-09-26", v: 15, hours: 2 },
    { t: "2026-09-27", v: 40, hours: 1 },
  ]);
});

test("air_quality: Lahore's December 2026 smog is far above its own season, and ground monitors measured it", async () => {
  const s = setup();
  const { call, calls } = replaying("lahore_smog");
  const r = await run(s, aoiFrom("air-lahore"), call, "2026-12-03T06:00:00Z");
  assert.equal(r.confirmed.length, 1);
  const f = s.ledger.get(r.created[0]!)!;
  assert.deepEqual(f.evidence[0]!.values, { pm25_daily_ugm3: 245, pm25_mean_ugm3: 225, days_over: 3, season_mean_ugm3: 99.6, season_p95_ugm3: 158.6, times_usual: 2.5, guideline_ugm3: 15, season_days_over_guideline_pct: 98 });
  assert.equal(calls.find((c) => c.tool === "seasonal_history")!.args.end, "2026-12-02", "never today: its later hours are a forecast");
  assert.deepEqual([f.confirmed!.independence, f.confirmed!.signal.values!.ground_mean_ugm3, f.confirmed!.signal.values!.ground_rise], ["sensor", 256.9, 1.39]);
});

test("air_quality: Delhi over the WHO guideline, as on nearly every day, opens nothing", async () => {
  const s = setup();
  const r = await run(s, aoiFrom("air-delhi"), replaying("delhi_audit").call, "2026-09-28T06:00:00Z");
  assert.deepEqual([r.created.length, r.gaps.length], [0, 0]);
});

test("air_quality: a spike only the model saw is not confirmed by the monitors, nor is a city without any", async () => {
  const s = setup();
  const r = await run(s, aoiFrom("air-delhi"), replaying("delhi_model_only").call, "2026-08-31T06:00:00Z");
  assert.deepEqual([r.created.length, r.confirmed.length], [1, 0]);

  const none = setup();
  const { call, calls } = replaying("lahore_smog");
  const r2 = await run(none, aoiFrom("air-santiago"), call, "2026-12-03T06:00:00Z");
  assert.deepEqual([r2.created.length, r2.confirmed.length], [1, 0]);
  assert.equal(calls.filter((c) => c.tool === "air_monitors").length, 0);
});

test("air_quality: a clean place far above its own normal but near the guideline is inside the model's error", async () => {
  const s = setup();
  const scale = (r: Record<string, Json>) => [...r["cams-pm25"].recent, ...r["cams-pm25"].history].forEach((p: Json) => (p.v = p.v === null ? null : p.v * 0.07)); // 245 → 17.2 µg/m³
  assert.equal((await run(s, aoiFrom("air-lahore"), replaying("lahore_smog", scale).call, "2026-12-03T06:00:00Z")).created.length, 0);
});

// ---- cases already open --------------------------------------------------------------------

/** A finding of the old rule version, as the production ledger holds them. */
function openOld(s: ReturnType<typeof setup>, aoi: string, to: "candidate" | "confirmed" | "published", version = "1.0", at = "2026-09-27T06:00:00Z"): string {
  const findingId = uuidv7();
  const ev = (id: string) => ({ id, kind: "series" as const, source: "cams-global", datetime: "2026-09-26T00:00:00Z", method: { name: "indicator_threshold", version }, values: { pm25_daily_ugm3: 48.8 } });
  s.ledger.append({
    kind: "created", findingId, actor: `system:indicator_threshold@${version}`, at, rule: { name: "indicator_threshold", version, params: { indicator: "air_quality" } }, title: "t", summary: "s", tier: 1,
    geometry: { type: "Point", coordinates: [77, 28] }, bbox: [76, 28, 78, 29], aoi: { id: aoi }, observedAt: "2026-09-26T00:00:00Z", evidence: [ev("e1")],
  });
  if (to === "candidate") return findingId;
  s.ledger.append({ kind: "confirmed", findingId, actor: `system:indicator_threshold@${version}`, at, signal: ev("e2"), independence: "revisit" });
  if (to === "confirmed") return findingId;
  s.ledger.append({ kind: "reviewed", findingId, actor: "reviewer:a", at, decision: "approve", tier: 1 });
  s.ledger.append({ kind: "status_changed", findingId, actor: "reviewer:a", at, from: "confirmed", to: "published" });
  return findingId;
}

test("review: unpublished 1.0 cases are closed and the place judged afresh in the same sweep; public ones are left to a reviewer", async () => {
  const s = setup();
  const [cand, conf, pub] = (["candidate", "confirmed", "published"] as const).map((x) => openOld(s, "air-delhi", x));
  const other = openOld(s, "air-cairo", "confirmed"); // not in this sweep's list, closed all the same
  const { call, calls } = replaying("delhi_audit");
  const r = await run(s, aoiFrom("air-delhi"), call, "2026-09-28T06:00:00Z");
  assert.deepEqual([...r.expired].sort(), [cand, conf, other].sort());
  assert.deepEqual([cand, conf, pub, other].map((id) => s.ledger.get(id!)!.status), ["expired", "expired", "published", "expired"]);
  assert.equal(calls.filter((c) => c.tool === "seasonal_history").length, 1, "and detection still ran");
  assert.equal(s.ledger.verify().ok, true);
});

test("review: a dry run reports what it would close and writes nothing", async () => {
  const s = setup();
  const id = openOld(s, "air-delhi", "confirmed");
  const before = s.ledger.size;
  const r = await sweep({ watchlists: [aoiFrom("air-delhi")], rules: RULES, ledger: s.ledger, journal: s.journal, call: replaying("delhi_audit").call, now: "2026-09-28T06:00:00Z", hasKey: () => true, dryRun: true });
  assert.deepEqual(r.expired, [id]);
  assert.equal(s.ledger.size, before);
});

test("review: a current case too old to be news expires; a public one is resolved once its cooldown has passed", async () => {
  const s = setup();
  const conf = openOld(s, "air-delhi", "confirmed", "2.0");
  const pub = openOld(s, "air-delhi", "published", "2.0");
  const wl = aoiFrom("air-delhi"); // cooldown 30 days
  await run(s, wl, replaying("delhi_audit").call, "2026-10-01T06:00:00Z");
  assert.deepEqual([conf, pub].map((id) => s.ledger.get(id)!.status), ["confirmed", "published"]);
  await run(s, wl, replaying("delhi_audit").call, "2026-10-10T06:00:00Z");
  assert.deepEqual([conf, pub].map((id) => s.ledger.get(id)!.status), ["expired", "published"]);
  await run(s, wl, replaying("delhi_audit").call, "2026-10-28T06:00:00Z");
  assert.equal(s.ledger.get(pub)!.status, "resolved");
});

test("indicator_threshold: a source that stopped updating is a gap, never an old case", async () => {
  const s = setup();
  const r = await run(s, aoiFrom("air-lahore"), replaying("lahore_smog").call, "2026-12-20T06:00:00Z");
  assert.equal(r.created.length, 0);
  assert.match(r.gaps[0]!.message, /newest reading is from 2026-12-02, too old/);
});

// ---- ENSO --------------------------------------------------------------------------------

test("enso: 3 seasons is not an event (quiet); 5 seasons opens one global case, confirmed by Niño3.4 OISST", async () => {
  const q = setup();
  const quiet = await run(q, aoiList({ indicator: "enso" }), fakeCall({ enso: () => ENSO, events: () => ({ events: [] }) }).call, NOW);
  assert.equal(quiet.created.length, 0);

  const declared = clone(ENSO);
  declared.consecutiveSeasons = 5;
  declared.meetsEventDefinition = true;
  const s = setup();
  const { call, calls } = fakeCall({ enso: () => declared, events: () => ({ events: [] }), ocean_temp: sstScript(NINO) });
  const wl = aoiList({ indicator: "enso" }, { cooldownDays: 180 });
  const r = await run(s, wl, call, NOW);
  assert.equal(r.created.length, 1);
  const f = s.ledger.get(r.created[0]!)!;
  assert.match(f.title, /^El Niño is here: the Pacific has been warmer than normal for 5 seasons in a row \(ONI \+1\.8 °C\)$/);
  assert.deepEqual(f.evidence[0]!.values, { oni_c: 1.8, consecutive_seasons: 5, phase_sign: 1 });
  assert.ok(f.aoi?.tags?.includes("el-nino"));
  assert.equal(r.confirmed.length, 1, "OISST at the Niño3.4 centre is warm too");
  const g = s.ledger.get(f.findingId)!;
  assert.equal(g.confirmed?.independence, "method");
  assert.ok(g.confirmed!.signal.values!.nino34_point_anomaly_c! >= 0.3);
  assert.ok(calls.some((c) => c.tool === "ocean_temp" && c.args.lat === 0 && c.args.lon === -145));

  const old = clone(declared);
  old.consecutiveSeasons = 7;
  const later = await run(setup(), wl, fakeCall({ enso: () => old, events: () => ({ events: [] }) }).call, NOW);
  assert.equal(later.created.length, 0, "an event that has long been declared is not news again");

  // Same event next day: no duplicate case, no new evidence (same ONI release).
  const r2 = await run(s, wl, call, NEXT);
  assert.equal(r2.created.length, 0);
  assert.equal(r2.evidenceAdded.length, 0);
});

// ---- earthquakes -------------------------------------------------------------------------

test("quake: M7 floor keeps two M5s quiet; at M5 they open a case; only EMSC listing the same event confirms", async () => {
  const q = setup();
  const quiet = await run(q, aoiList({ indicator: "quake" }), fakeCall({ quakes: () => QUAKES, ...context }).call, NOW);
  assert.equal(quiet.created.length, 0);

  const top = QUAKES.quakes[0];
  const emsc = (patch: Json) => ({ quakes: [{ ...top, id: "20260926_1", status: null, sig: null, ...patch }] });
  const attempt = async (second: Json) => {
    const s = setup();
    const f = fakeCall({ quakes: (a) => (a.network === "emsc" ? second : QUAKES), ...context });
    const wl = aoiList({ indicator: "quake", minMagnitude: 5 });
    return { s, wl, ...f, r: await run(s, wl, f.call, NOW) };
  };
  const { s, wl, call, calls, r } = await attempt({ quakes: [] });
  assert.deepEqual([r.created.length, r.confirmed.length], [1, 0], "USGS's own review is not a second source");
  const f = s.ledger.get(r.created[0]!)!;
  assert.equal(f.title, "M5 earthquake — 38 km E of Nobeoka, Japan");
  assert.equal(f.evidence.length, 2);
  assert.deepEqual(f.evidence[0]!.values, { magnitude: 5, depth_km: 42.7, sig: 385 });
  assert.equal(calls.find((c) => c.tool === "quakes")!.args.days, 7, "first sweep: default 7-day lookback");
  assert.equal(calls.find((c) => c.args.network === "emsc")!.args.minMagnitude, 4.6);

  const same = await attempt(emsc({ lat: top.lat + 0.1, mag: 4.9 }));
  const c = same.s.ledger.get(same.r.confirmed[0]!)!.confirmed!;
  assert.deepEqual([c.independence, c.signal.source, c.signal.values], ["provider", "emsc-seismicportal", { emsc_magnitude: 4.9, distance_km: 11 }]);
  assert.equal((await attempt(emsc({ lat: top.lat + 2 }))).r.confirmed.length, 0, "another place");
  assert.equal((await attempt(emsc({ time: new Date(Date.parse(top.time) + 300_000).toISOString() }))).r.confirmed.length, 0, "another time");
  await run(s, wl, call, "2026-09-29T06:00:00Z");
});

test("indicator_threshold: unknown indicator is a gap, not a crash", async () => {
  const s = setup();
  const r = await run(s, aoiList({ indicator: "volcano" }), fakeCall(context).call, NOW);
  assert.equal(r.gaps.length, 1);
  assert.match(r.gaps[0]!.message, /params\.indicator must be one of/);
  assert.throws(() => indicatorParams({ indicator: "sea_ice", hemisphere: "north" }), /arctic or antarctic/);
});

// ---- indicator_trend ---------------------------------------------------------------------

/** One recorded `owid_statistic` answer (2026-12-22); `patch` edits it. */
function statisticOf(slug: string, patch: (r: Json) => void = () => {}): Json {
  const r = clone(STATISTICS[slug]);
  patch(r);
  return r;
}

/** `ledger_list` over the test ledger — what the real tool returns (compact rows). */
function ledgerList(s: ReturnType<typeof setup>) {
  return (a: Record<string, unknown>) => ({
    findings: s.ledger
      .list({})
      .filter((f) => (!a.rule || f.rule.name === a.rule) && (!a.aoi || f.aoi?.id === a.aoi))
      .map((f) => ({ findingId: f.findingId, status: f.status, observedAt: f.observedAt, rule: `${f.rule.name}@${f.rule.version}`, aoi: f.aoi ? { id: f.aoi.id, name: f.aoi.name } : undefined })),
  });
}

const trendList = (slug: string) => parseWatchlist({ version: 1, name: "t", aois: [{ id: "wp-test", name: "World: test", bbox: [-180, -90, 180, 90], cooldownDays: 1, rules: [{ name: "indicator_trend", params: { indicator: slug } }] }] });
const DEC = "2026-12-22T06:00:00Z";
/** A sweep of one statistic; `now` defaults to the day the answers were recorded. */
async function trend(s: ReturnType<typeof setup>, slug: string, patch?: (r: Json) => void, now = DEC) {
  const f = fakeCall({ owid_statistic: () => statisticOf(slug, patch), ledger_list: ledgerList(s), ...context });
  return { r: await run(s, trendList(slug), f.call, now), calls: f.calls };
}
/** A case as version 1.0 wrote it, published or not. */
function openV1(s: ReturnType<typeof setup>, slug: string, year: number, value: number, status: "confirmed" | "published") {
  const findingId = uuidv7();
  const base = { findingId, actor: "system:indicator_trend@1.0", at: "2026-10-01T06:00:00Z" };
  const ev = (id: string) => ({ id, kind: "series" as const, source: "owid-grapher", datetime: `${year}-01-01T00:00:00Z`, method: { name: "indicator_trend", version: "1.0", params: { indicator: slug } }, values: { value, year } });
  s.ledger.append({ ...base, kind: "created", rule: { name: "indicator_trend", version: "1.0", params: { indicator: slug } }, title: "t", summary: "s", tier: 1, geometry: { type: "Point", coordinates: [0, 0] }, bbox: [-180, -90, 180, 90], aoi: { id: "wp-test" }, observedAt: `${year}-01-01T00:00:00Z`, evidence: [ev("a")] });
  s.ledger.append({ ...base, kind: "confirmed", signal: ev("b"), independence: "method" });
  if (status === "published") {
    for (const who of ["a", "b"]) s.ledger.append({ ...base, kind: "reviewed", actor: `reviewer:${who}`, decision: "approve", tier: 1 });
    s.ledger.append({ ...base, kind: "status_changed", actor: "reviewer:a", from: "confirmed", to: "published" });
  }
  s.journal.setFinding(Journal.findingKey("indicator_trend", "1.0", "wp-test"), findingId);
  return findingId;
}

test("indicator_trend: a new release opens one case as a published statistic, with the source's unit and no sweep-day context", async () => {
  const s = setup();
  const { r, calls } = await trend(s, "global-living-planet-index");
  const f = s.ledger.get(r.created[0]!)!;
  assert.equal(f.title, "Living Planet Index (wildlife populations): 0.2677 (1970 = 1) in 2022, down from 0.3089 in 2012 — monitored wildlife populations are smaller on average");
  assert.equal(f.observedAt, "2022-01-01T00:00:00Z");
  assert.equal(f.context?.enso, undefined);
  assert.equal(f.context?.events, undefined);
  assert.ok(!calls.some((c) => c.tool === "enso" || c.tool === "events"));
  assert.equal(calls.filter((c) => c.tool === "owid_statistic").length, 1, "asked once per sweep");
  const e = f.evidence[0]!;
  assert.deepEqual(e.query, { tool: "owid_statistic", args: { slug: "global-living-planet-index" }, recordsPath: "series" });
  assert.equal(e.records!.length, 11);
  // Confirmed in the same sweep, and labelled for what it is.
  assert.deepEqual(r.confirmed, r.created);
  assert.equal(f.confirmed?.independence, "statistic");
  assert.equal(f.confirmed?.signal.id, "owid-release-global-living-planet-index-2026-09-30");
  assert.equal(f.confirmed?.signal.datetime, "2026-09-30T00:00:00Z");
  assert.match(f.confirmed!.signal.summary!, /not a second measurement/);

  // The year never re-opens; the next release brings a new case and closes the older one.
  for (const now of ["2026-12-24T06:00:00Z", "2027-02-01T06:00:00Z"]) assert.equal((await trend(s, "global-living-planet-index", undefined, now)).r.created.length, 0, now);
  const next = await trend(s, "global-living-planet-index", (x) => { x.series.push({ year: 2023, v: 0.262 }); x.series.shift(); x.lastUpdated = "2027-02-10"; }, "2027-02-11T06:00:00Z");
  assert.deepEqual(next.r.expired, [f.findingId]);
  assert.match(s.ledger.get(next.r.created[0]!)!.title, /in 2023/);
  assert.equal(s.ledger.verify().ok, true);
});

test("indicator_trend: a step within the rounding is not called a change; an old release, a flat or a contradicted series stays quiet", async () => {
  const s = setup();
  const { r } = await trend(s, "red-list-index");
  const f = s.ledger.get(r.created[0]!)!;
  assert.match(f.title, /^Red List Index \(species survival\): 0\.74 in 2025, down from 0\.77 in 2015/);
  assert.match(f.summary, /The difference to 2024 \(0\.75\) is within the rounding of the series/);
  assert.ok(!/%/.test(f.title + f.summary), "no percentage from a rounding step");

  const quiet = async (slug: string, patch?: (x: Json) => void) => (await trend(setup(), slug, patch)).r;
  assert.equal((await quiet("tree-cover-loss")).created.length, 0, "released 2025-08-26");
  assert.equal((await quiet("red-list-index", (x) => (x.direction = "flat"))).created.length, 0);
  assert.equal((await quiet("red-list-index", (x) => (x.series[0].v = 0.75))).created.length, 0, "one rounding step in ten years");
  assert.equal((await quiet("red-list-index", (x) => (x.series[0].v = 0.7))).created.length, 0, "the ends contradict the trend");
});

test("indicator_trend: improving → tag improvement; the ledger read failing is a gap", async () => {
  const s = setup();
  const { r } = await trend(s, "marine-protected-areas");
  const f = s.ledger.get(r.created[0]!)!;
  assert.deepEqual(f.aoi?.tags?.filter((t) => t !== "world-indicator"), ["improvement", "statistic"]);
  assert.match(f.title, /^Marine protected areas: 17\.5% of territorial waters in 2025, up from 9\.006 in 2015 — more of the ocean is protected$/);

  const g = setup();
  const rg = await run(g, trendList("red-list-index"), fakeCall({ owid_statistic: () => statisticOf("red-list-index"), ...context }).call, DEC);
  assert.equal(rg.created.length, 0);
  assert.equal(rg.gaps.length, 1);
});

test("indicator_trend: a public case is closed when its source revises the value or publishes a newer year; an unchanged one stays", async () => {
  const s = setup();
  // The audited LPI 2020 case: 27.13 when published, 0.278 for the same year today, and the series runs to 2022.
  const old = openV1(s, "global-living-planet-index", 2020, 27.134067, "published");
  const { r } = await trend(s, "global-living-planet-index");
  assert.deepEqual(r.expired, [old]);
  assert.equal(s.ledger.get(old)!.status, "resolved");
  const why = [...s.ledger.eventsOf(old)].pop() as Json;
  assert.equal(why.reason, "The source has changed the value for 2020: this case said 27.1, the source now gives 0.2783 (1970 = 1). The series now runs to 2022, so 2020 is no longer the latest year.");
  assert.match(s.ledger.get(r.created[0]!)!.title, /0\.2677 \(1970 = 1\) in 2022/);

  const t = setup();
  const same = openV1(t, "red-list-index", 2025, 0.74, "published");
  const again = await trend(t, "red-list-index");
  assert.equal(t.ledger.get(same)!.status, "published");
  assert.equal(again.r.created.length, 0, "the year is already told");
  // A reviewer withdraws the badly worded 1.0 case → the year is told again, properly, once.
  t.ledger.append({ kind: "retracted", findingId: same, actor: "reviewer:a", reason: "wording", at: DEC });
  assert.equal((await trend(t, "red-list-index", undefined, "2026-12-23T06:00:00Z")).r.created.length, 1);
  assert.equal((await trend(t, "red-list-index", undefined, "2026-12-26T06:00:00Z")).r.created.length, 0);
});

test("indicator_trend: unpublished 1.0 cases close and the year is judged afresh", async () => {
  const s = setup();
  const old = openV1(s, "fish-stocks-within-sustainable-levels", 2023, 62.4, "confirmed");
  const { r } = await trend(s, "fish-stocks-within-sustainable-levels");
  assert.equal(s.ledger.get(old)!.status, "expired");
  assert.match(s.ledger.get(r.created[0]!)!.title, /^Fish stocks within sustainable levels: 62\.4% in 2023, down from 68 in 2013 — a smaller share of fish stocks is fished sustainably$/);
});

test("owid: unit and release date come from the metadata; an unfinished year of a daily chart is left out", () => {
  const meta = { columns: { a: { unit: " (1970 = 1) ", lastUpdated: "2026-09-30", citationShort: "WWF" }, b: { unit: "x", lastUpdated: "2025-01-01" } } };
  assert.deepEqual(parseOwidMeta(meta), { unit: "(1970 = 1)", lastUpdated: "2026-09-30", nextUpdate: null, citation: "WWF" });
  assert.equal(parseOwidMeta(meta, "b").unit, "x");
  assert.throws(() => parseOwidMeta({ columns: {} }), /no release date/);
  const csv = (last: string) => `entity,day,ph\nHawaii,2023-12-10,8.03\nHawaii,2024-06-01,8.05\nHawaii,${last},8.04\n`;
  const read = (last: string) => parseOwidCsv(csv(last), { entity: "Hawaii", wholeYears: true }).map((p) => p.t);
  assert.deepEqual(read("2024-12-20"), ["2023", "2024"]);
  assert.deepEqual(read("2024-09-20"), ["2023"]);
});

test("fmtValue: readable numbers", () => {
  assert.equal(fmtValue(29559676), "29.6 million");
  assert.equal(fmtValue(4321.4), "4,321");
  assert.equal(fmtValue(27.134067), "27.1");
  assert.equal(fmtValue(8.042414), "8.042");
  assert.equal(fmtValue(0.74), "0.74");
});

// ---- watchlist, registry, quota ------------------------------------------------------------

test("watchlists/indicators.json: valid, ~30 AOIs, every rule known, every indicator param valid", () => {
  const [wl] = loadWatchlists(new URL("../watchlists/indicators.json", import.meta.url).pathname);
  assert.ok(wl!.aois.length >= 25);
  const kinds: Record<string, number> = {};
  for (const a of wl!.aois)
    for (const r of a.rules) {
      assert.ok(RULES.has(r.name), r.name);
      if (r.name === "indicator_threshold") {
        const { kind } = indicatorParams(r.params);
        kinds[kind] = (kinds[kind] ?? 0) + 1;
      } else {
        assert.ok(INDICATORS.some((i) => i.slug === r.params.indicator), String(r.params.indicator));
        assert.equal(a.cooldownDays, 1);
        assert.match(a.id, /^wp-/);
        kinds.trend = (kinds.trend ?? 0) + 1;
      }
    }
  assert.deepEqual(kinds, { sea_ice: 2, marine_heatwave: 5, river_discharge: 5, air_quality: 6, enso: 1, quake: 4, trend: 6 });
});

test("indicator rules: registered, tier 1, zero-key, blind spots fit the ledger contract; their tools are not quota-governed", () => {
  for (const name of ["indicator_threshold", "indicator_trend"]) {
    const r = RULES.get(name)!;
    assert.equal(r.tier, 1);
    assert.deepEqual(r.requires, []);
    assert.ok(r.blindSpots.length <= 20 && r.blindSpots.every((b) => b.length <= 300));
  }
  for (const tool of ["seasonal_history", "air_monitors", "river_level", "sea_ice", "ocean_temp", "river_discharge", "air_quality", "enso", "quakes", "world_pulse", "events", "ledger_list"]) assert.equal(costOf(tool, {}), null, tool);
});

test("indicatorBlindSpots: filters the generic list to one indicator, keeps All, fails open", () => {
  const all = indicatorThreshold.blindSpots;
  const sst = indicatorBlindSpots(all, "marine_heatwave");
  assert.ok(sst.length >= 3 && sst.every((b) => b.startsWith("Marine heatwave:") || b.startsWith("All:")));
  assert.ok(!sst.some((b) => b.startsWith("Sea ice:")));
  assert.ok(indicatorBlindSpots(all, "air_quality").some((b) => b.startsWith("Air quality:")));
  assert.deepEqual(indicatorBlindSpots(all, undefined), [...all], "unknown indicator → nothing hidden");
  assert.deepEqual(indicatorBlindSpots(all, "nope"), [...all]);
});
