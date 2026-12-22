// The backtest harness end to end, offline: event files, the day-by-day replay through the
// production kernel and a production rule (tools scripted), isolation from the real ledger,
// outcome logic, and the report.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asOf, asOfDay, NotBacktestable } from "../src/clock.js";
import { ledgerDir } from "../src/config.js";
import { runBacktestCli } from "../src/backtest/cli.js";
import { backtestEvent, eventAoi, loadEvents, parseEvent, type BacktestEvent } from "../src/backtest/event.js";
import { replayEvent, stepInstants, type EventResult } from "../src/backtest/replay.js";
import { renderMarkdown, REPORT_SCHEMA, summarize, writeEventResult, writeSummary } from "../src/backtest/report.js";
import { RULES, defineRule, ToolError, type Rule, type ToolCall } from "../src/watch/rules/index.js";
import { dayStart, type RuleContext } from "../src/watch/rules/types.js";

// ---- event files --------------------------------------------------------------------------

const VALID = {
  version: 1,
  id: "test-fire",
  title: "A fire",
  kind: "event",
  summary: "It burned.",
  citations: [{ title: "Report", url: "https://example.org/report", supports: "the date" }],
  place: { name: "Somewhere", bbox: [10, 10, 10.5, 10.5] },
  onset: "2023-08-08",
  widelyReported: "2023-08-09",
  window: { from: "2023-08-06", to: "2023-08-12" },
  rules: [{ name: "test_fire", params: { minDetections: 5 } }],
  expected: "should_detect",
};
const event = (over: Record<string, unknown> = {}): BacktestEvent => parseEvent({ ...VALID, ...over });

test("event schema: a valid event parses and gets a daily step", () => {
  const e = event();
  assert.equal(e.window.stepHours, 24);
  assert.equal(backtestEvent.safeParse(VALID).success, true);
});

test("event schema: what is refused", () => {
  const bad = (over: Record<string, unknown>, why: RegExp) => assert.throws(() => parseEvent({ ...VALID, ...over }), why);
  bad({ citations: [] }, /citations/);
  bad({ citations: [{ title: "x", url: "http://example.org", supports: "y" }] }, /https/);
  bad({ id: "Has Spaces" }, /id/);
  bad({ onset: "8 Aug 2023" }, /YYYY-MM-DD/);
  bad({ onset: null }, /say why in onsetNote/);
  bad({ window: { from: "2023-08-12", to: "2023-08-06" } }, /window\.from must not be after/);
  bad({ rules: undefined }, /a bbox place needs rules/);
  bad({ expected: "should_not_detect" }, /kind 'event' is expected to be detected/);
  bad({ kind: "control" }, /kind 'control' must be should_not_detect/);
  bad({ place: { name: "x", bbox: [10, 10, 9, 10.5] } }, /bbox|west|east/i);
});

test("event files: every shipped event is valid, cited, and names real rules", () => {
  const events = loadEvents("backtest/events");
  assert.ok(events.length >= 12, `only ${events.length} events`);
  const files = readdirSync("backtest/events").filter((f) => f.endsWith(".json"));
  for (const e of events) {
    assert.ok(files.includes(`${e.id}.json`), `${e.id}: file name must be <id>.json`);
    const aoi = eventAoi(e);
    assert.ok(aoi.rules.length > 0, `${e.id}: no rules`);
    for (const r of aoi.rules) assert.ok(RULES.has(r.name), `${e.id}: unknown rule ${r.name}`);
    assert.equal(aoi.control === true, e.expected === "should_not_detect", `${e.id}: control flag`);
    if (e.onset) assert.ok(e.window.from <= e.onset || e.notes, `${e.id}: the window opens after the onset without a note saying why`);
    for (const c of e.citations) assert.match(c.url, /^https:\/\/[^ ]+$/);
  }
  // The brief's set: both control areas over a full year, and at least one known false alarm.
  const controls = events.filter((e) => e.kind === "control");
  const places = new Set(controls.map((e) => ("aoi" in e.place ? e.place.aoi : "")));
  assert.ok(places.has("ctl-br-jau-core") && places.has("ctl-cd-salonga-core"));
  for (const c of controls) assert.ok(Date.parse(c.window.to) - Date.parse(c.window.from) >= 364 * 86_400_000, `${c.id}: not a full year`);
  assert.ok(events.some((e) => e.kind === "non_event"));
});

test("eventAoi: a watchlist place keeps the area's thresholds, narrowed to the event's rules", () => {
  const e = event({ kind: "control", expected: "should_not_detect", onset: null, onsetNote: "control", widelyReported: null, place: { watchlist: "controls.json", aoi: "ctl-br-jau-core" }, rules: [{ name: "forest_loss", params: { days: 60 } }] });
  const aoi = eventAoi(e);
  assert.equal(aoi.id, "ctl-br-jau-core");
  assert.deepEqual(aoi.rules, [{ name: "forest_loss", params: { days: 60, minConfidence: "high", minAlerts: 300, minHa: 25 } }]);
  assert.equal(aoi.control, true);
  assert.throws(() => eventAoi(event({ place: { watchlist: "controls.json", aoi: "nope" } })), /no AOI nope/);
});

test("stepInstants: the end of each day, inclusive, at the step given", () => {
  assert.deepEqual(stepInstants({ from: "2023-08-06", to: "2023-08-08", stepHours: 24 }), ["2023-08-06T23:59:59Z", "2023-08-07T23:59:59Z", "2023-08-08T23:59:59Z"]);
  assert.deepEqual(stepInstants({ from: "2025-07-01", to: "2025-07-20", stepHours: 168 }), ["2025-07-01T23:59:59Z", "2025-07-08T23:59:59Z", "2025-07-15T23:59:59Z"]);
  assert.equal(stepInstants({ from: "2025-11-01", to: "2026-10-31", stepHours: 24 }).length, 365);
});

// ---- replay -------------------------------------------------------------------------------

type Fire = { lat: number; lon: number; frp: number; acqDate: string; acqTime: string };
type Fires = { fires: Fire[] };
const blaze = (day: string, n = 6): Fire[] => Array.from({ length: n }, (_, i) => ({ lat: 10.2 + i * 0.01, lon: 10.2, frp: 40, acqDate: day, acqTime: "1200" }));

// A small rule with the shape of the real ones, so these tests do not move when a production
// rule changes: detect on a tool pull (memoised per sweep on the caller's identity, as the real
// rules do), confirm by another provider or by a later pass. It runs through the real kernel.
const memo = new WeakMap<ToolCall, Map<string, Promise<unknown>>>();
function shared(ctx: RuleContext, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const scope = (ctx.call as ToolCall & { base?: ToolCall }).base ?? ctx.call;
  const m = memo.get(scope) ?? new Map<string, Promise<unknown>>();
  memo.set(scope, m);
  const key = `${tool} ${JSON.stringify(args)}`;
  if (!m.has(key)) m.set(key, ctx.call(tool, args));
  return m.get(key)!;
}
const testFire: Rule = defineRule({
  name: "test_fire",
  version: "1.0",
  tier: 1,
  description: "Test rule: a cluster of fire detections.",
  blindSpots: ["It is a test rule."],
  requires: ["FIRMS_MAP_KEY"],
  ringKm: 0,
  defaults: { minDetections: 5 },
  async detect(ctx) {
    const r = (await shared(ctx, "fires_in", { bbox: ctx.aoi.bbox, dayRange: 2 })) as Fires;
    if (r.fires.length < Number(ctx.params.minDetections ?? 5)) return null;
    const latest = r.fires.map((f) => f.acqDate).sort().pop()!;
    const values = { detections: r.fires.length };
    return {
      title: `Fire cluster: ${r.fires.length} detections`,
      summary: "A cluster of detections.",
      observedAt: dayStart(latest),
      evidence: [{ id: `firms-test-${ctx.aoi.id}-${latest}`, kind: "alert", source: "firms-test", datetime: dayStart(latest), method: { name: "fires_in", version: "1.0", params: {} }, summary: `${r.fires.length} detections.`, values }],
      values,
    };
  },
  async confirm(ctx, candidate) {
    const ev = (await ctx.call("events", { bbox: ctx.aoi.bbox, days: 14 })) as { events: { id: string; title: string }[] };
    if (ev.events[0]) return { independence: "provider", signal: { id: `eonet-${ev.events[0].id}`, kind: "record", source: "nasa-eonet", datetime: ctx.now, method: { name: "events", version: "1.0", params: {} }, summary: `EONET: ${ev.events[0].title}.` } };
    const later = ((await ctx.call("fires_in", { bbox: ctx.aoi.bbox, dayRange: 1 })) as Fires).fires.filter((f) => dayStart(f.acqDate) > candidate.observedAt);
    if (later.length < 3) return null;
    const day = later[0]!.acqDate;
    return { independence: "revisit", signal: { id: `firms-test-${ctx.aoi.id}-${day}-revisit`, kind: "alert", source: "firms-test", datetime: dayStart(day), method: { name: "fires_in", version: "1.0", params: {} }, summary: `${later.length} detections again (${day}).`, values: { detections: later.length } } };
  },
});
const TEST_RULES = new Map([[testFire.name, testFire]]);

/** Scripted tools standing in for FIRMS and EONET: a fire that burns from `start` on. Records every call with the clock it saw. */
function world(start: string | null, o: { eonetFrom?: string } = {}) {
  const seen: { tool: string; pinned: string | null; ledgerEnv: string | undefined }[] = [];
  const call: ToolCall = async (tool, args) => {
    const today = asOfDay();
    seen.push({ tool, pinned: asOf(), ledgerEnv: process.env.EARTHDECK_LEDGER_DIR });
    if (!today) throw new ToolError(tool, "called without a pinned clock");
    if (tool === "fires_in") {
      const days = Number((args as { dayRange?: number }).dayRange ?? 1);
      const fires: Fire[] = [];
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.parse(`${today}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
        if (start && d >= start) fires.push(...blaze(d));
      }
      return { fires };
    }
    if (tool === "events") return { events: o.eonetFrom && today >= o.eonetFrom ? [{ id: "EONET_1", title: "Wildfire", category: "Wildfires", lastDate: `${today}T00:00:00Z`, link: "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_1" }] : [] };
    // The kernel's own context pulls (ENSO phase and the like) are optional: let them fail.
    throw new ToolError(tool, "not scripted");
  };
  return { call, seen };
}

const run = (e: BacktestEvent, call: ToolCall, extra: Partial<Parameters<typeof replayEvent>[2]> = {}) => replayEvent(e, eventAoi(e), { rules: TEST_RULES, call, hasKey: () => true, ...extra });

test("replay: a fire is opened on the day it starts and confirmed by the next pass; the clock is pinned for every call", async () => {
  const envBefore = process.env.EARTHDECK_LEDGER_DIR;
  const real = ledgerDir();
  const { call, seen } = world("2023-08-08");
  const r = await run(event(), call);

  assert.equal(r.outcome, "caught");
  assert.equal(r.pass, true);
  assert.equal(r.detected, true);
  assert.equal(r.firstOpened, "2023-08-08");
  assert.equal(r.firstConfirmed, "2023-08-09");
  assert.deepEqual(r.lagDays, { openedVsOnset: 0, confirmedVsOnset: 1, openedVsReported: -1, confirmedVsReported: 0 });
  assert.equal(r.secondSignal?.independence, "revisit");
  assert.deepEqual(r.timeline, [
    { day: "2023-08-08", rule: "test_fire", what: "opened" },
    { day: "2023-08-09", rule: "test_fire", what: "confirmed" },
  ]);
  // Stopped once confirmed: 6, 7, 8, 9 August, not the 10th–12th.
  assert.deepEqual(r.sweeps, { planned: 7, run: 4, stoppedEarly: "every expected rule confirmed" });
  assert.equal(r.rules[0]!.version, "1.0");
  assert.deepEqual(r.rules[0]!.sweeps, { ran: 4, gaps: 0, skipped: 0 });

  // Every tool call saw a pinned clock inside the window, never the real one.
  assert.ok(seen.filter((s) => s.tool === "fires_in").length >= 4);
  for (const s of seen) assert.match(s.pinned ?? "", /^2023-08-0[6-9]T23:59:59\.000Z$/);
  // Isolation: tools saw a scratch ledger, not the real one; afterwards the env is back and the scratch is gone.
  const scratch = new Set(seen.map((s) => s.ledgerEnv));
  assert.equal(scratch.size, 1);
  const dir = [...scratch][0]!;
  assert.notEqual(dir, real);
  assert.match(dir, /earthdeck-backtest-/);
  assert.equal(existsSync(dir), false);
  assert.equal(process.env.EARTHDECK_LEDGER_DIR, envBefore);
  assert.equal(asOf(), null);
});

test("replay: a different provider confirming is reported as the second signal", async () => {
  const { call } = world("2023-08-08", { eonetFrom: "2023-08-08" });
  const r = await run(event(), call);
  assert.equal(r.outcome, "caught");
  assert.equal(r.firstConfirmed, "2023-08-08"); // EONET already lists it on the day
  assert.equal(r.secondSignal?.independence, "provider");
  assert.equal(r.secondSignal?.source, "nasa-eonet");
});

test("replay: nothing burning is a miss for an event and correct for a control", async () => {
  const missed = await run(event(), world(null).call);
  assert.equal(missed.outcome, "missed");
  assert.equal(missed.pass, false);
  assert.deepEqual(missed.lagDays, { openedVsOnset: null, confirmedVsOnset: null, openedVsReported: null, confirmedVsReported: null });
  assert.equal(missed.sweeps.run, 7);

  const control = event({ kind: "control", expected: "should_not_detect", onset: null, onsetNote: "control", widelyReported: null });
  const quiet = await run(control, world(null).call);
  assert.equal(quiet.outcome, "quiet");
  assert.equal(quiet.pass, true);
});

test("replay: a control that fires is a false confirmation, and its whole window is still run", async () => {
  const control = event({ kind: "non_event", expected: "should_not_detect", onset: null, onsetNote: "seasonal burning", widelyReported: null });
  const r = await run(control, world("2023-08-07").call);
  assert.equal(r.outcome, "false_confirmation");
  assert.equal(r.pass, false);
  assert.equal(r.firstOpened, "2023-08-07");
  assert.equal(r.sweeps.run, 7);
  assert.equal(r.sweeps.stoppedEarly, null);
});

test("replay: opened but never confirmed", async () => {
  // One day of fire only: no later pass, no EONET event.
  const oneDay: ToolCall = async (tool, args) => {
    if (tool === "events") return { events: [] };
    if (tool !== "fires_in") throw new ToolError(tool, "not scripted");
    const days = Number((args as { dayRange?: number }).dayRange ?? 1);
    const today = asOfDay()!;
    const inWindow = today === "2023-08-08" || (days >= 2 && today === "2023-08-09");
    return { fires: inWindow ? blaze("2023-08-08") : [] };
  };
  const r = await run(event(), oneDay);
  assert.equal(r.outcome, "opened_not_confirmed");
  assert.equal(r.pass, false);
  assert.equal(r.firstOpened, "2023-08-08");
  assert.equal(r.firstConfirmed, null);
});

test("replay: a source that cannot serve the past is reported as not backtestable, not as a miss", async () => {
  const call: ToolCall = async (tool) => {
    // What a client does: record the reason (here with the day in it), then fail the tool.
    throw new ToolError(tool, new NotBacktestable("open-meteo-forecast", `the forecast endpoint answers for today only, not for ${asOfDay()}`).message);
  };
  const r = await run(event(), call);
  assert.equal(r.outcome, "not_backtestable");
  // Seven days, one reason: listed once, with the first day it was met.
  assert.deepEqual(r.notBacktestable, [{ source: "open-meteo-forecast", reason: "the forecast endpoint answers for today only, not for 2023-08-06" }]);
  assert.equal(r.pass, null);
  assert.equal(r.rules[0]!.status, "not_backtestable");
  assert.deepEqual(r.rules[0]!.sweeps, { ran: 0, gaps: 7, skipped: 0 });
  assert.match(r.rules[0]!.problems[0]!.message, /not backtestable/);
});

test("replay: a denied provider means 'not run'; a spent budget means 'incomplete'", async () => {
  const { call, seen } = world("2023-08-08");
  const denied = await run(event(), call, { deny: ["firms"] });
  assert.equal(denied.outcome, "not_run");
  assert.equal(denied.pass, null);
  assert.equal(seen.length, 0); // never asked
  assert.match(denied.rules[0]!.problems[0]!.message, /quota:firms/);

  const net = { snapshot: () => ({ firms: { network: 3, cached: 0, distinct: 3 } }), budgetSpent: "firms" as const, offlineMisses: 0 };
  const cut = await run(event(), world(null).call, { net });
  assert.equal(cut.outcome, "incomplete");
  assert.equal(cut.pass, null);
  assert.equal(cut.sweeps.run, 1);
  assert.match(cut.sweeps.stoppedEarly ?? "", /call budget for firms/);
});

test("replay: the flare registry's pinned files are copied beside the scratch ledger; the real folder is not the one used", async (t) => {
  const real = mkdtempSync(join(tmpdir(), "bt-real-ledger-"));
  mkdirSync(join(real, "registry"));
  writeFileSync(join(real, "registry", "pinned.kml.gz"), "x");
  const saved = process.env.EARTHDECK_LEDGER_DIR;
  process.env.EARTHDECK_LEDGER_DIR = real;
  t.after(() => {
    if (saved === undefined) delete process.env.EARTHDECK_LEDGER_DIR;
    else process.env.EARTHDECK_LEDGER_DIR = saved;
    rmSync(real, { recursive: true, force: true });
  });
  const seen = new Set<string>();
  const call: ToolCall = async (tool) => {
    const dir = process.env.EARTHDECK_LEDGER_DIR!;
    seen.add(`${dir !== real} ${existsSync(join(dir, "registry", "pinned.kml.gz"))}`);
    if (tool === "fires_in") return { fires: [] };
    throw new ToolError(tool, "not scripted");
  };
  await run(event(), call);
  assert.deepEqual([...seen], ["true true"]);
  assert.equal(process.env.EARTHDECK_LEDGER_DIR, real);
  assert.deepEqual(readdirSync(real), ["registry"]); // nothing was written to the real ledger
});

test("replay: a fresh tool caller per sweep (rules memoise per sweep on its identity)", async () => {
  // If the harness handed the kernel one caller for the whole replay, the rule's per-sweep
  // memo would serve day 1's (empty) answer on every later day and the fire would be missed.
  const { call, seen } = world("2023-08-08");
  const r = await run(event(), call);
  assert.equal(r.outcome, "caught");
  assert.deepEqual([...new Set(seen.filter((s) => s.tool === "fires_in").map((s) => s.pinned!.slice(0, 10)))], ["2023-08-06", "2023-08-07", "2023-08-08", "2023-08-09"]);
});

test("replay: the shipped events run through the production rule table", async () => {
  // Every rule an event names is registered, and the harness reaches it through the kernel:
  // with no tool scripted, each rule fails as a coverage gap or stays quiet — nothing opens.
  const e = loadEvents("backtest/events").find((x) => x.id === "maui-lahaina-fire-2023")!;
  const short = { ...e, window: { ...e.window, to: e.window.from } };
  const r = await replayEvent(short, eventAoi(short), { rules: RULES, hasKey: () => true, call: async (tool) => Promise.reject(new ToolError(tool, "not scripted")) });
  assert.equal(r.rules[0]!.rule, "fires_in_protected");
  assert.equal(r.rules[0]!.version, RULES.get("fires_in_protected")!.version);
  assert.equal(r.detected, false);
  assert.deepEqual(r.rules[0]!.sweeps, { ran: 0, gaps: 1, skipped: 0 });
});

// ---- report -------------------------------------------------------------------------------

test("report: totals, tables, lag columns and the 'could not be replayed' section", async () => {
  const caught = await run(event({ notes: "Read the lag against the second date." }), world("2023-08-08").call);
  assert.equal(caught.notes, "Read the lag against the second date.");
  const control = await run(event({ id: "test-control", title: "Quiet | place", kind: "control", expected: "should_not_detect", onset: null, onsetNote: "control", widelyReported: null }), world("2023-08-07").call);
  const blind: EventResult = { ...(await run(event({ id: "test-blind" }), world(null).call)), outcome: "not_backtestable", pass: null, notBacktestable: [{ source: "open-meteo-forecast", reason: "forecasts as issued are not served" }], apiCalls: { firms: { network: 4, cached: 2, distinct: 5 } } };

  const s = summarize([control, blind, caught], { test_fire: "1.0" }, "2026-12-22T12:00:00Z");
  assert.equal(s.schema, REPORT_SCHEMA);
  assert.deepEqual(s.totals.shouldDetect, { total: 2, caught: 1, openedNotConfirmed: 0, missed: 0, notJudged: 1 });
  assert.deepEqual(s.totals.shouldNotDetect, { total: 1, quiet: 0, falseCandidates: 0, falseConfirmations: 1, notJudged: 0 });
  assert.deepEqual(s.totals.apiCalls, { firms: { network: 4, cached: 2, distinct: 5 } });
  assert.match(renderMarkdown(s), /- How to read it: Read the lag against the second date\./);
  assert.match(renderMarkdown(s), /API requests needed\*\* \(distinct requests[^)]*\): firms 5\./);
  assert.deepEqual(s.notBacktestable, [{ source: "open-meteo-forecast", reason: "forecasts as issued are not served", events: ["test-blind"] }]);
  assert.deepEqual(s.events.map((e) => e.expected), ["should_detect", "should_detect", "should_not_detect"]); // events first, controls last

  const md = renderMarkdown(s);
  assert.match(md, /\| A fire \(2023-08-06 … 2023-08-12\) \| test_fire@1\.0 \| caught \| 2023-08-08 \| 2023-08-09 \| 0 \/ -1 \| \+1 \/ 0 \| revisit: firms-test \|/);
  assert.match(md, /\| Quiet \\\| place \(2023-08-06 … 2023-08-12\) \| test_fire@1\.0 \| FALSE CONFIRMATION \| 2023-08-07 \|/);
  assert.match(md, /## What could not be replayed\n\n- \*\*open-meteo-forecast\*\* — forecasts as issued are not served \(test-blind\)/);
  assert.match(md, /\[Report\]\(https:\/\/example\.org\/report\)/);

  const dir = mkdtempSync(join(tmpdir(), "bt-report-"));
  try {
    writeEventResult(dir, caught);
    writeEventResult(dir, control);
    const written = writeSummary(dir, { test_fire: "1.0" });
    assert.equal(written.totals.events, 2);
    assert.deepEqual(readdirSync(dir).sort(), ["summary.json", "summary.md", "test-control.json", "test-fire.json"]);
    assert.equal(JSON.parse(readFileSync(join(dir, "summary.json"), "utf8")).schema, REPORT_SCHEMA);
    // Re-running one event rewrites its file; the summary is rebuilt from all of them.
    writeEventResult(dir, { ...caught, outcome: "missed", pass: false });
    assert.equal(writeSummary(dir, {}).totals.shouldDetect.missed, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the command, with the real tools -------------------------------------------------------

test("cli --offline: with an empty cache nothing is sent, the event is 'not run', and the exit code says so", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bt-cli-"));
  const realFetch = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = (async () => (sent++, new Response("should never be asked", { status: 500 }))) as typeof fetch;
  const write = process.stdout.write.bind(process.stdout);
  const lines: string[] = [];
  process.stdout.write = ((s: string) => (lines.push(String(s)), true)) as typeof process.stdout.write;
  try {
    // The real sea-ice event through the real in-process tools: one whole-history file, no key.
    await runBacktestCli(["--event", "antarctic-sea-ice-record-2023.json", "--out", join(dir, "out"), "--cache", join(dir, "cache"), "--offline"]);
  } finally {
    process.stdout.write = write;
    globalThis.fetch = realFetch;
  }
  try {
    assert.equal(process.exitCode, 1);
    assert.equal(sent, 0);
    assert.match(lines.join(""), /offline: \d+ request\(s\) had no cached response/);
    const r = JSON.parse(readFileSync(join(dir, "out", "antarctic-sea-ice-record-2023.json"), "utf8")) as EventResult;
    assert.equal(r.outcome, "not_run");
    assert.equal(r.pass, null);
    assert.match(r.rules[0]!.problems[0]!.message, /offline: no cached response/);
    assert.equal(globalThis.fetch, realFetch); // the guarded fetch was uninstalled
  } finally {
    process.exitCode = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
});
