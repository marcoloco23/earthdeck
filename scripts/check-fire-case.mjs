#!/usr/bin/env node
// Check a fires_in_protected case (rule 2.0 or 3.0) from its JSON alone. No dependencies.
//
//   node scripts/check-fire-case.mjs <case.json | https://…/api/ledger/<id>.json>
//     recomputes the headline numbers from the detections stored in the case (no network, no key)
//   FIRMS_MAP_KEY=… node scripts/check-fire-case.mjs <case> --refetch
//     also asks NASA FIRMS and the WDPA boundary service again and compares
//     (free key: https://firms.modaps.eosdis.nasa.gov/api/map_key/); with GFW_API_KEY set, the
//     earlier years of a 3.0 case are fetched again from Global Forest Watch too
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
if (first.values.earlierYears !== undefined) {
  // Rule 3.0: the boundary's own record, [year, most within `days` days, last day of that run].
  const years = p.history.years;
  check("earlier years on record", first.values.earlierYears, years.length);
  check(`earlier years with as many or more within ${p.history.days} days`, first.values.earlierYearsHigher, years.filter((y) => y[1] >= p.detections.length).length);
  check("most in any earlier year", first.values.earlierYearsPeak, Math.max(...years.map((y) => y[1])));
}
// Rule 3.0: the first detection nearest to `d` among those made at least `minHours` earlier or later.
const witness = (d, minHours, withinKm) => p.detections.map((t) => ({ km: km(d, t), hours: Math.abs(Date.parse(d[3]) - Date.parse(t[3])) / 3_600_000 })).filter((x) => x.hours >= minHours && x.km <= withinKm).sort((a, b) => a.km - b.km)[0];
if (signal) {
  const s = signal.method.params;
  // On Indigenous land coordinates are stored to 0.01° (~1 km): allow for the rounding.
  const slack = p.coordinatesRoundedDeg ? 1.6 : 0.05;
  check("second-signal detections", signal.values.detections, s.detections.length);
  if (s.minHoursApart === undefined) check(`farthest of them from a first one (km, limit ${s.withinKm})`, signal.values.maxKm, max(s.detections.map(nearest)), Math.abs(signal.values.maxKm - Math.max(...s.detections.map(nearest))) <= slack && signal.values.maxKm <= s.withinKm);
  else {
    const w = s.detections.map((d) => witness(d, s.minHoursApart, s.withinKm + slack));
    const ok = w.every(Boolean);
    check(`each within ${s.withinKm} km of a first one made at least ${s.minHoursApart} h earlier or later: farthest (km)`, signal.values.maxKm, ok ? max(w.map((x) => x.km)) : NaN, ok && Math.abs(signal.values.maxKm - Math.max(...w.map((x) => x.km))) <= slack);
    check("closest of those in time (hours)", signal.values.hoursApart, ok ? Math.round(Math.min(...w.map((x) => x.hours)) * 10) / 10 : NaN, ok && Math.abs(signal.values.hoursApart - Math.min(...w.map((x) => x.hours))) <= 0.051);
  }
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
    const near = (await hot(sp.query)).filter((d) => nearest(d) <= sp.withinKm && Date.parse(d[3]) >= from && (sp.minHoursApart === undefined || (witness(d, sp.minHoursApart, sp.withinKm) && !(sp.platform === first.method.params.query.sources[0]?.source.replace(/_(NRT|SP)$/, "") && p.detections.some((t) => t[3] === d[3])))));
    check("second-signal detections", signal.values.detections, near.length, near.length >= signal.values.detections);
  }
  // The earlier years (rule 3.0), from Global Forest Watch's copy of the VIIRS archive (free key: GFW_API_KEY).
  const h = p.history;
  if (h && process.env.GFW_API_KEY) {
    const q = h.query;
    const [bw, bs, be, bn] = q.bbox;
    const body = { sql: `SELECT longitude, latitude, alert__date FROM results WHERE alert__date >= '${q.from}' AND alert__date <= '${q.to}' AND "frp__MW" >= ${q.minFrp}`, geometry: { type: "Polygon", coordinates: [[[bw, bs], [be, bs], [be, bn], [bw, bn], [bw, bs]]] } };
    const res = await fetch(`https://data-api.globalforestwatch.org/dataset/${q.dataset}/latest/query/json`, { method: "POST", headers: { "x-api-key": process.env.GFW_API_KEY, origin: "localhost", "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Global Forest Watch (${res.status})`);
    const perDay = new Map();
    for (const r of (await res.json()).data) {
      const d = [Number(r.longitude), Number(r.latitude)];
      if ((q.exclude ?? []).some((c) => km(d, c) <= c[2]) || !inside(d)) continue;
      const day = String(r.alert__date).slice(0, 10);
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
    const shift = (day, k) => new Date(Date.parse(`${day}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
    for (const [year, peak] of h.years) {
      let found = 0;
      for (const day of perDay.keys()) for (let k = 0; k < h.days; k++) {
        const end = shift(day, k);
        if (Number(end.slice(0, 4)) !== year) continue;
        let sum = 0;
        for (let j = 0; j < h.days; j++) sum += perDay.get(shift(end, -j)) ?? 0;
        found = Math.max(found, sum);
      }
      if (found !== peak) check(`most within ${h.days} days in ${year}`, peak, found);
    }
    console.log(`  (${h.years.length} earlier years fetched again; only those that differ are listed)`);
  }
}
process.exit(bad ? 1 : 0);
