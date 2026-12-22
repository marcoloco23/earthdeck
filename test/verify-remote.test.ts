// `ledger verify --remote`: what a stranger runs against the published site. Offline: a real
// ledger on disk is served through a stub fetch.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runLedgerCli, seedDemo } from "../src/ledger/cli.js";
import { Ledger } from "../src/ledger/store.js";
import { remoteBase, reportLines, verifyRemote } from "../src/ledger/verify.js";

const BASE = "https://example.org";

function site(edit: (files: Record<string, string>) => void = () => {}) {
  const l = Ledger.open(mkdtempSync(join(tmpdir(), "earthdeck-remote-")));
  seedDemo(l);
  const files: Record<string, string> = {
    "ledger/pub": `${l.publicKeyBase64}\n`,
    "ledger/checkpoint": readFileSync(join(l.dir, "checkpoint"), "utf8"),
    "ledger/entries.jsonl": readFileSync(join(l.dir, "entries.jsonl"), "utf8"),
  };
  edit(files);
  const asked: string[] = [];
  const fetchStub = (async (url: string | URL | Request) => {
    asked.push(String(url));
    const body = files[String(url).slice(BASE.length + 1)];
    return body === undefined ? new Response("not found", { status: 404 }) : new Response(body, { status: 200 });
  }) as typeof fetch;
  return { l, fetch: fetchStub, asked, files };
}

test("remote verify: fetches pub, checkpoint and entries from the site and checks every entry", async () => {
  const s = site();
  const r = await verifyRemote(`${BASE}/`, { fetch: s.fetch });
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
  assert.equal(r.size, s.l.size);
  assert.equal(r.publicKey, s.l.publicKeyBase64);
  assert.equal(r.root, s.l.root().toString("hex"));
  assert.equal(r.publicFindings, 1);
  assert.deepEqual(s.asked.sort(), [`${BASE}/ledger/checkpoint`, `${BASE}/ledger/entries.jsonl`, `${BASE}/ledger/pub`]);
  const lines = reportLines(BASE, r);
  assert.match(lines.at(-1)!, /^✓ OK/);
  assert.ok(lines.some((x) => x.includes(`entries: ${s.l.size}`) && x.includes("published (not withdrawn): 1")));
});

test("remote verify FAILS on a missing or empty ledger — it never prints OK for nothing", async () => {
  const missing = await verifyRemote(BASE, { fetch: site((f) => delete f["ledger/entries.jsonl"]).fetch });
  assert.equal(missing.ok, false);
  assert.match(missing.problems[0]!.message, /entries\.jsonl: HTTP 404/);
  assert.match(reportLines(BASE, missing).at(-1)!, /^✗ FAILED/);

  const empty = await verifyRemote(BASE, { fetch: site((f) => (f["ledger/entries.jsonl"] = "")).fetch });
  assert.equal(empty.ok, false);
  assert.ok(empty.problems.some((p) => /the ledger is empty/.test(p.message)));

  const noKey = await verifyRemote(BASE, { fetch: site((f) => delete f["ledger/pub"]).fetch });
  assert.equal(noKey.ok, false);

  const down = await verifyRemote(BASE, { fetch: (async () => Promise.reject(new Error("getaddrinfo ENOTFOUND"))) as typeof fetch });
  assert.equal(down.ok, false);
  assert.match(down.problems[0]!.message, /ENOTFOUND/);
});

test("remote verify catches a rewritten entry, a dropped entry, a foreign key and a log that does not extend a saved checkpoint", async () => {
  const tampered = await verifyRemote(BASE, { fetch: site((f) => (f["ledger/entries.jsonl"] = f["ledger/entries.jsonl"]!.replace(/"payload":"([A-Za-z0-9+/]{10})/, (_m, p: string) => `"payload":"${p.slice(0, 9)}${p[9] === "A" ? "B" : "A"}`))).fetch });
  assert.equal(tampered.ok, false);

  const dropped = await verifyRemote(BASE, { fetch: site((f) => (f["ledger/entries.jsonl"] = f["ledger/entries.jsonl"]!.split("\n").slice(0, -2).join("\n") + "\n")).fetch });
  assert.equal(dropped.ok, false);

  const other = Ledger.open(mkdtempSync(join(tmpdir(), "earthdeck-remote-other-")));
  const s = site();
  assert.equal((await verifyRemote(BASE, { fetch: s.fetch, pinnedKey: other.publicKeyBase64! })).ok, false);
  assert.equal((await verifyRemote(BASE, { fetch: s.fetch, pinnedKey: s.l.publicKeyBase64! })).ok, true);
  assert.equal((await verifyRemote(BASE, { fetch: site((f) => (f["ledger/pub"] = other.publicKeyBase64!)).fetch })).ok, false);

  // A checkpoint saved earlier: the same log extends it; a different log does not.
  assert.equal((await verifyRemote(BASE, { fetch: s.fetch, trustedCheckpoint: s.files["ledger/checkpoint"] })).ok, true);
  const fork = site();
  assert.equal((await verifyRemote(BASE, { fetch: fork.fetch, trustedCheckpoint: s.files["ledger/checkpoint"] })).ok, false, "another log with the same size is not this log");

  assert.throws(() => remoteBase("vitalearth.io"), /http\(s\) URL/);
  assert.equal(remoteBase("https://example.org/sub/"), "https://example.org/sub");
});

test("ledger verify (local): an empty ledger FAILS with exit 1; --allow-empty is the runner's first-run exception", async () => {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-empty-"));
  const run = async (args: string[]) => {
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    const prev = process.env.EARTHDECK_LEDGER_DIR;
    process.env.EARTHDECK_LEDGER_DIR = dir;
    process.exitCode = 0;
    (process.stdout as unknown as { write: (s: string) => boolean }).write = (s: string) => (lines.push(s), true);
    try {
      await runLedgerCli(args);
    } finally {
      process.stdout.write = write;
      if (prev === undefined) delete process.env.EARTHDECK_LEDGER_DIR;
      else process.env.EARTHDECK_LEDGER_DIR = prev;
    }
    const code = process.exitCode;
    process.exitCode = 0;
    return { text: lines.join(""), code };
  };
  const empty = await run(["verify"]);
  assert.equal(empty.code, 1);
  assert.match(empty.text, /the ledger is empty/);
  assert.match(empty.text, /✗ FAILED/);
  assert.ok(!empty.text.includes("OK"), "an empty ledger never prints OK");
  assert.ok(!existsSync(join(dir, "key")), "verifying creates no signing key");
  assert.equal((await run(["verify", "--allow-empty"])).code, 0);

  seedDemo(Ledger.open(dir));
  const full = await run(["verify"]);
  assert.equal(full.code, 0);
  assert.match(full.text, /✓ OK/);
});

test("the verifier a stranger downloads (verify.mjs, built from source here) names no person, repo or address — and runs", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const out = mkdtempSync(join(tmpdir(), "earthdeck-verifier-"));
  const built = spawnSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "-c", "vite.verify.config.ts", "--outDir", out, "--logLevel", "error"], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const text = readFileSync(join(out, "verify.mjs"), "utf8");
  // The same two patterns the site export is held to (test/site-export.test.ts).
  assert.ok(!/marc|sperzel|marcoloco|github\.com|mailto:|reply@example\.org/i.test(text), "verify.mjs is not anonymous");
  assert.ok(!/[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}/i.test(text), "verify.mjs holds an email address");
  const run = spawnSync(process.execPath, [join(out, "verify.mjs")], { encoding: "utf8" });
  assert.equal(run.status, 2, "no site given: usage, not a crash");
  assert.match(run.stdout + run.stderr, /verify\.mjs/);
});
