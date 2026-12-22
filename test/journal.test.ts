// The segmented journal: one file per UTC day, and the one-time split of the old single file.

import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal, journalFiles, migrateJournal, readJournal, segmentDay } from "../src/watch/journal.js";

const tmp = () => mkdtempSync(join(tmpdir(), "earthdeck-journal-"));
const rec = (t: string, n: number) => `{"t":"${t}","sweepId":"s","kind":"tool_call","n":${n},"name":"São Félix"}\n`;
// As production wrote it: a sweep over midnight logs its start time after calls of the new day; one torn line.
const OLD = [
  rec("2026-12-20T23:58:00.000Z", 1),
  rec("2026-12-21T00:01:00.000Z", 2),
  rec("2026-12-20T23:58:00.000Z", 3),
  '{"t":"2026-12-2\n',
  rec("2026-12-22T00:00:01.000Z", 4),
].join("");
const legacyDir = () => {
  const dir = tmp();
  writeFileSync(join(dir, "journal.jsonl"), OLD);
  return dir;
};
const files = (dir: string) => Object.fromEntries(readdirSync(join(dir, "journal")).sort().map((f) => [f, readFileSync(join(dir, "journal", f), "utf8")]));

test("append writes today's segment; readers see every segment in order", () => {
  const dir = tmp();
  const j = new Journal(dir);
  writeFileSync(join(dir, "journal", "2026-01-02.jsonl"), rec("2026-01-02T00:00:00Z", 1));
  j.append({ t: "2026-01-01T00:00:00Z", sweepId: "s", kind: "gap" }); // an old `t` still goes to the day it is written
  const today = new Date().toISOString().slice(0, 10);
  assert.ok(journalFiles(dir).at(-1)!.endsWith(`journal/${today}.jsonl`));
  assert.equal(readJournal(dir).trim().split("\n").length, 2);
  assert.deepEqual(["ledger/watch/journal/2026-12-22.jsonl", "watch/journal.jsonl", "watch/journal/x.jsonl"].map(segmentDay), ["2026-12-22", null, null]);
  assert.equal(readJournal(join(dir, "nowhere")), "");
});

test("migration: a reader sees byte-identical records before and after; a second run changes nothing", () => {
  const dir = legacyDir();
  assert.equal(readJournal(dir), OLD);
  assert.equal(migrateJournal(dir), 3);
  assert.equal(readJournal(dir), OLD);
  assert.equal(existsSync(join(dir, "journal.jsonl")), false);
  assert.deepEqual(Object.keys(files(dir)), ["2026-12-20.jsonl", "2026-12-21.jsonl", "2026-12-22.jsonl"]);
  assert.equal(files(dir)["2026-12-21.jsonl"]!.split("\n").length, 4); // the late start time and the torn line stay in place
  const once = files(dir);
  assert.equal(migrateJournal(dir), 0);
  new Journal(dir);
  assert.deepEqual(files(dir), once);
});

test("migration repeated after an interrupted upload adds nothing twice and keeps newer records", () => {
  const dir = legacyDir();
  new Journal(dir); // migrates
  appendFileSync(join(dir, "journal", "2026-12-22.jsonl"), rec("2026-12-22T09:00:00Z", 5));
  const done = files(dir);
  writeFileSync(join(dir, "journal.jsonl"), OLD); // the segments were stored, the old file was not removed yet
  assert.equal(migrateJournal(dir), 0);
  assert.deepEqual(files(dir), done);
  assert.equal(existsSync(join(dir, "journal.jsonl")), false);
  // An older release ran in between and started a new single file: its records join their day.
  writeFileSync(join(dir, "journal.jsonl"), rec("2026-12-22T10:00:00Z", 6).trimEnd()); // no newline: torn
  assert.equal(migrateJournal(dir), 1);
  assert.equal(readJournal(dir), OLD + rec("2026-12-22T09:00:00Z", 5) + rec("2026-12-22T10:00:00Z", 6));
});
