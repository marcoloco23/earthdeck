// Gas flaring, from two open signals:
//  (a) NASA FIRMS VIIRS night-time detections (public domain), clustered to ~1 km and counted
//      per night — persistence across many nights is what separates a flare from a wildfire;
//  (b) the Earth Observation Group (Colorado School of Mines) flare registry: the VIIRS
//      Nightfire ANNUAL summaries (per-site volume, type, flame temperature) and the multi-year
//      site catalogue 2012–2025, as hash-pinned files (flareRegistry.ts). Nightly VNF
//      detections sit behind an account + signed licence and are NOT used here.

import { asOfDay, NotBacktestable } from "../clock.js";
import { OverviewError } from "../errors.js";
import type { BBox, FireDetection } from "../types.js";
import { addDays, assertBBox, isoDate } from "../util.js";
import { FLARE_CATALOGUE, parseFlareCatalogue, registryText, VNF_2023, VNF_2024, type CatalogueSite, type RegistryFile } from "./flareRegistry.js";
import { fires, firesOn, type FirmsPlatform } from "./nasa.js";

/** Default FIRMS sensors for flaring. S-NPP science products end on/after 1 Nov 2026 — not a default. */
export const FLARING_SOURCES = ["VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT"] as const;
export type FlaringSource = (typeof FLARING_SOURCES)[number];

/** FIRMS area API rejects longer ranges: "Invalid day range. Expects [1..5]" (live, 2026-09-26). */
export const FIRMS_MAX_DAY_RANGE = 5;

export const FIRMS_HREF = "https://firms.modaps.eosdis.nasa.gov/";
export const EOG_VNF_HREF = "https://eogdata.mines.edu/products/vnf/global_gas_flare.html";
export const VNF_CREDIT =
  "Earth Observation Group, Payne Institute for Public Policy, Colorado School of Mines — VIIRS Nightfire global flare summary";

/** Annual flare summaries (hash-pinned; see flareRegistry.ts for where the bytes live). */
export const VNF_ANNUAL: Readonly<Record<number, RegistryFile & { sensor: string }>> = {
  2024: { ...VNF_2024, sensor: "VIIRS NOAA-20 (J01)" },
  2023: { ...VNF_2023, sensor: "VIIRS S-NPP" },
};
export const VNF_DEFAULT_YEAR = 2024;

// ---- FIRMS window --------------------------------------------------------------------------

/** Split an N-day window ending on `end` (inclusive) into FIRMS-sized {date, dayRange} requests. */
export function windowChunks(end: string, days: number, max = FIRMS_MAX_DAY_RANGE): { date: string; dayRange: number }[] {
  const out: { date: string; dayRange: number }[] = [];
  let date = addDays(end, -(days - 1));
  for (let done = 0; done < days; ) {
    const dayRange = Math.min(max, days - done);
    out.push({ date, dayRange });
    done += dayRange;
    date = addDays(date, dayRange);
  }
  return out;
}

export type SourcedDetection = FireDetection & { source: string };

/** Fetch every detection in the window, sequentially (be polite to the FIRMS transaction budget). */
export async function firmsWindow(
  mapKey: string,
  bbox: BBox,
  opts: { days: number; end: string; sources: readonly string[]; archive?: boolean },
): Promise<{ detections: SourcedDetection[]; requests: number; feeds?: { source: string; date: string; dayRange: number }[] }> {
  const detections: SourcedDetection[] = [];
  let requests = 0;
  const feeds: { source: string; date: string; dayRange: number }[] = [];
  for (const source of opts.sources) {
    for (const c of windowChunks(opts.end, opts.days)) {
      if (opts.archive) {
        // A window in the past: the live feed only reaches back a couple of months, older days come from the
        // reprocessed archive. A satellite FIRMS cannot serve for every day asked is an error, never "no heat".
        const platform = source.replace(/_(NRT|SP)$/, "") as FirmsPlatform;
        const served = await firesOn(mapKey, platform, bbox, c.date, c.dayRange);
        if (served.sources.reduce((n, x) => n + x.dayRange, 0) < c.dayRange) throw new OverviewError(`FIRMS serves no ${platform} data for all of ${c.date} + ${c.dayRange} d`);
        requests += served.sources.length;
        feeds.push(...served.sources);
        for (const f of served.fires) detections.push({ ...f, source });
        continue;
      }
      const list = await fires(mapKey, bbox, { source, date: c.date, dayRange: c.dayRange });
      requests++;
      for (const f of list) detections.push({ ...f, source });
    }
  }
  return { detections, requests, ...(opts.archive ? { feeds } : {}) };
}

// ---- persistence math (pure) ---------------------------------------------------------------

/**
 * The local night a detection belongs to, as the date of its evening (YYYY-MM-DD). Uses local
 * solar time (UTC + lon/15 h) shifted back 12 h, so the ~01:30 local NOAA-20/21 passes of one
 * night — which can straddle UTC midnight — count once, whatever the time zone.
 */
export function nightKey(f: Pick<FireDetection, "acqDate" | "acqTime" | "lon">): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.acqDate)) return null;
  const t = (f.acqTime ?? "0000").padStart(4, "0");
  const minutes = Number(t.slice(0, 2)) * 60 + Number(t.slice(2, 4));
  if (!Number.isFinite(minutes)) return null;
  const utc = Date.parse(`${f.acqDate}T00:00:00Z`) + minutes * 60_000;
  return new Date(utc + (f.lon / 15) * 3_600_000 - 12 * 3_600_000).toISOString().slice(0, 10);
}

/** Equirectangular distance in km — plenty for ~1 km clustering. */
export function kmBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dy = (lat2 - lat1) * 110.57;
  const dx = (lon2 - lon1) * 111.32 * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

export interface FlareCluster {
  lat: number;
  lon: number;
  /** Distinct local nights with ≥1 qualifying detection. */
  nights: number;
  detections: number;
  meanFrp: number;
  maxFrp: number;
  firstNight: string;
  lastNight: string;
  sources: string[];
  /** The flare-registry record that makes this a known flare (status "flare"), else null. */
  vnf?: { id: string; type: string; bcm: number; km: number } | null;
  /** Nothing in any registry file, any year, within NOVEL_KM. */
  novel?: boolean;
  /** What the registry says about this spot; absent when the registry was not read. */
  registry?: RegistryMatch;
  /** Every qualifying detection, as HIT_COLUMNS rows (only when asked for). */
  hits?: Hit[];
}

/** One detection: latitude, longitude, UTC time, radiant power (MW), brightness temperature (K, 4 µm band), FIRMS source. */
export type Hit = [lat: number, lon: number, time: string, frpMw: number, brightnessK: number | null, source: string];
export const HIT_COLUMNS = ["lat", "lon", "time_utc", "frp_mw", "brightness_k", "firms_source"] as const;

const hit = (d: SourcedDetection): Hit => {
  const t = (d.acqTime ?? "0000").padStart(4, "0");
  return [d.lat, d.lon, `${d.acqDate}T${t.slice(0, 2)}:${t.slice(2, 4)}:00Z`, d.frp ?? 0, d.brightness, d.source];
};

/** The headline numbers of one cluster from its stored detections alone — what a stranger can redo from a case. */
export function clusterFromHits(hits: readonly Hit[]): Pick<FlareCluster, "lat" | "lon" | "nights" | "detections" | "maxFrp" | "firstNight" | "lastNight"> {
  const nights = [...new Set(hits.map(([, lon, t]) => nightKey({ acqDate: t.slice(0, 10), acqTime: t.slice(11, 13) + t.slice(14, 16), lon })!))].sort();
  return {
    lat: round(hits.reduce((a, h) => a + h[0], 0) / hits.length, 4),
    lon: round(hits.reduce((a, h) => a + h[1], 0) / hits.length, 4),
    nights: nights.length,
    detections: hits.length,
    maxFrp: round(Math.max(...hits.map((h) => h[3])), 2),
    firstNight: nights[0]!,
    lastNight: nights[nights.length - 1]!,
  };
}

/**
 * Night-time (daynight == "N"), FRP ≥ minFrp detections, leader-clustered: sorted by FRP
 * descending, each detection joins the first cluster whose seed is within `clusterKm`, else
 * seeds a new one. Deterministic; the brightest pixel anchors each ~1 km cell.
 */
export function clusterFlares(
  dets: readonly SourcedDetection[],
  opts: { minFrp: number; clusterKm: number; hits?: boolean },
): { nightDetections: number; hotNightDetections: number; clusters: FlareCluster[] } {
  const night = dets.filter((d) => d.daynight === "N");
  const hot = night
    .filter((d) => (d.frp ?? 0) >= opts.minFrp && nightKey(d) !== null)
    .sort((a, b) => (b.frp ?? 0) - (a.frp ?? 0) || a.lat - b.lat || a.lon - b.lon);

  const groups: { seedLat: number; seedLon: number; members: SourcedDetection[] }[] = [];
  for (const d of hot) {
    const g = groups.find((c) => kmBetween(c.seedLat, c.seedLon, d.lat, d.lon) <= opts.clusterKm);
    if (g) g.members.push(d);
    else groups.push({ seedLat: d.lat, seedLon: d.lon, members: [d] });
  }

  const clusters = groups.map(({ members }): FlareCluster => {
    const nights = [...new Set(members.map((m) => nightKey(m)!))].sort();
    const frps = members.map((m) => m.frp ?? 0);
    return {
      lat: round(members.reduce((a, m) => a + m.lat, 0) / members.length, 4),
      lon: round(members.reduce((a, m) => a + m.lon, 0) / members.length, 4),
      nights: nights.length,
      detections: members.length,
      meanFrp: round(frps.reduce((a, v) => a + v, 0) / frps.length, 2),
      maxFrp: round(Math.max(...frps), 2),
      firstNight: nights[0]!,
      lastNight: nights[nights.length - 1]!,
      sources: [...new Set(members.map((m) => m.source))].sort(),
      ...(opts.hits ? { hits: members.map(hit).sort((a, b) => (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : b[3] - a[3])) } : {}),
    };
  });
  clusters.sort((a, b) => b.nights - a.nights || b.maxFrp - a.maxFrp);
  return { nightDetections: night.length, hotNightDetections: hot.length, clusters };
}

// ---- VNF annual flare summary --------------------------------------------------------------

export interface VnfSite {
  id: string;
  country: string;
  type: string;
  lat: number;
  lon: number;
  /** Billion cubic metres flared in the year. */
  bcm: number;
  clearObs: number | null;
  /** EOG "Clear PCT" column, %. */
  clearPct: number | null;
  tAvgK: number | null;
}

/** Parse EOG's annual flare-summary KML (one Placemark per site, attributes in an HTML table). */
export function parseVnfKml(kml: string): VnfSite[] {
  if (!kml.includes("<kml")) throw new OverviewError(`unexpected VNF response (not KML — login wall?): ${kml.slice(0, 120)}`);
  const out: VnfSite[] = [];
  for (const pm of kml.split("<Placemark>").slice(1)) {
    const ll = /Lat=(-?[\d.]+),\s*Lon=(-?[\d.]+)/.exec(pm);
    // Values can be in scientific notation ("BCM_total=2.67e-05", seen in the 2023 file) — read the exponent.
    const bcm = /BCM_total=(-?[\d.]+(?:e[-+]?\d+)?)/i.exec(pm);
    if (!ll || !bcm) continue;
    const lat = Number(ll[1]);
    const lon = Number(ll[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const row = /<tr><td>\d{4}<\/td><td>[-\d.]+(?:e[-+]?\d+)?<\/td><td>(\d+)<\/td><td>([\d.]+)%/i.exec(pm);
    const vector = /Vector: <b>(\d+)<\/b>/.exec(pm)?.[1];
    out.push({
      id: /<name>([^<]+)<\/name>/.exec(pm)?.[1]?.trim() || `vnf-${vector ?? out.length + 1}`,
      country: /Country: <b>([^<]*)<\/b>/.exec(pm)?.[1] ?? "",
      type: /Type: ([^<]+)</.exec(pm)?.[1]?.trim() ?? "unknown",
      lat,
      lon,
      bcm: Number(bcm[1]),
      clearObs: row ? Number(row[1]) : null,
      clearPct: row ? Number(row[2]) : null,
      tAvgK: toNum(/T avg\.=([\d.]+)/.exec(pm)?.[1]),
    });
  }
  return out;
}

/** Everything the registry holds, read once per process. */
export interface FlareRegistry {
  annual: Readonly<Record<number, readonly VnfSite[]>>;
  catalogue: readonly CatalogueSite[];
}

let registry: Promise<FlareRegistry> | null = null;

/** Publication date of the site catalogue (Zenodo record 23091822, MYC25Q4). */
export const CATALOGUE_PUBLISHED = "2026-10-01";

/** Pure: the day the whole registry existed — the newest `vYYYYMMDD` among its annual files, or the catalogue's. */
export function registryPublished(files: readonly Pick<RegistryFile, "name">[] = Object.values(VNF_ANNUAL)): string {
  const days = files.map((f) => /_v(\d{4})(\d{2})(\d{2})[_.]/.exec(f.name)).map((m) => (m ? `${m[1]}-${m[2]}-${m[3]}` : CATALOGUE_PUBLISHED));
  return [CATALOGUE_PUBLISHED, ...days].sort().pop()!;
}

/** All registry files or none: a verdict on "known" or "new" needs every one of them. */
export function flareRegistry(): Promise<FlareRegistry> {
  const pinned = asOfDay();
  const published = registryPublished();
  if (pinned && pinned < published) return Promise.reject(new NotBacktestable("eog-flare-registry", `the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before ${published}; the simulated date is ${pinned}`));
  if (!registry) {
    registry = (async () => {
      // One file at a time, so only one large text is in memory at once.
      const annual: Record<number, VnfSite[]> = {};
      for (const y of Object.keys(VNF_ANNUAL).map(Number)) annual[y] = parseVnfKml(await registryText(VNF_ANNUAL[y]!));
      return { annual, catalogue: parseFlareCatalogue(await registryText(FLARE_CATALOGUE)) };
    })();
    registry.catch(() => (registry = null)); // retry on the next call
  }
  return registry;
}

/** Below this mean temperature a hot spot is not a gas flame (flares burn at 1,500–2,000 K). */
export const FLARE_MIN_TEMP_K = 1400;
/** A registry record "is" a cluster only within this distance (audit: true matches ≤ 0.67 km). */
export const MATCH_KM = 1;

/** A record that supports the word "flare": typed as one, with a flared volume and a flame's temperature. */
export const isFlareRecord = (s: Pick<VnfSite, "type" | "bcm" | "tAvgK">, minTempK = FLARE_MIN_TEMP_K): boolean =>
  s.type !== "unknown" && s.bcm > 0 && (s.tAvgK ?? 0) >= minTempK;

export interface RegistryMatch {
  /**
   * "flare": the nearest record of the annual summary is a flare. "catalogued": known to EOG in some
   * year, but without a flare record in this summary. "other_heat": the nearest record is untyped or
   * too cool. "none": no record of any kind, in any year, within NOVEL_KM.
   */
  status: "flare" | "catalogued" | "other_heat" | "none";
  record?: { id: string; year: number; type: string; country: string; lat: number; lon: number; bcm: number; tempK: number | null; km: number };
  catalogue?: { id: string; type: string; country: string; lat: number; lon: number; activeYears: number[]; bcm: number; km: number };
}

/** Judge one hot spot against the whole registry; `year` is the annual summary that can confirm it. */
export function matchRegistry(lat: number, lon: number, reg: FlareRegistry, year: number, o: { minTempK?: number; matchKm?: number } = {}): RegistryMatch {
  const matchKm = o.matchKm ?? MATCH_KM;
  const annual = Object.entries(reg.annual)
    .map(([y, sites]) => ({ year: Number(y), m: nearestSite(lat, lon, sites, NOVEL_KM) }))
    .filter((x) => x.m !== null)
    .map(({ year: y, m }) => {
      const { id, type, country, bcm, tAvgK } = m!.site;
      return { flare: isFlareRecord(m!.site, o.minTempK), record: { id, year: y, type, country, lat: m!.site.lat, lon: m!.site.lon, bcm, tempK: tAvgK, km: round(m!.km, 2) } };
    });
  const c = nearestSite(lat, lon, reg.catalogue, NOVEL_KM);
  const catalogue = c ? { catalogue: { ...c.site, km: round(c.km, 2) } } : {};
  const own = annual.find((x) => x.record.year === year && x.record.km <= matchKm);
  if (own?.flare) return { status: "flare", record: own.record, ...catalogue };
  // Untyped or too cool — unless a catalogued flare site is the closer of the two.
  const notFlame = own && (own.record.type === "unknown" || (own.record.tempK ?? 0) < (o.minTempK ?? FLARE_MIN_TEMP_K));
  if (notFlame && !(c && c.km < own.record.km)) return { status: "other_heat", record: own.record, ...catalogue };
  const other = own ?? annual.find((x) => x.flare) ?? annual[0];
  if (c || other?.flare || own) return { status: "catalogued", ...(other ? { record: other.record } : {}), ...catalogue };
  return other ? { status: "other_heat", record: other.record } : { status: "none" };
}

export function sitesIn(bbox: BBox, sites: readonly VnfSite[]): VnfSite[] {
  const [w, s, e, n] = bbox;
  return sites.filter((x) => x.lon >= w && x.lon <= e && x.lat >= s && x.lat <= n);
}

export function nearestSite<S extends { lat: number; lon: number }>(lat: number, lon: number, sites: readonly S[], maxKm: number): { site: S; km: number } | null {
  let best: { site: S; km: number } | null = null;
  for (const site of sites) {
    if (Math.abs(site.lat - lat) * 110 > maxKm) continue;
    const km = kmBetween(lat, lon, site.lat, site.lon);
    if (km <= maxKm && (!best || km < best.km)) best = { site, km };
  }
  return best;
}

// ---- the report the `flaring` tool returns -------------------------------------------------

export interface FlaringOptions {
  days?: number;
  end?: string;
  minFrp?: number;
  minNights?: number;
  clusterKm?: number;
  sources?: readonly string[];
  vnf?: boolean;
  vnfYear?: number;
  /** Lowest mean temperature a registry record may have to count as a flare, K. */
  minTempK?: number;
  /** Include each cluster's detections (`hits`). */
  detections?: boolean;
  limit?: number;
  /** The registry to judge against (tests); default: the pinned files. */
  registry?: FlareRegistry;
  /** A window in the past: serve days the live feeds no longer hold from the reprocessed archive, and fail if a satellite has no data for some day. */
  archive?: boolean;
}

/** New / stopped flares: nothing registered within this distance, or no heat within it. */
export const NOVEL_KM = 2;
/** A registered site counts as stopped only if it flared at least this much in the latest year. */
export const STOPPED_MIN_BCM = 0.05;

/** A VNF site in the box that flared ≥ STOPPED_MIN_BCM in the latest year with zero FIRMS night detections within NOVEL_KM. */
export interface StoppedSite {
  id: string;
  type: string;
  lat: number;
  lon: number;
  bcm: number;
  country: string;
  tAvgK: number | null;
}

/**
 * Registered flares (isFlareRecord, ≥ minBcm) with no night-time detection (any FRP) within `km` in the
 * window. Null when the window holds no night detection at all in the box: then a shutdown
 * cannot be told from a data gap, so nothing is claimed.
 */
export function stoppedSites(
  sites: readonly VnfSite[],
  dets: readonly Pick<FireDetection, "lat" | "lon" | "daynight">[],
  o: { minBcm?: number; km?: number; minTempK?: number } = {},
): StoppedSite[] | null {
  const night = dets.filter((d) => d.daynight === "N");
  if (night.length === 0) return null;
  const km = o.km ?? NOVEL_KM;
  return sites
    .filter((s) => s.bcm >= (o.minBcm ?? STOPPED_MIN_BCM) && isFlareRecord(s, o.minTempK))
    .filter((s) => !night.some((d) => kmBetween(s.lat, s.lon, d.lat, d.lon) <= km))
    .sort((a, b) => b.bcm - a.bcm || a.id.localeCompare(b.id))
    .map(({ id, type, lat, lon, bcm, country, tAvgK }) => ({ id, type, lat, lon, bcm, country, tAvgK }));
}

export const FLARING_DEFAULTS = { days: 30, minFrp: 3, minNights: 5, clusterKm: 1, vnfYear: VNF_DEFAULT_YEAR, limit: 50 } as const;

export async function flaringReport(mapKey: string, bbox: BBox, o: FlaringOptions = {}) {
  assertBBox(bbox);
  const days = o.days ?? FLARING_DEFAULTS.days;
  const end = o.end ?? isoDate(0);
  const minFrp = o.minFrp ?? FLARING_DEFAULTS.minFrp;
  const minNights = o.minNights ?? FLARING_DEFAULTS.minNights;
  const clusterKm = o.clusterKm ?? FLARING_DEFAULTS.clusterKm;
  const sources = o.sources?.length ? [...o.sources] : [...FLARING_SOURCES];
  const limit = o.limit ?? FLARING_DEFAULTS.limit;
  const year = o.vnfYear ?? FLARING_DEFAULTS.vnfYear;

  const { detections, requests, feeds } = await firmsWindow(mapKey, bbox, { days, end, sources, archive: o.archive });
  const c = clusterFlares(detections, { minFrp, clusterKm, hits: o.detections });
  const persistent = c.clusters.filter((x) => x.nights >= minNights);

  let vnf: Record<string, unknown>;
  if (o.vnf === false) {
    vnf = { available: false, reason: "not requested", href: EOG_VNF_HREF };
  } else {
    try {
      const reg = o.registry ?? (await flareRegistry());
      const spec = VNF_ANNUAL[year];
      const sites = reg.annual[year];
      if (!spec || !sites) throw new OverviewError(`no annual flare summary for ${year} (have ${Object.keys(VNF_ANNUAL).join(", ")})`);
      const local = sitesIn(bbox, sites).sort((x, y) => y.bcm - x.bcm);
      for (const cl of persistent) {
        const m = matchRegistry(cl.lat, cl.lon, reg, year, { minTempK: o.minTempK });
        cl.registry = m;
        cl.vnf = m.status === "flare" ? { id: m.record!.id, type: m.record!.type, bcm: m.record!.bcm, km: m.record!.km } : null;
        cl.novel = m.status === "none";
      }
      const prev = VNF_ANNUAL[year - 1];
      const prevLocal = sitesIn(bbox, reg.annual[year - 1] ?? []);
      const previous = prev
        ? { available: true, year: year - 1, sensor: prev.sensor, file: prev.url, sitesInBbox: prevLocal.length, bcmTotal: round(prevLocal.reduce((sum, x) => sum + x.bcm, 0), 3) }
        : { available: false, reason: `no VNF annual summary for ${year - 1}` };
      const stopped = stoppedSites(local, detections, { minTempK: o.minTempK });
      vnf = {
        available: true,
        product: "VNF annual global flare summary (aggregate; nightly VNF not used)",
        year,
        sensor: spec.sensor,
        href: EOG_VNF_HREF,
        file: spec.url,
        sha256: spec.sha256,
        catalogue: { file: FLARE_CATALOGUE.url, sha256: FLARE_CATALOGUE.sha256, doi: FLARE_CATALOGUE.publisherUrl, years: "2012–2025", sites: reg.catalogue.length },
        credit: VNF_CREDIT,
        sitesInBbox: local.length,
        bcmTotal: round(local.reduce((s, x) => s + x.bcm, 0), 3),
        matchKm: MATCH_KM,
        minTempK: o.minTempK ?? FLARE_MIN_TEMP_K,
        matchedClusters: persistent.filter((x) => x.vnf).length,
        previous,
        newClusters: persistent.filter((x) => x.novel).length,
        stopped: stopped
          ? { minBcm: STOPPED_MIN_BCM, km: NOVEL_KM, count: stopped.length, bcm: round(stopped.reduce((s, x) => s + x.bcm, 0), 3), sites: stopped.slice(0, 50) }
          : { minBcm: STOPPED_MIN_BCM, km: NOVEL_KM, count: 0, bcm: 0, sites: [], note: "no night detection anywhere in the box this window — a shutdown cannot be told from a data gap" },
        sites: local.slice(0, 20).map(({ id, type, lat, lon, bcm, clearObs, clearPct }) => ({ id, type, lat, lon, bcm, clearObs, clearPct })),
      };
    } catch (err) {
      vnf = { available: false, reason: err instanceof Error ? err.message : String(err), href: EOG_VNF_HREF };
    }
  }

  return {
    bbox,
    window: { from: addDays(end, -(days - 1)), to: end, days },
    thresholds: { minFrp, minNights, clusterKm },
    counts: {
      detections: detections.length,
      nightDetections: c.nightDetections,
      hotNightDetections: c.hotNightDetections,
      clusters: c.clusters.length,
      persistentClusters: persistent.length,
    },
    clusters: persistent.slice(0, limit),
    truncated: persistent.length > limit,
    vnf,
    provenance: {
      dataSource: "NASA FIRMS active fire (VIIRS 375 m), public domain",
      sensors: sources,
      ...(feeds ? { feeds } : {}),
      firmsRequests: requests,
      href: FIRMS_HREF,
      method: {
        name: "flaring",
        version: "2.0",
        nightFilter: 'daynight == "N"',
        frpFilter: `frp >= ${minFrp} MW`,
        night: "local solar night (UTC + lon/15 h − 12 h), so one night's passes count once",
        clustering: `leader clustering by descending FRP, radius ${clusterKm} km`,
        persistence: `cluster lit on >= ${minNights} distinct nights of the ${days}-day window`,
        vnfMatch: `nearest ${year} annual record within ${MATCH_KM} km of the cluster centroid, counted only if typed, > 0 BCM and ≥ ${o.minTempK ?? FLARE_MIN_TEMP_K} K`,
        newFlare: `persistent cluster with no record of any kind within ${NOVEL_KM} km in the annual summaries or the 2012–2025 site catalogue`,
        stopped: `registered flare (≥ ${STOPPED_MIN_BCM} BCM in the latest year) with no night detection of any FRP within ${NOVEL_KM} km in the window`,
      },
      retrievedAt: new Date().toISOString(),
      caveat:
        "A persistent night-time heat source is consistent with a gas flare but also with furnaces, kilns, refineries or volcanoes; cloud hides nights; FRP is not a flared-volume estimate.",
    },
  };
}

export type FlaringReport = Awaited<ReturnType<typeof flaringReport>>;

function round(v: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}

function padBBox([w, s, e, n]: BBox, deg: number): BBox {
  return [w - deg, s - deg, e + deg, n + deg];
}

function toNum(s: string | undefined): number | null {
  if (s == null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
