// forest_loss@1.0 — primary: GFW integrated deforestation alerts (GLAD-L + GLAD-S2 + RADD)
// over the last N days; confirmation: later Sentinel-2 passes show the alerted pixels lost
// their canopy while un-alerted forest beside them did not (Earth Engine, `forest_change`).
// Fallback when Earth Engine can't answer: the older whole-box NDVI comparison (Copernicus),
// only where the alerts cover enough of the box for its mean to move. Baseline: alert density
// in a neighbourhood ring, so a quiet AOI next to a loud region — or the reverse — is visible
// in the finding itself.
//
// The version stays 1.0 on purpose: detection is unchanged, and the finding key includes the
// version, so a bump would orphan every open case. The confirming signal names its own method.

import { MAPBIOMAS_YEAR, geeStatus, insideMapBiomasBrazil, livingValueForFinding, mapbiomasConvertedPct } from "../../clients/naturalvalue.js";
import { COMPOSITE_DAYS, PIXEL_DROP, S2_SR, type ForestChange } from "../../clients/forestchange.js";
import { bboxAreaKm2 } from "../../clients/protected.js";
import type { Evidence } from "../../ledger/schema.js";
import type { BBox } from "../../types.js";
import { addDays, isoDate } from "../../util.js";
import { QuotaExceeded } from "../quota.js";
import { bboxArea, bboxPolygon, dayStart, defineRule, num, ringBBox, type Candidate, type Confirmation, type RuleContext } from "./types.js";

const GFW_MAX_AREA_DEG2 = 4; // forest_alerts caps the AOI at 4 deg²

interface AlertsResult {
  window: { from: string; to: string };
  alertCount: number;
  areaHa: number;
  /** forest_alerts returns `{ high: { alertCount, areaHa }, highest: … }` (live-verified 2026-09-26). */
  byConfidence?: Record<string, { alertCount: number; areaHa: number | null } | number>;
  note?: string;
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

/** Days of scenes after the alert window before the first check (≥ 2 Sentinel-2 revisits). */
const MIN_AFTER_DAYS = 10;

interface CompareResult {
  dateA: string;
  dateB: string;
  validPctA: number;
  validPctB: number;
  delta: { meanChange: number };
  provenanceA?: { scenes?: string[] };
  provenanceB?: { scenes?: string[] };
}

export const forestLoss = defineRule({
  name: "forest_loss",
  version: "1.0",
  tier: 1,
  description: "Deforestation alerts above a size threshold, confirmed when later optical passes show the alerted pixels lost vegetation and the forest beside them did not.",
  blindSpots: [
    "Coverage is 30°N–30°S only — zero alerts outside the tropics means 'not monitored', not 'no loss'.",
    "Cannot distinguish legal clearing, fire, storm damage and selective logging from illegal clearing; attribution needs concession/protected-area layers (M3).",
    "Alerts lag reality by ~1–2 weeks; a burst just before the sweep is undercounted.",
    "Regrowth and plantation harvest cycles look like loss; the baseline ring only partly compensates.",
    "The optical check looks at the five ~2 km cells with the most alerts, not at every alert; scattered small clearings elsewhere in the area are not checked one by one.",
    "Persistent cloud can delay optical confirmation for months (SAR-only RADD alerts stay 'candidate').",
  ],
  requires: ["GFW_API_KEY"],
  confirmAnyOf: [["GEE_SERVICE_ACCOUNT_JSON"], ["CDSE_CLIENT_ID", "CDSE_CLIENT_SECRET"]],
  // Sentinel-2 passes every ~5 days; once the after-composite is full only a revised alert layer changes the answer.
  recheckDays: (observedAt, now) => (Date.parse(now) - Date.parse(observedAt) <= COMPOSITE_DAYS * 86_400_000 ? 5 : 30),
  ringKm: 25,
  defaults: { days: 90, minConfidence: "high", minAlerts: 50, minHa: 5, ndviDrop: 0.1, minValidPct: 60, minNetDrop: 0.2, minLossHa: 40 },

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = { ...forestLoss.defaults, ...ctx.params };
    const days = num(p.days, 90);
    const args = { bbox: ctx.aoi.bbox, days, minConfidence: String(p.minConfidence) };
    const r = (await ctx.call("forest_alerts", args)) as AlertsResult;
    if (r.alertCount < num(p.minAlerts, 50) || r.areaHa < num(p.minHa, 5)) return null;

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
        method: { name: "forest_alerts", version: "1.0", params: args },
        summary: `${r.alertCount} alerts (≥ ${String(p.minConfidence)} confidence), ${r.areaHa} ha, ${r.window.from}…${r.window.to}.${r.note ? ` ${r.note}` : ""}`,
        values: { alerts: r.alertCount, ha: r.areaHa, ...flattenConfidence(r.byConfidence), ...livingValues },
      },
    ];

    // Regional baseline: alert density (ha per deg²) in a ring around the AOI vs the AOI.
    let baseline: Candidate["baseline"];
    const ring = fitRing(ctx.aoi.bbox, forestLoss.ringKm);
    if (ring) {
      try {
        const rr = (await ctx.call("forest_alerts", { ...args, bbox: ring.bbox })) as AlertsResult;
        const aoiValue = r.areaHa / bboxArea(ctx.aoi.bbox);
        const regionalValue = rr.areaHa / bboxArea(ring.bbox);
        baseline = { metric: "alert ha per deg²", ringKm: ring.km, aoiValue: round3(aoiValue), regionalValue: round3(regionalValue), ratio: regionalValue > 0 ? round3(aoiValue / regionalValue) : null };
      } catch {
        /* baseline is context, never a blocker */
      }
    }

    return {
      title: `Forest loss${ctx.aoi.name ? `, ${ctx.aoi.name}` : ""}: ${r.areaHa} ha in ${days} d`,
      summary:
        `${r.alertCount} GFW integrated deforestation alerts (≥ ${String(p.minConfidence)} confidence) covering ${r.areaHa} ha ` +
        `between ${r.window.from} and ${r.window.to}` +
        (baseline?.ratio != null ? `; AOI alert density is ${baseline.ratio}× its ${baseline.ringKm} km neighbourhood` : "") +
        ". Awaiting optical confirmation.",
      observedAt,
      evidence,
      values: { alerts: r.alertCount, ha: r.areaHa, ...livingValues },
      geometry: bboxPolygon(ctx.aoi.bbox),
      baseline,
      notes: [living.note, ...(converted ? [`The watch area is ${converted.pct} % converted land (MapBiomas ${converted.year}: pasture, crops, mosaic, urban, mining).`] : [])],
    };
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    const p = { ...forestLoss.defaults, ...ctx.params };
    let first: unknown;
    try {
      return await confirmOnAlertedPixels(ctx, p, candidate);
    } catch (err) {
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

type ConfirmInput = Parameters<typeof forestLoss.confirm>[1];

/** Earth Engine: did the alerted pixels lose canopy, beyond what the forest beside them did? */
async function confirmOnAlertedPixels(ctx: RuleContext, p: Record<string, unknown>, candidate: ConfirmInput): Promise<Confirmation | null> {
  const dateTo = candidate.observedAt.slice(0, 10);
  const asOf = ctx.now.slice(0, 10);
  if (asOf < addDays(dateTo, MIN_AFTER_DAYS)) return null; // too few later passes yet
  const args = { query: "forest_change", bbox: ctx.aoi.bbox, dateFrom: addDays(dateTo, -num(p.days, 90)), dateTo, asOf };
  const c = (await ctx.call("gee_query", args)) as ForestChange;
  const { alerted: a, reference: r } = c;
  if (a.delta === null || r.delta === null || c.netDelta === null) return null; // no alerted or no clear pixels
  if (Math.min(a.validPctBefore, a.validPctAfter) < num(p.minValidPct, 60)) return null; // clouds — try again later
  if (c.netDelta > -num(p.minNetDrop, 0.2)) return null; // the forest beside it changed as much: season or haze
  // Strict on purpose (0.2 net, 40 ha): on 2026-12-22 a control would have confirmed at 31 ha and another sat at
  // −0.208 / 24 ha. `minHa` opens a candidate; it must not lower what counts as confirmed loss.
  if (a.droppedHa < num(p.minLossHa, 40)) return null;
  return {
    independence: "revisit",
    signal: {
      id: `s2-forest-change-${ctx.aoi.id}-${args.dateFrom}..${dateTo}`,
      kind: "scene",
      source: "sentinel-2-l2a",
      collection: S2_SR,
      datetime: dayStart(c.after.to),
      href: "https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED",
      // Everything needed to recompute it: cells, windows, scene ids and the alert layers used.
      method: { ...c.method, params: { ...args, before: c.before, after: c.after, cells: c.cells, scenes: c.scenes, alertLayers: c.alertLayers, source: c.source } },
      summary:
        `Later satellite passes: in the ${c.cells.length} cells (~2 km) with the most alerts, ${a.ha} ha of alerted forest went from NDVI ${a.ndviBefore} ` +
        `(${c.before.from}…${c.before.to}) to ${a.ndviAfter} (${c.after.from}…${c.after.to}), a change of ${a.delta}; forest without alerts in the same cells changed ${r.delta}. ` +
        `${a.droppedHa} ha lost at least ${PIXEL_DROP} NDVI. Clear views of ${a.validPctBefore}% / ${a.validPctAfter}% of alerted pixels (Cloud Score+ masked medians, ${c.scenes.before.length} / ${c.scenes.after.length} scenes).`,
      values: {
        ndviBefore: a.ndviBefore!,
        ndviAfter: a.ndviAfter!,
        deltaNdvi: a.delta,
        referenceDeltaNdvi: r.delta,
        netDeltaNdvi: c.netDelta,
        checkedAlertHa: a.ha,
        confirmedLossHa: a.droppedHa,
        validPctA: a.validPctBefore,
        validPctB: a.validPctAfter,
      },
    },
  };
}

/** Copernicus: mean NDVI of the whole watch box, before vs after. */
async function confirmOnWholeBox(ctx: RuleContext, p: Record<string, unknown>, candidate: ConfirmInput): Promise<Confirmation | null> {
  const dateB = candidate.observedAt.slice(0, 10);
  const dateA = addDays(dateB, -(num(p.days, 90) + 45));
  const args = { bbox: ctx.aoi.bbox, dateA, dateB, index: "NDVI", composite: "median", width: 256 };
  const c = (await ctx.call("eo_compare", args)) as CompareResult;
  const minValid = Math.min(c.validPctA, c.validPctB);
  if (minValid < num(p.minValidPct, 60)) return null; // clouds — try again next sweep
  if (c.delta.meanChange > -num(p.ndviDrop, 0.1)) return null;
  const scenes = [...(c.provenanceA?.scenes ?? []), ...(c.provenanceB?.scenes ?? [])];
  return {
    independence: "sensor",
    signal: {
      id: `s2-ndvi-median-${ctx.aoi.id}-${dateA}..${dateB}`,
      kind: "scene",
      source: "sentinel-2-l2a",
      datetime: dayStart(dateB),
      method: { name: "eo_compare", version: "1.0", params: args },
      summary: `Median-composite NDVI changed ${c.delta.meanChange.toFixed(3)} (${dateA} → ${dateB}); valid pixels ${c.validPctA}% / ${c.validPctB}%.${scenes.length ? ` Scenes: ${scenes.slice(0, 6).join(", ")}` : ""}`,
      values: { deltaNdvi: c.delta.meanChange, validPctA: c.validPctA, validPctB: c.validPctB },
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

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

// Exported for tests: the date arithmetic the rule relies on.
export const _dates = { isoDate, addDays };
