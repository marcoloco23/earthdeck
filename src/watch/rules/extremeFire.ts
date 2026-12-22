// extreme_fire@1.0 — a fire that burns through the night at a place where people live, and that is
// not normal for that place. Anywhere on land, protected or not.
//
// Primary: VIIRS (NOAA-20) detections of 20 MW or more at the night overpass (about 01:30 local solar
// time), grouped into fires. A case needs a fire of five or more such detections within two days that
// (1) is spread over more than one spot, (2) is not volcanic heat, a registered flare or a mapped
// furnace, (3) has a detection within 2 km of the built-up area of a place of 1,000 people or more, and
// (4) has more such detections than the land around it had at night within two days in all but one of
// the earlier years on record (2012 on). Confirmation: another overpass at least six hours apart found
// fire within 5 km of those detections.
//
// Why it exists: fires_in_protected counts only inside a legal boundary, so the backtest missed the
// Lahaina fire of August 2023 by design.
//
// Why these tests (measured 2026-12-22; backtest/README.md "extreme_fire"):
//   the night overpass   NOAA-20 on 2023-08-09, the whole world: 112,448 detections, 11,249 of 20 MW or
//                      more, 360 of those at night. Grouped within 5 km: 198 groups of ten or more by day,
//                      12 by night, Lahaina the third largest (21). Savanna and cropland burning is lit by
//                      day and is out by 01:30.
//   a place's own record is not enough   replayed on every night of 2017–2025 (Suomi NPP archive, the whole
//                      world), fires of five or more strong night detections that beat all but one earlier
//                      year of their own 25 km surroundings: 583 a year (none higher allowed: 400; with a
//                      floor of 20 detections: 274 and 207). A forest that has not burned in 14 years is
//                      "unprecedented" whenever it burns. Rare is not what that test makes a fire.
//   at a settlement      the same fires with a detection within 2 km of a built-up area, spread over
//                      1.5 km or more and not volcanic: 67 a year (47 to 84) without any own-record test.
//                      With it: all but two years 32 a year, all but one 26 (14 to 44), none higher 18.
//                      All but one keeps Lahaina 2023, the Camp Fire 2018, Pedrógão Grande 2017, Valparaíso
//                      2024, Palisades 2025, the Tubbs fire 2017, Evia 2021, Rhodes 2023, Kelowna 2023,
//                      Tenerife 2023 and central Chile 2017 and 2023; it loses the Eaton fire 2025 (the
//                      San Gabriel Mountains beside it burned harder in 2016 and 2020) and Portugal's
//                      October 2017. None higher allowed also loses Valparaíso and Rhodes.
//   minSpanKm 1.5        a flare or a furnace is one spot: its detections over two nights lie within about
//                      1 km. In the same replay (longest distance inside the fire; all but one year; volcano
//                      mask): no floor 40 a year, 1 km 34, 1.5 km 26, 2 km 20, 3 km 14. The Valparaíso fire of
//                      2024 was 21 detections within 1.9 km on NOAA-20, so 2 km would have cost it; of the 17
//                      fires under 2 km in 2023, most were plants, oil sites or cane fields.
//   volcanoes            the replay's lava: Mayon 2018 and 2023 (3 km from the summit), La Palma 2021 (7 to
//                      8 km), and Kīlauea's lower East Rift Zone 2018 at Leilani Estates, 43 to 45 km from
//                      the summit. Hence 10 km around every volcano that has erupted since 1900, as in
//                      fires_in_protected, and 50 km around those that have erupted since 2000. Cost: two
//                      real fires of 142 (Prigen 2019, Los Realejos 2022).
//   minDetections 5      Lahaina: 21 on NOAA-20, 9 in the Suomi NPP archive, the same fire 50 minutes apart.
//                      A floor of ten would have rested on which satellite had the better view.
//
// Where it looks: one request for the whole world per sweep (36 FIRMS transactions per day of data,
// measured; 250 land tiles of 10° would cost 14 times as much), shared by every tile of the watchlist
// (watchlists/extreme-fire.json, `screen: "world"`). A box of its own, without `screen`, asks for that
// box only: the backtest and one-off checks.
//
// One fire, one case: a fire fires_in_protected has a case on is left to that rule, and that rule leaves
// a fire with a case here to this one (sameFire.ts: each looks the other's open cases up in the ledger).
// A fire this rule has a case on is not opened twice (`sameFireKm`, `sameFireDays`).

import type { NightCluster, NightHit } from "../../clients/nightFires.js";
import { kmApart } from "../../clients/nightFires.js";
import type { IndustryCheck } from "../../clients/industry.js";
import type { Settlement } from "../../clients/places.js";
import type { Evidence } from "../../ledger/schema.js";
import type { BBox, FireDetection } from "../../types.js";
import { addDays } from "../../util.js";
import type { FireHistory } from "./firesInProtected.js";
import { dayStart, defineRule, num, ringBBox, ToolError, type Candidate, type Confirmation, type RuleContext, type ToolCall } from "./types.js";
import { caseUnder, near, SAME_FIRE, storedHits } from "./sameFire.js";
import { ACTIVE_VOLCANOES, GVP_SOURCE } from "./volcanoes.js";

interface NightFires {
  source: string;
  sources: { source: string; date: string; dayRange: number }[];
  counts: { detections: number; night: number; strongNight: number; groups: number };
  flareRegistry?: { read: boolean; reason?: string };
  clusters: (Omit<NightCluster, "hits"> & { atFlareSites?: number; settlement?: Settlement | null; hits: NightHit[] })[];
}

const WORLD: BBox = [-180, -90, 180, 90];

const PLATFORM_LABEL: Record<string, string> = {
  VIIRS_NOAA20: "VIIRS on NOAA-20",
  VIIRS_NOAA21: "VIIRS on NOAA-21",
  VIIRS_SNPP: "VIIRS on Suomi NPP",
  MODIS: "MODIS on Terra and Aqua",
};

export const extremeFire = defineRule({
  name: "extreme_fire",
  version: "1.0",
  tier: 1,
  description: "A fire still burning strongly at the night overpass, at a place where people live, with more such detections than the land around it had at night in all but one of the earlier years on record, seen again nearby at least six hours apart.",
  blindSpots: [
    "Sees only fires still strong at the night overpass, about 01:30 local solar time. A fire that does its damage by day and has died down by then opens no case: Mati 2018, the Marshall fire 2021 and Smokehouse Creek 2024 had no group of five such detections.",
    "Looks only at fires with a detection within 2 km of a built-up area. A fire in open country, however large, opens no case here; neither does one that burns scattered houses or a village of under 1,000 people.",
    "Settlements are points with a population (GeoNames, 2026), not outlines: the built-up area is taken as a circle holding the population at 2,000 people per km². A fire in a long suburb can be missed; one in the hills beside a compact town can count as at it.",
    "VIIRS misses fires under cloud or thick smoke and short-lived fires between overpasses; how many detections a fire gives depends on where it lies in the swath (Lahaina: 21 on NOAA-20, 9 on Suomi NPP 50 minutes earlier).",
    "A place is compared with its own record since 2012: where strong night fire comes in most years, a fire at a town can be ordinary by this test and opens no case.",
    "Earlier years are counted by VIIRS on Suomi NPP (Global Forest Watch's copy of NASA's archive), the current days by VIIRS on NOAA-20: the same instrument about 50 minutes apart.",
    "Cannot tell a wildfire from a large prescribed burn, a burning cane field, an oil or industrial fire, or fires lit by shelling.",
    "Heat within 10 km of a volcano that has erupted since 1900 (50 km if since 2000), at registered gas flares and beside mapped furnaces is left out, and so is a real fire there. The flare registry cannot be read for days before 2026-10-01; the case says when it was not.",
    "While a tile has a case waiting for its second look (up to five days), another fire in the same tile is not opened; it is looked at again afterwards. In an outbreak of many fires in one region, not every fire gets a case.",
    "A fire fires_in_protected has a case on is left to that rule, and that rule leaves a fire with a case here to this one: whichever opened first keeps it. If both open within the same minutes in separate runs, the fire has two cases.",
    "The second look shows the fire lasted across overpasses; a satellite carrying the same kind of sensor can share its errors.",
    "Says nothing about cause, damage, casualties or responsibility, and not whether the fire reached any building.",
  ],
  // GFW_API_KEY is needed too (`fire_history`), but only for the few fires that pass the first tests; see fires_in_protected.
  requires: ["FIRMS_MAP_KEY"],
  ringKm: 30,
  confirmWithinDays: 5,
  defaults: {
    source: "VIIRS_NOAA20",
    dayRange: 2,
    // The floor fires_in_protected uses for "strong". At the night overpass of 2023-08-09 the world had 38,261
    // detections, 360 of them of 20 MW or more.
    minFrp: 20,
    // Detections within 5 km of another are one fire (a VIIRS pixel is 375 m to 800 m; fire fronts leave gaps).
    linkKm: 5,
    minDetections: 5,
    // One flare stack or furnace is one to four pixels. Half of the groups of ten or more in the archive
    // (9,704 of 19,849, 2017–2025) are that compact: flares, vents and plants lit every night.
    minSpanKm: 1.5,
    // A detection this close to a built-up area: a pixel is up to 0.8 km, the built-up circle is a model.
    settlementKm: 2,
    minPopulation: 1000,
    // The area the fire is compared with: its own extent and this much around it, on a 0.1° grid.
    padKm: 25,
    // As fires_in_protected: one extreme year must not blind a place for good.
    higherYearsAllowed: 1,
    minHistoryYears: 5,
    volcanoKm: 10,
    riftKm: 50,
    riftSince: 2000,
    // A fire with this share of its detections at registered flares or other catalogued heat sources is industry.
    flareShare: 0.5,
    // A mapped furnace this close to the middle of a fire no wider than twice this explains it.
    industryKm: 3,
    sameFireKm: 15,
    sameFireDays: 30,
    confirmSources: ["VIIRS_NOAA21", "VIIRS_SNPP", "MODIS"],
    // Any strength: by the next overpass a fast fire has burned out to a few weak pixels. Lahaina, 11 hours after
    // its 21 night detections: four of 10 to 19 MW by NOAA-20, three of 2 to 9 MW by Suomi NPP — none of 20 MW.
    confirmMinFrp: 0,
    confirmDetections: 3,
    confirmKm: 5,
    confirmDays: 3,
    revisitHours: 6,
  },

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = { ...extremeFire.defaults, ...ctx.params };
    const quiet = (why: string, refuted = false): null => {
      ctx.note?.(why, refuted);
      return null;
    };
    const platform = String(p.source);
    const sensor = PLATFORM_LABEL[platform] ?? platform;
    const dayRange = num(p.dayRange, 2);
    const minFrp = num(p.minFrp, 20);
    const linkKm = num(p.linkKm, 5);
    const min = num(p.minDetections, 5);
    const townKm = num(p.settlementKm, 2);
    const minPop = num(p.minPopulation, 1000);
    const industryKm = num(p.industryKm, 3);
    const volcanoKm = num(p.volcanoKm, 10);
    const rift = { km: num(p.riftKm, 50), since: num(p.riftSince, 2000) };
    const box = ctx.aoi.bbox;
    const world = p.screen === "world";
    const date = addDays(ctx.now.slice(0, 10), 1 - dayRange);

    // The whole world once per sweep (every tile asks the same question), or this box and its surroundings.
    const area = world ? WORLD : round4(ringBBox(box, extremeFire.ringKm));
    const seen = (await sharedCall(ctx.call, "night_fires", { bbox: area, source: platform, date, dayRange, minFrp, linkKm, minCluster: min, settlementKm: townKm, minPopulation: minPop, flareSites: true })) as NightFires;
    if (!seen.sources.length) throw new ToolError("night_fires", `FIRMS serves no ${platform} data for ${date} + ${dayRange} d`);
    const here = seen.clusters.filter((c) => c.lon >= box[0] && c.lon < box[2] && c.lat >= box[1] && c.lat < box[3]);
    if (!here.length) return quiet(`No fire here had ${min} or more detections of ${minFrp} MW or more at the night overpass, ${span(date, addDays(date, dayRange - 1))}.`, true);

    // A different fire in a tile whose case was just touched would be filed under that case by the kernel.
    const busy = ctx.open && Date.parse(ctx.now) - Date.parse(ctx.open.updatedAt) < ctx.aoi.cooldownDays * 86_400_000;
    const mine = (ctx.cases ?? []).map((f) => ({ f, hits: storedHits<NightHit>(f) }));
    let why = "";
    for (const c of here) {
      const where = `${c.lat.toFixed(2)}, ${c.lon.toFixed(2)}`;
      const fire = c.hits.filter((h) => !nearVolcano(h, volcanoKm, rift));
      if (fire.length < min) {
        why ||= `${c.hits.length - fire.length} of the ${c.hits.length} strong night detections at ${where} are within ${volcanoKm} km of an active volcano, or within ${rift.km} km of one that has erupted since ${rift.since}, and count as volcanic heat, not fire.`;
        continue;
      }
      if (c.spanKm < num(p.minSpanKm, 1.5)) {
        why ||= `The ${c.detections} strong night detections at ${where} lie within ${c.spanKm} km of each other: a single source such as a flare or a plant, not a spreading fire.`;
        continue;
      }
      if (seen.flareRegistry?.read && (c.atFlareSites ?? 0) >= c.detections * num(p.flareShare, 0.5)) {
        why ||= `${c.atFlareSites} of the ${c.detections} strong night detections at ${where} are at registered gas flares or other catalogued industrial heat sources.`;
        continue;
      }
      const town = c.settlement;
      if (!town) {
        why ||= `A fire of ${c.detections} strong night detections at ${where}, but none within ${townKm} km of the built-up area of a place of ${minPop} people or more.`;
        continue;
      }
      const latest = c.last.slice(0, 10);
      const sameFire = (hits: NightHit[], at: string) => Math.abs(Date.parse(dayStart(latest)) - Date.parse(at)) <= num(p.sameFireDays, 30) * 86_400_000 && near(fire, hits, num(p.sameFireKm, 15));
      const own = mine.find((m) => sameFire(m.hits, m.f.observedAt));
      if (own) {
        why ||= `The fire at ${where} already has a case (${own.f.findingId}).`;
        continue;
      }
      if (busy) {
        why ||= `Another case in this tile was updated within ${ctx.aoi.cooldownDays} day(s); the fire at ${where} is looked at again at the next sweep.`;
        continue;
      }
      const theirs = await caseUnder(ctx.call, "fires_in_protected", ctx.now, fire, num(p.sameFireKm, SAME_FIRE.km), num(p.sameFireDays, SAME_FIRE.days));
      if (theirs) {
        why ||= `The fire at ${where} already has a case under fires_in_protected (${theirs}); one fire, one case.`;
        continue;
      }

      // The area against its own record: the most it had at night within as many days, year by year.
      const place = placeBox(fire, num(p.padKm, 25));
      const exclude = ACTIVE_VOLCANOES.filter(([, lat, lon]) => lon >= place[0] - 0.5 && lon <= place[2] + 0.5 && lat >= place[1] - 0.5 && lat <= place[3] + 0.5).map(([, lat, lon]) => [lon, lat, volcanoKm]);
      const history = (await ctx.call("fire_history", { bbox: place, throughYear: Number(ctx.now.slice(0, 4)) - 1, days: dayRange, minFrp, night: true, ...(exclude.length ? { exclude } : {}) })) as FireHistory;
      const record = judgeRecord(fire.length, history, p);
      if (!record.pass) {
        why ||= `A fire of ${fire.length} strong night detections at ${town.name}, but ${record.words}`;
        continue;
      }
      // Where that is, in words (OpenStreetMap: county, state and country), and whether a furnace is mapped beside it.
      const at = (await ctx.call("place_at", { lat: c.lat, lon: c.lon, industryKm }).catch(() => null)) as { label?: string | null; industry?: IndustryCheck } | null;
      if (at?.industry?.found.length && c.spanKm <= 2 * industryKm) {
        why ||= `OpenStreetMap maps hot industry within ${industryKm} km of the ${fire.length} strong night detections at ${town.name} (${at.industry.found.map((x) => `${x.kind}, ${x.km} km`).slice(0, 3).join("; ")}), and they lie within ${c.spanKm} km of each other: a furnace explains them.`;
        continue;
      }

      const maxFrp = round(Math.max(...fire.map((h) => h[2])), 1);
      const area = at?.label ?? null;
      const placed = `${town.name}${area ? `, ${area}` : ` (${town.country})`}`;
      const fireBox = round4(ringBBox(extent(fire), linkKm + 1));
      const registry = seen.flareRegistry?.read ? { read: true, detectionsAtSites: c.atFlareSites ?? 0 } : { read: false, reason: seen.flareRegistry?.reason ?? "not asked" };
      const evidence: Evidence = {
        id: `firms-${slug(platform)}-night-${ctx.aoi.id}-${latest}`,
        kind: "alert",
        source: `firms-${slug(platform)}`,
        datetime: dayStart(latest),
        href: firmsMap(date, addDays(date, dayRange - 1), fireBox),
        method: {
          name: "extreme_fire.detect",
          version: "1.0",
          params: {
            // The same call, for the fire's own box, returns these detections again: a group found in the whole world is the same group in its box.
            query: { tool: "night_fires", args: { bbox: fireBox, source: platform, date, dayRange, minFrp, linkKm, minCluster: min } },
            screened: world ? "world" : area,
            sources: seen.sources,
            night: "acquired between 18:00 and 06:00 local solar time",
            area,
            settlement: { ...town, withinKm: townKm, minPopulation: minPop, source: "GeoNames cities1000 (geonames.org, CC BY 4.0), retrieved 2026-12-22" },
            industry: at?.industry ?? { available: false, reason: "the map could not be asked", radiusKm: industryKm, found: [] },
            place: { bbox: place, padKm: num(p.padKm, 25) },
            // The same call (`fire_history`) with this query returns these years again.
            history: { source: history.source, query: history.query, days: history.days, years: history.years.map((y) => [y.year, y.peak, y.peakDay]), yearFields: ["year", "peak", "lastDayOfPeak"] },
            volcanoMask: { radiusKm: volcanoKm, riftKm: rift.km, riftSince: rift.since, source: GVP_SOURCE, excluded: c.hits.length - fire.length },
            flareRegistry: registry,
            detectionFields: ["longitude", "latitude", "frpMw", "utc"],
            detections: fire,
          },
        },
        summary:
          `${fire.length} detections with fire radiative power of ${minFrp} MW or more (strongest ${maxFrp} MW) by ${sensor} at its night overpass, ${span(date, latest)}, within ${c.spanKm} km of each other around ${where}; ${town.detectionsNear} of them within ${townKm} km of the built-up area of ${town.name} (${town.population.toLocaleString("en-US")} people). ` +
          cap(record.words),
        values: { detections: fire.length, maxFrp, spanKm: c.spanKm, lat: round(c.lat, 2), lon: round(c.lon, 2), detectionsAtSettlement: town.detectionsNear, settlementPopulation: town.population, ...record.values },
      };
      return {
        title: `Fire burning through the night at ${placed}: ${fire.length} strong detections`.slice(0, 200),
        summary: `${fire.length} ${sensor} detections of ${minFrp} MW or more at the night overpass within ${dayRange} days, ${c.spanKm} km across, ${town.detectionsNear} of them at ${town.name}: ${record.words} Awaiting a second look within 5 km, at least 6 hours apart.`,
        observedAt: dayStart(latest),
        evidence: [evidence],
        values: evidence.values!,
        geometry: { type: "Point", coordinates: pin(fire) },
        bbox: fireBox,
        place: placed.slice(0, 120),
      };
    }
    return quiet(why);
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    const p = { ...extremeFire.defaults, ...ctx.params };
    const trigger = (candidate.evidence[0]?.method.params as { detections?: NightHit[] } | undefined)?.detections;
    if (!trigger?.length) throw new Error("the case stores no detections to confirm");
    const minFrp = num(p.confirmMinFrp, 0);
    const km = num(p.confirmKm, 5);
    const need = num(p.confirmDetections, 3);
    const confirmDays = num(p.confirmDays, 3);
    const first = String(p.source);
    const lastDay = candidate.observedAt.slice(0, 10);
    const apart = num(p.revisitHours, 6);
    const passes = new Set(trigger.map((d) => d[3]));
    /** The first detection nearest to `d` among those made at least `apart` hours before or after it: the same ground at another time. */
    const witness = (d: NightHit): { km: number; hours: number } | null => {
      let best: { km: number; hours: number } | null = null;
      for (const x of trigger) {
        const hours = Math.abs(Date.parse(d[3]) - Date.parse(x[3])) / 3_600_000;
        const far = kmApart(d, x);
        if (hours >= apart && far <= km && (!best || far < best.km)) best = { km: far, hours };
      }
      return best;
    };
    const bbox = round4(ringBBox(extent(trigger), km));
    const strength = minFrp > 0 ? `of ${minFrp} MW or more` : "of any strength";

    // As fires_in_protected: another satellite, else the same one on another pass, from `confirmDays` before the
    // first detections' days to `confirmDays` after. The first detections never confirm themselves.
    const date = addDays(lastDay, 1 - num(p.dayRange, 2));
    const before = addDays(date, -confirmDays);
    const tries = [...(p.confirmSources as string[]).filter((platform) => platform !== first).map((platform) => ({ platform, independence: "sensor" as const })), { platform: first, independence: "revisit" as const }];
    const checked: string[] = [];
    for (const t of tries) {
      const dayRange = Math.round((Date.parse(addDays(lastDay, confirmDays)) - Date.parse(date)) / 86_400_000) + 1;
      // Two requests: FIRMS serves at most five days at a time.
      const parts = [await detections(ctx, { platform: t.platform, bbox, date: before, dayRange: confirmDays, minFrp }), await detections(ctx, { platform: t.platform, bbox, date, dayRange, minFrp })];
      const got = { hits: parts.flatMap((x) => x.hits), sources: parts.flatMap((x) => x.sources) };
      if (got.sources.length) checked.push(`${PLATFORM_LABEL[t.platform] ?? t.platform}${t.independence === "revisit" ? " on other passes" : ""}`);
      const hits = got.hits.filter((d) => !(t.platform === first && passes.has(d[3])) && witness(d) && !nearVolcano(d, num(p.volcanoKm, 10), { km: num(p.riftKm, 50), since: num(p.riftSince, 2000) }));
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
          href: firmsMap(before, addDays(lastDay, confirmDays), bbox),
          method: {
            name: "extreme_fire.confirm",
            version: "1.0",
            params: {
              platform: t.platform,
              query: { sources: got.sources, bbox, date: before, dayRange: confirmDays + dayRange, minFrp },
              withinKm: km,
              minHoursApart: apart,
              detectionFields: ["longitude", "latitude", "frpMw", "utc"],
              detections: hits,
            },
          },
          summary:
            `${hits.length} detections ${strength} by ${label}, ${span(times[0]!.slice(0, 10), times[times.length - 1]!.slice(0, 10))}, each within ${km} km of a first detection made at least ${apart} hours earlier or later` +
            ` (median ${values.medianKm} km, farthest ${values.maxKm} km; closest in time ${values.hoursApart} h).`,
          values,
        },
      };
    }
    ctx.note?.(
      `A fire of ${candidate.values.detections} strong night detections, but no second look: no other overpass at least ${apart} hours earlier or later recorded ${need} or more heat detections within ${km} km of them, ` +
        `from ${confirmDays} days before to ${confirmDays} days after. Checked: ${checked.join(", ") || "no satellite had data"}.`,
    );
    return null;
  },
});

/**
 * Is this count unusual for the area? It must be higher than the yearly peak (the most within as many days) of
 * all but `higherYearsAllowed` of the earlier years. An area with no strong night fire in any earlier year passes:
 * the floors on count and extent carry that case. Returns the verdict, the words that state it with its numbers
 * (the end of a sentence), and the numbers for the evidence.
 */
export function judgeRecord(count: number, h: FireHistory, p: Record<string, unknown>): { pass: boolean; words: string; values: Record<string, number> } {
  const allowed = num(p.higherYearsAllowed, 0);
  const minYears = num(p.minHistoryYears, 5);
  const years = [...h.years].sort((a, b) => b.peak - a.peak || b.year - a.year);
  const n = years.length;
  if (n < minYears) return { pass: false, words: `the record of earlier years is too short to call it unusual: ${n} years, and ${minYears} are needed.`, values: { earlierYears: n } };
  const from = Math.min(...years.map((y) => y.year));
  const record = `${n} earlier years on record (${from} to ${Math.max(...years.map((y) => y.year))})`;
  const top = years[0]!;
  const higher = years.filter((y) => y.peak >= count);
  const bar = years[Math.min(allowed, n - 1)]!.peak;
  const values = { earlierYears: n, earlierYearsFrom: from, earlierYearsHigher: higher.length, earlierYearsPeak: top.peak, earlierYearsPeakYear: top.year };
  if (higher.length > allowed) {
    const named = higher.slice(0, 3).map((y) => `${y.peak} in ${y.year}`).join(", ");
    return { pass: false, values, words: `not unusual for this area: ${higher.length} of the ${record} had as many or more at night within ${h.days} days (${named}${higher.length > 3 ? ", …" : ""}). A case needs more than ${bar}.` };
  }
  if (top.peak === 0) return { pass: true, values, words: `none of the ${record} had any strong night fire in the same area.` };
  return {
    pass: true,
    values,
    words: higher.length === 0 ? `more than in any ${h.days} days of the ${record} in the same area, when the most was ${top.peak} (${top.year}).` : `more than in any ${h.days} days of all but ${higher.length} of the ${record} in the same area: only ${higher.map((y) => `${y.year} reached ${y.peak}`).join(" and ")}.`,
  };
}

/** The fire's own extent and `padKm` around it, snapped outward to a 0.1° grid: the area whose record it is compared with. */
export function placeBox(hits: readonly NightHit[], padKm: number): BBox {
  const [w, s, e, n] = ringBBox(extent(hits), padKm);
  const out = (v: number, up: boolean) => (up ? Math.ceil(v * 10 - 1e-9) : Math.floor(v * 10 + 1e-9)) / 10;
  return [Math.max(-180, out(w, false)), Math.max(-90, out(s, false)), Math.min(180, out(e, true)), Math.min(90, out(n, true))];
}

function extent(hits: readonly NightHit[]): BBox {
  const lons = hits.map((d) => d[0]);
  const lats = hits.map((d) => d[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

/** Detections of one satellite at or above `minFrp`, any time of day, for exact days. */
async function detections(ctx: RuleContext, q: { platform: string; bbox: BBox; date: string; dayRange: number; minFrp: number }) {
  const r = (await ctx.call("fires_in", { bbox: q.bbox, source: q.platform, date: q.date, dayRange: q.dayRange })) as { fires: FireDetection[]; sources?: { source: string; date: string; dayRange: number }[] };
  const hits = r.fires.filter((f) => (f.frp ?? 0) >= q.minFrp).map((f): NightHit => {
    const t = (f.acqTime ?? "0").padStart(4, "0");
    return [f.lon, f.lat, f.frp ?? 0, `${f.acqDate}T${t.slice(0, 2)}:${t.slice(2)}Z`];
  });
  return { hits, sources: r.sources ?? [{ source: q.platform, date: q.date, dayRange: q.dayRange }] };
}

// One world request serves every tile of a sweep: the kernel hands every pair of a sweep the same
// underlying call function (`base`), which scopes this memo to one sweep (and to one test).
const shared = new WeakMap<ToolCall, Map<string, Promise<unknown>>>();
function sharedCall(call: ToolCall, tool: string, args: Record<string, unknown>): Promise<unknown> {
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

/** Volcanic heat: within `km` of a volcano that has erupted since 1900, or within `rift.km` of one that has erupted since `rift.since` (lava from a rift zone comes out far from the summit). */
const nearVolcano = (d: NightHit, km: number, rift: { km: number; since: number }) =>
  ACTIVE_VOLCANOES.some(([, lat, lon, last]) => Math.abs(lat - d[1]) < 1 && kmApart(d, [lon, lat]) <= (last >= rift.since ? Math.max(km, rift.km) : km));

/** The detection nearest the middle of the fire, rounded to about 1 km. */
function pin(ds: readonly NightHit[]): [number, number] {
  const mid = [ds.reduce((a, d) => a + d[0], 0) / ds.length, ds.reduce((a, d) => a + d[1], 0) / ds.length] as const;
  const d = [...ds].sort((a, b) => kmApart(a, mid) - kmApart(b, mid))[0]!;
  return [round(d[0], 2), round(d[1], 2)];
}

const cap = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const span = (from: string, to: string) => (from === to ? from : `${from} to ${to}`);
const slug = (platform: string) => platform.toLowerCase().replace(/_/g, "-");
const round4 = (b: BBox) => b.map((v) => Math.round(v * 1e4) / 1e4) as BBox;
/** NASA's own fire map for these days, centred on the fire (no key needed). */
const firmsMap = (from: string, to: string, [w, s, e, n]: BBox) => `https://firms.modaps.eosdis.nasa.gov/map/#d:${from}..${to};@${round((w + e) / 2, 1)},${round((s + n) / 2, 1)},10.0z`;

function round(v: number, dec: number): number {
  const f = 10 ** dec;
  return Math.round(v * f) / f;
}
