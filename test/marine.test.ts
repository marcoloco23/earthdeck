// marine: Global Fishing Watch 4Wings client + fishing_activity (fetch-mocked against reports
// recorded live over the Galápagos on 2026-09-27), mpa_fishing@2.0 detect/confirm/review through the
// kernel, the aisstream sampler/aggregator (one live 20 s Gibraltar sample, identities
// pseudonymised), the marine export files, the quota provider, and the privacy guarantee that
// no vessel identity survives into any tool or export output.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AisAggregator, AIS_REGIONS, sampleAis, shipClass, subscription } from "../src/clients/ais.js";
import { templateNarration } from "../src/analyst/template.js";
import { effortGrid, parseReport, reportBody, reportUrl, summarize } from "../src/clients/gfwfishing.js";
import { Ledger } from "../src/ledger/store.js";
import { fishingActivity } from "../src/tools/marine.js";
import { exportSite } from "../src/watch/export.js";
import { Journal } from "../src/watch/journal.js";
import { sweep } from "../src/watch/kernel.js";
import { buildFishingGeoJson, fishingAreas, marineSnapshots, shipsGeoJson } from "../src/watch/marine-export.js";
import { capsFromEnv, costOf, providersForRequires } from "../src/watch/quota.js";
import { closureOf } from "../src/watch/rules/mpaFishing.js";
import { RULES, ToolError, type ToolCall } from "../src/watch/rules/index.js";
import { loadWatchlists } from "../src/watch/watchlist.js";
import type { BBox } from "../src/types.js";
import { uuidv7 } from "../src/util.js";
import { jsonResponse, mockFetch } from "./helpers.js";

const fixture = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8")) as Record<string, unknown>;
const BOX = fixture("gfw-fishing-galapagos-bbox-2026-09-27.json");
const GEAR = fixture("gfw-fishing-galapagos-gear-2026-09-27.json");
const MPA = fixture("gfw-fishing-galapagos-mpa-2026-09-27.json");
const AIS = fixture("aisstream-gibraltar-2026-09-27.json") as { messages: unknown[] };
const GALAPAGOS: BBox = [-92.68, -2.09, -88.57, 2.36];
/** The box shrunk by 15% on every side. */
const INSET: BBox = [GALAPAGOS[0] + (GALAPAGOS[2] - GALAPAGOS[0]) * 0.15, GALAPAGOS[1] + (GALAPAGOS[3] - GALAPAGOS[1]) * 0.15, GALAPAGOS[2] - (GALAPAGOS[2] - GALAPAGOS[0]) * 0.15, GALAPAGOS[3] - (GALAPAGOS[3] - GALAPAGOS[1]) * 0.15];
const ENV = { GFW_FISHING_TOKEN: "test-token" } as NodeJS.ProcessEnv;

/** Anything that could identify a vessel, in any casing. */
const IDENTITY = /mmsi|shipname|ship_name|callsign|call_sign|imo|vesselid|vessel_id|TEST VESSEL|99000\d{4}/i;

// ---- client -------------------------------------------------------------------------------

test("reportUrl/reportBody: v3 4Wings shape; group-by is mandatory (ungrouped = per-vessel rows)", () => {
  const u = reportUrl({ from: "2026-08-28", to: "2026-09-27", spatial: "HIGH", temporal: "DAILY", groupBy: "FLAG" });
  assert.equal(
    u,
    "https://gateway.api.globalfishingwatch.org/v3/4wings/report?spatial-resolution=HIGH&temporal-resolution=DAILY&group-by=FLAG&datasets[0]=public-global-fishing-effort:latest&date-range=2026-08-28,2026-09-27&format=JSON",
  );
  assert.throws(() => reportUrl({ from: "a", to: "b", spatial: "LOW", temporal: "ENTIRE", groupBy: undefined as never }), /group-by/);
  assert.deepEqual(JSON.parse(reportBody({ mpaId: "11753" })), { region: { dataset: "public-mpa-all", id: "11753" } });
  assert.deepEqual(JSON.parse(reportBody({ bbox: [1, 2, 3, 4] })).geojson.coordinates[0][2], [3, 4]);
});

test("parseReport + summarize: live Galápagos box — totals, flags, zero-filled daily series, clip", () => {
  const { dataset, rows } = parseReport(BOX);
  assert.equal(dataset, "public-global-fishing-effort:v4.0");
  assert.equal(rows.length, 333);
  const s = summarize({ area: { bbox: GALAPAGOS }, from: "2026-08-28", to: "2026-09-27", resolution: "HIGH", clip: INSET, maxCells: 3 }, dataset, rows, null);
  assert.equal(s.totalHours, 519.7);
  assert.deepEqual(s.byFlag, [{ flag: "ECU", hours: 513.4 }, { flag: "USA", hours: 6.3 }]);
  assert.equal(s.lastDataDate, "2026-09-23", "~4-day lag");
  assert.equal(s.daily.length, 27);
  assert.equal(s.daily[0]!.date, "2026-08-28");
  assert.equal(s.cellDeg, 0.01);
  assert.equal(s.grid.length, 3);
  assert.ok(s.clip && s.clip.hours > 0 && s.clip.hours < s.totalHours);
  assert.equal(s.byGear, null);
});

test("fishing_activity: two sequential reports (flag+daily HIGH, gear LOW), bearer auth, attribution in provenance", async (t) => {
  const fm = mockFetch((url) => jsonResponse(url.includes("group-by=GEARTYPE") ? GEAR : BOX));
  t.after(fm.restore);
  const r = await fishingActivity({ bbox: GALAPAGOS, from: "2026-08-28", to: "2026-09-27", resolution: "HIGH" }, ENV);
  assert.equal(fm.calls.length, 2);
  assert.ok(fm.calls.every((c) => c.method === "POST" && c.headers.authorization === "Bearer test-token"));
  assert.match(fm.calls[0]!.url, /spatial-resolution=HIGH&temporal-resolution=DAILY&group-by=FLAG/);
  assert.match(fm.calls[1]!.url, /spatial-resolution=LOW&temporal-resolution=ENTIRE&group-by=GEARTYPE/);
  assert.equal(r.totalHours, 519.7);
  assert.deepEqual(r.byGear!.slice(0, 2), [{ gear: "fishing", hours: 359 }, { gear: "drifting_longlines", hours: 122.5 }]);
  assert.equal(r.provenance.attribution, "Global Fishing Watch, 2026. www.globalfishingwatch.org");
  assert.match(r.summary, /519\.7 hours of apparent fishing/);

  await assert.rejects(fishingActivity({ bbox: GALAPAGOS }, {} as NodeJS.ProcessEnv), /GFW_FISHING_TOKEN/);
  await assert.rejects(fishingActivity({ bbox: GALAPAGOS, mpaId: "11753" }, ENV), /exactly one/);
});

test("fishing_activity by MPA: region body, clip to the AOI box, 422 surfaces GFW's message", async (t) => {
  let status = 200;
  const fm = mockFetch(() => (status === 200 ? jsonResponse(MPA) : jsonResponse({ statusCode: 422, messages: [{ title: "region", detail: "Region not found" }] }, { status })));
  t.after(fm.restore);
  const r = await fishingActivity({ mpaId: "11753", from: "2026-08-28", to: "2026-09-27", resolution: "HIGH", byGear: false, clipBBox: GALAPAGOS }, ENV);
  assert.equal(fm.calls.length, 1);
  assert.deepEqual(JSON.parse(fm.calls[0]!.body!), { region: { dataset: "public-mpa-all", id: "11753" } });
  assert.equal(r.totalHours, 186.8);
  assert.equal(r.clip!.hours, 186.8);
  assert.deepEqual(r.area, { kind: "mpa", regionDataset: "public-mpa-all", id: "11753" });
  status = 422;
  await assert.rejects(fishingActivity({ mpaId: "999", byGear: false }, ENV), /Region not found/);
});

// ---- privacy ------------------------------------------------------------------------------

test("privacy: vessel identities never survive — GFW rows, tool output, AIS aggregates, export files", async (t) => {
  // A report reply with per-vessel columns (what GFW returns when group-by is omitted).
  const leaky = {
    entries: [{ "public-global-fishing-effort:v4.0": [{ date: "2026-09-01", flag: "XXX", hours: 3, lat: 1, lon: 2, vesselIDs: 1, callsign: "HC0000", shipName: "TEST VESSEL 9", mmsi: "990009999", vesselId: "abc", imo: "1" }] }],
  };
  const parsed = parseReport(leaky);
  assert.doesNotMatch(JSON.stringify(parsed), IDENTITY);
  assert.deepEqual(Object.keys(parsed.rows[0]!).sort(), ["date", "flag", "hours", "lat", "lon"]);

  const fm = mockFetch(() => jsonResponse(leaky));
  t.after(fm.restore);
  const tool = await fishingActivity({ bbox: GALAPAGOS, maxCells: 50 }, ENV);
  assert.doesNotMatch(JSON.stringify({ ...tool, provenance: { ...tool.provenance, privacy: "" } }), IDENTITY);
  const grid = await effortGrid("t", { bbox: GALAPAGOS }, "2026-09-01", "2026-09-27");
  assert.doesNotMatch(JSON.stringify(grid), IDENTITY);

  // The AIS fixture carries (pseudonymised) MMSI + names; the aggregate must not.
  const agg = new AisAggregator();
  for (const m of AIS.messages) agg.add(m);
  const density = agg.result({ regions: AIS_REGIONS, sampleSeconds: 20 });
  assert.match(JSON.stringify(AIS), /TEST VESSEL/, "fixture really has names to drop");
  assert.doesNotMatch(JSON.stringify({ ...density, privacy: "" }), IDENTITY);
  assert.doesNotMatch(shipsGeoJson({ ...density, privacy: "" }), IDENTITY);
  assert.doesNotMatch((await buildFishingGeoJson("t", [{ mpaId: "11753", name: "Galápagos", bbox: GALAPAGOS }], new Date("2026-09-27T12:00:00Z"))) ?? "", IDENTITY);
});

// ---- AIS ----------------------------------------------------------------------------------

test("AIS: live Gibraltar sample → density grid + counts by type; subscription uses [lat, lon] corners", () => {
  const agg = new AisAggregator();
  for (const m of AIS.messages) agg.add(m);
  const d = agg.result({ regions: AIS_REGIONS, sampleSeconds: 20, now: new Date("2026-09-27T08:43:00Z") });
  assert.equal(d.messages, 18, "confirmation frame not counted");
  assert.equal(d.vessels, 18);
  assert.equal(d.byType.tanker, 1);
  assert.equal(d.byType.cargo, 1);
  assert.equal(d.byType.unknown, 16, "static data is rare in a 20 s sample");
  assert.equal(d.regions.find((r) => r.id === "gibraltar")!.vessels, 18);
  assert.equal(d.cells.reduce((a, c) => a + c.count, 0), 18);
  assert.ok(d.cells.every((c) => Math.abs(((c.lon - 0.05) / 0.1) - Math.round((c.lon - 0.05) / 0.1)) < 1e-6), "cell centres on the 0.1° grid");
  const sub = JSON.parse(subscription("k", [{ id: "g", name: "G", bbox: [-6.6, 35.6, -4.8, 36.4] }]));
  assert.deepEqual(sub.BoundingBoxes, [[[35.6, -6.6], [36.4, -4.8]]]);
  assert.equal(shipClass(30), "fishing");
  assert.equal(shipClass(84), "tanker");
  assert.equal(shipClass(undefined), "unknown");
});

test("sampleAis: replays frames through a fake socket, closes on time, reports a bad key", async () => {
  const frames = AIS.messages.map((m) => new TextEncoder().encode(JSON.stringify(m)));
  let sent = "";
  class FakeWs {
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onclose: (() => void) | null = null;
    constructor(readonly url: string) {
      setTimeout(() => {
        this.onopen?.();
        for (const f of frames) this.onmessage?.({ data: f });
      }, 5);
    }
    send(d: string) {
      sent = d;
    }
    close() {
      this.onclose?.();
    }
  }
  const d = await sampleAis("secret", { seconds: 1, WebSocketImpl: FakeWs });
  assert.equal(d.vessels, 18);
  assert.equal(JSON.parse(sent).APIKey, "secret");
  assert.doesNotMatch(JSON.stringify(d), /secret/);

  class BadKey extends FakeWs {
    constructor(url: string) {
      super(url);
      frames.length = 0;
      setTimeout(() => this.onmessage?.({ data: '{"error":"Api Key Is Not Valid"}' }), 10);
    }
  }
  await assert.rejects(sampleAis("bad", { seconds: 1, WebSocketImpl: BadKey }), /Api Key Is Not Valid/);
});

// ---- rule ---------------------------------------------------------------------------------

function fakeCall(script: Record<string, (args: Record<string, unknown>) => unknown>): { call: ToolCall; calls: { tool: string; args: Record<string, unknown> }[] } {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const call: ToolCall = async (tool, args) => {
    calls.push({ tool, args });
    const fn = script[tool];
    if (!fn) throw new ToolError(tool, "not scripted");
    return JSON.parse(JSON.stringify(await fn(args)));
  };
  return { call, calls };
}

function fishing(total: number, opts: { clip?: number; last?: string; flags?: [string, number][] } = {}) {
  return {
    dataset: "public-global-fishing-effort:v4.0",
    totalHours: total,
    activeDays: total > 0 ? 20 : 0,
    lastDataDate: opts.last ?? "2026-09-23",
    byFlag: (opts.flags ?? [["ECU", total]]).map(([flag, hours]) => ({ flag, hours })),
    clip: opts.clip === undefined ? null : { hours: opts.clip, share: null },
    provenance: { attribution: "Global Fishing Watch, 2026. www.globalfishingwatch.org" },
  };
}

const reserve = (id: string) => {
  const [wl] = loadWatchlists(new URL("../watchlists/marine.json", import.meta.url).pathname);
  return { ...wl!, aois: wl!.aois.filter((a) => a.id === id) };
};

/** The watchlist does not judge Aldabra (its ban is not confirmed as in force): the rule is tested as if it were closed. */
const aldabraClosed = () => {
  const wl = reserve("mpa-aldabra");
  const closure = { law: "Seychelles regulations of March 2025 (S.I. 18 of 2025, regulation 5) prohibit industrial longline and purse-seine fishing, artisanal fishing and sport fishing in this park.", url: "https://www.gazette.sc/si-18-2025.pdf", checked: "2026-12-22" };
  return { ...wl, aois: wl.aois.map((a) => ({ ...a, rules: [{ name: "mpa_fishing", params: { mpaId: "555643548", mpaName: "Aldabra Group Marine National Park", closure } }] })) };
};

/** Aldabra's real daily totals, summed over whatever window the rule asks for (`to` is exclusive, as in the API). */
const ALDABRA = fixture("gfw-fishing-aldabra-daily-2026-12-22.json").daily as Record<string, number>;
function aldabra(edit: (day: string, h: number) => number = (_, h) => h) {
  return fakeCall({
    fishing_activity: (a) => {
      const days = Object.entries(ALDABRA).filter(([d]) => d >= String(a.from) && d < String(a.to)).map(([d, h]) => [d, edit(d, h)] as const).filter(([, h]) => h > 0);
      return { ...fishing(days.reduce((s, [, h]) => s + h, 0), { last: days.at(-1)?.[0], flags: [["CHN", 100]] }), activeDays: days.length, ...(days.length ? {} : { lastDataDate: null }) };
    },
    enso: () => ({ phase: "Neutral", latest: { oni: 0 } }),
    events: () => ({ events: [] }),
  });
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-marine-"));
  const s = { ledger: Ledger.open(dir), journal: new Journal(join(dir, "watch")) };
  return { ...s, run: (wl: ReturnType<typeof reserve>, call: ToolCall, now: string) => sweep({ watchlists: [wl], rules: RULES, ledger: s.ledger, journal: s.journal, call, now, hasKey: () => true }) };
}

test("mpa_fishing: settled hours above every earlier year open one case, confirmed by the next 30 days", async () => {
  const s = setup();
  const { call, calls } = aldabra();
  const r = await s.run(aldabraClosed(), call, "2026-11-04T06:00:00Z");
  assert.deepEqual([r.gaps, r.created.length, r.confirmed.length], [[], 1, 1]);
  const asked = calls.filter((c) => c.tool === "fishing_activity").map((c) => `${c.args.from}..${c.args.to}`);
  assert.deepEqual(asked, ["2026-09-05..2026-10-05", "2025-09-05..2025-10-05", "2024-09-05..2024-10-05", "2023-09-05..2023-10-05", "2026-10-05..2026-11-04"], "read 30 days late; the second period shares no day with the first");
  assert.deepEqual(calls[0]!.args, { mpaId: "555643548", from: "2026-09-05", to: "2026-10-05", resolution: "HIGH", byGear: false }, "the whole reserve in one call");

  const f = s.ledger.get(r.created[0]!)!;
  assert.match(f.title, /^Fishing activity inside Aldabra Group Marine National Park, closed to commercial fishing: \d+ hours in 30 days$/);
  assert.match(f.evidence[0]!.summary!, /as of 2026-11-04; by flag state: CHN 100 h\. Same days in earlier years: 2025 7\.2 h, 2024 0 h, 2023 0 h\./);
  assert.equal(f.evidence[0]!.asOf?.slice(0, 10), "2026-11-04");
  assert.equal(f.evidence[1]!.datetime, f.evidence[0]!.datetime, "the law is no later reading");
  assert.doesNotMatch(templateNarration(f).narrative, /kept measuring/);
  const law = f.evidence[1]!;
  assert.match(law.href!, /^https:\/\/www\.gazette\.sc\//);
  assert.match(law.summary!, /S\.I\. 18 of 2025, regulation 5.*Read on 2026-12-22/);
  assert.equal(f.confirmed!.independence, "revisit");
  assert.ok(f.confirmed!.signal.values!.hours! > 800);
  assert.doesNotMatch(JSON.stringify(f), IDENTITY);
});

test("mpa_fishing: no second period, no confirmation; a season as busy as before is not news", async () => {
  const s = setup();
  const once = aldabra((d, h) => (d >= "2026-10-05" ? h * 0.01 : h));
  const r = await s.run(aldabraClosed(), once.call, "2026-11-04T06:00:00Z");
  assert.deepEqual([r.created.length, r.confirmed.length], [1, 0]);

  const q = setup();
  const usual = aldabra();
  const r2 = await q.run(aldabraClosed(), usual.call, "2026-12-22T06:00:00Z");
  assert.equal(r2.created.length, 0, "October 2026 had 971 h, October 2025 had 7,701 h");
  const quiet = aldabra(() => 0.1);
  await q.run(aldabraClosed(), quiet.call, "2026-12-22T07:00:00Z");
  assert.equal(quiet.calls.length, 1, "under the bar: earlier years are not even asked for");
});

test("mpa_fishing: a reserve not verified as closed is skipped with its reason, without a call", async () => {
  const s = setup();
  for (const [id, why] of [["mpa-galapagos", /licensed local small-scale commercial fishing is allowed/], ["mpa-phoenix-islands", /lift the no-take closure/], ["mpa-papahanaumokuakea-east", /June 2026 US proclamation/], ["mpa-palau", /domestic fishing zone/]] as const) {
    const { call, calls } = fakeCall({});
    const r = await s.run(reserve(id), call, "2026-11-04T06:00:00Z");
    assert.deepEqual([calls.length, r.skipped.length], [0, 1], id);
    assert.match(r.skipped[0]!.reason, /^not verified as closed to commercial fishing/);
    assert.match(r.skipped[0]!.reason, why);
  }
  const rule = RULES.get("mpa_fishing")!;
  assert.equal(closureOf({ closure: { law: "It is closed.", url: "https://x.test" } }), null, "a closure needs the day it was checked");
  assert.match(rule.skip!({ closure: { law: "x", url: "https://x.test", checked: "2026-12-22" } })!, /no mpaId/);
});

test("mpa_fishing review: version 1.0 cases close unless public; old current ones expire or resolve", async () => {
  const s = setup();
  const open = (version: string, publish: boolean) => {
    const findingId = uuidv7();
    const ev = (id: string) => ({ id, kind: "record" as const, source: "globalfishingwatch-fishing-effort", datetime: "2026-09-30T00:00:00Z", method: { name: "fishing_activity", version: "1.0" }, values: { hours: 64.8 } });
    const base = { findingId, actor: `system:mpa_fishing@${version}`, at: "2026-10-04T06:00:00Z" };
    s.ledger.append({ ...base, kind: "created", rule: { name: "mpa_fishing", version, params: {} }, title: "t", summary: "s", tier: 2, geometry: { type: "Point", coordinates: [46, -9] }, bbox: [45, -10, 47, -8], aoi: { id: "mpa-aldabra" }, observedAt: "2026-09-30T00:00:00Z", evidence: [ev("a")] });
    s.ledger.append({ ...base, kind: "confirmed", signal: ev("b"), independence: "revisit" });
    if (publish) {
      for (const who of ["a", "b"]) s.ledger.append({ ...base, kind: "reviewed", actor: `reviewer:${who}`, decision: "approve", tier: 2 });
      s.ledger.append({ ...base, kind: "status_changed", actor: "reviewer:a", from: "confirmed", to: "published" });
    }
    return findingId;
  };
  const [v1, v1pub, v2, v2pub] = [open("1.0", false), open("1.0", true), open("2.0", false), open("2.0", true)];
  const status = () => [v1, v1pub, v2, v2pub].map((id) => s.ledger.get(id)!.status);
  const nothing = aldabra(() => 0);
  await s.run(aldabraClosed(), nothing.call, "2026-11-04T06:00:00Z");
  assert.deepEqual(status(), ["expired", "published", "confirmed", "published"]);
  await s.run(aldabraClosed(), nothing.call, "2027-01-15T06:00:00Z");
  assert.deepEqual(status(), ["expired", "published", "expired", "resolved"]);
});

// ---- quota --------------------------------------------------------------------------------

test("quota: gfw_fishing provider — cost, requires mapping, env caps incl. per-rule", () => {
  assert.deepEqual(costOf("fishing_activity", {}), { provider: "gfw_fishing", units: 2 });
  assert.deepEqual(costOf("fishing_activity", { byGear: false }), { provider: "gfw_fishing", units: 1 });
  assert.deepEqual(providersForRequires(RULES.get("mpa_fishing")!.requires), ["gfw_fishing"]);
  assert.equal(capsFromEnv({}).gfw_fishing, 200);
  const caps = capsFromEnv({ EARTHDECK_MAX_GFW_FISHING_CALLS: "5", EARTHDECK_MAX_GFW_FISHING_CALLS_MPA_FISHING: "3", EARTHDECK_MAX_GFW_CALLS: "7" });
  assert.equal(caps.gfw_fishing, 5);
  assert.equal(caps.gfw, 7);
  assert.deepEqual(caps.perRule!.MPA_FISHING, { gfw_fishing: 3 });
});

// ---- watchlist ----------------------------------------------------------------------------

test("watchlists/marine.json: one entry per reserve; each names the law that closes it, or why it is not closed", () => {
  const [wl] = loadWatchlists(new URL("../watchlists/marine.json", import.meta.url).pathname);
  const rule = RULES.get("mpa_fishing")!;
  const ids = new Set<string>();
  const closed: string[] = [];
  for (const a of wl!.aois) {
    assert.deepEqual(a.rules.map((r) => r.name), ["mpa_fishing"]);
    const p = a.rules[0]!.params as { mpaId: string; mpaName: string; notClosed?: string };
    assert.match(p.mpaId, /^\d+(_\d+)?$/);
    assert.ok(p.mpaName);
    ids.add(p.mpaId);
    const c = closureOf(p);
    assert.ok(Boolean(c) !== Boolean(p.notClosed), `${a.id}: closure or notClosed`);
    if (!c) {
      assert.match(p.notClosed!, /https:\/\/.*checked \d{4}-\d{2}-\d{2}/, a.id);
      assert.ok(rule.skip!(p));
      continue;
    }
    closed.push(p.mpaId);
    assert.match(c.law, /\.$/, a.id);
    assert.ok(c.law.length + (c.except?.length ?? 0) <= 320, `${a.id}: must fit the narrative`);
  }
  assert.equal(ids.size, 16);
  assert.equal(closed.length, 11);
  assert.equal(new Set(closed).size, 11, "one reserve, one case");
  // One export query per reserve and side of the antimeridian (Papahānaumokuākea straddles it).
  const areas = fishingAreas(new URL("../watchlists/marine.json", import.meta.url).pathname);
  assert.equal(areas.filter((a) => a.mpaId === "220201").length, 2);
  assert.equal(areas.length, ids.size + 1);
});

// ---- export -------------------------------------------------------------------------------

test("marine export: built only with keys, cached, copied into api/marine/ by exportSite", async () => {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-marine-export-"));
  const wlPath = new URL("../watchlists/marine.json", import.meta.url).pathname;
  let gridCalls = 0;
  const grid = (async () => {
    gridCalls++;
    return { dataset: "public-global-fishing-effort:v4.0", cells: [{ lon: -90.35, lat: -0.35, hours: 12.5 }] };
  }) as unknown as typeof effortGrid;
  const agg = new AisAggregator();
  for (const m of AIS.messages) agg.add(m);
  const sample = (async () => agg.result({ regions: AIS_REGIONS, sampleSeconds: 20 })) as unknown as typeof sampleAis;
  const now = new Date("2026-09-27T12:00:00Z");

  assert.deepEqual(await marineSnapshots({ mode: "auto", cacheDir: join(dir, "c0"), watchlist: wlPath, env: {}, now, grid, sample }), {});
  assert.equal(gridCalls, 0, "no keys → nothing produced");

  const cacheDir = join(dir, "cache");
  const env = { GFW_FISHING_TOKEN: "t", AISSTREAM_KEY: "k" } as NodeJS.ProcessEnv;
  const m = await marineSnapshots({ mode: "auto", cacheDir, watchlist: wlPath, env, now, grid, sample });
  const fish = JSON.parse(m.fishing!);
  assert.equal(fish.type, "FeatureCollection");
  assert.equal(fish.meta.attribution, "Global Fishing Watch, 2026. www.globalfishingwatch.org");
  assert.equal(fish.meta.areas.length, 16);
  const ships = JSON.parse(m.ships!);
  assert.equal(ships.meta.vessels, 18);
  assert.equal(ships.features.reduce((a: number, f: { properties: { count: number } }) => a + f.properties.count, 0), 18);
  const calls = gridCalls;
  await marineSnapshots({ mode: "auto", cacheDir, watchlist: wlPath, env, now, grid, sample });
  assert.equal(gridCalls, calls, "fresh cache → no new GFW calls");

  // exportSite: default off → no marine files; "cache" → copied from the cache dir.
  const ledgerDir = join(dir, "ledger");
  mkdirSync(ledgerDir, { recursive: true });
  const out1 = join(dir, "site1");
  const r1 = await exportSite({ out: out1, ledgerDir, siteDir: null, pulse: "off" });
  assert.deepEqual(r1.marine, { fishing: false, ships: false });
  assert.equal(existsSync(join(out1, "api", "marine")), false);
  const out2 = join(dir, "site2");
  const r2 = await exportSite({ out: out2, ledgerDir, siteDir: null, pulse: "off", marine: "cache", marineCacheDir: cacheDir });
  assert.deepEqual(r2.marine, { fishing: true, ships: true });
  assert.doesNotMatch(readFileSync(join(out2, "api/marine/ships.json"), "utf8").replace(/"privacy":"[^"]*"/, ""), IDENTITY);
  writeFileSync(join(cacheDir, "ships.json"), "not json");
  const r3 = await exportSite({ out: join(dir, "site3"), ledgerDir, siteDir: null, pulse: "off", marine: "cache", marineCacheDir: cacheDir });
  assert.deepEqual(r3.marine, { fishing: true, ships: false }, "a broken cache is omitted, not published");
});
