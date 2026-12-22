// Mapped industry that glows at night without being a gas flare, from OpenStreetMap via Overpass
// (ODbL, zero-key): the negative check on a hot spot no flare registry knows. Only the kind of
// plant and its distance come back — never a name, which would be an operator's. The shared
// Overpass instance often answers 504, so an unanswered question is reported as such.

import { asOf } from "../clock.js";
import { overpassUrl, USER_AGENT } from "../config.js";
import { kmBetween } from "./vnf.js";

export interface IndustryCheck {
  /** False = the map could not be asked; nothing is known either way. */
  available: boolean;
  reason?: string;
  radiusKm: number;
  /** Nearest first, one per kind; `km` is to the feature's centre, so a large plant can exceed the radius. */
  found: { kind: string; km: number; osm: string }[];
}

const INDUSTRIAL = "steel|smelt|foundry|metallurg|cement|kiln|brick|glass|coking|coke|lime_";
const PRODUCT = "steel|iron|cement|clinker|brick|glass|aluminium|copper|coke|lime";

export function industryQuery(lat: number, lon: number, km: number): string {
  const at = `(around:${Math.round(km * 1000)},${lat},${lon})`;
  return (
    `[out:json][timeout:25];\n(` +
    `nwr["industrial"~"${INDUSTRIAL}"]${at};` +
    `nwr["man_made"="works"]["product"~"${PRODUCT}"]${at};` +
    `nwr["man_made"~"^(kiln|blast_furnace)$"]${at};` +
    `nwr["power"="plant"]["plant:source"~"coal|biomass|waste"]${at};` +
    `node["natural"="volcano"]${at};` +
    `);\nout tags center 50;`
  );
}

interface Element {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

function kindOf(t: Record<string, string>): string {
  if (t.natural === "volcano") return "volcano";
  if (t.power === "plant") return `${t["plant:source"]!.split(";")[0]} power plant`;
  const raw = t.industrial && new RegExp(INDUSTRIAL).test(t.industrial) ? t.industrial : t.man_made === "works" ? `${t.product!.split(";")[0]} works` : t.man_made!;
  return raw.replace(/_/g, " ");
}

export function parseIndustry(json: { elements?: Element[] }, lat: number, lon: number, radiusKm: number): IndustryCheck["found"] {
  const found = (json.elements ?? []).flatMap((e) => {
    const c = e.center ?? (e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : null);
    return c && e.tags ? [{ kind: kindOf(e.tags), km: Math.round(kmBetween(lat, lon, c.lat, c.lon) * 10) / 10, osm: `${e.type}/${e.id}` }] : [];
  });
  found.sort((a, b) => a.km - b.km);
  return found.filter((f, i) => found.findIndex((g) => g.kind === f.kind) === i).slice(0, 5);
}

export async function industrialHeatNear(lat: number, lon: number, radiusKm: number): Promise<IndustryCheck> {
  // Replaying a past date: ask for the map as it was then (Overpass keeps OpenStreetMap's history).
  const pinned = asOf();
  const query = industryQuery(lat, lon, radiusKm);
  const data = pinned ? query.replace("[out:json]", `[out:json][date:"${pinned}"]`) : query;
  try {
    const res = await fetch(overpassUrl(), {
      method: "POST",
      headers: { "user-agent": USER_AGENT, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data }).toString(),
      signal: AbortSignal.timeout(40_000),
    });
    if (!res.ok) return { available: false, reason: `Overpass answered ${res.status}`, radiusKm, found: [] };
    const json = (await res.json()) as { elements?: Element[]; remark?: string };
    // A query that ran out of time still answers 200, with a remark and a partial list.
    if (json.remark) return { available: false, reason: `Overpass: ${json.remark.slice(0, 120)}`, radiusKm, found: [] };
    return { available: true, radiusKm, found: parseIndustry(json, lat, lon, radiusKm) };
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : String(err), radiusKm, found: [] };
  }
}
