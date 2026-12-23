#!/usr/bin/env node
// Rebuilds web/src/layers/countries.ts: the country names the globe shows when zoomed far out.
// They are read once from the same OpenFreeMap tiles the map uses further in (OpenStreetMap data), so
// the first view needs no vector tiles at all (about 5 MB on a desktop screen).
//   node scripts/country-labels.mjs <exported site dir>      (needs the network and the repo's Playwright)

import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const dir = process.argv[2];
if (!dir || !existsSync(join(dir, "index.html"))) throw new Error("usage: node scripts/country-labels.mjs <exported site dir>");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  let p = join(dir, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, "index.html");
  if (!existsSync(p)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" }).end(readFileSync(p));
}).listen(0);

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(`http://127.0.0.1:${server.address().port}/#map:v=1&c=0,0&z=4`);
await page.waitForFunction(() => document.querySelector(".xp")?.xpMap?.getLayer("bm-country"), null, { timeout: 90_000 });
// Tile zoom 1, 2, 3 in turn: a country is listed with the first zoom whose tiles carry it.
const found = await page.evaluate(async () => {
  const map = document.querySelector(".xp").xpMap;
  const src = map.getLayer("bm-country").source;
  const out = {};
  // A layer that is drawn at every zoom, so the tiles are loaded while we look.
  map.addLayer({ id: "probe", type: "circle", source: src, "source-layer": "place", filter: ["==", ["get", "class"], "country"], paint: { "circle-opacity": 0 } });
  for (const z of [1, 2, 3]) {
    for (const lat of [-55, 0, 55])
      for (let lon = -180; lon < 180; lon += 45) {
        map.jumpTo({ center: [lon, lat], zoom: z + 0.3 });
        await new Promise((done) => map.once("idle", done));
        for (const f of map.querySourceFeatures(src, { sourceLayer: "place", filter: ["==", ["get", "class"], "country"] })) {
          const name = f.properties["name:en"] ?? f.properties["name:latin"] ?? f.properties.name;
          const [x, y] = f.geometry.type === "MultiPoint" ? f.geometry.coordinates[0] : f.geometry.coordinates; // a point on the date line comes twice
          if (name && !out[name]) out[name] = [name, Math.round(x * 100) / 100, Math.round(y * 100) / 100, f.properties.rank ?? 9, z];
        }
      }
  }
  return Object.values(out);
});
await browser.close();
server.close();
if (found.length < 50) throw new Error(`only ${found.length} countries found: the tiles did not load`);
found.sort((a, b) => a[4] - b[4] || a[3] - b[3] || a[0].localeCompare(b[0]));
const file = fileURLToPath(new URL("../web/src/layers/countries.ts", import.meta.url));
writeFileSync(
  file,
  `// Country names for the far-out globe: [name, longitude, latitude, rank, first tile zoom that carries it].
// Written by scripts/country-labels.mjs from OpenFreeMap tiles (OpenMapTiles schema, © OpenStreetMap
// contributors, ODbL) on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand: run the script.
export const COUNTRIES: readonly (readonly [string, number, number, number, number])[] = [
${found.map((c) => `  ${JSON.stringify(c)},`).join("\n")}
];
`,
);
console.log(`${found.length} countries → ${file}`);
