#!/usr/bin/env node
// Check a fires_in_protected case (rule 2.0+) from its JSON alone. No dependencies.
//
//   node scripts/check-fire-case.mjs <case.json | https://…/api/ledger/<id>.json>
//     recomputes the headline numbers from the detections stored in the case (no network, no key)
//   FIRMS_MAP_KEY=… node scripts/check-fire-case.mjs <case> --refetch
//     also asks NASA FIRMS and the WDPA boundary service again and compares
//     (free key: https://firms.modaps.eosdis.nasa.gov/api/map_key/)
//
// Exit code 1 when a stored number cannot be reproduced from the stored detections, or when a
// fresh fetch finds fewer detections than the case claims (more is normal: late data arrives).

import { readFileSync } from "node:fs";

const [src, flag] = process.argv.slice(2);
if (!src) {
  console.error("usage: node scripts/check-fire-case.mjs <case.json | url> [--refetch]");
  process.exit(2);
}
const json = JSON.parse(/^https?:/.test(src) ? await (await fetch(src)).text() : readFileSync(src, "utf8"));
const f = json.finding ?? json;
const first = f.evidence[0];
const signal = f.confirmed?.signal;
const p = first.method.params;
if (!p?.detections || !p.boundary) {
  console.error("this case stores no detections (opened before rule version 2.0) — it cannot be recomputed");
  process.exit(1);
}

let bad = 0;
const check = (what, stated, found, ok = Math.abs(stated - found) <= 0.051) => {
  if (!ok) bad++;
  console.log(`${ok ? "✓" : "✗"} ${what}: stated ${stated}, found ${found}`);
};
const rad = Math.PI / 180;
const km = (a, b) => 6371.0088 * Math.hypot((a[1] - b[1]) * rad, (a[0] - b[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad));
const nearest = (d) => Math.min(...p.detections.map((t) => km(d, t)));
const max = (xs) => Math.round(Math.max(...xs) * 10) / 10;

console.log(`${f.title}\n— from the stored detections`);
check("detections inside the boundary", first.values.detections, p.detections.length);
check("strongest (MW)", first.values.maxFrp, max(p.detections.map((d) => d[2])));
if (first.values.densityRatio !== undefined) {
  const ratio = p.detections.length / p.boundary.areaInWatchBoxKm2 / (p.surroundings.detections / p.surroundings.areaKm2);
  check("density compared with the surroundings", first.values.densityRatio, Math.round(ratio * 100) / 100, Math.abs(ratio / first.values.densityRatio - 1) < 0.01);
}
if (signal) {
  const s = signal.method.params;
  // On Indigenous land coordinates are stored to 0.01° (~1 km): allow for the rounding.
  const slack = p.coordinatesRoundedDeg ? 1.6 : 0.05;
  check("second-signal detections", signal.values.detections, s.detections.length);
  check(`farthest of them from a first one (km, limit ${s.withinKm})`, signal.values.maxKm, max(s.detections.map(nearest)), Math.abs(signal.values.maxKm - Math.max(...s.detections.map(nearest))) <= slack && signal.values.maxKm <= s.withinKm);
}

if (flag === "--refetch") {
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) throw new Error("--refetch needs FIRMS_MAP_KEY");
  console.log("— fetched again");
  const rows = async (source, q, bbox) => {
    const res = await fetch(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/${source}/${bbox.join(",")}/${q.dayRange}/${q.date}`);
    const [head, ...lines] = (await res.text()).trim().split(/\r?\n/);
    const col = head.split(",");
    if (!col.includes("latitude")) throw new Error(`FIRMS (${res.status}): ${head.slice(0, 120)}`);
    return lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [col[i], v])));
  };
  const u = new URLSearchParams({ where: `site_id=${p.boundary.wdpaId}`, outFields: "site_id", outSR: "4326", maxAllowableOffset: String(p.boundary.generalisedDeg), f: "geojson" });
  const park = await (await fetch(`${p.boundary.service}/query?${u}`)).json();
  const polygons = park.features.flatMap((x) => (x.geometry.type === "Polygon" ? [x.geometry.coordinates] : x.geometry.coordinates));
  const inRing = ([x, y], r) => r.reduce((c, [xi, yi], i) => { const [xj, yj] = r[(i || r.length) - 1]; return yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi ? !c : c; }, false);
  const inside = (d) => polygons.some(([o, ...holes]) => inRing(d, o) && !holes.some((h) => inRing(d, h)));
  const hot = async (query) => {
    const out = [];
    for (const q of query.sources) {
      let got = await rows(q.source, q, query.bbox);
      // After two or three months NASA moves days from the live feed to the reprocessed archive.
      if (!got.length && q.source.endsWith("_NRT")) got = await rows(q.source.replace("_NRT", "_SP"), q, query.bbox);
      out.push(...got);
    }
    return out.filter((r) => Number(r.frp) >= query.minFrp).map((r) => [Number(r.longitude), Number(r.latitude), Number(r.frp), `${r.acq_date}T${r.acq_time.padStart(4, "0").replace(/(..)$/, ":$1")}Z`]).filter(inside);
  };
  const [w, s, e, n] = p.watchBox;
  const again = (await hot(p.query)).filter((d) => d[0] >= w && d[0] <= e && d[1] >= s && d[1] <= n);
  check("detections inside the boundary", first.values.detections, again.length, again.length >= first.values.detections);
  if (signal) {
    const sp = signal.method.params;
    const from = sp.minHoursAfterLastTrigger === undefined ? -Infinity : Math.max(...p.detections.map((d) => Date.parse(d[3]))) + sp.minHoursAfterLastTrigger * 3_600_000;
    const near = (await hot(sp.query)).filter((d) => nearest(d) <= sp.withinKm && Date.parse(d[3]) >= from);
    check("second-signal detections", signal.values.detections, near.length, near.length >= signal.values.detections);
  }
}
process.exit(bad ? 1 : 0);
