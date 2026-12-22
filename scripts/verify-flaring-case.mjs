#!/usr/bin/env node
// Re-do the headline numbers of a gas-flaring case from its public JSON alone. No key, no install:
//
//   node scripts/verify-flaring-case.mjs https://<site>/api/ledger/<case id>.json
//   node scripts/verify-flaring-case.mjs case.json [2024_flare_summary_v20250730_j01.kml]
//
// Checks (1) nights lit, strongest reading, detections and position against the stored satellite
// detections, (2) that the matched registry record passes the published test (typed, > 0 BCM, flame
// temperature, within 1 km). With the registry file (download it from the signal's `href`) also
// (3) its SHA-256 and the record in it. To go one step further back, repeat the FIRMS query stored
// in evidence[0].method.params.query with your own free map key.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [src, kml] = process.argv.slice(2);
if (!src) {
  console.error("usage: verify-flaring-case.mjs <case.json | URL> [registry.kml]");
  process.exit(2);
}
const body = JSON.parse(/^https?:/.test(src) ? await (await fetch(src)).text() : readFileSync(src, "utf8"));
const f = body.finding ?? body;
let bad = 0;
const check = (what, said, found) => {
  const ok = JSON.stringify(said) === JSON.stringify(found);
  if (!ok) bad++;
  console.log(`${ok ? "✓" : "✗"} ${what}: the case says ${JSON.stringify(said)}, recomputed ${JSON.stringify(found)}`);
};
const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

const e = f.evidence[0];
const hits = e.method.params?.detections;
if (f.rule.name !== "flaring" || !hits?.length) {
  console.error(`${f.rule.name}@${f.rule.version}: not a flaring case with stored detections (rule version 2.0 or later)`);
  process.exit(2);
}
// Columns: lat, lon, UTC time, radiant power (MW), brightness (K), FIRMS source. A night belongs to
// the local solar evening it began on: UTC + lon/15 h, minus 12 h.
const night = ([, lon, t]) => new Date(Date.parse(t) + (lon / 15 - 12) * 3_600_000).toISOString().slice(0, 10);
check("nights lit", e.values.maxNights, new Set(hits.map(night)).size);
check("strongest reading (MW)", e.values.maxFrp, round(Math.max(...hits.map((h) => h[3])), 2));
check("detections", e.values.detections, hits.length);
check("position", [e.values.lat, e.values.lon], [round(mean(hits.map((h) => h[0])), 4), round(mean(hits.map((h) => h[1])), 4)]);
check("nights in the title", true, f.title.includes(`${e.values.maxNights} of ${e.values.windowDays} nights`));

const sig = f.confirmed?.signal;
const rec = sig?.source === "eog-vnf-annual" ? sig.method.params.record : null;
if (rec) {
  const dLon = (rec.lon - e.values.lon) * 111.32 * Math.cos((((rec.lat + e.values.lat) / 2) * Math.PI) / 180);
  check(`distance to ${rec.id} (km)`, rec.km, round(Math.hypot((rec.lat - e.values.lat) * 110.57, dLon), 2));
  const { withinKm, minTempK } = sig.method.params.accept;
  check("record is a flare", true, rec.type !== "unknown" && rec.bcm > 0 && rec.tempK >= minTempK && rec.km <= withinKm);
  if (kml) {
    const bytes = readFileSync(kml);
    check("registry file SHA-256", sig.digest, createHash("sha256").update(bytes).digest("hex"));
    const mark = bytes.toString("utf8").split("<Placemark>").find((p) => p.includes(`<name>${rec.id}</name>`));
    check("record is in the registry file, with that volume", true, Boolean(mark) && Number(/BCM_total=(-?[\d.]+(?:e[-+]?\d+)?)/i.exec(mark)?.[1]) === rec.bcm);
  } else console.log(`· registry file not given: ${sig.href} (SHA-256 ${sig.digest})`);
}
process.exit(bad ? 1 : 0);
