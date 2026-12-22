// weather: Open-Meteo forecast + ERA5 normals (weather_now), NHC/CPHC + GDACS storms with
// forecast cones (storms), both fetch-mocked against fixtures recorded live on 2026-09-27; the
// cone/bbox geometry; and weather_extreme@2.0 (heat, cyclone, rain) through the kernel.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activeStorms, coneIntersectsBBox, gdacsStormName, matchEonet, nhcValidTime, pickTrack, saffirSimpson, type ConeGeometry } from "../src/clients/storms.js";
import { parseCpcCsv } from "../src/clients/seasonal.js";
import { clearNormalsCache, shiftYears, weatherReport } from "../src/clients/weather.js";
import type { Finding } from "../src/ledger/schema.js";
import { Ledger } from "../src/ledger/store.js";
import { Journal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { RULES, ToolError, type ToolCall } from "../src/watch/rules/index.js";
import { stormNoun } from "../src/watch/rules/weatherExtreme.js";
import { loadWatchlists, parseWatchlist } from "../src/watch/watchlist.js";
import type { BBox } from "../src/types.js";
import { windArrows, windGrid } from "../web/src/layers/windMath.js";
import { jsonResponse, mockFetch } from "./helpers.js";

const fixture = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8")) as Record<string, unknown>;

// ---- weather_now client -----------------------------------------------------------------

test("weatherReport: forecast days classified by local date, ERA5 normals + anomalies, ERA5-only recent days", async (t) => {
  clearNormalsCache();
  const forecast = fixture("openmeteo-forecast-delhi-2026-09-27.json");
  const recent = fixture("openmeteo-era5-delhi-2026-09-20.json");
  const year = fixture("openmeteo-era5-delhi-1991-window.json");
  const fm = mockFetch((url) => {
    if (url.startsWith("https://api.open-meteo.com/v1/forecast")) return jsonResponse(forecast);
    if (url.includes("start_date=2026-")) return jsonResponse(recent);
    return jsonResponse(year); // every climatology year answers with the recorded 1991 window
  });
  t.after(fm.restore);

  const r = await weatherReport(28.61, 77.21);
  assert.equal(r.today, "2026-09-27");
  assert.equal(r.days.length, 14);
  assert.deepEqual([...new Set(r.days.map((d) => d.kind))], ["past", "today", "forecast"]);
  assert.equal(r.days.filter((d) => d.kind === "past").length, 7);

  // 30 one-per-year climatology windows, ERA5 only (no forecast back-fill), each ≤ 3 weeks.
  const clim = fm.calls.filter((c) => c.url.includes("archive-api") && !c.url.includes("start_date=2026-"));
  assert.equal(clim.length, 30);
  assert.ok(clim.every((c) => c.url.includes("models=era5")));
  assert.ok(clim.some((c) => c.url.includes("start_date=1991-09-17&end_date=1991-10-06")));
  assert.ok(clim.some((c) => c.url.includes("start_date=2020-09-17&end_date=2020-10-06")));

  // Normal for day i = mean of the recorded window's values i..i+6 (identical across the mocked years).
  const tmax = (year.daily as { temperature_2m_max: number[] }).temperature_2m_max;
  const expectNormal = (i: number) => Math.round((tmax.slice(i, i + 7).reduce((a, b) => a + b, 0) / 7) * 10) / 10;
  const today = r.days[7]!;
  assert.equal(today.date, "2026-09-27");
  assert.equal(today.tmaxNormalC, expectNormal(7));
  assert.equal(today.tmaxAnomalyC, Math.round((today.tmaxC! - expectNormal(7)) * 10) / 10);
  assert.equal(r.normals.available, true);

  // ERA5's own reading of the elapsed days keeps its ~6-day latency as nulls.
  assert.equal(r.era5.length, 7);
  assert.equal(r.era5[0]!.tmaxC, 33.7);
  assert.equal(r.era5[6]!.tmaxC, null);
  assert.match(r.provenance.disclaimer, /not station observations/);
});

test("weatherReport: a normals failure degrades to null anomalies with the reason, never an error", async (t) => {
  clearNormalsCache();
  const forecast = fixture("openmeteo-forecast-delhi-2026-09-27.json");
  const fm = mockFetch((url) =>
    url.startsWith("https://api.open-meteo.com/") ? jsonResponse(forecast) : jsonResponse({ error: true, reason: "boom" }, { status: 400 }),
  );
  t.after(fm.restore);
  const r = await weatherReport(28.61, 77.21);
  assert.equal(r.normals.available, false);
  assert.match(r.normals.error ?? "", /boom/);
  assert.ok(r.days.every((d) => d.tmaxAnomalyC === null));
  assert.deepEqual(r.era5, []);
});

test("shiftYears keeps the calendar day and rolls Feb 29 forward", () => {
  assert.equal(shiftYears("2026-09-17", -35), "1991-09-17");
  assert.equal(shiftYears("2024-02-29", -1), "2023-03-01");
});

// ---- storms client ----------------------------------------------------------------------

test("saffirSimpson + storm nouns", () => {
  assert.deepEqual([63, 64, 82, 83, 95, 96, 112, 113, 136, 137].map(saffirSimpson), [0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
  assert.equal(saffirSimpson(null), null);
  assert.equal(stormNoun({ basin: "EP", position: null, category: 3, classification: "HU" }), "Hurricane");
  assert.equal(stormNoun({ basin: "global", position: { lat: 18, lon: 125 }, category: 2, classification: "" }), "Typhoon");
  assert.equal(stormNoun({ basin: "global", position: { lat: -18, lon: 40 }, category: 2, classification: "" }), "Cyclone");
  assert.equal(stormNoun({ basin: "global", position: { lat: 18, lon: 88 }, category: 0, classification: "Tropical Storm" }), "Tropical storm");
  assert.equal(gdacsStormName("SURIGAE-26"), "Surigae");
});

test("coneIntersectsBBox: vertex inside, box inside cone, crossing edges, disjoint", () => {
  const cone: ConeGeometry = { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };
  assert.equal(coneIntersectsBBox(cone, [9, 9, 20, 20]), true, "cone vertex in box");
  assert.equal(coneIntersectsBBox(cone, [2, 2, 3, 3]), true, "box inside cone");
  assert.equal(coneIntersectsBBox(cone, [-5, 4, 15, 6]), true, "edges cross, no vertex inside either");
  assert.equal(coneIntersectsBBox(cone, [11, 11, 12, 12]), false);
  const multi: ConeGeometry = { type: "MultiPolygon", coordinates: [[[[20, 20], [21, 20], [21, 21], [20, 20]]], cone.coordinates] };
  assert.equal(coneIntersectsBBox(multi, [2, 2, 3, 3]), true);
});

test("nhcValidTime anchors DD/HHMM on the advisory month and rolls over month end", () => {
  assert.equal(nhcValidTime("28/1200", "2026-09-27T03:00:00.000Z"), "2026-09-28T12:00:00Z");
  assert.equal(nhcValidTime("01/0000", "2026-09-29T21:00:00.000Z"), "2026-10-01T00:00:00Z");
  assert.equal(nhcValidTime("bad", "2026-09-27T03:00:00.000Z"), null);
});

function mockStormFeeds() {
  const gdacsGeom = fixture("gdacs-geometry-one-26.json");
  return mockFetch((url) => {
    if (url === "https://www.nhc.noaa.gov/CurrentStorms.json") return jsonResponse(fixture("nhc-currentstorms-2026-09-27.json"));
    if (url.includes("/MapServer/5/query")) return jsonResponse(fixture("nhc-gis-points-2026-09-27.json"));
    if (url.includes("/MapServer/7/query")) return jsonResponse(fixture("nhc-gis-cone-2026-09-27.json"));
    if (url.includes("geteventlist")) return jsonResponse(fixture("gdacs-tc-list-2026-09-27.json"));
    if (url.includes("getgeometry") && url.includes("eventid=1001326")) return jsonResponse(gdacsGeom);
    if (url.includes("getgeometry")) return new Response("nope", { status: 404 });
    return new Response("{}", { status: 200 }); // dashboard push
  });
}

test("activeStorms: NHC storms with tracks + cones, GDACS for the rest (deduped), geometry failures degrade", async (t) => {
  const fm = mockStormFeeds();
  t.after(fm.restore);
  const { storms, sources } = await activeStorms("2026-09-27");
  assert.deepEqual(sources, { nhc: "ok", gdacs: "ok" });
  assert.deepEqual(storms.map((s) => s.name), ["Fay", "Odalys", "Polo", "Nolo", "Surigae", "Gonzalo", "One"], "NHC first; GDACS dupes of NHC storms and non-current Dujuan dropped");

  const polo = storms.find((s) => s.name === "Polo")!;
  assert.equal(polo.source, "noaa-nhc");
  assert.equal(polo.basin, "EP");
  assert.equal(polo.maxWindKt, 105);
  assert.equal(polo.category, 3);
  assert.equal(polo.track.length, 7);
  assert.deepEqual(polo.track.map((p) => p.maxWindKt), [105, 100, 95, 90, 80, 65, 30]);
  assert.equal(polo.track[1]!.t, "2026-09-27T12:00:00Z");
  assert.equal(polo.cone?.type, "Polygon");
  assert.ok(polo.bbox && polo.bbox[0] < -110 && polo.bbox[3] > 25);
  // The GIS query asks the server to generalize the cone.
  assert.ok(fm.calls.some((c) => c.url.includes("/MapServer/7/query") && c.url.includes("maxAllowableOffset=0.05")));

  const one = storms.find((s) => s.name === "One")!; // Bay of Bengal — outside NHC's basins
  assert.equal(one.source, "gdacs");
  assert.equal(one.maxWindKt, 45);
  assert.equal(one.category, 0);
  assert.ok(one.cone, "Poly_Cones → cone");
  assert.ok(one.track.length >= 2);
  assert.equal(storms.find((s) => s.name === "Surigae")!.cone, null, "geometry 404 → no cone, storm kept");
});

test("activeStorms: one feed down → the other still answers; both down → error", async (t) => {
  const fm = mockFetch((url) => (url.includes("gdacs") ? jsonResponse(fixture("gdacs-tc-list-2026-09-27.json")) : new Response("down", { status: 503 })));
  t.after(fm.restore);
  const r = await activeStorms("2026-09-27");
  assert.match(r.sources.nhc, /503/);
  assert.ok(r.storms.length >= 4 && r.storms.every((s) => s.source === "gdacs"));
  fm.restore();
  const fm2 = mockFetch(() => new Response("down", { status: 503 }));
  t.after(fm2.restore);
  await assert.rejects(activeStorms("2026-09-27"), /both storm feeds failed/);
});

test("matchEonet: by storm name first, else nearest open event within 500 km", () => {
  const eonet = (fixture("eonet-severe-storms-2026-09-27.json").events as Array<{ id: string; title: string; geometry: Array<{ coordinates: [number, number] }> }>).map((e) => ({
    id: e.id,
    title: e.title,
    coordinates: e.geometry[e.geometry.length - 1]!.coordinates,
  }));
  assert.equal(matchEonet({ name: "Polo", position: null }, eonet)?.id, "EONET_24721");
  assert.equal(matchEonet({ name: "Zzz", position: { lat: 18.2, lon: 83.9 } }, eonet)?.id, "EONET_24785", "TC 01B by proximity");
  assert.equal(matchEonet({ name: "Zzz", position: { lat: -40, lon: 0 } }, eonet), null);
});

// ---- weather_extreme@2.0 through the kernel ----------------------------------------------

const NOW = "2026-09-27T09:00:00Z";
const delhi = { id: "in-delhi", name: "Delhi, India", bbox: [77.06, 28.46, 77.36, 28.76] as BBox, rules: [{ name: "weather_extreme", params: { hazards: ["heat", "rain"], absC: 44, anomalyC: 7, minDays: 2, mm: 100 } }] };
const baja = { id: "mx-baja", name: "Baja California Sur", bbox: [-112.5, 22.8, -109.4, 24.5] as BBox, rules: [{ name: "weather_extreme", params: { hazards: ["cyclone"], minCategory: 1 } }] };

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
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-weather-"));
  return { ledger: Ledger.open(dir), journal: new Journal(join(dir, "watch")) };
}

const ctxCommon = { enso: () => ({ phase: "Neutral", latest: { oni: 0.1 } }), events: () => ({ events: [] }) };

/** Tool answers recorded live on 2026-12-22 for past dates: the audit's own cases, replayed. */
const recorded = fixture("weather-extreme-cases-2026-12-22.json") as unknown as Record<string, { tool: string; args: Record<string, unknown>; out: unknown }[]>;
function replay(name: string) {
  const answer = (tool: string) => (args: Record<string, unknown>) => {
    const hit = recorded[name]!.find((x) => x.tool === tool && JSON.stringify(x.args) === JSON.stringify(args));
    if (!hit) throw new ToolError(tool, `not recorded: ${JSON.stringify(args)}`);
    return hit.out;
  };
  return fakeCall({ ...ctxCommon, seasonal_history: answer("seasonal_history"), storm_track: answer("storm_track"), model_low: answer("model_low") });
}
const [weatherList] = loadWatchlists(new URL("../watchlists/weather.json", import.meta.url).pathname);
const only = (id: string) => ({ ...weatherList!, aois: weatherList!.aois.filter((a) => a.id === id) });

test("weather_extreme heat: a real heatwave opens on station data and waits for ERA5 on the same days", async (t) => {
  const fm = mockFetch(() => new Response("{}", { status: 200 }));
  t.after(fm.restore);
  const s = setup();
  const { call, calls } = replay("bd-dhaka_2026-10-27");
  const run = (now: string) => sweep({ watchlists: [only("bd-dhaka")], rules: RULES, ledger: s.ledger, journal: s.journal, call, now, hasKey: () => true });
  const r1 = await run("2026-10-28T12:00:00.000Z");
  assert.deepEqual([r1.created.length, r1.confirmed.length], [1, 0], "one source is not enough");
  const id = r1.created[0]!;
  assert.equal(s.ledger.get(id)!.title, "Heatwave in Dhaka, Bangladesh: 37.1 °C, 5.1 °C above normal, second day");
  const e = s.ledger.get(id)!.evidence[0]!;
  assert.equal(e.source, "noaa-cpc-stations");
  assert.match(String(e.method.params?.recentUrl), /psl\.noaa\.gov.+tmax\.2026\.nc/, "the exact query is stored");
  assert.match(String(e.method.params?.historyUrl), /tmax\.2025\.nc/);
  assert.ok(calls.every((c) => c.tool !== "weather_now"));

  const r2 = await run("2026-11-07T12:00:00.000Z");
  assert.deepEqual(r2.confirmed, [id]);
  const f = s.ledger.get(id)!;
  assert.equal(f.confirmed?.independence, "provider");
  assert.equal(f.confirmed?.signal.source, "ecmwf-era5");
  assert.ok(Math.abs(Date.parse(f.confirmed!.signal.datetime) - Date.parse(f.observedAt)) <= 2 * 86_400_000, "same event, not a later hot day");
  assert.equal(s.ledger.verify().ok, true);
});

test("weather_extreme heat: the audit's false heatwaves stay quiet", async () => {
  const rule = RULES.get("weather_extreme")!;
  for (const [id, day] of [["ph-manila", "2026-12-20"], ["kw-kuwait-city", "2026-10-07"], ["id-jakarta", "2026-10-17"]] as const) {
    const aoi = only(id).aois[0]!;
    const now = new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString();
    assert.equal(await rule.detect({ aoi, params: aoi.rules[0]!.params, now, since: null, call: replay(`${id}_${day}`).call }), null, id);
  }
});

/** seasonal_history from two functions of the date: this year's value and earlier years'. */
function seasonalFrom(value: (dataset: string, t: string, past: boolean) => number | null) {
  return (a: Record<string, unknown>) => {
    const end = String(a.end);
    const q = { recentDays: Number(a.recentDays), years: Number(a.years), half: Number(a.halfDays) };
    const day = (from: string, n: number) => new Date(Date.parse(`${from}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const recent = Array.from({ length: q.recentDays }, (_, i) => day(end, i - q.recentDays + 1)).map((t) => ({ t, v: value(String(a.dataset), t, false) }));
    const history = Array.from({ length: q.years }, (_, y) => {
      const e = `${Number(end.slice(0, 4)) - q.years + y}${end.slice(4)}`;
      return Array.from({ length: q.recentDays + 2 * q.half }, (_, i) => day(e, i - q.recentDays + 1 - q.half)).map((t) => ({ t, v: value(String(a.dataset), t, true) }));
    }).flat();
    return { dataset: a.dataset, source: "test", unit: "", recent, history, recentUrl: "https://example.org/recent", historyUrls: ["https://example.org/past"] };
  };
}

const cityCtx = (params: Record<string, unknown>, call: ToolCall, now: string) => {
  const aoi = parseWatchlist({ version: 1, name: "t", aois: [{ ...delhi, rules: [{ name: "weather_extreme", params }] }] }).aois[0]!;
  return { aoi, params, now, since: null, call };
};

test("weather_extreme heat: hot for the season but not for the place, one day only, or no ERA5 agreement → no case or no confirmation", async () => {
  const rule = RULES.get("weather_extreme")!;
  const now = "2026-09-27T09:00:00Z";
  const params = { hazards: ["heat"], hotC: 40 };
  const detect = (hot: number, from: string) =>
    rule.detect(cityCtx(params, fakeCall({ seasonal_history: seasonalFrom((_d, t, past) => (past ? 36 : t >= from ? hot : 35)) }).call, now));
  assert.equal(await detect(39, "2026-09-25"), null, "a season record below the place's hot-day line");
  assert.equal(await detect(42, "2026-09-26"), null, "one day is not a run of two");
  const c = await detect(42, "2026-09-25");
  assert.equal(c?.values.runDays, 2);

  const later = "2026-10-08T09:00:00Z";
  const confirm = (era: (t: string) => number | null, at = later) =>
    rule.confirm(cityCtx(params, fakeCall({ seasonal_history: seasonalFrom((_d, t, past) => (past ? 36 : era(t))) }).call, at), c!);
  assert.equal((await confirm((t) => (t >= "2026-09-25" && t <= "2026-09-26" ? 41 : 33)))?.signal.values?.era5HotDays, 2);
  assert.equal(await confirm(() => 33), null, "ERA5 saw nothing unusual");
  assert.equal(await confirm((t) => (t > "2026-09-26" ? null : 41)), null, "ERA5 not complete yet");
  assert.equal(await confirm(() => 41, "2026-11-15T09:00:00Z"), null, "weeks later it is too late to confirm");
});

test("weather_extreme rain: a gauge record for the season opens a case; ERA5 must have the same wet day", async () => {
  const rule = RULES.get("weather_extreme")!;
  const params = { hazards: ["rain"], mm: 100 };
  const wet = (gauge: number, era: number, pastMax = 90) => fakeCall({ seasonal_history: seasonalFrom((d, t, past) => (past ? (t.endsWith("-09-20") ? pastMax : 2) : t === "2026-09-26" ? (d === "cpc-precip" ? gauge : era) : 1)) }).call;
  const at = (call: ToolCall, now = NOW) => cityCtx(params, call, now);
  assert.equal(await rule.detect(at(wet(80, 0))), null, "under the place's line");
  assert.equal(await rule.detect(at(wet(120, 0, 130))), null, "an earlier year was wetter");
  const c = await rule.detect(at(wet(180.4, 0)));
  assert.equal(c?.title, "Extreme rain in Delhi, India: 180.4 mm in one day");
  assert.equal(c?.values.seasonHighMm, 90);
  const later = "2026-10-04T09:00:00Z";
  assert.equal((await rule.confirm(at(wet(180.4, 95), later), c!))?.signal.values?.era5PrecipMm, 95);
  assert.equal(await rule.confirm(at(wet(180.4, 12), later), c!), null, "ERA5 has no heavy rain that day");
});

test("weather_extreme cyclone: live NHC Polo cone → case with an end date, confirmed by ECMWF's own model, not by EONET", async (t) => {
  const fm = mockStormFeeds();
  t.after(fm.restore);
  const { storms } = await activeStorms("2026-09-27");
  const s = setup();
  let track: unknown = null;
  const { call, calls } = fakeCall({
    ...ctxCommon,
    storms: (a) => ({ storms: storms.filter((x) => a.minCategory !== undefined && x.name === "Polo" && x.cone && coneIntersectsBBox(x.cone, a.bbox as BBox)) }),
    model_low: (a) => ({ t: a.at, minPressureHpa: 975.2, at: { lat: a.lat, lon: a.lon }, maxWindKt: 48, url: "https://api.open-meteo.com/v1/forecast?x" }),
    storm_track: () => ({ track }),
  });
  const run = (now: string) => sweep({ watchlists: [parseWatchlist({ version: 1, name: "t", aois: [baja] })], rules: RULES, ledger: s.ledger, journal: s.journal, call, now, hasKey: () => true });
  const r = await run(NOW);
  assert.deepEqual(r.gaps, []);
  assert.deepEqual([r.created.length, r.confirmed.length], [1, 1]);
  const f = s.ledger.get(r.created[0]!)!;
  assert.equal(f.title, "Hurricane Polo (category 3): forecast cone over Baja California Sur");
  assert.equal(f.evidence[0]!.id, "ep172026@adv-026a");
  assert.equal(f.evidence[0]!.method.params?.validUntil, "2026-10-02T06:00:00Z");
  assert.equal(f.geometry.type, "Polygon", "the cone is the finding's geometry");
  assert.equal(f.confirmed?.signal.source, "ecmwf-ifs");
  assert.ok(!calls.some((c) => c.tool === "events" && c.args.category === "severeStorms"));

  // The forecast runs out: the unpublished case expires, with the outcome on record.
  track = { id: "EONET_24721", title: "Hurricane Polo", closed: null, url: "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_24721", points: [{ t: "2026-09-27T00:00:00Z", lat: 19, lon: -112.9, windKt: 105 }, { t: "2026-09-30T00:00:00Z", lat: 23.5, lon: -111, windKt: 60 }] };
  const r2 = await run("2026-10-03T09:00:00Z");
  assert.ok(r2.expired.includes(f.findingId));
  const g = s.ledger.get(f.findingId)!;
  assert.equal(g.status, "expired");
  assert.equal(g.evidence.at(-1)!.values?.outcomeInsideWindKt, 60);
  assert.equal(s.ledger.verify().ok, true);
});

test("weather_extreme cyclone: the audited Isaias case, public since v1.0, is closed with what the storm did", async () => {
  const rule = RULES.get("weather_extreme")!;
  const aoi = only("cyc-gulf-florida").aois[0]!;
  const { call } = replay("storm-isaias");
  const ev = (datetime: string) => ({ id: `al09@${datetime}`, kind: "record", source: "noaa-nhc", datetime, method: { name: "storms", version: "1.0" }, summary: "x", values: { hazardCode: 2, maxWindKt: 55 } });
  const f = {
    status: "published",
    rule: { name: "weather_extreme", version: "1.0" },
    title: "Tropical storm Isaias (tropical storm, forecast to reach category 2): forecast cone over Gulf of Mexico & Florida",
    observedAt: "2026-10-08T00:00:00Z",
    evidence: [ev("2026-10-08T00:00:00Z"), ev("2026-10-11T03:00:00Z")],
  } as unknown as Finding;
  const ctx = (now: string) => ({ aoi, params: aoi.rules[0]!.params, now, since: null, call });
  assert.equal(await rule.review!(ctx("2026-10-12T00:00:00Z"), f), null, "still a live forecast");
  const r = await rule.review!(ctx("2026-12-22T12:00:00Z"), f);
  assert.equal(r?.to, "resolved");
  assert.match(r!.reason, /ran out on 16 October 2026\. What happened: the storm's centre was inside the watched area from 7 October 2026 to 10 October 2026, with winds of up to 105 knots there/);
  assert.equal(r!.evidence?.[0]?.values?.outcomeInside, 1);

  const seen = await rule.confirm(ctx("2026-10-08T03:00:00Z"), { observedAt: String(recorded["storm-isaias"]!.find((x) => x.tool === "model_low")!.args.at), evidence: [], values: { hazardCode: 2, stormLat: 22.8, stormLon: -92.4 } } as never);
  assert.equal(seen?.signal.values?.lowPressureHpa, 998.8);
});

test("weather_extreme cyclone: weak storms and old advisories are quiet; GDACS's lifetime wind is not called the wind now", async () => {
  const rule = RULES.get("weather_extreme")!;
  const aoi = parseWatchlist({ version: 1, name: "t", aois: [baja] }).aois[0]!;
  const storm = { id: "gdacs-tc-1", name: "Champi", source: "gdacs", basin: "global", classification: "Tropical Storm", maxWindKt: 130, windBasis: "strongest", category: 4, peakCategory: 4, position: { lat: 11.4, lon: 152.7 }, advisory: { number: "1", issued: NOW, url: null }, cone: null };
  const detect = (o: object) => rule.detect({ aoi, params: aoi.rules[0]!.params, now: NOW, since: null, call: fakeCall({ storms: () => ({ storms: [{ ...storm, ...o }] }) }).call });
  assert.equal(await detect({ category: 0, peakCategory: 0, maxWindKt: 50 }), null);
  assert.equal(await detect({ advisory: { number: "1", issued: "2026-09-24T00:00:00Z", url: null } }), null);
  const c = await detect({});
  assert.equal(c?.title, "Tropical storm Champi (category 4 at its strongest): forecast cone over Baja California Sur");
  assert.equal(c?.values.maxWindKt, undefined);
  assert.equal(c?.values.strongestWindKt, 130);
});

test("weather_extreme review: old-version cases are judged afresh, stale ones close, public ones resolve", async () => {
  const rule = RULES.get("weather_extreme")!;
  const { call } = fakeCall({});
  const ctx = cityCtx({ hazards: ["heat"] }, call, "2026-12-22T12:00:00Z");
  const f = (status: string, version: string, day: string) => ({ status, rule: { name: "weather_extreme", version }, observedAt: `${day}T00:00:00Z`, evidence: [{ datetime: `${day}T00:00:00Z`, values: { hazardCode: 1 }, method: { name: "x", version } }] }) as unknown as Finding;
  assert.equal((await rule.review!(ctx, f("confirmed", "1.0", "2026-12-20")))?.to, "expired");
  assert.equal(await rule.review!(ctx, f("published", "1.0", "2026-10-01")), null, "left to a reviewer");
  assert.equal(await rule.review!(ctx, f("candidate", "2.0", "2026-12-12")), null);
  assert.equal((await rule.review!(ctx, f("candidate", "2.0", "2026-12-01")))?.to, "expired");
  assert.equal((await rule.review!(ctx, f("published", "2.0", "2026-11-10")))?.to, "resolved");
});

test("parseCpcCsv: sea cells and fill values are missing, not zero", () => {
  const head = 'time,station,latitude[unit="degrees_north"],longitude[unit="degrees_east"],tmax[unit="degC"]';
  const r = parseCpcCsv(`${head}\n2026-10-01T00:00:00Z,P,29.250,48.250,NaN\n2026-10-02T00:00:00Z,P,29.250,48.250,41.26\n2026-10-03T00:00:00Z,P,29.250,48.250,-999.0`);
  assert.deepEqual(r.points.map((p) => p.v), [null, 41.3, null]);
  assert.deepEqual(r.cell, { lat: 29.25, lon: 48.25 });
  assert.throws(() => parseCpcCsv("Requested time range does not intersect"), /unexpected CPC/);
});

test("pickTrack: by place and time first, so a numbered depression is found under its later name", () => {
  const ev = (id: string, title: string, lon: number, lat: number) => ({ id, title, closed: null, geometry: [{ date: "2026-10-07T09:00:00Z", type: "Point", coordinates: [lon, lat], magnitudeValue: 35, magnitudeUnit: "kts" }] });
  const events = [ev("A", "Tropical Storm Other", 120, 15), ev("B", "Hurricane Isaias", -94.1, 22)];
  assert.equal(pickTrack(events, { name: "Nine", near: { lat: 22.1, lon: -95.6, t: "2026-10-07T00:00:00Z" } })?.id, "B");
  assert.equal(pickTrack(events, { name: "isaias" })?.points[0]?.windKt, 35);
  assert.equal(pickTrack(events, { name: "Nine" }), null);
});

test("watchlists/weather.json: 12 cities + 6 cyclone regions, every rule known", () => {
  const [wl] = loadWatchlists(new URL("../watchlists/weather.json", import.meta.url).pathname);
  assert.equal(wl!.aois.length, 18);
  assert.equal(wl!.aois.filter((a) => a.tags.includes("city")).length, 12);
  assert.equal(wl!.aois.filter((a) => a.tags.includes("cyclone")).length, 6);
  for (const a of wl!.aois) for (const r of a.rules) assert.ok(RULES.has(r.name), r.name);
});

// ---- map layer geometry (web/src/layers/windMath.ts) --------------------------------------

test("wind arrows: grid stays off the poles; a northerly wind (from 0°) points south", () => {
  const g = windGrid([-180, -90, 180, 90], 4, 3);
  assert.equal(g.length, 12);
  assert.ok(g.every(([, lat]) => lat > -75 && lat < 75));
  const fc = windArrows([{ lon: 10, lat: 0, speedKmh: 30, dirDeg: 0 }], 10);
  const [shaft] = fc.features[0]!.geometry.coordinates;
  const [tail, tip] = shaft as [[number, number], [number, number]];
  assert.ok(tip[1] < 0 && tail[1] > 0, "arrow runs north → south");
  assert.ok(Math.abs(tip[0] - 10) < 1e-9);
  assert.equal(fc.features[0]!.properties.speed, 30);
});
