// The planet's vital signs on the landing (src/watch/vitals.ts + vitals-html.ts), pure parts: each
// sign built from its source's rows (the reading, its date, how unusual), staleness by the end of the
// period a reading is for, the cache fallback, and the server-drawn charts. No network.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ageDays, co2Vital, ensoVital, isStale, mergeVitals, periodEnd, quakeVital, seaIceVital, tempVital, VITAL_ORDER, type BuiltVital, type Vital } from "../src/watch/vitals.js";
import { CARD_BOX, ageNote, scaleOf, strideIdx, tickLabel, vitalCards, vitalText, vitalTiles } from "../src/watch/vitals-html.js";
import type { Co2Row, OniRow, SeaIceClimatologyRow } from "../src/clients/indicators.js";
import type { Quake } from "../src/clients/usgs.js";
import type { SeriesPoint } from "../src/series.js";

const NOW = new Date("2026-12-23T12:00:00Z");

/** Monthly CO₂ rising 2.5 ppm a year with a seasonal swing, January 2000 to November 2026. */
function co2Rows(): Co2Row[] {
  const out: Co2Row[] = [];
  for (let y = 2000; y <= 2026; y++) for (let m = 1; m <= (y === 2026 ? 11 : 12); m++) out.push({ year: y, month: m, average: Number((370 + (y - 2000) * 2.5 + 3 * Math.sin((m / 12) * 2 * Math.PI)).toFixed(2)), deseasonalized: 0 });
  return out;
}

test("CO₂: the latest month, its change on the same month a year before, and its place in the record", () => {
  const v = co2Vital(co2Rows());
  assert.equal(v.id, "co2");
  assert.equal(v.asOf, "2026-11");
  assert.equal(v.asOfLabel, "Nov 2026");
  assert.equal(v.unit, "ppm");
  assert.equal(v.value, co2Rows().at(-1)!.average);
  assert.match(v.context, /^\+2\.5 ppm on Nov 2025\. The highest November since measurements began in 2000\.$/);
  assert.equal(v.series.length, 120, "ten years of months");
  assert.equal(v.series.at(-1)!.t, "2026-11");
  assert.equal(v.layer, undefined, "no map layer is offered for a sign that has none");
  assert.throws(() => co2Vital([]), /no CO₂ values/);
});

test("temperature: ranked among the same month of other years, never against other months", () => {
  const monthly: SeriesPoint[] = [];
  for (let y = 1990; y <= 2026; y++) for (let m = 1; m <= (y === 2026 ? 11 : 12); m++) monthly.push({ t: `${y}-${String(m).padStart(2, "0")}`, v: Number((0.4 + (y - 1990) * 0.03 + (m === 2 ? 0.5 : 0)).toFixed(2)) });
  monthly.push({ t: "2026-12", v: null }); // not yet published
  const annual: SeriesPoint[] = Array.from({ length: 36 }, (_, i) => ({ t: String(1990 + i), v: Number((0.4 + i * 0.03).toFixed(2)) }));
  const v = tempVital({ monthly, annual });
  assert.equal(v.asOf, "2026-11", "a month that is not out yet is not the latest");
  assert.match(v.display, /^\+1\.48$/);
  assert.match(v.context, /^Against the 1951–1980 average\. The warmest November since 1990\.$/, "February's warmer values do not count against November");
  assert.deepEqual(v.series.at(-1), { t: "2026", v: v.value }, "the line ends on the figure above it: the same month of every year, not yearly means");
  assert.equal(v.series.length, 37, "one point a year");
  assert.equal(v.seriesLabel, "Every November, 1990–2026");
});

test("El Niño: named only once NOAA's definition is met, and a reading under way says so", () => {
  const SEAS = ["DJF", "JFM", "FMA", "MAM", "AMJ", "MJJ", "JJA", "JAS", "ASO", "SON", "OND", "NDJ"];
  const rows = (last: number[]): OniRow[] => {
    const out: OniRow[] = [];
    for (let y = 2010; y <= 2026; y++) for (let i = 0; i < 12; i++) out.push({ season: SEAS[i]!, year: y, total: 27, anom: 0.1 });
    const cut = out.slice(0, out.length - 2); // through SON 2026
    last.forEach((a, i) => (cut[cut.length - last.length + i]!.anom = a));
    return cut;
  };
  const on = ensoVital(rows([0.6, 0.9, 1.2, 1.6, 2.1, 2.7]));
  assert.equal(on.asOfLabel, "Sep–Nov 2026");
  assert.match(on.display, /^El Niño/);
  assert.equal(on.value, 2.7);
  assert.match(on.context, /NOAA asks for five/);
  assert.equal(on.layer, "cl-sst", "its map layer is the ocean-heat one");
  const forming = ensoVital(rows([0.1, 0.1, 0.1, 0.6, 0.8]));
  assert.equal(forming.display, "El Niño conditions", "two warm seasons are conditions, not yet an El Niño");
  assert.match(forming.context, /^2 seasons at or above \+0\.5 °C so far; NOAA calls it El Niño after five in a row\./);
  const quiet = ensoVital(rows([0.1]));
  assert.match(quiet.display, /^Neutral/);
});

test("sea ice: the latest day against the average and the usual range for that day of the year", () => {
  const daily: SeriesPoint[] = [];
  for (let y = 1990; y <= 2026; y++) {
    for (let d = 0; d < 365; d++) {
      const t = new Date(Date.UTC(y, 0, 1 + d)).toISOString().slice(0, 10);
      if (t > "2026-12-22") break;
      daily.push({ t, v: Number((10 + 4 * Math.cos((d / 365) * 2 * Math.PI) - (y - 1990) * 0.03).toFixed(3)) });
    }
  }
  const clim: SeaIceClimatologyRow[] = Array.from({ length: 366 }, (_, i) => {
    const a = 10.6 + 4 * Math.cos((i / 365) * 2 * Math.PI);
    return { doy: i + 1, average: a, p10: a - 0.5, p25: a - 0.3, p50: a, p75: a + 0.3, p90: a + 0.5 };
  });
  const v = seaIceVital("north", daily, clim);
  assert.equal(v.id, "ice_n");
  assert.equal(v.asOf, "2026-12-22");
  assert.equal(v.asOfLabel, "22 Dec 2026");
  assert.match(v.context, /million km² below the 1981–2010 average for the date\. The lowest for this day since 1990\.$/);
  assert.equal(v.series.length, 365);
  assert.equal(v.band?.length, 365, "the usual range is drawn behind every day of the chart");
  assert.ok(v.band!.every((b) => b.hi > b.lo));
  assert.equal(seaIceVital("south", daily, clim).id, "ice_s");
  assert.equal(v.layer, "cl-ice");
});

test("earthquakes: counted from the catalogue for 7 days, charted for 30, the strongest named with its date", () => {
  const q = (time: string, mag: number, place: string): Quake => ({ id: time, mag, place, time, lon: 0, lat: 0, depthKm: 10, tsunami: false, alert: null, url: "https://earthquake.usgs.gov/x", sig: 0, status: "reviewed" });
  const v = quakeVital([q("2026-12-22T03:00:00Z", 5.4, "near A"), q("2026-12-18T09:00:00Z", 7.1, "East of Hokkaido, Japan"), q("2026-12-01T00:00:00Z", 6.2, "near C"), q("2026-10-01T00:00:00Z", 8, "too old")], NOW);
  assert.equal(v.display, "2");
  assert.equal(v.unit, "in 7 days");
  assert.match(v.context, /^The strongest: magnitude 7\.1, East of Hokkaido, Japan, 18 Dec 2026\./);
  assert.equal(v.series.length, 30);
  assert.equal(v.series.reduce((a, p) => a + p.v, 0), 3, "the 30-day chart holds the three in range, not the old one");
  assert.equal(v.chart, "bars");
  assert.equal(quakeVital([], NOW).display, "0", "no quake is a real zero, not a missing value");
});

test("staleness counts from the end of the period a reading is for", () => {
  assert.equal(periodEnd("2026-11"), Date.UTC(2026, 10, 30), "a month ends on its last day");
  assert.equal(periodEnd("2026-12-22"), Date.UTC(2026, 11, 22));
  assert.equal(ageDays("2026-11", NOW.getTime()), 23);
  assert.equal(ageDays("2026-12-22", NOW.getTime()), 1);
  assert.equal(isStale({ asOf: "2026-11", staleAfterDays: 50 }, NOW.getTime()), false, "last month's CO₂ in late December is the newest there is");
  assert.equal(isStale({ asOf: "2026-09", staleAfterDays: 50 }, NOW.getTime()), true);
  assert.equal(isStale({ asOf: "2026-12-15", staleAfterDays: 5 }, NOW.getTime()), true, "week-old sea ice is old");
});

const built = (id: Vital["id"], over: Partial<BuiltVital> = {}): BuiltVital => ({
  id,
  label: `L-${id}`,
  display: "1.5",
  unit: "u",
  value: 1.5,
  asOf: "2026-12-22",
  asOfLabel: "22 Dec 2026",
  context: "ctx <b>",
  departure: "above",
  series: [{ t: "2026-12-20", v: 1 }, { t: "2026-12-21", v: 2 }, { t: "2026-12-22", v: 1.5 }],
  seriesLabel: "Daily",
  seriesUnit: "u",
  chart: "line",
  cadence: "daily",
  staleAfterDays: 5,
  source: { name: "Src", url: "https://example.org/x" },
  ...over,
});

test("cache: a source that fails keeps its last good reading, marked; one never fetched is listed as unavailable, never invented", () => {
  const old: Vital = { ...built("temp"), fetchedAt: "2026-12-20T00:00:00.000Z", status: "ok" };
  const m = mergeVitals({ co2: built("co2"), temp: new Error("HTTP 503"), enso: new Error("timeout") }, [old], NOW);
  assert.deepEqual(m.vitals.map((v) => [v.id, v.status]), [["co2", "ok"], ["temp", "cached"]]);
  assert.equal(m.vitals[1]!.fetchedAt, "2026-12-20T00:00:00.000Z", "the cached reading keeps the time it was really fetched");
  assert.deepEqual(m.unavailable.map((u) => [u.id, u.error]), [["enso", "timeout"], ["ice_n", "not fetched"], ["ice_s", "not fetched"], ["quakes", "not fetched"]]);
  assert.deepEqual(VITAL_ORDER, ["co2", "temp", "enso", "ice_n", "ice_s", "quakes"]);
});

test("charts: a round scale that holds the data, the range and zero; ticks and reading order", () => {
  assert.deepEqual(scaleOf({ series: [{ t: "a", v: 401.2 }, { t: "b", v: 429.2 }], chart: "line" }), { lo: 400, hi: 430, digits: 0 });
  const withBand = scaleOf({ series: [{ t: "a", v: 5 }], band: [{ t: "a", lo: 3.2, hi: 16.1 }], chart: "line" });
  assert.ok(withBand.lo <= 3.2 && withBand.hi >= 16.1, "the usual range is inside the scale");
  assert.equal(scaleOf({ series: [{ t: "a", v: 3 }, { t: "b", v: 9 }], chart: "bars" }).lo, 0, "bars start at zero");
  assert.ok(scaleOf({ series: [{ t: "a", v: -0.4 }, { t: "b", v: 2.7 }], zero: true, chart: "line" }).lo <= -0.4);
  assert.deepEqual(scaleOf({ series: [{ t: "a", v: 2 }, { t: "b", v: 2 }], chart: "line" }).hi > 2, true, "a flat series still gets a scale");
  assert.deepEqual(strideIdx(5, 10), [0, 1, 2, 3, 4]);
  const idx = strideIdx(365, 60);
  assert.ok(idx.length <= 61 && idx[0] === 0 && idx.at(-1) === 364, "first and last points are always drawn");
  assert.equal(tickLabel("2026"), "2026");
  assert.equal(tickLabel("2026-11"), "Nov 2026");
  assert.equal(tickLabel("2026-12-22"), "22 Dec 2026");
});

test("tiles and cards: every reading carries its date; an old or cached one says so; text is escaped", () => {
  const at = NOW.toISOString();
  const fresh: Vital = { ...built("ice_n", { layer: "cl-ice" }), fetchedAt: at, status: "ok" };
  const stale: Vital = { ...built("co2", { asOf: "2026-08", asOfLabel: "Aug 2026", staleAfterDays: 50 }), fetchedAt: at, status: "ok" };
  const cached: Vital = { ...built("temp"), fetchedAt: "2026-12-21T00:00:00.000Z", status: "cached" };
  const all = { v: 1 as const, generatedAt: at, vitals: [stale, cached, fresh], unavailable: [{ id: "enso" as const, label: "El Niño / La Niña", error: "HTTP 503" }] };
  const tiles = vitalTiles(all, at);
  assert.equal(tiles.match(/class="vt[ "]/g)?.length, 3);
  assert.match(tiles, /href="#vital-ice_n" data-vital="ice_n" data-asof="2026-12-22" data-stale-after="5"/, "the browser re-checks the age with its own clock");
  assert.match(tiles, /<time datetime="2026-08">Aug 2026<\/time>/);
  assert.ok(!tiles.includes("ctx <b>"), "context is escaped or absent");
  assert.equal(ageNote(fresh, NOW.getTime()), "");
  assert.match(ageNote(stale, NOW.getTime()), /114 days old/);
  assert.match(ageNote(cached, NOW.getTime()), /could not be refreshed; last fetched 21 Dec 2026/);
  const cards = vitalCards(all, at);
  assert.match(cards, /id="vital-ice_n"/);
  assert.match(cards, /ctx &lt;b&gt;/);
  assert.match(cards, new RegExp(`viewBox="0 0 ${CARD_BOX.w} ${CARD_BOX.h}"`));
  assert.match(cards, /data-lo="[\d.-]+" data-hi="[\d.-]+"/, "the scale travels with the chart for the pointer read-out");
  assert.match(cards, /<button class="btn vc-map needs-js" type="button" data-layer="cl-ice"[^>]*aria-pressed="false">Show sea ice on the map<\/button>/);
  assert.equal(cards.match(/vc-map/g)?.length, 1, "only a sign with a map layer offers one");
  assert.match(cards, /href="https:\/\/example\.org\/x"/);
  assert.match(cards, /Not available right now: El Niño \/ La Niña\. The source did not answer when this page was made; nothing is shown in its place\./, "a sign with no reading is named as missing, never filled in");
  assert.match(vitalText(all), /L-ice_n: 1\.5 u \(22 Dec 2026\)/);
  assert.equal(vitalTiles(null, at), "");
  assert.equal(vitalCards(null, at).includes("vc-list"), false);
});
