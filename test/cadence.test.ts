// The Global Forest Watch allowance: how often a place is looked at (`everyHours`), which answers are
// kept between sweeps (`ResponseCache`), and the share of a cap held back for one rule (`reserve`).

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinClock } from "../src/clock.js";
import { Ledger } from "../src/ledger/store.js";
import { ResponseCache } from "../src/watch/cache.js";
import { Journal, readJournal } from "../src/watch/journal.js";
import { dueAgain, sweep, type SweepOptions } from "../src/watch/kernel.js";
import { capsFromEnv, QuotaGovernor } from "../src/watch/quota.js";
import { RULES, ToolError, type ToolCall } from "../src/watch/rules/index.js";
import { parseWatchlist, type Watchlist } from "../src/watch/watchlist.js";
import { mockFetch } from "./helpers.js";

const NOW = "2026-10-10T18:00:00Z";
const HOUR = 3_600_000;
const after = (hours: number, from = NOW) => new Date(Date.parse(from) + hours * HOUR).toISOString();

const forests = (n: number): Watchlist =>
  parseWatchlist({ version: 1, name: "t", aois: Array.from({ length: n }, (_, i) => ({ id: `f-${i}`, name: `Forest ${i}`, bbox: [-52.4, -6.9, -51.9, -6.4], rules: [{ name: "forest_loss", params: { minAlerts: 10, minHa: 1 } }] })) });
const park = (bbox = [10, 0, 11, 1]): Watchlist => parseWatchlist({ version: 1, name: "t", aois: [{ id: "wdpa-1", name: "Test Park", bbox, rules: [{ name: "fires_in_protected" }], cooldownDays: 14 }] });

/** A quiet forest (`ha` below the bar) or a record one, and a park with `burning` detections against a yearly peak of `peak`. */
function world(o: { ha?: number; burning?: number; peak?: number; fail?: boolean } = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const call: ToolCall = async (tool, args) => {
    calls.push({ tool, args });
    if (tool === "forest_alerts") {
      if (o.fail) throw new ToolError(tool, "GFW query failed (502)");
      const end = String(args.endDate);
      const ha = o.ha ?? 0;
      return { window: { from: "2026-07-12", to: end }, alertCount: ha * 10, areaHa: ha, byConfidence: {}, history: { from: "2021-07-12", to: "2026-07-11", years: 5, record: { areaHa: 10, from: "2024-07-03", to: "2024-10-01" }, sameSeason: [] } };
    }
    if (tool === "fires_in") {
      const mine = args.source === "VIIRS_NOAA20";
      const fires = Array.from({ length: mine ? (o.burning ?? 0) : 0 }, (_, i) => ({ lat: 0.5, lon: 10.2 + i * 0.004, frp: 40, acqDate: String(args.date), acqTime: "1130", brightness: null, confidence: "n", satellite: null, daynight: null }));
      return { fires, sources: [{ source: "x", date: args.date, dayRange: args.dayRange }] };
    }
    if (tool === "points_in_protected_areas") return { areas: [{ wdpaId: "1", name: "Test Park", designation: "National Park", iucn: "II", iso3: "XXX", indigenous: false, url: "https://www.protectedplanet.net/1", areaKm2: [6000, 6000], inside: (args.points as unknown[]).map((_, i) => i) }], source: { service: "https://example.test", release: null, generalisedDeg: 0.003 } };
    if (tool === "fire_history") return record(o.peak ?? 2, Number(args.throughYear));
    if (tool === "enso") return { phase: "Neutral", latest: { oni: 0 } };
    if (tool === "events") return { events: [] };
    throw new ToolError(tool, "not scripted");
  };
  return { call, calls, of: (tool: string) => calls.filter((c) => c.tool === tool).length };
}
const record = (peak: number, through = 2025) => ({ source: "VIIRS on Suomi NPP", query: {}, days: 2, years: Array.from({ length: through - 2011 }, (_, i) => ({ year: 2012 + i, peak, peakDay: peak ? `${2012 + i}-09-01` : null, detections: peak * 3 })) });

function setup(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-cadence-"));
  t.after(mockFetch(() => new Response("{}", { status: 200 })).restore);
  const ledger = Ledger.open(dir);
  const journal = new Journal(join(dir, "watch"));
  const run = (wl: Watchlist, call: ToolCall, now: string, more: Partial<SweepOptions> = {}) => sweep({ watchlists: [wl], rules: RULES, ledger, journal, call, now, hasKey: () => true, ...more });
  return { dir, ledger, journal, run };
}

// ---- cadence -------------------------------------------------------------------------------

test("dueAgain: with four sweeps a day every place is looked at once a day, a quarter of them in each; a missed sweep is caught up", () => {
  const ids = Array.from({ length: 600 }, (_, i) => `aoi-${i}`);
  const last = new Map(ids.map((id) => [id, "2026-12-20T00:10:00Z"])); // all checked in one window, as on the day this ships
  const checks = new Map(ids.map((id) => [id, [] as string[]]));
  const perSweep: number[] = [];
  for (let k = 1; k <= 40; k++) {
    // Never exactly six hours apart: queues and cold starts move a sweep by minutes. Sweeps 20 and 21 never ran.
    if (k === 20 || k === 21) continue;
    const now = after(6 * k + ((k * 7) % 5) / 60, "2026-12-20T00:10:00Z");
    const due = ids.filter((id) => dueAgain(id, "forest_loss", 24, last.get(id)!, now));
    for (const id of due) (last.set(id, now), checks.get(id)!.push(now));
    perSweep.push(due.length);
  }
  for (const [id, at] of checks) assert.equal(at.length, 10, `${id}: ten days, ten checks`);
  for (const [i, n] of perSweep.entries()) if (i !== 19) assert.ok(n > 110 && n < 190, `about 150 of 600 a sweep, not ${n}`);
  assert.ok(perSweep[19]! > 400, "the sweep after the outage takes the overdue ones too");
});

test("kernel: a forest area is asked about once in 24 hours; a failed check stays due; fires are looked at every sweep", async (t) => {
  const s = setup(t);
  const w = world();
  assert.deepEqual([RULES.get("forest_loss")!.everyHours, RULES.get("improvement")!.everyHours, RULES.get("fires_in_protected")!.everyHours], [24, 24, undefined]);
  const first = await s.run(forests(8), w.call, NOW);
  assert.deepEqual([first.pairs, first.notDue, w.of("forest_alerts")], [8, 0, 8], "never looked at: due");
  let asked = 0;
  for (const h of [6, 12, 18, 24]) {
    const r = await s.run(forests(8), w.call, after(h));
    assert.equal(r.pairs + r.notDue, 8);
    assert.equal(r.skipped.length + r.gaps.length, 0, "not due is neither skipped nor a gap");
    asked += r.pairs;
  }
  assert.deepEqual([asked, w.of("forest_alerts")], [8, 16], "each once more in the next 24 hours");

  const bad = world({ fail: true });
  assert.equal((await s.run(forests(9), bad.call, after(24))).gaps.length, 1, "only the ninth is due, and it fails");
  assert.equal((await s.run(forests(9), bad.call, after(24))).gaps.length, 1, "so it is asked again");

  const f = world();
  for (const h of [0, 6]) await s.run(park(), f.call, after(h));
  assert.equal(f.of("fires_in"), 2);
});

test("kernel: a dry run that would open a case leaves the pair due; an open candidate keeps its own pace", async (t) => {
  const s = setup(t);
  const w = world({ ha: 200 });
  assert.equal((await s.run(forests(1), w.call, NOW, { dryRun: true })).created.length, 1);
  const real = await s.run(forests(1), w.call, NOW);
  assert.equal(real.created.length, 1, "the real sweep right after opens it");
  assert.equal(s.ledger.get(real.created[0]!)!.status, "candidate");
  const next = await s.run(forests(1), w.call, after(1 / 60));
  assert.deepEqual([next.pairs, next.notDue], [1, 0], "its second signal is looked for whenever recheckDays allows");
});

// ---- cache ---------------------------------------------------------------------------------

const ASK = { bbox: [10, 0, 11, 1], wdpaId: "1", throughYear: 2025, days: 2, minFrp: 20 };

test("cache: the same question is answered from the file; another box, year or method, or an old answer, is asked again", (t) => {
  const { journal } = setup(t);
  let now = Date.parse(NOW);
  const open = () => new ResponseCache(journal.dir, () => now);
  open().put("fire_history", ASK, record(7));
  const c = open(); // a later run
  assert.deepEqual(c.get("fire_history", ASK), { value: record(7), fetchedAt: new Date(now).toISOString() });
  assert.ok(c.get("fire_history", Object.fromEntries(Object.entries(ASK).reverse())), "the order of the arguments does not matter");
  for (const other of [{ bbox: [10, 0, 11, 1.01] }, { throughYear: 2024 }, { minFrp: 10 }, { days: 3 }, { wdpaId: "2" }, { exclude: [[10, 0, 10]] }, { night: true }])
    assert.equal(c.get("fire_history", { ...ASK, ...other }), null, JSON.stringify(other));
  now += 89 * 24 * HOUR;
  assert.ok(open().get("fire_history", ASK));
  now += 24 * HOUR;
  assert.equal(open().get("fire_history", ASK), null, "after 90 days");

  open().put("fire_history", ASK, record(7));
  const file = join(journal.dir, "cache.json");
  writeFileSync(file, readFileSync(file, "utf8").replace('"version":1', '"version":0'));
  assert.equal(open().get("fire_history", ASK), null, "stored by another version of the method");
  writeFileSync(file, "{ torn");
  assert.equal(open().get("fire_history", ASK), null, "an unreadable file is an empty one");
});

test("cache: what may still change is kept a day, a fire's own box two; nothing else is kept; the file is bounded", (t) => {
  const { journal } = setup(t);
  let now = Date.parse("2026-01-31T23:00:00Z");
  const c = new ResponseCache(journal.dir, () => now);
  const lasts = (hours: number, args: Record<string, unknown>, value: unknown, why: string) => {
    const t0 = now;
    c.put("fire_history", args, value);
    now = t0 + (hours - 1) * HOUR;
    assert.ok(c.get("fire_history", args), `${why}: still there`);
    now = t0 + hours * HOUR;
    assert.equal(c.get("fire_history", args), null, `${why}: gone`);
    now = t0;
  };
  lasts(24, ASK, record(7), "January: last year's archive may be incomplete");
  now = Date.parse(NOW);
  lasts(24, ASK, record(0), "a record without any detection");
  const { wdpaId: _, ...box } = ASK;
  lasts(48, { ...box, night: true }, record(7), "extreme_fire's box");
  c.put("forest_alerts", { bbox: [0, 0, 1, 1] }, { alertCount: 1 });
  c.put("fire_history", { ...ASK, throughYear: 2020 }, { years: [] });
  assert.equal(c.get("forest_alerts", { bbox: [0, 0, 1, 1] }), null);
  assert.equal(c.get("fire_history", { ...ASK, throughYear: 2020 }), null);
  for (let i = 0; i < 510; i++) ((now += 1000), c.put("fire_history", { ...ASK, wdpaId: String(i) }, record(7)));
  assert.equal(Object.keys((JSON.parse(readFileSync(join(journal.dir, "cache.json"), "utf8")) as { entries: object }).entries).length, 500);
  assert.equal(c.get("fire_history", { ...ASK, wdpaId: "9" }), null, "the oldest go first");
  assert.ok(c.get("fire_history", { ...ASK, wdpaId: "10" }));
});

test("cache: a pinned clock (backtest) neither reads nor writes it, and every instant is looked at", async (t) => {
  const s = setup(t);
  t.after(() => pinClock(null));
  const cache = new ResponseCache(s.journal.dir);
  const now = new Date().toISOString();
  const year = Number(now.slice(0, 4)) - 1;
  cache.put("fire_history", { ...ASK, throughYear: year }, record(7, year));
  const live = readFileSync(join(s.journal.dir, "cache.json"), "utf8");
  pinClock(now);
  assert.equal(cache.get("fire_history", { ...ASK, throughYear: year }), null, "what a live run learned stays out of the replay");
  cache.put("fire_history", { ...ASK, throughYear: year - 1 }, record(7, year - 1));
  assert.equal(readFileSync(join(s.journal.dir, "cache.json"), "utf8"), live);

  const w = world();
  for (const h of [0, 1, 2]) {
    pinClock(after(h));
    assert.equal((await s.run(forests(3), w.call, after(h), { cache })).notDue, 0);
  }
  assert.equal(w.of("forest_alerts"), 9);
});

test("cache in a sweep: same verdict as asking again, no quota spent, and it still answers when the allowance is gone", async (t) => {
  for (const [peak, opens] of [[2, 1], [50, 0]] as const) {
    const s = setup(t);
    const plain = world({ burning: 8, peak });
    const cached = world({ burning: 8, peak });
    const quota = new QuotaGovernor(null, { ...capsFromEnv({}), gfw: 1 }, NOW.slice(0, 10));
    const cache = new ResponseCache(s.journal.dir);
    // Dry runs, so that each sweep judges the place afresh.
    const verdicts = [];
    for (const h of [0, 6, 12]) {
      const a = await s.run(park(), plain.call, after(h), { dryRun: true });
      const b = await s.run(park(), quota.wrap(cached.call), after(h), { dryRun: true, quota, cache });
      assert.deepEqual([b.created.length, b.gaps, b.skipped], [a.created.length, [], []]);
      verdicts.push(b.created.length);
    }
    assert.deepEqual(verdicts, [opens, opens, opens]);
    assert.deepEqual([plain.of("fire_history"), cached.of("fire_history"), quota.used("gfw")], [3, 1, 1]);
    assert.equal(readJournal(s.journal.dir).split("\n").filter((l) => l.includes('"cachedFrom"')).length, 2, "the journal says which answers were stored ones");
    assert.ok(existsSync(join(s.journal.dir, "cache.json")));
  }
});

// ---- reservation ---------------------------------------------------------------------------

test("quota: a reservation is kept free for its rule until that rule has used it", () => {
  const caps = { ...capsFromEnv({}), gfw: 100, reserve: { FIRES_IN_PROTECTED: { gfw: 30 }, EXTREME_FIRE: { gfw: 5 } } };
  const q = new QuotaGovernor(null, caps, "2026-12-23");
  const spend = (rule: string, n: number) => {
    let done = 0;
    for (; done < n && !q.blocked("gfw", 1, rule); done++) (q.chargeRule(rule, "gfw", 1), q.charge("gfw", 1));
    return done;
  };
  assert.equal(spend("fires_in_protected", 10), 10);
  assert.equal(spend("forest_loss", 500), 65, "100 less the 10 spent and the 20 + 5 still held back");
  assert.equal(q.blocked("gfw", 1, "improvement"), "quota:gfw");
  assert.equal(spend("extreme_fire", 500), 5);
  assert.equal(spend("fires_in_protected", 500), 20);
  assert.equal(q.used("gfw"), 100);
  // Beyond its share a rule competes like the others.
  const q2 = new QuotaGovernor(null, caps, "2026-12-23");
  for (let i = 0; i < 95; i++) (q2.chargeRule("fires_in_protected", "gfw", 1), q2.charge("gfw", 1));
  assert.equal(q2.blocked("gfw", 1, "fires_in_protected"), "quota:gfw", "all but extreme_fire's five are gone");
  assert.equal(q2.blocked("gfw", 1, "extreme_fire"), null);
  // A small cap is not swallowed by the reservations.
  assert.equal(new QuotaGovernor(null, { ...caps, gfw: 20 }, "2026-12-23").blocked("gfw", 10, "forest_loss"), null);
});

test("quota: reservations from the environment; the defaults leave the forest rule more than a full round", () => {
  const caps = capsFromEnv({});
  assert.deepEqual([caps.gfw, caps.reserve], [1000, { FIRES_IN_PROTECTED: { gfw: 160 }, EXTREME_FIRE: { gfw: 20 } }]);
  assert.ok(caps.gfw - 180 > 605 * 1.04 + 20);
  const env = capsFromEnv({ EARTHDECK_RESERVE_GFW_CALLS_FIRES_IN_PROTECTED: "50", EARTHDECK_RESERVE_FIRMS_CALLS_FLARING: "9" });
  assert.deepEqual(env.reserve, { FIRES_IN_PROTECTED: { gfw: 50 }, EXTREME_FIRE: { gfw: 20 }, FLARING: { firms: 9 } });
  assert.deepEqual(env.perRule, caps.perRule, "a reservation is not a limit");
  assert.throws(() => capsFromEnv({ EARTHDECK_RESERVE_GFW_CALLS_FLARING: "x" }), /EARTHDECK_RESERVE_GFW_CALLS_FLARING/);
});
