// `terrakeep discover` — generate the sweep's watchlists from data instead of by hand.
//
//   terrakeep discover --out watchlists/generated [--max-per-list N] [--only a,b] [--budget 200]
//
// Five lists, each from open data (see src/watch/discover/*.ts for sources + quirks):
//   forest-hotspots.json     GFW integrated alerts, top GADM level-2 areas, last 30 days
//   flaring-fields.json      EOG VIIRS Nightfire annual flare sites, clustered into fields
//   methane-basins.json      Climate TRACE v7 oil & gas CH₄ sources, clustered into basins
//   protected-fires.json     largest forested tropical WDPA protected areas (IUCN Ia–IV first)
//   controls-generated.json  expected-quiet cores of the largest tropical Intact Forest Landscapes
// plus `_summary.json` (counts, sources + versions, API calls). Every AOI passes
// `parseWatchlist`; ids derive from dataset ids (GADM, VNF site location, Climate TRACE source
// id, WDPA site id, IFL id) so watermarks and cooldowns survive re-runs. ~30 requests, no CDSE.
// Flare fields and methane basins are named after the county/state/country around their
// centroid (Nominatim reverse, ≤ 1 req/s, ≤ 120 per run, cached in `_places.json`; admin
// levels only, so never an operator or a person).
//
// The scheduled job runs it as an update (`--previous DIR`): the new lists are merged into the ones
// in force (see discover/merge.ts), the diff is journaled, and a list whose source failed stays as it was.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gfwApiKey, ledgerDir } from "../config.js";
import { Ledger } from "../ledger/store.js";
import type { BBox } from "../types.js";
import { isoDate, uuidv7 } from "../util.js";
import { buildControls, fetchControls, IFL_DATASET, IFL_VERSION } from "./discover/controls.js";
import { buildFlaringFields, fetchFlaring, fieldCentroid, flareFields } from "./discover/flaring.js";
import { ADM2_ALERTS_DATASET, buildForestHotspots, fetchForest, GADM_DATASET } from "./discover/forest.js";
import { DiscoverHttp } from "./discover/http.js";
import { diffLine, mergeList, openCasesFrom, type ListDiff } from "./discover/merge.js";
import { buildMethaneBasins, fetchMethane, methaneBasins, parseCtRows } from "./discover/methane.js";
import { PlaceNamer, placeKey } from "./discover/places.js";
import { buildProtectedFires, fetchProtected, WDPA_ALERTS_DATASET, WDPA_DATASET } from "./discover/protected.js";
import { Journal } from "./journal.js";
import { parseWatchlist, type Watchlist } from "./watchlist.js";

export const LISTS = {
  "forest-hotspots": 150,
  "flaring-fields": 60,
  "methane-basins": 40,
  "protected-fires": 80,
  "controls-generated": 20,
} as const;
export type ListName = keyof typeof LISTS;

export interface DiscoverOptions {
  out: string;
  maxPerList?: number;
  only?: ListName[];
  budget?: number;
  today?: string;
  log?: (s: string) => void;
  gfwKey?: string | null;
  record?: (seq: number, source: string, url: string, body: string) => void;
  /** Pause between Nominatim reverse lookups (ToS: ≤ 1/s). Default 1100 ms; tests pass 0. */
  geocodeDelayMs?: number;
}

export interface ListSummary {
  file: string;
  /** When this list was last rebuilt from its source. */
  generatedAt?: string;
  entities: number;
  aois: number;
  source: string;
  versions: Record<string, string | number>;
  /** Entities dropped while building (with why). */
  skipped?: string[];
  notes?: string[];
  error?: string;
  /** An update's changes against the previous list (counts; the ids are in the journal). */
  diff?: Record<keyof ListDiff, number>;
}

export interface DiscoverSummary {
  generatedAt: string;
  tool: string;
  lists: Partial<Record<ListName, ListSummary>>;
  totals: { aois: number; controls: number };
  requests: { total: number; bySource: Record<string, number>; budget: number };
  elapsedMs: number;
}

/** Validate (the same parser `terrakeep watch` uses) and write one list. */
function writeList(out: string, name: string, wl: Watchlist): string {
  const file = `${name}.json`;
  parseWatchlist(JSON.parse(JSON.stringify(wl)), file);
  writeFileSync(join(out, file), JSON.stringify(wl, null, 2) + "\n");
  return file;
}

export async function discover(o: DiscoverOptions): Promise<DiscoverSummary> {
  const t0 = Date.now();
  const log = o.log ?? (() => {});
  const today = o.today ?? isoDate(0);
  const budget = o.budget ?? 200;
  const http = new DiscoverHttp({ gfwApiKey: o.gfwKey === undefined ? gfwApiKey() : o.gfwKey, budget, log, record: o.record });
  const want = (l: ListName) => !o.only || o.only.includes(l);
  const max = (l: ListName) => o.maxPerList ?? LISTS[l];
  mkdirSync(o.out, { recursive: true });
  const lists: DiscoverSummary["lists"] = {};
  let hotspotBoxes: BBox[] = [];
  const places = new PlaceNamer(http, PlaceNamer.load(o.out), { delayMs: o.geocodeDelayMs });
  const placeAt = (lat: number, lon: number) => places.cache[placeKey(lat, lon)] ?? null;

  const run = async (name: ListName, source: string, fn: () => Promise<Omit<ListSummary, "source">>) => {
    if (!want(name)) return;
    log(`${name}:`);
    try {
      const s = await fn();
      lists[name] = { ...s, source, generatedAt: new Date().toISOString() };
      log(`  → ${s.file}: ${s.entities} ${name === "controls-generated" ? "cores" : "entities"}, ${s.aois} AOIs${s.skipped?.length ? ` (${s.skipped.length} skipped)` : ""}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lists[name] = { file: `${name}.json`, entities: 0, aois: 0, source, versions: {}, error: msg };
      log(`  ✗ ${name}: ${msg} — previous file (if any) left untouched`);
    }
  };

  // Sequential on purpose: polite to GFW, and the call log reads top to bottom.
  await run("forest-hotspots", "GFW Data API — integrated deforestation alerts (GLAD-L/GLAD-S2/RADD) + GADM 4.1", async () => {
    const raw = await fetchForest(http, max("forest-hotspots"));
    const r = buildForestHotspots(raw, today);
    hotspotBoxes = r.watchlist.aois.map((a) => a.bbox as BBox);
    return {
      file: writeList(o.out, "forest-hotspots", r.watchlist),
      entities: r.areas.length,
      aois: r.watchlist.aois.length,
      versions: { [ADM2_ALERTS_DATASET]: raw.alertsVersion, [GADM_DATASET]: raw.gadmVersion, window: `${raw.window.from}..${raw.window.to}` },
      skipped: r.skipped,
    };
  });
  await run("flaring-fields", "EOG VIIRS Nightfire annual global flare summary (Colorado School of Mines)", async () => {
    const raw = await fetchFlaring(http);
    for (const f of flareFields(raw.sites).slice(0, max("flaring-fields"))) {
      const c = fieldCentroid(f);
      await places.at(c.lat, c.lon);
    }
    const r = buildFlaringFields(raw, max("flaring-fields"), today, placeAt);
    return { file: writeList(o.out, "flaring-fields", r.watchlist), entities: r.fields.length, aois: r.watchlist.aois.length, versions: { vnfYear: raw.year, vnfFile: raw.url.split("/").pop()!, sites: raw.sites.length } };
  });
  await run("methane-basins", "Climate TRACE v7 (CC BY 4.0) — oil & gas production, refining, transport", async () => {
    const raw = await fetchMethane(http);
    for (const b of methaneBasins(parseCtRows(raw).rows).slice(0, max("methane-basins"))) await places.at(b.centroid.lat, b.centroid.lon);
    const r = buildMethaneBasins(raw, max("methane-basins"), today, placeAt);
    return {
      file: writeList(o.out, "methane-basins", r.watchlist),
      entities: r.basins.length,
      aois: r.watchlist.aois.length,
      versions: { api: raw.base },
      notes: [`dropped ${r.dropped.otherBasins} OtherBasins residual rows, ${r.dropped.deepwater} deepwater/offshore rows, ${r.dropped.zero} zero-CH₄ rows before clustering`],
    };
  });
  await run("protected-fires", "WDPA via GFW Data API (IDs/stats only) + GFW integrated alerts per protected area", async () => {
    const raw = await fetchProtected(http, today);
    const r = buildProtectedFires(raw, max("protected-fires"), today);
    return {
      file: writeList(o.out, "protected-fires", r.watchlist),
      entities: r.sites.length,
      aois: r.watchlist.aois.length,
      versions: { [WDPA_DATASET]: raw.wdpaVersion, [WDPA_ALERTS_DATASET]: raw.alertsVersion },
    };
  });
  await run("controls-generated", "Intact Forest Landscapes 2020 (Potapov et al.) via GFW Data API", async () => {
    const raw = await fetchControls(http, max("controls-generated"));
    const r = buildControls(raw, max("controls-generated"), today, hotspotBoxes);
    return { file: writeList(o.out, "controls-generated", r.watchlist), entities: r.watchlist.aois.length, aois: r.watchlist.aois.length, versions: { [IFL_DATASET]: IFL_VERSION }, skipped: r.skipped };
  });

  if (places.calls > 0) places.save(o.out);
  if (places.failures.length) log(`  place names: ${places.failures.length} lookup(s) failed — coordinate names used there`);

  // `--only` re-runs some lists: keep the other lists' entries from the previous summary.
  if (o.only) {
    try {
      const prev = JSON.parse(readFileSync(join(o.out, "_summary.json"), "utf8")) as Partial<DiscoverSummary>;
      const merged: DiscoverSummary["lists"] = {};
      for (const k of Object.keys(LISTS) as ListName[]) {
        const v = want(k) ? lists[k] : prev.lists?.[k];
        if (v) merged[k] = v;
      }
      for (const k of Object.keys(LISTS) as ListName[]) delete lists[k];
      Object.assign(lists, merged);
    } catch {
      // no previous summary
    }
  }
  const ok = Object.values(lists).filter((l) => !l.error);
  const summary: DiscoverSummary = {
    generatedAt: new Date().toISOString(),
    tool: "terrakeep discover",
    lists,
    totals: { aois: ok.reduce((s, l) => s + l.aois, 0), controls: lists["controls-generated"]?.error ? 0 : (lists["controls-generated"]?.aois ?? 0) },
    requests: { total: http.count, bySource: http.bySource(), budget },
    elapsedMs: Date.now() - t0,
  };
  writeFileSync(join(o.out, "_summary.json"), JSON.stringify(summary, null, 2) + "\n");
  return summary;
}

/** Discover into a staging dir, then merge the result into the lists in force. Writes nothing on a dry run. */
export async function updateWatchlists(o: DiscoverOptions & { previous: string; ledgerDir: string; maxChange?: number; dryRun?: boolean }): Promise<{ summary: DiscoverSummary; diffs: Partial<Record<ListName, ListDiff>> }> {
  const log = o.log ?? (() => {});
  const stage = mkdtempSync(join(tmpdir(), "earthdeck-discover-"));
  try {
    for (const f of readdirSync(o.previous)) if (f.endsWith(".json")) cpSync(join(o.previous, f), join(stage, f));
    const before = JSON.parse(readFileSync(join(stage, "_summary.json"), "utf8")) as DiscoverSummary;
    const summary = await discover({ ...o, out: stage });
    const journalDir = join(o.ledgerDir, "watch");
    const cases = existsSync(join(o.ledgerDir, "entries.jsonl"));
    if (!cases) log(`  no ledger in ${o.ledgerDir}: open cases are not considered`);
    const keys = existsSync(join(journalDir, "keys.json")) ? (JSON.parse(readFileSync(join(journalDir, "keys.json"), "utf8")) as Record<string, string>) : {};
    const openCases = cases ? openCasesFrom(Ledger.open(o.ledgerDir, { createKey: false }), { findingFor: (k) => keys[k] }) : () => [];

    const diffs: Partial<Record<ListName, ListDiff>> = {};
    for (const name of Object.keys(summary.lists) as ListName[]) {
      const l = summary.lists[name]!;
      const old = before.lists[name];
      if (l.error || (o.only && !o.only.includes(name))) {
        // Untouched: still the previous list, with its own age.
        summary.lists[name] = { ...(old ?? l), generatedAt: old?.generatedAt ?? before.generatedAt, ...(l.error ? { error: l.error } : {}) };
        continue;
      }
      const read = (dir: string) => parseWatchlist(JSON.parse(readFileSync(join(dir, l.file), "utf8")), l.file);
      const { watchlist, diff } = mergeList(read(o.previous), read(stage), openCases, { now: Date.now(), maxChange: o.maxChange });
      writeList(stage, name, watchlist);
      diffs[name] = diff;
      l.aois = diff.after;
      l.diff = Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, Array.isArray(v) ? v.length : v])) as Record<keyof ListDiff, number>;
      log(diffLine(name, diff));
    }
    summary.totals = { aois: Object.values(summary.lists).reduce((s, l) => s + l.aois, 0), controls: summary.lists["controls-generated"]?.aois ?? 0 };
    writeFileSync(join(stage, "_summary.json"), JSON.stringify(summary, null, 2) + "\n");
    if (!o.dryRun) {
      mkdirSync(o.out, { recursive: true });
      for (const f of readdirSync(stage)) cpSync(join(stage, f), join(o.out, f));
      const errors = Object.fromEntries(Object.entries(summary.lists).flatMap(([k, l]) => (l.error ? [[k, l.error]] : [])));
      new Journal(journalDir).append({ t: summary.generatedAt, sweepId: uuidv7(), kind: "discovery", lists: diffs, errors });
    }
    return { summary, diffs };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export async function runDiscoverCli(argv: string[]): Promise<void> {
  const out = (s: string) => process.stdout.write(s + "\n");
  const opt = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  if (argv.includes("--help") || argv.includes("-h")) {
    out("usage: terrakeep discover [--out watchlists/generated] [--max-per-list N] [--only forest-hotspots,flaring-fields,…] [--budget 200]");
    out("       terrakeep discover --previous DIR [--out DIR] [--max-change 0.5] [--dry-run]   update the lists in DIR: open cases keep their AOI, the diff is journaled");
    return;
  }
  const maxArg = opt("--max-per-list");
  const maxPerList = maxArg === undefined ? undefined : Number(maxArg);
  if (maxPerList !== undefined && !(Number.isInteger(maxPerList) && maxPerList > 0)) throw new Error("--max-per-list must be a positive integer");
  const only = opt("--only")?.split(",").map((s) => s.trim()) as ListName[] | undefined;
  for (const l of only ?? []) if (!(l in LISTS)) throw new Error(`--only: unknown list ${l} (have ${Object.keys(LISTS).join(", ")})`);
  const dir = opt("--out") ?? "watchlists/generated";
  const recordDir = opt("--record");
  if (recordDir) mkdirSync(recordDir, { recursive: true });
  const record = recordDir
    ? (seq: number, source: string, _url: string, body: string) => writeFileSync(join(recordDir, `${String(seq).padStart(2, "0")}-${source}.txt`), body)
    : undefined;

  const dryRun = argv.includes("--dry-run");
  const previous = opt("--previous") ?? (dryRun ? dir : undefined);
  const maxChange = opt("--max-change") === undefined ? undefined : Number(opt("--max-change"));
  if (maxChange !== undefined && !(maxChange > 0 && maxChange <= 1)) throw new Error("--max-change must be a share between 0 and 1");

  out(`terrakeep discover → ${dir}${maxPerList ? ` (max ${maxPerList} per list)` : ""}${previous ? ` (update of ${previous})` : ""}${dryRun ? " — DRY RUN" : ""}`);
  const options = { out: dir, maxPerList, only, budget: opt("--budget") ? Number(opt("--budget")) : undefined, log: out, record };
  const s = previous ? (await updateWatchlists({ ...options, previous, ledgerDir: ledgerDir(), maxChange, dryRun })).summary : await discover(options);
  out("");
  for (const [name, l] of Object.entries(s.lists)) out(`  ${l.error ? "✗" : "✓"} ${name.padEnd(20)} ${l.error ? l.error : `${l.entities} → ${l.aois} AOIs`}`);
  out(`  API requests: ${s.requests.total} (${Object.entries(s.requests.bySource).map(([k, v]) => `${k} ${v}`).join(", ")}) of budget ${s.requests.budget}; ${(s.elapsedMs / 1000).toFixed(1)} s`);
  out(`  ${s.totals.aois} AOIs total (${s.totals.controls} control) — ${dryRun ? "nothing written" : `summary in ${join(dir, "_summary.json")}`}`);
  if (Object.values(s.lists).some((l) => l.error)) process.exitCode = 1;
}
