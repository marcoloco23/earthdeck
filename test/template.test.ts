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
  independence: "sensor" | "provider" | "revisit" | "method";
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
    evidence: [ev("ev-open", s.source ?? "test-source", OPENED, s.values, { summary: s.summary, method: s.evidenceParams }), ...(s.also ?? []).map((v, i) => ev(`ev-also-${i}`, "test-source-b", OPENED, v))],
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
    /saw a steady heat source in Test Valley, at 31\.2104° N, 48\.9516° E\. It was lit on 21 of the 30 nights checked, most recently on 26 September 2026\. The strongest of its 47 readings was 142\.6 megawatts of radiant heat\. 3 such sources, this one included,/,
    /the 2024 yearly survey of gas flares \(VIIRS Nightfire\) lists a flare 0\.38 kilometres from this spot\. It burned about 0\.412 billion cubic metres of gas that year, at a flame temperature of 1,684 kelvin\./,
  ],
  [
    "flaring / site known from another year, later pass",
    { rule: "flaring", version: "2.0", place: "offshore Angola", values: { maxNights: 16, windowDays: 30, maxFrp: 44.39, detections: 40, lat: -6.8611, lon: -12.3911, persistentClusters: 1, vnfMatched: 0, vnfYear: 2024, new_flare: 0, catalogueKm: 0.06, catalogueYears: 2, catalogueLastYear: 2025, catalogueBcm: 0.206 }, evidenceParams: { ...REGISTRY_FILES, industry: { available: false, radiusKm: 2, found: [] } }, confirm: { independence: "revisit", source: "firms-viirs", values: { clusters: 1, maxFrp: 97.3 } } },
    /heat source offshore Angola, at 6\.8611° S, 12\.3911° W\..*It is not new: the 2012–2025 catalogue of flare sites lists one 0\.06 kilometres away, seen burning in 2 of those years, last in 2025\. The 2024 yearly survey does not list it as a flare\. We could not check a map for steelworks/,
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
    { rule: "weather_extreme", values: { hazardCode: HAZARD_CODE.heat, tmaxC: 41.3, anomalyC: 8.2, normalC: 33.1, absC: 40, anomalyThresholdC: 7, runDays: 3 }, confirm: { independence: "provider", source: "era5", values: { era5HotDays: 3, era5PeakTmaxC: 40.8 } } },
    /day's high in Test Valley at 41\.3 °C on 26 September 2026, 8\.2 °C above the long-term normal of 33\.1 °C for the date\. The heat threshold for this place \(40 °C, or 7 °C above normal\) had been passed on 3 days in a row\. These are model values/,
    /ERA5 climate record also puts 3 of the flagged days over the threshold, with a peak of 40\.8 °C\./,
  ],
  [
    "weather_extreme / heat, a hot day weeks later",
    { rule: "weather_extreme", values: { hazardCode: HAZARD_CODE.heat, tmaxC: 41.3, runDays: 1 }, confirm: { independence: "revisit", source: "open-meteo", datetime: "2026-11-14T00:00:00Z", values: { tmaxC: 40.2 } } },
    /day's high in Test Valley at 41\.3 °C on 26 September 2026\. The heat threshold for this place had been passed on 1 day in a row\./,
    /on 14 November 2026 the day's high was 40\.2 °C, again over the threshold\. That is more than two weeks after the first reading, so it may be a separate spell rather than the same one\./,
  ],
  [
    "weather_extreme / cyclone",
    { rule: "weather_extreme", title: "Hurricane Nine (category 2): forecast cone over Test Valley", source: "noaa-nhc", values: { hazardCode: HAZARD_CODE.cyclone, maxWindKt: 90, category: 2, peakCategory: 3 }, confirm: { independence: "provider", source: "nasa-eonet", values: { events: 1 } } },
    /^Hurricane Nine has a forecast path that crosses Test Valley, according to an advisory from the US hurricane centre dated 26 September 2026\. Its winds were 90 knots \(category 2\), and it was forecast to reach category 3\./,
    /NASA's natural-event tracker \(EONET\) also lists an open severe-storm event.*a separate pipeline, not a separate observation\./,
  ],
  [
    "weather_extreme / rain, river model",
    { rule: "weather_extreme", values: { hazardCode: HAZARD_CODE.rain, precipMm: 182.4, thresholdMm: 100 }, confirm: { independence: "provider", source: "glofas", values: { dischargeM3s: 5230, dischargeVsMean: 3.4 } } },
    /rainfall in Test Valley at 182\.4 millimetres on 26 September 2026, over this place's threshold of 100 millimetres in a day\. It is a model value/,
    /GloFAS river model shows the nearest river at 5,230 cubic metres a second, 3\.4 times its usual flow\./,
  ],
  [
    "weather_extreme / rain, later day",
    { rule: "weather_extreme", values: { hazardCode: HAZARD_CODE.rain, precipMm: 182.4, thresholdMm: 100 }, confirm: { independence: "revisit", source: "open-meteo", values: { precipMm: 120.5 } } },
    /182\.4 millimetres/,
    /same weather model on a later day: on 3 October 2026 it again showed 120\.5 millimetres in a day\.$/,
  ],
  [
    "mpa_fishing / inset check",
    { rule: "mpa_fishing", params: { mpaName: "Phoenix Islands Protected Area", legalNote: "Commercial fishing has been banned in the whole reserve since 2015." }, values: { hours: 312, days: 30, activeDays: 12, flagStates: 3, reserveHours: 540 }, confirm: { independence: "method", source: "gfw-fishing-effort", values: { insetHours: 205, insetSharePct: 66 } } },
    /about 312 hours of apparent fishing inside Phoenix Islands Protected Area in the 30 days to 26 September 2026\. Vessels were active on 12 of those days and were registered in 3 flag states\..*Global Fishing Watch.*Across the whole reserve the figure was 540 hours\./,
    /205 of those hours \(66%\) lie well inside the area, away from its edge/,
  ],
  [
    "mpa_fishing / later period",
    { rule: "mpa_fishing", values: { hours: 312, days: 30, activeDays: 12, flagStates: 1 }, confirm: { independence: "revisit", source: "gfw-fishing-effort", values: { hours: 96, days: 14 } } },
    /inside Test Valley .* registered in 1 flag state\./,
    /96 more hours of apparent fishing in the 14 days after\./,
  ],
  [
    "improvement / fires_absent",
    { rule: "improvement", params: { kind: "fires_absent" }, tags: ["improvement"], values: { windowDays: 60, clusters_now: 0, clusters_year_ago: 4, hot_now: 3, hot_year_ago: 57, ring_detections: 212 }, confirm: { independence: "revisit", source: "firms-viirs", values: { clusters_now: 0, hot_now: 2 } } },
    /^Good news, if it holds\. In the 60 days to 26 September 2026, .* found no cluster of strong fires in the watch area at Test Valley\. In the same weeks a year earlier it found 4 clusters and 57 strong heat detections\. This year it found 3 strong detections, none of them clustered\. The sensor was working: it recorded 212 detections/,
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
    { rule: "indicator_threshold", params: { indicator: "sea_ice", hemisphere: "antarctic" }, values: { extent_mkm2: 16.842, p10_mkm2: 17.615, below_p10_mkm2: 0.773, anomaly_mkm2: -1.204 }, confirm: { independence: "revisit", source: "nsidc-sea-ice-index", values: { extent_mkm2: 16.9, below_p10_mkm2: 0.701 } } },
    /^Antarctic sea ice covered 16\.842 million square kilometres on 26 September 2026\. That is 0\.773 million below the line that nine in ten of the reference years stayed above on this date \(17\.615 million\), and 1\.204 million below their average\./,
    /on 3 October 2026 the ice covered 16\.9 million square kilometres, still 0\.701 million below that line\./,
  ],
  [
    "indicator_threshold / marine_heatwave",
    { rule: "indicator_threshold", params: { indicator: "marine_heatwave" }, values: { sst_c: 30.42, anomaly_c: 2.31, climatology_c: 28.11, threshold_c: 1.5, days_over: 12, max_anomaly_c: 2.87 }, confirm: { independence: "revisit", source: "noaa-oisst", values: { anomaly_c: 2.05, days_over: 15 } } },
    /sea surface at Test Valley was 30\.42 °C on 26 September 2026, 2\.31 °C warmer than normal for the time of year \(28\.11 °C\)\. It had been at least 1\.5 °C above normal for 12 days in a row, with a peak of 2\.87 °C above normal\./,
    /on 3 October 2026 the water was still 2\.05 °C above normal, 15 days in a row\./,
  ],
  [
    "indicator_threshold / river_discharge, later day",
    { rule: "indicator_threshold", params: { indicator: "river_discharge" }, place: "Ganges at Farakka", values: { discharge_m3s: 48210, mean_m3s: 11320, ratio: 4.26, seasonal_ratio: 1.84 }, confirm: { independence: "revisit", source: "glofas", values: { discharge_m3s: 46900, ratio: 4.14 } } },
    /^A river model shows a flow of 48,210 cubic metres a second for Ganges at Farakka on 26 September 2026\. That is 4\.26 times the long-term average of 11,320, and 1\.84 times the usual level for the month\./,
    /on 3 October 2026 the flow was 46,900 cubic metres a second, 4\.14 times the average\./,
  ],
  [
    "indicator_threshold / river_discharge, EONET flood",
    { rule: "indicator_threshold", params: { indicator: "river_discharge" }, values: { discharge_m3s: 48210, mean_m3s: 11320, ratio: 4.26 }, confirm: { independence: "provider", source: "nasa-eonet", values: { flood_km: 37.5 } } },
    /4\.26 times the long-term average of 11,320\./,
    /NASA's natural-event tracker \(EONET\) lists an open flood event 37\.5 km away\./,
  ],
  [
    "indicator_threshold / air_quality",
    { rule: "indicator_threshold", params: { indicator: "air_quality" }, values: { pm25_daily_ugm3: 162.4, guideline_ugm3: 15, times_guideline: 10.8, days_over: 6, pm25_mean_ugm3: 141.3, pm25_max_ugm3: 188.9 }, confirm: { independence: "revisit", source: "cams", values: { pm25_daily_ugm3: 133.7, days_over: 9 } } },
    /in Test Valley averaged 162\.4 micrograms per cubic metre on 26 September 2026, 10\.8 times the World Health Organization's daily guideline of 15\. The guideline had been passed on 6 days in a row\. Over the model's last full days the average was 141\.3 and the worst day 188\.9\./,
    /on 3 October 2026 the level was 133\.7 micrograms per cubic metre, still above the guideline \(9 days in a row\)\./,
  ],
  [
    "indicator_threshold / enso, El Niño",
    { rule: "indicator_threshold", params: { indicator: "enso" }, place: "Tropical Pacific", values: { oni_c: 1.8, consecutive_seasons: 6, phase_sign: 1 }, confirm: { independence: "provider", source: "noaa-oisst", values: { nino34_point_anomaly_c: 1.62 } } },
    /Oceanic Niño Index\) stood at 1\.8 °C above normal for the three-month season centred on September 2026\. It has been more than half a degree above normal for 6 overlapping seasons in a row, which is how NOAA defines an El Niño\./,
    /averaged 1\.62 °C above normal in the weeks to 3 October 2026\./,
  ],
  [
    "indicator_threshold / enso, La Niña",
    { rule: "indicator_threshold", params: { indicator: "enso" }, place: "Tropical Pacific", values: { oni_c: -0.9, consecutive_seasons: 5, phase_sign: -1 }, confirm: { independence: "provider", source: "noaa-oisst", values: { nino34_point_anomaly_c: -0.74 } } },
    /stood at 0\.9 °C below normal .* which is how NOAA defines a La Niña\./,
    /averaged 0\.74 °C below normal/,
  ],
  [
    "indicator_threshold / quake",
    { rule: "indicator_threshold", params: { indicator: "quake" }, title: "M7.1 earthquake — 85 km SSW of Kodiak, Alaska", place: "Global earthquakes", values: { magnitude: 7.1, depth_km: 22.4 }, confirm: { independence: "method", source: "usgs-fdsn", values: { reviewed: 1, sig: 812 } } },
    /^A magnitude 7\.1 earthquake struck on 26 September 2026 \(UTC\), 22\.4 km below the surface\. The US Geological Survey gives its location as: 85 km SSW of Kodiak, Alaska\./,
    /its seismologists have reviewed the event and rate its significance at 812 on their own scale\./,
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
    assert.ok(n.headline.includes(placeOf(finding(spec))) || /Antarctic|El Niño|La Niña|Kodiak|Phoenix Islands/.test(n.headline), "the headline names the place");
  });
}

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
  refuses({ rule: "indicator_trend", params: { indicator: "not-an-owid-slug" }, values: { value: 1 } }, /no template for indicator "not-an-owid-slug"/);
  refuses({ rule: "weather_extreme", values: { hazardCode: 9, tmaxC: 40 } }, /no template for hazard code 9/);
  // A case whose opening evidence lacks the template's numbers is refused too — no "undefined hectares".
  refuses({ rule: "forest_loss", values: { alerts: 420 } }, /lacks a number this template needs/);
});

test("template: every OWID indicator the trend rule tracks reads correctly, in both directions", () => {
  assert.ok(INDICATORS.length > 10);
  for (const ind of INDICATORS) {
    for (const trend of [-4.3, 6.1]) {
      const spec: Spec = {
        rule: "indicator_trend",
        params: { indicator: ind.slug },
        // As the rule writes them (indicatorTrend.ts): label and unit in the title, the upstream in the summary.
        title: `${ind.label} at 34.2 (${ind.unit}) in 2023`,
        summary: `${ind.label}: 2023 = 34.2 ${ind.unit}. Upstream: ${ind.upstream}.`,
        place: "World",
        values: { value: 34.2, year: 2023, previous: 35.1, changePct: -2.56, pctPerDecade: trend },
        confirm: { independence: "method", source: "owid", values: { value: 34.2, year: 2023 } },
      };
      const { n, seen, second } = narrate(spec);
      const improving = trend > 0 === (ind.betterWhen === "up");
      assert.ok(seen!.startsWith(`${ind.label} stood at 34.2 (${ind.unit}) in 2023, down from 35.1 in the reading before. `), ind.slug);
      assert.match(seen!, new RegExp(`the trend is ${improving ? "improving" : "worsening"}: ${trend < 0 ? "down 4\\.3" : "up 6\\.1"}% per decade\\.`), ind.slug);
      assert.ok(seen!.endsWith(`The series is published by ${ind.upstream} and read through Our World in Data.`), ind.slug);
      // The latest step (down) is called out when it runs against the ten-year direction.
      assert.equal(/The latest year moved the other way/.test(seen!), (ind.betterWhen === "down") !== improving, ind.slug);
      assert.match(second!, /the value was unchanged, so the publisher had not revised it\. It shows the number is stable; it is not an independent measurement\./);
      assert.equal(n.confidence, "low");
    }
  }
});

test("template: an unconfirmed case says so; an unknown shape of second signal gets a true generic sentence", () => {
  const candidate = narrate({ rule: "methane_anomaly", values: { recentPpb: 1921.4, baselinePpb: 1893.2, deltaPpb: 28.2 } });
  assert.equal(candidate.second, "No second signal has confirmed this yet, so it is a single observation.");
  assert.deepEqual(candidate.n.caveats, ["No second signal has confirmed this yet."]);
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
  assert.equal(templateActor("forest_loss"), "template:forest_loss@2.0");
  assert.equal(templateActor("fires_in_protected"), "template:fires_in_protected@3.0");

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
