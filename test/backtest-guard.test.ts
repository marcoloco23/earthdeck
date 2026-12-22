// The leak guard at the network door (`judgeRequest`) and the guarded, cached, counted fetch
// around it. Offline: the "network" is a function.

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { drainAsOfNotes, NotBacktestable, pinClock } from "../src/clock.js";
import { defaultCacheDir, parseMaxCalls } from "../src/backtest/cli.js";
import { BudgetSpent, GuardedFetch, OfflineMiss } from "../src/backtest/fetch.js";
import { judgeRequest, redactUrl } from "../src/backtest/sources.js";

const NOW = "2023-08-10T23:59:59Z";
const get = (url: string) => judgeRequest({ url, method: "GET", body: null }, NOW);
const post = (url: string, body: unknown) => judgeRequest({ url, method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }, NOW);

function assertPass(v: ReturnType<typeof get>, provider: string, latest?: string): void {
  assert.equal(v.ok, true, v.ok ? "" : `refused: ${v.reason}`);
  assert.equal(v.provider, provider);
  if (latest && v.ok && v.cache === "request") assert.equal(v.latest, latest);
}
function assertRefused(v: ReturnType<typeof get>, provider: string, why: RegExp): void {
  assert.equal(v.ok, false, "expected a refusal");
  assert.equal(v.provider, provider);
  if (!v.ok) assert.match(v.reason, why);
}

// ---- judgeRequest, host by host ----------------------------------------------------------

test("guard: FIRMS needs a date, and the window must end by the simulated day", () => {
  const base = "https://firms.modaps.eosdis.nasa.gov/api/area/csv/SECRET/VIIRS_NOAA20_SP/-156.7,20.8,-156.5,21";
  assertPass(get(`${base}/1/2023-08-10`), "firms", "2023-08-10");
  assertPass(get(`${base}/2/2023-08-09`), "firms", "2023-08-10");
  assertRefused(get(`${base}/2`), "firms", /without a date/);
  assertRefused(get(`${base}/1/2023-08-11`), "firms", /after the simulated day/);
  assertRefused(get(`${base}/5/2023-08-08`), "firms", /reaches 2023-08-12/);
  const avail = get("https://firms.modaps.eosdis.nasa.gov/api/data_availability/csv/SECRET/ALL");
  assert.deepEqual(avail, { ok: true, provider: "firms", cache: "file", maxAgeMs: 86_400_000 });
});

test("guard: EONET must carry `end`; `days=N` counts from today and is refused", () => {
  assertPass(get("https://eonet.gsfc.nasa.gov/api/v3/events?status=all&start=2023-07-27&end=2023-08-10"), "eonet", "2023-08-10");
  assertRefused(get("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=14"), "eonet", /counts back from today/);
  assertRefused(get("https://eonet.gsfc.nasa.gov/api/v3/events?start=2023-07-27&end=2023-08-11"), "eonet", /after the simulated day/);
});

test("guard: Global Forest Watch SQL needs an upper date bound that is not in the future", () => {
  const url = "https://data-api.globalforestwatch.org/dataset/gfw_integrated_alerts/latest/query";
  const sql = (to?: string) => ({ sql: `SELECT count(*) FROM results WHERE gfw_integrated_alerts__date >= '2023-05-12'${to ? ` AND gfw_integrated_alerts__date <= '${to}'` : ""}` });
  assertPass(post(url, sql("2023-08-10")), "gfw", "2023-08-10");
  assertRefused(post(url, sql()), "gfw", /without an upper date bound/);
  assertRefused(post(url, sql("2023-09-01")), "gfw", /after the simulated day/);
});

test("guard: a flare summary is judged by its version stamp", () => {
  assertPass(get("https://eogdata.mines.edu/wwwdata/x/VIIRS_Global_flaring_2022_v20230614_web.kml"), "eog-vnf");
  assertRefused(get("https://eogdata.mines.edu/wwwdata/x/VIIRS_Global_flaring_2023_v20240705_web.kml"), "eog-vnf", /published 2024-07-05/);
  assertRefused(get("https://eogdata.mines.edu/wwwdata/x/flares_2023.kml"), "eog-vnf", /no version date/);
});

test("guard: reference layers — boundaries and place names pass; the map needs a date; the flare catalogue only once published", () => {
  assertPass(post("https://data-gis.unep-wcmc.org/server/rest/services/ProtectedSites/The_World_Database_of_Protected_Areas/FeatureServer/1/query", "where=site_id%3D1"), "wdpa");
  assertPass(get("https://nominatim.openstreetmap.org/reverse?lat=30.5&lon=47.3&zoom=8&format=jsonv2"), "osm");
  const overpass = (q: string) => post("https://overpass-api.de/api/interpreter", new URLSearchParams({ data: q }).toString());
  assertRefused(overpass("[out:json][timeout:25];node(1);out;"), "osm", /today's map/);
  assertPass(overpass('[out:json][date:"2023-08-10T23:59:59Z"][timeout:25];node(1);out;'), "osm");
  assertRefused(overpass('[out:json][date:"2023-08-11T00:00:00Z"][timeout:25];node(1);out;'), "osm", /after the simulated instant/);
  const catalogue = "https://zenodo.org/records/23091822/files/annual_flare_site_records.csv?download=1";
  assertRefused(get(catalogue), "zenodo", /published 2026-10-01/);
  assertPass(judgeRequest({ url: catalogue, method: "GET", body: null }, "2026-10-05T23:59:59Z"), "zenodo");
  assertRefused(judgeRequest({ url: "https://zenodo.org/records/1/files/x.csv", method: "GET", body: null }, "2026-10-05T23:59:59Z"), "zenodo", /only the pinned/);
  // The Internet Archive copies of the annual summaries are placed by hand, never fetched.
  assertRefused(get("https://web.archive.org/web/20260411015636id_/https://eogdata.mines.edu/x.kml"), "other", /no as-of rule/);
});

test("guard: whole-history files pass as files (the client cuts them, tested per client)", () => {
  for (const [url, provider] of [
    ["https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt", "noaa-cpc"],
    ["https://osisaf-hl.met.no/archive/osisaf/sea-ice-index/v3p0/timeseries/sh/ice_extent_sh_sii-v3p0_daily.txt", "osisaf"],
    ["https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_mm_mlo.txt", "noaa-gml"],
    ["https://data.giss.nasa.gov/gistemp/tabledata_v4/GLB.Ts+dSST.csv", "nasa-giss"],
    ["https://noaadata.apps.nsidc.org/NOAA/G02135/south/daily/data/S_seaice_extent_daily_v4.0.csv", "nsidc"],
  ] as const) {
    assert.deepEqual(get(url), { ok: true, provider, cache: "file" });
  }
});

test("guard: ERDDAP `(last)` is refused; a dated range passes up to the simulated day", () => {
  const base = "https://coastwatch.pfeg.noaa.gov/erddap/griddap/ncdcOisst21Agg_LonPM180.json?sst";
  const range = (a: string, b: string) => `${base}${encodeURIComponent(`[(${a}T12:00:00Z):1:(${b}T12:00:00Z)][(0.0)][(24.625)][(-81.125)]`)}`;
  assertPass(get(range("2023-06-11", "2023-08-09")), "noaa-oisst", "2023-08-09");
  assertRefused(get(range("2023-06-11", "2023-08-12")), "noaa-oisst", /after the simulated day/);
  assertRefused(get(`${base}${encodeURIComponent("[(last)][(0.0)][(0.125)][(0.125)]")}`), "noaa-oisst", /\(last\)/);
  // Coral Reef Watch, asked by plain dates.
  const crw = (q: string) => get(`https://pae-paha.pacioos.hawaii.edu/erddap/griddap/dhw_5km.json?CRW_SST${encodeURIComponent(q)}`);
  assertPass(crw("[(2023-07-25):1:(2023-08-08)][(24.6)][(-81.1)]"), "noaa-crw", "2023-08-08");
  assertRefused(crw("[(2023-07-25):1:(2023-08-11)][(24.6)][(-81.1)]"), "noaa-crw", /after the simulated day/);
  assertRefused(crw("[(last)][(24.6)][(-81.1)]"), "noaa-crw", /\(last\)/);
});

test("guard: station grids, river gauges and ground monitors name their last day", () => {
  const psl = "https://psl.noaa.gov/thredds/ncss/grid/Datasets/cpc_global_temp/tmax.2023.nc?var=tmax&latitude=1&longitude=1&time_start=2023-08-01T00:00:00Z";
  assertPass(get(`${psl}&time_end=2023-08-09T00:00:00Z&accept=csv`), "noaa-psl", "2023-08-09");
  assertRefused(get(`${psl}&time_end=2023-08-11T00:00:00Z&accept=csv`), "noaa-psl", /after the simulated day/);
  assertRefused(get(psl), "noaa-psl", /without `time_end`/);
  const gauge = "https://api.waterdata.usgs.gov/ogcapi/v0/collections/daily/items?f=json&monitoring_location_id=USGS-07289000";
  assertPass(get(`${gauge}&time=2023-08-01/2023-08-09`), "usgs", "2023-08-09");
  assertRefused(get(`${gauge}&time=2023-08-01/2023-08-11`), "usgs", /after the simulated day/);
  assertRefused(get(`${gauge}&time=2023-08-01/..`), "usgs", /closed `time` range/);
  assertRefused(get(gauge), "usgs", /closed `time` range/);
  const monitor = (day: string) => `https://openaq-data-archive.s3.amazonaws.com/records/csv.gz/locationid=17/year=2023/month=08/location-17-${day}.csv.gz`;
  assertPass(get(monitor("20230806")), "openaq", "2023-08-06");
  assertRefused(get(monitor("20230811")), "openaq", /after the simulated day/);
  assertRefused(get("https://openaq-data-archive.s3.amazonaws.com/?list-type=2"), "openaq", /without a day/);
  assertRefused(get("https://www.pegelonline.wsv.de/webservices/rest-api/v2/stations/x/W.json"), "other", /no as-of rule/);
});

test("guard: EMSC needs `end` at or before the simulated instant", () => {
  const base = "https://www.seismicportal.eu/fdsnws/event/1/query?format=json&start=2023-08-01";
  assertPass(get(`${base}&end=2023-08-10T23:59:59Z`), "emsc", "2023-08-10");
  assertRefused(get(base), "emsc", /without `end`/);
  assertRefused(get(`${base}&end=2023-08-11T00:00:00Z`), "emsc", /after the simulated instant/);
});

test("guard: Open-Meteo — no forecast endpoint, no past_days, end_date required and bounded", () => {
  assertPass(get("https://flood-api.open-meteo.com/v1/flood?latitude=27.68&longitude=68.85&daily=river_discharge&start_date=2013-08-12&end_date=2023-08-10"), "open-meteo", "2023-08-10");
  assertPass(get("https://archive-api.open-meteo.com/v1/archive?latitude=1&longitude=1&start_date=2023-01-01&end_date=2023-08-01&daily=temperature_2m_max"), "open-meteo", "2023-08-01");
  assertRefused(get("https://api.open-meteo.com/v1/forecast?latitude=1&longitude=1&hourly=temperature_2m"), "open-meteo", /forecast endpoint/);
  assertRefused(get("https://air-quality-api.open-meteo.com/v1/air-quality?latitude=1&longitude=1&hourly=pm2_5&past_days=2&forecast_days=1"), "open-meteo", /count from today/);
  assertRefused(get("https://flood-api.open-meteo.com/v1/flood?latitude=1&longitude=1&daily=river_discharge&start_date=2023-01-01"), "open-meteo", /without `end_date`/);
  assertRefused(get("https://flood-api.open-meteo.com/v1/flood?latitude=1&longitude=1&daily=river_discharge&start_date=2023-01-01&end_date=2023-08-17"), "open-meteo", /after the simulated day/);
});

test("guard: USGS needs endtime at or before the simulated instant", () => {
  const base = "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=2023-08-01";
  assertPass(get(`${base}&endtime=2023-08-10T23:59:59.000Z`), "usgs", "2023-08-10");
  assertRefused(get(base), "usgs", /without `endtime`/);
  assertRefused(get(`${base}&endtime=2023-08-11T00:00:00Z`), "usgs", /after the simulated instant/);
});

test("guard: Global Fishing Watch date-range must end by the simulated day", () => {
  const base = "https://gateway.api.globalfishingwatch.org/v3/4wings/report?format=JSON";
  assertPass(post(`${base}&date-range=2023-07-11,2023-08-10`, {}), "gfw-fishing", "2023-08-10");
  assertRefused(post(`${base}&date-range=2023-07-11,2023-08-20`, {}), "gfw-fishing", /after the simulated day/);
  assertRefused(post(base, {}), "gfw-fishing", /without `date-range`/);
});

test("guard: Earth Engine dates may name the next day (exclusive filter end), never later", () => {
  const url = "https://earthengine.googleapis.com/v1/projects/p/value:compute";
  const expr = (to: string) => ({ expression: { values: { 0: { functionInvocationValue: { functionName: "Collection.filter", arguments: { start: { constantValue: "2023-07-01" }, end: { constantValue: to } } } } } } });
  assertPass(post(url, expr("2023-08-10")), "gee");
  assertPass(post(url, expr("2023-08-11")), "gee");
  assertRefused(post(url, expr("2023-08-12")), "gee", /after the simulated day/);
  assertPass(post(url, { expression: { constantValue: 1 } }), "gee"); // undated: the client gates annual maps by publication date
});

test("guard: Sentinel Hub times may reach the next midnight (an exclusive end), never past it", () => {
  const url = "https://sh.dataspace.copernicus.eu/api/v1/statistics";
  const body = (to: string) => ({ input: { data: [{ dataFilter: { timeRange: { from: "2023-07-27T00:00:00Z", to } } }] } });
  assertPass(post(url, body("2023-08-10T23:59:59Z")), "cdse", "2023-08-10");
  assertPass(post(url, body("2023-08-11T00:00:00Z")), "cdse", "2023-08-10");
  assertRefused(post(url, body("2023-08-11T00:00:01Z")), "cdse", /after the simulated day/);
  assertRefused(post(url, body("2023-08-11T23:59:59Z")), "cdse", /after the simulated day/);
});

test("guard: an unknown host is refused; credentials pass; the dashboard is swallowed", () => {
  assertRefused(get("https://www.nhc.noaa.gov/CurrentStorms.json"), "other", /no as-of rule for www\.nhc\.noaa\.gov/);
  assertRefused(get("https://ourworldindata.org/grapher/x.csv"), "other", /no as-of rule/);
  assertRefused(get("not a url"), "other", /not a URL/);
  assert.deepEqual(post("https://oauth2.googleapis.com/token", "grant_type=x"), { ok: true, provider: "auth", cache: "never" });
  assert.deepEqual(judgeRequest({ url: "http://127.0.0.1:4317/api/push", method: "POST", body: "{}" }, NOW, "http://127.0.0.1:4317"), { ok: true, provider: "dashboard", cache: "never" });
});

test("redactUrl: the FIRMS key and key-like query values never reach a cache key or a log", () => {
  assert.equal(redactUrl("https://firms.modaps.eosdis.nasa.gov/api/area/csv/abc123SECRET/VIIRS_NOAA20_SP/1,2,3,4/1/2023-08-10"), "https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/VIIRS_NOAA20_SP/1,2,3,4/1/2023-08-10");
  assert.equal(redactUrl("https://firms.modaps.eosdis.nasa.gov/api/data_availability/csv/abc123SECRET/ALL"), "https://firms.modaps.eosdis.nasa.gov/api/data_availability/csv/KEY/ALL");
  assert.equal(redactUrl("https://example.org/x?a=1&api_key=SECRET&b=2"), "https://example.org/x?a=1&api_key=KEY&b=2");
});

// ---- GuardedFetch -------------------------------------------------------------------------

const FIRMS = "https://firms.modaps.eosdis.nasa.gov/api/area/csv/TOPSECRET/VIIRS_NOAA20_SP/-156.7,20.8,-156.5,21";
const CSV = "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n";

function setup(t: TestContext, o: { offline?: boolean; maxCalls?: Record<string, number>; realNow?: number; respond?: (url: string) => Response; cacheDir?: string } = {}) {
  const cacheDir = o.cacheDir ?? mkdtempSync(join(tmpdir(), "bt-cache-"));
  if (!o.cacheDir) t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  const sent: string[] = [];
  const inner = (async (input: unknown) => {
    sent.push(String(input));
    return o.respond ? o.respond(String(input)) : new Response(CSV, { status: 200, headers: { "content-type": "text/csv" } });
  }) as typeof fetch;
  const net = new GuardedFetch({ cacheDir, offline: o.offline, maxCalls: o.maxCalls, fetch: inner, pace: false, realNow: () => o.realNow ?? Date.parse("2026-12-22T12:00:00Z"), dashboardUrl: "http://127.0.0.1:4317" });
  pinClock(NOW);
  t.after(() => {
    pinClock(null);
    drainAsOfNotes();
  });
  return { net, sent, cacheDir };
}

test("fetch: refuses without a pinned clock (it exists only for backtests)", async (t) => {
  const { net } = setup(t);
  pinClock(null);
  await assert.rejects(net.fetch(`${FIRMS}/1/2023-08-10`), /without a pinned clock/);
});

test("fetch: a second identical request is answered from the cache; the key is not in it", async (t) => {
  const { net, sent, cacheDir } = setup(t);
  const a = await (await net.fetch(`${FIRMS}/1/2023-08-10`)).text();
  const b = await (await net.fetch(`${FIRMS}/1/2023-08-10`)).text();
  assert.equal(a, CSV);
  assert.equal(b, CSV);
  assert.equal(sent.length, 1);
  assert.deepEqual(net.snapshot(), { firms: { network: 1, cached: 1, distinct: 1 } });
  const files = readdirSync(join(cacheDir, "firms"));
  assert.equal(files.length, 1);
  const stored = readFileSync(join(cacheDir, "firms", files[0]!), "utf8");
  assert.equal(stored.includes("TOPSECRET"), false);
  assert.equal(JSON.parse(stored).url, "https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/VIIRS_NOAA20_SP/-156.7,20.8,-156.5,21/1/2023-08-10");
});

test("fetch: a request that could read the future is refused as 'not backtestable' and never sent", async (t) => {
  const { net, sent } = setup(t);
  await assert.rejects(net.fetch(`${FIRMS}/2`), (e: unknown) => e instanceof NotBacktestable && e.source === "firms");
  await assert.rejects(net.fetch("https://www.nhc.noaa.gov/CurrentStorms.json"), NotBacktestable);
  assert.equal(sent.length, 0);
  assert.equal(net.refused.size, 2);
  assert.ok([...net.refused.values()].every((r) => !r.example.includes("TOPSECRET")));
});

test("fetch: a gzipped file survives the cache byte for byte", async (t) => {
  const gz = gzipSync("day,value\n2023-08-05,31\n");
  const { net, sent } = setup(t, { respond: () => new Response(gz) });
  const url = "https://openaq-data-archive.s3.amazonaws.com/records/csv.gz/locationid=17/year=2023/month=08/location-17-20230805.csv.gz";
  for (let i = 0; i < 2; i++) assert.deepEqual(Buffer.from(await (await net.fetch(url)).arrayBuffer()), gz);
  assert.equal(sent.length, 1);
});

test("fetch: offline answers from the cache and fails on a miss", async (t) => {
  const first = setup(t);
  await first.net.fetch(`${FIRMS}/1/2023-08-10`);
  const { net, sent } = setup(t, { offline: true, cacheDir: first.cacheDir });
  assert.equal(await (await net.fetch(`${FIRMS}/1/2023-08-10`)).text(), CSV);
  await assert.rejects(net.fetch(`${FIRMS}/1/2023-08-09`), OfflineMiss);
  assert.equal(sent.length, 0);
  assert.equal(net.offlineMisses, 1);
  // Credentials are not needed offline: a placeholder token, nothing sent.
  const token = (await (await net.fetch("https://oauth2.googleapis.com/token", { method: "POST", body: "x" })).json()) as { access_token: string };
  assert.equal(token.access_token, "offline");
  assert.equal(sent.length, 0);
});

test("fetch: the per-provider budget stops further requests; cache hits stay free", async (t) => {
  const { net, sent } = setup(t, { maxCalls: { firms: 2 } });
  await net.fetch(`${FIRMS}/1/2023-08-08`);
  await net.fetch(`${FIRMS}/1/2023-08-09`);
  await net.fetch(`${FIRMS}/1/2023-08-09`); // cached
  assert.equal(net.budgetSpent, null);
  await assert.rejects(net.fetch(`${FIRMS}/1/2023-08-10`), BudgetSpent);
  assert.equal(net.budgetSpent, "firms");
  assert.equal(sent.length, 2);
  assert.deepEqual(net.snapshot().firms, { network: 2, cached: 1, distinct: 3 }); // distinct = what an empty cache would need
});

test("fetch: errors, error text served as 200, and data still arriving are not cached", async (t) => {
  let mode: "limit" | "sentence" | "ok" = "limit";
  const respond = () => (mode === "limit" ? new Response("slow down", { status: 429 }) : mode === "sentence" ? new Response("Invalid MAP_KEY.", { status: 200 }) : new Response(CSV, { status: 200 }));
  const { net, sent } = setup(t, { respond });
  assert.equal((await net.fetch(`${FIRMS}/1/2023-08-10`)).status, 429);
  mode = "sentence";
  assert.equal(await (await net.fetch(`${FIRMS}/1/2023-08-10`)).text(), "Invalid MAP_KEY.");
  mode = "ok";
  await net.fetch(`${FIRMS}/1/2023-08-10`);
  assert.equal(sent.length, 3); // neither bad answer was kept
  await net.fetch(`${FIRMS}/1/2023-08-10`);
  assert.equal(sent.length, 3); // the good one was

  // Simulated day = yesterday in real time: the day's data may still be arriving, so it is fetched again.
  const young = setup(t, { realNow: Date.parse("2023-08-11T12:00:00Z") });
  await young.net.fetch(`${FIRMS}/1/2023-08-10`);
  await young.net.fetch(`${FIRMS}/1/2023-08-10`);
  assert.equal(young.sent.length, 2);
});

test("fetch: a cached whole-history file serves only simulated days before it was fetched", async (t) => {
  const url = "https://noaadata.apps.nsidc.org/NOAA/G02135/south/daily/data/S_seaice_extent_daily_v4.0.csv";
  const { net, sent } = setup(t, { realNow: Date.parse("2024-01-01T00:00:00Z"), respond: () => new Response("rows", { status: 200 }) });
  await net.fetch(url);
  await net.fetch(url);
  assert.equal(sent.length, 1);
  pinClock("2024-06-01T23:59:59Z"); // later than the copy: it cannot hold those days
  await net.fetch(url);
  assert.equal(sent.length, 2);
});

test("fetch: the dashboard is never contacted; install/uninstall swap the global fetch", async (t) => {
  const { net, sent } = setup(t);
  const before = globalThis.fetch;
  net.install();
  t.after(() => net.uninstall());
  assert.equal((await fetch("http://127.0.0.1:4317/api/push", { method: "POST", body: "{}" })).status, 503);
  assert.equal(sent.length, 0);
  net.uninstall();
  assert.equal(globalThis.fetch, before);
});

// ---- CLI helpers ---------------------------------------------------------------------------

test("cli: cache directory and --max-calls parsing", () => {
  assert.equal(defaultCacheDir({ EARTHDECK_BACKTEST_CACHE: "/x/y" }), "/x/y");
  assert.equal(defaultCacheDir({ XDG_CACHE_HOME: "/c" }), join("/c", "earthdeck", "backtest"));
  assert.deepEqual(parseMaxCalls("firms=600,gfw=150"), { firms: 600, gfw: 150 });
  assert.deepEqual(parseMaxCalls(undefined), {});
  assert.throws(() => parseMaxCalls("firms=lots"), /expected provider=N/);
});
