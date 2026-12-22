// USGS earthquake catalog (FDSN event service). Free, no key, real-time.
// https://earthquake.usgs.gov/fdsnws/event/1/

import { asOf, asOfCaveat } from "../clock.js";
import { USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";
import type { BBox } from "../types.js";
import { assertBBox } from "../util.js";

const USGS_BASE = "https://earthquake.usgs.gov/fdsnws/event/1/query";

export interface Quake {
  id: string;
  mag: number | null;
  place: string;
  time: string; // ISO
  lon: number;
  lat: number;
  depthKm: number | null;
  tsunami: boolean;
  alert: string | null; // PAGER: green/yellow/orange/red
  url: string;
  /** USGS significance 0–1000+ (magnitude, felt reports, PAGER); null when absent. */
  sig: number | null;
  /** "reviewed" (seismologist-checked) or "automatic"; null when absent. */
  status: string | null;
}

interface RawFeature {
  id?: string;
  properties?: {
    mag?: number | null;
    place?: string | null;
    time?: number | null;
    tsunami?: number | null;
    alert?: string | null;
    url?: string | null;
    sig?: number | null;
    status?: string | null;
  };
  geometry?: { coordinates?: unknown };
}

/** Normalize a USGS GeoJSON FeatureCollection into Quake rows (bad features skipped). */
export function parseQuakes(json: unknown): Quake[] {
  const features = (json as { features?: RawFeature[] })?.features;
  if (!Array.isArray(features)) throw new OverviewError("unexpected USGS response shape");
  const out: Quake[] = [];
  for (const f of features) {
    const c = f.geometry?.coordinates;
    if (!Array.isArray(c) || c.length < 2) continue;
    const [lon, lat, depth] = c as number[];
    if (typeof lon !== "number" || typeof lat !== "number") continue;
    const p = f.properties ?? {};
    out.push({
      id: f.id ?? "",
      mag: typeof p.mag === "number" ? p.mag : null,
      place: p.place ?? "",
      time: p.time != null ? new Date(p.time).toISOString() : "",
      lon,
      lat,
      depthKm: typeof depth === "number" ? Math.round(depth * 10) / 10 : null,
      tsunami: p.tsunami === 1,
      alert: p.alert ?? null,
      url: p.url ?? "",
      sig: typeof p.sig === "number" ? p.sig : null,
      status: p.status ?? null,
    });
  }
  return out;
}

export interface QuakeQuery {
  bbox?: BBox;
  minMagnitude?: number;
  start: string; // YYYY-MM-DD
  end?: string;
  limit?: number;
  orderby?: "time" | "magnitude";
}

export async function quakes(q: QuakeQuery): Promise<Quake[]> {
  const params = new URLSearchParams({
    format: "geojson",
    starttime: q.start,
    orderby: q.orderby ?? "time",
    limit: String(Math.max(1, Math.min(2000, q.limit ?? 200))),
  });
  const pinned = asOf();
  // No end = "until now": during a backtest that is the simulated instant, not today.
  const end = pinned && (!q.end || Date.parse(q.end) > Date.parse(pinned)) ? pinned : q.end;
  if (pinned) asOfCaveat("usgs-quakes", "magnitude, significance and review status are today's catalogue values; on the day itself an event is usually still 'automatic' and its magnitude preliminary.");
  if (end) params.set("endtime", end);
  if (q.minMagnitude != null) params.set("minmagnitude", String(q.minMagnitude));
  if (q.bbox) {
    assertBBox(q.bbox);
    const [west, south, east, north] = q.bbox;
    params.set("minlongitude", String(west));
    params.set("maxlongitude", String(east));
    params.set("minlatitude", String(south));
    params.set("maxlatitude", String(north));
  }
  const res = await fetch(`${USGS_BASE}?${params.toString()}`, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new OverviewError(`USGS request failed (${res.status})`, res.status, body.slice(0, 300));
  }
  return parseQuakes(await res.json());
}

const EMSC_BASE = "https://www.seismicportal.eu/fdsnws/event/1/query";

/** Normalize the European-Mediterranean Seismological Centre's JSON into the same rows. */
export function parseEmsc(json: unknown): Quake[] {
  const features = (json as { features?: { properties?: Record<string, unknown> }[] })?.features;
  if (!Array.isArray(features)) throw new OverviewError("unexpected EMSC response shape");
  return features.flatMap(({ properties: p }) => {
    if (typeof p?.unid !== "string" || typeof p.lat !== "number" || typeof p.lon !== "number" || typeof p.time !== "string") return [];
    return [
      {
        id: p.unid,
        mag: typeof p.mag === "number" ? p.mag : null,
        place: typeof p.flynn_region === "string" ? p.flynn_region : "",
        time: new Date(p.time).toISOString(),
        lon: p.lon,
        lat: p.lat,
        depthKm: typeof p.depth === "number" ? Math.round(p.depth * 10) / 10 : null,
        tsunami: false,
        alert: null,
        url: `${EMSC_BASE}?format=json&eventid=${p.unid}`,
        sig: null,
        status: null,
      },
    ];
  });
}

/** The same query against EMSC, a separate agency with its own network and analysts. */
export async function emscQuakes(q: QuakeQuery): Promise<Quake[]> {
  const params = new URLSearchParams({ format: "json", start: q.start, orderby: q.orderby ?? "time", limit: String(Math.max(1, Math.min(2000, q.limit ?? 200))) });
  const pinned = asOf();
  const end = pinned && (!q.end || Date.parse(q.end) > Date.parse(pinned)) ? pinned : q.end;
  if (pinned) asOfCaveat("emsc-quakes", "magnitudes and places are today's catalogue values, not the first ones published.");
  if (end) params.set("end", end.replace(/\.\d+Z$/, "Z"));
  if (q.minMagnitude != null) params.set("minmag", String(q.minMagnitude));
  if (q.bbox) {
    assertBBox(q.bbox);
    ["minlon", "minlat", "maxlon", "maxlat"].forEach((k, i) => params.set(k, String(q.bbox![i])));
  }
  const res = await fetch(`${EMSC_BASE}?${params.toString()}`, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
  if (res.status === 204) return []; // EMSC answers "nothing found" with an empty 204
  if (!res.ok) throw new OverviewError(`EMSC request failed (${res.status})`, res.status);
  return parseEmsc(await res.json());
}
