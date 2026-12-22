import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { monitorDays, openaqUrl, wsvLevel } from "../clients/monitors.js";
import { SEASONAL_DATASETS, seasonalHistory } from "../clients/seasonal.js";
import { safe } from "../result.js";
import { isoDate } from "../util.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Register seasonal_history (recent days vs the same weeks of earlier years), air_monitors and river_level. */
export function registerSeasonalTools(server: McpServer): void {
  server.registerTool(
    "seasonal_history",
    {
      title: "Recent days vs the same weeks of earlier years",
      description:
        "Is this unusual for this place at this time of year? Returns the latest daily values of one dataset plus the " +
        "same calendar weeks of earlier years, and the exact URLs both came from. No key. Datasets: nsidc-sea-ice and " +
        "osisaf-sea-ice (pole), glofas-discharge and cams-pm25 (lat/lon, modelled), crw-sst, crw-sst-anomaly and oisst-sst (lat/lon, sea " +
        "surface), usgs-discharge (station, measured flow of a US river), cpc-tmax and cpc-precip (lat/lon on land, daily high and " +
        "rain from weather stations), era5-tmax and era5-precip (lat/lon, reanalysis).",
      inputSchema: {
        dataset: z.enum(SEASONAL_DATASETS),
        lat: z.number().min(-90).max(90).optional(),
        lon: z.number().min(-180).max(180).optional(),
        pole: z.enum(["north", "south"]).optional().describe("Sea ice only."),
        station: z.string().optional().describe("usgs-discharge only: the USGS site number."),
        end: date.optional().describe("Last recent day (default today; clamped to the data)."),
        recentDays: z.number().int().min(1).max(60).optional().describe("Default 10."),
        years: z.number().int().min(0).max(50).optional().describe("Earlier years to compare with (default 10; 0 = recent days only)."),
        halfDays: z.number().int().min(0).max(45).optional().describe("Days either side that count as the same time of year (default 15)."),
      },
    },
    async (a) => safe(() => seasonalHistory({ ...a, end: a.end ?? isoDate(0), recentDays: a.recentDays ?? 10, years: a.years ?? 10, halfDays: a.halfDays ?? 15 })),
  );

  server.registerTool(
    "air_monitors",
    {
      title: "Ground PM2.5 monitors (OpenAQ archive)",
      description:
        "Daily PM2.5 measured on the ground: the median of a few OpenAQ stations per local day, from OpenAQ's public " +
        "archive (no key, a few days behind). Use it to check a modelled value against instruments.",
      inputSchema: {
        stations: z.array(z.number().int().positive()).min(1).max(8).describe("OpenAQ location ids."),
        from: date,
        to: date,
      },
    },
    async ({ stations, from, to }) =>
      safe(async () => {
        if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 62) throw new Error("at most 62 days per call");
        return { source: "OpenAQ archive (public bucket openaq-data-archive)", unit: "µg/m³", stations, days: await monitorDays(stations, from, to), exampleUrl: openaqUrl(stations[0]!, to) };
      }),
  );

  server.registerTool(
    "river_level",
    {
      title: "River level at a German federal gauge (Pegelonline)",
      description: "Current measured water level at a WSV Pegelonline station, no key, with the operator's own low/normal/high rating against mean low and mean high water.",
      inputSchema: { station: z.string().describe("Station short name, e.g. DUISBURG-RUHRORT.") },
    },
    async ({ station }) => safe(async () => ({ source: "WSV Pegelonline", ...(await wsvLevel(station)) })),
  );
}
