// fires_in_protected@2.0 — primary: hot VIIRS (NOAA-20) detections inside the legal boundary
// of a named protected area (WDPA polygon, not the watch box), away from active volcanoes,
// and clearly denser than in the land around the area. Confirmation: another satellite saw
// fire within 5 km of those detections in the same days, or the same satellite did on a
// later pass. Every query and every detection used is stored in the evidence, so the
// headline numbers can be recomputed from the case alone (scripts/check-fire-case.mjs).
//
// 2.0 replaced 1.0 after the audit of 2026-12-22: 1.0 counted detections anywhere in the
// watch box and took any later detection in it as the second signal. Open 1.0 cases are
// checked again under these rules by the kernel (`rechecksSuperseded`), on their original dates.
//
// The map pin stays coarse, and on Indigenous land the stored coordinates are rounded too:
// the people nearest a fire must never be put at risk by a precise public pin.

import { bboxAreaKm2 } from "../../clients/protected.js";
import type { PointsInAreas } from "../../clients/wdpa.js";
import type { Evidence } from "../../ledger/schema.js";
import type { BBox, FireDetection } from "../../types.js";
import { addDays } from "../../util.js";
import { dayStart, defineRule, num, ringBBox, ToolError, type Candidate, type Confirmation, type RuleContext } from "./types.js";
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

const PRIOR_YEARS = 3;
/** Days around the same date asked for in each earlier year (one FIRMS request). */
const PRIOR_DAYS = 5;

export const firesInProtected = defineRule({
  name: "fires_in_protected",
  version: "2.0",
  supersedes: ["1.0"],
  rechecksSuperseded: true,
  tier: 1,
  description: "Hot fire detections inside a protected area's legal boundary, denser than around it, seen again nearby by another satellite or on a later pass.",
  blindSpots: [
    "Cannot tell wildfire from managed burning, agricultural fire or a legal prescribed burn.",
    "VIIRS misses fires under cloud or smoke and small or short-lived fires between overpasses (about two a day per satellite).",
    "Boundaries are the World Database on Protected Areas' polygons simplified to about 330 m, and a detection marks a pixel of 375 m or more: a fire within a few hundred metres of the line may be on the other side.",
    "The surroundings are a 30 km margin around the watch box; where part of it is sea, lake or bare ground, the area looks denser by comparison than it is.",
    "Earlier years are compared and reported, not required to be lower: a yearly burning season can still open a case.",
    "Fires within 10 km of a volcano that has erupted since 1900 are left out, even when they are real vegetation fires.",
    "Another satellite carrying the same kind of sensor can share its errors (hot bare soil, metal roofs, industry).",
    "Says nothing about cause or responsibility; attribution needs land-tenure and concession layers.",
  ],
  requires: ["FIRMS_MAP_KEY"],
  ringKm: 30,
  // The last day a second signal can fall on is `confirmDays` after the trigger; one more for late data.
  confirmWithinDays: 5,
  defaults: {
    dayRange: 2,
    minFrp: 20,
    minDetections: 5,
    source: "VIIRS_NOAA20",
    minDensityRatio: 1.5,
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
    const minRatio = num(p.minDensityRatio, 1.5);
    if (ratio !== null && ratio < minRatio)
      return quiet(`Real fire inside the legal boundary of ${area.name} (${inside.length} of the ${boxHot} strong heat detections in the watched box), but not clearly above the surrounding rate: ${ratio} times as dense as around it, and a case needs ${minRatio} times.`, false);

    const prior = await priorYears(ctx, { platform, box, end: ctx.now.slice(0, 10), minFrp, volcanoKm, wdpaId: area.wdpaId });
    const seasonal = prior.length ? round((prior.reduce((a, y) => a + y.detections, 0) / prior.length / PRIOR_DAYS) * dayRange, 1) : null;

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
        version: "2.0",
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
          priorYears: prior,
          detectionFields: ["longitude", "latitude", "frpMw", "utc"],
          ...(indigenous ? { coordinatesRoundedDeg: 0.01 } : {}),
          detections: stored(inside, indigenous),
        },
      },
      summary:
        `${inside.length} detections with fire radiative power of ${minFrp} MW or more (strongest ${maxFrp} MW) by ${label}, ${span(date, latest)}, inside the legal boundary of ${area.name}` +
        ` (WDPA ${area.wdpaId}${found.source.release ? `, ${found.source.release} release` : ""}, simplified to about 330 m); ${boxHot} in the whole watch box.`,
      values: {
        detections: inside.length,
        maxFrp,
        watchBoxDetections: boxHot,
        ...(ratio !== null ? { densityRatio: ratio } : {}),
        ...(seasonal !== null ? { earlierYearsDetections: seasonal, earlierYears: prior.length } : {}),
      },
    };
    return {
      title: `Fires inside ${area.name}: ${inside.length} hot detections`.slice(0, 200),
      summary:
        `${inside.length} ${label} detections of ${minFrp} MW or more within ${dayRange} days inside the legal boundary of ${area.name}` +
        (ratio !== null ? `; ${ratio}× as dense as in the ${firesInProtected.ringKm} km around the watch box` : "") +
        (seasonal !== null ? `; the same days of the last ${prior.length} years averaged ${seasonal}` : "") +
        ". Awaiting a second signal within 5 km (another satellite, or a later pass).",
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
    const minFrp = num(p.minFrp, 20);
    const km = num(p.confirmKm, 5);
    const need = num(p.confirmDetections, 3);
    const confirmDays = num(p.confirmDays, 3);
    const first = String(p.source);
    const lastDay = candidate.observedAt.slice(0, 10);
    const lastSeen = Math.max(...trigger.map((d) => Date.parse(d[3])));
    const lons = trigger.map((d) => d[0]);
    const lats = trigger.map((d) => d[1]);
    const bbox = ringBBox([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], km).map((v) => Math.round(v * 1e4) / 1e4) as BBox;

    // Another satellite over the same days and the few after; else the same one on a later pass.
    const tries = [
      ...(p.confirmSources as string[]).map((platform) => ({ platform, independence: "sensor" as const, date: addDays(lastDay, 1 - num(p.dayRange, 2)), after: -Infinity })),
      { platform: first, independence: "revisit" as const, date: lastDay, after: lastSeen + num(p.revisitHours, 6) * 3_600_000 },
    ];
    const checked: string[] = [];
    for (const t of tries) {
      const dayRange = Math.round((Date.parse(addDays(lastDay, confirmDays)) - Date.parse(t.date)) / 86_400_000) + 1;
      const got = await hotDetections(ctx, { platform: t.platform, bbox, date: t.date, dayRange, minFrp });
      if (got.sources.length) checked.push(`${PLATFORM_LABEL[t.platform] ?? t.platform}${t.independence === "revisit" ? " on later passes" : ""}`);
      const near = got.hot.filter((d) => Date.parse(d[3]) >= t.after && nearestKm(d, trigger) <= km && !nearVolcano(d, num(p.volcanoKm, 10)));
      if (near.length < need) continue;
      const found = await inAreas(ctx, near, [], wdpaId);
      const hits = (found.areas[0]?.inside ?? []).map((i) => near[i]!);
      if (hits.length < need) continue;

      const dist = hits.map((d) => nearestKm(d, trigger)).sort((a, b) => a - b);
      const times = hits.map((d) => d[3]).sort();
      const hours = Math.min(...hits.flatMap((d) => trigger.map((x) => Math.abs(Date.parse(d[3]) - Date.parse(x[3]))))) / 3_600_000;
      const values = { detections: hits.length, maxFrp: round(Math.max(...hits.map((d) => d[2])), 1), medianKm: round(dist[Math.floor(dist.length / 2)]!, 1), maxKm: round(dist[dist.length - 1]!, 1), hoursApart: round(hours, 1) };
      const label = PLATFORM_LABEL[t.platform] ?? t.platform;
      return {
        independence: t.independence,
        signal: {
          id: `firms-${slug(t.platform)}-${ctx.aoi.id}-${times[0]!.slice(0, 10)}-near-${lastDay}`,
          kind: "alert",
          source: `firms-${slug(t.platform)}`,
          datetime: `${times[0]!.slice(0, 16)}:00Z`,
          href: firmsMap(t.date, addDays(lastDay, confirmDays), ctx.aoi.bbox),
          method: {
            name: "fires_in_protected.confirm",
            version: "2.0",
            params: {
              platform: t.platform,
              query: { sources: got.sources, bbox, date: t.date, dayRange, minFrp },
              withinKm: km,
              ...(t.independence === "revisit" ? { minHoursAfterLastTrigger: num(p.revisitHours, 6) } : {}),
              wdpaId,
              detectionFields: ["longitude", "latitude", "frpMw", "utc"],
              detections: stored(hits, params.coordinatesRoundedDeg !== undefined),
            },
          },
          summary:
            `${hits.length} detections of ${minFrp} MW or more by ${label}, ${span(times[0]!.slice(0, 10), times[times.length - 1]!.slice(0, 10))}, inside ${name} and within ${km} km of the first ones` +
            ` (median ${values.medianKm} km, farthest ${values.maxKm} km; closest in time ${values.hoursApart} h apart).`,
          values,
        },
      };
    }
    const v = candidate.values;
    ctx.note?.(
      `Strong heat inside the legal boundary of ${name} (${v.detections} of the ${v.watchBoxDetections} strong heat detections in the watched box, ${v.densityRatio === undefined ? "with none around the area" : `${v.densityRatio} times as dense as around it`}), ` +
        `but no second look: nothing else recorded at least ${need} strong heat detections within ${km} km of it in the same days or the ${confirmDays} days after. Checked: ${checked.join(", ") || "no satellite had data"}.`,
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

async function inAreas(ctx: RuleContext, detections: StoredDetection[], boxes: BBox[], wdpaId?: string): Promise<PointsInAreas> {
  return (await ctx.call("points_in_protected_areas", { points: detections.map((d) => [d[0], d[1]]), boxes, ...(wdpaId ? { wdpaId } : {}) })) as PointsInAreas;
}

/** The same count, same satellite, same boundary, in the days around this date in each earlier year. */
async function priorYears(ctx: RuleContext, q: { platform: string; box: BBox; end: string; minFrp: number; volcanoKm: number; wdpaId: string }) {
  const years: { date: string; dayRange: number; hot: StoredDetection[] }[] = [];
  for (let y = 1; y <= PRIOR_YEARS; y++) {
    const date = addDays(q.end, -365 * y - 3);
    const r = await hotDetections(ctx, { platform: q.platform, bbox: q.box, date, dayRange: PRIOR_DAYS, minFrp: q.minFrp });
    if (r.sources.length) years.push({ date, dayRange: PRIOR_DAYS, hot: r.hot.filter((d) => !nearVolcano(d, q.volcanoKm)) });
  }
  const all = years.flatMap((y) => y.hot);
  const inside = new Set(all.length ? (await inAreas(ctx, all, [], q.wdpaId)).areas[0]?.inside : []);
  let i = 0;
  return years.map(({ date, dayRange, hot }) => ({ date, dayRange, detections: hot.filter(() => inside.has(i++)).length }));
}

/** Kilometres between two [lon, lat, …] points (equirectangular — exact enough at tens of km). */
function kmBetween(a: readonly [number, number, ...unknown[]], b: readonly [number, number, ...unknown[]]): number {
  const rad = Math.PI / 180;
  return 6371.0088 * Math.hypot((a[1] - b[1]) * rad, (a[0] - b[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad));
}

const nearestKm = (d: StoredDetection, others: readonly StoredDetection[]) => Math.min(...others.map((o) => kmBetween(d, o)));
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
