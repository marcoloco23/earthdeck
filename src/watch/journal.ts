// The kernel's memory between sweeps, next to the ledger: what was called, what was
// found, where each AOI×rule's watermark stands, and a heartbeat an external watchdog can
// read. Plain files — no database until v2 (Temporal/SQLite), per the architecture ladder.
//
// The call log is one append-only file per UTC day, `journal/<YYYY-MM-DD>.jsonl`: a finished day
// never changes, so a job that syncs this dir re-uploads only today's part. Until 2026-12 it was
// a single `journal.jsonl`; the first writer that finds one splits it (`migrateJournal`).

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

export interface JournalRecord {
  t: string;
  sweepId: string;
  kind: "sweep_start" | "tool_call" | "candidate" | "created" | "evidence_added" | "confirmed" | "expired" | "gap" | "skip" | "sweep_end" | "budget_exhausted" | "discovery" | `analyst_${string}`;
  aoi?: string;
  rule?: string;
  tool?: string;
  args?: unknown;
  ms?: number;
  responseSha256?: string;
  findingId?: string;
  message?: string;
  [k: string]: unknown;
}

export class Journal {
  private watermarks: Record<string, string> = {};
  private keys: Record<string, string> = {};

  constructor(readonly dir: string) {
    mkdirSync(join(dir, SEGMENTS), { recursive: true });
    migrateJournal(dir);
    this.watermarks = readJson(join(dir, "watermarks.json"), {});
    this.keys = readJson(join(dir, "keys.json"), {});
  }

  append(rec: JournalRecord): void {
    // The day it is written, not `rec.t` (often the sweep's start): segments stay append-only, in order.
    appendFileSync(join(this.dir, SEGMENTS, `${new Date().toISOString().slice(0, 10)}.jsonl`), `${JSON.stringify(rec)}\n`);
  }

  watermark(aoiId: string, rule: string): string | null {
    return this.watermarks[`${aoiId}:${rule}`] ?? null;
  }

  setWatermark(aoiId: string, rule: string, at: string): void {
    this.watermarks[`${aoiId}:${rule}`] = at;
    writeFileSync(join(this.dir, "watermarks.json"), JSON.stringify(this.watermarks, null, 2));
  }

  /** Stable key for "this rule on this AOI" — maps to the latest finding opened for it. */
  static findingKey(rule: string, version: string, aoiId: string): string {
    return createHash("sha256").update(`${rule}@${version}\n${aoiId}`).digest("hex").slice(0, 32);
  }

  findingFor(key: string): string | undefined {
    return this.keys[key];
  }

  setFinding(key: string, findingId: string): void {
    this.keys[key] = findingId;
    writeFileSync(join(this.dir, "keys.json"), JSON.stringify(this.keys, null, 2));
  }

  heartbeat(sweepId: string, at: string, summary: Record<string, unknown>): void {
    writeFileSync(join(this.dir, "heartbeat.json"), JSON.stringify({ sweepId, at, ...summary }, null, 2));
  }

  static hash(v: unknown): string {
    return createHash("sha256").update(JSON.stringify(v) ?? "").digest("hex");
  }
}

const SEGMENTS = "journal";
const LEGACY = "journal.jsonl";
const SEGMENT_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** The UTC day of a segment path like `journal/2026-12-22.jsonl` (with any prefix), or null. */
export function segmentDay(path: string): string | null {
  const [parent, file] = path.split("/").slice(-2);
  return parent === SEGMENTS && file ? (SEGMENT_FILE.exec(file)?.[1] ?? null) : null;
}

/** Every journal file in a journal dir, oldest first (a not yet migrated `journal.jsonl` leads). */
export function journalFiles(dir: string): string[] {
  const segments = existsSync(join(dir, SEGMENTS)) ? readdirSync(join(dir, SEGMENTS)).filter((f) => SEGMENT_FILE.test(f)).sort() : [];
  return [...(existsSync(join(dir, LEGACY)) ? [join(dir, LEGACY)] : []), ...segments.map((f) => join(dir, SEGMENTS, f))];
}

/** The whole journal as one JSONL text, migrated or not. */
export function readJournal(dir: string): string {
  return journalFiles(dir).map((f) => readFileSync(f, "utf8")).join("");
}

/**
 * Split a single-file journal into day segments and remove it; returns how many segments were
 * written (0 when there is nothing to migrate). Lines keep their bytes and their order: a line goes
 * to the day of its `t`, but never to an earlier day than the line before it (a sweep over midnight
 * logs its start time late). Safe to repeat after an interruption: the old file goes last, and a
 * part that is already in its segment is not added again.
 */
export function migrateJournal(dir: string): number {
  const legacy = join(dir, LEGACY);
  if (!existsSync(legacy)) return 0;
  const buf = readFileSync(legacy);
  const parts: { day: string; from: number; to: number }[] = [];
  for (let at = 0; at < buf.length; ) {
    const nl = buf.indexOf(10, at);
    const end = nl < 0 ? buf.length : nl + 1;
    const last = parts.at(-1);
    const day = /^\{"t":"(\d{4}-\d{2}-\d{2})T/.exec(buf.toString("latin1", at, at + 24))?.[1];
    if (last && (!day || day <= last.day)) last.to = end;
    else parts.push({ day: day ?? new Date().toISOString().slice(0, 10), from: at, to: end });
    at = end;
  }
  mkdirSync(join(dir, SEGMENTS), { recursive: true });
  let written = 0;
  for (const p of parts) {
    const file = join(dir, SEGMENTS, `${p.day}.jsonl`);
    let part = buf.subarray(p.from, p.to);
    if (part.at(-1) !== 10) part = Buffer.concat([part, Buffer.from("\n")]); // a torn last line must not swallow the next record
    const present = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
    if (present.includes(part)) continue;
    writeFileSync(`${file}.tmp`, Buffer.concat([present, part]));
    renameSync(`${file}.tmp`, file);
    written++;
  }
  rmSync(legacy);
  return written;
}

export interface Heartbeat {
  sweepId: string;
  at: string;
  [k: string]: unknown;
}

/** The last sweep's heartbeat in a journal dir, or null — read-only (never creates the dir). */
export function readHeartbeat(dir: string): Heartbeat | null {
  const hb = readJson<Partial<Heartbeat> | null>(join(dir, "heartbeat.json"), null);
  return hb && typeof hb.at === "string" && typeof hb.sweepId === "string" ? (hb as Heartbeat) : null;
}

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}
