// The scheduled Lambda runner's AWS-free core: payload validation, S3 key ↔ path mapping,
// site headers, the ledger upload guard, and the orchestration against stubbed deps.
// No AWS SDK is loaded and no AWS call is made here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  availableJobs,
  cacheControlFor,
  checkpointArchiveKey,
  cliArgs,
  contentTypeFor,
  envFromParameters,
  ledgerKey,
  ledgerRelPath,
  parsePayload,
  runPayload,
  stepsFor,
  sweepTiming,
  watchlistPaths,
  syncPlan,
  uploadDecision,
  CACHE_DEFAULT,
  CACHE_IMMUTABLE,
  CACHE_SHORT,
  type Exec,
  type ObjectStore,
  type RunnerConfig,
  type RunnerDeps,
  assetPruneKeys,
  sitePruneKeys,
  SITE_ASSETS_KEY,
} from "../src/runner/core.js";
import { metricsFor, type Metric } from "../src/runner/metrics.js";

test("parsePayload accepts the scheduled shapes (object or JSON string)", () => {
  assert.deepEqual(parsePayload({ job: "sweep", watchlist: "amazon" }), { job: "sweep", watchlist: "amazon" });
  assert.deepEqual(parsePayload('{"job":"sweep","watchlist":"congo-borneo","dryRun":true}'), { job: "sweep", watchlist: "congo-borneo", dryRun: true });
  assert.deepEqual(parsePayload({ job: "analyst" }), { job: "analyst" });
  assert.deepEqual(parsePayload({ job: "export" }), { job: "export" });
  assert.deepEqual(parsePayload({ job: "all" }), { job: "all" });
});

test("parsePayload rejects bad jobs, watchlists, extra keys, and misplaced flags", () => {
  assert.throws(() => parsePayload({ job: "deploy" }), /payload: job/);
  assert.throws(() => parsePayload({ job: "sweep", watchlist: "../etc" }), /payload: watchlist/);
  assert.throws(() => parsePayload({ job: "sweep", extra: 1 }), /payload/);
  assert.throws(() => parsePayload({ job: "export", dryRun: true }), /dryRun is only valid/);
  assert.throws(() => parsePayload({ job: "analyst", watchlist: "amazon" }), /watchlist is only valid/);
  assert.throws(() => parsePayload("{nope"), /not valid JSON/);
  assert.throws(() => parsePayload(null), /payload/);
});

test("stepsFor + cliArgs map payloads to CLI invocations", () => {
  assert.deepEqual(cliArgs({ job: "sweep", watchlist: "methane", dryRun: true }, "/tmp/site"), ["watch", "--once", "--dry-run", "--watchlist", "watchlists/methane.json"]);
  assert.deepEqual(cliArgs({ job: "sweep", dryRun: false }, "/tmp/site"), ["watch", "--once", "--watchlist", "watchlists"]);
  assert.deepEqual(cliArgs({ job: "analyst", dryRun: false }, "/tmp/site"), ["analyst", "--once"]);
  delete process.env.EARTHDECK_SITE_URL;
  delete process.env.EARTHDECK_CONTACT;
  assert.deepEqual(cliArgs({ job: "export", dryRun: false }, "/tmp/site"), ["watch", "export", "--out", "/tmp/site", "--trust", "TRUST.md"]);
  process.env.EARTHDECK_SITE_URL = "https://example.org";
  process.env.EARTHDECK_CONTACT = "me@example.org"; // never forwarded: the site is anonymous
  process.env.EARTHDECK_REPLY_URL = "https://abc.lambda-url.us-east-1.on.aws/";
  assert.deepEqual(cliArgs({ job: "export", dryRun: false }, "/tmp/site", "/tmp/replies"), ["watch", "export", "--out", "/tmp/site", "--base-url", "https://example.org", "--reply-url", "https://abc.lambda-url.us-east-1.on.aws/", "--replies", "/tmp/replies", "--trust", "TRUST.md"]);
  assert.deepEqual(cliArgs({ job: "analyst", dryRun: false }, "/tmp/site", "/tmp/replies"), ["analyst", "--once", "--replies", "/tmp/replies"]);
  delete process.env.EARTHDECK_SITE_URL;
  delete process.env.EARTHDECK_CONTACT;
  delete process.env.EARTHDECK_REPLY_URL;
  const all = stepsFor({ job: "all" });
  assert.deepEqual(all.map((s) => s.watchlist ?? s.job), ["amazon", "congo-borneo", "controls", "methane", "flaring", "indicators", "weather", "good-news", "marine", "analyst", "export"]);
  assert.ok(all.every((s) => !s.dryRun));
});

test("availableJobs probes --help for optional subcommands", () => {
  assert.deepEqual(availableJobs("terrakeep watch --once    sweep"), { sweep: true, analyst: false, export: false, digest: true, discover: true, corrections: false });
  assert.deepEqual(availableJobs("terrakeep analyst --once\nterrakeep watch export --out DIR\nterrakeep corrections apply <file>"), { sweep: true, analyst: true, export: true, digest: true, discover: true, corrections: true });
});

// ── corrections: the one job that applies a reviewed corrections file with the signing key ──

const CORRECTIONS = { version: 1, corrections: [{ findingId: "01923e5a-0000-7000-8000-000000000001", action: "retract", reason: "The fires were outside the park boundary." }] };

test("corrections payload: needs the file and a neutral reviewer handle; dryRun allowed", () => {
  assert.deepEqual(parsePayload({ job: "corrections", reviewer: "audit-2026-12-22", corrections: CORRECTIONS, dryRun: true }), { job: "corrections", reviewer: "audit-2026-12-22", corrections: CORRECTIONS, dryRun: true });
  assert.throws(() => parsePayload({ job: "corrections", corrections: CORRECTIONS }), /needs corrections and reviewer/);
  assert.throws(() => parsePayload({ job: "corrections", reviewer: "audit-2026-12-22" }), /needs corrections and reviewer/);
  assert.throws(() => parsePayload({ job: "corrections", reviewer: "Jane Doe", corrections: CORRECTIONS }), /neutral handle/);
  assert.throws(() => parsePayload({ job: "sweep", reviewer: "audit-2026-12-22", corrections: CORRECTIONS }), /only it takes them/);
  const [step] = stepsFor(parsePayload({ job: "corrections", reviewer: "audit-2026-12-22", corrections: CORRECTIONS }));
  assert.deepEqual(cliArgs(step!, "/tmp/earthdeck/site"), ["corrections", "apply", "/tmp/earthdeck/corrections.json", "--reviewer", "audit-2026-12-22"]);
  assert.deepEqual(cliArgs({ ...step!, dryRun: true }, "/tmp/earthdeck/site").slice(-1), ["--dry-run"]);
});

test("corrections job: writes the file for the CLI, verifies, uploads the ledger; a dry run uploads nothing and returns the whole plan", async () => {
  const help = "terrakeep watch --once\nterrakeep corrections apply <file.json> --reviewer <handle> [--dry-run]";
  let seen: unknown;
  const h = harness({
    help,
    job: (args, dir) => {
      seen = JSON.parse(readFileSync(args[2]!, "utf8"));
      if (!args.includes("--dry-run")) appendEntry(dir, "retracted");
      return 0;
    },
  });
  await h.store.put("state", "ledger/entries.jsonl", Buffer.from("e1\n"));
  await h.store.put("state", "ledger/checkpoint", Buffer.from("cp e1\n"));
  const dry = await runPayload(parsePayload({ job: "corrections", reviewer: "audit-2026-12-22", corrections: CORRECTIONS, dryRun: true }), h.cfg, h.deps);
  assert.equal(dry.ok, true);
  assert.equal(dry.steps[0]!.uploaded, false);
  assert.equal(dry.steps[0]!.outputTail, "ran");
  assert.deepEqual(seen, CORRECTIONS);
  assert.equal(h.store.text("state", "ledger/entries.jsonl"), "e1\n");
  assert.deepEqual(h.calls.map((c) => c[0]), ["--help", "corrections"]);

  const real = await runPayload(parsePayload({ job: "corrections", reviewer: "audit-2026-12-22", corrections: CORRECTIONS }), h.cfg, h.deps);
  assert.equal(real.ok, true);
  assert.equal(real.steps[0]!.uploaded, true);
  assert.equal(real.steps[0]!.entriesAfter, 2);
  assert.equal(h.store.text("state", "ledger/entries.jsonl"), "e1\nretracted\n");
  assert.deepEqual(h.calls.slice(-2), [["corrections", "apply", join(h.cfg.siteDir, "..", "corrections.json"), "--reviewer", "audit-2026-12-22"], ["ledger", "verify"]]);
  h.cleanup();
});

test("corrections job: refused without the signing key, unavailable on an older build, and nothing uploaded when verify fails", async () => {
  const payload = parsePayload({ job: "corrections", reviewer: "audit-2026-12-22", corrections: CORRECTIONS });
  const noKey = harness({ help: "terrakeep corrections apply" }, {});
  assert.match((await runPayload(payload, noKey.cfg, noKey.deps)).steps[0]!.reason ?? "", /EARTHDECK_LEDGER_KEY missing/);
  noKey.cleanup();
  const old = harness({ help: "terrakeep watch --once" });
  assert.equal((await runPayload(payload, old.cfg, old.deps)).steps[0]!.status, "unavailable");
  old.cleanup();
  const bad = harness({ help: "terrakeep corrections apply", job: (_a, dir) => (appendEntry(dir, "x"), 0), verifyExit: 1 });
  await bad.store.put("state", "ledger/entries.jsonl", Buffer.from("e1\n"));
  const r = await runPayload(payload, bad.cfg, bad.deps);
  assert.equal(r.ok, false);
  assert.equal(bad.store.text("state", "ledger/entries.jsonl"), "e1\n");
  bad.cleanup();
});

test("post-job verify: an empty ledger is only tolerated when it was empty before and after", async () => {
  const h = harness({});
  await runPayload({ job: "sweep" }, h.cfg, h.deps);
  assert.deepEqual(h.calls.at(-1), ["ledger", "verify", "--allow-empty"]);
  h.cleanup();
});

test("envFromParameters maps /earthdeck/* to env names and ignores the rest", () => {
  const env = envFromParameters("/earthdeck", [
    { name: "/earthdeck/GFW_API_KEY", value: "g" },
    { name: "/earthdeck/ledger-key", value: "seed" },
    { name: "/earthdeck/weird-name", value: "x" },
    { name: "/other/FIRMS_MAP_KEY", value: "no" },
  ]);
  assert.deepEqual(env, { GFW_API_KEY: "g", EARTHDECK_LEDGER_KEY: "seed" });
});

test("ledger key ↔ path mapping excludes the archive, the private key, temp files and traversal", () => {
  assert.equal(ledgerRelPath("ledger/entries.jsonl"), "entries.jsonl");
  assert.equal(ledgerRelPath("ledger/tile/0/x001.p/3"), "tile/0/x001.p/3");
  assert.equal(ledgerRelPath("ledger/watch/journal.jsonl"), "watch/journal.jsonl");
  assert.equal(ledgerRelPath("ledger/checkpoints/2026-09-26T00-00-00Z"), null);
  assert.equal(ledgerRelPath("ledger/ledger.key"), null);
  assert.equal(ledgerRelPath("ledger/checkpoint.tmp"), null);
  assert.equal(ledgerRelPath("ledger/../state/heartbeat.json"), null);
  assert.equal(ledgerRelPath("ledger/"), null);
  assert.equal(ledgerRelPath("state/heartbeat.json"), null);
  assert.equal(ledgerKey("checkpoint"), "ledger/checkpoint");
  assert.equal(ledgerKey("ledger.key"), null);
  assert.equal(ledgerKey("checkpoints/x"), null);
  assert.equal(checkpointArchiveKey(new Date("2026-09-26T06:00:12.345Z")), "ledger/checkpoints/2026-09-26T06-00-12Z");
});

test("content-type and cache-control choosers", () => {
  assert.equal(contentTypeFor("index.html"), "text/html; charset=utf-8");
  assert.equal(contentTypeFor("watch/assets/index-B8CLGuF_.js"), "text/javascript; charset=utf-8");
  assert.equal(contentTypeFor("api/findings.json"), "application/json; charset=utf-8");
  assert.equal(contentTypeFor("ledger/checkpoint"), "text/plain; charset=utf-8");
  assert.equal(contentTypeFor("ledger/tile/0/000"), "application/octet-stream");
  assert.equal(contentTypeFor("img/a.PNG"), "image/png");

  assert.equal(cacheControlFor("index.html"), CACHE_SHORT);
  assert.equal(cacheControlFor("watch/index.html"), CACHE_SHORT);
  assert.equal(cacheControlFor("api/findings.json"), CACHE_SHORT);
  assert.equal(cacheControlFor("ledger/checkpoint"), CACHE_SHORT);
  assert.equal(cacheControlFor("assets/index-B8CLGuF_.js"), CACHE_IMMUTABLE);
  assert.equal(cacheControlFor("watch/assets/index-BkMkhwHR.css"), CACHE_IMMUTABLE);
  assert.equal(cacheControlFor("favicon.ico"), CACHE_DEFAULT);
  assert.equal(cacheControlFor("assets/logo.svg"), CACHE_DEFAULT); // not hashed
});

test("uploadDecision: only a verified, non-shrinking, non-dry ledger goes back", () => {
  assert.equal(uploadDecision({ dryRun: true, verifyExit: 0, entriesBefore: 1, entriesAfter: 2 }).upload, false);
  assert.equal(uploadDecision({ dryRun: false, verifyExit: 1, entriesBefore: 1, entriesAfter: 2 }).upload, false);
  assert.equal(uploadDecision({ dryRun: false, verifyExit: null, entriesBefore: 1, entriesAfter: 2 }).upload, false);
  assert.equal(uploadDecision({ dryRun: false, verifyExit: 0, entriesBefore: 5, entriesAfter: 4 }).upload, false);
  assert.deepEqual(uploadDecision({ dryRun: false, verifyExit: 0, entriesBefore: 5, entriesAfter: 5 }), { upload: true, reason: "verified, no new entries" });
  assert.deepEqual(uploadDecision({ dryRun: false, verifyExit: 0, entriesBefore: 5, entriesAfter: 7 }), { upload: true, reason: "verified, +2 entries" });
});

test("syncPlan uploads changed files, deletes vanished ones, never touches the key", () => {
  const before = new Map([["entries.jsonl", "a"], ["tile/0/000.p/1", "b"], ["checkpoint", "c"]]);
  const after = new Map([["entries.jsonl", "a2"], ["tile/0/000.p/2", "d"], ["checkpoint", "c"], ["ledger.key", "k"]]);
  assert.deepEqual(syncPlan(before, after), { put: ["entries.jsonl", "tile/0/000.p/2"], remove: ["tile/0/000.p/1"] });
});

// ── orchestration with stubs ────────────────────────────────────────────────────────────

class MemStore implements ObjectStore {
  objects = new Map<string, { body: Buffer; contentType?: string; cacheControl?: string }>();
  async list(bucket: string, prefix: string) {
    return [...this.objects.keys()].filter((k) => k.startsWith(`${bucket}/${prefix}`)).map((k) => k.slice(bucket.length + 1));
  }
  async get(bucket: string, key: string) {
    const o = this.objects.get(`${bucket}/${key}`);
    if (!o) throw new Error(`NoSuchKey ${key}`);
    return o.body;
  }
  async put(bucket: string, key: string, body: Buffer, opts: { contentType?: string; cacheControl?: string } = {}) {
    this.objects.set(`${bucket}/${key}`, { body, ...opts });
  }
  async remove(bucket: string, keys: string[]) {
    for (const k of keys) this.objects.delete(`${bucket}/${k}`);
  }
  text(bucket: string, key: string) {
    return this.objects.get(`${bucket}/${key}`)?.body.toString("utf8");
  }
}

interface FakeCli {
  help?: string;
  job?: (args: string[], dir: string, site: string) => number;
  verifyExit?: number;
}

function harness(cli: FakeCli, env: NodeJS.ProcessEnv = { EARTHDECK_LEDGER_KEY: "seed" }) {
  const root = mkdtempSync(join(tmpdir(), "earthdeck-runner-"));
  const store = new MemStore();
  const calls: string[][] = [];
  let invalidations = 0;
  const sent: Metric[] = [];
  const mails: { subject: string; message: string }[] = [];
  const cfg: RunnerConfig = {
    stateBucket: "state",
    siteBucket: "site",
    distributionId: "E123",
    ledgerDir: join(root, "ledger"),
    siteDir: join(root, "site"),
    env,
    budgetMs: () => 600_000,
  };
  const exec: Exec = async (args, opts) => {
    calls.push(args);
    assert.ok(args[0] === "--help" || opts.env.EARTHDECK_LEDGER_DIR === cfg.ledgerDir);
    if (args[0] === "--help") return { code: 0, output: cli.help ?? "terrakeep watch --once" };
    if (args[0] === "ledger") return { code: cli.verifyExit ?? 0, output: "verify" };
    return { code: cli.job ? cli.job(args, cfg.ledgerDir, cfg.siteDir) : 0, output: "ran" };
  };
  const deps: RunnerDeps = {
    store,
    invalidateAll: async () => void invalidations++,
    putMetrics: async (data) => void sent.push(...data),
    sumMetric: async (name, dims) => (name === "JobFailure" && dims.Job === "analyst" ? 7 : 0),
    notify: async (subject, message) => void mails.push({ subject, message }),
    exec,
    log: () => {},
    now: () => new Date("2026-09-26T06:00:00Z"),
  };
  return { cfg, deps, store, calls, sent, mails, counts: () => ({ invalidations, metrics: sent.filter((m) => m.name === "JobSuccess" && !m.dims).length }), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const appendEntry = (dir: string, line: string) => {
  appendFileSync(join(dir, "entries.jsonl"), `${line}\n`);
  writeFileSync(join(dir, "checkpoint"), `cp ${line}\n`);
};

test("sweep: download → run → verify → upload changes + archive checkpoint → heartbeat + metric", async () => {
  const h = harness({
    job: (_args, dir) => {
      appendEntry(dir, "e2");
      mkdirSync(join(dir, "tile/0"), { recursive: true });
      writeFileSync(join(dir, "tile/0/000"), "t");
      rmSync(join(dir, "tile/old"));
      return 0;
    },
  });
  await h.store.put("state", "ledger/entries.jsonl", Buffer.from("e1\n"));
  await h.store.put("state", "ledger/checkpoint", Buffer.from("cp e1\n"));
  await h.store.put("state", "ledger/tile/old", Buffer.from("x"));
  await h.store.put("state", "ledger/checkpoints/2026-01-01T00-00-00Z", Buffer.from("old cp"));
  const r = await runPayload({ job: "sweep", watchlist: "amazon" }, h.cfg, h.deps);
  assert.equal(r.ok, true);
  const s = r.steps[0]!;
  assert.equal(s.status, "ok");
  assert.equal(s.uploaded, true);
  assert.equal(s.entriesBefore, 1);
  assert.equal(s.entriesAfter, 2);
  assert.equal(s.filesDeleted, 1);
  assert.equal(h.store.text("state", "ledger/entries.jsonl"), "e1\ne2\n");
  assert.equal(h.store.text("state", "ledger/tile/old"), undefined);
  assert.equal(h.store.text("state", "ledger/checkpoints/2026-09-26T06-00-00Z"), "cp e2\n");
  assert.equal(h.store.text("state", "ledger/checkpoints/2026-01-01T00-00-00Z"), "old cp"); // archive untouched
  assert.deepEqual(h.calls.map((c) => c[0]), ["--help", "watch", "ledger"]);
  assert.deepEqual(h.calls[1], ["watch", "--once", "--watchlist", "watchlists/amazon.json"]);
  assert.match(h.store.text("state", "state/heartbeat.json") ?? "", /"job": "sweep"/);
  assert.equal(h.counts().metrics, 1);
  h.cleanup();
});

test("sweep: a failed verify uploads nothing and emits no metric", async () => {
  const h = harness({ job: (_a, dir) => (appendEntry(dir, "bad"), 0), verifyExit: 1 });
  await h.store.put("state", "ledger/entries.jsonl", Buffer.from("e1\n"));
  const r = await runPayload({ job: "sweep", watchlist: "controls" }, h.cfg, h.deps);
  assert.equal(r.ok, false);
  assert.equal(r.steps[0]!.uploaded, false);
  assert.match(r.steps[0]!.reason ?? "", /verify failed/);
  assert.equal(h.store.text("state", "ledger/entries.jsonl"), "e1\n");
  assert.equal(h.store.text("state", "state/heartbeat.json"), undefined);
  assert.equal(h.counts().metrics, 0);
  h.cleanup();
});

test("sweep: fresh ledger (nothing in S3) works; a crashed sweep keeps verified entries but fails the job", async () => {
  const h = harness({ job: (_a, dir) => (appendEntry(dir, "e1"), 1) });
  const r = await runPayload({ job: "sweep" }, h.cfg, h.deps);
  assert.equal(r.ok, false);
  assert.equal(r.steps[0]!.uploaded, true);
  assert.equal(h.store.text("state", "ledger/entries.jsonl"), "e1\n");
  assert.equal(h.counts().metrics, 0);
  h.cleanup();
});

test("dry-run sweep never writes to S3 and never runs verify", async () => {
  const h = harness({ job: () => 0 });
  const r = await runPayload({ job: "sweep", watchlist: "flaring", dryRun: true }, h.cfg, h.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls.map((c) => c[0]), ["--help", "watch"]);
  assert.equal(h.store.objects.size, 0);
  assert.equal(h.counts().metrics, 0);
  h.cleanup();
});

test("writing jobs refuse to run without the production ledger key", async () => {
  const h = harness({ job: () => 0 }, {});
  const r = await runPayload({ job: "sweep", watchlist: "amazon" }, h.cfg, h.deps);
  assert.equal(r.ok, false);
  assert.match(r.steps[0]!.reason ?? "", /EARTHDECK_LEDGER_KEY missing/);
  assert.deepEqual(h.calls.map((c) => c[0]), ["--help"]);
  h.cleanup();
});

test("analyst/export missing from the build → 'unavailable', not a failure", async () => {
  const h = harness({});
  const r = await runPayload({ job: "export" }, h.cfg, h.deps);
  assert.equal(r.ok, true);
  assert.equal(r.steps[0]!.status, "unavailable");
  assert.match(r.steps[0]!.reason ?? "", /not available in this build/);
  assert.equal(h.counts().metrics, 0);
  h.cleanup();
});

test("export: a directory that holds an owner preview of the flaring record is never uploaded", async () => {
  const h = harness({
    help: "terrakeep watch export --out DIR",
    job: (_a, _dir, site) => {
      mkdirSync(site, { recursive: true });
      writeFileSync(join(site, "index.html"), "<h1>hi</h1>");
      writeFileSync(join(site, "OWNER-PREVIEW-DO-NOT-PUBLISH"), "x");
      return 0;
    },
  });
  const r = await runPayload({ job: "export" }, h.cfg, h.deps);
  assert.equal(r.ok, false);
  assert.match(r.steps[0]!.reason ?? "", /owner preview of the flaring record; nothing was uploaded/);
  assert.equal([...h.store.objects.keys()].some((k) => k.startsWith("site/")), false);
  h.cleanup();
});

test("export: uploads the site with headers, then invalidates", async () => {
  const h = harness({
    help: "terrakeep watch export --out DIR",
    job: (_a, _dir, site) => {
      mkdirSync(join(site, "watch/assets"), { recursive: true });
      writeFileSync(join(site, "index.html"), "<h1>hi</h1>");
      writeFileSync(join(site, "watch/assets/app-AbCd1234.js"), "x");
      return 0;
    },
  });
  const r = await runPayload({ job: "export" }, h.cfg, h.deps);
  assert.equal(r.ok, true);
  assert.equal(r.steps[0]!.filesUploaded, 2);
  assert.equal(h.store.objects.get("site/index.html")?.cacheControl, CACHE_SHORT);
  assert.equal(h.store.objects.get("site/index.html")?.contentType, "text/html; charset=utf-8");
  assert.equal(h.store.objects.get("site/watch/assets/app-AbCd1234.js")?.cacheControl, CACHE_IMMUTABLE);
  assert.equal(h.counts().invalidations, 1);
  assert.equal(h.counts().metrics, 1);
  assert.equal([...h.store.objects.keys()].some((k) => k.startsWith("state/ledger/")), false); // export never writes the ledger
  h.cleanup();
});

test("src/runner stays out of the MCP server / CLI import graph", () => {
  const offenders: string[] = [];
  const rec = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (p !== join("src", "runner")) rec(p);
      } else if (/\.ts$/.test(e.name) && /from\s+["'][^"']*runner\/|@aws-sdk\//.test(readFileSync(p, "utf8"))) offenders.push(p);
    }
  };
  rec("src");
  assert.deepEqual(offenders, []);
});

// ── scale: generated watchlists, shards, time budgets ──────────────────────────────────

test("parsePayload: generated lists, all-generated/all-handwritten, shard, timeBudgetSec", () => {
  assert.deepEqual(parsePayload({ job: "sweep", watchlist: "all-generated", shard: "3/8" }), { job: "sweep", watchlist: "all-generated", shard: "3/8" });
  assert.deepEqual(parsePayload({ job: "sweep", watchlist: "generated/forest-hotspots", timeBudgetSec: 300 }), { job: "sweep", watchlist: "generated/forest-hotspots", timeBudgetSec: 300 });
  assert.deepEqual(parsePayload('{"job":"sweep","watchlist":"all-handwritten"}'), { job: "sweep", watchlist: "all-handwritten" });
  assert.throws(() => parsePayload({ job: "sweep", watchlist: "generated/../x" }), /payload: watchlist/);
  assert.throws(() => parsePayload({ job: "sweep", watchlist: "generated/" }), /payload: watchlist/);
  assert.throws(() => parsePayload({ job: "sweep", watchlist: "nope" }), /payload: watchlist/);
  assert.throws(() => parsePayload({ job: "sweep", shard: "8/8" }), /payload: shard/);
  assert.throws(() => parsePayload({ job: "sweep", shard: "a/b" }), /payload: shard/);
  assert.throws(() => parsePayload({ job: "sweep", timeBudgetSec: 0 }), /payload: timeBudgetSec/);
  assert.throws(() => parsePayload({ job: "sweep", timeBudgetSec: 12.5 }), /payload: timeBudgetSec/);
  assert.throws(() => parsePayload({ job: "analyst", shard: "0/8" }), /shard is only valid/);
  assert.throws(() => parsePayload({ job: "export", timeBudgetSec: 60 }), /timeBudgetSec is only valid/);
});

test("cliArgs: watchlist targets map to --watchlist paths; shard and budget pass through", () => {
  assert.deepEqual(watchlistPaths("all-generated"), ["watchlists/generated"]);
  assert.deepEqual(watchlistPaths("generated/methane-basins"), ["watchlists/generated/methane-basins.json"]);
  assert.deepEqual(watchlistPaths("all-handwritten"), ["watchlists/amazon.json", "watchlists/congo-borneo.json", "watchlists/controls.json", "watchlists/methane.json", "watchlists/flaring.json", "watchlists/indicators.json", "watchlists/weather.json", "watchlists/good-news.json", "watchlists/marine.json"]);
  assert.deepEqual(cliArgs({ job: "sweep", watchlist: "all-generated", shard: "2/8", timeBudgetSec: 681, dryRun: false }, "/s"), ["watch", "--once", "--watchlist", "watchlists/generated", "--shard", "2/8", "--time-budget", "681"]);
  assert.equal(cliArgs({ job: "sweep", watchlist: "all-handwritten", dryRun: true }, "/s").filter((a) => a === "--watchlist").length, 9);
  assert.deepEqual(stepsFor({ job: "sweep", watchlist: "all-generated", shard: "1/8", timeBudgetSec: 100 }), [{ job: "sweep", watchlist: "all-generated", shard: "1/8", timeBudgetSec: 100, dryRun: false }]);
});

test("sweepTiming: --time-budget = remaining − 90 s (capped by a request), kill at remaining − 60 s", () => {
  assert.deepEqual(sweepTiming(895_000), { timeBudgetSec: 805, killAfterMs: 835_000 });
  assert.deepEqual(sweepTiming(895_000, 300), { timeBudgetSec: 300, killAfterMs: 835_000 });
  assert.deepEqual(sweepTiming(895_000, 900), { timeBudgetSec: 805, killAfterMs: 835_000 });
  assert.deepEqual(sweepTiming(90_500), { timeBudgetSec: 0, killAfterMs: 30_500 });
  assert.ok(sweepTiming(60_000).timeBudgetSec < 0);
});

test("runStep: in Lambda (remainingMs) a sweep gets --time-budget from the remaining time; too little time → failed, nothing run", async () => {
  const h = harness({ job: () => 0 });
  let remaining = 880_400;
  h.cfg.remainingMs = () => remaining;
  const seen: number[] = [];
  const exec = h.deps.exec;
  h.deps.exec = async (args, opts) => {
    if (args[0] === "watch") seen.push(opts.timeoutMs);
    return exec(args, opts);
  };
  const r = await runPayload({ job: "sweep", watchlist: "all-generated", shard: "0/8" }, h.cfg, h.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls[1], ["watch", "--once", "--watchlist", "watchlists/generated", "--shard", "0/8", "--time-budget", "790"]);
  assert.equal(r.steps[0]!.timeBudgetSec, 790);
  assert.equal(r.steps[0]!.shard, "0/8");
  assert.deepEqual(seen, [820_400]);

  remaining = 80_000;
  const r2 = await runPayload({ job: "sweep", watchlist: "all-generated" }, h.cfg, h.deps);
  assert.equal(r2.ok, false);
  assert.match(r2.steps[0]!.reason ?? "", /no time left to sweep/);
  h.cleanup();
});

test("infra: every schedule Input is a valid payload; 8 shards + hand-written + extreme-fire + analyst + export + digest + discover", () => {
  const yaml = readFileSync("infra/earthdeck.yaml", "utf8");
  const inputs = [...yaml.matchAll(/^\s+Input: '(.+)'$/gm)].map((m) => parsePayload(m[1]!));
  const shards = inputs.filter((p) => p.watchlist === "all-generated").map((p) => p.shard).sort();
  assert.deepEqual(shards, ["0/8", "1/8", "2/8", "3/8", "4/8", "5/8", "6/8", "7/8"]);
  assert.equal(inputs.filter((p) => p.watchlist === "all-handwritten").length, 1);
  assert.equal(inputs.filter((p) => p.watchlist === "extreme-fire").length, 1);
  assert.equal(inputs.filter((p) => p.job === "analyst").length, 1);
  assert.equal(inputs.filter((p) => p.job === "export").length, 1);
  assert.equal(inputs.filter((p) => p.job === "digest").length, 1);
  assert.equal(inputs.filter((p) => p.job === "discover").length, 1);
  assert.equal(inputs.length, 14);
  assert.match(yaml, /EARTHDECK_MAX_ANALYST_CASES: !Ref AnalystCasesPerDay/);
  assert.match(yaml, /AnalystCasesPerDay:\n    Type: Number\n    Default: 10/);
});

test("analyst: reply inbox is mirrored down, moves are synced back only after the ledger upload; export writes the case index", async () => {
  const A = "01K66Z2ZQ0000000000000000A";
  const B = "01K66Z2ZQ0000000000000000B";
  const C = "01K66Z2ZQ0000000000000000C";
  const h = harness({
    help: "terrakeep analyst --once\nterrakeep watch export",
    job: (args, dir) => {
      if (args[0] !== "analyst") return 0;
      const rd = args[args.indexOf("--replies") + 1]!;
      assert.ok(existsSync(join(rd, "inbox", "case-1", `${A}.json`)));
      assert.ok(!existsSync(join(rd, "public")), "the analyst mirror holds the inbox only");
      rmSync(join(rd, "inbox", "case-1", `${A}.json`));
      rmSync(join(rd, "inbox", "case-1", `${B}.json`));
      mkdirSync(join(rd, "public", "case-1"), { recursive: true });
      writeFileSync(join(rd, "public", "case-1", `${A}.json`), "{}");
      mkdirSync(join(rd, "rejected", "case-1"), { recursive: true });
      writeFileSync(join(rd, "rejected", "case-1", `${B}.json`), "{}");
      appendEntry(dir, "commented");
      return 0;
    },
  });
  h.cfg.repliesDir = join(h.cfg.siteDir, "..", "replies");
  await h.store.put("state", "ledger/entries.jsonl", Buffer.from("e1\n"));
  for (const id of [A, B, C]) await h.store.put("state", `replies/inbox/case-1/${id}.json`, Buffer.from("{}"));
  await h.store.put("state", "replies/public/case-0/01K66Z2ZQ0000000000000000Z.json", Buffer.from("{}"));
  const r = await runPayload({ job: "analyst" }, h.cfg, h.deps);
  assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.match(r.steps[0]!.reason ?? "", /replies: 2 written, 2 inbox removed/);
  const keys = (await h.store.list("state", "replies/")).sort();
  assert.deepEqual(keys, [`replies/inbox/case-1/${C}.json`, `replies/public/case-0/01K66Z2ZQ0000000000000000Z.json`, `replies/public/case-1/${A}.json`, `replies/rejected/case-1/${B}.json`]);

  // A refused ledger upload leaves the inbox untouched.
  const h2 = harness({ help: "terrakeep analyst --once", verifyExit: 1, job: (args) => (args[0] === "analyst" ? (rmSync(join(args[args.indexOf("--replies") + 1]!, "inbox"), { recursive: true }), 0) : 0) });
  h2.cfg.repliesDir = join(h2.cfg.siteDir, "..", "replies");
  await h2.store.put("state", `replies/inbox/case-1/${A}.json`, Buffer.from("{}"));
  await runPayload({ job: "analyst" }, h2.cfg, h2.deps);
  assert.deepEqual(await h2.store.list("state", "replies/"), [`replies/inbox/case-1/${A}.json`]);

  // Export: public replies mirrored down; the intake's case index written from api/map.json.
  const h3 = harness({
    help: "terrakeep analyst --once\nterrakeep watch export",
    job: (args, _dir, site) => {
      const rd = args[args.indexOf("--replies") + 1]!;
      assert.ok(existsSync(join(rd, "public", "case-0", "01K66Z2ZQ0000000000000000Z.json")));
      mkdirSync(join(site, "api"), { recursive: true });
      writeFileSync(join(site, "api", "map.json"), JSON.stringify({ cases: [{ id: "case-0", status: "published" }, { id: "case-9", status: "candidate" }] }));
      return 0;
    },
  });
  h3.cfg.repliesDir = join(h3.cfg.siteDir, "..", "replies");
  await h3.store.put("state", "replies/public/case-0/01K66Z2ZQ0000000000000000Z.json", Buffer.from("{}"));
  const r3 = await runPayload({ job: "export" }, h3.cfg, h3.deps);
  assert.equal(r3.ok, true, JSON.stringify(r3.steps));
  assert.deepEqual(JSON.parse(h3.store.text("state", "replies/cases.json")!), { ids: ["case-0"] });
  for (const x of [h, h2, h3]) x.cleanup();
});

test("infra: reply wall — Function URL (auth NONE, CORS site origin only), least-privilege role, URL fed to the export", () => {
  const yaml = readFileSync("infra/earthdeck.yaml", "utf8");
  assert.match(yaml, /Handler: dist\/runner\/reply-lambda\.handler/);
  assert.match(yaml, /AuthType: NONE\n\s+Cors:\n\s+AllowOrigins: \[!Sub "https:\/\/\$\{DomainName\}"\]\n\s+AllowMethods: \[POST\]/);
  assert.match(yaml, /Action: s3:PutObject\n\s+Resource: !Sub \$\{StateBucket\.Arn\}\/replies\/inbox\/\*/);
  assert.match(yaml, /EARTHDECK_REPLY_URL: !GetAtt ReplyFunctionUrl\.FunctionUrl/);
  assert.match(yaml, /ReplyUrl:\n\s+Condition: WithFunction/);
  const role = yaml.slice(yaml.indexOf("  ReplyRole:"), yaml.indexOf("  ReplyFunction:"));
  assert.ok(!/s3:DeleteObject|s3:ListBucket|GetParametersByPath|ledger/.test(role), "the public intake cannot read the ledger or other secrets");
});

test("export: deletes stale api/ and watch/ objects, never ledger/, other prefixes or assets", async () => {
  const h = harness({
    help: "terrakeep watch export --out DIR",
    job: (_a, _dir, site) => {
      mkdirSync(join(site, "api/replies"), { recursive: true });
      writeFileSync(join(site, "index.html"), "<h1>hi</h1>");
      writeFileSync(join(site, "api/replies/keep.json"), "{}");
      return 0;
    },
  });
  for (const k of ["api/replies/gone.json", "watch/case/old/index.html", "watch/assets/app-Old.js", "ledger/entries.jsonl", "og-old.png", "api/replies/keep.json"]) await h.store.put("site", k, Buffer.from("x"));
  const r = await runPayload({ job: "export" }, h.cfg, h.deps);
  assert.equal(r.ok, true);
  assert.equal(r.steps[0]!.filesDeleted, 2);
  const keys = [...h.store.objects.keys()];
  assert.ok(!keys.includes("site/api/replies/gone.json") && !keys.includes("site/watch/case/old/index.html"));
  for (const k of ["site/watch/assets/app-Old.js", "site/ledger/entries.jsonl", "site/og-old.png", "site/api/replies/keep.json"]) assert.ok(keys.includes(k), k);
  assert.equal(h.counts().invalidations, 1);
  assert.deepEqual(sitePruneKeys(["api/a", "apix/b", "watch/../ledger/x", "ledger/y"], new Set()), ["api/a"]);
  h.cleanup();
});

// ── metrics + weekly digest through the runner ──────────────────────────────────────────

test("a failed job sends JobFailure 1; a dry run sends nothing; a metrics outage does not fail the job", async () => {
  const failing = harness({ help: "terrakeep analyst --once", job: () => 1 });
  await runPayload({ job: "analyst" }, failing.cfg, failing.deps);
  assert.deepEqual(failing.sent.filter((m) => m.name.startsWith("Job")), [
    { name: "JobSuccess", value: 0, unit: "Count", dims: { Job: "analyst" } },
    { name: "JobFailure", value: 1, unit: "Count", dims: { Job: "analyst" } },
  ]);
  failing.cleanup();
  const dry = harness({});
  await runPayload({ job: "sweep", dryRun: true }, dry.cfg, dry.deps);
  assert.equal(dry.sent.length, 0);
  dry.cleanup();
  const outage = harness({});
  outage.deps.putMetrics = async () => { throw new Error("throttled"); };
  assert.equal((await runPayload({ job: "sweep" }, outage.cfg, outage.deps)).ok, true);
  outage.cleanup();
});

test("digest: verifies, mails one summary, writes nothing, leaves the heartbeat alone", async () => {
  assert.deepEqual(parsePayload({ job: "digest" }), { job: "digest" });
  const h = harness({ verifyExit: 1 }, {}); // read-only: needs no ledger key, and a broken ledger is news, not a crash
  await h.store.put("state", "ledger/entries.jsonl", Buffer.from("e1\n"));
  await h.store.put("site", "api/stats.json", Buffer.from('{"generatedAt":"2026-09-26T01:30:00.000Z"}'));
  const r = await runPayload({ job: "digest" }, h.cfg, h.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls, [["--help"], ["ledger", "verify"]]);
  assert.equal(h.mails.length, 1);
  assert.match(h.mails[0]!.subject, /LEDGER VERIFY FAILED, 7 failed jobs/);
  assert.match(h.mails[0]!.message, /2026-09-26 01:30 UTC \(4\.5 h ago\)/);
  assert.equal(h.store.objects.size, 2);
  assert.equal(h.counts().metrics, 0);
  h.cleanup();
});

test("infra: every alarm mails the alert topic, watches a metric the runner sends, and sets TreatMissingData", () => {
  const yaml = readFileSync("infra/earthdeck.yaml", "utf8");
  const alarms = yaml.split(/^  (?=\w+:$)/m).filter((b) => b.includes("AWS::CloudWatch::Alarm"));
  assert.equal(alarms.length, 8);
  const outcome = { opened: 0, confirmed: 0, published: 0, modelSpendUsd: 0, refused: { cdse: 1 } };
  const sent = new Set(metricsFor({ job: "analyst", status: "ok", outcome, watchlistAgeDays: 1 }).map((m) => m.name));
  for (const a of alarms) {
    assert.match(a, /AlarmActions: \[!Ref AlertTopic\]/);
    assert.match(a, /TreatMissingData: (breaching|notBreaching)/);
    for (const [, ns, name] of a.matchAll(/Namespace: ([\w/]+)\n?,?\s*MetricName: (\w+)/g)) assert.ok(ns === "AWS/Lambda" || sent.has(name!), a);
    assert.match(a, /MetricName: /);
  }
});

test("infra: the alert address is a deploy parameter, never in the repo", () => {
  for (const f of ["infra/earthdeck.yaml", "infra/README.md", "scripts/deploy.sh", "scripts/status.ts", "docs/runbook.md"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, f);
  }
});

// ── journal segments, generated lists and asset bundles through the runner ──────────────

test("a writing job splits the old journal once, then moves only today's segment", async () => {
  const refusal = '{"t":"2026-09-25T01:00:00Z","kind":"tool_call","tool":"eo_compare","message":"Copernicus Process failed (403)"}\n';
  const today = '{"t":"2026-09-26T05:00:00Z","kind":"sweep_end"}\n';
  const h = harness({ job: (_a, dir) => (appendFileSync(join(dir, "watch/journal/2026-09-26.jsonl"), today), 0) });
  await h.store.put("state", "ledger/watch/journal.jsonl", Buffer.from(refusal + today));
  const r = await runPayload({ job: "sweep", watchlist: "amazon" }, h.cfg, h.deps);
  assert.deepEqual(r.steps[0]!.outcome!.refused, {}, "the old records are not this job's");
  assert.deepEqual((await h.store.list("state", "ledger/watch/journal")).sort(), ["ledger/watch/journal/2026-09-25.jsonl", "ledger/watch/journal/2026-09-26.jsonl"]);
  assert.equal(h.store.text("state", "ledger/watch/journal/2026-09-26.jsonl"), today + today);

  const puts: string[] = [];
  const gets: string[] = [];
  const { put, get } = h.store;
  h.store.put = async (b, k, body, o) => (puts.push(k), put.call(h.store, b, k, body, o));
  h.store.get = async (b, k) => (gets.push(k), get.call(h.store, b, k));
  const r2 = await runPayload({ job: "sweep", watchlist: "amazon" }, h.cfg, h.deps);
  assert.equal(r2.steps[0]!.filesDeleted, 0, "a finished day that was not downloaded is not deleted");
  assert.deepEqual(gets.filter((k) => k.includes("journal")), ["ledger/watch/journal/2026-09-26.jsonl"]);
  assert.deepEqual(puts.filter((k) => k.includes("journal")), ["ledger/watch/journal/2026-09-26.jsonl"]);
  assert.equal(h.store.text("state", "ledger/watch/journal/2026-09-25.jsonl"), refusal);
  h.cleanup();
});

test("discover: updates the lists in force inside the ledger dir; the next sweep uses them and reports their age", async () => {
  assert.deepEqual(parsePayload({ job: "discover", dryRun: true }), { job: "discover", dryRun: true });
  const h = harness({
    job: (args) => {
      if (args[0] !== "discover") return 0;
      const out = args[args.indexOf("--out") + 1]!;
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "_summary.json"), JSON.stringify({ lists: { "forest-hotspots": { generatedAt: "2026-09-25T06:00:00Z" } } }));
      return 1; // one source down: the other lists still count
    },
  });
  const lists = join(h.cfg.ledgerDir, "watch/watchlists");
  const r = await runPayload({ job: "discover" }, h.cfg, h.deps);
  assert.deepEqual(h.calls[1], ["discover", "--previous", "watchlists/generated", "--out", lists]);
  assert.deepEqual([r.ok, r.steps[0]!.uploaded, r.steps[0]!.watchlistAgeDays], [false, true, 1]);
  await runPayload({ job: "sweep", watchlist: "all-generated", shard: "0/8" }, h.cfg, h.deps);
  assert.ok(h.calls.some((c) => c[0] === "watch" && c.includes(lists)));
  assert.deepEqual(h.sent.filter((m) => m.name === "WatchlistAgeDays").map((m) => m.value), [1, 1]);
  await runPayload({ job: "discover", dryRun: true }, h.cfg, h.deps);
  assert.deepEqual(h.calls.at(-1), ["discover", "--previous", lists, "--out", lists, "--dry-run"]);
  assert.deepEqual(watchlistPaths("generated/forest-hotspots", "/x"), ["/x/forest-hotspots.json"]);
  h.cleanup();
});

test("export prunes asset bundles only after they missed two exports in a row", async () => {
  let bundle = "a";
  const h = harness({ help: "terrakeep watch export --out DIR", job: (_a, _d, site) => (mkdirSync(join(site, "assets"), { recursive: true }), writeFileSync(join(site, "assets", `index-${bundle.repeat(8)}.js`), "x"), 0) });
  await h.store.put("site", "assets/index-old00000.js", Buffer.from("x"));
  await h.store.put("site", "assets/logo.svg", Buffer.from("x"));
  const run = async () => (await runPayload({ job: "export" }, h.cfg, h.deps), (await h.store.list("site", "assets/")).sort());
  assert.deepEqual(await run(), ["assets/index-aaaaaaaa.js", "assets/index-old00000.js", "assets/logo.svg"], "first run: which one came before is unknown");
  bundle = "b";
  assert.deepEqual(await run(), ["assets/index-aaaaaaaa.js", "assets/index-bbbbbbbb.js", "assets/logo.svg"], "a new build keeps the one before it");
  assert.deepEqual(await run(), ["assets/index-bbbbbbbb.js", "assets/logo.svg"]);
  assert.equal(h.store.text("state", SITE_ASSETS_KEY), '["assets/index-bbbbbbbb.js"]');
  assert.deepEqual(assetPruneKeys(["watch/assets/x-12345678.js", "assets/y-12345678.js"], new Set(), []), ["assets/y-12345678.js"]);
  h.cleanup();
});

test("infra: old journal versions expire sooner than the ledger's", () => {
  const yaml = readFileSync("infra/earthdeck.yaml", "utf8");
  assert.match(yaml, /Prefix: ledger\/watch\/journal\n\s+NoncurrentVersionExpiration: \{ NoncurrentDays: 7 \}/);
  assert.match(yaml, /Id: expire-old-versions\n\s+Status: Enabled\n\s+NoncurrentVersionExpiration: \{ NoncurrentDays: 90 \}/);
});
