// fires_in_protected@3.0 — primary: hot VIIRS (NOAA-20) detections inside the legal boundary
// of a named protected area (WDPA polygon, not the watch box), away from active volcanoes,
// and more of them within two days than the same boundary saw in all but one of the earlier
// years on record (2012 on). Confirmation: a second look at least six hours apart — another
// satellite or the same one — found fire within 5 km of those detections. Every query and
// every detection used is stored in the evidence, so the headline numbers can be recomputed
// from the case alone (scripts/check-fire-case.mjs).
//
// 2.0 replaced 1.0 after the audit of 2026-12-22: 1.0 counted detections anywhere in the
// watch box and took any later detection in it as the second signal.
// 3.0 replaced 2.0 after the backtest of the same day. 2.0 asked whether the area burned 1.5
// times as densely as the land around it, and confirmed a control: 18 detections in Selous on
// 2026-10-03, 4.2 times its surroundings — in a reserve whose two-day peak was 27 to 112 in
// every year from 2012 to 2025. It also took a sister satellite passing within the hour as the
// second signal. Open 1.0 and 2.0 cases are checked again under these rules by the kernel
// (`rechecksSuperseded`), on their original dates.
//
// Why these numbers (day-by-day replay 2019-01…2026-11 on 21 watched areas, 8,673 area-weeks; backtest/README.md):
//   whole earlier years, not the same weeks   a reference of ±15 days around the date opened 12 cases in the
//                      two Selous tiles in 8 years, each a shift in when the yearly burning peaks; whole years: 1.
//   higherYearsAllowed 1   one extreme year would otherwise blind a place for good. Tsavo West burned on
//                      2026-10-14 with 20 detections where only 2020 (50) had as many; the Day of Fire of 2019
//                      in Jamanxim reached 62 on the Suomi NPP record against 71 in 2014. The record comes from
//                      another satellite than the trigger, and on single days the two differ by up to three times.
//                      With one year allowed, 0.22 % of area-weeks can open a case, 16 openings in 166 area-years
//                      (none allowed: 0.08 %, 5; two: 0.35 %, 26; 2.0's gate: 3.3 %). The cost: Gospers Mountain
//                      2019 opens on 7 November, not 27 October, because Wollemi had burned harder in 2013 and 2018.
//   revisitHours 6     the three VIIRS satellites pass within about 50 minutes of each other; six hours
//                      separates one overpass from the next (about 12 hours apart).
// The density against the surroundings is still measured and reported; it no longer decides.
//
// The map pin stays coarse, and on Indigenous land the stored coordinates are rounded too:
// the people nearest a fire must never be put at risk by a precise public pin.

import { bboxAreaKm2 } from "../../clients/protected.js";
import type { PointsInAreas } from "../../clients/wdpa.js";
import type { Evidence } from "../../ledger/schema.js";
import type { BBox, FireDetection } from "../../types.js";
import { addDays } from "../../util.js";
import { dayStart, defineRule, num, ringBBox, ToolError, type Candidate, type Confirmation, type RuleContext } from "./types.js";
import { caseUnder } from "./sameFire.js";
import { ACTIVE_VOLCANOES, GVP_SOURCE } from "./volcanoes.js";

interface FiresResult {
  fires: FireDetection[];
  /** The feeds and days actually served; empty = no data for that satellite then. Absent when one feed was asked by name. */
  sources?: { source: string; date: string; dayRange: number }[];
}

/** A detection as the evidence stores it: [longitude, latitude, FRP in MW, time (UTC)]. */
export type StoredDetection = [lon: number, lat: number, frpMw: number, at: string];

const PLATFORM_LABEL: Record<string, string> = {
  VIIRS_NOAA20: "VIIRS on NOAA-20",
  VIIRS_NOAA21: "VIIRS on NOAA-21",
  VIIRS_SNPP: "VIIRS on Suomi NPP",
  MODIS: "MODIS on Terra and Aqua",
};

/** What `fire_history` returns: the place's own record, one entry per earlier calendar year. */
export interface FireHistory {
  source: string;
  query: Record<string, unknown>;
  days: number;
  years: { year: number; peak: number; peakDay: string | null; detections: number }[];
}

export const firesInProtected = defineRule({
  name: "fires_in_protected",
  version: "3.0",
  supersedes: ["1.0", "2.0"],
  rechecksSuperseded: true,
  tier: 1,
  description: "More hot fire detections inside a protected area's legal boundary than in all but one of the earlier years on record, seen again nearby at least six hours apart.",
  blindSpots: [
    "Cannot tell wildfire from managed burning, agricultural fire or a legal prescribed burn.",
    "VIIRS misses fires under cloud or smoke and small or short-lived fires between overpasses (about two a day per satellite).",
    "Boundaries are the World Database on Protected Areas' polygons simplified to about 330 m, and a detection marks a pixel of 375 m or more: a fire within a few hundred metres of the line may be on the other side.",
    "A place is compared with its own record since 2012: burning at its usual yearly level opens no case, however large, and a fire that grows slowly is recognised only once it passes that level.",
    "Earlier years are counted by VIIRS on Suomi NPP (Global Forest Watch's copy of NASA's archive), the current days by VIIRS on NOAA-20: the same instrument about 50 minutes apart. Over 40 days at Selous they counted 282 and 316 strong detections; single days differed by up to three times.",
    "The density against the surroundings (a 30 km margin around the watch box) is reported, not required: a park can open a case while the land around it burns as much.",
    "Fires within 10 km of a volcano that has erupted since 1900 are left out, even when they are real vegetation fires.",
    "A fire extreme_fire already has a case on (a fire at a settlement) gets no second case here; that case does not name the protected area.",
    "The second look shows the fire lasted across overpasses; a satellite carrying the same kind of sensor can share its errors (hot bare soil, metal roofs, industry).",
    "Says nothing about cause or responsibility; attribution needs land-tenure and concession layers.",
  ],
  // GFW_API_KEY is needed too (`fire_history`), but only for the few boxes with enough detections inside the
  // boundary, so it is not listed: listing it would stop every fire sweep on a day the forest rule has spent
  // the Global Forest Watch allowance. Without the key such a box is a gap in coverage, never a case.
  requires: ["FIRMS_MAP_KEY"],
  ringKm: 30,
  // The last day a second signal can fall on is `confirmDays` after the trigger; one more for late data.
  confirmWithinDays: 5,
  defaults: {
    dayRange: 2,
    minFrp: 20,
    minDetections: 5,
    source: "VIIRS_NOAA20",
    higherYearsAllowed: 1,
    minHistoryYears: 5,
    volcanoKm: 10,
    confirmSources: ["VIIRS_NOAA21", "VIIRS_SNPP", "MODIS"],
    confirmDetections: 3,
    confirmKm: 5,
    confirmDays: 3,
    revisitHours: 6,
  },

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = { ...firesInProtected.defaults, ...ctx.params };
    const quiet = (why: string, refuted: boolean): null => {
      ctx.note?.(why, refuted);
      return null;
    };
    const min = num(p.minDetections, 5);
    // A case judged again said at least this many were inside the area: fewer contradicts it.
    const claimed = Math.min(min, num(ctx.claim?.minDetections, min));
    const minFrp = num(p.minFrp, 20);
    const dayRange = num(p.dayRange, 2);
    const volcanoKm = num(p.volcanoKm, 10);
    const platform = String(p.source);
    const box = ctx.aoi.bbox;
    const inBox = (d: StoredDetection) => d[0] >= box[0] && d[0] <= box[2] && d[1] >= box[1] && d[1] <= box[3];

    // One request covers the watch box and its surroundings.
    const ring = ringBBox(box, firesInProtected.ringKm).map((v) => Math.round(v * 1e4) / 1e4) as BBox;
    const date = addDays(ctx.now.slice(0, 10), 1 - dayRange);
    const seen = await hotDetections(ctx, { platform, bbox: ring, date, dayRange, minFrp });
    if (!seen.sources.length) throw new ToolError("fires_in", `FIRMS serves no ${platform} data for ${date} + ${dayRange} d`);
    const boxHot = seen.hot.filter(inBox).length;
    if (boxHot < claimed) return quiet(`${boxHot} strong heat detections in the watched box; a case needs ${min}.`, true);

    const hot = seen.hot.filter((d) => !nearVolcano(d, volcanoKm));
    const atVolcano = seen.hot.filter((d) => inBox(d) && nearVolcano(d, volcanoKm)).length;
    if (boxHot - atVolcano < claimed)
      return quiet(`${atVolcano} of the ${boxHot} strong heat detections in the watched box are within ${volcanoKm} km of an active volcano and count as volcanic heat, not fire. That leaves ${boxHot - atVolcano}; a case needs ${min}.`, true);

    // The site the box was drawn for (`wdpa-<site id>[-tile]`); any other box: the area holding most detections.
    const wdpaId = /^wdpa-(\d+)(?:-\d+)?$/.exec(ctx.aoi.id)?.[1];
    const found = await inAreas(ctx, hot, [box, ring], wdpaId);
    const insideOf = (a: PointsInAreas["areas"][number]) => a.inside.map((i) => hot[i]!).filter(inBox);
    const area = found.areas.sort((a, b) => insideOf(b).length - insideOf(a).length)[0];
    const inside = area ? insideOf(area) : [];
    if (!area || inside.length < min)
      return quiet(`${inside.length || "None"} of the ${boxHot} strong heat detections in the watched box ${inside.length > 1 ? "were" : "was"} inside the legal boundary of ${area?.name ?? "a protected area"}; a case needs ${min}.`, inside.length < claimed);

    const [areaKm2, areaRingKm2] = area.areaKm2 as [number, number];
    const outside = hot.length - area.inside.length;
    const outsideKm2 = bboxAreaKm2(ring) - areaRingKm2;
    const density = (inside.length / areaKm2) * 1000;
    const around = (outside / outsideKm2) * 1000;
    const ratio = around > 0 ? round(density / around, 2) : null;

    // The place against its own record: the most it had inside this boundary within as many days, year by year.
    const history = await earlierYears(ctx, area.wdpaId, ctx.now, p);
    const own = judgeOwnRecord(inside.length, history, p);
    if (!own.pass) return quiet(`Real fire inside the legal boundary of ${area.name} (${inside.length} of the ${boxHot} strong heat detections in the watched box), but ${own.words}`, false);

    // One fire, one case: a fire extreme_fire already has a case on is left to that rule, as it leaves ours to us.
    const theirs = ctx.open || ctx.claim ? null : await caseUnder(ctx.call, "extreme_fire", ctx.now, inside);
    if (theirs) return quiet(`Real fire inside the legal boundary of ${area.name} (${inside.length} strong heat detections), but it already has a case under extreme_fire (${theirs}); one fire, one case.`, false);

    const indigenous = area.indigenous || ctx.aoi.tags.includes("indigenous-land");
    const latest = inside.map((d) => d[3]).sort().pop()!.slice(0, 10);
    const maxFrp = round(Math.max(...inside.map((d) => d[2])), 1);
    const label = PLATFORM_LABEL[platform] ?? platform;
    const evidence: Evidence = {
      id: `firms-${slug(platform)}-${ctx.aoi.id}-${latest}`,
      kind: "alert",
      source: `firms-${slug(platform)}`,
      datetime: dayStart(latest),
      href: firmsMap(date, addDays(date, dayRange - 1), box),
      method: {
        name: "fires_in_protected.detect",
        version: "3.0",
        params: {
          query: { sources: seen.sources, bbox: ring, date, dayRange, minFrp },
          watchBox: box,
          boundary: {
            wdpaId: area.wdpaId, name: area.name, designation: area.designation, iucn: area.iucn, url: area.url,
            service: found.source.service, release: found.source.release, generalisedDeg: found.source.generalisedDeg,
            areaInWatchBoxKm2: areaKm2,
          },
          surroundings: { ringKm: firesInProtected.ringKm, detections: outside, areaKm2: Math.round(outsideKm2) },
          volcanoMask: { radiusKm: volcanoKm, source: GVP_SOURCE, excludedInWatchBox: atVolcano },
          // The same call (`fire_history`) with this query returns these years again.
          history: { source: history.source, query: history.query, days: history.days, years: history.years.map((y) => [y.year, y.peak, y.peakDay]), yearFields: ["year", "peak", "lastDayOfPeak"] },
          detectionFields: ["longitude", "latitude", "frpMw", "utc"],
          ...(indigenous ? { coordinatesRoundedDeg: 0.01 } : {}),
          detections: stored(inside, indigenous),
        },
      },
      summary:
        `${inside.length} detections with fire radiative power of ${minFrp} MW or more (strongest ${maxFrp} MW) by ${label}, ${span(date, latest)}, inside the legal boundary of ${area.name}` +
        ` (WDPA ${area.wdpaId}${found.source.release ? `, ${found.source.release} release` : ""}, simplified to about 330 m); ${boxHot} in the whole watch box. ${cap(own.words)}`,
      values: {
        detections: inside.length,
        maxFrp,
        watchBoxDetections: boxHot,
        ...(ratio !== null ? { densityRatio: ratio } : {}),
        ...own.values,
      },
    };
    return {
      title: `Fires inside ${area.name}: ${inside.length} hot detections`.slice(0, 200),
      summary:
        `${inside.length} ${label} detections of ${minFrp} MW or more within ${dayRange} days inside the legal boundary of ${area.name}` +
        `: ${own.words}` +
        (ratio !== null ? ` ${ratio}× as dense as in the ${firesInProtected.ringKm} km around the watch box.` : "") +
        " Awaiting a second look within 5 km, at least 6 hours apart.",
      observedAt: dayStart(latest),
      evidence: [evidence],
      values: evidence.values!,
      geometry: { type: "Point", coordinates: pin(inside, indigenous) },
      baseline: { metric: "hot detections per 1,000 km²", ringKm: firesInProtected.ringKm, aoiValue: round(density, 3), regionalValue: round(around, 3), ratio },
    };
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    const p = { ...firesInProtected.defaults, ...ctx.params };
    const params = candidate.evidence[0]?.method.params as { detections?: StoredDetection[]; boundary?: { wdpaId: string; name: string }; coordinatesRoundedDeg?: number } | undefined;
    const trigger = params?.detections;
    if (!trigger?.length || !params?.boundary) throw new Error("the case stores no detections to confirm (opened before rule version 2.0)");
    const { wdpaId, name } = params.boundary;
    // A case opened before 3.0 stores no record of earlier years: the test it never took is taken now, for its own date.
    if (!(params as { history?: unknown }).history) {
      const inside = num(candidate.values.detections, trigger.length);
      const own = judgeOwnRecord(inside, await earlierYears(ctx, wdpaId, candidate.observedAt, p), p);
      const words = `Real fire inside the legal boundary of ${name} (${inside} strong heat detections), ${own.pass ? "and" : "but"} ${own.words}`;
      ctx.explain?.("own record", own.pass ? "pass" : "fail", words);
      if (!own.pass) {
        ctx.note?.(words);
        return null;
      }
    }
    const minFrp = num(p.minFrp, 20);
    const km = num(p.confirmKm, 5);
    const need = num(p.confirmDetections, 3);
    const confirmDays = num(p.confirmDays, 3);
    const first = String(p.source);
    const lastDay = candidate.observedAt.slice(0, 10);
    const apart = num(p.revisitHours, 6);
    const passes = new Set(trigger.map((d) => d[3]));
    /** The first detection nearest to `d` among those made at least `apart` hours before or after it: the same ground at another time. */
    const witness = (d: StoredDetection): { km: number; hours: number } | null => {
      let best: { km: number; hours: number } | null = null;
      for (const x of trigger) {
        const hours = Math.abs(Date.parse(d[3]) - Date.parse(x[3])) / 3_600_000;
        const far = kmBetween(d, x);
        if (hours >= apart && far <= km && (!best || far < best.km)) best = { km: far, hours };
      }
      return best;
    };
    const lons = trigger.map((d) => d[0]);
    const lats = trigger.map((d) => d[1]);
    const bbox = ringBBox([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], km).map((v) => Math.round(v * 1e4) / 1e4) as BBox;

    // Another satellite, else the same one, from `confirmDays` before the first detections' days to `confirmDays`
    // after. A detection counts when it lies within `confirmKm` of a first detection made at least `revisitHours`
    // earlier or later: the same ground, burning at another overpass. The first detections never confirm themselves.
    const date = addDays(lastDay, 1 - num(p.dayRange, 2));
    const before = addDays(date, -confirmDays);
    const tries = [
      ...(p.confirmSources as string[]).map((platform) => ({ platform, independence: "sensor" as const, date })),
      { platform: first, independence: "revisit" as const, date },
    ];
    const checked: string[] = [];
    for (const t of tries) {
      const dayRange = Math.round((Date.parse(addDays(lastDay, confirmDays)) - Date.parse(t.date)) / 86_400_000) + 1;
      // Two requests: FIRMS serves at most five days at a time.
      const parts = [await hotDetections(ctx, { platform: t.platform, bbox, date: before, dayRange: confirmDays, minFrp }), await hotDetections(ctx, { platform: t.platform, bbox, date: t.date, dayRange, minFrp })];
      const got = { hot: parts.flatMap((x) => x.hot), sources: parts.flatMap((x) => x.sources) };
      if (got.sources.length) checked.push(`${PLATFORM_LABEL[t.platform] ?? t.platform}${t.independence === "revisit" ? " on other passes" : ""}`);
      const near = got.hot.filter((d) => !(t.platform === first && passes.has(d[3])) && witness(d) && !nearVolcano(d, num(p.volcanoKm, 10)));
      if (near.length < need) continue;
      const found = await inAreas(ctx, near, [], wdpaId);
      const hits = (found.areas[0]?.inside ?? []).map((i) => near[i]!);
      if (hits.length < need) continue;

      const dist = hits.map((d) => witness(d)!.km).sort((a, b) => a - b);
      const times = hits.map((d) => d[3]).sort();
      const hours = Math.min(...hits.map((d) => witness(d)!.hours));
      const values = { detections: hits.length, maxFrp: round(Math.max(...hits.map((d) => d[2])), 1), medianKm: round(dist[Math.floor(dist.length / 2)]!, 1), maxKm: round(dist[dist.length - 1]!, 1), hoursApart: round(hours, 1) };
      const label = PLATFORM_LABEL[t.platform] ?? t.platform;
      return {
        independence: t.independence,
        signal: {
          id: `firms-${slug(t.platform)}-${ctx.aoi.id}-${times[0]!.slice(0, 10)}-near-${lastDay}`,
          kind: "alert",
          source: `firms-${slug(t.platform)}`,
          datetime: `${times[0]!.slice(0, 16)}:00Z`,
          href: firmsMap(before, addDays(lastDay, confirmDays), ctx.aoi.bbox),
          method: {
            name: "fires_in_protected.confirm",
            version: "3.0",
            params: {
              platform: t.platform,
              query: { sources: got.sources, bbox, date: before, dayRange: confirmDays + dayRange, minFrp },
              withinKm: km,
              minHoursApart: apart,
              wdpaId,
              detectionFields: ["longitude", "latitude", "frpMw", "utc"],
              detections: stored(hits, params.coordinatesRoundedDeg !== undefined),
            },
          },
          summary:
            `${hits.length} detections of ${minFrp} MW or more by ${label}, ${span(times[0]!.slice(0, 10), times[times.length - 1]!.slice(0, 10))}, inside ${name}, each within ${km} km of a first detection made at least ${apart} hours earlier or later` +
            ` (median ${values.medianKm} km, farthest ${values.maxKm} km; closest in time ${values.hoursApart} h).`,
          values,
        },
      };
    }
    const v = candidate.values;
    ctx.note?.(
      `Strong heat inside the legal boundary of ${name} (${v.detections} of the ${v.watchBoxDetections} strong heat detections in the watched box), ` +
        `but no second look: no other overpass at least ${apart} hours earlier or later recorded ${need} or more strong heat detections within ${km} km of them, from ${confirmDays} days before to ${confirmDays} days after. Checked: ${checked.join(", ") || "no satellite had data"}.`,
    );
    return null;
  },
});

/** A FIRMS detection as the evidence stores it (`earthdeck reproduce` maps a fresh answer the same way). */
export function storedDetection(f: { lon: number; lat: number; frp: number | null; acqDate: string; acqTime: string | null }): StoredDetection {
  const t = (f.acqTime ?? "0").padStart(4, "0");
  return [f.lon, f.lat, f.frp!, `${f.acqDate}T${t.slice(0, 2)}:${t.slice(2)}Z`];
}

/** Detections at or above `minFrp` from one satellite, for exact days. */
async function hotDetections(ctx: RuleContext, q: { platform: string; bbox: BBox; date: string; dayRange: number; minFrp: number }) {
  const r = (await ctx.call("fires_in", { bbox: q.bbox, source: q.platform, date: q.date, dayRange: q.dayRange })) as FiresResult;
  const hot = r.fires.filter((f) => (f.frp ?? 0) >= q.minFrp).map(storedDetection);
  return { hot, sources: r.sources ?? [{ source: q.platform, date: q.date, dayRange: q.dayRange }] };
}

/** The area's own record up to the year before `at`: the most strong detections inside its boundary and the watch box within `dayRange` days, year by year. */
async function earlierYears(ctx: RuleContext, wdpaId: string, at: string, p: Record<string, unknown>): Promise<FireHistory> {
  const box = ctx.aoi.bbox;
  const volcanoKm = num(p.volcanoKm, 10);
  const exclude = ACTIVE_VOLCANOES.filter(([, lat, lon]) => lon >= box[0] - 0.5 && lon <= box[2] + 0.5 && lat >= box[1] - 0.5 && lat <= box[3] + 0.5).map(([, lat, lon]) => [lon, lat, volcanoKm]);
  return (await ctx.call("fire_history", { bbox: box, wdpaId, throughYear: Number(at.slice(0, 4)) - 1, days: num(p.dayRange, 2), minFrp: num(p.minFrp, 20), ...(exclude.length ? { exclude } : {}) })) as FireHistory;
}

async function inAreas(ctx: RuleContext, detections: StoredDetection[], boxes: BBox[], wdpaId?: string): Promise<PointsInAreas> {
  return (await ctx.call("points_in_protected_areas", { points: detections.map((d) => [d[0], d[1]]), boxes, ...(wdpaId ? { wdpaId } : {}) })) as PointsInAreas;
}

/**
 * Is this count unusual for the place? It must be higher than the yearly peak (the most within as many days)
 * of all but `higherYearsAllowed` of the earlier years. Returns the verdict, the words that state it with its
 * numbers (the end of a sentence), and the numbers for the evidence.
 */
export function judgeOwnRecord(count: number, h: FireHistory, p: Record<string, unknown>): { pass: boolean; words: string; values: Record<string, number> } {
  const allowed = num(p.higherYearsAllowed, 1);
  const minYears = num(p.minHistoryYears, 5);
  const years = [...h.years].sort((a, b) => b.peak - a.peak || b.year - a.year);
  const n = years.length;
  if (n < minYears) return { pass: false, words: `the record of earlier years is too short to call it unusual: ${n} years, and ${minYears} are needed.`, values: { earlierYears: n } };
  const span = `${Math.min(...years.map((y) => y.year))} to ${Math.max(...years.map((y) => y.year))}`;
  const top = years[0]!;
  const higher = years.filter((y) => y.peak >= count);
  // The count to beat: the peak of the year ranked just past the allowed ones.
  const bar = years[Math.min(allowed, n - 1)]!.peak;
  const values = { earlierYears: n, earlierYearsFrom: Math.min(...years.map((y) => y.year)), earlierYearsHigher: higher.length, earlierYearsPeak: top.peak, earlierYearsPeakYear: top.year };
  const record = `${n} earlier years on record (${span})`;
  if (higher.length > allowed) {
    const named = higher.slice(0, 3).map((y) => `${y.peak} in ${y.year}`).join(", ");
    return { pass: false, values, words: `not unusual for this place: ${higher.length} of the ${record} had as many or more inside the same boundary within ${h.days} days (${named}${higher.length > 3 ? ", …" : ""}). A case needs more than ${bar}, the level all but ${allowed} of those years stayed under.` };
  }
  if (top.peak === 0) return { pass: true, values, words: `none of the ${record} had any inside the same boundary.` };
  return {
    pass: true,
    values,
    words: higher.length === 0 ? `more than in any ${h.days} days of the ${record}, when the most was ${top.peak} (${top.year}).` : `more than in any ${h.days} days of all but ${higher.length} of the ${record}: only ${higher.map((y) => `${y.year} reached ${y.peak}`).join(" and ")}.`,
  };
}

const cap = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Kilometres between two [lon, lat, …] points (equirectangular — exact enough at tens of km). */
function kmBetween(a: readonly [number, number, ...unknown[]], b: readonly [number, number, ...unknown[]]): number {
  const rad = Math.PI / 180;
  return 6371.0088 * Math.hypot((a[1] - b[1]) * rad, (a[0] - b[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad));
}

const nearVolcano = (d: StoredDetection, km: number) => ACTIVE_VOLCANOES.some(([, lat, lon]) => Math.abs(lat - d[1]) < 1 && kmBetween(d, [lon, lat]) <= km);

/** The detection nearest the middle of the cluster, rounded to ~1 km (~11 km on Indigenous land). */
function pin(ds: StoredDetection[], indigenous: boolean): [number, number] {
  const mid = [ds.reduce((a, d) => a + d[0], 0) / ds.length, ds.reduce((a, d) => a + d[1], 0) / ds.length] as const;
  const d = [...ds].sort((a, b) => kmBetween(a, mid) - kmBetween(b, mid))[0]!;
  const dec = indigenous ? 1 : 2;
  return [round(d[0], dec), round(d[1], dec)];
}

const stored = (ds: StoredDetection[], coarse: boolean): StoredDetection[] => (coarse ? ds.map(([lon, lat, frp, at]) => [round(lon, 2), round(lat, 2), frp, at]) : ds);
const span = (from: string, to: string) => (from === to ? from : `${from} to ${to}`);
const slug = (platform: string) => platform.toLowerCase().replace(/_/g, "-");
/** NASA's own fire map for these days, centred on the watch box (no key needed). */
const firmsMap = (from: string, to: string, [w, s, e, n]: BBox) => `https://firms.modaps.eosdis.nasa.gov/map/#d:${from}..${to};@${round((w + e) / 2, 1)},${round((s + n) / 2, 1)},8.0z`;

function round(v: number, dec: number): number {
  const f = 10 ** dec;
  return Math.round(v * f) / f;
}
