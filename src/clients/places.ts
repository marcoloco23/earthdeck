// Where people live: the world's populated places of 1,000 people or more, for asking whether a fire is
// at a settlement. Source: GeoNames `cities1000` (geonames.org, CC BY 4.0), retrieved 2026-12-22 and cut
// down to longitude, latitude, population, country code and name (watchlists/reference/, 149,479 places,
// 2.2 MB). A list of points, not of outlines: a place's built-up area is taken as a circle around its
// point that holds its population at 2,000 people per km² (Lahaina, 11,704 people: 1.4 km; a city of a
// million: 12.6 km, where the circle stops growing).

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { OverviewError } from "../errors.js";
import { kmApart } from "./nightFires.js";

export const PLACES_SOURCE = {
  name: "GeoNames cities1000: populated places of 1,000 people or more",
  url: "https://download.geonames.org/export/dump/cities1000.zip",
  retrieved: "2026-12-22",
  licence: "CC BY 4.0 (geonames.org)",
  places: 149_479,
} as const;

export interface Place {
  lon: number;
  lat: number;
  population: number;
  /** ISO 3166-1 alpha-2. */
  country: string;
  name: string;
}

/** Places by 0.1° cell. */
export type PlaceGrid = ReadonlyMap<string, readonly Place[]>;

const FILE = fileURLToPath(new URL("../../watchlists/reference/geonames-places-1000.tsv.gz", import.meta.url)); // src/clients or dist/clients → root
const cell = (lon: number, lat: number) => `${Math.floor(lon * 10)}:${Math.floor(lat * 10)}`;

export function placeGrid(places: readonly Place[]): PlaceGrid {
  const grid = new Map<string, Place[]>();
  for (const p of places) {
    const k = cell(p.lon, p.lat);
    const list = grid.get(k);
    if (list) list.push(p);
    else grid.set(k, [p]);
  }
  return grid;
}

let loaded: PlaceGrid | null = null;

/** The shipped list, read once per process. */
export function places(): PlaceGrid {
  if (loaded) return loaded;
  if (!existsSync(FILE)) throw new OverviewError(`the list of populated places is not installed (${FILE}); it ships with the repository, not with the npm package`);
  const out: Place[] = [];
  for (const line of gunzipSync(readFileSync(FILE)).toString("utf8").split("\n")) {
    const c = line.split("\t");
    if (c.length === 5) out.push({ lon: Number(c[0]), lat: Number(c[1]), population: Number(c[2]), country: c[3]!, name: c[4]! });
  }
  return (loaded = placeGrid(out));
}

const MAX_BUILT_UP_KM = 12.6;
/** Radius of a place's built-up area, km: a circle holding its population at 2,000 people per km². */
export const builtUpKm = (population: number) => Math.min(MAX_BUILT_UP_KM, Math.sqrt(population / (2000 * Math.PI)));

export interface Settlement {
  name: string;
  country: string;
  population: number;
  lon: number;
  lat: number;
  /** How many of the points lie within `marginKm` of this place's built-up area. */
  detectionsNear: number;
  /** The nearest of them to the place's own point, km. */
  nearestKm: number;
}

/**
 * The settlement these points are at: the most populous place of `minPopulation` or more that has at least one
 * of the points within `marginKm` of its built-up area. `detectionsNear` counts the points that are that close
 * to any such place. Null when none is.
 */
export function settlementAt(points: readonly (readonly [number, number, ...unknown[]])[], marginKm: number, minPopulation: number, grid: PlaceGrid = places()): Settlement | null {
  const reach = marginKm + MAX_BUILT_UP_KM;
  const dLat = Math.ceil(reach / 11);
  let best: Place | null = null;
  let bestKm = Infinity;
  let near = 0;
  for (const pt of points) {
    const dLon = Math.ceil(reach / (11 * Math.max(0.2, Math.cos((pt[1] * Math.PI) / 180))));
    const [cx, cy] = [Math.floor(pt[0] * 10), Math.floor(pt[1] * 10)];
    let hit = false;
    for (let x = cx - dLon; x <= cx + dLon; x++)
      for (let y = cy - dLat; y <= cy + dLat; y++)
        for (const p of grid.get(`${x}:${y}`) ?? []) {
          if (p.population < minPopulation) continue;
          const km = kmApart(pt, [p.lon, p.lat]);
          if (km > marginKm + builtUpKm(p.population)) continue;
          hit = true;
          if (!best || p.population > best.population) [best, bestKm] = [p, km];
          else if (p === best && km < bestKm) bestKm = km;
        }
    if (hit) near++;
  }
  return best ? { name: best.name, country: best.country, population: best.population, lon: best.lon, lat: best.lat, detectionsNear: near, nearestKm: Math.round(bestKm * 10) / 10 } : null;
}
