// What the ledger itself knows about one flare site: where it is, on how many nights the watch saw it
// lit, its strongest reading, and what the yearly survey says it burned. Pure: a fold over a case's
// signed evidence, nothing fetched. Every number here can be redone from the case's public JSON.
//
// Rule 2.0 cases store every detection of their one source, so nights can be counted for any period.
// Rule 1.0 cases describe the steadiest source of a whole watch box and store no detections: they get
// their place and their survey volume, and `nights` stays null (the page says why).

import { nightKey } from "../clients/vnf.js";
import type { Evidence, Finding } from "../ledger/schema.js";
import { addDays } from "../util.js";

export interface Period {
  /** Nights of the period on which the source was seen lit. */
  lit: number;
  /** Nights of the period that a stored window covers. A night nobody looked at is not a dark night. */
  checked: number;
}

export interface SiteRecord {
  lat: number;
  lon: number;
  /** True when the case stores its source's own detections (rule 2.0). */
  perSite: boolean;
  /** Per-site night counts in the 30 and 90 days to `asOf`; null for a case without stored detections. */
  nights: null | { asOf: string; d30: Period; d90: Period; lastLit: string | null };
  /** Strongest single reading in megawatts, and the night it was taken (null when the case states only the number). */
  strongest: null | { mw: number; night: string | null };
  /** The yearly survey's volume for the listed flare the source sits on (billion m³), with the survey year and record id. */
  survey: null | { bcm: number; year: number; id: string | null; km: number | null };
}

type Hit = [lat: number, lon: number, time: string, frp: number, ...rest: unknown[]];
interface Window {
  from: string;
  to: string;
}

const isHit = (x: unknown): x is Hit => Array.isArray(x) && typeof x[0] === "number" && typeof x[1] === "number" && typeof x[2] === "string" && typeof x[3] === "number";
const hitsOf = (e: Evidence): Hit[] => (Array.isArray(e.method.params?.detections) ? (e.method.params!.detections as unknown[]).filter(isHit) : []);

/** The days a piece of evidence looked at: its stated window, else the days its stored query asked for, else the dates in its id (`…-<from>-<to>`). */
function windowOf(e: Evidence): Window | null {
  const w = e.method.params?.window as Partial<Window> | undefined;
  if (w?.from && w.to) return { from: w.from, to: w.to };
  const q = (e.method.params?.query as { args?: { endDate?: unknown; days?: unknown } } | undefined)?.args;
  if (typeof q?.endDate === "string" && typeof q.days === "number" && q.days >= 1) return { from: addDays(q.endDate, -(q.days - 1)), to: q.endDate };
  const m = /(\d{4}-\d{2}-\d{2})-(\d{4}-\d{2}-\d{2})$/.exec(e.id);
  return m ? { from: m[1]!, to: m[2]! } : null;
}

const nightOf = (h: Hit) => nightKey({ acqDate: h[2].slice(0, 10), acqTime: h[2].slice(11, 13) + h[2].slice(14, 16), lon: h[1] });

function period(nights: ReadonlySet<string>, windows: readonly Window[], asOf: string, days: number): Period {
  const first = addDays(asOf, -(days - 1));
  let checked = 0;
  let lit = 0;
  for (let d = first; d <= asOf; d = addDays(d, 1)) {
    if (!windows.some((w) => w.from <= d && d <= w.to)) continue;
    checked += 1;
    if (nights.has(d)) lit += 1;
  }
  return { lit, checked };
}

/** Everything a flaring case's evidence says about its site, as of `asOf` (a UTC day, default: the evidence's last day). */
export function siteRecord(f: Finding, asOf?: string): SiteRecord | null {
  if (f.rule.name !== "flaring" || f.geometry.type !== "Point") return null;
  const [lon, lat] = f.geometry.coordinates as [number, number];
  const all = [...f.evidence, ...(f.confirmed ? [f.confirmed.signal] : [])];
  const own = all.filter((e) => e.method.name === "flaring");
  const hits = own.flatMap(hitsOf);
  const perSite = own.some((e) => Array.isArray(e.method.params?.detections));
  const opening = f.evidence[0]!;
  const v = opening.values ?? {};

  let nights: SiteRecord["nights"] = null;
  let strongest: SiteRecord["strongest"] = null;
  if (perSite) {
    const windows = own.map(windowOf).filter((w): w is Window => w !== null);
    const lit = new Set(hits.map(nightOf).filter((n): n is string => n !== null));
    const day = asOf ?? windows.map((w) => w.to).sort().pop() ?? f.observedAt.slice(0, 10);
    nights = { asOf: day, d30: period(lit, windows, day, 30), d90: period(lit, windows, day, 90), lastLit: [...lit].sort().pop() ?? null };
    const top = hits.reduce<Hit | null>((a, h) => (!a || h[3] > a[3] ? h : a), null);
    if (top) strongest = { mw: top[3], night: nightOf(top) };
  }
  if (!strongest) {
    const mw = Math.max(...own.map((e) => e.values?.maxFrp ?? Number.NEGATIVE_INFINITY));
    if (Number.isFinite(mw)) strongest = { mw, night: null };
  }

  const rec = (opening.method.params?.registry as { record?: { id?: string; bcm?: number; year?: number; km?: number } } | undefined)?.record;
  const survey: SiteRecord["survey"] =
    perSite && v.vnfTopBcm !== undefined && rec?.year !== undefined
      ? { bcm: v.vnfTopBcm, year: rec.year, id: rec.id ?? null, km: rec.km ?? null }
      : !perSite && v.vnfTopBcm !== undefined && v.vnfYear !== undefined
        ? { bcm: v.vnfTopBcm, year: v.vnfYear, id: null, km: v.vnfTopKm ?? null }
        : null;

  return { lat, lon, perSite, nights, strongest, survey };
}
