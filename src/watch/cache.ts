// Answers worth keeping between sweeps: only those that cannot change for our purpose. Today that is
// `fire_history`, a place's fire record through a finished calendar year. `<ledger>/watch/cache.json` sits beside
// the watermarks and is synced with them. The key is the tool with all its arguments, so another box, year or
// threshold is another question. A hit costs no quota and works when the provider's allowance is spent.
//
// The integrated deforestation alerts are deliberately not here. One request answers for the window and the five
// years before it; asking for the window alone still is one request, and reads the same raster (6.1 to 6.7 s against
// 6.8 to 9.3 s on the larger areas, 2026-12-23). What saves calls there is asking less often (`Rule.everyHours`).

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asOf } from "../clock.js";

/** Raise when what a cached tool returns, or how it counts, changes: every stored answer is then asked for again. */
const VERSION = 1;
/** About 1 KB each: the file stays under 1 MB. The oldest answers go first. */
const MAX_ENTRIES = 500;
const DAY_MS = 86_400_000;

interface Entry {
  tool: string;
  fetchedAt: string;
  expiresAt: string;
  value: unknown;
}

/** How long an answer holds, ms; 0 = not kept. */
function lifetime(tool: string, args: Record<string, unknown>, value: unknown, fetchedMs: number): number {
  if (tool !== "fire_history") return 0;
  const years = (value as { years?: { detections: number }[] } | null)?.years;
  if (!years?.length) return 0;
  // The archive's last days arrive late: in January the year just finished may still be incomplete. And a record
  // without a single detection is what a faulty empty answer looks like too, so it is not relied on for long.
  if (fetchedMs < Date.UTC(Number(args.throughYear) + 1, 1, 1) || years.every((y) => y.detections === 0)) return DAY_MS;
  // A protected area is asked about year after year, a fire's own box (extreme_fire) only while it burns.
  // Not longer than a season: legal boundaries are re-published monthly and the archive is reprocessed.
  return args.wdpaId ? 90 * DAY_MS : 2 * DAY_MS;
}

export class ResponseCache {
  private entries: Record<string, Entry>;
  private readonly file: string;

  /** `dir` = the journal dir. */
  constructor(
    dir: string,
    private readonly clock: () => number = Date.now,
  ) {
    this.file = join(dir, "cache.json");
    this.entries = read(this.file);
  }

  /** The stored answer, or null. Never one under a pinned clock: a backtest must not read what a live run learned. */
  get(tool: string, args: Record<string, unknown>): { value: unknown; fetchedAt: string } | null {
    if (asOf() !== null) return null;
    const e = this.entries[keyOf(tool, args)];
    const now = this.clock();
    return e && Date.parse(e.fetchedAt) <= now && now < Date.parse(e.expiresAt) ? { value: e.value, fetchedAt: e.fetchedAt } : null;
  }

  put(tool: string, args: Record<string, unknown>, value: unknown): void {
    if (asOf() !== null) return;
    const now = this.clock();
    const ms = lifetime(tool, args, value, now);
    if (!ms) return;
    this.entries[keyOf(tool, args)] = { tool, fetchedAt: new Date(now).toISOString(), expiresAt: new Date(now + ms).toISOString(), value };
    this.entries = Object.fromEntries(
      Object.entries(this.entries)
        .filter(([, e]) => Date.parse(e.expiresAt) > now)
        .sort(([, a], [, b]) => (a.fetchedAt < b.fetchedAt ? 1 : a.fetchedAt > b.fetchedAt ? -1 : 0))
        .slice(0, MAX_ENTRIES),
    );
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ version: VERSION, entries: this.entries }));
    renameSync(`${this.file}.tmp`, this.file);
  }
}

const keyOf = (tool: string, args: Record<string, unknown>): string =>
  createHash("sha256").update(JSON.stringify([tool, Object.entries(args).sort(([a], [b]) => (a < b ? -1 : 1))])).digest("hex").slice(0, 32);

function read(file: string): Record<string, Entry> {
  if (!existsSync(file)) return {};
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as { version?: number; entries?: Record<string, Entry> };
    return j.version === VERSION && j.entries ? j.entries : {};
  } catch {
    return {};
  }
}
