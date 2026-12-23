// The case page, as a reader gets it (exported HTML, no JavaScript): the reviewed account says
// "as of" when; what arrived later is listed apart from it; withdrawn, replaced and corrected
// cases say so at the top; numbers, dates and jargon are readable. Offline.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountOf } from "../src/ledger/account.js";
import { applyCorrections, planCorrections, reviewerActor, type NarratedBody } from "../src/ledger/corrections.js";
import { publishGates, type Evidence, type Finding } from "../src/ledger/schema.js";
import { Ledger, type EventInput } from "../src/ledger/store.js";
import { exportSite } from "../src/watch/export.js";
import { dayImage, keyNumbers } from "../src/watch/site-render.js";
import { collapseEvidence, explain, mergeCaveats, plainDay, plainHeadline, plainNumber, plainPlace, plainSummary, plainText, termsIn } from "../src/watch/plain.js";

const ID = (c: string) => `01923e5a-0000-7000-8000-00000000000${c}`;
const [STANDS, WITHDRAWN, REPLACED, PENDING, FORECAST, SAME_SENSOR, DROPPED] = ["a", "b", "c", "d", "e", "f", "9"].map(ID) as [string, string, string, string, string, string, string];
const ACTOR = reviewerActor("audit-2026-12-22");
const NOW = new Date("2026-12-22T12:00:00Z");
// Corrections are stamped with the real clock, so the banners carry today's date (UTC), not NOW.
const TODAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date());

const fire = (n: number, day: string, detections: number): Evidence => ({
  id: `firms-${n}-${day}`,
  kind: "alert",
  source: "firms-viirs_noaa20_nrt",
  datetime: `${day}T00:00:00Z`,
  method: { name: "fires_in", version: "1.0" },
  summary: `${detections} detections with FRP ≥ 20 MW inside the AOI, max 88.41234567 MW, window ending ${day}T13:25:01.123Z.`,
  values: { detections, maxFrp: 88.41234567 },
});

interface CaseOpts {
  rule?: string;
  title?: string;
  aoi?: string;
  signal?: Evidence;
  independence?: "sensor" | "provider" | "revisit" | "method" | "statistic";
  text?: string;
  first?: Evidence;
}

function publish(l: Ledger, findingId: string, o: CaseOpts = {}): void {
  const n = findingId.slice(-1);
  const rule = o.rule ?? "fires_in_protected";
  const first = o.first ?? fire(1, "2026-09-26", 17);
  l.append({
    kind: "created",
    findingId,
    actor: `system:${rule}@1.0`,
    rule: { name: rule, version: "1.0" },
    title: o.title ?? `Fires ${n}`,
    summary: "17 detections.",
    tier: 1,
    geometry: { type: "Point", coordinates: [29.2, -1.4] },
    bbox: [29.0, -1.6, 29.4, -1.2],
    aoi: { id: `aoi-${n}`, name: o.aoi ?? "Virunga (COD) — tile 2/2" },
    observedAt: first.datetime,
    evidence: [{ ...first, id: `${first.id}-${n}` }],
    at: "2026-09-26T06:00:00Z",
  });
  l.append({ kind: "confirmed", findingId, actor: `system:${rule}@1.0`, signal: o.signal ?? { id: `vnf-${n}`, kind: "record", source: "eog-vnf-annual", datetime: "2026-09-27T00:00:00Z", method: { name: "vnf", version: "1.0" }, summary: "Listed in the VNF yearly summary." }, independence: o.independence ?? "provider", at: "2026-09-27T06:00:00Z" });
  l.append({ kind: "narrated", findingId, actor: "model:writer-1", text: o.text ?? `Seventeen fires inside Virunga (COD) tile 2/2 near 1.4S, 29.2E\n\nSeventeen detections with FRP above 20 MW were seen in the AOI on 2026-09-26.\n\nKey numbers:\n- detections: 17\n\nCaveats:\n- VIIRS misses fires under cloud or smoke.\n\nConfidence: medium`, model: { id: "writer-1", provider: "test" }, promptSha256: "a".repeat(64), evidenceRefs: [`${first.id}-${n}`], at: "2026-09-27T07:00:00Z" } as EventInput);
  l.append({ kind: "reviewed", findingId, actor: "model:reviewer-1", decision: "approve", verdict: "publish", tier: 1, at: "2026-09-27T07:05:00Z" } as EventInput);
  const gates = publishGates(l.get(findingId)!, "2026-09-27T07:06:00Z");
  assert.ok(gates.ok, gates.missing.join("; "));
  l.append({ kind: "status_changed", findingId, actor: "model:reviewer-1", from: "confirmed", to: "published", reason: "Approved by an independent review.", gates: gates.gates, at: "2026-09-27T07:06:00Z" } as EventInput);
}

const later = (l: Ledger, findingId: string, days: string[]) => {
  for (const [i, day] of days.entries()) l.append({ kind: "evidence_added", findingId, actor: "system:fires_in_protected@1.0", evidence: [{ ...fire(2, day, 900 + i), id: `later-${findingId.slice(-1)}-${day}` }], at: `${day}T06:00:00Z` });
};

async function site() {
  const l = Ledger.open(mkdtempSync(join(tmpdir(), "earthdeck-page-")));
  publish(l, STANDS);
  later(l, STANDS, ["2026-10-01", "2026-10-02", "2026-10-03", "2026-11-30"]);
  publish(l, WITHDRAWN);
  publish(l, REPLACED, { title: "Fires c (duplicate)" });
  publish(l, PENDING);
  publish(l, FORECAST, { rule: "weather_extreme", title: "Tropical Storm X", aoi: "Gulf of Mexico", text: "Tropical Storm X: 55 kt, forecast cone crosses Gulf AOI\n\nThe cone crosses the AOI.\n\nConfidence: medium" });
  // An unpublished case a reviewer closes after a recheck.
  l.append({ kind: "created", findingId: DROPPED, actor: "system:forest_loss@1.0", rule: { name: "forest_loss", version: "1.0" }, title: "Forest loss, Juara: 5003.76 ha in 90 d", summary: "Alerts over 5003.76 ha.", tier: 1, geometry: { type: "Point", coordinates: [-57, -11] }, bbox: [-57.1, -11.1, -56.9, -10.9], aoi: { id: "aoi-g", name: "Juara, Mato Grosso (Brazil)" }, observedAt: "2026-09-27T00:00:00Z", evidence: [{ id: "gfw-g", kind: "alert", source: "gfw-integrated-alerts", datetime: "2026-09-27T00:00:00Z", method: { name: "forest_alerts", version: "1.0" }, summary: "414369 alerts, 5003.76 ha.", values: { ha: 5003.76 } }], at: "2026-09-27T06:00:00Z" });
  publish(l, SAME_SENSOR, { independence: "provider", signal: { ...fire(3, "2026-09-27", 12), id: "second-pass" } });
  const narrate = (f: Finding): NarratedBody => ({ actor: "template:fires_in_protected@1.0", text: `Rewritten headline\n\nRewritten from ${f.evidence.length} reading(s).`, template: { name: "fires_in_protected", version: "1.0" }, promptSha256: "b".repeat(64), evidenceRefs: [f.evidence[0]!.id] });
  const plan = planCorrections(
    l,
    {
      version: 1,
      corrections: [
        { findingId: WITHDRAWN, action: "retract", reason: "This was a volcano, not a fire." },
        { findingId: REPLACED, action: "supersede", supersededBy: STANDS, reason: "The same fires were published twice." },
        { findingId: PENDING, action: "renarrate", reason: "The text gave the wrong unit." },
        { findingId: DROPPED, action: "expire", reason: "Checked again on 2026-12-22: forest alerts here were not denser than in the surrounding region." },
      ],
    },
    { actor: ACTOR, narrate },
  );
  assert.equal(plan.ok, true, JSON.stringify(plan.refused));
  applyCorrections(l, plan);
  const out = join(mkdtempSync(join(tmpdir(), "earthdeck-page-out-")), "site");
  await exportSite({ out, ledgerDir: l.dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", now: NOW });
  const page = (id: string) => readFileSync(join(out, `watch/case/${id}/index.html`), "utf8");
  /** What a reader sees: the article, tags stripped. */
  const text = (id: string) => {
    const html = page(id);
    const article = html.slice(html.indexOf("<article"), html.indexOf("</article>"));
    return article.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1");
  };
  return { l, out, page, text };
}

test("no published page presents evidence newer than its narration as part of the reviewed account", async () => {
  const s = await site();
  for (const f of s.l.list()) {
    const acct = accountOf(s.l.eventsOf(f.findingId));
    const html = s.page(f.findingId);
    const since = html.indexOf('id="since"');
    const tech = html.indexOf('<details class="tech"');
    const account = html.slice(html.indexOf("<article"), since >= 0 ? since : tech);
    for (const e of acct.since) {
      assert.ok(since >= 0, `${f.findingId}: later evidence but no "Since then" section`);
      assert.ok(!account.includes(e.id), `${f.findingId}: ${e.id} is shown inside the reviewed account`);
      const n = String(e.values?.detections);
      assert.ok(!account.includes(`${n} detections`), `${f.findingId}: a later reading (${n} detections) is told as part of the account`);
    }
    if (acct.asOf && f.status !== "candidate") assert.ok(account.includes(`Situation as of ${plainDay(acct.asOf)}`), `${f.findingId}: no "situation as of"`);
  }
  const t = s.text(STANDS);
  assert.match(t, /Situation as of 27 Sep 2026/);
  assert.match(t, /It describes the situation as of 27 Sep 2026\. Readings that arrived later are listed under “Since then” and are not part of this text\./);
  assert.match(t, /Since then\s*4\s+4 later readings arrived after the account above was written, the latest dated 30 Nov 2026\. They are listed as recorded\. They are not part of the reviewed text, and nobody has reviewed them\./);
  // Four near-identical rows are one row that says so.
  assert.match(t, /the latest of 4 readings of the same kind, 1 Oct 2026 to 30 Nov 2026/);
  assert.equal(s.page(STANDS).split("Evidence since then (not reviewed)").length, 2);
  // The map popup, lists and feeds tell the reviewed account too — never the rewritten or later one.
  const feed = readFileSync(join(s.out, "feed.json"), "utf8");
  assert.ok(!feed.includes("Rewritten headline"));
  const item = (JSON.parse(feed) as { findings: { findingId: string; asOf: string; correctionPending?: { reason: string } }[] }).findings.find((f) => f.findingId === PENDING)!;
  assert.deepEqual([item.asOf, item.correctionPending?.reason], ["2026-09-27T00:00:00Z", "The text gave the wrong unit."]);
});

test("withdrawn, replaced and correction-pending cases say so at the top, with the reason, and keep the record", async () => {
  const s = await site();
  const w = s.text(WITHDRAWN);
  assert.ok(w.includes(`Withdrawn on ${TODAY}. This was a volcano, not a fire. What was published is kept below as a record. It no longer stands.`), w.slice(0, 300));
  assert.ok(w.indexOf("Withdrawn on") < w.indexOf("Seventeen detections"), "the withdrawal comes before the text it withdraws");
  assert.match(w, /It was published, then withdrawn\. The reason is at the top of this page\./);
  assert.ok(s.page(WITHDRAWN).includes('"creativeWorkStatus":"Withdrawn"'));

  const r = s.page(REPLACED);
  assert.match(s.text(REPLACED), new RegExp(`Replaced on ${TODAY}\\. The same fires were published twice\\. Read instead: `));
  assert.ok(r.includes(`href="../${STANDS}/"`), "the replaced case links to the one that stands");
  assert.match(s.text(STANDS), /This case replaces an earlier one, which was withdrawn: /);
  assert.ok(s.page(STANDS).includes(`href="../${REPLACED}/"`));

  const p = s.text(PENDING);
  assert.match(p, new RegExp(`Correction pending since ${TODAY}`)); assert.match(p, / The text gave the wrong unit\. The text below is the last version that passed review\. A rewritten text is waiting for an independent review and will replace it once approved\./);
  assert.ok(p.includes("Seventeen detections") && !p.includes("Rewritten"), "the unreviewed rewrite is not shown");
  assert.ok(!s.page(PENDING).includes("Rewritten headline"), "not in the title or metadata either");
  assert.ok(!w.includes("audit-2026-12-22"), "who decided is in the ledger and the technical history, not a byline");

  // A case a reviewer dropped says why, in the reviewer's words — not the stock "no second check confirmed it".
  const dropped = s.text(DROPPED);
  assert.match(dropped, new RegExp(`Never published: dropped on ${TODAY}`)); assert.match(dropped, /Checked again on 22 Dec 2026: forest alerts here were not denser than in the surrounding region\. It stays on this site\./);
  assert.ok(!dropped.includes("no second check confirmed it"));

  // Once an independent reviewer approves, the corrected text is the account.
  s.l.append({ kind: "reviewed", findingId: PENDING, actor: "model:reviewer-1", decision: "approve", verdict: "publish", tier: 1 } as EventInput);
  const out = join(mkdtempSync(join(tmpdir(), "earthdeck-page-out2-")), "site");
  await exportSite({ out, ledgerDir: s.l.dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", now: NOW });
  const after = readFileSync(join(out, `watch/case/${PENDING}/index.html`), "utf8");
  assert.ok(after.includes("Rewritten headline") && after.includes("Corrected on") && !after.includes("Correction pending"));
  assert.ok(after.includes("Written by a fixed template"), "and it says a template wrote it");
});

test("a replacement that is withdrawn later is no longer offered as the case to read", async () => {
  const s = await site();
  const plan = planCorrections(s.l, { version: 1, corrections: [{ findingId: STANDS, action: "retract", reason: "The unit in the headline was wrong." }] }, { actor: ACTOR });
  assert.equal(plan.ok, true, JSON.stringify(plan.refused));
  applyCorrections(s.l, plan);
  await exportSite({ out: s.out, ledgerDir: s.l.dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", now: NOW });
  const replaced = s.text(REPLACED);
  assert.match(replaced, /The same fires were published twice\. The case that replaced it has since been withdrawn too: /);
  assert.ok(!replaced.includes("Read instead"));
  assert.ok(s.page(REPLACED).includes(`href="../${STANDS}/"`), "the link stays: the record is still there to read");
  assert.match(s.text(STANDS), /This case had replaced an earlier one, which was withdrawn: /);
  const feed = readFileSync(join(s.out, "feeds/corrections.xml"), "utf8");
  assert.ok(feed.includes("The case that replaced it has since been withdrawn too:") && !feed.includes("Read instead:"));
});

test("a forecast says when it expired; the second check is named for what it was", async () => {
  const s = await site();
  assert.match(s.text(FORECAST), /This was a forecast\. The last advisory on record is dated 26 Sep 2026; the forecast has expired and is kept as a record\./);
  assert.ok(!s.text(STANDS).includes("This was a forecast"));

  const pages = [STANDS, WITHDRAWN, REPLACED, PENDING, FORECAST, SAME_SENSOR].map(s.text);
  for (const t of pages) assert.ok(!t.includes("Two separate sources agreed"), "the old claim is gone from every page");
  assert.match(s.text(STANDS), /Second check \(a different data provider\)/);
  assert.match(s.text(STANDS), /A different data provider agreed with the first signal/);
  // Labelled "provider", but the second signal is the first one's own feed: the page says "the same source again".
  const same = s.text(SAME_SENSOR);
  assert.match(same, /Second check \(the same source again, on a later date\)/);
  assert.match(same, /That is a repeat observation, not a second, separate source\./);
  assert.ok(!same.includes("different data provider"));
});

test("a published statistic is never called confirmed; a case its rule closed says why", async () => {
  const l = Ledger.open(mkdtempSync(join(tmpdir(), "earthdeck-page-stat-")));
  const release: Evidence = { id: "owid-release", kind: "document", source: "owid-grapher-metadata", datetime: "2026-09-26T00:00:00Z", method: { name: "release_record", version: "1.0" }, summary: "Release record." };
  publish(l, STANDS, { rule: "indicator_trend", signal: release, independence: "statistic" });
  publish(l, FORECAST, { rule: "weather_extreme" });
  l.append({ kind: "status_changed", findingId: FORECAST, actor: "system:weather_extreme@2.0", from: "published", to: "resolved", reason: "The storm turned away and never entered the watched area.", at: "2026-10-05T06:00:00Z" });
  const out = join(mkdtempSync(join(tmpdir(), "earthdeck-page-stat-out-")), "site");
  await exportSite({ out, ledgerDir: l.dir, baseUrl: "https://vital.example.org", siteDir: null, pulse: "off", now: NOW });
  const page = (id: string) => readFileSync(join(out, `watch/case/${id}/index.html`), "utf8");
  const stat = page(STANDS);
  assert.match(stat, /This is a published statistic, not something our rules detected/);
  assert.match(stat, /Release record: Our World in Data/);
  assert.deepEqual(stat.match(/.{60}(Second check|Yes — by|agreed with the first signal).{80}/g), null);
  assert.match(page(FORECAST), /Closed on 5 Oct 2026\. The storm turned away and never entered the watched area\./);
  assert.ok(!page(FORECAST).includes("This was a forecast."), "the outcome replaces the stock sentence");
});

test("at a glance: where, when and how sure before any prose; key numbers straight from the first reading; the day's own picture only where one can show the case", async () => {
  const s = await site();
  const page = s.page(STANDS);
  const text = s.text(STANDS);
  // Order: status and headline, then the glance, then the account.
  assert.ok(page.indexOf('class="glance"') > page.indexOf('class="case-h"') && page.indexOf('class="glance"') < page.indexOf("case-summary"), "the glance sits between the headline and the text");
  assert.match(page, /<dt>Where<\/dt><dd>Virunga \(DR Congo\) <span class="glance-geo">1\.40°S 29\.20°E<\/span><\/dd>/);
  assert.match(page, /<dt>Seen<\/dt><dd><time datetime="2026-09-26T00:00:00Z">26 Sep 2026<\/time><\/dd>/);
  assert.match(text, /How sure\s*Seen twice\. The second check \(\d+ \w+ 2026\) was a different data provider\./);
  assert.match(page, /<ul class="keynums"><li><b>17<\/b> <span>strong heat detections<\/span><\/li><li><b>88\.4<\/b> <span>megawatts, the strongest<\/span><\/li><\/ul>/, "numbers come from the reading, rounded for reading, never recomputed");
  assert.match(text, /As first measured: NASA fire detections, 26 Sep 2026\./);
  // How sure never says more than the record does.
  assert.match(s.text(WITHDRAWN), /How sure\s*Withdrawn\. This case no longer stands\./);
  assert.match(s.text(DROPPED), /How sure\s*One signal only\. No second check has confirmed it\./);
  assert.match(s.text(SAME_SENSOR), /The second check \(\d+ \w+ 2026\) was the same source again, on a later date\./, "a second pass of the same sensor is not called a different instrument");
  // The life of the case, dated, in plain words; later readings fold into one line.
  const when = page.slice(page.indexOf('<ol class="when">'), page.indexOf("</ol>", page.indexOf('<ol class="when">')));
  assert.deepEqual([...when.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]!.replace(/&#39;|’/g, "'")).map((x) => x.split(".")[0]), [
    "The satellite data this case rests on is dated to this day",
    "Signal picked up by a rule",
    "Second check passed: a different data provider",
    "Account written by AI",
    "Account checked by a separate reviewer",
    "Published",
    "4 later readings recorded, the latest on this day",
  ]);
  // Use it: proof, data, a citation that carries the ledger id; a withdrawn case's citation says so first.
  assert.match(page, /<a class="btn" href="#verify" data-open="technical">Check the proof<\/a><a class="btn" href="..\/..\/..\/api\/ledger\/[\w-]+\.json">Get the data<\/a>/);
  assert.match(page, new RegExp(`data-copy="TerraKeep: “[^"]+”\\. Seen 26 Sep 2026, published \\d+ \\w+ 2026\\. Ledger id ${STANDS}\\.[^"]*" data-label="Copy citation"`));
  assert.match(s.page(WITHDRAWN), /data-copy="WITHDRAWN on \d+ \w+ 2026\. TerraKeep: /);
  // A fire case gets that day's picture with its date and source in the caption; a forest total gets none.
  assert.match(page, /<figure class="case-day"><img src="https:\/\/gibs\.earthdata\.nasa\.gov\/wms\/epsg4326\/best\/wms\.cgi\?[^"]*LAYERS=VIIRS_NOAA20_CorrectedReflectance_TrueColor,VIIRS_NOAA20_Thermal_Anomalies_375m_All[^"]*TIME=2026-09-26" width="800" height="450" alt="Satellite picture of Virunga \(DR Congo\) on 26 Sep 2026" loading="lazy"/);
  assert.match(text, /26 Sep 2026, as the satellite saw it: true colour, with every place it measured strong heat that day in red \(NASA VIIRS on NOAA-20, via GIBS\)\. Cloud and smoke can hide the ground\. A red dot is a heat detection; it does not say what burned or why\./);
  assert.ok(!s.page(DROPPED).includes("case-day"), "no daily picture is offered for a 90-day forest total");
});

test("key numbers and the day's picture: only what the rule defines, nothing guessed", () => {
  const f = (rule: string, values: Record<string, number>, extra: Partial<Finding> = {}) =>
    ({ rule: { name: rule, version: "1.0" }, evidence: [{ id: "e", kind: "alert", source: "x", datetime: "2026-10-13T00:00:00Z", values }], bbox: [37.75, -4.14, 38.56, -2.68], observedAt: "2026-10-13T00:00:00Z", aoi: { id: "a", name: "Tsavo West (KEN)" }, context: null, ...extra }) as unknown as Finding;
  const fires = f("fires_in_protected", { detections: 10, maxFrp: 62.4, mystery: 7 }, { context: { baseline: { metric: "m", ringKm: 30, aoiValue: 8.398, regionalValue: 3.68, ratio: 2.282 } } } as unknown as Partial<Finding>);
  assert.deepEqual(keyNumbers(fires, fires.evidence), [
    { value: "10", label: "strong heat detections" },
    { value: "62.4", label: "megawatts, the strongest" },
    { value: "2.28×", label: "the rate in the 30 km around it" },
  ]);
  assert.deepEqual(keyNumbers(f("some_new_rule", { detections: 3 }), f("some_new_rule", { detections: 3 }).evidence), [], "a rule without defined key numbers shows none");
  assert.deepEqual(keyNumbers(f("indicator_threshold", { anomaly_mkm2: -1.371, extent_mkm2: 5.169 }), f("indicator_threshold", { anomaly_mkm2: -1.371, extent_mkm2: 5.169 }).evidence).map((x) => x.value), ["5.17", "−1.37"]);
  const d = dayImage(fires)!;
  assert.equal(d.day, "2026-10-13");
  const box = /BBOX=([-\d.,]+)/.exec(d.url)![1]!.split(",").map(Number);
  assert.ok(box[0]! < 37.75 && box[2]! > 38.56 && box[1]! < -4.14 && box[3]! > -2.68, "the picture holds the whole watched area");
  assert.equal(dayImage(f("forest_loss", { ha: 30 })), null);
  assert.equal(dayImage(f("weather_extreme", { hazardCode: 1 })), null, "a heatwave cannot be seen in a photograph");
  assert.match(dayImage(f("weather_extreme", { hazardCode: 2 }))!.url, /LAYERS=VIIRS_NOAA20_CorrectedReflectance_TrueColor&/, "a storm shows its clouds, without the heat layer");
  assert.equal(dayImage(f("flaring", {}, { observedAt: "2017-06-01T00:00:00Z" })), null, "no picture from before the satellite flew");
});

test("readable: no raw floats, timestamps, tile numbers or bare coordinates in what a reader sees; jargon explained once", async () => {
  const s = await site();
  for (const id of [STANDS, WITHDRAWN, REPLACED, PENDING, FORECAST, SAME_SENSOR]) {
    const html = s.page(id);
    const reader = html.slice(html.indexOf("<article"), html.indexOf('<details class="tech"')).replace(/<[^>]+>/g, " ");
    assert.ok(!/\d\.\d{5,}/.test(reader), `${id}: a raw float: ${/\S*\d\.\d{5,}\S*/.exec(reader)?.[0]}`);
    assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(reader), `${id}: a raw timestamp`);
    assert.ok(!/\[object Object\]/.test(html), `${id}: [object Object]`);
    assert.ok(!/\bAOI\b/.test(reader), `${id}: "AOI"`);
    assert.ok(!/\btile \d/.test(reader), `${id}: a tile number`);
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)![1]!;
    assert.ok(!/tile|\d+\.\d+\s?[NS],|\bAOI\b|\bkt\b/.test(h1), `${id}: headline "${h1}"`);
    assert.equal(reader.split("megawatts of heat").length <= 2, true, `${id}: a term explained more than once`);
  }
  const t = s.text(STANDS);
  assert.match(s.page(STANDS), /<h1[^>]*>Seventeen fires inside Virunga \(DR Congo\)<\/h1>/);
  assert.match(t, /FRP \(fire radiative power: how much heat a fire gives off\)/);
  assert.match(t, /max 88\.412 MW/);
  assert.match(t, /window ending 26 Sep 2026, 13:25 UTC/);
  assert.match(t, /inside the watch area/);
  assert.match(s.page(FORECAST), /<h1[^>]*>Tropical Storm X: 55 knots, forecast cone crosses Gulf<\/h1>/);
  // One caveat list: the text's own caveat, and only the blind spots it did not already state.
  assert.equal(t.split("What it might not be").length, 2);
  assert.equal(t.split(/misses fires under cloud/).length, 2, "the same caveat is not listed twice");
});

test("plain-language helpers", () => {
  assert.equal(plainDay("2026-10-01T07:40:33Z"), "1 Oct 2026");
  assert.deepEqual([27.327447999999997, -0.16460240001431226, 18977, 1234567.891, 0.000123456, 0, -0].map(plainNumber), ["27.327", "−0.165", "18,977", "1,234,567.9", "0.000123", "0", "0"]);
  assert.equal(plainPlace("Selous G.R (TZA) — tile 2/4"), "Selous G.R (Tanzania)");
  assert.equal(plainPlace("Flare field IRN 30.48, 50.48 (76 VNF sites)"), "Flare field in Iran");
  assert.equal(plainHeadline("Six hot fire detections inside Virunga (COD) tile 2/2, confirmed"), "Six hot fire detections inside Virunga (DR Congo), confirmed");
  assert.equal(plainHeadline("Two heat sources burn near 28.5N, 49.71E — one lit 23 of 30 nights", "Flare field IRN 28.5, 49.71"), "Two heat sources burn in Iran — one lit 23 of 30 nights");
  assert.equal(plainText("NDVI fell by -0.16460240001431226 (2026-05-14 → 2026-09-26T00:00:00Z). Scenes: [object Object], [object Object]."), "NDVI fell by −0.165 (14 May 2026 → 26 Sep 2026).");
  assert.equal(plainText("Isaias: 55 kt; cone intersects the AOI. Virunga (COD) — tile 2/2."), "Isaias: 55 knots; cone intersects the watch area. Virunga (DR Congo) (part 2 of 2).");
  assert.equal(plainText("inside Lorentz National Park (tile 2 of 2), policy 2026-12-22-template-narration"), "inside Lorentz National Park (part 2 of 2), policy 2026-12-22-template-narration");
  assert.equal(plainText("forest loss across tile 2 of Kerinci Seblat National Park"), "forest loss across part 2 of Kerinci Seblat National Park");
  // A technical summary's "(s)" follows its count; a reviewed narration (plainText) is left as written.
  assert.equal(plainSummary("1 VIIRS night-time heat cluster(s) on 2026-10-08; 12 detection(s), 1 plume complex(es)."), "1 VIIRS night-time heat cluster on 8 Oct 2026; 12 detections, 1 plume complex.");
  assert.equal(plainSummary("held some night detection(s) elsewhere, 1,204 trailing day(s)"), "held some night detections elsewhere, 1,204 trailing days");
  assert.equal(plainText("1 cluster(s)"), "1 cluster(s)");
  const seen = new Set<string>();
  assert.equal(explain("NDVI fell; NDVI again.", seen), "NDVI (a satellite measure of how green and leafy the ground is, from −1 to 1) fell; NDVI again.");
  assert.equal(explain("NDVI once more.", seen), "NDVI once more.");
  assert.deepEqual(termsIn("232.05 ha of forest", new Set()), ["ha: hectares; one hectare is about 1.4 football fields"]);
  const groups = collapseEvidence([fire(1, "2026-09-26", 17), fire(1, "2026-09-27", 21), { ...fire(1, "2026-09-28", 5), source: "other" }]);
  assert.deepEqual(groups.map((g) => [g.count, g.from.slice(0, 10), g.to.slice(0, 10)]), [[2, "2026-09-26", "2026-09-27"], [1, "2026-09-28", "2026-09-28"]]);
  assert.deepEqual(
    mergeCaveats(["VIIRS misses fires under cloud or smoke and short-lived fires between overpasses.", "Nothing here speaks to cause."], ["Cloud and smoke hide fires from VIIRS; short-lived fires between overpasses are missed.", "The boundary is a bounding box."]),
    ["VIIRS misses fires under cloud or smoke and short-lived fires between overpasses.", "Nothing here speaks to cause.", "The boundary is a bounding box."],
  );
});
