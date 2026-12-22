// Runner observability: datapoints measured from the ledger/journal/quota files a job leaves
// behind, and the weekly digest's text. Offline; no AWS SDK.

import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseline, countCases, countRefusals, metricsFor, outcomeSince, parseQuotaDays, spendBetween } from "../src/runner/metrics.js";
import { digestDays, digestText, type DigestInput } from "../src/runner/digest.js";
import { capsFromEnv } from "../src/watch/quota.js";

const entry = (predicate: Record<string, unknown>) => JSON.stringify({ payload: Buffer.from(JSON.stringify({ predicate })).toString("base64"), payloadType: "application/vnd.in-toto+json", signatures: [] });
const EVENTS = [
  entry({ kind: "created", at: "2026-12-01T00:00:00Z" }),
  entry({ kind: "confirmed", at: "2026-12-20T00:00:00Z" }),
  entry({ kind: "status_changed", to: "published", at: "2026-12-21T00:00:00Z" }),
  entry({ kind: "status_changed", to: "false_positive", at: "2026-12-21T00:00:00Z" }),
  entry({ kind: "evidence_added", at: "2026-12-21T00:00:00Z" }),
];

test("countCases: by entry offset, by date, tolerant of junk lines", () => {
  const text = `${EVENTS.join("\n")}\nnot json\n`;
  assert.deepEqual(countCases(text), { opened: 1, confirmed: 1, published: 1 });
  assert.deepEqual(countCases(text, { fromEntry: 2 }), { opened: 0, confirmed: 0, published: 1 });
  assert.deepEqual(countCases(text, { since: new Date("2026-12-15T00:00:00Z") }), { opened: 0, confirmed: 1, published: 1 });
  assert.deepEqual(countCases(""), { opened: 0, confirmed: 0, published: 0 });
});

test("spendBetween: per day, across midnight and pruned days; bad quota files read as empty", () => {
  assert.equal(spendBetween({ "2026-12-01": { analystUsd: 0.5 } }, { "2026-12-01": { analystUsd: 0.75 }, "2026-12-02": { analystUsd: 0.1 } }), 0.35);
  assert.equal(spendBetween({ "2026-11-01": { analystUsd: 2 } }, { "2026-12-02": { cdse: 4 } }), 0);
  assert.deepEqual(parseQuotaDays("{oops"), {});
  assert.deepEqual(parseQuotaDays("[]"), {});
});

// Messages as production journaled them, 2026-10 … 2026-12.
test("countRefusals: real provider refusals count; our own caps, outages and gap duplicates do not", () => {
  const call = (tool: string, message?: string) => JSON.stringify({ t: "x", sweepId: "s", kind: "tool_call", tool, args: {}, ...(message ? { message } : {}) });
  const journal = [
    call("eo_compare", "ToolError: eo_compare: Copernicus Process failed (403)"),
    call("methane_plumes", "ToolError: methane_plumes: Copernicus Statistics failed (403)"),
    call("eo_compare", "ToolError: eo_compare: Copernicus Statistics failed (503)"),
    call("eo_compare", "ToolError: eo_compare: quota:cdse"),
    call("eo_compare"),
    call("fishing_activity", "ToolError: fishing_activity: Global Fishing Watch rate limit (429) — too many requests; retry later"),
    call("ocean_temp", "ToolError: ocean_temp: ERDDAP latest-date probe failed (403)"), // not a governed provider
    JSON.stringify({ kind: "gap", rule: "forest_loss", message: "eo_compare: Copernicus Process failed (403)" }), // same event as its tool_call
    JSON.stringify({ kind: "analyst_call", message: "Anthropic API 400 (invalid_request_error): Your credit balance is too low to access the Anthropic API." }),
    JSON.stringify({ kind: "analyst_call", provider: "groq", message: "groq API 429: Rate limit reached" }),
    JSON.stringify({ kind: "analyst_call", message: "Anthropic API 529 (overloaded_error): Overloaded" }),
    "torn line with \"message\"",
  ].join("\n");
  assert.deepEqual(countRefusals(journal), { cdse: 2, gfw_fishing: 1, anthropic: 1, groq: 1 });
});

test("outcomeSince counts only what the job added to the ledger dir", () => {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-metrics-"));
  mkdirSync(join(dir, "watch/journal"), { recursive: true });
  const refusal = `${JSON.stringify({ kind: "tool_call", tool: "eo_compare", message: "Copernicus Process failed (403)" })}\n`;
  writeFileSync(join(dir, "entries.jsonl"), `${EVENTS.slice(0, 2).join("\n")}\n`);
  writeFileSync(join(dir, "watch/journal/2026-12-20.jsonl"), refusal);
  writeFileSync(join(dir, "watch/journal/2026-12-21.jsonl"), refusal);
  writeFileSync(join(dir, "watch/quota.json"), JSON.stringify({ "2026-12-21": { analystUsd: 1 } }));
  const b = baseline(dir, 2);
  assert.deepEqual(outcomeSince(dir, b), { opened: 0, confirmed: 0, published: 0, modelSpendUsd: 0, refused: {} });
  appendFileSync(join(dir, "entries.jsonl"), `${EVENTS[2]}\n`);
  appendFileSync(join(dir, "watch/journal/2026-12-21.jsonl"), refusal);
  appendFileSync(join(dir, "watch/journal/2026-12-22.jsonl"), refusal); // the job ran over midnight
  writeFileSync(join(dir, "watch/quota.json"), JSON.stringify({ "2026-12-21": { analystUsd: 1.25 } }));
  assert.deepEqual(outcomeSince(dir, b), { opened: 0, confirmed: 0, published: 1, modelSpendUsd: 0.25, refused: { cdse: 2 } });
  rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(outcomeSince(dir, baseline(dir, 0)), { opened: 0, confirmed: 0, published: 0, modelSpendUsd: 0, refused: {} }); // no files at all
});

test("metricsFor: 0/1 pair per job, heartbeat only on success, zero counts sent, digest never feeds the heartbeat", () => {
  const outcome = { opened: 2, confirmed: 0, published: 0, modelSpendUsd: 0.5, refused: { cdse: 3 } };
  const flat = (r: Parameters<typeof metricsFor>[0]) => metricsFor(r).map((m) => `${m.name}${m.dims ? `{${Object.values(m.dims)[0]}}` : ""}=${m.value}`);
  assert.deepEqual(flat({ job: "sweep", status: "ok", outcome }), ["JobSuccess{sweep}=1", "JobFailure{sweep}=0", "JobSuccess=1", "CasesOpened=2", "CasesConfirmed=0", "CasesPublished=0", "ModelSpendUsd=0.5", "ProviderRefused{cdse}=3"]);
  assert.deepEqual(flat({ job: "analyst", status: "failed" }), ["JobSuccess{analyst}=0", "JobFailure{analyst}=1"]);
  assert.deepEqual(flat({ job: "export", status: "unavailable" }), ["JobSuccess{export}=0", "JobFailure{export}=0"]);
  assert.deepEqual(flat({ job: "digest", status: "ok" }), ["JobSuccess{digest}=1", "JobFailure{digest}=0"]);
});

const input = (over: Partial<DigestInput> = {}): DigestInput => ({
  now: new Date("2026-12-21T05:00:00Z"),
  siteUrl: "https://example.org",
  cases: { opened: 3, confirmed: 1, published: 0 },
  failures: { sweep: 0, analyst: 0, export: 0 },
  refused: { cdse: 0, anthropic: 0 },
  quota: { "2026-12-14": { cdse: 99 }, "2026-12-15": { cdse: 36, analystUsd: 0.4 }, "2026-12-21": { cdse: 9, firms: 6000, analystUsd: 0.1 } },
  caps: capsFromEnv({ EARTHDECK_MAX_CDSE_CALLS: "40", EARTHDECK_MAX_FIRMS_CALLS: "6000" }),
  ledger: { ok: true, entries: 8207 },
  lastExport: "2026-12-21T01:35:00.000Z",
  ...over,
});

test("digestText: a quiet week is short, plain and complete", () => {
  const { subject, message } = digestText(input());
  assert.equal(subject, "TerraKeep week: 3 opened, 1 confirmed, 0 published");
  assert.match(message, /Cases: +3 opened, 1 confirmed, 0 published/);
  assert.match(message, /Failed jobs: +none/);
  assert.match(message, /Refused calls: +none/);
  assert.match(message, /Ledger verify: +ok \(8207 entries\)/);
  assert.match(message, /Site export: +2026-12-21 01:35 UTC \(3\.4 h ago\)/);
  assert.match(message, /Model spend: +\$0\.50 \(cap \$3 a day\)/);
  assert.match(message, /cdse +45; 36 of 40/); // the 14th is outside the week
  assert.match(message, /firms +6000; 6000 of 6000/);
  assert.deepEqual([digestDays(input().now)[0], digestDays(input().now).at(-1)], ["2026-12-15", "2026-12-21"]);
});

test("digestText: trouble reaches the subject (ASCII, < 100 chars); unknowns are called unknown", () => {
  const { subject, message } = digestText(input({ ledger: { ok: false, entries: 5 }, failures: { sweep: 1, analyst: 7 }, refused: null, lastExport: null }));
  assert.match(subject, /LEDGER VERIFY FAILED, 8 failed jobs$/);
  assert.ok(subject.length < 100 && /^[\x20-\x7e]+$/.test(subject));
  assert.match(message, /Failed jobs: +sweep 1, analyst 7/);
  assert.match(message, /Refused calls: +unknown/);
  assert.match(message, /Site export: +unknown/);
});
