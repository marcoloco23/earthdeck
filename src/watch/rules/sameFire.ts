// One fire, one case, across the two fire rules (fires_in_protected, extreme_fire): each looks in the
// ledger for an open case of the other on the same fire before it opens one, so whichever opened first
// keeps the fire. Both store their detections as [longitude, latitude, frpMw, utc] rows.

import { STATUSES, TERMINAL_STATUSES, type Finding } from "../../ledger/schema.js";
import { kmApart } from "../../clients/nightFires.js";
import { addDays } from "../../util.js";
import { dayStart, type ToolCall } from "./types.js";

type Hit = readonly [lon: number, lat: number, ...rest: unknown[]];

/** Detections this far apart or closer are the same fire, and for this many days (extreme_fire's `sameFireKm`, `sameFireDays`). */
export const SAME_FIRE = { km: 15, days: 30 } as const;

/** Any detection of one set within `km` of one of the other. */
export const near = (a: readonly Hit[], b: readonly Hit[], km: number) => a.some((x) => b.some((y) => Math.abs(x[1] - y[1]) < 1 && kmApart(x, y) <= km));

/** The detections a case of either fire rule stores. */
export function storedHits<T extends Hit>(f: Pick<Finding, "evidence">): T[] {
  return f.evidence.flatMap((e) => ((e.method.params as { detections?: T[] } | undefined)?.detections ?? []).filter((d) => Array.isArray(d) && typeof d[0] === "number" && typeof d[1] === "number"));
}

/**
 * The open case `rule` has on this fire, if any: its id. Read from the ledger (`ledger_list`,
 * `ledger_get`), which costs no quota. A ledger that cannot be read hides no fire: null.
 */
export async function caseUnder(call: ToolCall, rule: string, now: string, fire: readonly Hit[], km: number = SAME_FIRE.km, days: number = SAME_FIRE.days): Promise<string | null> {
  try {
    const open = STATUSES.filter((s) => !TERMINAL_STATUSES.includes(s));
    const listed = (await call("ledger_list", { rule, status: open, since: dayStart(addDays(now.slice(0, 10), -days)), limit: 500 })) as { findings?: { findingId: string }[] };
    for (const { findingId } of listed.findings ?? []) {
      const got = (await call("ledger_get", { findingId })) as { finding?: Finding };
      if (got.finding && near(fire, storedHits(got.finding), km)) return findingId;
    }
  } catch {
    // fall through
  }
  return null;
}
