import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { areaAt, areaLabel, geocode } from "../clients/geo.js";
import { industrialHeatNear } from "../clients/industry.js";
import { safe } from "../result.js";

/** Register the geocoding helpers. geo_resolve, place_at (OSM Nominatim + Overpass, no key). */
export function registerGeoTools(server: McpServer): void {
  server.registerTool(
    "geo_resolve",
    {
      title: "Resolve a place name to a bounding box",
      description:
        "Turn a place name (e.g. 'Manaus, Brazil' or 'Yosemite') into a bounding box and " +
        "center via OpenStreetMap, so you can pass it to the other tools instead of raw " +
        "coordinates. No API key.",
      inputSchema: {
        place: z.string().min(1).describe("A place name, address, or region."),
      },
    },
    async ({ place }) => safe(() => geocode(place)),
  );

  server.registerTool(
    "place_at",
    {
      title: "What administrative area is this point in, and is there hot industry nearby?",
      description:
        "Reverse of geo_resolve: the county/state/country a coordinate lies in (OpenStreetMap; never a " +
        "facility or operator name). With industryKm it also looks for mapped industry that makes steady " +
        "heat without being a gas flare (steel, cement, glass, smelters, coal power) and volcanoes within " +
        "that distance. label is null at sea. No API key.",
      inputSchema: {
        lat: z.number().min(-90).max(90),
        lon: z.number().min(-180).max(180),
        industryKm: z.number().min(0.1).max(10).optional().describe("Also search this radius for hot industry (km)."),
      },
    },
    async ({ lat, lon, industryKm }) =>
      safe(async () => {
        const area = await areaAt(lat, lon);
        return {
          lat,
          lon,
          label: areaLabel(area),
          area,
          ...(industryKm ? { industry: await industrialHeatNear(lat, lon, industryKm) } : {}),
          credit: "© OpenStreetMap contributors, ODbL 1.0",
        };
      }),
  );
}
