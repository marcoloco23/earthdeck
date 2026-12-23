// The 50 flaring cases that were public on 2026-12-22, put through flaring@2.0 and the real kernel
// in the order they were published, against the independent audit's verdict on each. Everything the
// network would say is recorded in the fixture: the headline cluster's nights and peak, every
// registry record within 3 km of it, and the area label of the point.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchRegistry, type FlareRegistry } from "../src/clients/vnf.js";
import { Ledger } from "../src/ledger/store.js";
import type { Finding } from "../src/ledger/schema.js";
import { Journal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { RULES, type ToolCall } from "../src/watch/rules/index.js";
import { parseWatchlist } from "../src/watch/watchlist.js";
import { addDays } from "../src/util.js";
import { faithfulness, personalNames, dossier } from "../src/analyst/checks.js";
import { templateNarration } from "../src/analyst/template.js";
import { mockFetch } from "./helpers.js";

interface Published {
  id: string; aoi: string; was: string; bbox: [number, number, number, number]; lat: number; lon: number;
  nights: number; maxFrp: number; lastNight: string; createdAt: string; independence: string; label: string | null; audit: "holds" | "text" | "weak" | "wrong";
}
const { cases, registry } = JSON.parse(readFileSync(new URL("./fixtures/flaring-published-cases.json", import.meta.url), "utf8")) as { cases: Published[]; registry: FlareRegistry };

type Outcome = { pub: Published; outcome: string; finding?: Finding };

async function replay(industryAt?: string): Promise<Outcome[]> {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-replay-"));
  const ledger = Ledger.open(dir);
  const journal = new Journal(join(dir, "watch"));
  const out: Outcome[] = [];
  for (const pub of cases) {
    // One AOI per published case: two cases of one box would otherwise merge before the rule is asked.
    const wl = parseWatchlist({ version: 1, name: "replay", aois: [{ id: `${pub.aoi}-${pub.id.slice(9, 13)}`, name: pub.was, bbox: pub.bbox, rules: [{ name: "flaring", params: {} }] }] });
    const call: ToolCall = async (tool, args) => {
      if (tool === "place_at") return { label: pub.label, industry: args.industryKm ? { available: true, radiusKm: 2, found: pub.id.startsWith(industryAt ?? "-") ? [{ kind: "steelworks", km: 1.4, osm: "way/1" }] : [] } : undefined };
      if (tool === "enso") return { phase: "Neutral", latest: { oni: 0 } };
      if (tool === "events") return { events: [] };
      assert.equal(tool, "flaring");
      const later = args.days === 2;
      const last = later ? addDays(pub.lastNight, 1) : pub.lastNight;
      const m = matchRegistry(pub.lat, pub.lon, registry, 2024, { minTempK: args.minTempK as number });
      const cluster = { lat: pub.lat, lon: pub.lon, nights: later ? 1 : pub.nights, detections: pub.nights, meanFrp: pub.maxFrp, maxFrp: pub.maxFrp, firstNight: last, lastNight: last, sources: ["VIIRS_NOAA20_NRT"], hits: [], ...(later ? {} : { registry: m, novel: m.status === "none" }) };
      return { window: { from: addDays(last, -29), to: last, days: later ? 2 : 30 }, counts: { hotNightDetections: pub.nights, persistentClusters: 1 }, clusters: cluster.nights >= (args.minNights as number) ? [cluster] : [], vnf: { available: !later, year: 2024 }, provenance: { sensors: ["VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT"] } };
    };
    const run = (now: string) => sweep({ watchlists: [wl], rules: RULES, ledger, journal, call, now, hasKey: () => true });
    const r = await run(pub.createdAt);
    assert.deepEqual(r.gaps, []);
    const id = r.created[0];
    if (!id) {
      const taken = ledger.list().some((f) => f.geometry.type === "Point" && Math.hypot(f.geometry.coordinates[0] - pub.lon, f.geometry.coordinates[1] - pub.lat) < 0.01);
      out.push({ pub, outcome: taken ? "duplicate" : "no case" });
      continue;
    }
    if (!r.confirmed.length) await run(new Date(Date.parse(pub.createdAt) + 2 * 86_400_000).toISOString());
    const finding = ledger.get(id)!;
    out.push({ pub, finding, outcome: finding.status !== "confirmed" ? "unconfirmed" : `${finding.confirmed!.independence}${finding.evidence[0]!.values!.new_flare === 1 ? ", new" : ""}` });
  }
  assert.equal(ledger.verify().ok, true);
  return out;
}

const short = (o: Outcome) => o.pub.id.slice(0, 13);
const having = (r: Outcome[], outcome: string) => r.filter((o) => o.outcome === outcome).map(short).sort();

test("replay of the 50 published flaring cases: outcomes agree with the audit", async (t) => {
  const fm = mockFetch(() => new Response("{}", { status: 200 }));
  t.after(fm.restore);
  const r = await replay();
  if (process.env.REPLAY_TABLE) for (const o of r) console.log([short(o), o.pub.audit, o.outcome, o.finding?.aoi?.name ?? "", o.pub.was].join(" | "));

  // Too few or too faint nights (the four weak cases) and heat EOG itself did not type as a flare.
  assert.deepEqual(having(r, "no case"), ["01a0e04a-cc84", "01a0e071-97f3", "01a0e077-8c95", "01a0f0f0-9a2f", "01a105dc-ebdc", "01a10fdf-7661"]);
  // The second case of each pair that two overlapping boxes published.
  assert.deepEqual(having(r, "duplicate"), ["01a0e071-5000", "01a0e6b5-a503"]);
  // Only Hoveyzeh is in no registry file; the four others called "new" are in the multi-year catalogue.
  assert.deepEqual(having(r, "revisit, new"), ["01a0e04a-1131"]);
  assert.deepEqual(having(r, "revisit"), ["01a0e049-e1b0", "01a0e057-5df5", "01a0e076-ca82", "01a0f114-f624"]);
  assert.equal(having(r, "provider").length, 37);
  assert.equal(having(r, "unconfirmed").length, 0);

  // Every case the audit says holds is still a confirmed case; nothing weak or wrong is.
  for (const o of r) {
    if (o.pub.audit === "holds") assert.ok(o.finding?.status === "confirmed", short(o));
    if (o.pub.audit === "weak" || o.pub.audit === "wrong") assert.equal(o.finding, undefined, short(o));
  }
});

test("replay: the persistence rule alone drops exactly the four weak cases", () => {
  const p = RULES.get("flaring")!.defaults as { minNights: number; brightNights: number; brightFrp: number };
  const dropped = cases.filter((c) => !(c.nights >= p.minNights || (c.nights >= p.brightNights && c.maxFrp >= p.brightFrp)));
  assert.deepEqual(dropped.map((c) => c.id.slice(0, 13)).sort(), ["01a0e04a-cc84", "01a0f0f0-9a2f", "01a105dc-ebdc", "01a10fdf-7661"]);
});

test("replay: a case is named after where its source lies, in a box of at most 0.5°, and can be written up", async (t) => {
  const fm = mockFetch(() => new Response("{}", { status: 200 }));
  t.after(fm.restore);
  const r = await replay();
  const place = (id: string) => r.find((o) => short(o) === id)!.finding!.aoi!.name;
  assert.equal(place("01a0e063-8444"), "Ahvaz County, Khuzestan Province (Iran)"); // was "near Ramshir", ~100 km off
  assert.equal(place("01a0e03c-6eb5"), "Paraíso, Tabasco (Mexico)"); // was "near Mexico"
  assert.equal(place("01a0df7f-c581"), "offshore Angola"); // was "Flare field AGO -6.86, 12.39"
  assert.equal(place("01a0f114-f624"), "Irkutsk Oblast (Russia)"); // was "near Irkutsk", the city being ~600 km off
  for (const { pub, finding } of r) {
    if (!finding) continue;
    const [w, s, e, n] = finding.bbox!;
    assert.ok(e - w <= 0.5001 && n - s <= 0.5001, `${pub.id}: box ${finding.bbox}`);
    assert.ok(pub.lon >= w && pub.lon <= e && pub.lat >= s && pub.lat <= n, `${pub.id}: source inside its box`);
    const d = templateNarration(finding);
    assert.deepEqual(faithfulness(finding, d), [], pub.id);
    assert.deepEqual(personalNames(`${d.headline}\n${d.narrative}`, JSON.stringify(dossier(finding))), [], pub.id);
    assert.match(d.headline, new RegExp(finding.evidence[0]!.values!.new_flare === 1 ? "^Possible new gas flare" : "^Recurring night-time heat at a (listed gas flare|known flare site)"));
    assert.doesNotMatch(d.headline, /[Gg]as flaring/, "the heat is never called flaring as a fact");
  }
});

test("replay: mapped hot industry at an unregistered source stops the case", async (t) => {
  const fm = mockFetch(() => new Response("{}", { status: 200 }));
  t.after(fm.restore);
  const r = await replay("01a0e04a-1131");
  assert.equal(r.find((o) => short(o) === "01a0e04a-1131")!.outcome, "no case");
});
