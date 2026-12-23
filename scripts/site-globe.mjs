#!/usr/bin/env node
// One-off, dev-only (like site-icons.mjs): the two still pictures of the Earth the public site ships,
// so its first paint needs no map code and no third party. Source: NASA Blue Marble, shaded relief and
// bathymetry, via GIBS (public domain).
//
//   globe.webp 900×900   the landing's first paint: the Earth from above GLOBE_CENTER (src/watch/site-render.ts)
//   earth.webp 1440×720  the cases index: the whole world, equirectangular
//
// Usage: node scripts/site-globe.mjs   (needs the repo's own Playwright browser)

import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const PUB = new URL("../web/site/public/", import.meta.url).pathname;
const src = readFileSync(new URL("../src/watch/site-render.ts", import.meta.url), "utf8");
const [lon0, lat0] = /GLOBE_CENTER = \[(-?\d+), (-?\d+)\]/.exec(src).slice(1).map(Number);
const eye = Number(/GLOBE_DISTANCE = ([\d.]+)/.exec(src)[1]); // the eye's distance from the Earth's centre, in radii
const SRC = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=BlueMarble_ShadedRelief_Bathymetry&STYLES=&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=4096&HEIGHT=2048&FORMAT=image/jpeg";

const res = await fetch(SRC);
if (!res.ok) throw new Error(`GIBS answered ${res.status}`);
const jpeg = `data:image/jpeg;base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
const browser = await chromium.launch();
const page = await browser.newPage();
const [globe, earth] = await page.evaluate(
  async ({ jpeg, lon0, lat0, eye }) => {
    const img = new Image();
    img.src = jpeg;
    await img.decode();
    const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
    const full = canvas(img.width, img.height);
    const fx = full.getContext("2d");
    fx.drawImage(img, 0, 0);
    const s = fx.getImageData(0, 0, img.width, img.height).data;
    const N = 900;
    const big = canvas(N * 2, N * 2); // drawn at twice the size, scaled down: a smooth edge
    const bx = big.getContext("2d");
    const out = bx.createImageData(N * 2, N * 2);
    const rad = Math.PI / 180;
    const [l0, p0] = [lon0 * rad, lat0 * rad];
    for (let j = 0; j < N * 2; j++)
      for (let i = 0; i < N * 2; i++) {
        // The picture's edge is the globe's edge as seen from `eye` radii away: follow the line of
        // sight through this pixel to where it meets the sphere (the live map's view, not one from infinity).
        const sx = (i + 0.5) / N - 1;
        const sy = 1 - (j + 0.5) / N;
        const rho = Math.hypot(sx, sy);
        if (rho >= 1) continue;
        const g = Math.atan(rho / Math.sqrt(eye * eye - 1));
        const t = eye * Math.cos(g) - Math.sqrt(1 - (eye * Math.sin(g)) ** 2);
        const [x, y] = rho ? [(t * Math.sin(g) * sx) / rho, (t * Math.sin(g) * sy) / rho] : [0, 0];
        const z = eye - t * Math.cos(g);
        const lat = Math.asin(y * Math.cos(p0) + z * Math.sin(p0));
        const lon = l0 + Math.atan2(x, z * Math.cos(p0) - y * Math.sin(p0));
        const u = Math.floor((((lon / rad + 540) % 360) / 360) * img.width) % img.width;
        const v = Math.min(img.height - 1, Math.floor(((90 - lat / rad) / 180) * img.height));
        const a = (v * img.width + u) * 4;
        const b = (j * N * 2 + i) * 4;
        const shade = 0.55 + 0.45 * Math.sqrt(Math.max(0, (z - 1 / eye) / (1 - 1 / eye))); // darker toward the limb, so it reads as a ball
        for (let k = 0; k < 3; k++) out.data[b + k] = s[a + k] * shade;
        out.data[b + 3] = 255;
      }
    bx.putImageData(out, 0, 0);
    const scaled = (from, w, h) => {
      const c = canvas(w, h);
      const x = c.getContext("2d");
      x.imageSmoothingQuality = "high";
      x.drawImage(from, 0, 0, w, h);
      return c.toDataURL("image/webp", 0.72);
    };
    return [scaled(big, N, N), scaled(full, 1440, 720)];
  },
  { jpeg, lon0, lat0, eye },
);
await browser.close();
for (const [name, url] of [["globe.webp", globe], ["earth.webp", earth]]) {
  const buf = Buffer.from(url.split(",")[1], "base64");
  writeFileSync(`${PUB}${name}`, buf);
  console.log(`${name} ${(buf.length / 1024).toFixed(0)} kB`);
}
