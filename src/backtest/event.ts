// A backtest event: one documented thing that happened (or a place where nothing should),
// with public citations, the dates it began and became widely known, and which rules ought
// to have seen it. Plain JSON in `backtest/events/` — the schema is documented in
// `backtest/README.md`; a contributor can add an event with a pull request.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { BBox } from "../types.js";
import { assertBBox } from "../util.js";
import { loadWatchlists, type WatchAoi } from "../watch/watchlist.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
const ruleRef = z.object({ name: z.string().min(1), params: z.record(z.string(), z.unknown()).default({}) });

export const backtestEvent = z
  .object({
    version: z.literal(1),
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, "id: lowercase letters, digits, dashes"),
    title: z.string().min(1).max(160),
    /** `event`: it happened. `non_event`: a known look-alike that is not what the rule claims. `control`: a quiet place. */
    kind: z.enum(["event", "non_event", "control"]),
    /** What happened, in plain words. */
    summary: z.string().min(1).max(2000),
    /** Public sources for the facts and dates above. `supports` says which claim a source backs. */
    citations: z.array(z.object({ title: z.string().min(1), url: z.string().regex(/^https:\/\//, "citation url must be https"), publisher: z.string().optional(), supports: z.string().min(1) })).min(1),
    /** A box of its own, or an AOI of a watchlist in `watchlists/` (its rules and params come along). */
    place: z.union([
      z.object({ name: z.string().min(1).max(120), bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]) }),
      z.object({ watchlist: z.string().min(1), aoi: z.string().min(1) }),
    ]),
    /** Documented start (first day of the thing itself). Null for a chronic condition or a control — then say why in `onsetNote`. */
    onset: day.nullable(),
    onsetNote: z.string().max(500).optional(),
    /** The day it was widely reported (major outlets, an official declaration). Null when it never was. */
    widelyReported: day.nullable(),
    /** The days to replay, inclusive; one sweep every `stepHours`. */
    window: z.object({ from: day, to: day, stepHours: z.number().int().min(1).max(24 * 30).default(24) }),
    /** Rules that should fire (or must stay quiet). Optional for a watchlist place: default = that AOI's rules. */
    rules: z.array(ruleRef).min(1).optional(),
    expected: z.enum(["should_detect", "should_not_detect"]),
    notes: z.string().max(2000).optional(),
  })
  .superRefine((e, ctx) => {
    if (e.window.from > e.window.to) ctx.addIssue({ code: "custom", message: "window.from must not be after window.to", path: ["window"] });
    if (e.onset === null && !e.onsetNote) ctx.addIssue({ code: "custom", message: "onset is null: say why in onsetNote", path: ["onsetNote"] });
    if ("bbox" in e.place && !e.rules) ctx.addIssue({ code: "custom", message: "a bbox place needs rules[]", path: ["rules"] });
    if (e.kind === "event" && e.expected !== "should_detect") ctx.addIssue({ code: "custom", message: "kind 'event' is expected to be detected; use non_event or control for should_not_detect", path: ["expected"] });
    if (e.kind !== "event" && e.expected !== "should_not_detect") ctx.addIssue({ code: "custom", message: `kind '${e.kind}' must be should_not_detect`, path: ["expected"] });
  });
export type BacktestEvent = z.infer<typeof backtestEvent>;

export function parseEvent(json: unknown, where = "event"): BacktestEvent {
  const r = backtestEvent.safeParse(json);
  if (!r.success) throw new Error(`${where}: ${r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  if ("bbox" in r.data.place) assertBBox(r.data.place.bbox as BBox);
  return r.data;
}

export function loadEvent(file: string): BacktestEvent {
  return parseEvent(JSON.parse(readFileSync(file, "utf8")), file);
}

/** Every `*.json` in a directory (`_*.json` skipped), sorted by file name; ids must be unique. */
export function loadEvents(dir: string): BacktestEvent[] {
  const events = readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.startsWith("_"))
    .sort()
    .map((f) => loadEvent(join(dir, f)));
  const seen = new Set<string>();
  for (const e of events) {
    if (seen.has(e.id)) throw new Error(`${dir}: duplicate event id ${e.id}`);
    seen.add(e.id);
  }
  return events;
}

/**
 * The AOI the kernel will sweep for this event. A watchlist place keeps the AOI's own rules
 * and params (narrowed to `event.rules` names when given, whose params then override).
 */
export function eventAoi(e: BacktestEvent, watchlistsDir = "watchlists"): WatchAoi {
  const quiet = e.expected === "should_not_detect";
  if ("bbox" in e.place) {
    return { id: e.id, name: e.place.name, bbox: e.place.bbox, tags: ["backtest"], control: quiet, cooldownDays: 30, rules: e.rules!.map((r) => ({ name: r.name, params: r.params })) };
  }
  const { watchlist, aoi: aoiId } = e.place;
  const aoi = loadWatchlists(join(watchlistsDir, watchlist)).flatMap((w) => w.aois).find((a) => a.id === aoiId);
  if (!aoi) throw new Error(`event ${e.id}: no AOI ${aoiId} in ${join(watchlistsDir, watchlist)}`);
  const rules = e.rules
    ? e.rules.map((r) => {
        const own = aoi.rules.find((x) => x.name === r.name);
        return { name: r.name, params: { ...(own?.params ?? {}), ...r.params } };
      })
    : aoi.rules;
  return { ...aoi, control: aoi.control || quiet, rules };
}
