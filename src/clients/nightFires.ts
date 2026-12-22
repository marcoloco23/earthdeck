// Strong heat at the night overpass, grouped into fires. Pure helpers for the `night_fires` tool,
// the night filter of `fire_history` and the `extreme_fire` rule.
//
// Why the night overpass: the VIIRS satellites cross at about 01:30 and 13:30 local solar time.
// Savanna, cropland and most forest fires burn by day and die down at night; a fire that still gives
// off 20 MW per pixel at 01:30 is burning through the night. On 2023-08-09, the day Lahaina burned,
// NOAA-20 recorded 11,249 detections of 20 MW or more worldwide; 360 of them at the night overpass,
// in 12 groups of ten or more (198 such groups by day). Lahaina was the third largest of the 12.

import type { FireDetection } from "../types.js";

/** A detection as cases store it: [longitude, latitude, FRP in MW, time (UTC, to the minute)]. */
export type NightHit = [lon: number, lat: number, frpMw: number, at: string];

/** Local solar time of an acquisition, in hours: UTC plus four minutes per degree of longitude east. */
export function solarHour(lon: number, hhmm: string): number {
  const t = hhmm.replace(":", "").padStart(4, "0");
  const h = Number(t.slice(0, 2)) + Number(t.slice(2)) / 60 + lon / 15;
  return ((h % 24) + 24) % 24;
}

/**
 * Was this the night overpass? By local solar time (18:00 to 06:00), not by FIRMS's day/night flag: the
 * flag follows the sun, so at high latitudes in summer the 01:30 pass counts as day; and Global Forest
 * Watch's copy of the archive, which holds the earlier years, carries the time but not the flag. On
 * 2023-08-09 the two agreed on 358 of 360 strong night detections worldwide.
 */
export const isNightPass = (lon: number, hhmm: string): boolean => {
  const h = solarHour(lon, hhmm);
  return h >= 18 || h < 6;
};

export function nightHit(f: Pick<FireDetection, "lon" | "lat" | "frp" | "acqDate" | "acqTime">): NightHit {
  const t = (f.acqTime ?? "0").padStart(4, "0");
  return [f.lon, f.lat, f.frp ?? 0, `${f.acqDate}T${t.slice(0, 2)}:${t.slice(2)}Z`];
}

const RAD = Math.PI / 180;
/** Kilometres between two [lon, lat, …] points (equirectangular: exact enough at tens of km). */
export function kmApart(a: readonly [number, number, ...unknown[]], b: readonly [number, number, ...unknown[]]): number {
  return 6371.0088 * Math.hypot((a[1] - b[1]) * RAD, (a[0] - b[0]) * RAD * Math.cos(((a[1] + b[1]) / 2) * RAD));
}

export interface NightCluster {
  /** Mean position of the detections. */
  lat: number;
  lon: number;
  detections: number;
  maxFrp: number;
  /** Longest distance between two of the detections, km: a single flare or furnace stays under a kilometre or two. */
  spanKm: number;
  first: string;
  last: string;
  hits: NightHit[];
}

/** Group detections that lie within `linkKm` of another one of the group (single linkage). Largest group first. */
export function clusterHits(hits: readonly NightHit[], linkKm: number): NightCluster[] {
  const order = hits.map((_, i) => i).sort((a, b) => hits[a]![1] - hits[b]![1]);
  const parent = hits.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const dLat = linkKm / 110;
  for (let a = 0; a < order.length; a++) {
    const p = hits[order[a]!]!;
    for (let b = a + 1; b < order.length && hits[order[b]!]![1] - p[1] <= dLat; b++) {
      if (kmApart(p, hits[order[b]!]!) <= linkKm) parent[find(order[a]!)] = find(order[b]!);
    }
  }
  const groups = new Map<number, NightHit[]>();
  hits.forEach((h, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), h]);
  });
  const r = (v: number, dec: number) => Math.round(v * 10 ** dec) / 10 ** dec;
  return [...groups.values()]
    .map((g): NightCluster => {
      const sorted = [...g].sort((a, b) => (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : a[0] - b[0] || a[1] - b[1]));
      let span = 0;
      // Exact for small groups; for a large one the corners of its extent bound it well enough.
      const probe = sorted.length <= 400 ? sorted : extremes(sorted);
      for (const a of probe) for (const b of probe) span = Math.max(span, kmApart(a, b));
      return {
        lat: r(g.reduce((s, h) => s + h[1], 0) / g.length, 4),
        lon: r(g.reduce((s, h) => s + h[0], 0) / g.length, 4),
        detections: g.length,
        maxFrp: r(Math.max(...g.map((h) => h[2])), 1),
        spanKm: r(span, 1),
        first: sorted[0]![3],
        last: sorted[sorted.length - 1]![3],
        hits: sorted,
      };
    })
    .sort((a, b) => b.detections - a.detections || b.maxFrp - a.maxFrp || a.lon - b.lon);
}

function extremes(g: NightHit[]): NightHit[] {
  const by = (f: (h: NightHit) => number) => g.reduce((m, h) => (f(h) > f(m) ? h : m), g[0]!);
  return [by((h) => h[0]), by((h) => -h[0]), by((h) => h[1]), by((h) => -h[1]), by((h) => h[0] + h[1]), by((h) => -h[0] - h[1]), by((h) => h[0] - h[1]), by((h) => h[1] - h[0])];
}
