import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { asOfCaveat, asOfDay } from "../clock.js";
import { GFW_FIRES_DATASET, GFW_FIRES_START, viirsHotDetections, viirsHotDetectionsTimed } from "../clients/gfw.js";
import { fires, firesOn, FIRMS_PLATFORMS, FIRMS_SOURCES, type FirmsPlatform } from "../clients/nasa.js";
import { clusterHits, isNightPass, nightHit } from "../clients/nightFires.js";
import { PLACES_SOURCE, settlementAt } from "../clients/places.js";
import { flareRegistry, matchRegistry } from "../clients/vnf.js";
import { pointsInAreas } from "../clients/wdpa.js";
import { firmsMapKey, gfwApiKey } from "../config.js";
import { pushCard } from "../dashboard/push.js";
import { OverviewError } from "../errors.js";
import { safe } from "../result.js";
import type { BBox } from "../types.js";
import { newId, nowIso } from "../util.js";

const MAX_CARD_FIRES = 1000; // cap markers shipped to the dashboard

/** Register fire tools. Phase 2: fires_in (NASA FIRMS, requires FIRMS_MAP_KEY). */
export function registerFireTools(server: McpServer): void {
  server.registerTool(
    "fires_in",
    {
      title: "Active fire detections (NASA FIRMS)",
      description:
        "Active fire / thermal-anomaly detections from NASA FIRMS within a bounding box, " +
        "near-real-time. Requires a free FIRMS_MAP_KEY. Returns detections with confidence, " +
        "brightness, and fire radiative power (FRP), and plots them on the dashboard.",
      inputSchema: {
        bbox: z
          .tuple([z.number(), z.number(), z.number(), z.number()])
          .describe("Bounding box [west, south, east, north] in degrees"),
        dayRange: z.number().int().min(1).max(5).optional().describe("Look back N days (default 1; FIRMS allows at most 5 — use `flaring` for longer windows)."),
        source: z
          .enum([...FIRMS_SOURCES, ...FIRMS_PLATFORMS])
          .optional()
          .describe("Sensor source (default VIIRS_SNPP_NRT). A bare satellite name (e.g. VIIRS_NOAA20; needs `date`) covers any age: archive or live feed, picked by date."),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Start date YYYY-MM-DD (default: most recent)."),
      },
    },
    async ({ bbox, dayRange, source, date }) =>
      safe(async () => {
        const key = firmsMapKey();
        if (!key) {
          throw new OverviewError(
            "FIRMS_MAP_KEY is not set. Get a free key at " +
              "https://firms.modaps.eosdis.nasa.gov/api/map_key/ and set FIRMS_MAP_KEY.",
          );
        }
        const box = bbox as BBox;
        const platform = FIRMS_PLATFORMS.find((p) => p === source) as FirmsPlatform | undefined;
        if (platform && !date) throw new OverviewError(`source ${platform} needs a start date`);
        const served = platform ? await firesOn(key, platform, box, date!, dayRange ?? 1) : null;
        const list = served ? served.fires : await fires(key, box, { dayRange, source, date });

        const pushed = await pushCard({
          id: newId(),
          type: "fires",
          ts: nowIso(),
          title: `${list.length} fire detection(s) · ${source ?? "VIIRS_SNPP_NRT"}`,
          bbox: box,
          payload: {
            source: source ?? "VIIRS_SNPP_NRT",
            total: list.length,
            fires: list.slice(0, MAX_CARD_FIRES).map((f) => ({
              lat: f.lat,
              lon: f.lon,
              confidence: f.confidence,
              brightness: f.brightness,
              frp: f.frp,
              acqDate: f.acqDate,
            })),
          },
        });

        return {
          count: list.length,
          dashboard: pushed ? "pushed" : "dashboard offline",
          source: source ?? "VIIRS_SNPP_NRT",
          ...(served ? { sources: served.sources } : {}),
          fires: list,
        };
      }),
  );

  // The watch stores these answers for weeks: a change in what is counted needs a new VERSION in watch/cache.ts.
  server.registerTool(
    "fire_history",
    {
      title: "A place's own fire record, year by year (VIIRS via Global Forest Watch)",
      description:
        "For each earlier year since 2012: the most strong heat detections (fire radiative power at or above `minFrp`) " +
        "in a box within any `days` consecutive days, and the year's total. With `wdpaId`, only those inside that protected area's legal boundary (WDPA); " +
        "with `night`, only those of the night overpass (about 01:30 local solar time). " +
        "One request to Global Forest Watch's copy of NASA's VIIRS archive (Suomi NPP, product VNP14IMGT). Requires GFW_API_KEY. " +
        "Use it to ask whether a fire is unusual for the place.",
      inputSchema: {
        bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).describe("Bounding box [west, south, east, north] in degrees"),
        wdpaId: z.string().regex(/^\d+$/).optional().describe("WDPA site id of a protected area, e.g. 58: count only detections inside its legal boundary. Omit to count the whole box."),
        throughYear: z.number().int().min(2012).max(2100).describe("Last calendar year to include (a complete, earlier year)."),
        days: z.number().int().min(1).max(5).optional().describe("Length of the run of days counted together (default 2)."),
        minFrp: z.number().min(0).optional().describe("Lowest fire radiative power counted, in megawatts (default 20)."),
        exclude: z
          .array(z.tuple([z.number(), z.number(), z.number()]))
          .max(50)
          .optional()
          .describe("Circles [lon, lat, km] to leave out, e.g. around active volcanoes."),
        night: z.boolean().optional().describe("Count only detections of the night overpass: acquired between 18:00 and 06:00 local solar time."),
      },
    },
    async ({ bbox, wdpaId, throughYear, days, minFrp, exclude, night }) =>
      safe(async () => {
        const key = gfwApiKey();
        if (!key) throw new OverviewError("GFW_API_KEY is not set: the fire record of earlier years comes from Global Forest Watch.");
        const box = bbox as BBox;
        const to = `${throughYear}-12-31`;
        const pinned = asOfDay();
        if (pinned && to > pinned) throw new OverviewError(`fire_history through ${throughYear} reaches past the simulated day ${pinned}`);
        asOfCaveat("gfw-viirs-fires", "earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.");
        const run = days ?? 2;
        const frp = minFrp ?? 20;
        const all = night ? (await viirsHotDetectionsTimed(key, box, GFW_FIRES_START, to, frp)).filter((d) => isNightPass(d[0], d[3])) : await viirsHotDetections(key, box, GFW_FIRES_START, to, frp);
        const rad = Math.PI / 180;
        const km = (a: readonly [number, number, ...unknown[]], b: readonly [number, number, ...unknown[]]) => 6371.0088 * Math.hypot((a[1] - b[1]) * rad, (a[0] - b[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad));
        const points = all.filter((d) => !(exclude ?? []).some((c) => km(d, c) <= c[2]));
        const found = wdpaId && points.length ? await pointsInAreas({ points: points.map((d) => [d[0], d[1]]), boxes: [], wdpaId }) : null;
        const perDay = new Map<string, number>();
        for (const i of wdpaId ? (found?.areas[0]?.inside ?? []) : points.keys()) perDay.set(points[i]![2], (perDay.get(points[i]![2]) ?? 0) + 1);
        return {
          source: "VIIRS on Suomi NPP (NASA VNP14IMGT), via Global Forest Watch",
          query: { dataset: GFW_FIRES_DATASET, bbox: box, from: GFW_FIRES_START, to, minFrp: frp, ...(exclude?.length ? { exclude } : {}), ...(night ? { night: true } : {}) },
          ...(wdpaId ? { boundary: { wdpaId, ...(found?.areas[0] ? { name: found.areas[0].name } : {}) } } : {}),
          days: run,
          years: yearlyPeaks(perDay, 2012, throughYear, run),
        };
      }),
  );

  server.registerTool(
    "night_fires",
    {
      title: "Strong fire at the night overpass, grouped into fires (NASA FIRMS)",
      description:
        "Heat detections of one VIIRS satellite acquired at its night overpass (18:00 to 06:00 local solar time, about 01:30) with fire radiative power " +
        "at or above `minFrp`, grouped into fires: detections within `linkKm` of another belong to the same group. Most burning dies down at night; a fire " +
        "still this strong then is burning through it. The box may be the whole world (one request per day of data). Requires a free FIRMS_MAP_KEY. " +
        "Returns each group of `minCluster` or more with its detections as [longitude, latitude, FRP in MW, time (UTC)].",
      inputSchema: {
        bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).describe("Bounding box [west, south, east, north] in degrees; [-180, -90, 180, 90] for the world."),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("First day, YYYY-MM-DD (UTC)."),
        dayRange: z.number().int().min(1).max(5).optional().describe("Days counted together (default 2)."),
        source: z.enum(FIRMS_PLATFORMS).optional().describe("Satellite (default VIIRS_NOAA20)."),
        minFrp: z.number().min(0).optional().describe("Lowest fire radiative power counted, in megawatts (default 20)."),
        linkKm: z.number().positive().max(50).optional().describe("Detections this close belong to one fire (default 5 km)."),
        minCluster: z.number().int().min(1).optional().describe("Smallest group returned (default 3)."),
        settlementKm: z.number().min(0).max(20).optional().describe("Also name the settlement each group is at: the most populous place with a detection within this many km of its built-up area (GeoNames places; the built-up area is a circle holding the population at 2,000 people per km²)."),
        minPopulation: z.number().int().min(1000).optional().describe("Smallest place that counts as a settlement (default and minimum 1,000)."),
        flareSites: z.boolean().optional().describe("Also say how many detections of each group lie at a registered gas flare or other steady industrial heat source (reads the flare registry, about 60 MB once)."),
      },
    },
    async ({ bbox, date, dayRange, source, minFrp, linkKm, minCluster, settlementKm, minPopulation, flareSites }) =>
      safe(async () => {
        const key = firmsMapKey();
        if (!key) throw new OverviewError("FIRMS_MAP_KEY is not set. Get a free key at https://firms.modaps.eosdis.nasa.gov/api/map_key/ and set FIRMS_MAP_KEY.");
        const box = bbox as BBox;
        const platform = source ?? "VIIRS_NOAA20";
        const frp = minFrp ?? 20;
        const served = await firesOn(key, platform, box, date, dayRange ?? 2);
        const night = served.fires.filter((f) => f.acqTime !== null && isNightPass(f.lon, f.acqTime));
        const strong = night.filter((f) => (f.frp ?? 0) >= frp).map(nightHit);
        const all = clusterHits(strong, linkKm ?? 5);
        const clusters = all.filter((c) => c.detections >= (minCluster ?? 3));
        // Best effort: without the registry the groups are returned as they are, and the answer says it was not read.
        let registry: { read: boolean; reason?: string } | undefined;
        let atSites: number[] | undefined;
        if (flareSites) {
          try {
            const reg = await flareRegistry();
            const latest = Math.max(...Object.keys(reg.annual).map(Number));
            atSites = clusters.map((c) => c.hits.filter((h) => matchRegistry(h[1], h[0], reg, Math.min(latest, Number(h[3].slice(0, 4)))).status !== "none").length);
            registry = { read: true };
          } catch (err) {
            registry = { read: false, reason: err instanceof Error ? err.message : String(err) };
          }
        }
        if (settlementKm !== undefined) asOfCaveat("geonames-places", "settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.");
        return {
          source: platform,
          sources: served.sources,
          query: { bbox: box, date, dayRange: dayRange ?? 2, minFrp: frp, linkKm: linkKm ?? 5, night: "18:00 to 06:00 local solar time" },
          counts: { detections: served.fires.length, night: night.length, strongNight: strong.length, groups: all.length },
          ...(registry ? { flareRegistry: registry } : {}),
          ...(settlementKm !== undefined ? { settlements: { source: PLACES_SOURCE, withinKm: settlementKm, minPopulation: minPopulation ?? 1000 } } : {}),
          detectionFields: ["longitude", "latitude", "frpMw", "utc"],
          clusters: clusters.map((c, i) => ({ lat: c.lat, lon: c.lon, detections: c.detections, maxFrp: c.maxFrp, spanKm: c.spanKm, first: c.first, last: c.last, ...(atSites ? { atFlareSites: atSites[i] } : {}), ...(settlementKm !== undefined ? { settlement: settlementAt(c.hits, settlementKm, minPopulation ?? 1000) } : {}), hits: c.hits })),
        };
      }),
  );
}

/** Per calendar year: the most detections within any `run` consecutive days ending in that year, and the year's total. */
export function yearlyPeaks(perDay: ReadonlyMap<string, number>, fromYear: number, throughYear: number, run: number): { year: number; peak: number; peakDay: string | null; detections: number }[] {
  const DAY = 86_400_000;
  const years = Array.from({ length: Math.max(0, throughYear - fromYear + 1) }, (_, i) => ({ year: fromYear + i, peak: 0, peakDay: null as string | null, detections: 0 }));
  for (const [day, n] of perDay) {
    const y = years[Number(day.slice(0, 4)) - fromYear];
    if (!y) continue;
    y.detections += n;
    // Every window that holds this day ends on it or on one of the `run - 1` days after.
    for (let k = 0; k < run; k++) {
      const end = new Date(Date.parse(`${day}T00:00:00Z`) + k * DAY).toISOString().slice(0, 10);
      const owner = years[Number(end.slice(0, 4)) - fromYear];
      if (!owner) continue;
      let sum = 0;
      for (let j = 0; j < run; j++) sum += perDay.get(new Date(Date.parse(`${end}T00:00:00Z`) - j * DAY).toISOString().slice(0, 10)) ?? 0;
      if (sum > owner.peak) [owner.peak, owner.peakDay] = [sum, end];
    }
  }
  return years;
}
