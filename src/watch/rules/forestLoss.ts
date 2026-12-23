// forest_loss@2.0 — primary: GFW integrated deforestation alerts (GLAD-L + GLAD-S2 + RADD)
// over the last N days, more than the same area has seen in any N days of the years before
// (its own record, by a clear margin). Confirmation: later Sentinel-2 passes show the alerted
// pixels lost their canopy while un-alerted forest beside them did not (Earth Engine,
// `forest_change`). Fallback when Earth Engine can't answer: a whole-box NDVI comparison
// (Copernicus), only where the alerts cover enough of the box for its mean to move, and against
// the same season a year earlier.
//
// 2.0 replaced 1.0's "at least 1.5 times as dense as the surrounding ring" after the backtest of
// 2026-12-22: that test let two pristine controls through (Jaú 1.51, Salonga 1.73) and kept out
// the places where a whole region is being cleared. Measured the same day on the 2024 fire season,
// the largest loss on record in these areas: São Félix do Xingu fell from 1.58 to 0.84 times its
// ring as the season went on, Velasco (Bolivia) sat at 0.85 to 1.0. The ring is still reported,
// as context. What counts as confirmed loss is unchanged.
//
// Why these numbers (weekly replay 2023-01…2026-11 on 32 areas, 8 of them controls, 6,528 area-weeks,
// with this file's own judgeOwnHistory on matured alerts; see backtest/README.md):
//   own record         a case could open in 2.9 % of area-weeks, 19 openings in 125 area-years
//                      (0.15 per area and year; 6 of them at controls). Every area but two cleared
//                      1.0's floor in 83 % of its weeks.
//   recordFactor 1.25  a margin, not a fitted value: 3.6 % of area-weeks at 1.0, 2.9 % at 1.25,
//                      2.4 % at 1.5, and the same six control openings at all three. The Salonga
//                      control peaked at 1.09 times its record.
//   minLossHa over it  where the record is a few dozen hectares, 1.25 times it is a few hectares
//                      more: the step above the record must be at least the area that has to be
//                      confirmed afterwards. Control openings 8 → 6; no event lost.
//   historyYears 5     from 2020 at the earliest (GFW_HISTORY_START); at least 3 years, or no verdict.
// The window counts alerts of high confidence only, and alerts take weeks to reach it (26 % of the
// last 90 days' area was still below it on 2026-12-22, against 0.0–0.1 % in finished years), so a
// live window is compared with a complete past: the test errs towards silence.

import { MAPBIOMAS_YEAR, geeStatus, insideMapBiomasBrazil, livingValueForFinding, mapbiomasConvertedPct } from "../../clients/naturalvalue.js";
import { COMPOSITE_DAYS, PIXEL_DROP, S2_SR, type ForestChange } from "../../clients/forestchange.js";
import type { GfwOwnHistory } from "../../clients/gfw.js";
import { bboxAreaKm2 } from "../../clients/protected.js";
import type { Evidence } from "../../ledger/schema.js";
import type { BBox } from "../../types.js";
import { addDays, isoDate } from "../../util.js";
import { QuotaExceeded } from "../quota.js";
import { bboxArea, bboxPolygon, dayStart, defineRule, num, ringBBox, sceneIds, type Candidate, type Confirmation, type RuleContext } from "./types.js";

const GFW_MAX_AREA_DEG2 = 4; // forest_alerts caps the AOI at 4 deg²

interface AlertsResult {
  window: { from: string; to: string };
  alertCount: number;
  areaHa: number;
  /** forest_alerts returns `{ high: { alertCount, areaHa }, highest: … }` (live-verified 2026-09-26). */
  byConfidence?: Record<string, { alertCount: number; areaHa: number | null } | number>;
  note?: string;
  /** Present when `historyYears` was asked for. */
  history?: GfwOwnHistory;
}

/** Evidence `values` must be flat numbers — `{ high: { alertCount, areaHa } }` → `{ high_alerts, high_ha }`. */
function flattenConfidence(bc: AlertsResult["byConfidence"]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [conf, v] of Object.entries(bc ?? {})) {
    if (typeof v === "number") out[`${conf}_alerts`] = v;
    else {
      out[`${conf}_alerts`] = v.alertCount;
      if (typeof v.areaHa === "number") out[`${conf}_ha`] = v.areaHa;
    }
  }
  return out;
}

// What minNetDrop has to beat, measured live 2026-12-22 (yearsBack: 1): the same check on the same
// alerted pixels one year earlier, before anything was alerted there, on 59 areas and 12 control
// windows. With enough clear pixels (n = 70) the season alone gave a net change between −0.092 and
// +0.092, never a confirmation; the same areas in 2026 went down to −0.53.

/** Days of scenes after the alert window before the first check (≥ 2 Sentinel-2 revisits). */
const MIN_AFTER_DAYS = 10;

interface CompareResult {
  dateA: string;
  dateB: string;
  validPctA: number;
  validPctB: number;
  delta: { meanChange: number };
  provenanceA?: { scenes?: { id: string }[] };
  provenanceB?: { scenes?: { id: string }[] };
}

export const forestLoss = defineRule({
  name: "forest_loss",
  version: "2.0",
  // Not `rechecksSuperseded`: a forest case has no confirmation deadline, so an old case that passes detection
  // but is not yet confirmed would be judged again, with an Earth Engine call, on every sweep.
  supersedes: ["1.0"],
  tier: 1,
  description: "More deforestation alerts than the same area has seen in any such period of the years before, confirmed when later optical passes show the alerted pixels lost vegetation and the forest beside them did not.",
  blindSpots: [
    "Coverage is 30°N–30°S only — zero alerts outside the tropics means 'not monitored', not 'no loss'.",
    "Cannot distinguish legal clearing, fire, storm damage and selective logging from illegal clearing; attribution needs concession/protected-area layers (M3).",
    "Alerts lag reality by ~1–2 weeks; a burst just before the sweep is undercounted.",
    "Regrowth and plantation harvest cycles look like loss.",
    "A place is compared with its own record of the last few years (2020 at the earliest): steady clearing at the usual rate opens no case, however large, and a record year raises the bar for the years after it.",
    "Alerts take weeks to reach high confidence, so a live window undercounts against the finished years it is compared with: a new record is recognised late, or missed when it is narrow.",
    "The optical check looks at the five ~2 km cells with the most alerts, not at every alert; scattered small clearings elsewhere in the area are not checked one by one.",
    "Persistent cloud can delay optical confirmation for months (SAR-only RADD alerts stay 'candidate').",
  ],
  requires: ["GFW_API_KEY"],
  confirmAnyOf: [["GEE_SERVICE_ACCOUNT_JSON"], ["CDSE_CLIENT_ID", "CDSE_CLIENT_SECRET"]],
  // Sentinel-2 passes every ~5 days; once the after-composite is full only a revised alert layer changes the answer.
  recheckDays: (observedAt, now) => (Date.parse(now) - Date.parse(observedAt) <= COMPOSITE_DAYS * 86_400_000 ? 5 : 30),
  // The layer gets one new version a day at most (29 in the 31 days to 2026-12-23), from satellites that come by every 5 to 12 days.
  everyHours: 24,
  ringKm: 25,
  defaults: { days: 90, minConfidence: "high", minAlerts: 50, minHa: 5, ndviDrop: 0.1, minValidPct: 60, minNetDrop: 0.2, minLossHa: 40, historyYears: 5, minHistoryYears: 3, recordFactor: 1.25 },

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = { ...forestLoss.defaults, ...ctx.params };
    const days = num(p.days, 90);
    // The window ends on the sweep's day, so the same sweep can be repeated for a past date.
    const args = { bbox: ctx.aoi.bbox, days, endDate: ctx.now.slice(0, 10), minConfidence: String(p.minConfidence) };
    const r = (await ctx.call("forest_alerts", { ...args, historyYears: num(p.historyYears, 5) })) as AlertsResult;
    if (r.alertCount < num(p.minAlerts, 50) || r.areaHa < num(p.minHa, 5)) return null;

    // The place against its own past: without that comparison there is no case, so a missing one is an error.
    if (!r.history) throw new Error("forest_alerts returned no history to compare with");
    const own = judgeOwnHistory(r.areaHa, r.history, p);
    if (!own.pass) {
      ctx.note?.(`${r.areaHa} hectares of forest alerts in the ${days} days to ${r.window.to}. ${own.words}`, false);
      return null;
    }

    const observedAt = dayStart(r.window.to);
    // What the cleared area was doing alive (benefit transfer; GFW alerts are tropical-only).
    const living = livingValueForFinding(r.areaHa, "tropical_forest");
    const converted = await watchAreaConverted(ctx);
    const livingValues = {
      living_value_usd_yr: living.annualUsd,
      living_value_100y_usd: living.horizonUsd,
      living_value_100y_npv2_usd: living.npvUsd,
      ...(converted ? { watch_area_converted_pct: converted.pct } : {}),
    };
    const evidence: Evidence[] = [
      {
        id: `gfw-integrated-${ctx.aoi.id}-${r.window.from}..${r.window.to}`,
        kind: "alert",
        source: "gfw-integrated-alerts",
        datetime: observedAt,
        href: "https://data-api.globalforestwatch.org/dataset/gfw_integrated_alerts",
        // GFW adds alerts to past days for weeks, so a total only holds as of a moment. The history is stored
        // with its dates: the same query (forest_alerts with historyYears) returns it again.
        method: { name: "forest_alerts", version: "2.0", params: { ...args, historyYears: num(p.historyYears, 5), asOf: ctx.now, history: r.history } },
        summary:
          `${r.alertCount} alerts (≥ ${String(p.minConfidence)} confidence), ${r.areaHa} ha, ${r.window.from}…${r.window.to}, as of ${ctx.now.slice(0, 10)}. ` +
          `${own.words}${r.note ? ` ${r.note}` : ""}`,
        values: { alerts: r.alertCount, ha: r.areaHa, ...flattenConfidence(r.byConfidence), ...own.values, ...livingValues },
      },
    ];

    // Context only, and only for a case: alert density (ha per deg²) in the ring around the area, the area itself left out.
    let baseline: Candidate["baseline"];
    const ring = fitRing(ctx.aoi.bbox, forestLoss.ringKm);
    if (ring) {
      try {
        const rr = (await ctx.call("forest_alerts", { ...args, bbox: ring.bbox })) as AlertsResult;
        const aoiValue = r.areaHa / bboxArea(ctx.aoi.bbox);
        const regionalValue = Math.max(0, rr.areaHa - r.areaHa) / (bboxArea(ring.bbox) - bboxArea(ctx.aoi.bbox));
        baseline = { metric: RING_METRIC, ringKm: ring.km, aoiValue: round3(aoiValue), regionalValue: round3(regionalValue), ratio: regionalValue > 0 ? round3(aoiValue / regionalValue) : null };
      } catch {
        // The surroundings no longer decide anything: a failed read leaves the case without that line.
      }
    }

    return {
      title: `Forest loss${ctx.aoi.name ? `, ${ctx.aoi.name}` : ""}: ${r.areaHa} ha in ${days} d`,
      summary:
        `${r.alertCount} GFW integrated deforestation alerts (≥ ${String(p.minConfidence)} confidence) covering ${r.areaHa} ha ` +
        `between ${r.window.from} and ${r.window.to}. ${own.words}` +
        (baseline?.ratio != null ? ` Alert density is ${baseline.ratio}× that of the surrounding ${baseline.ringKm} km.` : "") +
        " Awaiting optical confirmation.",
      observedAt,
      evidence,
      values: { alerts: r.alertCount, ha: r.areaHa, ...own.values, ...livingValues },
      geometry: bboxPolygon(ctx.aoi.bbox),
      baseline,
      notes: [living.note, ...(converted ? [`The watch area is ${converted.pct} % converted land (MapBiomas ${converted.year}: pasture, crops, mosaic, urban, mining).`] : [])],
    };
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    const p = { ...forestLoss.defaults, ...ctx.params };
    const own = await ownRecord(ctx, p, candidate);
    ctx.explain?.("own record", own.pass ? "pass" : "fail", `${num(candidate.values.ha, 0)} hectares of forest alerts in the ${num(p.days, 90)} days to ${candidate.observedAt.slice(0, 10)}. ${own.words}`);
    // Not above the place's own record: no confirmation. A thorough recheck still runs the pixel test, to report it.
    if (!own.pass && !ctx.thorough) return null;
    let first: unknown;
    try {
      const conf = await confirmOnAlertedPixels(ctx, p, candidate);
      return own.pass ? conf : null;
    } catch (err) {
      if (!own.pass) throw err;
      first = err;
    }
    // A box mean can fall by X only if at least X of the box lost everything (NDVI ≤ 1); on a
    // smaller share the drop would be the season, so this check can't stand in.
    const alertedShare = num(candidate.values.ha, 0) / (bboxAreaKm2(ctx.aoi.bbox) * 100);
    if (alertedShare < num(p.ndviDrop, 0.1)) throw first;
    try {
      return await confirmOnWholeBox(ctx, p, candidate);
    } catch (err) {
      throw first instanceof QuotaExceeded ? err : first;
    }
  },
});

const RING_METRIC = "alert ha per deg², ring without the area itself";

/**
 * The test a case has to pass before anything else: more alerted area than in any window of the same
 * length in the years before, by `recordFactor` and by at least the area that must later be confirmed.
 * Returns the verdict, the sentence that states it with its numbers, and the numbers for the evidence.
 */
export function judgeOwnHistory(areaHa: number, h: GfwOwnHistory, p: Record<string, unknown>): { pass: boolean; words: string; values: Record<string, number> } {
  const factor = num(p.recordFactor, 1.25);
  const minOver = num(p.minLossHa, 40);
  const minYears = num(p.minHistoryYears, 3);
  const past = `the ${h.years} years before (${h.from} to ${h.to})`;
  if (h.years < minYears) return { pass: false, words: `Only ${h.years} years of alerts exist to compare with (${h.from} to ${h.to}); at least ${minYears} are needed to call anything unusual.`, values: { history_years: h.years } };
  const record = h.record?.areaHa ?? 0;
  const values = { record_ha: record, history_years: h.years, ...(record > 0 ? { times_record: round2(areaHa / record) } : {}) };
  const when = h.record ? `, from ${h.record.from} to ${h.record.to}` : "";
  const pass = areaHa >= factor * record && areaHa - record >= minOver;
  if (pass) return { pass, values, words: record > 0 ? `That is ${values.times_record} times the most this area had in any period of the same length in ${past}: ${record} ha${when}.` : `No alerts at all were recorded in this area in ${past}.` };
  const need = round2(Math.max(factor * record, record + minOver));
  return {
    pass,
    values,
    words:
      areaHa <= record
        ? `That is not unusual for this area: it had ${record} ha${when}, the most in any period of the same length in ${past}. A case needs at least ${need} ha here: ${factor} times that record, and ${minOver} ha more than it.`
        : `That is above the most this area had in any period of the same length in ${past}, ${record} ha${when}, but not clearly: a case needs at least ${need} ha here, ${factor} times that record and ${minOver} ha more than it.`,
  };
}

/** The own-record test for a case: from its evidence, or asked again for its dates when it was opened before 2.0. */
async function ownRecord(ctx: RuleContext, p: Record<string, unknown>, candidate: Parameters<typeof forestLoss.confirm>[1]) {
  const ha = num(candidate.values.ha, 0);
  const stored = (candidate.evidence[0]?.method.params as { history?: GfwOwnHistory } | undefined)?.history;
  if (stored) return judgeOwnHistory(ha, stored, p);
  const args = { bbox: ctx.aoi.bbox, days: num(p.days, 90), endDate: candidate.observedAt.slice(0, 10), minConfidence: String(p.minConfidence), historyYears: num(p.historyYears, 5) };
  const r = (await ctx.call("forest_alerts", args)) as AlertsResult;
  if (!r.history) throw new Error("forest_alerts returned no history to compare with");
  return judgeOwnHistory(ha, r.history, p);
}

type ConfirmInput = Parameters<typeof forestLoss.confirm>[1];

/** Earth Engine: did the alerted pixels lose canopy, beyond what the forest beside them did? */
async function confirmOnAlertedPixels(ctx: RuleContext, p: Record<string, unknown>, candidate: ConfirmInput): Promise<Confirmation | null> {
  const dateTo = candidate.observedAt.slice(0, 10);
  const asOf = ctx.now.slice(0, 10);
  const say = (outcome: "pass" | "fail" | "unknown", detail: string) => ctx.explain?.("alerted pixels", outcome, detail);
  if (asOf < addDays(dateTo, MIN_AFTER_DAYS)) {
    say("unknown", "It is too early to check: too few satellite passes since the alerts.");
    return null; // too few later passes yet
  }
  const args = { query: "forest_change", bbox: ctx.aoi.bbox, dateFrom: addDays(dateTo, -num(p.days, 90)), dateTo, asOf };
  const c = (await ctx.call("gee_query", args)) as ForestChange;
  const { alerted: a, reference: r, overlap: o } = c;
  if (a.delta === null || r.delta === null || c.netDelta === null) {
    say("unknown", "The satellite images hold no usable alerted pixels, or no clear forest beside them to compare with.");
    return null; // no alerted or no clear pixels
  }
  if (Math.min(a.validPctBefore, a.validPctAfter) < num(p.minValidPct, 60)) {
    say("unknown", `Clouds: only ${Math.min(a.validPctBefore, a.validPctAfter)}% of the alerted pixels were seen clearly (at least ${num(p.minValidPct, 60)}% is required).`);
    return null; // clouds — try again later
  }
  const measured = `On the alerted pixels the greenness index changed by ${a.delta}, and by ${r.delta} on forest without alerts beside them: a net change of ${c.netDelta}.`;
  if (c.netDelta > -num(p.minNetDrop, 0.2)) {
    say("fail", `Later satellite passes show no clear loss of canopy on the alerted pixels. ${measured} A net drop of at least ${num(p.minNetDrop, 0.2)} is required, because the forest beside them changes with the season too.`);
    return null; // the forest beside it changed as much: season or haze
  }
  // Strict on purpose (0.2 net, 40 ha): on 2026-12-22 a control would have confirmed at 31 ha and another sat at
  // −0.208 / 24 ha. `minHa` opens a candidate; it must not lower what counts as confirmed loss.
  if (a.droppedHa < num(p.minLossHa, 40)) {
    say("fail", `Later satellite passes show canopy loss on the alerted pixels, but on too small an area to count: ${a.droppedHa} hectares, where at least ${num(p.minLossHa, 40)} are required. ${measured}`);
    return null;
  }
  say("pass", `Later satellite passes show real loss of canopy on the alerted pixels: ${a.droppedHa} hectares lost their greenness. ${measured}`);
  return {
    independence: "revisit",
    signal: {
      id: `s2-forest-change-${ctx.aoi.id}-${args.dateFrom}..${dateTo}`,
      kind: "scene",
      source: "sentinel-2-l2a",
      collection: S2_SR,
      datetime: dayStart(c.after.to),
      href: "https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED",
      // Everything needed to recompute it: cells, windows, scene ids, the alert layers used and when.
      method: { ...c.method, params: { ...args, before: c.before, after: c.after, cells: c.cells, scenes: c.scenes, alertLayers: c.alertLayers, computedAt: c.computedAt, source: c.source } },
      summary:
        `Later satellite passes: in the ${c.cells.length} cells (~2 km) with the most alerts, ${a.ha} ha of alerted forest went from NDVI ${a.ndviBefore} ` +
        `(${c.before.from}…${c.before.to}) to ${a.ndviAfter} (${c.after.from}…${c.after.to}), a change of ${a.delta}; forest without alerts in the same cells changed ${r.delta}. ` +
        `${a.droppedHa} ha lost at least ${PIXEL_DROP} NDVI. Clear views of ${a.validPctBefore}% / ${a.validPctAfter}% of alerted pixels (Cloud Score+ masked medians, ${c.scenes.before.length} / ${c.scenes.after.length} scenes). ` +
        `Of ${a.pixels} alerted pixels, radar flagged ${o.radarPixels}, optical ${o.opticalPixels}, both ${o.bothPixels}. ` +
        `Fire was detected (MODIS, 1 km) over ${c.firePct}% of them. Alert layers as of ${c.computedAt.slice(0, 10)}.`,
      values: {
        ndviBefore: a.ndviBefore!,
        ndviAfter: a.ndviAfter!,
        // Not `deltaNdvi`: that key means "over the whole area" to the narration.
        alertedDeltaNdvi: a.delta,
        controlDeltaNdvi: r.delta,
        netDeltaNdvi: c.netDelta,
        alertedPixels: a.pixels,
        alertedClearPixels: a.clearPixels,
        controlPixels: r.pixels,
        controlClearPixels: r.clearPixels,
        radarPixels: o.radarPixels,
        opticalPixels: o.opticalPixels,
        radarAndOpticalPixels: o.bothPixels,
        firePct: c.firePct,
        checkedAlertHa: a.ha,
        confirmedLossHa: a.droppedHa,
        validPctA: a.validPctBefore,
        validPctB: a.validPctAfter,
      },
    },
  };
}

/** Copernicus: mean NDVI of the whole watch box, before vs after, beyond the same dates a year earlier. */
async function confirmOnWholeBox(ctx: RuleContext, p: Record<string, unknown>, candidate: ConfirmInput): Promise<Confirmation | null> {
  const dateB = candidate.observedAt.slice(0, 10);
  const dateA = addDays(dateB, -(num(p.days, 90) + 45));
  const args = { bbox: ctx.aoi.bbox, dateA, dateB, index: "NDVI", composite: "median", width: 256 };
  const c = (await ctx.call("eo_compare", args)) as CompareResult;
  const minValid = Math.min(c.validPctA, c.validPctB);
  if (minValid < num(p.minValidPct, 60)) return null; // clouds — try again next sweep
  if (c.delta.meanChange > -num(p.ndviDrop, 0.1)) return null;
  const y = (await ctx.call("eo_compare", { ...args, dateA: addDays(dateA, -365), dateB: addDays(dateB, -365) })) as CompareResult;
  if (Math.min(y.validPctA, y.validPctB) < num(p.minValidPct, 60)) return null; // no usable control year
  const net = round3(c.delta.meanChange - y.delta.meanChange);
  if (net > -num(p.ndviDrop, 0.1)) return null; // last year's season did the same
  const scenes = sceneIds(c.provenanceA, c.provenanceB);
  return {
    independence: "sensor",
    signal: {
      id: `s2-ndvi-median-${ctx.aoi.id}-${dateA}..${dateB}`,
      kind: "scene",
      source: "sentinel-2-l2a",
      datetime: dayStart(dateB),
      method: { name: "eo_compare", version: "1.0", params: { ...args, controlYearsBack: 1, scenes, computedAt: ctx.now } },
      summary: `Median-composite NDVI changed ${c.delta.meanChange.toFixed(3)} (${dateA} → ${dateB}), against ${y.delta.meanChange.toFixed(3)} over the same dates a year earlier; valid pixels ${c.validPctA}% / ${c.validPctB}%.${scenes.length ? ` Scenes: ${scenes.slice(0, 6).join(", ")}` : ""}`,
      values: { deltaNdvi: c.delta.meanChange, yearEarlierDeltaNdvi: y.delta.meanChange, netDeltaNdvi: net, validPctA: c.validPctA, validPctB: c.validPctB },
    },
  };
}

/**
 * Context only: how much of the watch area MapBiomas already calls converted. Brazil AOIs with
 * Earth Engine configured; any failure → null (never blocks the finding). The lost area itself
 * is still valued as forest — it was forest before the alert.
 */
async function watchAreaConverted(ctx: RuleContext): Promise<{ pct: number; year: number } | null> {
  if (geeStatus() !== true || !insideMapBiomasBrazil(ctx.aoi.bbox)) return null;
  try {
    const r = (await ctx.call("gee_query", { query: "land_cover", dataset: "mapbiomas", year: MAPBIOMAS_YEAR, bbox: ctx.aoi.bbox })) as { classes?: { code: number; sharePct: number }[] };
    const pct = mapbiomasConvertedPct(r.classes ?? []);
    return pct === null ? null : { pct, year: MAPBIOMAS_YEAR };
  } catch {
    return null;
  }
}

/** Largest ring ≤ ringKm whose bbox stays under the GFW area cap; null if the AOI itself is too big. */
export function fitRing(bbox: BBox, km: number): { bbox: BBox; km: number } | null {
  for (let k = km; k >= 5; k = Math.floor(k / 2)) {
    const r = ringBBox(bbox, k);
    if (bboxArea(r) <= GFW_MAX_AREA_DEG2 * 0.98) return { bbox: r, km: k };
  }
  return null;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

// Exported for tests: the date arithmetic the rule relies on.
export const _dates = { isoDate, addDays };
