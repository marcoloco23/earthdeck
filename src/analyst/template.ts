// The template narrator: the public narration of a finding, written by fixed, versioned
// sentence templates from the finding's own structured evidence. No model is called, so it
// costs nothing and cannot invent a number. One template per rule (and per variant where a
// rule has several); a rule or variant without a template throws instead of getting generic
// text. The output is the same `Narration` contract a model narrator must meet and passes
// through the same `faithfulness` checks; a separate model then reviews it (analyst.ts).
//
// Every template says, in this order: what was seen (by which sensor, with numbers, units,
// date and place), what the second signal was, and what the case does not prove.

import { indicator as owidIndicator } from "../clients/owid.js";
import type { Evidence, Finding } from "../ledger/schema.js";
import { inPlace } from "../watch/rules/flaring.js";
import { moved, unitText } from "../watch/rules/indicatorTrend.js";
import { closureOf } from "../watch/rules/mpaFishing.js";
import { HAZARD_CODE } from "../watch/rules/weatherExtreme.js";
import { isControl, narrationSchema, type Narration } from "./checks.js";

/** Bump on any wording change: the version is part of the writer's identity in the ledger. */
export const TEMPLATE_VERSION = "1.0";

/**
 * Templates reworded on their own since then. 2026-12-23: each template now carries the limits its
 * rule lists as blind spots where they bear on the claim; flaring and the El Niño check say exactly
 * what their second look is. A case that is narrated but not yet published is written again under
 * the new version and reviewed again (analyst.ts, `rewritten`); published text changes only by a correction.
 */
const REWORDED: Record<string, string> = {
  extreme_fire: "2.0",
  fires_in_protected: "4.0",
  flaring: "2.0",
  flaring_stopped: "2.0",
  forest_loss: "3.0",
  improvement: "3.0",
  indicator_threshold: "3.0",
  indicator_trend: "4.0",
  methane_anomaly: "2.0",
  mpa_fishing: "3.0",
  weather_extreme: "3.0",
};
export const templateVersion = (rule: string) => REWORDED[rule] ?? TEMPLATE_VERSION;

/** The ledger actor of a template narration: `template:<rule>@<version>`. */
export const templateActor = (rule: string) => `template:${rule}@${templateVersion(rule)}`;

/** A case the templates cannot write about — never papered over with generic text. */
export class TemplateError extends Error {}

type V = Record<string, number | undefined>;
type KeyNumber = [label: string, value: number | undefined, from: Evidence];

interface Draft {
  /** First that fits 120 characters wins. */
  headline: string[];
  /** What was seen, by which sensor. */
  seen: string;
  /** Optional detail, dropped from the end when the narrative would pass 1200 characters. */
  extra?: (string | null | false | undefined)[];
  /** The second signal, when the template knows its shape (else a generic sentence is used). */
  second?: string | null;
  /** What the case does not prove. */
  limits: string;
  numbers: KeyNumber[];
  caveats?: (string | null | false | undefined)[];
  /** What the second check is worth, where the general sentence for its kind would say more than it shows. */
  secondCaveat?: string;
}

/** What every template is given. */
interface Case {
  f: Finding;
  /** The opening observation: its numbers are the ones the title and the confirmation refer to. */
  e: Evidence;
  v: V;
  /** The confirming signal (null while a case is still a candidate). */
  sig: Evidence | null;
  c: V;
  /** How the second signal is independent: sensor | provider | revisit | method | human. */
  ind: string | null;
  p: Record<string, unknown>;
  place: string;
}

// ---- Words and numbers -----------------------------------------------------------------------

/** A number as a reader sees it ("18,977", "232.05"), rounded the way checks.ts accepts; the sign is worded, not printed. */
function n(v: number | undefined, dec = 2): string {
  if (v === undefined || !Number.isFinite(v)) throw new TemplateError("the evidence lacks a number this template needs");
  const f = 10 ** dec;
  return (Math.round(Math.abs(v) * f) / f).toLocaleString("en-US", { maximumFractionDigits: dec });
}

/** "26 September 2026" (UTC). */
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const month = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const s = (count: number | undefined) => (count === 1 ? "" : "s");
const numParam = (p: Record<string, unknown>, key: string): number | undefined => (typeof p[key] === "number" && Number.isFinite(p[key]) ? (p[key] as number) : undefined);

/** The place a case is about: the watch area's name without the watchlist's bookkeeping suffixes. */
export function placeOf(f: Finding): string {
  const name = f.aoi?.name ?? f.aoi?.id ?? "the watch area";
  return (/^Flare field near (.+?) — /.exec(name)?.[1] ?? name).replace(/ — .*$/, "").trim();
}

const INDEPENDENCE: Record<string, string> = {
  sensor: "a different instrument",
  provider: "a different data provider",
  revisit: "the same source at a later time",
  method: "the same data checked a different way",
  human: "a human check",
  statistic: "the publisher's release record",
};

/** The second signal when a template has no sentence for its shape: true for any confirmation. */
function genericSecond(k: Case): string {
  if (!k.sig || !k.ind) return "No second signal has confirmed this yet, so it is a single observation.";
  return `The second signal is ${INDEPENDENCE[k.ind] ?? "another check"} (${k.sig.source}), dated ${day(k.sig.datetime)}. It is listed with the evidence.`;
}

/** A revisit long after the first reading is a new spell, not the same one seen twice — say so. */
const muchLater = (first: Evidence, second: Evidence) =>
  Date.parse(second.datetime) - Date.parse(first.datetime) > 14 * 86_400_000 ? " That is more than two weeks after the first reading, so it may be a separate spell rather than the same one." : "";

/** Baselines that are a density (per deg²), so "per unit area" is the right reading of their ratio. */
const PER_AREA = /per deg/;

/** How this place compares with its surroundings, when the rule measured a neighbourhood ring. */
function baseline(f: Finding): string | null {
  const b = f.context?.baseline;
  if (!b || typeof b.ratio !== "number" || !PER_AREA.test(b.metric)) return null;
  return `Per unit area that is ${n(b.ratio)} times the level in the surrounding ${n(b.ringKm, 0)} km.`;
}

const ndvi = (k: Case) =>
  k.c.deltaNdvi === undefined
    ? null
    : `Sentinel-2 optical images show the vegetation greenness index (NDVI) ${k.c.deltaNdvi < 0 ? "fell" : "rose"} by ${n(k.c.deltaNdvi, 3)} over the same area` +
      (k.c.validPctA !== undefined && k.c.validPctB !== undefined ? `, in images that were ${n(k.c.validPctA, 0)}% and ${n(k.c.validPctB, 0)}% free of cloud` : "");

/** The pixel test: the alerted ground itself against forest beside it that had no alerts, same dates. */
const pixelTest = (k: Case) =>
  k.c.alertedDeltaNdvi === undefined || k.c.controlDeltaNdvi === undefined || k.c.confirmedLossHa === undefined
    ? null
    : `Sentinel-2 optical images from before and after were compared on the alerted ground itself. Its greenness index (NDVI) ${k.c.alertedDeltaNdvi < 0 ? "fell" : "rose"} by ${n(Math.abs(k.c.alertedDeltaNdvi), 3)}, ` +
      `while forest beside it that had no alerts ${k.c.controlDeltaNdvi < 0 ? "fell" : "rose"} by ${n(Math.abs(k.c.controlDeltaNdvi), 3)} over the same dates, so the season does not explain it. ` +
      `About ${n(k.c.confirmedLossHa, 0)} hectares lost vegetation` +
      (k.c.radarAndOpticalPixels !== undefined && k.c.alertedPixels !== undefined && k.c.radarAndOpticalPixels > 0
        ? `. Radar and optical alert systems both flagged ${n(k.c.radarAndOpticalPixels, 0)} of the ${n(k.c.alertedPixels, 0)} alerted pixels`
        : "");

// ---- The templates ---------------------------------------------------------------------------

/** The place against its own past (forest_loss 2.0): the test that opened the case, in its numbers. */
function ownRecord(v: V, days: number | undefined): string | null {
  if (v.record_ha === undefined || v.history_years === undefined) return null;
  const past = `the ${n(v.history_years, 1)} years before`;
  if (v.record_ha === 0 || v.times_record === undefined) return `The same area had no such alerts at all in ${past}.`;
  return `That is ${n(v.times_record)} times the most the same area had in any ${days ? `${n(days, 0)} days` : "period of that length"} of ${past} (${n(v.record_ha)} hectares).`;
}

function forestLoss(k: Case): Draft {
  const { v, c, e, p, place } = k;
  const days = numParam(p, "days");
  const span = days ? `in the ${n(days, 0)} days to ${day(e.datetime)}` : `in the period to ${day(e.datetime)}`;
  const enso = k.f.context?.enso;
  return {
    headline: [`Forest loss at ${place}: ${n(v.ha, 0)} hectares of alerts${days ? ` in ${n(days, 0)} days` : ""}`, `Forest loss at ${place}`],
    seen:
      `Satellite deforestation alerts covered ${n(v.ha)} hectares in the watch area at ${place} ${span}. ` +
      `The alerts come from Global Forest Watch, which combines several satellite alert systems. It counted ${n(v.alerts, 0)} alert pixels` +
      `${typeof p.minConfidence === "string" ? ` of ${p.minConfidence} confidence or better` : ""}.`,
    extra: [ownRecord(v, days), v.highest_ha !== undefined && `Of the area, ${n(v.highest_ha)} hectares carry the highest confidence.`, baseline(k.f)],
    second: k.ind === "sensor" && ndvi(k) ? `A second, different satellite agrees: ${ndvi(k)}.` : pixelTest(k) ? `A separate check on later satellite passes agrees. ${pixelTest(k)}.` : null,
    limits:
      "This shows that tree cover was lost. It does not show why, or by whom: fire, storm damage, drought, legal harvesting and plantation cycles can look the same from space. " +
      "The alerts cover the tropics only and can run one to two weeks behind.",
    numbers: [
      ["Alerted area (hectares)", v.ha, e],
      ["Alert pixels (count)", v.alerts, e],
      ["Highest-confidence area (hectares)", v.highest_ha, e],
      ["Most in any such period of the years before (hectares)", v.record_ha, e],
      ["Years of alerts compared with (count)", v.history_years, e],
      ...(k.sig ? ([["Greenness (NDVI) change", c.deltaNdvi, k.sig], ["Greenness (NDVI) change on alerted ground", c.alertedDeltaNdvi, k.sig], ["Greenness (NDVI) change on forest beside it", c.controlDeltaNdvi, k.sig], ["Vegetation lost (hectares)", c.confirmedLossHa, k.sig], ["Cloud-free pixels, earlier images (%)", c.validPctA, k.sig], ["Cloud-free pixels, later images (%)", c.validPctB, k.sig]] as KeyNumber[]) : []),
    ],
    caveats: [
      enso && /ni[ñn]o/i.test(enso.phase) && `An ${enso.phase} was under way when this was seen (index ${n(enso.oni)} °C): drought can lower greenness without any clearing.`,
      pixelTest(k) && "The optical check looked at the few small cells with the most alerts, not at every alert; scattered clearings elsewhere in the area were not checked one by one.",
      v.record_ha !== undefined && "Alerts take weeks to reach high confidence, so the current period is still filling in while the earlier years it is compared with are complete.",
    ],
  };
}

const FIRE_SENSOR: Record<string, string> = {
  VIIRS_NOAA20: "VIIRS on the NOAA-20 satellite",
  VIIRS_NOAA21: "VIIRS on the NOAA-21 satellite",
  VIIRS_SNPP: "VIIRS on the Suomi NPP satellite",
  MODIS: "a different sensor (MODIS, on the Terra and Aqua satellites)",
};

function firesInProtected(k: Case): Draft {
  const { v, c, e, p, ind, sig } = k;
  // Cases opened before rule version 2.0 were counted in a box, not inside the boundary: no text for those.
  const area = (e.method.params?.boundary as { name?: string } | undefined)?.name;
  if (!area) throw new TemplateError("fires_in_protected: the evidence does not say which legal boundary the detections are inside");
  const days = numParam(p, "dayRange");
  const minFrp = numParam(p, "minFrp");
  const km = numParam(p, "confirmKm");
  const count = `${n(v.detections, 0)} strong heat detection${s(v.detections)}`;
  const hours = numParam(p, "revisitHours");
  const again =
    `${n(c.detections ?? 0, 0)} strong heat detection${s(c.detections)} inside the same boundary, ${km ? `${hours && sig?.method.params?.minHoursApart !== undefined ? `each within ${n(km)} kilometres of one of the first and at least ${n(hours)} hours apart from it` : `all within ${n(km)} kilometres of the first ones`}` : "near the first ones"}`;
  // The test that opened the case (3.0): this boundary's own record, year by year. Years are printed as years.
  const record = v.earlierYears !== undefined && v.earlierYearsFrom !== undefined ? `the ${n(v.earlierYears, 0)} earlier years on record (from ${v.earlierYearsFrom})` : null;
  const own = !record
    ? null
    : v.earlierYearsPeak === 0
      ? `None of ${record} had any there.`
      : v.earlierYearsHigher === 0
        ? `That is more than in any ${days ? `${n(days, 0)} days` : "such period"} of ${record}, when the most was ${n(v.earlierYearsPeak, 0)}, in ${v.earlierYearsPeakYear}.`
        : `Only ${n(v.earlierYearsHigher, 0)} of ${record} had as many or more there within ${days ? `${n(days, 0)} days` : "such a period"}; the most was ${n(v.earlierYearsPeak, 0)}, in ${v.earlierYearsPeakYear}.`;
  return {
    headline: [`Fires inside ${area}: ${count}${days ? ` in ${n(days, 0)} days` : ""}`, `Fires inside ${area}`],
    seen:
      `A NASA fire-detecting sensor (${FIRE_SENSOR[String(p.source)] ?? "VIIRS"}) recorded ${count} inside the legal boundary of ${area} ` +
      `${days ? `in the ${n(days, 0)} days to` : "up to"} ${day(e.datetime)}. ` +
      `${minFrp ? `Each gave off at least ${n(minFrp)} megawatts of radiant heat; the` : "The"} strongest reached ${n(v.maxFrp)} megawatts.`,
    extra: [own, v.densityRatio !== undefined && `Per unit area that is ${n(v.densityRatio)} times the level just outside it.`],
    second:
      sig && ind === "sensor"
        ? `The second signal is another satellite: ${FIRE_SENSOR[String(sig.method.params?.platform)] ?? "a second sensor"} recorded ${again}, starting on ${day(sig.datetime)}.`
        : sig && ind === "revisit"
          ? `The second signal is the same satellite on another pass: it recorded ${again}, starting on ${day(sig.datetime)}.`
          : null,
    limits:
      "This shows that something was burning inside the boundary. It does not show whether it was a wildfire, a managed burn or a farm fire, or who lit it. " +
      "Small or short fires, and fires under cloud or smoke, are missed. The boundary comes from the World Database on Protected Areas, simplified to about 330 metres; a fire that close to the line could be just outside it.",
    numbers: [
      ["Strong heat detections inside the boundary (count)", v.detections, e],
      ["Strongest detection (megawatts)", v.maxFrp, e],
      ["Density compared with the land around it (times)", v.densityRatio, e],
      ["Earlier years on record (count)", v.earlierYears, e],
      ["Earlier years with as many or more (count)", v.earlierYearsHigher, e],
      ["Most in any earlier year (count)", v.earlierYearsPeak, e],
      ...(sig ? ([["Detections in the second signal (count)", c.detections, sig], ["Farthest of those from a first detection (km)", c.maxKm, sig], ["Closest of those in time to a first detection (hours)", c.hoursApart, sig]] as KeyNumber[]) : []),
    ],
    caveats: [otherSatellite(v), sig && "A second satellite with the same kind of sensor can share its errors: hot bare ground, metal roofs and industry can look like fire to both."],
  };
}

function extremeFire(k: Case): Draft {
  const { v, c, e, p, ind, sig } = k;
  const held = (e.method.params ?? {}) as { area?: string | null; settlement?: { name?: string }; flareRegistry?: { read?: boolean }; industry?: { available?: boolean; radiusKm?: number } };
  const town = held.settlement?.name;
  if (!town) throw new TemplateError("extreme_fire: the evidence does not say which settlement the fire is at");
  const days = numParam(p, "dayRange");
  const minFrp = numParam(p, "minFrp");
  const km = numParam(p, "confirmKm");
  const hours = numParam(p, "revisitHours");
  const pad = numParam(p, "padKm");
  const townKm = numParam(p, "settlementKm");
  const count = `${n(v.detections, 0)} strong heat detection${s(v.detections)}`;
  const again = `${n(c.detections ?? 0, 0)} heat detection${s(c.detections)}${km && hours ? `, each within ${n(km)} kilometres of one of the first and at least ${n(hours)} hours apart from it` : " near the first ones"}`;
  const record = v.earlierYears !== undefined && v.earlierYearsFrom !== undefined ? `the ${n(v.earlierYears, 0)} earlier years on record (from ${v.earlierYearsFrom})` : null;
  const area = `the same area${pad ? ` (the fire and ${n(pad)} kilometres around it)` : ""}`;
  const own = !record
    ? null
    : v.earlierYearsPeak === 0
      ? `None of ${record} had any strong fire at night in ${area}.`
      : v.earlierYearsHigher === 0
        ? `That is more than ${area} had at night in any ${days ? `${n(days, 0)} days` : "such period"} of ${record}, when the most was ${n(v.earlierYearsPeak, 0)}, in ${v.earlierYearsPeakYear}.`
        : `Only ${n(v.earlierYearsHigher, 0)} of ${record} had as many or more at night in ${area} within ${days ? `${n(days, 0)} days` : "such a period"}; the most was ${n(v.earlierYearsPeak, 0)}, in ${v.earlierYearsPeakYear}.`;
  return {
    headline: [`Fire burning through the night at ${town}${held.area ? `, ${held.area}` : ""}: ${count}`, `Fire burning through the night at ${town}: ${count}`, `Fire burning through the night at ${town}`, "A fire burning through the night at a settlement"],
    seen:
      `A NASA fire-detecting sensor (${FIRE_SENSOR[String(p.source)] ?? "VIIRS"}) recorded ${count} at ${town}${held.area ? `, in ${held.area},` : ""} on its night-time passes ` +
      `${days ? `in the ${n(days, 0)} days to` : "up to"} ${day(e.datetime)}. They lie within ${n(v.spanKm)} kilometres of each other` +
      `${v.detectionsAtSettlement !== undefined && townKm ? `, ${n(v.detectionsAtSettlement, 0)} of them within ${n(townKm)} kilometres of the built-up area of ${town} (about ${n(v.settlementPopulation, 0)} people)` : ""}. ` +
      `${minFrp ? `Each gave off at least ${n(minFrp)} megawatts of radiant heat; the` : "The"} strongest reached ${n(v.maxFrp)} megawatts.` +
      (own ? ` ${own}` : ""),
    extra: ["Most fires die down after dark; one this strong in the small hours is burning through the night."],
    second:
      sig && ind === "sensor"
        ? `The second signal is another satellite: ${FIRE_SENSOR[String(sig.method.params?.platform)] ?? "a second sensor"} recorded ${again}, starting on ${day(sig.datetime)}.`
        : sig && ind === "revisit"
          ? `The second signal is the same satellite on another pass: it recorded ${again}, starting on ${day(sig.datetime)}.`
          : null,
    limits:
      "This shows that a fire kept burning strongly through the night at or beside a settlement. " +
      "It does not show what was burning, how it started, whether it reached any building, whether anyone was harmed, or who is responsible. " +
      "Fires that die down before the night-time pass or burn under cloud or thick smoke are missed.",
    numbers: [
      ["Strong heat detections at night (count)", v.detections, e],
      ["Of those, at the settlement (count)", v.detectionsAtSettlement, e],
      ["People living in the settlement (count)", v.settlementPopulation, e],
      ["Strongest detection (megawatts)", v.maxFrp, e],
      ["Distance across the detections (km)", v.spanKm, e],
      ["Earlier years on record (count)", v.earlierYears, e],
      ["Earlier years with as many or more (count)", v.earlierYearsHigher, e],
      ["Most in any earlier year (count)", v.earlierYearsPeak, e],
      ...(sig ? ([["Detections in the second signal (count)", c.detections, sig], ["Farthest of those from a first detection (km)", c.maxKm, sig], ["Closest of those in time to a first detection (hours)", c.hoursApart, sig]] as KeyNumber[]) : []),
    ],
    caveats: [
      otherSatellite(v),
      "The settlement is a point with a population, not an outline: its built-up area is taken as a circle that holds its population at 2,000 people per square kilometre.",
      held.flareRegistry?.read === false && "The registry of gas flares could not be read for this date; steady industrial heat was ruled out by the area's own record and by the spread of the detections.",
      held.industry?.available === false && "We could not check a map for steelworks or similar plants nearby.",
    ],
  };
}

/** The own-record comparison of the fire rules counts earlier years on a sister satellite. */
const otherSatellite = (v: V) =>
  v.earlierYears !== undefined &&
  "The earlier years were counted by the same kind of instrument on a different satellite (Suomi NPP), which passes about 50 minutes apart from the one used now (NOAA-20). The two can count the same fire differently, so a narrow record is less certain than it looks.";

/** "28.0584° N, 97.4382° W" — digits exactly as the evidence holds them. */
const coordinates = (v: V) => `${n(v.lat, 4)}° ${(v.lat ?? 0) < 0 ? "S" : "N"}, ${n(v.lon, 4)}° ${(v.lon ?? 0) < 0 ? "W" : "E"}`;

/** Cases of the first version rest on checks the audit of 2026-12-22 rejected; they are never written up. */
function onlyRule2(k: Case): void {
  if (k.e.method.version !== "2.0") throw new TemplateError(`${k.f.rule.name}@${k.e.method.version} is superseded: the place must be judged again under 2.0`);
}

/** What the map of hot industry said, for a source no yearly survey types as a flare. */
function industryLine(k: Case): string | null {
  const held = [k.sig, k.e].map((x) => x?.method.params?.industry as { available: boolean; radiusKm: number } | undefined).find((x) => x);
  if (!held) return null;
  return held.available
    ? `OpenStreetMap shows no steelworks, cement works or similar plant within ${n(held.radiusKm)} kilometres.`
    : "We could not check a map for steelworks or similar plants nearby.";
}

function flaring(k: Case): Draft {
  onlyRule2(k);
  const { v, c, e, place } = k;
  const isNew = v.new_flare === 1;
  const at = inPlace(place);
  const known = v.vnfTopBcm !== undefined;
  // About the box searched around the source, not about the source: how many recurring sources it holds and
  // how many of those the yearly survey lists as a flare (cases opened before 2026-12-23 hold the older names).
  const sources = v.sourcesInCaseBox ?? v.persistentClusters;
  const listed = v.registeredFlaresInCaseBox ?? v.vnfMatched;
  const year = v.registryYear ?? v.vnfYear;
  const others =
    sources !== undefined && sources > 1
      ? `It is one of ${n(sources, 0)} recurring heat sources in this case's own area, a box of at most half a degree on a side around it.` +
        (listed !== undefined && year !== undefined
          ? ` The ${year} yearly survey of gas flares lists a flare at ${listed === 0 ? "none of them" : listed === sources ? `all ${n(sources, 0)}` : `${n(listed, 0)} of the ${n(sources, 0)}`}${isNew && listed > 0 ? ", but not at this one" : ""}.`
          : "")
      : null;
  const what = isNew ? "Possible new gas flare" : known ? "Recurring night-time heat at a listed gas flare" : "Recurring night-time heat at a known flare site";
  // The nights counted, and the last one lit, as the evidence states them (older cases state neither in words: then neither is claimed).
  const to = (e.method.params?.window as { to?: string } | undefined)?.to;
  const lastLit = /last lit on the night of (\d{4}-\d{2}-\d{2})/.exec(e.summary ?? "")?.[1];
  const nights = `${n(v.maxNights, 0)} of the ${n(v.windowDays, 0)} nights ${to ? `to ${day(to)}` : "checked"}${lastLit ? `, most recently on ${day(lastLit)}` : ""}`;
  const revisit =
    k.ind === "revisit" && k.sig
      ? `The second signal is the same sensors on a later pass: on ${day(k.sig.datetime)} they again saw strong heat at this spot${c.maxFrp !== undefined ? ` (strongest reading ${n(c.maxFrp)} megawatts)` : ""}.${muchLater(e, k.sig)}`
      : null;
  return {
    // The headline says what the registry establishes (a listed flare, a known site, or neither), never "flaring" as a fact.
    headline: [`${what} ${at}: lit on ${n(v.maxNights, 0)} of ${n(v.windowDays, 0)} nights`, `${what} ${at}`],
    seen:
      `Night-time satellite heat sensors (VIIRS) saw heat return to the same spot ${at}, at ${coordinates(v)}. It was lit on ${nights}. ` +
      `The strongest of its ${n(v.detections, 0)} readings was ${n(v.maxFrp)} megawatts of radiant heat.`,
    extra: [
      isNew && "No site is listed within 2 kilometres in the yearly surveys of gas flares for 2023 and 2024 or in the 2012–2025 catalogue of flare sites.",
      !known && !isNew && v.catalogueYears !== undefined && `It is not new: the 2012–2025 catalogue of flare sites lists one ${n(v.catalogueKm)} kilometres away${v.catalogueLastYear !== undefined ? `, seen burning in ${n(v.catalogueYears, 0)} of those years, last in ${v.catalogueLastYear}` : ""}. The ${year} yearly survey does not list it as a flare.`,
      !known && industryLine(k),
      others,
    ],
    second:
      k.sig?.source === "eog-vnf-annual"
        ? `The second signal is a different data product: the ${c.vnfYear} yearly survey of gas flares (VIIRS Nightfire) lists a flare ${n(c.km)} kilometres from this spot. It burned about ${n(c.bcm, 3)} billion cubic metres of gas that year, at a flame temperature of ${n(c.tempK, 0)} kelvin.`
        : revisit,
    limits: isNew
      ? "This shows recurring night-time heat at a spot that the flare surveys and the catalogue named above do not list. It does not prove a new gas flare: a furnace or a kiln looks the same, and a flare too small or too cloudy for the surveys would also be missing. " +
        "It says nothing about how much gas is burned, or who runs the site."
      : `${known ? "The heat seen now does not prove a gas flare: to these sensors a furnace or a kiln looks the same. That this is a flare rests on the survey's record of a past year, and the heat of this period need not be the same flame. " : "Recurring heat does not prove a gas flare: a furnace or a kiln looks the same. "}` +
        "The numbers describe the period above, not today. They do not tell how much gas is burned now, and nothing here says who runs the site.",
    numbers: [
      ["Nights lit", v.maxNights, e],
      ["Nights checked", v.windowDays, e],
      ["Strongest reading (megawatts)", v.maxFrp, e],
      ["Night-time detections of this source (count)", v.detections, e],
      ["Years seen burning in the 2012–2025 catalogue (count)", known ? undefined : v.catalogueYears, e],
      ["Recurring heat sources in the case's area, this one included (count)", sources !== undefined && sources > 1 ? sources : undefined, e],
      ["Of those, listed as a flare in the yearly survey (count)", sources !== undefined && sources > 1 ? listed : undefined, e],
      ...(k.sig
        ? ([
            ["Gas burned at the matched flare in the survey year (billion m³)", c.bcm, k.sig],
            ["Distance to the matched flare (km)", c.km, k.sig],
            ["Flame temperature at the matched flare (kelvin)", c.tempK, k.sig],
            ["Strongest reading on the later pass (megawatts)", c.maxFrp, k.sig],
          ] as KeyNumber[])
        : []),
    ],
    caveats: [
      "Cloud and smoke hide a flame from these sensors, and they pass only around half past one at night: the nights counted as lit are a minimum.",
      "The heat reading is one pixel's estimate and the sensor saturates on the largest flares; it is not a measure of gas burned.",
      known && "The survey figure is a total for a past year. It shows the site is a listed flare, not that it burned in the nights counted here.",
    ],
  };
}

function flaringStopped(k: Case): Draft {
  onlyRule2(k);
  const { v, c, e } = k;
  const at = inPlace(k.place);
  const sites = `${n(v.stopped_sites, 0)} registered gas-flare site${s(v.stopped_sites)}`;
  return {
    headline: [`Gas flaring appears to have stopped at ${n(v.stopped_sites, 0)} site${s(v.stopped_sites)} ${at}`, `Gas flaring appears to have stopped ${at}`],
    seen:
      `Good news, if it holds. Satellite heat sensors (VIIRS) saw no night-time heat at all at ${sites} ${at}${v.stopped_sites === 1 ? `, at ${coordinates(v)},` : `, the largest at ${coordinates(v)},`} in the ${n(v.windowDays, 0)} nights to ${day(e.datetime)}. ` +
      `Together the site${s(v.stopped_sites)} burned about ${n(v.stopped_bcm, 3)} billion cubic metres of gas in ${v.vnfYear ?? "the last survey year"}, according to the yearly survey of gas flares (VIIRS Nightfire).`,
    extra: [v.nightDetections !== undefined && `The sensors were working: they recorded ${n(v.nightDetections, 0)} night-time detection${s(v.nightDetections)} elsewhere in the area.`],
    second:
      k.ind === "revisit" && c.stopped_sites !== undefined
        ? `The second signal is a second dark period: in the next ${n(c.windowDays, 0)} nights, to ${day(k.sig!.datetime)}, ${c.stopped_sites === 1 ? "the site was" : c.stopped_sites === 2 ? "both sites were" : `all ${n(c.stopped_sites, 0)} sites were`} still dark.`
        : null,
    limits:
      `This shows no flame was seen ${k.sig ? "for two periods in a row" : "in one period"}. ` +
      "It does not prove less gas is wasted: gas can be released unburnt, which heat sensors cannot see, or sent to another flare, or the field may have paused. " +
      "Cloud can hide a flare for weeks, and a site that lights up again ends this claim.",
    numbers: [
      ["Sites gone dark (count)", v.stopped_sites, e],
      ["Gas they burned in the survey year (billion m³)", v.stopped_bcm, e],
      ["Dark period (nights)", v.windowDays, e],
      ["Night-time detections elsewhere in the area (count)", v.nightDetections, e],
      ...(k.sig ? ([["Sites still dark in the next period (count)", c.stopped_sites, k.sig]] as KeyNumber[]) : []),
    ],
    caveats: [
      "The sites are where the last yearly survey placed them. A flare that was moved more than two kilometres counts as stopped here.",
      "A dark period can be a pause for maintenance, a season or the market; nothing here shows a lasting change.",
    ],
  };
}

function methaneAnomaly(k: Case): Draft {
  const { v, c, e, p, place } = k;
  const win = numParam(p, "windowDays");
  const base = numParam(p, "baselineDays");
  const b = k.f.context?.baseline;
  return {
    headline: [`Methane above normal over ${place}: ${n(v.deltaPpb, 1)} parts per billion over its own baseline`, `Methane above normal over ${place}`],
    seen:
      `The Sentinel-5P satellite measured an average of ${n(v.recentPpb, 1)} parts per billion of methane in the air over ${place} ${win ? `in the ${n(win, 0)} days to` : "up to"} ${day(e.datetime)}. ` +
      `That is ${n(v.deltaPpb, 1)} parts per billion ${v.deltaPpb !== undefined && v.deltaPpb < 0 ? "below" : "above"} the same area's own average${base ? ` over the ${n(base, 0)} days before` : " before"} (${n(v.baselinePpb, 1)}).` +
      `${v.validPct !== undefined ? ` ${n(v.validPct, 0)}% of the satellite pixels were usable.` : ""}`,
    extra: [b && `Over the same days the surrounding ${n(b.ringKm, 0)} km changed by ${n(b.regionalValue, 1)} parts per billion.`],
    second:
      c.plumes !== undefined
        ? `A second, different instrument agrees: NASA's EMIT sensor mapped ${n(c.plumes, 0)} methane plume${s(c.plumes)} inside the area` +
          `${c.emissionRateKgHr !== undefined ? `, the largest estimated at ${n(c.emissionRateKgHr, 0)} kilograms an hour` : ""}.`
        : null,
    limits:
      "This shows more methane in the column of air over a wide area. It does not point to any one site: each satellite pixel averages several kilometres, wind carries gas across the area's edges, " +
      "and wetlands, rice fields and livestock also give off methane.",
    numbers: [
      ["Methane, recent average (parts per billion)", v.recentPpb, e],
      ["Methane, the area's own baseline (parts per billion)", v.baselinePpb, e],
      ["Difference (parts per billion)", v.deltaPpb, e],
      ["Usable satellite pixels (%)", v.validPct, e],
      ...(k.sig ? ([["Methane plumes mapped (count)", c.plumes, k.sig], ["Largest plume (kilograms an hour)", c.emissionRateKgHr, k.sig]] as KeyNumber[]) : []),
    ],
    caveats: [
      "Cloud, snow, water and quality filtering leave gaps in what the satellite sees. An average over few usable pixels can swing by tens of parts per billion without any new source.",
      "Methane in the air rises a little every year everywhere, and wetlands and rice fields give off more in some seasons; comparing an area with its own recent past only partly removes that.",
    ],
  };
}

/** ERA5 is a second method, not a second set of thermometers. */
const ERA5_SHARED = "ERA5 also takes in station and satellite observations, so it is a separate method and provider, not a fully separate measurement.";

function weatherExtreme(k: Case): Draft {
  const { f, v, c, e, place } = k;
  if (v.hazardCode === HAZARD_CODE.heat) {
    return {
      headline: [`Heatwave in ${place}: ${n(v.tmaxC, 1)} °C, ${n(v.anomalyC, 1)} °C above normal`, `Heatwave in ${place}`],
      seen:
        `Weather stations around ${place} recorded a high of ${n(v.tmaxC, 1)} °C on ${day(e.datetime)}. The usual high at this time of year is ${n(v.normalC, 1)} °C, and in the ${n(v.yearsCompared, 0)} years before, no day in the same two weeks passed ${n(v.seasonHighC, 1)} °C. ` +
        `It was day ${n(v.runDays, 0)} in a row hotter than anything in those same weeks.`,
      extra: ["The figure is an average of the stations in a grid cell about fifty kilometres wide, not one thermometer in the city."],
      second:
        c.era5HotDays !== undefined
          ? `The second signal is a different dataset for the same days: the European climate record ERA5 also has ${n(c.era5HotDays, 0)} day${s(c.era5HotDays)} among the hottest one in twenty for the season, with a peak of ${n(c.era5PeakTmaxC, 1)} °C.`
          : null,
      limits:
        "This shows unusual heat. It does not measure harm: humidity, night-time temperatures and who is exposed decide that. " +
        "Streets and neighbourhoods can be hotter or cooler than the average. It is a record for the season within those years, not an all-time record.",
      numbers: [
        ["Day's high (°C)", v.tmaxC, e],
        ["Above normal (°C)", v.anomalyC, e],
        ["Highest same-season day before (°C)", v.seasonHighC, e],
        ["Days in a row above it", v.runDays, e],
        ...(k.sig ? ([["Exceptionally hot days in ERA5 (count)", c.era5HotDays, k.sig], ["Peak in ERA5 (°C)", c.era5PeakTmaxC, k.sig]] as KeyNumber[]) : []),
      ],
      caveats: [
        c.era5HotDays !== undefined && ERA5_SHARED,
        "Weather stations are thin in much of Africa, South Asia and the tropics; where few report, one station that stops or changes can move the figure.",
      ],
    };
  }
  if (v.hazardCode === HAZARD_CODE.cyclone) {
    // The storm's name lives only in the rule's title ("Hurricane X (category 2): forecast cone over …").
    const storm = /^(.+?) \(/.exec(f.title)?.[1] ?? "A tropical storm";
    const agency = e.source === "noaa-nhc" ? "the US hurricane centre" : "the GDACS disaster alert service";
    const cat = v.category ?? 0;
    const until = e.validUntil;
    if (!until) throw new TemplateError("weather_extreme: a storm forecast needs the date it runs out");
    return {
      headline: [`${storm}: forecast of ${day(e.datetime)} has its path crossing ${place}`, `${storm}: forecast path crosses ${place}`, `Tropical storm forecast to cross ${place}`],
      seen:
        `On ${day(e.datetime)}, ${agency} forecast a path for ${storm} that crosses ${place}.` +
        (v.strongestWindKt !== undefined
          ? ` At its strongest, already reached or still forecast, its winds are put at ${n(v.strongestWindKt, 0)} knots${v.peakCategory ? ` (category ${n(v.peakCategory, 0)})` : ""}.`
          : `${v.maxWindKt !== undefined ? ` Its winds were ${n(v.maxWindKt, 0)} knots${cat >= 1 ? ` (category ${n(cat, 0)})` : ""}` : " Its wind speed was not given"}` +
            `${v.peakCategory !== undefined && v.peakCategory > cat ? `, and it was forecast to reach category ${n(v.peakCategory, 0)}` : ""}.`),
      extra: [`This is a forecast, and it runs out on ${day(until)} unless a newer advisory extends it. After that the case is closed with what the storm did.`],
      second:
        c.lowPressureHpa !== undefined
          ? `The second signal does not come from that forecast centre: the European weather model (ECMWF) has a storm in the same place, with a pressure of ${n(c.lowPressureHpa, 0)} hectopascals and winds of up to ${n(c.modelWindKt, 0)} knots. Its coarse grid shows weaker winds than the storm has.`
          : null,
      limits:
        "The forecast path is where the centre of the storm is likely to go. It is not a landfall forecast, and wind, rain and storm surge reach well beyond it. " +
        "A path over a region does not mean the region will be hit. Follow the national weather service for warnings.",
      numbers: [
        ["Wind speed (knots)", v.maxWindKt, e],
        ["Strongest wind, reached or forecast (knots)", v.strongestWindKt, e],
        ["Category now", v.category, e],
        ["Highest category, reached or forecast", v.peakCategory, e],
        ...(k.sig ? ([["Lowest pressure in the ECMWF model (hectopascals)", c.lowPressureHpa, k.sig]] as KeyNumber[]) : []),
      ],
      caveats: [
        e.source !== "noaa-nhc" && "The alert service gives only the storm's strongest wind, reached or forecast, not the wind now; some of its figures are ten-minute averages, which read about one category lower than the one-minute winds the US centre reports.",
        c.lowPressureHpa !== undefined && "The weather model confirms that there is a storm at that position. It does not confirm the forecast path.",
      ],
    };
  }
  if (v.hazardCode === HAZARD_CODE.rain) {
    return {
      headline: [`Extreme rain in ${place}: ${n(v.precipMm, 1)} mm in one day`, `Extreme rain in ${place}`],
      seen:
        `Rain gauges around ${place} recorded an average of ${n(v.precipMm, 1)} millimetres on ${day(e.datetime)}. ` +
        `In the ${n(v.yearsCompared, 0)} years before, the wettest day at the same time of year had ${n(v.seasonHighMm, 1)} millimetres, in ${v.seasonHighYear}. ` +
        "The figure is an average over a grid cell about fifty kilometres wide, not one gauge.",
      second:
        c.era5PrecipMm !== undefined
          ? `The second signal is a different dataset: the European climate record ERA5 shows ${n(c.era5PrecipMm, 1)} millimetres on ${day(k.sig!.datetime)}, one of the wettest days in its own record for the season.`
          : null,
      limits:
        "Downpours can differ sharply over a few kilometres, so some places had far more and others far less. " +
        "This says nothing about flooding or damage on the ground.",
      numbers: [
        ["Rain in one day (millimetres)", v.precipMm, e],
        ["Wettest same-season day before (millimetres)", v.seasonHighMm, e],
        ...(k.sig ? ([["Rain in ERA5 (millimetres)", c.era5PrecipMm, k.sig]] as KeyNumber[]) : []),
      ],
      caveats: [c.era5PrecipMm !== undefined && `${ERA5_SHARED} It smooths extreme rain, so its figure is usually lower than the gauges'.`],
    };
  }
  throw new TemplateError(`weather_extreme: no template for hazard code ${v.hazardCode}`);
}

function mpaFishing(k: Case): Draft {
  const { v, c, e, p } = k;
  const area = typeof p.mpaName === "string" && p.mpaName ? p.mpaName : k.place;
  const closure = closureOf(p);
  if (!closure) throw new TemplateError("mpa_fishing: the case names no law that closes the reserve");
  const asOf = (x: Evidence) => day(x.asOf ?? x.datetime);
  return {
    headline: [`Fishing inside ${area}, where commercial fishing is banned: ${n(v.hours, 0)} hours in ${n(v.days, 0)} days`, `Fishing inside ${area}, where commercial fishing is banned`, `Fishing activity inside ${area}`],
    seen:
      `Ship-tracking data show about ${n(v.hours, 0)} hours of apparent fishing inside ${area} over ${n(v.days, 0)} days, the last of it on ${day(e.datetime)}. ` +
      `Vessels from ${n(v.flagStates, 0)} flag state${s(v.flagStates)} were active on ${n(v.activeDays, 0)} days. ` +
      `In the same days of the ${n(v.years_compared, 0)} years before, the most was ${n(v.past_hours_max, 0)} hours. ` +
      `The data come from Global Fishing Watch, as they stood on ${asOf(e)}. ${closure.law}`,
    second:
      k.ind === "revisit" && c.hours !== undefined
        ? `The second signal is the same source over a later period with no day in common: ${n(c.hours, 0)} hours of apparent fishing in the next ${n(c.days, 0)} days, as of ${asOf(k.sig!)}.`
        : null,
    limits:
      `This shows apparent fishing, worked out from ship movements. It does not prove an offence: ${closure.except ? `the rules still allow ${closure.except.replace(/\.$/, "")}, and ` : ""}a permit we do not know of is possible. ` +
      "Vessels that do not broadcast are not seen, and a flag state is where a ship is registered, not who owns it.",
    numbers: [
      ["Apparent fishing (hours)", v.hours, e],
      ["Period (days)", v.days, e],
      ["Days with activity", v.activeDays, e],
      ["Flag states (count)", v.flagStates, e],
      ["Most in the same days of earlier years (hours)", v.past_hours_max, e],
      ...(k.sig ? ([["Hours in the later period", c.hours, k.sig]] as KeyNumber[]) : []),
    ],
    caveats: [
      `The ban was read from its source on ${day(closure.checked)}. Later changes to the law, and how it is enforced, were not checked.`,
      "The boundary is Global Fishing Watch's gridded copy of the reserve's outline, in cells of about one kilometre. Activity right at the line can fall on either side, and zones inside a reserve with different rules are not told apart.",
      "Fishing is inferred by a model from how a vessel moves, not observed: a ship that drifts, waits or passes slowly can be counted as fishing.",
      "Global Fishing Watch revises its totals for weeks afterwards, so the later period may still grow.",
    ],
  };
}

/** Evidence of the finding (in log order) that carries `key`; the opening observation when none does. */
const holding = (k: Case, key: string): Evidence => k.f.evidence.find((x) => x.values?.[key] !== undefined) ?? k.e;

function improvement(k: Case): Draft {
  const { v, c, e, p, place } = k;
  const good = "Good news, if it holds.";
  switch (p.kind) {
    case "fires_absent":
      return {
        // The claim is these weeks in the watch box against the same weeks a year earlier: not the season, not the legal boundary.
        headline: [`No fire clusters around ${place} in ${n(v.windowDays, 0)} days, against ${n(v.clusters_year_ago, 0)} in the same weeks a year earlier`, `Fewer fires around ${place} than in the same weeks a year earlier`, `Fewer fires around ${place}`],
        seen:
          `${good} In the ${n(v.windowDays, 0)} days to ${day(e.datetime)}, a fire-detecting satellite sensor (VIIRS, read from NASA's fire data service) found no cluster of strong heat detections in the watch area at ${place}. ` +
          `In the same weeks a year earlier it found ${n(v.clusters_year_ago, 0)} cluster${s(v.clusters_year_ago)} and ${n(v.hot_year_ago, 0)} strong heat detections. This year it found ${n(v.hot_now, 0)} strong detection${s(v.hot_now)}, none of them clustered.`,
        extra: [v.ring_detections !== undefined && `The sensor was working: it recorded ${n(v.ring_detections, 0)} detections in the wider region in the last days of the period.`],
        second:
          k.ind === "revisit" && c.clusters_now !== undefined
            ? `The second signal is the same sensor over a later period: up to ${day(k.sig!.datetime)} there was still no fire cluster${c.hot_now !== undefined ? ` (${n(c.hot_now, 0)} strong detection${s(c.hot_now)})` : ""}.`
            : null,
        limits:
          "This shows quieter weeks than a year earlier, in a watch area that is a box around the place and not its legal boundary. It says nothing about the rest of the fire season. " +
          "It does not show why: rain, cloud, smoke or a late season can all bring a quiet spell, and small, short fires are missed. It is not proof of better protection.",
        numbers: [
          ["Fire clusters this year (count)", v.clusters_now, e],
          ["Fire clusters a year earlier (count)", v.clusters_year_ago, e],
          ["Strong detections this year (count)", v.hot_now, e],
          ["Strong detections a year earlier (count)", v.hot_year_ago, e],
          ...(k.sig ? ([["Strong detections in the later period (count)", c.hot_now, k.sig]] as KeyNumber[]) : []),
        ],
      };
    case "forest_recovery":
      return {
        headline: [`Forest-loss alerts in the watch area at ${place} down ${n(v.drop_pct, 0)}% on a year earlier`, `Fewer forest-loss alerts at ${place} than a year earlier`],
        seen:
          `${good} Satellite deforestation alerts covered ${n(v.ha_now)} hectares in the watch area at ${place} in the ${n(v.windowDays, 0)} days to ${day(e.datetime)}. ` +
          `In the same weeks a year earlier they covered ${n(v.ha_year_ago)} hectares, a drop of ${n(v.drop_pct, 0)}%. The alerts come from Global Forest Watch, which combines several satellite alert systems.`,
        extra: [baseline(k.f)],
        second:
          k.ind === "revisit" && c.ha_now !== undefined
            ? `The second signal is the same source over the weeks after: up to ${day(k.sig!.datetime)} alerts covered ${n(c.ha_now)} hectares, against ${n(c.ha_year_ago)} hectares a year earlier.`
            : ndvi(k)
              ? `A second, different satellite was checked as well: ${ndvi(k)}.`
              : null,
        limits:
          "This shows fewer alerts than a year ago. It does not show why: policy, enforcement, rain or market prices can all slow clearing, and cloud can hide it. " +
          "Alerts can arrive late and fill in the recent period.",
        numbers: [
          ["Alerted area now (hectares)", v.ha_now, e],
          ["Alerted area a year earlier (hectares)", v.ha_year_ago, e],
          ["Drop (%)", v.drop_pct, e],
          ...(k.sig ? ([["Alerted area in the weeks after (hectares)", c.ha_now, k.sig], ["Same weeks a year earlier (hectares)", c.ha_year_ago, k.sig], ["Greenness (NDVI) change", c.deltaNdvi, k.sig]] as KeyNumber[]) : []),
        ],
      };
    case "air_quality_clean":
      return {
        headline: [`Cleaner air in ${place}: ${n(v.windowDays, 0)} days below the WHO fine-particle guideline`, `Cleaner air in ${place}`],
        seen:
          `${good} Modelled fine-particle pollution in ${place} averaged ${n(v.pm25_mean_ugm3, 1)} micrograms per cubic metre over the ${n(v.windowDays, 0)} days to ${day(e.datetime)}. ` +
          `That is below the World Health Organization's daily guideline of ${n(v.guideline_ugm3, 1)}. In the days before, ${n(v.prior_days_above, 0)} day${s(v.prior_days_above)} were above the guideline and the average was ${n(v.pm25_prior_mean_ugm3, 1)}. ` +
          "The figures come from the Copernicus atmosphere model (CAMS), not from ground monitors.",
        second:
          k.ind === "revisit" && c.pm25_mean_ugm3 !== undefined
            ? `The second signal is the same model over a later period: to ${day(k.sig!.datetime)} the average was ${n(c.pm25_mean_ugm3, 1)} micrograms per cubic metre, still below the guideline.`
            : null,
        limits:
          "This shows cleaner air in a model whose cells are tens of kilometres wide. It does not show that less was emitted: a clean week is often weather, because rain and wind clear the air. " +
          "It covers fine particles only.",
        numbers: [
          ["Fine particles, recent average (µg/m³)", v.pm25_mean_ugm3, e],
          ["Fine particles, average before (µg/m³)", v.pm25_prior_mean_ugm3, e],
          ["WHO daily guideline (µg/m³)", v.guideline_ugm3, e],
          ["Earlier days above the guideline (count)", v.prior_days_above, e],
          ...(k.sig ? ([["Fine particles, later average (µg/m³)", c.pm25_mean_ugm3, k.sig]] as KeyNumber[]) : []),
        ],
      };
    case "bleaching_relief":
      return {
        headline: [`Coral heat stress has eased at ${place}: no bleaching alert for ${n(v.clear_days, 0)} days`, `Coral heat stress has eased at ${place}`],
        seen:
          `${good} NOAA's Coral Reef Watch has shown no bleaching alert at ${place} for ${n(v.clear_days, 0)} days, as of ${day(e.datetime)}. ` +
          `Earlier in the season the reef reached stage ${n(v.peak_level, 0)} on the service's heat-stress scale, where 0 means no stress. ` +
          `Built-up heat stress peaked at ${n(v.peak_dhw)} degree heating weeks and now stands at ${n(v.dhw_now)}.`,
        second:
          k.ind === "revisit" && c.alert_level_now !== undefined
            ? `The second signal is the same service on a later day: on ${day(k.sig!.datetime)} the reef was still at stage ${n(c.alert_level_now, 0)}${c.dhw_now !== undefined ? `, with heat stress at ${n(c.dhw_now)} degree heating weeks` : ""}.`
            : null,
        limits:
          "This shows the heat has stopped building. It does not show that the corals recovered: bleached corals take months or years to recover, and some die. " +
          "Reefs cool as the warm season ends, so an alert that clears then is expected and says nothing about next year. One satellite cell stands for the whole reef.",
        caveats: ["Built-up heat stress is a running total of recent weeks, so it stays above zero for a while after the water has cooled. The alert stage also depends on how warm the water is now, which is why a reef can show no alert while the total is still high."],
        numbers: [
          ["Days without a bleaching alert", v.clear_days, e],
          ["Peak stage on the heat-stress scale", v.peak_level, e],
          ["Peak heat stress (degree heating weeks)", v.peak_dhw, e],
          ["Heat stress now (degree heating weeks)", v.dhw_now, e],
          ...(k.sig ? ([["Heat stress on the later day (degree heating weeks)", c.dhw_now, k.sig]] as KeyNumber[]) : []),
        ],
      };
    case "flaring_decline": {
      const survey = holding(k, "vnf_bcm_latest");
      const heat = holding(k, "hot_nights_now");
      const a = (survey.values ?? {}) as V;
      const b = (heat.values ?? {}) as V;
      return {
        headline: [`Gas flaring near ${place} down ${n(a.vnf_drop_pct, 0)}% in the yearly flare survey`, `Less gas flaring near ${place}`],
        seen:
          `${good} Gas flaring near ${place} fell from about ${n(a.vnf_bcm_previous, 3)} to ${n(a.vnf_bcm_latest, 3)} billion cubic metres a year, a drop of ${n(a.vnf_drop_pct, 0)}%, according to the yearly survey of gas flares (VIIRS Nightfire). ` +
          `Night-time heat detections this season point the same way: ${n(b.hot_nights_now, 0)}, against ${n(b.hot_nights_year_ago, 0)} in the same weeks a year earlier.`,
        second:
          k.ind === "revisit" && c.hot_nights_now !== undefined
            ? `The second signal is the same heat sensors over a later period: to ${day(k.sig!.datetime)} they counted ${n(c.hot_nights_now, 0)} night-time detections, against ${n(c.hot_nights_year_ago, 0)} a year earlier.`
            : null,
        limits:
          "This shows less flaring seen from space. It does not prove the gas was put to use: less oil may have been produced, or gas released unburnt, which heat sensors cannot see. " +
          "The two survey years come from different satellites, so part of the change can be calibration.",
        numbers: [
          ["Gas flared, latest survey year (billion m³)", a.vnf_bcm_latest, survey],
          ["Gas flared, year before (billion m³)", a.vnf_bcm_previous, survey],
          ["Drop in the survey (%)", a.vnf_drop_pct, survey],
          ["Night-time heat detections this season (count)", b.hot_nights_now, heat],
          ["Night-time heat detections a year earlier (count)", b.hot_nights_year_ago, heat],
          ...(k.sig ? ([["Night-time heat detections in the later period (count)", c.hot_nights_now, k.sig]] as KeyNumber[]) : []),
        ],
      };
    }
  }
  throw new TemplateError(`improvement: no template for kind "${String(p.kind)}"`);
}

function indicatorThreshold(k: Case): Draft {
  const { f, v, c, e, p, place } = k;
  switch (p.indicator) {
    case "sea_ice": {
      const pole = p.hemisphere === "antarctic" ? "Antarctic" : p.hemisphere === "arctic" ? "Arctic" : place;
      return {
        headline: [`${pole} sea ice is at a record low for the date: ${n(v.extent_mkm2)} million km²`, `${pole} sea ice is at a record low for the date`],
        seen:
          `${pole} sea ice covered ${n(v.extent_mkm2, 3)} million square kilometres on average over the five days to ${day(e.datetime)}. ` +
          `That is the lowest for the date in the whole satellite record: ${n(v.below_previous_mkm2, 3)} million below the previous low of ${n(v.previous_low_mkm2, 3)} million, set in ${v.previous_low_year}. ` +
          `The average of the ${n(v.years_compared, 0)} earlier years compared is ${n(v.average_mkm2, 3)} million. ` +
          "The figures come from the US snow and ice data centre (NSIDC), from satellite microwave sensors.",
        second:
          k.ind === "provider" && c.extent_mkm2 !== undefined
            ? `The second signal is a separate record: Europe's OSI SAF works out ice cover on its own and also has a record low for the date, ${n(c.extent_mkm2, 3)} million square kilometres against ${n(c.previous_low_mkm2, 3)} million in ${c.previous_low_year}. The two use the same kind of satellite sensor and count the area differently.`
            : null,
        limits:
          "This shows unusually little ice area for the date. Area is not thickness or volume: thin new ice counts the same as thick old ice. " +
          "A record for one date can be weather, such as wind packing the ice. It is a signal to look, not a verdict on cause.",
        caveats: ["Satellite microwave sensors can misread melt ponds on the ice and cells along the coast. Both records use this kind of sensor, so they can share that error."],
        numbers: [
          ["Ice extent, five-day mean (million km²)", v.extent_mkm2, e],
          ["Previous low for the date (million km²)", v.previous_low_mkm2, e],
          ["Year of the previous low", v.previous_low_year, e],
          ["Below the previous low (million km²)", v.below_previous_mkm2, e],
          ["Average of earlier years (million km²)", v.average_mkm2, e],
          ...(k.sig ? ([["Ice extent in the second record (million km²)", c.extent_mkm2, k.sig], ["Previous low in the second record (million km²)", c.previous_low_mkm2, k.sig]] as KeyNumber[]) : []),
        ],
      };
    }
    case "marine_heatwave":
      return {
        headline: [`Marine heatwave at ${place}: sea surface ${n(v.anomaly_c, 1)} °C warmer than normal for ${n(v.days_over, 0)} days`, `Marine heatwave at ${place}`],
        seen:
          `The sea surface at ${place} was ${n(v.sst_c)} °C on ${day(e.datetime)}, ${n(v.anomaly_c)} °C warmer than normal for the time of year (${n(v.climatology_c)} °C). ` +
          `For ${n(v.days_over, 0)} days in a row it had been over the line for a strong marine heatwave, which on that day was ${n(v.threshold_c)} °C above normal. The peak was ${n(v.max_anomaly_c)} °C above normal. ` +
          "The figures come from NOAA's Coral Reef Watch, from satellites.",
        second:
          k.ind === "sensor" && c.anomaly_c !== undefined
            ? `The second signal is a separate analysis that also uses ship and buoy readings (NOAA's OISST): over ${n(c.days_compared, 0)} of the same days it averaged ${n(c.anomaly_c)} °C above its own normal. The two share some satellites.`
            : null,
        limits:
          "This shows lasting warmth at the sea surface, at one grid cell that stands for a whole sea or reef. Normal here means the same weeks of the last ten years, which were already warm. " +
          "Heat below the first few metres, where corals live, is not measured.",
        numbers: [
          ["Sea-surface temperature (°C)", v.sst_c, e],
          ["Above normal (°C)", v.anomaly_c, e],
          ["Normal for the time of year (°C)", v.climatology_c, e],
          ["Days in a row over the line", v.days_over, e],
          ["Peak above normal (°C)", v.max_anomaly_c, e],
          ...(k.sig ? ([["Above normal in the second analysis (°C)", c.anomaly_c, k.sig]] as KeyNumber[]) : []),
        ],
      };
    case "river_discharge":
      return {
        headline: [`${place} is higher than at this time of year in ${n(v.years_compared, 0)} years: ${n(v.discharge_m3s, 0)} m³/s`, `${place} is unusually high for the season`],
        seen:
          `A river model shows a flow of ${n(v.discharge_m3s, 0)} cubic metres a second for ${place} on ${day(e.datetime)}. ` +
          `In the same weeks of the last ${n(v.years_compared, 0)} years the model never had more than ${n(v.season_high_m3s, 0)}, in ${v.season_high_year}. ` +
          `The average for the season is ${n(v.season_mean_m3s, 0)}, so this is ${n(v.seasonal_ratio)} times normal. ` +
          "The figures come from GloFAS, the Copernicus flood model. They are modelled, not measured at a gauge.",
        second:
          c.gauge_m3s !== undefined
            ? `The second signal is a measurement: the US Geological Survey's gauge on this river recorded ${n(c.gauge_m3s, 0)} cubic metres a second on ${day(k.sig!.datetime)}. Nineteen in twenty same-season days in its own record stayed below ${n(c.gauge_season_p95_m3s, 0)}.`
            : c.gauge_cm !== undefined
              ? `The second signal is a measurement: the river gauge nearby stood at ${n(c.gauge_cm, 0)} centimetres on ${day(k.sig!.datetime)}, which its operator, the German waterways service, rates as above mean high water.`
              : c.flood_km !== undefined
                ? `The second signal comes from a different source: NASA's natural-event tracker (EONET) lists a flood ${c.flood_km === 0 ? "covering this place" : `${n(c.flood_km, 1)} km away`}, dated ${day(k.sig!.datetime)}.`
                : null,
        limits:
          "This shows high flow for the season in a river model. It does not show flooding at any one place: the model can miss the main channel and handles dams, diversions and flood banks poorly. " +
          "A river can be high for the season and still far below its yearly peak.",
        numbers: [
          ["River flow (cubic metres a second)", v.discharge_m3s, e],
          ["Highest same-season flow before (cubic metres a second)", v.season_high_m3s, e],
          ["Year of that flow", v.season_high_year, e],
          ["Average for the season (cubic metres a second)", v.season_mean_m3s, e],
          ["Flow against the season's average (times)", v.seasonal_ratio, e],
          ...(k.sig ? ([["Flow at the gauge (cubic metres a second)", c.gauge_m3s, k.sig], ["Level at the gauge (cm)", c.gauge_cm, k.sig], ["Flood distance (km)", c.flood_km, k.sig]] as KeyNumber[]) : []),
        ],
      };
    case "air_quality":
      return {
        headline: [`${place}: fine-particle pollution ${n(v.times_usual, 1)} times the usual level for the season`, `${place}: unusually bad air for the season`],
        seen:
          `Modelled fine-particle pollution in ${place} averaged ${n(v.pm25_daily_ugm3, 1)} micrograms per cubic metre on ${day(e.datetime)}. ` +
          `The same weeks of earlier years averaged ${n(v.season_mean_ugm3, 1)}, and nineteen days in twenty stayed at or below ${n(v.season_p95_ugm3, 1)}. The last ${n(v.days_over, 0)} days were all far above that line, averaging ${n(v.pm25_mean_ugm3, 1)}. ` +
          "The figures come from the Copernicus atmosphere model (CAMS).",
        extra: [
          v.season_days_over_guideline_pct !== undefined &&
            `The World Health Organization's daily guideline is ${n(v.guideline_ugm3, 1)}. The air here is above it on ${n(v.season_days_over_guideline_pct, 0)}% of days at this time of year, so passing it is not what is new.`,
        ],
        second:
          k.ind === "sensor" && c.ground_mean_ugm3 !== undefined
            ? `The second signal is instruments on the ground: ${c.stations === 1 ? "one monitor" : `up to ${n(c.stations, 0)} monitors`} listed by OpenAQ averaged ${n(c.ground_mean_ugm3, 1)} over the same days, ${n(c.ground_rise)} times the typical level of ${n(c.ground_before_ugm3, 1)} in the month before.`
            : null,
        limits:
          "This shows unusually dirty air over a model cell tens of kilometres wide, and at a few monitors. It does not show what any one street breathed, or where the smoke or dust came from. " +
          "The model's record is only a few years long, so normal for the season rests on few years. It covers fine particles only.",
        numbers: [
          ["Fine particles on the day (µg/m³)", v.pm25_daily_ugm3, e],
          ["Usual level for the season (µg/m³)", v.season_mean_ugm3, e],
          ["Times the usual level", v.times_usual, e],
          ["Level nineteen days in twenty stay below (µg/m³)", v.season_p95_ugm3, e],
          ["Days in a row far above that level", v.days_over, e],
          ["WHO daily guideline (µg/m³)", v.guideline_ugm3, e],
          ...(k.sig ? ([["Ground monitors, same days (µg/m³)", c.ground_mean_ugm3, k.sig], ["Ground monitors, month before (µg/m³)", c.ground_before_ugm3, k.sig]] as KeyNumber[]) : []),
        ],
      };
    case "enso": {
      const warm = (v.phase_sign ?? v.oni_c ?? 0) > 0;
      const phase = warm ? "El Niño" : "La Niña";
      // The second check is ONE grid cell against its own recent years (indicatorThreshold.ts, confirmEnso), not
      // the regional mean the index is; its figure is on another scale and is never compared with the index in size.
      const years = /same season of (\d{4})–(\d{4})/.exec(k.sig?.summary ?? "");
      const normal = years ? `the average of the same weeks in ${years[1]} to ${years[2]}` : "the average of the same weeks in the years just before";
      return {
        headline: [`${phase} is under way: the tropical Pacific has been ${warm ? "warmer" : "cooler"} than normal for ${n(v.consecutive_seasons, 0)} seasons in a row`, `${phase} is under way`],
        seen:
          `NOAA's index of sea temperature in the tropical Pacific (the Oceanic Niño Index) stood at ${n(v.oni_c)} °C ${warm ? "above" : "below"} normal for the three-month season centred on ${month(e.datetime)}. ` +
          `It has been more than half a degree ${warm ? "above" : "below"} normal for ${n(v.consecutive_seasons, 0)} overlapping seasons in a row. NOAA calls it ${warm ? "an El Niño" : "a La Niña"} once five such seasons follow one another.`,
        second:
          c.nino34_point_anomaly_c !== undefined
            ? `The second check is a different dataset read at a single point: NOAA's daily sea-surface temperature record at one grid cell on the equator, in the middle of the region the index covers. ` +
              `In the weeks to ${day(k.sig!.datetime)} that cell averaged ${n(c.nino34_point_anomaly_c)} °C ${c.nino34_point_anomaly_c < 0 ? "below" : "above"} ${normal}. ` +
              `That is not the index measured again: the index is the mean of the whole region against a thirty-year normal, and one cell on the equator swings more. The check is only that both point the same way.`
            : null,
        limits:
          `${phase} is a climate pattern, not an event at one place. It shifts the odds of drought, heavy rain and coral bleaching in many regions but does not decide any of them. ` +
          "The index is a three-month average, so an event is declared months after it starts, and NOAA revises its recent values.",
        numbers: [
          ["Oceanic Niño Index (°C)", v.oni_c, e],
          ["Seasons in a row beyond half a degree", v.consecutive_seasons, e],
          ...(k.sig ? ([["Sea surface at one equatorial grid cell, against its own recent years (°C)", c.nino34_point_anomaly_c, k.sig]] as KeyNumber[]) : []),
        ],
        secondCaveat: "The second check is one grid cell, not the mean of the region, in another dataset of the same agency, and its normal is a different and shorter set of years than the index uses. Its size cannot be compared with the index. It shows that both point the same way, not that the index value is confirmed.",
      };
    }
    case "quake": {
      // The rule's title is "M7.1 earthquake — <USGS place>"; the place is not in the numeric values.
      const where = f.title.split(" — ").slice(1).join(" — ").trim() || place;
      return {
        headline: [`Magnitude ${n(v.magnitude, 1)} earthquake: ${where}`, `Magnitude ${n(v.magnitude, 1)} earthquake`],
        seen:
          `A magnitude ${n(v.magnitude, 1)} earthquake struck on ${day(e.datetime)} (UTC)${v.depth_km !== undefined ? `, ${n(v.depth_km, 1)} km below the surface` : ""}. ` +
          `The US Geological Survey gives its location as: ${where}.`,
        second:
          c.emsc_magnitude !== undefined
            ? `The second signal is a separate agency: Europe's earthquake centre (EMSC) lists the same earthquake at magnitude ${n(c.emsc_magnitude, 1)}, ${n(c.distance_km, 0)} km from the US position.`
            : null,
        limits:
          "Magnitude says nothing about damage: depth, building quality and how many people live nearby decide that. " +
          "Agencies share many seismic stations, and first estimates of magnitude and depth are often revised.",
        numbers: [["Magnitude", v.magnitude, e], ["Depth (km)", v.depth_km, e], ...(k.sig ? ([["Magnitude in the second catalogue", c.emsc_magnitude, k.sig]] as KeyNumber[]) : [])],
      };
    }
  }
  throw new TemplateError(`indicator_threshold: no template for indicator "${String(p.indicator)}"`);
}

function indicatorTrend(k: Case): Draft {
  onlyRule2(k);
  const { v, e, p } = k;
  const ind = typeof p.indicator === "string" ? owidIndicator(p.indicator) : undefined;
  if (!ind) throw new TemplateError(`indicator_trend: no template for indicator "${String(p.indicator)}"`);
  if (v.value === undefined || v.year === undefined || v.tenYearsAgo === undefined || v.tenYearsAgoYear === undefined) throw new TemplateError("indicator_trend: the evidence lacks the value or the earlier year");
  const said = (e.method.params ?? {}) as { unit?: string; released?: string };
  // Three decimals under 10 (pH 8.042), whole numbers from 1,000 (hectares a year); never more than the evidence holds.
  const fmt = (x: number) => n(x, Math.abs(x) < 10 ? 3 : Math.abs(x) < 1000 ? 2 : 0);
  const full = (x: number) => fmt(x) + unitText(said.unit);
  /** An earlier value beside the headline one: a bare "68" next to "62.4%" reads as another unit. */
  const was = (x: number) => fmt(x) + (said.unit?.startsWith("%") ? "%" : "");
  const up = v.value > v.tenYearsAgo;
  const better = up === (ind.betterWhen === "up");
  const recent = v.previous === undefined || v.previousYear === undefined ? 0 : moved(v.previous, v.value, v.step ?? 0);
  const lastStep =
    v.previous === undefined || v.previousYear === undefined
      ? ""
      : recent === 0
        ? ` The difference to ${v.previousYear} (${was(v.previous)}) is no larger than the rounding of the series, so it says nothing about the latest year.`
        : ` In ${v.previousYear} it was ${was(v.previous)}${(recent > 0) === up ? "" : ", so the latest step went the other way"}.`;
  return {
    headline: [`${ind.label}: ${full(v.value)} in ${v.year}, ${up ? "up" : "down"} from ${was(v.tenYearsAgo)} in ${v.tenYearsAgoYear}`, `${ind.label}: ${full(v.value)} in ${v.year}`],
    seen:
      `${ind.label} stood at ${full(v.value)} in ${v.year}. In ${v.tenYearsAgoYear} it was ${was(v.tenYearsAgo)}, so it has ${better ? "improved" : "worsened"} over that time.${lastStep} ` +
      `The source is ${ind.upstream}; we read it through Our World in Data${said.released ? `, which last updated the series on ${day(said.released)}` : ""}.`,
    second:
      k.ind === "statistic"
        ? "This is a published statistic, not something we detected, and there is no second measurement of it. What we checked is the source's own release record: the value, its unit and its date."
        : null,
    limits:
      (ind.entity
        ? "This compares two years at one measuring station, not the whole ocean. "
        : "This compares two years of one world figure. It does not show where change happens: a steady figure can mask collapse in one region and recovery in another. ") +
      "Figures like this run years behind, and publishers revise them. It is not a forecast.",
    numbers: [
      [`${ind.label}${unitText(said.unit)}`.slice(0, 120), v.value, e],
      ["Year of the value", v.year, e],
      [`Value in ${v.tenYearsAgoYear}`, v.tenYearsAgo, e],
      ["The value before", v.previous, e],
    ],
    caveats: [
      "The direction comes from two single years about ten years apart; single years go up and down.",
      ind.slug === "global-living-planet-index" && "The index is a modelled composite of many counts of animal populations, with a wide uncertainty that this one figure does not show.",
    ],
  };
}

const TEMPLATES: Record<string, (k: Case) => Draft> = {
  forest_loss: forestLoss,
  fires_in_protected: firesInProtected,
  extreme_fire: extremeFire,
  flaring,
  flaring_stopped: flaringStopped,
  methane_anomaly: methaneAnomaly,
  weather_extreme: weatherExtreme,
  indicator_threshold: indicatorThreshold,
  indicator_trend: indicatorTrend,
  improvement,
  mpa_fishing: mpaFishing,
};

/** Rules the template narrator can write about. */
export const TEMPLATE_RULES: readonly string[] = Object.keys(TEMPLATES);

const CAVEAT: Record<string, string> = {
  sensor: "The second signal is a different satellite instrument, but both look at the same ground from space; neither is a visit to the place.",
  provider: "The second signal comes from a different provider. It can still share upstream data with the first.",
  revisit: "The second signal is the same source at a later time. It shows the signal lasted, not that a different instrument agrees.",
  method: "The second signal uses the same provider's data. It shows the number holds up, not that an independent source agrees.",
  statistic: "This is a statistic as its publisher reports it. We have not measured it ourselves, and no second source confirms it.",
};

const MAX_NARRATIVE = narrationSchema.shape.narrative.maxLength ?? 1200;
const MAX_HEADLINE = narrationSchema.shape.headline.maxLength ?? 120;

/**
 * The narration of `f`, written from its structured evidence alone. Deterministic: the same
 * finding always gives the same text. Throws `TemplateError` for a rule or variant without a template.
 */
export function templateNarration(f: Finding): Narration {
  const write = Object.hasOwn(TEMPLATES, f.rule.name) ? TEMPLATES[f.rule.name] : undefined;
  const e = f.evidence[0];
  if (!write || !e) throw new TemplateError(`no template for rule "${f.rule.name}"`);
  const sig = f.confirmed?.signal ?? null;
  const k: Case = { f, e, v: (e.values ?? {}) as V, sig, c: (sig?.values ?? {}) as V, ind: f.confirmed?.independence ?? null, p: f.rule.params ?? {}, place: placeOf(f) };
  const d = write(k);

  const last = f.evidence[f.evidence.length - 1]!;
  const later = f.evidence.length > 1 && last.datetime > e.datetime;
  const extra = [...(d.extra ?? []), later && `The watch has kept measuring since; its latest reading, from ${day(last.datetime)}, is listed with the evidence.`].filter((x): x is string => Boolean(x));
  const limits = `${d.limits}${isControl(f) ? " This area is a control, picked because nothing should happen there, so this case counts against the rule's error rate." : ""}`;
  const build = () => [[d.seen, ...extra].join(" "), d.second ?? genericSecond(k), limits].join("\n\n");
  let narrative = build();
  while (narrative.length > MAX_NARRATIVE && extra.length) {
    extra.pop();
    narrative = build();
  }
  if (narrative.length > MAX_NARRATIVE) throw new TemplateError(`${f.rule.name}: the narrative is ${narrative.length} characters (limit ${MAX_NARRATIVE})`);

  const headline = d.headline.find((h) => h.length <= MAX_HEADLINE) ?? `${d.headline[d.headline.length - 1]!.slice(0, MAX_HEADLINE - 1)}…`;
  const keyNumbers = d.numbers.filter((x): x is [string, number, Evidence] => typeof x[1] === "number" && Number.isFinite(x[1])).slice(0, 12).map(([label, value, from]) => ({ label, value, evidenceId: from.id }));
  if (keyNumbers.length === 0) throw new TemplateError(`${f.rule.name}: the opening evidence holds none of the numbers this template needs`);
  const ring = f.context?.baseline;
  const caveats = [
    ...(d.caveats ?? []),
    k.ind === "sensor" && f.rule.name === "indicator_threshold" ? "The second signal comes from other instruments that measure the same thing. Neither shows conditions at any one spot." : k.ind ? (d.secondCaveat ?? CAVEAT[k.ind]) : "No second signal has confirmed this yet.",
    // (A good-news case reports a drop: "not a local spike" would say the opposite of what its ring shows.)
    f.rule.name !== "improvement" && ring && typeof ring.ratio === "number" && ring.ratio < 1 && PER_AREA.test(ring.metric) && "The surroundings show more of this per unit area than the watch area itself, so it is part of a wider pattern, not a local spike.",
    later && "The numbers are from when the case was opened. Later readings are listed with the evidence and can differ.",
  ].filter((x): x is string => Boolean(x));
  // A method or provider signal says how independent the second look was; no template claims "high".
  return { headline, narrative, keyNumbers, confidence: k.ind === "sensor" || k.ind === "provider" || k.ind === "revisit" ? "medium" : "low", caveats };
}
