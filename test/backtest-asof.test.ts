// Leakage guards, client by client: with the clock pinned to a past instant, no client may
// ask for — or hand back — anything dated after it, and a source that cannot answer for the
// past must say "not backtestable" instead of answering for today. All offline (mocked fetch).

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { asOf, asOfCaveat, asOfDay, drainAsOfNotes, NotBacktestable, NOT_BACKTESTABLE, nowMs, pinClock } from "../src/clock.js";
import { oisstLatestDate } from "../src/clients/erddap.js";
import { forestChange } from "../src/clients/forestchange.js";
import { landCoverMix, type GeeClient } from "../src/clients/gee.js";
import { integratedAlerts } from "../src/clients/gfw.js";
import { fetchCo2, fetchGistemp, fetchOni, fetchSeaIce, oniPublished } from "../src/clients/indicators.js";
import { reverseGeocode } from "../src/clients/geo.js";
import { industrialHeatNear } from "../src/clients/industry.js";
import { events, eventsAsOf, fires, firesOn, firmsDatasetFor, resetFirmsAvailability, type RawEvent } from "../src/clients/nasa.js";
import { airQuality, archiveDaily, riverDischarge } from "../src/clients/openmeteo.js";
import { fetchIndicator, owidStatistic } from "../src/clients/owid.js";
import { monitorDays, wsvLevel } from "../src/clients/monitors.js";
import { seasonalHistory } from "../src/clients/seasonal.js";
import { activeStorms, modelLow, stormTrack } from "../src/clients/storms.js";
import { emscQuakes, quakes } from "../src/clients/usgs.js";
import { flareRegistry, registryPublished } from "../src/clients/vnf.js";
import { pointsInAreas, resetWdpaMemory } from "../src/clients/wdpa.js";
import { forecastPoint } from "../src/clients/weather.js";
import { isoDate, nowIso } from "../src/util.js";
import { jsonResponse, mockFetch, textResponse } from "./helpers.js";

/** Pin the clock for one test; always unpinned afterwards. */
function pin(t: TestContext, iso: string): void {
  pinClock(iso);
  drainAsOfNotes();
  t.after(() => {
    pinClock(null);
    drainAsOfNotes();
  });
}

const notBacktestable = (source: string) => (err: unknown) => err instanceof NotBacktestable && err.source === source && err.message.startsWith(`${NOT_BACKTESTABLE}: `);

// ---- the clock ----------------------------------------------------------------------------

test("clock: unpinned is the real clock; pinned moves every date default", (t) => {
  assert.equal(asOf(), null);
  assert.ok(Math.abs(nowMs() - Date.now()) < 1000);
  pin(t, "2019-08-10T23:59:59Z");
  assert.equal(asOf(), "2019-08-10T23:59:59.000Z");
  assert.equal(asOfDay(), "2019-08-10");
  assert.equal(nowIso(), "2019-08-10T23:59:59.000Z");
  assert.equal(isoDate(0), "2019-08-10");
  assert.equal(isoDate(2), "2019-08-08");
  pinClock(null);
  assert.equal(asOf(), null);
  assert.equal(isoDate(0), new Date().toISOString().slice(0, 10));
});

test("clock: a bad instant is refused; caveats are recorded only while pinned", (t) => {
  assert.throws(() => pinClock("yesterday"), /not a date/);
  drainAsOfNotes();
  asOfCaveat("x", "ignored in production");
  assert.deepEqual(drainAsOfNotes(), []);
  pin(t, "2020-01-01T00:00:00Z");
  asOfCaveat("x", "limit");
  asOfCaveat("x", "limit"); // deduplicated
  new NotBacktestable("y", "cannot"); // recorded even if a caller swallows it
  assert.deepEqual(drainAsOfNotes(), [
    { source: "x", kind: "caveat", reason: "limit" },
    { source: "y", kind: "unavailable", reason: "cannot" },
  ]);
  assert.deepEqual(drainAsOfNotes(), []);
});

// ---- FIRMS --------------------------------------------------------------------------------

const AVAIL = ["data_id,min_date,max_date", "VIIRS_NOAA20_NRT,2026-10-01,2026-12-22", "VIIRS_NOAA20_SP,2018-04-01,2026-09-30", "VIIRS_NOAA21_SP,2023-03-01,2026-09-30"].join("\n");
const HEAD = "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight";
const row = (date: string, hhmm: string, frp = 30) => `-7.1,-55.5,340,0.5,0.5,${date},${hhmm},N20,VIIRS,n,2,290,${frp},N`;

test("firmsDatasetFor: the live feed where it reaches, else its archive twin, else nothing", () => {
  const table = new Map(AVAIL.split("\n").slice(1).map((l) => l.split(",")).map(([id, from, to]) => [id!, [from!, to!]] as [string, [string, string]]));
  assert.equal(firmsDatasetFor("VIIRS_NOAA20_NRT", "2026-11-05", table), "VIIRS_NOAA20_NRT");
  assert.equal(firmsDatasetFor("VIIRS_NOAA20_NRT", "2019-08-10", table), "VIIRS_NOAA20_SP");
  assert.equal(firmsDatasetFor("VIIRS_NOAA20_SP", "2019-08-10", table), "VIIRS_NOAA20_SP"); // an archive feed asked for by name
  assert.equal(firmsDatasetFor("VIIRS_NOAA20_NRT", "2017-08-10", table), null); // before the sensor
  assert.equal(firmsDatasetFor("VIIRS_NOAA21_NRT", "2022-09-20", table), null);
});

test("fires as of a past day: one dated archive request per day, nothing after the instant", async (t) => {
  pin(t, "2019-08-10T12:00:00Z");
  resetFirmsAvailability();
  t.after(resetFirmsAvailability);
  const mock = mockFetch((url) => {
    if (url.includes("/data_availability/")) return textResponse(AVAIL);
    const day = url.split("/").pop()!;
    // The archive answers for the whole day, including passes after the simulated noon.
    return textResponse([HEAD, row(day, "0430"), row(day, "1630")].join("\n"));
  });
  t.after(mock.restore);
  const out = await fires("KEY", [-56, -7.6, -55.2, -6.8], { dayRange: 2, source: "VIIRS_NOAA20_NRT" });
  const area = mock.calls.filter((c) => c.url.includes("/api/area/")).map((c) => c.url.split("/csv/KEY/")[1]);
  assert.deepEqual(area, ["VIIRS_NOAA20_SP/-56,-7.6,-55.2,-6.8/1/2019-08-09", "VIIRS_NOAA20_SP/-56,-7.6,-55.2,-6.8/1/2019-08-10"]);
  // 9 Aug: both passes; 10 Aug: only the 04:30 pass (16:30 is after the simulated instant).
  assert.deepEqual(out.map((f) => `${f.acqDate} ${f.acqTime}`), ["2019-08-09 0430", "2019-08-09 1630", "2019-08-10 0430"]);
  assert.ok(drainAsOfNotes().some((n) => n.source === "firms" && n.kind === "caveat" && /stands in/.test(n.reason)));
});

test("fires as of a past day: an explicit later date is cut at the simulated day; a sensor not yet flying returns nothing", async (t) => {
  pin(t, "2022-09-20T23:59:59Z");
  resetFirmsAvailability();
  t.after(resetFirmsAvailability);
  const mock = mockFetch((url) => (url.includes("/data_availability/") ? textResponse(AVAIL) : textResponse([HEAD, row(url.split("/").pop()!, "0100")].join("\n"))));
  t.after(mock.restore);
  const out = await fires("KEY", [47, 30.2, 47.6, 30.8], { dayRange: 5, date: "2022-09-19", source: "VIIRS_NOAA20_NRT" });
  assert.deepEqual(out.map((f) => f.acqDate), ["2022-09-19", "2022-09-20"]); // 21–23 Sep never asked for
  assert.equal(mock.calls.filter((c) => c.url.includes("/api/area/")).length, 2);
  const none = await fires("KEY", [47, 30.2, 47.6, 30.8], { dayRange: 2, source: "VIIRS_NOAA21_NRT" });
  assert.deepEqual(none, []);
  assert.equal(mock.calls.filter((c) => c.url.includes("/api/area/")).length, 2); // no request for NOAA-21
});

test("firesOn as of a past day (the rules' path): a satellite by name is served by its archive, day by day, cut at the instant", async (t) => {
  pin(t, "2019-08-10T12:00:00Z");
  resetFirmsAvailability();
  t.after(resetFirmsAvailability);
  const mock = mockFetch((url) => {
    if (url.includes("/data_availability/")) return textResponse(AVAIL);
    const day = url.split("/").pop()!;
    return textResponse([HEAD, row(day, "0430"), row(day, "1630")].join("\n"));
  });
  t.after(mock.restore);
  // Asked for 9–12 Aug: nothing after the simulated 10 Aug noon is requested or returned.
  const out = await firesOn("KEY", "VIIRS_NOAA20", [-56, -7.6, -55.2, -6.8], "2019-08-09", 4);
  const area = mock.calls.filter((c) => c.url.includes("/api/area/")).map((c) => c.url.split("/csv/KEY/")[1]);
  assert.deepEqual(area, ["VIIRS_NOAA20_SP/-56,-7.6,-55.2,-6.8/1/2019-08-09", "VIIRS_NOAA20_SP/-56,-7.6,-55.2,-6.8/1/2019-08-10"]);
  assert.deepEqual(out.fires.map((f) => `${f.acqDate} ${f.acqTime}`), ["2019-08-09 0430", "2019-08-09 1630", "2019-08-10 0430"]);
  assert.ok(drainAsOfNotes().some((n) => n.source === "firms" && n.kind === "caveat" && /stands in/.test(n.reason)));
});

test("fires unpinned: the production request is unchanged", async (t) => {
  const mock = mockFetch(() => textResponse(HEAD));
  t.after(mock.restore);
  await fires("KEY", [-56, -7.6, -55.2, -6.8], { dayRange: 2, source: "VIIRS_NOAA20_NRT" });
  assert.equal(mock.calls.length, 1);
  assert.ok(mock.calls[0]!.url.endsWith("/KEY/VIIRS_NOAA20_NRT/-56,-7.6,-55.2,-6.8/2"));
});

// ---- EONET --------------------------------------------------------------------------------

const RAW: RawEvent[] = [
  { id: "A", title: "seen before, closed later", closed: "2023-08-20T00:00:00Z", link: "", geometry: [{ date: "2023-08-08T10:00:00Z" }, { date: "2023-08-12T00:00:00Z" }] },
  { id: "B", title: "first seen after", closed: null, link: "", geometry: [{ date: "2023-08-11T00:00:00Z" }] },
  { id: "C", title: "already closed", closed: "2023-08-09T00:00:00Z", link: "", geometry: [{ date: "2023-08-01T00:00:00Z" }] },
];

test("eventsAsOf: later positions dropped, a later closing undone, unseen events gone", () => {
  const open = eventsAsOf(RAW, "2023-08-10T23:59:59Z", "open");
  assert.deepEqual(open.map((e) => e.id), ["A"]);
  assert.equal(open[0]!.closed, null);
  assert.equal(open[0]!.geometry!.length, 1);
  assert.deepEqual(eventsAsOf(RAW, "2023-08-10T23:59:59Z", "all").map((e) => e.id), ["A", "C"]);
  assert.deepEqual(eventsAsOf(RAW, "2023-08-10T23:59:59Z", "closed").map((e) => e.id), ["C"]);
});

test("events as of a past day: asks by start/end, never by `days` counted from today", async (t) => {
  pin(t, "2023-08-10T23:59:59Z");
  const mock = mockFetch(() => jsonResponse({ events: RAW }));
  t.after(mock.restore);
  const out = await events({ category: "wildfires", days: 14, bbox: [-157, 20, -156, 21] });
  const q = new URL(mock.calls[0]!.url).searchParams;
  assert.equal(q.get("start"), "2023-07-27");
  assert.equal(q.get("end"), "2023-08-10");
  assert.equal(q.get("status"), "all");
  assert.equal(q.has("days"), false);
  assert.deepEqual(out.map((e) => e.id), ["A"]);
});

// ---- Global Forest Watch -------------------------------------------------------------------

test("forest alerts as of a past day: the SQL is bounded at the simulated day", async (t) => {
  pin(t, "2025-07-15T23:59:59Z");
  const mock = mockFetch(() => jsonResponse({ data: [] }));
  t.after(mock.restore);
  await integratedAlerts("KEY", [-52.4, -6.9, -51.9, -6.4], "2025-04-16", "high"); // "up to the latest alert"
  await integratedAlerts("KEY", [-52.4, -6.9, -51.9, -6.4], "2025-04-16", "high", "2025-12-01"); // asks past the day
  await integratedAlerts("KEY", [-52.4, -6.9, -51.9, -6.4], "2025-04-16", "high", "2025-06-30"); // an earlier end is kept
  const bounds = mock.calls.map((c) => /<= '(\d{4}-\d{2}-\d{2})'/.exec(c.body ?? "")?.[1]);
  assert.deepEqual(bounds, ["2025-07-15", "2025-07-15", "2025-07-15", "2025-07-15", "2025-06-30", "2025-06-30"]);
});

// ---- annual and whole-history files ---------------------------------------------------------

test("flare registry: refused before it existed, and nothing is read or fetched", async (t) => {
  assert.equal(registryPublished([{ name: "2023_flare_summary_v20240314_npp.kml" }]), "2026-10-01"); // the site catalogue is the newest part
  assert.equal(registryPublished([{ name: "2026_flare_summary_v20270801_j01.kml" }]), "2027-08-01");
  pin(t, "2022-09-20T23:59:59Z");
  const mock = mockFetch(() => textResponse("<kml/>"));
  t.after(mock.restore);
  await assert.rejects(flareRegistry(), notBacktestable("eog-flare-registry"));
  assert.equal(mock.calls.length, 0);
});

// ---- reference layers: protected-area boundaries, the map, place names ---------------------

test("protected areas as of a past day: today's boundaries, said so; the request is the production one", async (t) => {
  const square = { type: "Polygon" as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
  const mock = mockFetch((url) => (url.endsWith("/query") ? jsonResponse({ features: [{ properties: { site_id: 1, name: "Old Forest", desig_eng: "National Forest" }, geometry: square }] }) : jsonResponse({ copyrightText: "[October 2026]" })));
  t.after(mock.restore);
  t.after(resetWdpaMemory);
  const q = { points: [[0.5, 0.5]] as [number, number][], boxes: [[0, 0, 1, 1]] as [number, number, number, number][] };
  const live = await pointsInAreas(q);
  assert.equal(drainAsOfNotes().length, 0);

  pin(t, "2019-08-10T23:59:59Z");
  const then = await pointsInAreas(q);
  assert.deepEqual(then.areas, live.areas);
  const [a, b] = mock.calls.filter((c) => c.url.endsWith("/query"));
  assert.equal(b!.body, a!.body);
  assert.ok(drainAsOfNotes().some((n) => n.source === "wdpa" && n.kind === "caveat" && /today's/.test(n.reason)));
});

test("mapped industry as of a past day: Overpass is asked for the map of that instant; place names carry a caveat", async (t) => {
  const mock = mockFetch((url) => (url.includes("nominatim") ? jsonResponse({ address: { country: "Iraq", country_code: "iq" } }) : jsonResponse({ elements: [] })));
  t.after(mock.restore);
  const data = () => new URLSearchParams(mock.calls.at(-1)!.body!).get("data")!;
  await industrialHeatNear(30.5, 47.3, 2);
  assert.doesNotMatch(data(), /\[date:/);

  pin(t, "2022-09-20T23:59:59Z");
  await industrialHeatNear(30.5, 47.3, 2);
  assert.match(data(), /^\[out:json\]\[date:"2022-09-20T23:59:59(\.000)?Z"\]\[timeout:25\];/);
  await reverseGeocode(30.5, 47.3);
  assert.ok(drainAsOfNotes().some((n) => n.source === "nominatim" && n.kind === "caveat"));
});

const ONI = [" SEAS  YR   TOTAL   ANOM", "  OND 2022  25.80  -0.90", "  NDJ 2022  25.70  -0.80", "  DJF 2023  25.90  -0.70", "  JFM 2023  26.50  -0.40"].join("\n");

test("ONI: a season is known from the 10th of the month after it ends", async (t) => {
  assert.equal(oniPublished({ season: "NDJ", year: 2022 }), "2023-02-10"); // Nov 2022 – Jan 2023
  assert.equal(oniPublished({ season: "DJF", year: 2023 }), "2023-03-10");
  assert.equal(oniPublished({ season: "OND", year: 2022 }), "2023-01-10");
  const mock = mockFetch(() => textResponse(ONI));
  t.after(mock.restore);
  assert.equal((await fetchOni()).length, 4); // production: the whole file
  pin(t, "2023-02-15T23:59:59Z");
  assert.deepEqual((await fetchOni()).map((r) => `${r.season} ${r.year}`), ["OND 2022", "NDJ 2022"]);
});

test("CO₂ and GISTEMP: months and years that had not ended are dropped", async (t) => {
  const co2 = ["# c", " 2023    1   2023.0417      419.47      419.14     31    0.40    0.14", " 2023    2   2023.1250      420.41      419.56     25    0.62    0.24", " 2023    3   2023.2083      421.00      419.74     31    0.74    0.25"].join("\n");
  const giss = ["Land-Ocean: Global Means", "Year,Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec,J-D,D-N,DJF,MAM,JJA,SON", "2022,.91,.89,1.05,.83,.84,.92,.94,.95,.89,.96,.73,.80,.89,.89,.89,.91,.94,.86", "2023,.87,.97,1.20,1.00,.94,1.08,1.19,1.19,1.48,1.34,1.42,1.37,1.17,1.12,.88,1.05,1.15,1.41"].join("\n");
  const mock = mockFetch((url) => textResponse(url.includes("gml.noaa.gov") ? co2 : giss));
  t.after(mock.restore);
  pin(t, "2023-03-15T23:59:59Z");
  assert.deepEqual((await fetchCo2()).map((r) => r.month), [1, 2]);
  const g = await fetchGistemp();
  assert.equal(g.monthly[g.monthly.length - 1]!.t, "2023-02");
  assert.deepEqual(g.annual.map((p) => p.t), ["2022"]); // 2023's annual mean did not exist yet
});

test("sea ice: only days before the simulated day (a day's extent is out the next day)", async (t) => {
  const csv = ["Year, Month, Day,     Extent,    Missing, Source Data", "YYYY,    MM,  DD, 10^6 sq km, 10^6 sq km, Source data product web sites", "2023,    02,  12,      1.950,      0.000, ['a']", "2023,    02,  13,      1.910,      0.000, ['a']", "2023,    02,  14,      1.900,      0.000, ['a']"].join("\n");
  const mock = mockFetch(() => textResponse(csv));
  t.after(mock.restore);
  assert.equal((await fetchSeaIce("south")).length, 3);
  pin(t, "2023-02-13T23:59:59Z");
  assert.deepEqual((await fetchSeaIce("south")).map((p) => p.t), ["2023-02-12"]);
});

test("OISST: 'latest day' is the day before the simulated one, with no probe of the live dataset", async (t) => {
  pin(t, "2023-07-01T23:59:59Z");
  const mock = mockFetch(() => jsonResponse({}));
  t.after(mock.restore);
  assert.equal(await oisstLatestDate(), "2023-06-30");
  assert.equal(mock.calls.length, 0);
});

// ---- Open-Meteo, USGS -----------------------------------------------------------------------

const OM = (key: "daily" | "hourly", times: string[], vars: string[]) => ({ [key]: Object.fromEntries([["time", times], ...vars.map((v) => [v, times.map(() => 1)])]), [`${key}_units`]: {} });

test("Open-Meteo archive and flood: the end date is clamped to the simulated day", async (t) => {
  pin(t, "2022-08-25T23:59:59Z");
  const mock = mockFetch(() => jsonResponse(OM("daily", ["2022-08-25"], ["river_discharge", "temperature_2m_max"])));
  t.after(mock.restore);
  await riverDischarge(27.68, 68.85, "2012-08-27", "2026-12-22");
  await archiveDaily(27.68, 68.85, ["temperature_2m_max"], "2022-08-01", "2022-09-30");
  await archiveDaily(27.68, 68.85, ["temperature_2m_max"], "2022-08-01", "2022-08-10"); // an earlier end is kept
  assert.deepEqual(mock.calls.map((c) => new URL(c.url).searchParams.get("end_date")), ["2022-08-25", "2022-08-25", "2022-08-10"]);
});

test("air quality as of a past day: dated window, no forecast day, later hours dropped; refused before the archive begins", async (t) => {
  pin(t, "2023-06-07T12:00:00Z");
  const times = ["2023-06-07T11:00", "2023-06-07T12:00", "2023-06-07T13:00", "2023-06-07T23:00"];
  const mock = mockFetch(() => jsonResponse(OM("hourly", times, ["pm2_5", "pm10", "ozone", "nitrogen_dioxide", "us_aqi"])));
  t.after(mock.restore);
  const r = await airQuality(40.7, -74, 2);
  const q = new URL(mock.calls[0]!.url).searchParams;
  assert.equal(q.get("start_date"), "2023-06-05");
  assert.equal(q.get("end_date"), "2023-06-07");
  assert.equal(q.has("past_days") || q.has("forecast_days"), false);
  assert.deepEqual(r.series.pm2_5!.map((p) => p.t), ["2023-06-07T11:00", "2023-06-07T12:00"]);
  pinClock("2019-11-11T23:59:59Z");
  await assert.rejects(airQuality(-33.8, 151.2, 2), notBacktestable("cams-air-quality"));
  assert.equal(mock.calls.length, 1);
});

test("quakes as of a past day: endtime is the simulated instant unless an earlier end is given", async (t) => {
  pin(t, "2023-02-06T12:00:00Z");
  const mock = mockFetch(() => jsonResponse({ features: [] }));
  t.after(mock.restore);
  await quakes({ start: "2023-01-30" });
  await quakes({ start: "2023-01-30", end: "2023-03-01" });
  await quakes({ start: "2023-01-30", end: "2023-02-01" });
  assert.deepEqual(mock.calls.map((c) => new URL(c.url).searchParams.get("endtime")), ["2023-02-06T12:00:00.000Z", "2023-02-06T12:00:00.000Z", "2023-02-01"]);
});

test("EMSC quakes as of a past day: `end` is the simulated instant unless an earlier end is given", async (t) => {
  pin(t, "2023-02-06T12:00:00Z");
  const mock = mockFetch(() => jsonResponse({ features: [] }));
  t.after(mock.restore);
  await emscQuakes({ start: "2023-01-30" });
  await emscQuakes({ start: "2023-01-30", end: "2023-03-01" });
  await emscQuakes({ start: "2023-01-30", end: "2023-02-01" });
  assert.deepEqual(mock.calls.map((c) => new URL(c.url).searchParams.get("end")), ["2023-02-06T12:00:00Z", "2023-02-06T12:00:00Z", "2023-02-01"]);
});

// ---- seasonal history, ground monitors, storm tracks ------------------------------------------

test("seasonal history as of a past day: every request ends at the last day that was out, and no 'latest' is asked", async (t) => {
  pin(t, "2023-07-10T23:59:59Z");
  const grid = (url: string) => {
    const [from, to] = [...decodeURIComponent(url).matchAll(/\((\d{4}-\d{2}-\d{2})\)/g)].map((m) => m[1]!);
    const rows: unknown[] = [];
    for (let ms = Date.parse(from!); ms <= Date.parse(to!); ms += 86_400_000) rows.push([new Date(ms).toISOString(), 24.6, -81.1, 30]);
    return jsonResponse({ table: { columnNames: ["time", "latitude", "longitude", "CRW_SST"], rows } });
  };
  const mock = mockFetch((url) => (url.includes("open-meteo") ? jsonResponse(OM("daily", ["2023-07-10"], ["river_discharge", "temperature_2m_max"])) : grid(url)));
  t.after(mock.restore);

  const sst = await seasonalHistory({ dataset: "crw-sst", lat: 24.6, lon: -81.1, end: "2023-07-10", recentDays: 14, years: 2, halfDays: 8 });
  assert.equal(sst.recent.at(-1)?.t, "2023-07-08", "Coral Reef Watch is two days behind");
  assert.equal(sst.recent.length, 12, "the start of the recent period stays where it was asked");
  assert.ok(mock.calls.every((c) => !decodeURIComponent(c.url).includes("(last)")));

  mock.calls.length = 0;
  await seasonalHistory({ dataset: "glofas-discharge", lat: 27.68, lon: 68.85, end: "2026-12-22", recentDays: 7, years: 1, halfDays: 15 });
  await seasonalHistory({ dataset: "era5-tmax", lat: 27.68, lon: 68.85, end: "2023-07-10", recentDays: 14, years: 1, halfDays: 7 });
  const ends = mock.calls.map((c) => new URL(c.url).searchParams.get("end_date")!);
  assert.ok(ends.every((d) => d <= "2023-07-10"), ends.join());
  assert.ok(ends.includes("2023-07-04"), "ERA5 is six days behind");
  assert.ok(drainAsOfNotes().some((n) => n.source === "crw-sst" && n.kind === "caveat"));

  pinClock("2019-11-11T23:59:59Z");
  await assert.rejects(seasonalHistory({ dataset: "cams-pm25", lat: 1, lon: 1, end: "2019-11-11", recentDays: 3, years: 1, halfDays: 7 }), notBacktestable("cams-air-quality"));
});

test("ground monitors as of a past day: no station-day younger than the archive's delay", async (t) => {
  pin(t, "2023-08-10T23:59:59Z");
  const mock = mockFetch(() => new Response("", { status: 404 }));
  t.after(mock.restore);
  await monitorDays([17], "2023-08-05", "2023-08-10").catch(() => null);
  assert.deepEqual(mock.calls.map((c) => /-(\d{8})\.csv/.exec(c.url)![1]).sort(), ["20230805", "20230806"]);
});

test("storm track as of a past day: later positions and a later end are not known", async (t) => {
  const event = { id: "EONET_1", title: "Hurricane Dora", closed: "2023-08-22T00:00:00Z", geometry: ["2023-08-06", "2023-08-08", "2023-08-12"].map((d) => ({ date: `${d}T00:00:00Z`, magnitudeValue: 110, magnitudeUnit: "kts", type: "Point", coordinates: [-150, 12] })) };
  const mock = mockFetch(() => jsonResponse({ events: [event] }));
  t.after(mock.restore);
  const q = { name: "Dora", near: { lat: 12, lon: -150, t: "2023-08-08T00:00:00Z" }, from: "2023-08-01", to: "2023-08-20" };
  const whole = JSON.stringify(await stormTrack(q));
  assert.match(whole, /2023-08-12/);
  pin(t, "2023-08-08T23:59:59Z");
  const then = JSON.stringify(await stormTrack(q));
  assert.match(then, /2023-08-08/);
  assert.doesNotMatch(then, /2023-08-12|2023-08-22/);
  assert.equal(new URL(mock.calls.at(-1)!.url).searchParams.get("end"), "2023-08-08");
});

// ---- sources that cannot answer for the past ---------------------------------------------------

test("forecast, active storms, river levels and OWID say 'not backtestable' and send nothing", async (t) => {
  pin(t, "2023-08-08T23:59:59Z");
  const mock = mockFetch(() => jsonResponse({}));
  t.after(mock.restore);
  await assert.rejects(forecastPoint(20.9, -156.7), notBacktestable("open-meteo-forecast"));
  await assert.rejects(activeStorms("2023-08-08"), notBacktestable("nhc-gdacs-storms"));
  await assert.rejects(fetchIndicator({ slug: "x", entity: "World", column: "c" } as unknown as Parameters<typeof fetchIndicator>[0]), notBacktestable("owid"));
  await assert.rejects(owidStatistic({ slug: "x", entity: "World", column: "c" } as unknown as Parameters<typeof owidStatistic>[0]), notBacktestable("owid"));
  await assert.rejects(modelLow(20.9, -156.7, "2023-08-08T12:00:00Z"), notBacktestable("open-meteo-forecast"));
  await assert.rejects(wsvLevel("DUISBURG-RUHRORT"), notBacktestable("wsv-pegelonline"));
  assert.equal(mock.calls.length, 0);
  assert.deepEqual([...new Set(drainAsOfNotes().map((n) => `${n.kind} ${n.source}`))].sort(), ["unavailable nhc-gdacs-storms", "unavailable open-meteo-forecast", "unavailable owid", "unavailable wsv-pegelonline"]);
});

// ---- Earth Engine ---------------------------------------------------------------------------

/** An Earth Engine client that records the expressions it is asked to compute. */
function fakeGee(answer: unknown): { client: GeeClient; bodies: string[] } {
  const bodies: string[] = [];
  const client = { computeValue: async (expr: unknown) => (bodies.push(JSON.stringify(expr)), answer) } as unknown as GeeClient;
  return { client, bodies };
}

test("land cover as of a past day: a map not yet published is refused; Dynamic World ends at the simulated day", async (t) => {
  pin(t, "2022-05-01T23:59:59Z");
  const { client, bodies } = fakeGee({});
  await assert.rejects(landCoverMix([-52.4, -6.9, -51.9, -6.4], "worldcover", {}, client), notBacktestable("gee-worldcover"));
  await assert.rejects(landCoverMix([-52.4, -6.9, -51.9, -6.4], "mapbiomas", { year: 2023 }, client), notBacktestable("gee-mapbiomas"));
  assert.equal(bodies.length, 0);
  await landCoverMix([-52.4, -6.9, -51.9, -6.4], "dynamic-world", { dateFrom: "2022-03-01", dateTo: "2022-12-31" }, client).catch(() => undefined); // the fake answer has no histogram
  assert.equal(bodies.length, 1);
  const dates = [...bodies[0]!.matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0]);
  assert.ok(dates.length > 0 && dates.every((d) => d <= "2022-05-02"), `dates in the request: ${dates.join(", ")}`); // filterDate ends exclusive
});

test("forest change as of a past day: no scene from after the simulated day", async (t) => {
  pin(t, "2025-08-10T23:59:59Z");
  const { client, bodies } = fakeGee({ type: "FeatureCollection", features: [] });
  const r = await forestChange([-52.4, -6.9, -51.9, -6.4], { dateFrom: "2025-04-20", dateTo: "2025-07-19", asOf: "2026-12-22" }, client);
  assert.equal(r.after.to <= "2025-08-10", true, `after window ends ${r.after.to}`);
  const dates = bodies.flatMap((b) => [...b.matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0]));
  assert.ok(dates.every((d) => d <= "2025-08-11"), `dates in the requests: ${[...new Set(dates)].join(", ")}`);
  assert.ok(drainAsOfNotes().some((n) => n.source === "gee-forest-change" && n.kind === "caveat"));
});
