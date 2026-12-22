// The clock every date default reads. Production never pins it, so `nowMs()` is `Date.now()`.
// `earthdeck backtest` pins it to a past instant: tools then ask for "the last N days" as of
// that instant, and each client with its own idea of "latest" (near-real-time feeds, whole-
// history files) reads `asOf()` to stay behind it — or says it cannot (`notBacktestable`).

let pinned: number | null = null;

export interface AsOfNote {
  /** Short source id, e.g. "firms", "eog-vnf", "open-meteo-forecast". */
  source: string;
  /** `unavailable`: the source cannot serve the pinned date. `caveat`: it can, with a stated limit. */
  kind: "unavailable" | "caveat";
  reason: string;
}

const notes = new Map<string, AsOfNote>();

/** Pin "now" to an RFC 3339 instant (backtests only); `null` returns to the real clock. */
export function pinClock(iso: string | null): void {
  if (iso === null) {
    pinned = null;
    return;
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`pinClock: not a date: ${iso}`);
  pinned = ms;
}

export function nowMs(): number {
  return pinned ?? Date.now();
}

/** The pinned instant (RFC 3339), or null in production. */
export function asOf(): string | null {
  return pinned === null ? null : new Date(pinned).toISOString();
}

/** The pinned UTC day (YYYY-MM-DD), or null in production. */
export function asOfDay(): string | null {
  return asOf()?.slice(0, 10) ?? null;
}

/** Message prefix a harness can recognise after the error crossed a tool boundary as text. */
export const NOT_BACKTESTABLE = "not backtestable";

/** A source that cannot answer for the pinned date. Recorded, so a caller that swallows it still shows up. */
export class NotBacktestable extends Error {
  constructor(
    readonly source: string,
    readonly reason: string,
  ) {
    super(`${NOT_BACKTESTABLE}: ${source} — ${reason}`);
    this.name = "NotBacktestable";
    record({ source, kind: "unavailable", reason });
  }
}

/** A limit on how faithfully a source replays the pinned date (no-op in production). */
export function asOfCaveat(source: string, reason: string): void {
  if (pinned !== null) record({ source, kind: "caveat", reason });
}

function record(n: AsOfNote): void {
  notes.set(`${n.kind}\n${n.source}\n${n.reason}`, n);
}

/** Notes recorded since the last call (deduplicated), and forget them. */
export function drainAsOfNotes(): AsOfNote[] {
  const out = [...notes.values()];
  notes.clear();
  return out;
}
