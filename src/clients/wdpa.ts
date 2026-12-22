// Which detections fall inside a legally designated area? Point-in-polygon against the WDPA
// boundaries served by UNEP-WCMC (the custodian) as a public, keyless ArcGIS feature service.
//
// Boundaries are fetched simplified to ~330 m (`maxAllowableOffset` 0.003°), which is below
// the size of a VIIRS fire pixel at nadir; a point closer to the line than that may fall on
// the wrong side. The WDPA licence forbids redistributing the data, so geometry never leaves
// this file: callers get names, areas and which of their own points are inside. Polygons are
// kept in memory and in the OS temp dir for 30 days.

import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asOfCaveat, asOfDay } from "../clock.js";
import { USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";
import type { BBox } from "../types.js";

export const WDPA_SERVICE =
  "https://data-gis.unep-wcmc.org/server/rest/services/ProtectedSites/The_World_Database_of_Protected_Areas/FeatureServer/1";
/** Boundary simplification asked of the server, degrees (≈ 330 m). */
export const WDPA_OFFSET_DEG = 0.003;
const CACHE_DAYS = 30;
const FIELDS = "site_id,name,desig_eng,desig_type,iucn_cat,status,iso3";

type Ring = number[][];
interface WdpaFeature {
  properties: Record<string, unknown>;
  geometry: { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] } | null;
}

export interface AreaHit {
  wdpaId: string;
  name: string;
  designation: string;
  iucn: string;
  iso3: string;
  indigenous: boolean;
  url: string;
  /** Indices into the query's `points` that fall inside the boundary. */
  inside: number[];
  /** km² of the area inside each of the query's `boxes`. */
  areaKm2: number[];
}

export interface PointsInAreas {
  areas: AreaHit[];
  source: { service: string; release: string | null; generalisedDeg: number };
}

// ---------------------------------------------------------------- geometry (pure)

const polygonsOf = (f: WdpaFeature): Ring[][] => (!f.geometry ? [] : f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates);

function inRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Is [lon, lat] inside a GeoJSON polygon (outer ring minus holes)? */
export function inPolygon([x, y]: readonly [number, number], rings: Ring[]): boolean {
  return inRing(x, y, rings[0]!) && !rings.slice(1).some((hole) => inRing(x, y, hole));
}

/** Sutherland–Hodgman: a ring cut to a box. Overlapping edges along the box enclose no area. */
function clipRing(ring: Ring, [w, s, e, n]: BBox): Ring {
  let out = ring;
  for (const [axis, limit, sign] of [[0, w, 1], [0, e, -1], [1, s, 1], [1, n, -1]] as const) {
    const src = out;
    out = [];
    const ok = (p: number[]) => sign * (p[axis]! - limit) >= 0;
    for (let i = 0, j = src.length - 1; i < src.length; j = i++) {
      const a = src[j]!;
      const b = src[i]!;
      if (ok(a) !== ok(b)) {
        const t = (limit - a[axis]!) / (b[axis]! - a[axis]!);
        out.push([a[0]! + t * (b[0]! - a[0]!), a[1]! + t * (b[1]! - a[1]!)]);
      }
      if (ok(b)) out.push(b);
    }
  }
  return out;
}

/** km² of a ring on the sphere (cylindrical equal-area shoelace). */
function ringKm2(ring: Ring): number {
  const rad = Math.PI / 180;
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xj, yj] = ring[j] as [number, number];
    const [xi, yi] = ring[i] as [number, number];
    sum += (xj * Math.sin(yi * rad) - xi * Math.sin(yj * rad)) * rad;
  }
  return (Math.abs(sum) / 2) * 6371.0088 ** 2;
}

/** km² of a polygon (holes removed) that lies inside a box. */
export function polygonKm2In(rings: Ring[], box: BBox): number {
  const [outer, ...holes] = rings.map((r) => ringKm2(clipRing(r, box)));
  return outer! - holes.reduce((a, h) => a + h, 0);
}

// ---------------------------------------------------------------- service

const sites = new Map<string, WdpaFeature[]>();
let release: string | null | undefined;

async function ask(params: Record<string, string>): Promise<WdpaFeature[]> {
  const res = await fetch(`${WDPA_SERVICE}/query`, {
    method: "POST",
    headers: { "user-agent": USER_AGENT, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ outFields: asOfDay() ? `${FIELDS},status_yr` : FIELDS, outSR: "4326", maxAllowableOffset: String(WDPA_OFFSET_DEG), f: "geojson", ...params }).toString(),
  });
  const text = await res.text();
  let json: { features?: WdpaFeature[]; error?: { message?: string } } = {};
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    /* reported below */
  }
  // ArcGIS reports failures as HTTP 200 with an `error` body.
  if (!res.ok || !json.features) throw new OverviewError(`WDPA boundary service failed (${res.status}${json.error?.message ? ` ${json.error.message}` : ""})`, res.status, text.slice(0, 300));
  return json.features;
}

/** One site's boundary, from memory, the temp-dir cache, or the service. */
async function siteById(id: string): Promise<WdpaFeature[]> {
  const known = sites.get(id);
  if (known) return known;
  const dir = join(tmpdir(), "earthdeck-wdpa");
  const file = join(dir, `${id}-${WDPA_OFFSET_DEG}.json`);
  let features: WdpaFeature[] | undefined;
  try {
    if (Date.now() - statSync(file).mtimeMs < CACHE_DAYS * 86_400_000) features = JSON.parse(readFileSync(file, "utf8")) as WdpaFeature[];
  } catch {
    /* not cached */
  }
  if (!features) {
    features = await ask({ where: `site_id=${id}` });
    if (!features.some((f) => f.geometry)) throw new OverviewError(`WDPA holds no boundary for site ${id}`);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(features));
    } catch {
      /* the cache is an optimisation */
    }
  }
  sites.set(id, features);
  return features;
}

/** The database release the service says it serves ("October 2026"), or null. */
async function releaseOf(): Promise<string | null> {
  if (release !== undefined) return release;
  try {
    const res = await fetch(`${WDPA_SERVICE}?f=json`, { headers: { "user-agent": USER_AGENT } });
    release = /\[([A-Z][a-z]+ \d{4})\]/.exec(((await res.json()) as { copyrightText?: string }).copyrightText ?? "")?.[1] ?? null;
  } catch {
    return null; // a label only; asked again next time
  }
  return release;
}

/** Test hook: forget everything held in memory. */
export function resetWdpaMemory(): void {
  sites.clear();
  release = undefined;
}

/**
 * Which `points` ([lon, lat]) lie inside a designated area. With `wdpaId`: that site alone.
 * Without: every nationally designated area that holds at least one point, most points first.
 */
export async function pointsInAreas(q: { points: [number, number][]; boxes: BBox[]; wdpaId?: string }): Promise<PointsInAreas> {
  const all = q.wdpaId
    ? await siteById(q.wdpaId)
    : q.points.length === 0
      ? []
      : await ask({
          where: "desig_type <> 'International' AND status <> 'Proposed'",
          geometry: JSON.stringify({ points: q.points, spatialReference: { wkid: 4326 } }),
          geometryType: "esriGeometryMultipoint",
          inSR: "4326",
          spatialRel: "esriSpatialRelIntersects",
        });
  // Replaying a past date: an area designated later was not yet protected. The lines themselves are today's.
  const pinned = asOfDay();
  if (pinned) asOfCaveat("wdpa", "boundaries are those of today's World Database on Protected Areas; areas whose status year is after the simulated date are left out, older boundary changes are not undone.");
  const features = pinned ? all.filter((f) => !(Number(f.properties.status_yr) > Number(pinned.slice(0, 4)))) : all;
  const bySite = new Map<string, WdpaFeature[]>();
  for (const f of features) {
    const id = String(f.properties.site_id ?? "");
    bySite.set(id, [...(bySite.get(id) ?? []), f]);
  }
  const str = (v: unknown) => (v == null ? "" : String(v));
  const areas = [...bySite].map(([wdpaId, parts]): AreaHit => {
    const p = parts[0]!.properties;
    const polygons = parts.flatMap(polygonsOf);
    const designation = str(p.desig_eng);
    return {
      wdpaId,
      name: str(p.name) || wdpaId,
      designation,
      iucn: str(p.iucn_cat),
      iso3: str(p.iso3),
      indigenous: /indigenous|ind[ií]gena/i.test(designation),
      url: `https://www.protectedplanet.net/${wdpaId}`,
      inside: q.points.flatMap((pt, i) => (polygons.some((rings) => inPolygon(pt, rings)) ? [i] : [])),
      areaKm2: q.boxes.map((b) => Math.round(polygons.reduce((a, rings) => a + polygonKm2In(rings, b), 0) * 10) / 10),
    };
  });
  areas.sort((a, b) => b.inside.length - a.inside.length || a.wdpaId.localeCompare(b.wdpaId));
  return { areas, source: { service: WDPA_SERVICE, release: await releaseOf(), generalisedDeg: WDPA_OFFSET_DEG } };
}
