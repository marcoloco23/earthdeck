// flaring@2.0 — primary: a FIRMS night-time cluster with FRP ≥ minFrp lit on ≥ minNights of the last
// `days` nights (or ≥ brightNights when it peaked at ≥ brightFrp), on a spot the flare registry does
// not call something else. One case = one source: the headline cluster, named after the area IT lies
// in (not the watch box), inside a case box of at most `caseBoxDeg`.
//
// What the registry says about the headline cluster (clients/vnf.ts, matchRegistry) decides the case:
//   flare       a typed record of the 2024 annual summary with a volume and a flame's temperature
//               within 1 km → confirmed by that record (different provider and product);
//   catalogued  EOG lists the site in another year only → an ordinary flaring case, never "new",
//               confirmed only by a later pass;
//   none        in no file, no year, within 2 km → "possible new flare", unless OpenStreetMap maps
//               hot industry there; confirmed only by a later pass;
//   other_heat  the record there is untyped or too cool for a flame → no case at all.
// A registry that cannot be read is an error (a recorded gap, retried next sweep), not a "no match".
//
// flaring_stopped@2.0 — the *positive* counterpart: registered flares (same test) that burned
// ≥ 0.05 BCM in the summary year show no FIRMS night detection at all in the window. A separate
// case per AOI, same tool call as `flaring`, shared per sweep. Confirmation: the next consecutive
// window is dark at the same sites too (revisit).
//
// Both skip a source another open case already covers (overlapping boxes), and look again at the
// source of their own open case once per full window instead of every sweep.
//
// 2.0 replaces 1.0 after the 2026-12-22 audit. The bump is deliberate: 1.0 cases rest on checks and
// evidence that no longer count. `supersedes` closes the unpublished ones, so their places are judged
// afresh; published ones stay the open case of their place (types.ts, kernel.ts).

import type { Evidence, Finding } from "../../ledger/schema.js";
import type { BBox } from "../../types.js";
import type { FlareCluster, Hit, RegistryMatch, StoppedSite } from "../../clients/vnf.js";
import { EOG_VNF_HREF, FIRMS_HREF, HIT_COLUMNS, kmBetween, MATCH_KM, NOVEL_KM, STOPPED_MIN_BCM, VNF_ANNUAL, VNF_CREDIT } from "../../clients/vnf.js";
import { COUNTRY_NAMES, FLARE_CATALOGUE } from "../../clients/flareRegistry.js";
import type { IndustryCheck } from "../../clients/industry.js";
import { addDays } from "../../util.js";
import type { WatchAoi } from "../watchlist.js";
import { dayStart, defineRule, num, ToolError, type Candidate, type Confirmation, type RuleContext, type ToolCall } from "./types.js";

const VERSION = "2.0";

interface FlaringResult {
  window: { from: string; to: string; days: number };
  counts: { nightDetections?: number; hotNightDetections: number; persistentClusters: number };
  clusters: FlareCluster[];
  vnf: {
    available: boolean;
    reason?: string;
    year?: number;
    stopped?: { count: number; bcm: number; sites: StoppedSite[]; note?: string };
  };
  provenance: { sensors: string[] };
}

/** The place an AOI is about: "Dehloran, Ilam (Iran)" from a discovered name, else the AOI name. */
export function flarePlace(aoi: Pick<WatchAoi, "id" | "name">): string {
  const m = /^Flare field near (.+?) — /.exec(aoi.name ?? "");
  return m?.[1] ?? aoi.name ?? aoi.id;
}

const DEFAULTS = { days: 30, minFrp: 5, minNights: 7, brightNights: 5, brightFrp: 20, clusterKm: 1, minTempK: 1400, sameSourceKm: 2, caseBoxDeg: 0.5, industryKm: 2, revisitHours: 18 };

const paramsOf = (ctx: RuleContext) => {
  const p = Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, num(ctx.params[k], d)])) as typeof DEFAULTS;
  // The persistence floor can be raised per area, not lowered: lists written for 1.0 still say 3 or 5 nights.
  for (const k of ["minNights", "brightNights", "brightFrp"] as const) p[k] = Math.max(p[k], DEFAULTS[k]);
  return p;
};

/** Detect-time tool arguments — identical for `flaring` and `flaring_stopped`, so one pull serves both. */
function detectArgs(ctx: RuleContext) {
  const p = paramsOf(ctx);
  // A case judged again (`ctx.claim`) is asked about its own window, ending on its own day; a sweep asks about now.
  return { bbox: ctx.aoi.bbox, days: p.days, minFrp: p.minFrp, minNights: Math.min(p.minNights, p.brightNights), clusterKm: p.clusterKm, minTempK: p.minTempK, detections: true, limit: 200, ...(ctx.claim ? { endDate: ctx.now.slice(0, 10), archive: true } : {}) };
}

// One FIRMS pull per AOI per sweep: `sweep` builds a fresh `call` each run, so memoising on
// that function scopes the cache to one sweep (and to one test).
const shared = new WeakMap<ToolCall, Map<string, Promise<unknown>>>();
function sharedCall(call: ToolCall, tool: string, args: Record<string, unknown>): Promise<unknown> {
  // The kernel wraps `call` per rule; the wrapper exposes the sweep-level function as `base`
  // so both flaring rules still share one pull.
  const scope = (call as ToolCall & { base?: ToolCall }).base ?? call;
  let m = shared.get(scope);
  if (!m) shared.set(scope, (m = new Map()));
  const key = `${tool} ${JSON.stringify(args)}`;
  let p = m.get(key);
  if (!p) {
    p = call(tool, args);
    m.set(key, p);
    p.catch(() => m.delete(key));
  }
  return p;
}

/** The AOI's open case, and every other open case of the rule (their sources are taken). */
const casesOf = (ctx: RuleContext) => ({
  own: ctx.open,
  others: (ctx.cases ?? []).filter((f) => f.findingId !== ctx.open?.findingId),
});

type Point = { lat: number; lon: number };
const within = (a: Point, b: Point, km: number) => kmBetween(a.lat, a.lon, b.lat, b.lon) <= km;
const pointOf = (f: Pick<Finding, "geometry">): Point[] => (f.geometry.type === "Point" ? [{ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }] : []);

/** An open case is looked at again once a full window has passed since its latest evidence. */
const followUpDue = (f: Finding, now: string, days: number) => Date.parse(now) - Math.max(...f.evidence.map((e) => Date.parse(e.datetime))) >= days * 86_400_000;

/** At most `deg` on a side, centred on the source and never beyond the box that was searched. */
function caseBox(c: Point, bbox: BBox, deg: number): BBox {
  const h = deg / 2;
  return [Math.max(bbox[0], c.lon - h), Math.max(bbox[1], c.lat - h), Math.min(bbox[2], c.lon + h), Math.min(bbox[3], c.lat + h)].map((v) => round(v, 4)) as BBox;
}
const inBox = (b: BBox) => (p: Point) => p.lon >= b[0] && p.lon <= b[2] && p.lat >= b[1] && p.lat <= b[3];

interface PlaceAt {
  label: string | null;
  industry?: IndustryCheck;
}

/** Where the source itself lies: its county or state, or the waters of the country the registry gives. */
const placeName = (at: PlaceAt, country: string | undefined): string => at.label ?? (country && COUNTRY_NAMES[country] ? `offshore ${COUNTRY_NAMES[country]}` : "open sea");
/** "in San Patricio County, Texas (United States)" / "offshore Iran" / "in the open sea". */
export const inPlace = (place: string): string => (place.startsWith("offshore ") ? place : place === "open sea" ? "in the open sea" : `in ${place}`);

/** Everything a stranger needs to repeat the FIRMS pull (their own free key goes in {MAP_KEY}). */
const queryOf = (args: Record<string, unknown>, r: FlaringResult) => ({
  tool: "flaring",
  args: { ...args, endDate: r.window.to, sources: r.provenance.sensors },
  firmsUrl: `https://firms.modaps.eosdis.nasa.gov/api/area/csv/{MAP_KEY}/{source}/${(args.bbox as BBox).join(",")}/{days 1-5}/{first day}`,
  cluster: "night detections (daynight N) at or above minFrp, grouped within clusterKm of the brightest; a night is the local solar evening date (UTC + lon/15 h - 12 h)",
});
const firmsSource = (r: FlaringResult) => `firms-${r.provenance.sensors.map((s) => s.toLowerCase()).join("+")}`;
const coords = (c: Point) => `${c.lat}, ${c.lon}`;
const registryUnread = (r: FlaringResult, what: string) => new ToolError("flaring", `flare registry unavailable (${r.vnf.reason ?? "no reason given"}): ${what} not judged`);

/** The stored verdict of the registry on a case's source, from its opening evidence. */
const storedRegistry = (evidence: readonly Evidence[]) => evidence.find((e) => e.method.name === "flaring" && e.method.version === VERSION)?.method.params?.registry as RegistryMatch | undefined;
const storedIndustry = (evidence: readonly Evidence[]) => evidence.find((e) => e.method.name === "flaring" && e.method.version === VERSION)?.method.params?.industry as IndustryCheck | undefined;

export const flaring = defineRule({
  name: "flaring",
  version: VERSION,
  supersedes: ["1.0"],
  detectsPastDates: true,
  tier: 2,
  description: "Persistent night-time high-FRP heat (VIIRS) at a known gas-flare site, or at a spot no flare registry lists.",
  blindSpots: [
    "Cannot tell a gas flare from an industrial furnace, refinery, steel or cement kiln, or a volcano — only persistence and the flare registry argue 'flare'.",
    "Cloud and heavy smoke hide nights; a cloudy month under-counts persistence and can look like a flare was turned off.",
    "FRP is not flared volume: the VIIRS I-band saturates on the largest flares and the FIRMS FRP is a single-pixel estimate — volumes come only from the VNF annual summary.",
    "Venting and unlit (cold) methane releases are invisible to thermal sensors — pair with S5P / EMIT methane.",
    "No ownership or operator attribution: a cluster is a place, not a company; attribution needs asset registries (GEM, GGFR) and human review.",
    "Two VIIRS passes per night at ~01:30 local; short or intermittent flaring between passes is missed. S-NPP ends Nov 2026, so NOAA-20/21 only.",
    "The VNF confirmation is an annual aggregate from a past year: it proves the site is a known flare, not that it flared this week.",
    "'New' only means: in no EOG annual summary (2023, 2024) or site catalogue (2012–2025) within 2 km. A flare too small for EOG, or a furnace nobody has mapped, also qualifies.",
    "Sites listed only in EOG's multi-year catalogue carry no flame temperature there, so they are confirmed by a later pass of the same sensors, not by the registry.",
  ],
  requires: ["FIRMS_MAP_KEY"],
  ringKm: 0, // no regional ring: a flare is a point source, and a ring would double the FIRMS pull
  defaults: DEFAULTS,

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = paramsOf(ctx);
    const { own, others } = casesOf(ctx);
    if (own && !followUpDue(own, ctx.now, p.days)) return null;
    const args = detectArgs(ctx);
    const r = (await sharedCall(ctx.call, "flaring", args)) as FlaringResult;
    const steady = r.clusters.filter((c) => c.nights >= p.minNights || (c.nights >= p.brightNights && c.maxFrp >= p.brightFrp));
    if (steady.length === 0) {
      // `r.clusters` only holds sources lit on at least `brightNights` nights: below that, only the count of detections is known.
      const best = r.clusters[0];
      const need = `a case needs ${p.minNights} nights, or ${p.brightNights} with a peak of ${p.brightFrp} MW or more`;
      const nights = `the ${r.window.days} nights ${r.window.from}…${r.window.to}`;
      ctx.note?.(
        best
          ? `The steadiest night-time heat source here was lit on ${best.nights} of ${nights}, with a peak of ${best.maxFrp} MW: ${need}.`
          : r.counts.hotNightDetections > 0
            ? `The satellites recorded ${r.counts.hotNightDetections} night-time heat detections of ${p.minFrp} MW or more here in ${nights}, but no single source was lit on as many as ${Math.min(p.minNights, p.brightNights)} of them: ${need}.`
            : `The satellites recorded no night-time heat of ${p.minFrp} MW or more here in ${nights}.`,
        r.counts.hotNightDetections === 0,
      );
      return null;
    }
    if (!r.vnf.available || !r.vnf.year) throw registryUnread(r, `${steady.length} persistent cluster(s)`);
    const year = r.vnf.year;
    const usable = steady.filter((c) => c.registry && c.registry.status !== "other_heat");
    if (usable.length === 0) {
      ctx.note?.(`The steady heat here is not a gas flare by the flare registry: what the registry holds for ${steady.length === 1 ? "the source is" : `the ${steady.length} sources is`} untyped or too cool for a flame.`, true);
      return null;
    }

    let top: FlareCluster | undefined;
    let place = own?.aoi?.name ?? "";
    let industry: IndustryCheck | undefined;
    if (own) {
      top = usable.find((c) => pointOf(own).some((q) => within(c, q, p.sameSourceKm)));
    } else {
      // New sources first, then registered flares, then the rest; the tool sorted each by nights, then peak.
      const rank = { none: 0, flare: 1, catalogued: 2, other_heat: 3 };
      const queue = usable
        .filter((c) => !others.some((f) => pointOf(f).some((q) => within(c, q, p.sameSourceKm))))
        .sort((a, b) => rank[a.registry!.status] - rank[b.registry!.status]);
      for (const c of queue) {
        const known = c.registry!.status === "flare";
        const at = (await ctx.call("place_at", { lat: c.lat, lon: c.lon, ...(known ? {} : { industryKm: p.industryKm }) })) as PlaceAt;
        if (at.industry?.found.length) {
          ctx.note?.(`OpenStreetMap maps hot industry within ${p.industryKm} km of the steady heat source at ${coords(c)} (${at.industry.found.map((x) => `${x.kind}, ${x.km} km`).slice(0, 3).join("; ")}): a furnace explains it, so it is not reported as a flare.`, true);
          continue; // a furnace or a volcano explains it
        }
        top = c;
        industry = at.industry;
        place = placeName(at, (c.registry!.record ?? c.registry!.catalogue)?.country);
        break;
      }
    }
    if (!top) return null;

    const reg = top.registry!;
    const bbox = caseBox(top, ctx.aoi.bbox, p.caseBoxDeg);
    const here = usable.filter(inBox(bbox));
    const isNew = reg.status === "none";
    const flaresHere = here.filter((c) => c.registry!.status === "flare").length;
    const observedAt = dayStart(top.lastNight);
    const values: Record<string, number> = {
      maxNights: top.nights,
      windowDays: r.window.days,
      maxFrp: top.maxFrp,
      detections: top.detections,
      lat: top.lat,
      lon: top.lon,
      // About the case box, not about this source: every recurring source in it, and how many of those the
      // registry calls a flare. (Until 2026-12-23 these were `persistentClusters`, `vnfMatched` and `vnfYear`;
      // "vnfMatched 1" beside "new_flare 1" read as if the new source itself were in the survey.)
      sourcesInCaseBox: here.length,
      registeredFlaresInCaseBox: flaresHere,
      registryYear: year,
      new_flare: isNew ? 1 : 0,
    };
    if (reg.status === "flare") Object.assign(values, { vnfTopBcm: reg.record!.bcm, vnfTopKm: reg.record!.km, vnfTopTempK: reg.record!.tempK! });
    if (reg.status === "catalogued" && reg.catalogue) {
      const seen = reg.catalogue.activeYears;
      Object.assign(values, { catalogueKm: reg.catalogue.km, catalogueYears: seen.length, ...(seen.length ? { catalogueLastYear: seen[seen.length - 1]!, catalogueBcm: round(reg.catalogue.bcm, 4) } : {}) });
    }
    const verdict = {
      flare: `on a registered gas flare (${reg.record?.id}, ${reg.record?.bcm} BCM in ${reg.record?.year}, ${reg.record?.tempK} K, ${reg.record?.km} km away)`,
      catalogued: `at a site EOG lists (${reg.catalogue ? `catalogue ${reg.catalogue.id}, ${reg.catalogue.km} km away, detected in ${reg.catalogue.activeYears.length} of the years 2012–2025` : `${reg.record?.id}, ${reg.record?.km} km away`}) but without a flare record in its ${year} annual summary`,
      none: `in no EOG annual summary (${Object.keys(VNF_ANNUAL).join(", ")}) or site catalogue (2012–2025) within ${NOVEL_KM} km`,
      other_heat: "",
    }[reg.status];
    // The evidence's own date is the last night the source was lit; say so, or a reader of the record cannot tell it from the window's end.
    const lit = `lit on ${top.nights} of the ${r.window.days} nights ${r.window.from}…${r.window.to} (last lit on the night of ${top.lastNight}), peak ${top.maxFrp} MW, ${top.detections} detections`;
    const evidence: Evidence[] = [
      {
        id: `firms-flaring-${ctx.aoi.id}-${r.window.from}-${r.window.to}`,
        kind: "alert",
        source: firmsSource(r),
        datetime: observedAt,
        href: FIRMS_HREF,
        method: {
          name: "flaring",
          version: VERSION,
          params: {
            query: queryOf(args, r),
            window: r.window,
            registry: reg,
            registryFiles: [...Object.entries(VNF_ANNUAL).map(([y, f]) => ({ year: Number(y), url: f.url, sha256: f.sha256 })), { years: "2012–2025", url: FLARE_CATALOGUE.url, sha256: FLARE_CATALOGUE.sha256 }],
            ...(industry ? { industry } : {}),
            detectionColumns: HIT_COLUMNS,
            detections: top.hits ?? [],
          },
        },
        summary:
          `One night-time heat source at ${coords(top)}: ${lit} (FRP ≥ ${p.minFrp} MW). It is ${verdict}.` +
          (here.length > 1 ? ` The case box around it (at most ${p.caseBoxDeg}° on a side) holds ${here.length} recurring heat sources in all, this one included; ${flaresHere} of them ${flaresHere === 1 ? "is" : "are"} on a flare of the ${year} annual summary.` : ""),
        values,
      },
    ];
    const notes = industry && !industry.available ? [`Not checked: whether OpenStreetMap maps hot industry within ${p.industryKm} km (${industry.reason}).`.slice(0, 500)] : undefined;
    return {
      // The title says what the registry match establishes: a listed flare, a catalogued site, or neither. The heat itself is never called flaring.
      title: (own ? own.title : `${isNew ? "Possible new gas flare" : reg.status === "flare" ? "Recurring night-time heat at a registered gas flare" : "Recurring night-time heat at a catalogued flare site"} ${inPlace(place)}: lit ${top.nights} of ${r.window.days} nights`).slice(0, 200),
      summary:
        `A VIIRS night-time heat source ${inPlace(place)} (${coords(top)}) was ${lit}. It is ${verdict}.` +
        (isNew ? " It may be a new flare — or a furnace, or a flare too small for EOG's product; a later pass confirms the heat, not its cause." : ""),
      observedAt,
      evidence,
      values,
      geometry: { type: "Point", coordinates: [round(top.lon, 3), round(top.lat, 3)] },
      place,
      bbox,
      ...(own ? { followUp: true } : {}),
      ...(notes ? { notes } : {}),
      ...(isNew ? { tags: ["new-flare"] } : {}),
    };
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    const p = paramsOf(ctx);
    const reg = storedRegistry(candidate.evidence);
    if (!reg) return null;
    // 1. Different provider/product: the source sits on a flare of the EOG annual summary.
    if (reg.status === "flare") {
      const rec = reg.record!;
      const file = VNF_ANNUAL[rec.year]!;
      return {
        independence: "provider",
        signal: {
          id: `eog-vnf-annual-${rec.year}:${rec.id}`,
          kind: "record",
          source: "eog-vnf-annual",
          datetime: `${rec.year}-12-31T00:00:00Z`,
          href: file.url,
          digest: file.sha256,
          method: {
            name: "flaring",
            version: VERSION,
            params: { record: rec, file: { name: file.name, url: file.url, sha256: file.sha256, retrieved: file.retrieved, publisherUrl: file.publisherUrl, page: EOG_VNF_HREF }, accept: { withinKm: MATCH_KM, minTempK: p.minTempK, typed: true, minBcm: "> 0" } },
          },
          summary: `The source coincides with ${rec.id} in the VNF ${rec.year} annual flare summary: ${rec.type}, ${rec.bcm} BCM, mean flame temperature ${rec.tempK} K, ${rec.km} km away. Credit: ${VNF_CREDIT}.`,
          values: { vnfMatched: 1, vnfYear: rec.year, bcm: rec.bcm, km: rec.km, tempK: rec.tempK! },
        },
      };
    }
    // 2. Revisit: the same source lit again on a later FIRMS pass (next sweep).
    const hours = (Date.parse(ctx.now) - Date.parse(candidate.observedAt)) / 3_600_000;
    const at = candidate.geometry ? pointOf({ geometry: candidate.geometry })[0] : undefined;
    if (hours < p.revisitHours || !at) return null;
    const args = { bbox: caseBox(at, ctx.aoi.bbox, 0.1), days: 2, minFrp: p.minFrp, minNights: 1, clusterKm: p.clusterKm, vnf: false, detections: true, limit: 50 };
    const r = (await ctx.call("flaring", args)) as FlaringResult;
    const later = r.clusters.filter((c) => dayStart(c.lastNight) > candidate.observedAt && within(c, at, p.clusterKm));
    if (later.length === 0) return null;
    // The map could not be asked when the case was opened: ask again before confirming.
    let industry = storedIndustry(candidate.evidence);
    if (industry && !industry.available) {
      industry = ((await ctx.call("place_at", { ...at, industryKm: p.industryKm })) as PlaceAt).industry;
      if (industry?.found.length) return null;
    }
    const hits: Hit[] = later.flatMap((c) => c.hits ?? []);
    const last = later.map((c) => c.lastNight).sort().pop()!;
    return {
      independence: "revisit",
      signal: {
        id: `firms-flaring-${ctx.aoi.id}-${last}-revisit`,
        kind: "alert",
        source: firmsSource(r),
        datetime: dayStart(last),
        href: FIRMS_HREF,
        method: { name: "flaring", version: VERSION, params: { query: queryOf(args, r), ...(industry ? { industry } : {}), detectionColumns: HIT_COLUMNS, detections: hits } },
        summary: `Night-time heat with FRP ≥ ${args.minFrp} MW again within ${p.clusterKm} km of the source on a later pass (${last}).`,
        values: { clusters: later.length, maxFrp: Math.max(...later.map((c) => c.maxFrp)) },
      },
    };
  },
});

/** Stopped sites travel with the case in the evidence's method params (values stay flat numbers). */
function stoppedPoints(evidence: readonly Evidence[]): Point[] {
  const pts = evidence.find((e) => e.method.name === "flaring_stopped")?.method.params?.stoppedSites;
  return Array.isArray(pts) ? pts.filter((x) => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite)).map(([lon, lat]) => ({ lon, lat })) : [];
}

export const flaringStopped = defineRule({
  name: "flaring_stopped",
  version: VERSION,
  supersedes: ["1.0"],
  tier: 2,
  description:
    "Good news if it holds: registered gas flares (VIIRS Nightfire annual summary, ≥ 0.05 BCM, flame temperature) showing no night-time heat at all for a whole window.",
  blindSpots: [
    "Cloud, smoke or haze can hide a flare for weeks; a cloudy window looks exactly like a shutdown until the next clear one.",
    "Sensor or processing gaps (a FIRMS outage, a NOAA-20/21 safe-mode) look like darkness; if the whole box has no night detection at all, no case is opened.",
    "Seasonal, maintenance or market shutdowns stop a flare for a while without anything having improved for good — a second dark window is required, and a relit site ends the claim.",
    "A dark flare is not proof of less gas wasted: gas may be vented cold (invisible to thermal sensors), re-routed to another flare, or the field may simply have stopped producing.",
    "Registry sites are EOG annual-product locations from last year; a flare that moved more than 2 km counts as stopped here and new elsewhere.",
    "No ownership or operator attribution: a site is a place, not a company.",
  ],
  requires: ["FIRMS_MAP_KEY"],
  ringKm: 0,
  defaults: DEFAULTS,

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = paramsOf(ctx);
    const { own, others } = casesOf(ctx);
    if (own && !followUpDue(own, ctx.now, p.days)) return null;
    const args = detectArgs(ctx);
    const r = (await sharedCall(ctx.call, "flaring", args)) as FlaringResult;
    if (!r.vnf.available || !r.vnf.year) throw registryUnread(r, "registered sites");
    const year = r.vnf.year;
    let dark = r.vnf.stopped?.sites ?? [];
    let place = own?.aoi?.name ?? "";
    if (own) {
      // The open case is about its own sites: more evidence only while every one of them is still dark.
      const mine = stoppedPoints(own.evidence);
      dark = dark.filter((s) => mine.some((q) => within(s, q, 0.1)));
      if (dark.length < mine.length) return null;
    } else dark = dark.filter((s) => !others.some((f) => stoppedPoints(f.evidence).some((q) => within(s, q, p.sameSourceKm))));
    const lead = dark[0];
    if (!lead) return null;
    const bbox = caseBox(lead, ctx.aoi.bbox, p.caseBoxDeg);
    const stopped = own ? dark : dark.filter(inBox(bbox));
    if (!own) place = placeName((await ctx.call("place_at", { lat: lead.lat, lon: lead.lon })) as PlaceAt, lead.country);

    const n = stopped.length;
    const bcm = round(stopped.reduce((sum, s) => sum + s.bcm, 0), 3);
    const sites = n === 1 ? "site" : "sites";
    const observedAt = dayStart(r.window.to);
    const file = VNF_ANNUAL[year]!;
    const values: Record<string, number> = { stopped_sites: n, stopped_bcm: bcm, windowDays: r.window.days, vnfYear: year, lat: round(lead.lat, 4), lon: round(lead.lon, 4) };
    if (r.counts.nightDetections != null) values.nightDetections = r.counts.nightDetections;
    const evidence: Evidence[] = [
      {
        id: `firms-flaring-stopped-${ctx.aoi.id}-${r.window.from}-${r.window.to}`,
        kind: "alert",
        source: firmsSource(r),
        datetime: observedAt,
        href: FIRMS_HREF,
        method: {
          name: "flaring_stopped",
          version: VERSION,
          params: {
            query: queryOf(args, r),
            window: r.window,
            minBcm: STOPPED_MIN_BCM,
            km: NOVEL_KM,
            stoppedSites: stopped.map((s) => [round(s.lon, 4), round(s.lat, 4)]),
            records: stopped.map(({ id, type, bcm: b, tAvgK }) => ({ id, type, bcm: b, tempK: tAvgK })),
            registryFile: { year, url: file.url, sha256: file.sha256 },
          },
        },
        summary:
          `${n} registered flare ${sites} (${bcm} BCM in VNF ${year}) had no VIIRS night-time detection of any FRP within ${NOVEL_KM} km ` +
          `on any night of ${r.window.from}…${r.window.to}, while the watch box held ${r.counts.nightDetections ?? "some"} night detection(s) elsewhere. Largest: ${lead.id} (${lead.bcm} BCM) at ${coords(lead)}.`,
        values,
      },
    ];
    return {
      title: (own ? own.title : `Flaring stopped at ${n} registered ${sites} ${inPlace(place)}`).slice(0, 200),
      summary:
        `Good news, if it holds: ${n} gas-flare ${sites} ${inPlace(place)} that burned ${bcm} billion m³ of gas in ${year} ` +
        `(VIIRS Nightfire annual summary) showed no night-time heat at all in the last ${r.window.days} nights. ` +
        `Cloud, a sensor gap or a temporary shutdown can look the same, so this counts only if the next ${r.window.days}-night window is dark there too.`,
      observedAt,
      evidence,
      values,
      geometry: { type: "Point", coordinates: [round(lead.lon, 3), round(lead.lat, 3)] },
      place,
      bbox,
      ...(own ? { followUp: true } : {}),
      notes: [`Case type: improvement — flaring stopped at ${n} registered ${sites} (${bcm} BCM in ${year}).`],
      tags: ["improvement"],
    };
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    // Revisit: the next consecutive window, once it has fully elapsed, is dark at the same sites.
    const days = num(candidate.values.windowDays, paramsOf(ctx).days);
    const from = addDays(candidate.observedAt.slice(0, 10), 1);
    const to = addDays(candidate.observedAt.slice(0, 10), days);
    if (Date.parse(ctx.now) < Date.parse(dayStart(addDays(to, 1)))) return null;
    const pts = stoppedPoints(candidate.evidence);
    if (pts.length === 0) return null;
    const args = { ...detectArgs(ctx), days, endDate: to };
    const r = (await ctx.call("flaring", args)) as FlaringResult;
    if (!r.vnf.available) throw registryUnread(r, "the second window");
    const still = r.vnf.stopped?.sites ?? [];
    if (!pts.every((q) => still.some((s) => within(s, q, 0.1)))) return null; // at least one site relit (or no data)
    return {
      independence: "revisit",
      signal: {
        id: `firms-flaring-stopped-${ctx.aoi.id}-${r.window.from}-${r.window.to}-revisit`,
        kind: "alert",
        source: firmsSource(r),
        datetime: dayStart(r.window.to),
        href: FIRMS_HREF,
        method: { name: "flaring_stopped", version: VERSION, params: { query: queryOf(args, r), window: r.window } },
        summary: `Second consecutive dark window (${from}…${to}): all ${pts.length} registered site(s) still show no VIIRS night-time detection within ${NOVEL_KM} km.`,
        values: { stopped_sites: pts.length, windowDays: days, ...(r.counts.nightDetections != null ? { nightDetections: r.counts.nightDetections } : {}) },
      },
    };
  },
});

function round(v: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}
