// The template narrator, offline. Every rule the watch can run — and every variant a rule can
// emit (improvement kinds, threshold indicators, weather hazards, OWID indicators, each shape
// of second signal) — must have a template whose text passes the same deterministic checks a
// model narrator has to pass. The coverage tests read the rules' own registries, so a new rule
// or kind without a template fails here, not in production.

import { test } from "node:test";
import assert from "node:assert/strict";
import { faithfulness, narrationSchema, personalNames, dossier } from "../src/analyst/checks.js";
import { TEMPLATE_RULES, TEMPLATE_VERSION, TemplateError, placeOf, templateActor, templateNarration } from "../src/analyst/template.js";
import { INDICATORS } from "../src/clients/owid.js";
import { applyEvent, type Finding, type FindingEvent } from "../src/ledger/schema.js";
import { uuidv7 } from "../src/util.js";
import { RULES } from "../src/watch/rules/index.js";
import { IMPROVEMENT_KINDS } from "../src/watch/rules/improvement.js";
import { INDICATOR_KINDS } from "../src/watch/rules/indicatorThreshold.js";
import { HAZARD_CODE } from "../src/watch/rules/weatherExtreme.js";
import { writtenBy } from "../src/watch/site-render.js";

type Values = Record<string, number>;
interface Signal {
  independence: "sensor" | "provider" | "revisit" | "method" | "statistic";
  source: string;
  datetime?: string;
  values: Values;
  summary?: string;
  method?: Record<string, unknown>;
}
interface Spec {
  rule: string;
  /** Rule version (default 1.0). */
  version?: string;
  /** `method.params` of the opening evidence. */
  evidenceParams?: Record<string, unknown>;
  params?: Record<string, unknown>;
  /** End of the opening evidence's forecast. */
  validUntil?: string;
  place?: string;
  title?: string;
  /** The opening evidence's summary, where a rule writes one the template leans on. */
  summary?: string;
  source?: string;
  values: Values;
  /** More evidence in the opening event (flaring_decline opens with two items). */
  also?: Values[];
  context?: Record<string, unknown>;
  tags?: string[];
  confirm?: Signal;
}

const OPENED = "2026-09-26T00:00:00Z";
const LATER = "2026-10-03T00:00:00Z";

/** A finding folded from real `created` (+ `confirmed`) events, so its shape is the ledger's. */
function finding(s: Spec): Finding {
  const findingId = uuidv7();
  const version = s.version ?? "1.0";
  const actor = `system:${s.rule}@${version}`;
  const ev = (id: string, source: string, datetime: string, values: Values, from: { summary?: string; method?: Record<string, unknown> } = {}) => {
    return { id, kind: "series" as const, source, datetime, method: { name: s.rule, version, ...(from.method ? { params: from.method } : {}) }, summary: from.summary ?? "Synthetic reading.", values };
  };
  const fold = (cur: Finding | null, input: Record<string, unknown>) => applyEvent(cur, { v: 1, eventId: uuidv7(), prev: cur?.lastEventHash ?? null, findingId, actor, ...input } as unknown as FindingEvent);
  let f = fold(null, {
    kind: "created",
    rule: { name: s.rule, version, params: s.params ?? {} },
    title: s.title ?? `Synthetic case at ${s.place ?? "Test Valley"}`,
    summary: "Synthetic case.",
    tier: 1,
    geometry: { type: "Point", coordinates: [10, 10] },
    bbox: [9, 9, 11, 11],
    aoi: { id: "test-aoi", name: s.place ?? "Test Valley", tags: s.tags ?? [] },
    observedAt: OPENED,
    evidence: [{ ...ev("ev-open", s.source ?? "test-source", OPENED, s.values, { summary: s.summary, method: s.evidenceParams }), ...(s.validUntil ? { validUntil: s.validUntil } : {}) }, ...(s.also ?? []).map((v, i) => ev(`ev-also-${i}`, "test-source-b", OPENED, v))],
    context: s.context ?? {},
    blindSpots: ["Synthetic blind spot."],
    at: "2026-09-26T12:00:00Z",
  });
  if (s.confirm) f = fold(f, { kind: "confirmed", independence: s.confirm.independence, signal: ev("ev-second", s.confirm.source, s.confirm.datetime ?? LATER, s.confirm.values, s.confirm), at: "2026-10-03T12:00:00Z" });
  return f;
}

/** The narration, having passed exactly what analyst.ts demands of any narrator. */
function narrate(s: Spec) {
  const f = finding(s);
  const n = templateNarration(f);
  const parsed = narrationSchema.safeParse(n);
  assert.ok(parsed.success, `${s.rule}: schema — ${parsed.success ? "" : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  assert.deepEqual(faithfulness(f, n), [], `${s.rule}: every number must come from the evidence`);
  assert.deepEqual(personalNames(`${n.headline}\n${n.narrative}\n${n.caveats.join("\n")}`, JSON.stringify(dossier(f)).toLowerCase()), [], `${s.rule}: no personal names`);
  const [seen, second, limits] = n.narrative.split("\n\n");
  assert.ok(seen && second && limits && n.narrative.split("\n\n").length === 3, `${s.rule}: what was seen / the second signal / what it does not prove`);
  assert.match(limits, /does not |says nothing |is not /, `${s.rule}: says what the case does not prove`);
  return { f, n, seen, second, limits };
}
const GENERIC = /It is listed with the evidence\.$/;

const ring = (metric: string, ratio: number) => ({ baseline: { metric, ringKm: 25, aoiValue: 152.8, regionalValue: 103.9, ratio } });
/** As flaring@2.0 records them: the files its verdict rests on. */
const REGISTRY_FILES = { registryFiles: [{ year: 2023 }, { year: 2024 }, { years: "2012–2025" }] };
const EL_NINO = { enso: { phase: "El Niño", oni: 1.8 } };

const FIRES = {
  rule: "fires_in_protected",
  params: { dayRange: 2, minFrp: 20, confirmKm: 5, revisitHours: 6, source: "VIIRS_NOAA20" },
  place: "Reserva Teste",
  evidenceParams: { boundary: { wdpaId: "1", name: "Reserva Teste" } },
  summary: "23 detections by VIIRS on NOAA-20 inside the legal boundary of Reserva Teste, simplified to about 330 m.",
};

/** One spec per rule variant and per shape of second signal, each with the sentence it must produce. */
const CASES: [name: string, spec: Spec, seen: RegExp, second: RegExp][] = [
  [
    "forest_loss / Sentinel-2 NDVI",
    { rule: "forest_loss", params: { days: 90, minConfidence: "high" }, values: { alerts: 420, ha: 38.2, highest_ha: 12.5 }, context: { ...EL_NINO, ...ring("alert ha per deg²", 1.47) }, confirm: { independence: "sensor", source: "sentinel-2-l2a", values: { deltaNdvi: -0.21, validPctA: 95, validPctB: 91 } } },
    /covered 38\.2 hectares in the watch area at Test Valley in the 90 days to 26 September 2026\..*Global Forest Watch.*420 alert pixels of high confidence or better\. Of the area, 12\.5 hectares carry the highest confidence\. Per unit area that is 1\.47 times the level in the surrounding 25 km\./,
    /A second, different satellite agrees: Sentinel-2 optical images show the vegetation greenness index \(NDVI\) fell by 0\.21 .* 95% and 91% free of cloud\./,
  ],
  [
    "forest_loss / pixel test on Earth Engine",
    { rule: "forest_loss", params: { days: 90, minConfidence: "high" }, values: { alerts: 9420, ha: 138.2, highest_ha: 12.5, record_ha: 59.3, times_record: 2.33, history_years: 5 }, context: { ...ring("alert ha per deg²", 0.9) }, confirm: { independence: "revisit", source: "earth-engine", values: { alertedDeltaNdvi: -0.31, controlDeltaNdvi: -0.04, netDeltaNdvi: -0.27, confirmedLossHa: 62.4, alertedPixels: 900, radarAndOpticalPixels: 310, validPctA: 99, validPctB: 97 } } },
    /covered 138\.2 hectares in the watch area at Test Valley in the 90 days to 26 September 2026\..*9,420 alert pixels of high confidence or better\. That is 2\.33 times the most the same area had in any 90 days of the 5 years before \(59\.3 hectares\)\. Of the area, 12\.5 hectares carry the highest confidence\. Per unit area that is 0\.9 times the level in the surrounding 25 km\./,
    /A separate check on later satellite passes agrees\. Sentinel-2 optical images from before and after were compared on the alerted ground itself\. Its greenness index \(NDVI\) fell by 0\.31, while forest beside it that had no alerts fell by 0\.04 over the same dates, so the season does not explain it\. About 62 hectares lost vegetation\. Radar and optical alert systems both flagged 310 of the 900 alerted pixels\./,
  ],
  [
    "fires_in_protected / later pass",
    { ...FIRES, values: { detections: 23, maxFrp: 85.4, watchBoxDetections: 30, densityRatio: 0.74, earlierYears: 14, earlierYearsFrom: 2012, earlierYearsHigher: 0, earlierYearsPeak: 9, earlierYearsPeakYear: 2019 }, confirm: { independence: "revisit", source: "firms-viirs-noaa20", values: { detections: 4, maxKm: 3.9, hoursApart: 12.6 }, method: { platform: "VIIRS_NOAA20", minHoursApart: 6 } } },
    /\(VIIRS on the NOAA-20 satellite\) recorded 23 strong heat detections inside the legal boundary of Reserva Teste in the 2 days to 26 September 2026\. Each gave off at least 20 megawatts of radiant heat; the strongest reached 85\.4 megawatts\. That is more than in any 2 days of the 14 earlier years on record \(from 2012\), when the most was 9, in 2019\. Per unit area that is 0\.74 times the level just outside it\./,
    /same satellite on another pass: it recorded 4 strong heat detections inside the same boundary, each within 5 kilometres of one of the first and at least 6 hours apart from it, starting on 3 October 2026\./,
  ],
  [
    "fires_in_protected / another satellite, one earlier year above",
    { ...FIRES, values: { detections: 62, maxFrp: 85.4, densityRatio: 4.31, earlierYears: 7, earlierYearsFrom: 2012, earlierYearsHigher: 1, earlierYearsPeak: 71, earlierYearsPeakYear: 2014 }, confirm: { independence: "sensor", source: "firms-modis", values: { detections: 4, maxKm: 3.9, hoursApart: 9.1 }, method: { platform: "MODIS", minHoursApart: 6 } } },
    /megawatts\. Only 1 of the 7 earlier years on record \(from 2012\) had as many or more there within 2 days; the most was 71, in 2014\. Per unit area/,
    /another satellite: a different sensor \(MODIS, on the Terra and Aqua satellites\) recorded 4 strong heat detections inside the same boundary, each within 5 kilometres of one of the first and at least 6 hours apart from it/,
  ],
  [
    "fires_in_protected / a case of rule version 2.0 (no record of earlier years, second look at any time)",
    { ...FIRES, values: { detections: 23, maxFrp: 85.4, densityRatio: 4.31 }, confirm: { independence: "sensor", source: "firms-viirs-noaa21", values: { detections: 4, maxKm: 3.9 }, method: { platform: "VIIRS_NOAA21" } } },
    /megawatts\. Per unit area that is 4\.31 times the level just outside it\./,
    /another satellite: VIIRS on the NOAA-21 satellite recorded 4 strong heat detections inside the same boundary, all within 5 kilometres of the first ones, starting on/,
  ],
  [
    "flaring / flare survey",
    { rule: "flaring", version: "2.0", values: { maxNights: 21, windowDays: 30, maxFrp: 142.6, detections: 47, lat: 31.2104, lon: 48.9516, persistentClusters: 3, vnfMatched: 2, vnfYear: 2024, new_flare: 0, vnfTopBcm: 0.412, vnfTopKm: 0.38, vnfTopTempK: 1684 }, confirm: { independence: "provider", source: "eog-vnf-annual", datetime: "2024-12-31T00:00:00Z", values: { vnfMatched: 1, vnfYear: 2024, bcm: 0.412, km: 0.38, tempK: 1684 } } },
    /saw heat return to the same spot in Test Valley, at 31\.2104° N, 48\.9516° E\. It was lit on 21 of the 30 nights checked\. The strongest of its 47 readings was 142\.6 megawatts of radiant heat\. It is one of 3 recurring heat sources in this case's own area, a box of at most half a degree on a side around it\. The 2024 yearly survey of gas flares lists a flare at 2 of the 3\.$/,
    /the 2024 yearly survey of gas flares \(VIIRS Nightfire\) lists a flare 0\.38 kilometres from this spot\. It burned about 0\.412 billion cubic metres of gas that year, at a flame temperature of 1,684 kelvin\./,
  ],
  [
    "flaring / site known from another year, later pass",
    { rule: "flaring", version: "2.0", place: "offshore Angola", values: { maxNights: 16, windowDays: 30, maxFrp: 44.39, detections: 40, lat: -6.8611, lon: -12.3911, persistentClusters: 1, vnfMatched: 0, vnfYear: 2024, new_flare: 0, catalogueKm: 0.06, catalogueYears: 2, catalogueLastYear: 2025, catalogueBcm: 0.206 }, evidenceParams: { ...REGISTRY_FILES, industry: { available: false, radiusKm: 2, found: [] } }, confirm: { independence: "revisit", source: "firms-viirs", values: { clusters: 1, maxFrp: 97.3 } } },
    /saw heat return to the same spot offshore Angola, at 6\.8611° S, 12\.3911° W\..*It is not new: the 2012–2025 catalogue of flare sites lists one 0\.06 kilometres away, seen burning in 2 of those years, last in 2025\. The 2024 yearly survey does not list it as a flare\. We could not check a map for steelworks/,
    /same sensors on a later pass: on 3 October 2026 they again saw strong heat at this spot \(strongest reading 97\.3 megawatts\)\./,
  ],
  [
    "flaring / possible new flare",
    { rule: "flaring", version: "2.0", values: { maxNights: 27, windowDays: 30, maxFrp: 27.6, detections: 60, lat: 31.2367, lon: 47.9648, persistentClusters: 1, vnfMatched: 0, vnfYear: 2024, new_flare: 1 }, evidenceParams: { ...REGISTRY_FILES, industry: { available: true, radiusKm: 2, found: [] } }, confirm: { independence: "revisit", source: "firms-viirs", values: { clusters: 1, maxFrp: 21.3 } } },
    /No site is listed within 2 kilometres in the yearly surveys of gas flares for 2023 and 2024 or in the 2012–2025 catalogue of flare sites\. OpenStreetMap shows no steelworks, cement works or similar plant within 2 kilometres\./,
    /same sensors on a later pass/,
  ],
  [
    "flaring_stopped / second dark period",
    { rule: "flaring_stopped", version: "2.0", values: { stopped_sites: 2, stopped_bcm: 0.137, windowDays: 30, vnfYear: 2024, nightDetections: 14, lat: 32.45, lon: 47.1 }, confirm: { independence: "revisit", source: "firms-viirs", values: { stopped_sites: 2, windowDays: 30 } } },
    /^Good news, if it holds\. .*no night-time heat at all at 2 registered gas-flare sites in Test Valley, the largest at 32\.45° N, 47\.1° E, in the 30 nights to 26 September 2026\. Together the sites burned about 0\.137 billion cubic metres of gas in 2024.*recorded 14 night-time detections elsewhere/,
    /second dark period: in the next 30 nights, to 3 October 2026, both sites were still dark\./,
  ],
  [
    "methane_anomaly / EMIT plumes",
    { rule: "methane_anomaly", params: { windowDays: 14, baselineDays: 60 }, values: { recentPpb: 1921.4, baselinePpb: 1893.2, deltaPpb: 28.2, validPct: 64 }, context: { baseline: { metric: "ΔXCH4 ppb", ringKm: 100, aoiValue: 28.2, regionalValue: 6.1, ratio: null } }, confirm: { independence: "sensor", source: "emit-l2b-ch4plm", values: { plumes: 2, emissionRateKgHr: 1450 } } },
    /Sentinel-5P satellite measured an average of 1,921\.4 parts per billion of methane in the air over Test Valley in the 14 days to 26 September 2026\. That is 28\.2 parts per billion above the same area's own average over the 60 days before \(1,893\.2\)\. 64% of the satellite pixels were usable\. Over the same days the surrounding 100 km changed by 6\.1 parts per billion\./,
    /NASA's EMIT sensor mapped 2 methane plumes inside the area, the largest estimated at 1,450 kilograms an hour\./,
  ],
  [
    "weather_extreme / heat, ERA5",
    { rule: "weather_extreme", values: { hazardCode: HAZARD_CODE.heat, tmaxC: 41.3, anomalyC: 8.2, normalC: 33.1, seasonHighC: 39.8, seasonHighYear: 2019, runDays: 3, yearsCompared: 10, hotC: 37 }, confirm: { independence: "provider", source: "ecmwf-era5", values: { era5HotDays: 3, era5PeakTmaxC: 40.8, era5LineC: 38.1 } } },
    /Weather stations around Test Valley recorded a high of 41\.3 °C on 26 September 2026\. The usual high at this time of year is 33\.1 °C, and in the 10 years before, no day in the same two weeks passed 39\.8 °C\. It was day 3 in a row hotter/,
    /climate record ERA5 also has 3 days among the hottest one in twenty for the season, with a peak of 40\.8 °C\./,
  ],
  [
    "weather_extreme / cyclone, NHC",
    { rule: "weather_extreme", validUntil: "2026-10-01T00:00:00Z", title: "Hurricane Nine (category 2): forecast cone over Test Valley", source: "noaa-nhc", values: { hazardCode: HAZARD_CODE.cyclone, maxWindKt: 90, category: 2, peakCategory: 3 }, confirm: { independence: "provider", source: "ecmwf-ifs", values: { lowPressureHpa: 984.6, modelWindKt: 40 } } },
    /^On 26 September 2026, the US hurricane centre forecast a path for Hurricane Nine that crosses Test Valley\. Its winds were 90 knots \(category 2\), and it was forecast to reach category 3\..*it runs out on 1 October 2026/s,
    /does not come from that forecast centre: the European weather model \(ECMWF\) has a storm in the same place, with a pressure of 985 hectopascals and winds of up to 40 knots\./,
  ],
  [
    "weather_extreme / cyclone, GDACS",
    { rule: "weather_extreme", validUntil: "2026-10-01T00:00:00Z", title: "Tropical storm Nine (category 4 at its strongest): forecast cone over Test Valley", source: "gdacs", values: { hazardCode: HAZARD_CODE.cyclone, strongestWindKt: 130, peakCategory: 4 }, confirm: { independence: "provider", source: "ecmwf-ifs", values: { lowPressureHpa: 993.7, modelWindKt: 37.3 } } },
    /At its strongest, already reached or still forecast, its winds are put at 130 knots \(category 4\)\./,
    /winds of up to 37 knots\./,
  ],
  [
    "weather_extreme / rain, ERA5",
    { rule: "weather_extreme", values: { hazardCode: HAZARD_CODE.rain, precipMm: 182.4, thresholdMm: 100, seasonHighMm: 121.3, seasonHighYear: 2019, yearsCompared: 10 }, confirm: { independence: "provider", source: "ecmwf-era5", values: { era5PrecipMm: 95.2, era5LineMm: 60 } } },
    /Rain gauges around Test Valley recorded an average of 182\.4 millimetres on 26 September 2026\. In the 10 years before, the wettest day at the same time of year had 121\.3 millimetres, in 2019\./,
    /climate record ERA5 shows 95\.2 millimetres on 3 October 2026, one of the wettest days/,
  ],
  [
    "mpa_fishing / later period",
    { rule: "mpa_fishing", params: { mpaName: "Aldabra Group Marine National Park", closure: { law: "Seychelles regulations of March 2025 (S.I. 18 of 2025, regulation 5) prohibit industrial longline fishing in this park.", except: "some subsistence fishing, under conditions.", url: "https://www.gazette.sc/x.pdf", checked: "2026-12-22" } }, place: "Aldabra Group Marine National Park", values: { hours: 124.8, days: 30, activeDays: 6, flagStates: 1, past_hours_max: 0, years_compared: 3 }, confirm: { independence: "revisit", source: "globalfishingwatch-fishing-effort", values: { hours: 953.4, days: 30, activeDays: 25 } } },
    /about 125 hours of apparent fishing inside Aldabra Group Marine National Park over 30 days, the last of it on 26 September 2026\. Vessels from 1 flag state were active on 6 days\. In the same days of the 3 years before, the most was 0 hours\..*S\.I\. 18 of 2025, regulation 5/,
    /same source over a later period with no day in common: 953 hours of apparent fishing in the next 30 days, as of 3 October 2026\./,
  ],
  [
    "improvement / fires_absent",
    { rule: "improvement", params: { kind: "fires_absent" }, tags: ["improvement"], values: { windowDays: 60, clusters_now: 0, clusters_year_ago: 4, hot_now: 3, hot_year_ago: 57, ring_detections: 212 }, confirm: { independence: "revisit", source: "firms-viirs", values: { clusters_now: 0, hot_now: 2 } } },
    /^Good news, if it holds\. In the 60 days to 26 September 2026, .* found no cluster of strong heat detections in the watch area at Test Valley\. In the same weeks a year earlier it found 4 clusters and 57 strong heat detections\. This year it found 3 strong detections, none of them clustered\. The sensor was working: it recorded 212 detections/,
    /up to 3 October 2026 there was still no fire cluster \(2 strong detections\)\./,
  ],
  [
    "improvement / forest_recovery, weeks after",
    { rule: "improvement", params: { kind: "forest_recovery" }, tags: ["improvement"], values: { ha_now: 12.4, ha_year_ago: 88.6, drop_pct: 86, windowDays: 90 }, confirm: { independence: "revisit", source: "gfw-integrated-alerts", values: { ha_now: 3.1, ha_year_ago: 20.5 } } },
    /alerts covered 12\.4 hectares in the watch area at Test Valley in the 90 days to 26 September 2026\. In the same weeks a year earlier they covered 88\.6 hectares, a drop of 86%\./,
    /up to 3 October 2026 alerts covered 3\.1 hectares, against 20\.5 hectares a year earlier\./,
  ],
  [
    "improvement / forest_recovery, Sentinel-2 NDVI",
    { rule: "improvement", params: { kind: "forest_recovery" }, tags: ["improvement"], values: { ha_now: 12.4, ha_year_ago: 88.6, drop_pct: 86, windowDays: 90 }, confirm: { independence: "sensor", source: "sentinel-2-l2a", values: { deltaNdvi: 0.04, validPctA: 90, validPctB: 88 } } },
    /a drop of 86%/,
    /A second, different satellite was checked as well: .*\(NDVI\) rose by 0\.04 over the same area, in images that were 90% and 88% free of cloud\./,
  ],
  [
    "improvement / air_quality_clean",
    { rule: "improvement", params: { kind: "air_quality_clean" }, tags: ["improvement"], values: { pm25_mean_ugm3: 9.8, windowDays: 7, guideline_ugm3: 15, prior_days_above: 12, pm25_prior_mean_ugm3: 38.6 }, confirm: { independence: "revisit", source: "cams", values: { pm25_mean_ugm3: 11.2 } } },
    /fine-particle pollution in Test Valley averaged 9\.8 micrograms per cubic metre over the 7 days to 26 September 2026\. That is below the World Health Organization's daily guideline of 15\. In the days before, 12 days were above the guideline and the average was 38\.6\./,
    /to 3 October 2026 the average was 11\.2 micrograms per cubic metre, still below the guideline\./,
  ],
  [
    "improvement / bleaching_relief",
    { rule: "improvement", params: { kind: "bleaching_relief" }, tags: ["improvement"], values: { clear_days: 21, peak_level: 3, peak_dhw: 9.4, dhw_now: 1.2 }, confirm: { independence: "revisit", source: "noaa-crw", values: { alert_level_now: 0, dhw_now: 0.6 } } },
    /no bleaching alert at Test Valley for 21 days, as of 26 September 2026\. Earlier in the season the reef reached stage 3 .* peaked at 9\.4 degree heating weeks and now stands at 1\.2\./,
    /on 3 October 2026 the reef was still at stage 0, with heat stress at 0\.6 degree heating weeks\./,
  ],
  [
    "improvement / flaring_decline",
    { rule: "improvement", params: { kind: "flaring_decline" }, tags: ["improvement"], values: { vnf_bcm_latest: 0.214, vnf_bcm_previous: 0.398, vnf_drop_pct: 46 }, also: [{ hot_nights_now: 41, hot_nights_year_ago: 97 }], confirm: { independence: "revisit", source: "firms-viirs", values: { hot_nights_now: 18, hot_nights_year_ago: 52 } } },
    /Gas flaring near Test Valley fell from about 0\.398 to 0\.214 billion cubic metres a year, a drop of 46%.*Night-time heat detections this season point the same way: 41, against 97 in the same weeks a year earlier\./,
    /to 3 October 2026 they counted 18 night-time detections, against 52 a year earlier\./,
  ],
  [
    "indicator_threshold / sea_ice",
    { rule: "indicator_threshold", params: { indicator: "sea_ice", hemisphere: "arctic" }, place: "Arctic sea ice", values: { extent_mkm2: 10.256, previous_low_mkm2: 10.458, previous_low_year: 2025, below_previous_mkm2: 0.203, average_mkm2: 11.947, years_compared: 47 }, confirm: { independence: "provider", source: "osisaf-sea-ice-index-v3", values: { extent_mkm2: 10.378, previous_low_mkm2: 10.541, previous_low_year: 2025 } } },
    /^Arctic sea ice covered 10\.256 million square kilometres on average over the five days to 26 September 2026\. That is the lowest for the date in the whole satellite record: 0\.203 million below the previous low of 10\.458 million, set in 2025\./,
    /OSI SAF works out ice cover on its own and also has a record low for the date, 10\.378 million square kilometres against 10\.541 million in 2025\./,
  ],
  [
    "indicator_threshold / marine_heatwave",
    { rule: "indicator_threshold", params: { indicator: "marine_heatwave" }, values: { sst_c: 26.32, climatology_c: 18.76, anomaly_c: 7.56, days_over: 14, max_anomaly_c: 7.67, threshold_c: 2.88 }, confirm: { independence: "sensor", source: "noaa-oisst-v2.1", values: { sst_c: 24.9, anomaly_c: 6.55, days_compared: 5 } } },
    /sea surface at Test Valley was 26\.32 °C on 26 September 2026, 7\.56 °C warmer than normal for the time of year \(18\.76 °C\)\. For 14 days in a row it had been over the line for a strong marine heatwave, which on that day was 2\.88 °C above normal\./,
    /over 5 of the same days it averaged 6\.55 °C above its own normal\. The two share some satellites\./,
  ],
  [
    "indicator_threshold / river_discharge, US gauge",
    { rule: "indicator_threshold", params: { indicator: "river_discharge" }, place: "Mississippi at Vicksburg", values: { discharge_m3s: 66068, season_high_m3s: 64713, season_high_year: 2011, season_mean_m3s: 29754, seasonal_ratio: 2.22, days_over: 2, years_compared: 20 }, confirm: { independence: "sensor", source: "usgs-water-data", values: { gauge_m3s: 50000, gauge_season_p95_m3s: 47289 } } },
    /^A river model shows a flow of 66,068 cubic metres a second for Mississippi at Vicksburg on 26 September 2026\. In the same weeks of the last 20 years the model never had more than 64,713, in 2011\. The average for the season is 29,754, so this is 2\.22 times normal\./,
    /gauge on this river recorded 50,000 cubic metres a second on 3 October 2026\. Nineteen in twenty same-season days in its own record stayed below 47,289\./,
  ],
  [
    "indicator_threshold / river_discharge, German gauge",
    { rule: "indicator_threshold", params: { indicator: "river_discharge" }, values: { discharge_m3s: 9100, season_high_m3s: 8800, season_high_year: 2011, season_mean_m3s: 2900, seasonal_ratio: 3.14, days_over: 2, years_compared: 20 }, confirm: { independence: "sensor", source: "wsv-pegelonline", values: { gauge_cm: 860, gauge_mean_high_cm: 835 } } },
    /3\.14 times normal/,
    /stood at 860 centimetres on 3 October 2026, which its operator, the German waterways service, rates as above mean high water\./,
  ],
  [
    "indicator_threshold / river_discharge, EONET flood",
    { rule: "indicator_threshold", params: { indicator: "river_discharge" }, values: { discharge_m3s: 47862, season_high_m3s: 45498, season_high_year: 2019, season_mean_m3s: 19850, seasonal_ratio: 2.41, days_over: 2, years_compared: 20 }, confirm: { independence: "provider", source: "nasa-eonet", values: { flood_km: 37.5 } } },
    /never had more than 45,498, in 2019\./,
    /NASA's natural-event tracker \(EONET\) lists a flood 37\.5 km away, dated 3 October 2026\./,
  ],
  [
    "indicator_threshold / air_quality",
    { rule: "indicator_threshold", params: { indicator: "air_quality" }, values: { pm25_daily_ugm3: 245, pm25_mean_ugm3: 225, days_over: 3, season_mean_ugm3: 99.6, season_p95_ugm3: 158.6, times_usual: 2.5, guideline_ugm3: 15, season_days_over_guideline_pct: 98 }, confirm: { independence: "sensor", source: "openaq-archive", values: { ground_mean_ugm3: 256.9, ground_before_ugm3: 185.1, ground_rise: 1.39, stations: 3 } } },
    /in Test Valley averaged 245 micrograms per cubic metre on 26 September 2026\. The same weeks of earlier years averaged 99\.6, and nineteen days in twenty stayed at or below 158\.6\. The last 3 days were all far above that line, averaging 225\..* The air here is above it on 98% of days at this time of year, so passing it is not what is new\./,
    /up to 3 monitors listed by OpenAQ averaged 256\.9 over the same days, 1\.39 times the typical level of 185\.1 in the month before\./,
  ],
  [
    "indicator_threshold / enso, El Niño",
    { rule: "indicator_threshold", params: { indicator: "enso" }, place: "Tropical Pacific", values: { oni_c: 1.8, consecutive_seasons: 6, phase_sign: 1 }, confirm: { independence: "method", source: "noaa-oisst-v2.1", summary: "OISST at one grid cell on the equator in the middle of the Niño3.4 box (0.125, -144.875) averaged 1.62 °C vs the same season of 2016–2025, 2026-07-05…2026-10-03.", values: { nino34_point_anomaly_c: 1.62 } } },
    /Oceanic Niño Index\) stood at 1\.8 °C above normal for the three-month season centred on September 2026\. It has been more than half a degree above normal for 6 overlapping seasons in a row\. NOAA calls it an El Niño once five such seasons follow one another\./,
    /read at a single point: NOAA's daily sea-surface temperature record at one grid cell on the equator, in the middle of the region the index covers\. In the weeks to 3 October 2026 that cell averaged 1\.62 °C above the average of the same weeks in 2016 to 2025\. That is not the index measured again: .* The check is only that both point the same way\.$/,
  ],
  [
    "indicator_threshold / enso, La Niña",
    { rule: "indicator_threshold", params: { indicator: "enso" }, place: "Tropical Pacific", values: { oni_c: -0.9, consecutive_seasons: 5, phase_sign: -1 }, confirm: { independence: "provider", source: "noaa-oisst", values: { nino34_point_anomaly_c: -0.74 } } },
    /stood at 0\.9 °C below normal .* NOAA calls it a La Niña once five such seasons follow one another\./,
    /that cell averaged 0\.74 °C below the average of the same weeks in the years just before\./,
  ],
  [
    "indicator_threshold / quake",
    { rule: "indicator_threshold", params: { indicator: "quake" }, title: "M7.1 earthquake — 85 km SSW of Kodiak, Alaska", place: "Global earthquakes", values: { magnitude: 7.1, depth_km: 22.4 }, confirm: { independence: "provider", source: "emsc-seismicportal", values: { emsc_magnitude: 7, distance_km: 11 } } },
    /^A magnitude 7\.1 earthquake struck on 26 September 2026 \(UTC\), 22\.4 km below the surface\. The US Geological Survey gives its location as: 85 km SSW of Kodiak, Alaska\./,
    /Europe's earthquake centre \(EMSC\) lists the same earthquake at magnitude 7, 11 km from the US position\./,
  ],
];

for (const [name, spec, seenRe, secondRe] of CASES) {
  test(`template: ${name}`, () => {
    const { n, seen, second } = narrate(spec);
    assert.match(seen!, seenRe);
    assert.match(second!, secondRe);
    assert.doesNotMatch(second!, GENERIC, "a known second signal gets its own sentence");
    assert.equal(n.confidence, spec.confirm!.independence === "method" ? "low" : "medium", "a template never claims high confidence");
    assert.ok(n.keyNumbers.some((k) => k.evidenceId === "ev-second") || Object.keys(spec.confirm!.values).every((k) => ["events", "reviewed"].includes(k)), "the second signal's numbers are cited");
    assert.ok(n.headline.includes(placeOf(finding(spec))) || /Arctic|El Niño|La Niña|Kodiak/.test(n.headline), "the headline names the place");
  });
}

test("template: flaring says what the registry establishes, and what its counts are counts of (the reviews of 2026-12-23)", () => {
  // The Al-Basrah case as production holds it: a source in no registry, in a box with one registered flare.
  // Its opening evidence read "vnfMatched 1, vnfYear 2024, new_flare 1" — the 1 counts the box, not this source.
  const basrah: Spec = { rule: "flaring", version: "2.0", place: "Al-Basrah District, Basra Governorate (Iraq)", values: { maxNights: 21, windowDays: 30, maxFrp: 15.76, detections: 66, lat: 30.7234, lon: 47.665, persistentClusters: 2, vnfMatched: 1, vnfYear: 2024, new_flare: 1 }, evidenceParams: { ...REGISTRY_FILES, industry: { available: false, radiusKm: 2, found: [] } }, confirm: { independence: "revisit", source: "firms-viirs", values: { clusters: 1, maxFrp: 9.47 } } };
  const old = narrate(basrah);
  assert.match(old.seen!, /It is one of 2 recurring heat sources in this case's own area, a box of at most half a degree on a side around it\. The 2024 yearly survey of gas flares lists a flare at 1 of the 2, but not at this one\.$/);
  assert.doesNotMatch(old.n.narrative, /small area shown|such sources/);
  assert.deepEqual(old.n.keyNumbers.filter((k) => /case's area|Of those/.test(k.label)).map((k) => [k.label, k.value]), [["Recurring heat sources in the case's area, this one included (count)", 2], ["Of those, listed as a flare in the yearly survey (count)", 1]]);
  // A case opened after the rename carries the same facts under names that say what they count.
  const { persistentClusters: _a, vnfMatched: _b, vnfYear: _c, ...rest } = basrah.values;
  const renamed = narrate({ ...basrah, values: { ...rest, sourcesInCaseBox: 2, registeredFlaresInCaseBox: 1, registryYear: 2024 } as Values });
  assert.equal(renamed.n.narrative, old.n.narrative);

  // No headline states flaring as a fact: a listed flare, a known site, or a possible new one.
  const heads = CASES.filter(([, x]) => x.rule === "flaring").map(([, x]) => narrate(x).n.headline);
  assert.deepEqual(heads.map((h) => h.split(" in Test")[0]!.split(" offshore")[0]), ["Recurring night-time heat at a listed gas flare", "Recurring night-time heat at a known flare site", "Possible new gas flare"]);
  for (const h of [...heads, old.n.headline]) assert.doesNotMatch(h, /[Gg]as flaring/);
  // The window's end and the last night lit are claimed only where the evidence states them in words.
  assert.match(old.seen!, /It was lit on 21 of the 30 nights checked\. The strongest/);
  const dated = narrate({ ...basrah, summary: "One night-time heat source at 30.7234°N 47.665°E: lit on 21 of the 30 nights 2026-08-28…2026-09-26 (last lit on the night of 2026-09-24), peak 15.76 MW, 66 detections (FRP ≥ 3 MW).", evidenceParams: { ...basrah.evidenceParams, window: { from: "2026-08-28", to: "2026-09-26", days: 30 } } });
  assert.match(dated.seen!, /It was lit on 21 of the 30 nights to 26 September 2026, most recently on 24 September 2026\./);
  // A listed flare is a flare on the survey's word, not the sensor's.
  assert.match(narrate(CASES.find(([n]) => n === "flaring / flare survey")![1]).n.narrative, /The heat seen now does not prove a gas flare: to these sensors a furnace or a kiln looks the same\. That this is a flare rests on the survey's record of a past year/);
  assert.match(old.n.narrative, /at a spot that the flare surveys and the catalogue named above do not list\./);
  // Every sentence the reviewer could not find evidence for is gone; the limits the rule lists are in the caveats.
  assert.match(old.n.caveats.join(" "), /Cloud and smoke hide a flame .* the nights counted as lit are a minimum\./);
  assert.match(narrate(CASES.find(([n]) => n === "flaring / flare survey")![1]).n.caveats.join(" "), /The survey figure is a total for a past year\. It shows the site is a listed flare, not that it burned in the nights counted here\./);
});

test("template: the El Niño second check is described as what it is — one grid cell, its own recent years, compared in sign only", () => {
  // As production holds it (case 01a2a091…): ONI 2.73 °C, one OISST cell at +4.61 °C against 2016–2025.
  const spec: Spec = { rule: "indicator_threshold", version: "2.0", params: { indicator: "enso" }, place: "Tropical Pacific", values: { oni_c: 2.73, consecutive_seasons: 6, phase_sign: 1 }, confirm: { independence: "method", source: "noaa-oisst-v2.1", summary: "OISST at the Niño3.4 centre (0.125, -144.875) averaged 4.61 °C vs the same season of 2016–2025, 2026-09-24…2026-12-05.", values: { nino34_point_anomaly_c: 4.61 } } };
  const { n, second } = narrate(spec);
  assert.match(second!, /one grid cell on the equator.* averaged 4\.61 °C above the average of the same weeks in 2016 to 2025\. That is not the index measured again: the index is the mean of the whole region against a thirty-year normal, and one cell on the equator swings more\./);
  assert.doesNotMatch(n.narrative, /centre of the same region|above normal in the weeks/);
  assert.ok(n.keyNumbers.some((k) => k.label === "Sea surface at one equatorial grid cell, against its own recent years (°C)" && k.value === 4.61));
  assert.match(n.caveats[0]!, /one grid cell, not the mean of the region.* Its size cannot be compared with the index\. It shows that both point the same way, not that the index value is confirmed\./);
  assert.doesNotMatch(n.caveats.join(" "), /shows the number holds up/, "the general sentence for a same-provider check would claim more than a sign");
  assert.equal(n.confidence, "low");
});

test("template: the limits a rule lists as blind spots reach the reader where they bear on the claim", () => {
  const caveats = (name: string) => narrate(CASES.find(([n]) => n === name)![1]).n.caveats.join(" ");
  assert.match(caveats("fires_in_protected / later pass"), /earlier years were counted by the same kind of instrument on a different satellite \(Suomi NPP\)/);
  assert.doesNotMatch(caveats("fires_in_protected / a case of rule version 2.0 (no record of earlier years, second look at any time)"), /Suomi NPP/, "no own-record comparison, no caveat about it");
  assert.match(caveats("forest_loss / pixel test on Earth Engine"), /looked at the few small cells with the most alerts, not at every alert/);
  assert.match(caveats("flaring_stopped / second dark period"), /A flare that was moved more than two kilometres counts as stopped here\./);
  const text = (rule: string, hazard?: number) => CASES.filter(([, x]) => x.rule === rule && (hazard === undefined || x.values.hazardCode === hazard)).map(([, x]) => narrate(x).n.caveats.join(" ")).join(" ");
  assert.match(text("methane_anomaly") || narrate({ rule: "methane_anomaly", values: { recentPpb: 1921.4, baselinePpb: 1893.2, deltaPpb: 28.2 } }).n.caveats.join(" "), /few usable pixels can swing by tens of parts per billion/);
  assert.match(text("weather_extreme", HAZARD_CODE.heat), /ERA5 also takes in station and satellite observations/);
  assert.match(text("weather_extreme", HAZARD_CODE.rain), /It smooths extreme rain/);
  assert.match(text("mpa_fishing"), /gridded copy of the reserve's outline.*zones inside a reserve with different rules are not told apart/);
  assert.match(text("indicator_threshold"), /misread melt ponds on the ice and cells along the coast/);
  // A quiet spell is a claim about these weeks in the watch box: not the season, not the park's legal boundary; one cluster is not "clusters".
  const quiet = narrate(CASES.find(([n]) => n === "improvement / fires_absent")![1]);
  assert.equal(quiet.n.headline, "No fire clusters around Test Valley in 60 days, against 4 in the same weeks a year earlier");
  assert.match(quiet.limits!, /a box around the place and not its legal boundary\. It says nothing about the rest of the fire season\./);
  assert.doesNotMatch(`${quiet.n.headline} ${quiet.n.narrative}`, /this season/);
});

test("template: every rule the watch runs, every kind and hazard it can emit, has a template (no generic text)", () => {
  assert.deepEqual([...TEMPLATE_RULES].sort(), [...RULES.keys()].sort());
  const covered = (rule: string, key: string, value: unknown) => CASES.some(([, s]) => s.rule === rule && (s.params?.[key] ?? s.values[key]) === value);
  for (const kind of IMPROVEMENT_KINDS) assert.ok(covered("improvement", "kind", kind), `improvement kind ${kind}`);
  for (const ind of INDICATOR_KINDS) assert.ok(covered("indicator_threshold", "indicator", ind), `threshold indicator ${ind}`);
  for (const [hazard, code] of Object.entries(HAZARD_CODE)) assert.ok(covered("weather_extreme", "hazardCode", code), `weather hazard ${hazard}`);

  // What no template knows is refused, never papered over.
  const refuses = (spec: Spec, re: RegExp) => assert.throws(() => templateNarration(finding(spec)), (e: unknown) => e instanceof TemplateError && re.test(e.message));
  refuses({ rule: "glacier_surge", values: { x: 1 } }, /no template for rule "glacier_surge"/);
  refuses({ rule: "constructor", values: { x: 1 } }, /no template for rule "constructor"/);
  refuses({ rule: "improvement", params: { kind: "rivers_cleaner" }, values: { x: 1 } }, /improvement: no template for kind "rivers_cleaner"/);
  refuses({ rule: "indicator_threshold", params: { indicator: "volcano" }, values: { x: 1 } }, /no template for indicator "volcano"/);
  refuses({ rule: "indicator_trend", version: "2.0", params: { indicator: "not-an-owid-slug" }, values: { value: 1 } }, /no template for indicator "not-an-owid-slug"/);
  refuses({ rule: "weather_extreme", values: { hazardCode: 9, tmaxC: 40 } }, /no template for hazard code 9/);
  // A case whose opening evidence lacks the template's numbers is refused too — no "undefined hectares".
  refuses({ rule: "forest_loss", values: { alerts: 420 } }, /lacks a number this template needs/);
});

test("template: every OWID indicator the trend rule tracks reads correctly, in both directions", () => {
  assert.ok(INDICATORS.length > 10);
  for (const ind of INDICATORS) {
    for (const before of [38.5, 30.2]) {
      const spec: Spec = {
        rule: "indicator_trend",
        version: "2.0",
        params: { indicator: ind.slug },
        // As the rule writes them (indicatorTrend.ts): the unit and release date come from the source's metadata.
        evidenceParams: { indicator: ind.slug, unit: "(1970 = 1)", released: "2026-09-30" },
        title: `${ind.label}: 34.2 (1970 = 1) in 2023, against ${before} in 2013`,
        summary: `${ind.label}: 34.2 (1970 = 1) in 2023. Published by ${ind.upstream}; read through Our World in Data, series updated 2026-09-30.`,
        place: "World",
        values: { value: 34.2, year: 2023, previous: 35.1, previousYear: 2022, tenYearsAgo: before, tenYearsAgoYear: 2013, step: 0.1 },
        confirm: { independence: "statistic", source: "owid-grapher-metadata", values: {} },
      };
      const { n, seen, second } = narrate(spec);
      const down = before > 34.2;
      const improving = down === (ind.betterWhen === "down");
      assert.ok(seen!.startsWith(`${ind.label} stood at 34.2 (1970 = 1) in 2023. In 2013 it was ${before}, so it has ${improving ? "improved" : "worsened"} over that time. In 2022 it was 35.1`), `${ind.slug}: ${seen}`);
      assert.equal(/the latest step went the other way/.test(seen!), !down, ind.slug);
      assert.ok(seen!.endsWith(`The source is ${ind.upstream}; we read it through Our World in Data, which last updated the series on 30 September 2026.`), ind.slug);
      assert.match(second!, /^This is a published statistic, not something we detected, and there is no second measurement of it\./);
      assert.equal(n.confidence, "low");
      assert.ok(!/confirmed|per decade|revised it/.test(n.narrative), ind.slug);
    }
  }
  // A step no larger than the last published decimal is rounding (Red List Index 0.75 → 0.74), and 1.0 cases are not written up.
  const rli = { rule: "indicator_trend", version: "2.0", params: { indicator: "red-list-index" }, evidenceParams: { unit: "index", released: "2026-07-31" }, summary: "Published by IUCN / BirdLife via UN SDG 15.5.1.", place: "World", values: { value: 0.74, year: 2025, previous: 0.75, previousYear: 2024, tenYearsAgo: 0.77, tenYearsAgoYear: 2015, step: 0.01 } };
  assert.match(narrate(rli).seen!, /stood at 0\.74 in 2025\. .* The difference to 2024 \(0\.75\) is no larger than the rounding of the series/);
  assert.throws(() => templateNarration(finding({ ...rli, version: "1.0" })), /superseded/);
});

test("template: monitors on the ground are never called a satellite", () => {
  const air = CASES.find(([, x]) => x.confirm?.source === "openaq-archive")![1];
  assert.ok(!/satellite/.test(narrate(air).n.caveats.join(" ")));
});

test("template: an unconfirmed case says so; an unknown shape of second signal gets a true generic sentence", () => {
  const candidate = narrate({ rule: "methane_anomaly", values: { recentPpb: 1921.4, baselinePpb: 1893.2, deltaPpb: 28.2 } });
  assert.equal(candidate.second, "No second signal has confirmed this yet, so it is a single observation.");
  assert.equal(candidate.n.caveats.at(-1), "No second signal has confirmed this yet.");
  assert.equal(candidate.n.confidence, "low");
  assert.ok(candidate.n.keyNumbers.every((k) => k.evidenceId === "ev-open"));

  const revisit = narrate({ rule: "methane_anomaly", values: { recentPpb: 1921.4, baselinePpb: 1893.2, deltaPpb: 28.2 }, confirm: { independence: "revisit", source: "sentinel-5p-l2-ch4", values: { deltaPpb: 25 } } });
  assert.equal(revisit.second, "The second signal is the same source at a later time (sentinel-5p-l2-ch4), dated 3 October 2026. It is listed with the evidence.");
  assert.match(revisit.n.caveats.join(" "), /It shows the signal lasted, not that a different instrument agrees\./);
});

test("template: deterministic; honest identity; control areas and wider patterns are said out loud; limits hold", () => {
  const spec = CASES[0]![1];
  const f = finding(spec);
  assert.deepEqual(templateNarration(f), templateNarration(f));
  assert.equal(templateActor("forest_loss"), "template:forest_loss@3.0");
  assert.equal(templateActor("fires_in_protected"), "template:fires_in_protected@4.0");

  // El Niño context becomes a caveat; a ring ratio below 1 is called a wider pattern.
  const first = narrate(spec);
  assert.match(first.n.caveats[0]!, /An El Niño was under way when this was seen \(index 1\.8 °C\)/);
  const wider = narrate({ ...spec, context: ring("alert ha per deg²", 0.62) });
  assert.match(wider.n.caveats.join(" "), /part of a wider pattern, not a local spike/);
  assert.match(wider.seen!, /0\.62 times the level in the surrounding 25 km/);

  const control = narrate({ ...spec, tags: ["control"] });
  assert.match(control.limits!, /This area is a control, picked because nothing should happen there/);

  // The watchlist's bookkeeping suffix is not part of a place name.
  assert.equal(placeOf(finding({ ...spec, place: "Flare field near Rumaila — 12 persistent sources" })), "Rumaila");
  assert.equal(placeOf(finding({ ...spec, place: "Kayapó — indigenous territory" })), "Kayapó");

  // A place name too long for the full headline falls back to the short one; nothing passes the schema's limits.
  const long = narrate({ ...spec, place: "Parque Nacional Natural Serranía de Chiribiquete y Reserva Forestal de la Amazonía Colombiana" });
  assert.ok(long.n.headline.length <= 120);
  assert.ok(long.n.narrative.length <= 1200);
  assert.match(long.n.headline, /^Forest loss at Parque Nacional/);
});

test("site: a case page says truthfully how its text was produced", () => {
  const f = finding(CASES[0]![1]);
  const by = (narration: Record<string, unknown>) => writtenBy({ ...f, narration } as unknown as Finding);
  assert.match(by({ actor: "template:forest_loss@1.0", template: { name: "forest_loss", version: "1.0" } }), /^Written by a fixed template straight from the measurements below: no AI chose the words or the numbers\. A separate AI reviewer then checked it/);
  assert.match(by({ actor: "model:claude-opus-5", model: { id: "claude-opus-5" } }), /^Written by AI, then checked by a separate reviewer/);
});

test("template: a flaring case opened under the superseded 1.0 checks is never written up", () => {
  for (const rule of ["flaring", "flaring_stopped"]) assert.throws(() => templateNarration(finding({ rule, values: { maxNights: 5 } })), /superseded: the place must be judged again under 2\.0/);
});
