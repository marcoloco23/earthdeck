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
import { INDICATORS } from "../src/clients/owid.js";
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
const PULSE = fx("ind-world-pulse-life-2026-09-27.json");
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
  const r = await run(s, aoiFrom("mhw-galapagos"), call, "2026-09-13T06:00:00Z");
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
    const r = await run(s, aoiFrom("mhw-galapagos"), replaying("galapagos", patch).call, "2026-09-13T06:00:00Z");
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

function pulseWith(slug: string, patch: (row: Json) => void = () => {}): Json {
  const r = clone(PULSE);
  r.indicators = r.indicators.filter((i: Json) => i.slug === slug);
  patch(r.indicators[0]);
  return r;
}

/** `ledger_list` over the test ledger — what the real tool returns (compact rows). */
function ledgerList(s: ReturnType<typeof setup>) {
  return (a: Record<string, unknown>) => ({
    findings: s.ledger
      .list({})
      .filter((f) => (!a.rule || f.rule.name === a.rule) && (!a.aoi || f.aoi?.id === a.aoi))
      .map((f) => ({ findingId: f.findingId, observedAt: f.observedAt, rule: `${f.rule.name}@${f.rule.version}`, aoi: f.aoi ? { id: f.aoi.id, name: f.aoi.name } : undefined })),
  });
}

const trendList = (slug: string) => parseWatchlist({ version: 1, name: "t", aois: [{ id: "wp-test", name: "World: test", bbox: [-180, -90, 180, 90], cooldownDays: 1, rules: [{ name: "indicator_trend", params: { indicator: slug } }] }] });

test("indicator_trend: a new year opens one case; a later unchanged read confirms; the year never re-opens; next year opens a new case", async () => {
  const s = setup();
  let pulse = pulseWith("global-living-planet-index");
  const { call, calls } = fakeCall({ world_pulse: () => pulse, ledger_list: ledgerList(s), ...context });
  const wl = trendList("global-living-planet-index");

  const r1 = await run(s, wl, call, NOW);
  assert.equal(r1.created.length, 1);
  assert.equal(r1.confirmed.length, 0, "the same sweep's read is not a second read");
  assert.deepEqual(calls.find((c) => c.tool === "world_pulse")!.args, { indicators: ["global-living-planet-index"] });
  const f = s.ledger.get(r1.created[0]!)!;
  assert.equal(f.title, "Living Planet Index (wildlife populations) fell to 27.1 (index, 1970 = 100) in 2020 — wildlife populations keep shrinking");
  assert.equal(f.observedAt, "2020-01-01T00:00:00Z");
  assert.equal(f.evidence[0]!.id, "owid-global-living-planet-index-2020");
  assert.equal(f.evidence[0]!.kind, "series");
  assert.deepEqual(Object.keys(f.evidence[0]!.values!).sort(), ["changePct", "pctPerDecade", "previous", "value", "year"]);
  assert.equal(f.evidence[0]!.values!.changePct, -0.71);
  assert.ok(f.aoi?.tags?.includes("worsening"));

  const r2 = await run(s, wl, call, NEXT);
  assert.deepEqual(r2.confirmed, [f.findingId]);
  assert.equal(s.ledger.get(f.findingId)!.confirmed?.independence, "method");

  // Days, then a year later: same indicator-year → never re-opened (cooldown 1 day notwithstanding).
  for (const now of ["2026-09-30T06:00:00Z", "2027-09-30T06:00:00Z"]) {
    const r = await run(s, wl, call, now);
    assert.equal(r.created.length + r.evidenceAdded.length, 0, now);
  }

  // A new year appears → a new case for 2021.
  pulse = pulseWith("global-living-planet-index", (row) => {
    row.previous = row.latest;
    row.latest = { t: "2021", v: 26.5 };
  });
  const r4 = await run(s, wl, call, "2027-10-01T06:00:00Z");
  assert.equal(r4.created.length, 1);
  const g = s.ledger.get(r4.created[0]!)!;
  assert.match(g.title, /fell to 26\.5 .* in 2021/);
  assert.ok(g.context?.notes?.some((n) => n.includes("Last year this watch reported: 2020")));
  assert.equal(s.ledger.list({}).length, 2);
});

test("indicator_trend: improving → tag improvement; flat → quiet; a revised value does not confirm", async () => {
  const s = setup();
  let pulse = pulseWith("marine-protected-areas");
  const { call } = fakeCall({ world_pulse: () => pulse, ledger_list: ledgerList(s), ...context });
  const r = await run(s, trendList("marine-protected-areas"), call, NOW);
  const f = s.ledger.get(r.created[0]!)!;
  assert.ok(f.aoi?.tags?.includes("improvement"));
  assert.match(f.title, /^Marine protected areas rose to 17\.5 \(% of territorial waters\) in 2025 — more of the ocean is protected$/);
  pulse = pulseWith("marine-protected-areas", (row) => (row.latest.v = 17.9));
  const r2 = await run(s, trendList("marine-protected-areas"), call, NEXT);
  assert.equal(r2.confirmed.length, 0);

  const q = setup();
  const flat = pulseWith("red-list-index", (row) => (row.direction = "flat"));
  const rq = await run(q, trendList("red-list-index"), fakeCall({ world_pulse: () => flat, ledger_list: ledgerList(q), ...context }).call, NOW);
  assert.equal(rq.created.length, 0);
});

test("indicator_trend: a year moving against the trend says so; the ledger read failing is a gap", async () => {
  const s = setup();
  const r = await run(s, trendList("fish-stocks-within-sustainable-levels"), fakeCall({ world_pulse: () => pulseWith("fish-stocks-within-sustainable-levels"), ledger_list: ledgerList(s), ...context }).call, NOW);
  const f = s.ledger.get(r.created[0]!)!;
  assert.match(f.title, /rose to 64\.5 \(% of stocks\) in 2021 — a better year, but over ten years more of the ocean's fish stocks are overfished/);
  assert.ok(f.aoi?.tags?.includes("worsening"));

  const g = setup();
  const rg = await run(g, trendList("red-list-index"), fakeCall({ world_pulse: () => pulseWith("red-list-index"), ...context }).call, NOW);
  assert.equal(rg.created.length, 0);
  assert.equal(rg.gaps.length, 1);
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
  assert.deepEqual(kinds, { sea_ice: 2, marine_heatwave: 6, river_discharge: 5, air_quality: 6, enso: 1, quake: 4, trend: 6 });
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
