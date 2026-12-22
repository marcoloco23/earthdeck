// A new discovery replaces the lists the sweeps are using, so it must not cut open cases loose. The
// kernel finds a case by AOI id and checks it against the AOI's box: drop the AOI and the case is
// never looked at again; move the box under the same id and evidence from another place lands on it.
// So an AOI with an open case keeps its previous definition until the case is done, and one run
// changes at most a share of a list: a half-empty answer upstream cannot wipe the watch.

import { TERMINAL_STATUSES, type Finding } from "../../ledger/schema.js";
import type { Ledger } from "../../ledger/store.js";
import { Journal } from "../journal.js";
import { RULES } from "../rules/index.js";
import type { WatchAoi, Watchlist } from "../watchlist.js";

/** Share of a list's AOIs one run may add, and remove, and move (each). The rest waits for the next run. */
export const MAX_CHANGE = 0.5;

export interface ListDiff {
  before: number;
  after: number;
  added: string[];
  removed: string[];
  /** Same id, new box. */
  moved: string[];
  /** Same box, new rules or thresholds. */
  retuned: string[];
  /** Previous definition kept because a case is open on it. */
  kept: { aoi: string; why: "dropped" | "moved"; findings: string[] }[];
  /** Changes over the cap, left for the next run. */
  deferred: number;
}

/** The open case each rule has on an AOI, looked up exactly as the kernel does. */
export type OpenCases = (aoi: WatchAoi) => Finding[];

export function openCasesFrom(ledger: Ledger, journal: Pick<Journal, "findingFor">): OpenCases {
  return (aoi) =>
    aoi.rules.flatMap(({ name }) => {
      const rule = RULES.get(name);
      const id = rule && [rule.version, ...(rule.supersedes ?? [])].map((v) => journal.findingFor(Journal.findingKey(rule.name, v, aoi.id))).find(Boolean);
      const f = id ? ledger.get(id) : undefined;
      return f && !TERMINAL_STATUSES.includes(f.status) ? [f] : [];
    });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function mergeList(prev: Watchlist, next: Watchlist, openCases: OpenCases, o: { now: number; maxChange?: number }): { watchlist: Watchlist; diff: ListDiff } {
  const cap = Math.ceil(prev.aois.length * (o.maxChange ?? MAX_CHANGE));
  const diff: ListDiff = { before: prev.aois.length, after: 0, added: [], removed: [], moved: [], retuned: [], kept: [], deferred: 0 };
  const prevById = new Map(prev.aois.map((a) => [a.id, a]));
  const nextIds = new Set(next.aois.map((a) => a.id));
  /** Record a change if the cap allows it. */
  const allow = (list: string[], id: string): boolean => {
    if (list.length < cap) return list.push(id) > 0;
    diff.deferred++;
    return false;
  };
  const keep = (aoi: WatchAoi, why: "dropped" | "moved", cases: Finding[]): boolean => {
    if (cases.length) diff.kept.push({ aoi: aoi.id, why, findings: cases.map((f) => f.findingId) });
    return cases.length > 0;
  };

  const aois: WatchAoi[] = [];
  for (const a of next.aois) {
    const p = prevById.get(a.id);
    if (!p) {
      if (allow(diff.added, a.id)) aois.push(a);
    } else if (!same(p.bbox, a.bbox)) {
      // Within the cooldown the kernel adds new evidence to the open case, whatever its status.
      const attached = openCases(p).filter((f) => f.status === "candidate" || o.now - Date.parse(f.updatedAt) < p.cooldownDays * 86_400_000);
      aois.push(!keep(p, "moved", attached) && allow(diff.moved, a.id) ? a : p);
    } else {
      if (!same([p.rules, p.control, p.cooldownDays], [a.rules, a.control, a.cooldownDays])) diff.retuned.push(a.id);
      aois.push(a);
    }
  }
  // Lists are ranked, so the last-ranked go first. Only candidates still need their AOI: to be confirmed.
  const stay = prev.aois.filter((p) => !nextIds.has(p.id)).reverse().filter((p) => keep(p, "dropped", openCases(p).filter((f) => f.status === "candidate")) || !allow(diff.removed, p.id));
  aois.push(...stay.reverse());
  diff.after = aois.length;
  const note = stay.length ? ` Plus ${stay.length} AOIs of earlier runs, kept while a case on them is open or until the next run.` : "";
  return { watchlist: { ...next, description: `${next.description ?? ""}${note}`, aois }, diff };
}

export function diffLine(name: string, d: ListDiff): string {
  return `${name}: ${d.before} → ${d.after} AOIs (+${d.added.length} −${d.removed.length}, ${d.moved.length} moved, ${d.retuned.length} retuned; ${d.kept.length} kept for an open case; ${d.deferred} changes left for the next run)`;
}
