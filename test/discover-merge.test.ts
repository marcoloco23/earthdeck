// A scheduled discovery updates the lists in force: open cases keep their AOI, the change is capped,
// a failed list stays, the diff is journaled, a dry run writes nothing. Offline.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../src/ledger/store.js";
import type { Finding } from "../src/ledger/schema.js";
import { updateWatchlists } from "../src/watch/discover.js";
import { mergeList } from "../src/watch/discover/merge.js";
import { Journal, readJournal } from "../src/watch/journal.js";
import { forestLoss } from "../src/watch/rules/forestLoss.js";
import { generatedListsDir, listTimes, loadWatchlists, SCHEDULED_LISTS, type WatchAoi, type Watchlist } from "../src/watch/watchlist.js";
import { jsonResponse, mockFetch, textResponse } from "./helpers.js";

const tmp = () => mkdtempSync(join(tmpdir(), "earthdeck-merge-"));
const aoi = (id: string, x = 0, minHa = 25): WatchAoi => ({ id, name: id.toUpperCase(), bbox: [x, 0, x + 1, 1], tags: [], control: false, cooldownDays: 30, rules: [{ name: "forest_loss", params: { minHa } }] });
const list = (...aois: WatchAoi[]): Watchlist => ({ version: 1, name: "L", description: "d.", aois });
const NOW = Date.parse("2026-12-22T00:00:00Z");
const find = (status: string, updatedAt: string) => ({ findingId: `f-${status}`, status, updatedAt }) as Finding;
const ids = (w: Watchlist) => w.aois.map((a) => a.id);

test("mergeList: open candidates keep a dropped AOI; other dropped AOIs go, the last-ranked first", () => {
  const prev = list(aoi("a"), aoi("b"), aoi("c"), aoi("d"));
  const cases = (a: WatchAoi) => (a.id === "b" ? [find("candidate", "2026-09-01T00:00:00Z")] : a.id === "c" ? [find("published", "2026-12-21T00:00:00Z")] : []);
  const { watchlist, diff } = mergeList(prev, list(aoi("a"), aoi("e")), cases, { now: NOW });
  assert.deepEqual(ids(watchlist), ["a", "e", "b"]);
  assert.deepEqual([diff.added, diff.removed, diff.deferred], [["e"], ["d", "c"], 0]);
  assert.deepEqual(diff.kept, [{ aoi: "b", why: "dropped", findings: ["f-candidate"] }]);
  assert.match(watchlist.description!, /^d\. Plus 1 AOIs of earlier runs/);
  // The case is done by the next run: its AOI goes too.
  assert.deepEqual(ids(mergeList(watchlist, list(aoi("a"), aoi("e")), () => [], { now: NOW }).watchlist), ["a", "e"]);
});

test("mergeList: a moved box waits while its case can still take evidence; same box takes new thresholds", () => {
  const prev = list(aoi("a"), aoi("b"), aoi("c"), aoi("d"), aoi("e"), aoi("f"));
  const next = list(aoi("a", 5), aoi("b", 5), aoi("c", 5), aoi("d", 5), aoi("e", 0, 40), aoi("f"));
  const cases: Record<string, Finding[]> = {
    a: [find("candidate", "2026-08-01T00:00:00Z")],
    b: [find("published", "2026-12-10T00:00:00Z")], // inside the 30-day cooldown
    c: [find("published", "2026-10-01T00:00:00Z")], // the kernel would open a new case by now
    e: [find("candidate", "2026-08-01T00:00:00Z")],
  };
  const { watchlist, diff } = mergeList(prev, next, (a) => cases[a.id] ?? [], { now: NOW });
  assert.deepEqual(watchlist.aois.map((a) => a.bbox[0]), [0, 0, 5, 5, 0, 0]);
  assert.deepEqual([diff.moved, diff.retuned, diff.kept.map((k) => k.aoi)], [["c", "d"], ["e"], ["a", "b"]]);
  assert.equal(watchlist.aois[4]!.rules[0]!.params.minHa, 40);
});

test("mergeList: one run changes at most a share of the list; repeating it converges", () => {
  const prev = list(...["a", "b", "c", "d"].map((i) => aoi(i)));
  const next = list(...["w", "x", "y", "z"].map((i) => aoi(i)));
  const first = mergeList(prev, next, () => [], { now: NOW, maxChange: 0.5 });
  assert.deepEqual(ids(first.watchlist), ["w", "x", "a", "b"]);
  assert.equal(first.diff.deferred, 4);
  const second = mergeList(first.watchlist, next, () => [], { now: NOW, maxChange: 0.5 });
  assert.deepEqual(ids(second.watchlist).sort(), ["w", "x", "y", "z"]);
  assert.equal(second.diff.deferred, 0);
});

test("updateWatchlists: failed lists stay with their age, an open case keeps its AOI, the diff is journaled; a dry run writes nothing", async (t) => {
  // Forest answers with one new area; every other source is down.
  const fm = mockFetch((url) => {
    const u = new URL(url);
    if (!u.pathname.includes("gadm")) return textResponse("gone", { status: 404 });
    const sql = u.searchParams.get("sql");
    if (!sql) return jsonResponse({ data: { versions: ["v1"] } });
    if (sql.includes("MAX(")) return jsonResponse({ data: [{ max: "2026-12-20" }] });
    if (sql.includes("ORDER BY")) return jsonResponse({ data: [{ iso: "BRA", adm1: 99, adm2: 1, sum: 10, avg: 1, count: 5 }] });
    if (sql.includes("gfw_bbox")) return jsonResponse({ data: [{ gid_2: "BRA.99.1_1", name_0: "Brazil", name_1: "P", name_2: "Q", gfw_bbox: [0, 0, 1, 1] }] });
    return jsonResponse({ data: [] });
  });
  t.after(fm.restore);
  const previous = tmp();
  cpSync("watchlists/generated", previous, { recursive: true });
  const old = loadWatchlists(join(previous, "forest-hotspots.json"))[0]!.aois;
  const ledgerDir = tmp();
  const open = old[7]!;
  const findingId = "01994a2e-0000-7000-8000-00000000d0aa";
  Ledger.open(ledgerDir).append({
    kind: "created", findingId, actor: "system:forest_loss@1.0", rule: { name: "forest_loss", version: "1.0" }, title: "T", summary: "S", tier: 1, bbox: open.bbox,
    geometry: { type: "Point", coordinates: [open.bbox[0], open.bbox[1]] }, aoi: { id: open.id, name: open.name, tags: [] }, observedAt: "2026-12-01T00:00:00Z",
    evidence: [{ id: "e", kind: "alert", source: "gfw", datetime: "2026-12-01T00:00:00Z", method: { name: "forest_alerts", version: "1.0" }, values: { ha: 30 } }], context: {}, blindSpots: ["x"],
  });
  new Journal(join(ledgerDir, "watch")).setFinding(Journal.findingKey(forestLoss.name, forestLoss.version, open.id), findingId);

  const out = join(ledgerDir, SCHEDULED_LISTS);
  const opts = { previous, out, ledgerDir, gfwKey: "K", geocodeDelayMs: 0 };
  const dry = await updateWatchlists({ ...opts, dryRun: true });
  assert.equal(existsSync(out), false);
  assert.equal(readJournal(join(ledgerDir, "watch")), "");
  assert.equal(generatedListsDir(ledgerDir), "watchlists/generated");

  const { summary, diffs } = await updateWatchlists(opts);
  assert.deepEqual(diffs, dry.diffs);
  const d = diffs["forest-hotspots"]!;
  assert.deepEqual([d.added, d.removed.length], [["bra-99-1"], Math.ceil(old.length / 2)]);
  assert.deepEqual(d.kept, [{ aoi: open.id, why: "dropped", findings: [findingId] }]);
  assert.equal(generatedListsDir(ledgerDir), out);
  const now = loadWatchlists(out);
  assert.equal(now.length, 5);
  assert.ok(now.flatMap((w) => w.aois).some((a) => a.id === open.id));
  assert.equal(now.flatMap((w) => w.aois).length, summary.totals.aois);
  assert.equal(readFileSync(join(out, "flaring-fields.json"), "utf8"), readFileSync(join(previous, "flaring-fields.json"), "utf8"));
  const text = readFileSync(join(out, "_summary.json"), "utf8");
  assert.equal(listTimes(text)["flaring-fields"], "2026-09-26T21:51:14.558Z");
  assert.equal(listTimes(text)["forest-hotspots"], summary.lists["forest-hotspots"]!.generatedAt);
  assert.match(summary.lists["flaring-fields"]!.error ?? "", /404/);
  const journal = JSON.parse(readJournal(join(ledgerDir, "watch"))) as { kind: string; lists: typeof diffs; errors: Record<string, string> };
  assert.equal(journal.kind, "discovery");
  assert.deepEqual(journal.lists, diffs);
  assert.deepEqual(Object.keys(journal.errors).sort(), ["controls-generated", "flaring-fields", "methane-basins", "protected-fires"]);
  assert.ok(readdirSync(out).includes("_places.json"));
});
