// `terrakeep watch export --out <dir>` — the public site as static files (S3 + CloudFront,
// GitHub Pages, `npx serve` — no server), regenerated after every sweep.
//
//   index.html                     landing (server-rendered; branding from src/site.config.ts)
//   watch/index.html               cases index — real links, every finding
//   watch/case/<id>/index.html     one server-rendered page per finding (non-public: noindex)
//   api/ledger.json, api/ledger/<id>.json, feed.json, feed.geojson   — LedgerView's own bodies
//   ledger/{checkpoint,pub,entries.jsonl,tile/**}                     — the verification surface
//   feeds/{published,corrections}.{xml,json}   Atom + JSON Feed for people (src/watch/feeds.ts; need --base-url)
//   api/stats.json                 counts + published false-positive rate per rule
//   api/map.json                   the interactive map's cases + watched places (src/watch/map-data.ts)
//   api/metrics.json               the landing's Metrics mode: totals, timeline, stakes (src/watch/metrics.ts)
//   api/situation.json, api/situation/<date>.json   the daily Situation (level by rules; src/watch/situation.ts)
//   api/pulse.json                 world_pulse snapshot (fresh, else cached, else omitted)
//   api/vitals.json                the vital signs with their series, dates and sources (src/watch/vitals.ts)
//   api/storms.json                active tropical cyclones as GeoJSON (live exports only, best-effort)
//   api/marine/{fishing,ships}.json  GFW fishing-effort grid / AIS ship density — only when the
//                                  runner has GFW_FISHING_TOKEN / AISSTREAM_KEY (src/watch/marine-export.ts)
//   developers/index.html          verify-it-yourself commands, feeds, API, schema (kept off the landing)
//   schema/finding-event.v1.json, trust.html (+ TRUST.md), sitemap.xml, robots.txt
//   assets/**, og.png, favicon.{ico,svg}, apple-touch-icon.png, icon-{192,512}.png
//                                  the built site bundle (dist/site, `pnpm build`; icons: scripts/site-icons.mjs)
//   site.webmanifest               name + icons for home screens, from SITE
//
// Every link is relative; absolute URLs appear only where the web demands them (canonical,
// og:*, JSON-LD, sitemap), all from --base-url / SITE.baseUrl. The signing key (`ledger.key`)
// and the sweep journal are never copied.

import { fetchVitals } from "./vitals.js";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LedgerView } from "../dashboard/ledger-view.js";
import { accountOf } from "../ledger/account.js";
import { PUBLIC_STATUSES, STATUSES, type Finding, type Status } from "../ledger/schema.js";
import { ledgerDir as defaultLedgerDir } from "../config.js";
import { SITE } from "../site.config.js";
import { readPublicReplies } from "../replies/review.js";
import { readHeartbeat, type Heartbeat } from "./journal.js";
import { feedFiles } from "./feeds.js";
import { mapData } from "./map-data.js";
import { computeMetrics } from "./metrics.js";
import { marineSnapshots } from "./marine-export.js";
import { newsForCases } from "./news.js";
import { listSituations } from "./situation.js";
import { CallBudget, gdeltCapFromEnv } from "./quota.js";
import { accountabilityMode, PREVIEW_MARKER } from "../accountability/mode.js";
import { flaringPage, placesPage } from "../accountability/page.js";
import { buildPlacesRecord } from "../accountability/places.js";
import { operatorRegistry, type OperatorRegistry } from "../accountability/operators.js";
import { buildScoreboard } from "../accountability/scoreboard.js";
import { casePage, developersPage, FALLBACK_TEMPLATE, NEWS_NOTE, fillTemplate, landingPage, plainTitle, robots, sitemap, trustPage, watchIndexPage, webManifest, type CaseData, type Ctx } from "./site-render.js";

const PKG_ROOT = fileURLToPath(new URL("../../", import.meta.url)); // dist/watch → root, src/watch → root
const MARKER = ".earthdeck-site";

/** Statuses that mean a finding passed independent confirmation and was not ruled out. */
const DECIDED_TRUE: readonly Status[] = ["confirmed", "published", "notified", "replied", "no_response", "resolved", "ignored", "retracted"];
/** Published and not withdrawn: what the site counts as "published". */
const standing = (f: Finding) => PUBLIC_STATUSES.includes(f.status) && f.status !== "retracted";
/** "Open" cases for the living-value tile: confirmed or public, and not resolved/retracted. */
const LIVING_OPEN: readonly Status[] = ["confirmed", "published", "notified", "replied", "no_response", "ignored"];

export const FP_DEFINITION =
  "False-positive rate = false_positive ÷ (false_positive + findings that passed independent confirmation: " +
  "confirmed, published, notified, replied, no_response, resolved, ignored, retracted). Open candidates " +
  "(still waiting for a second signal) and expired cases (never confirmed, or not up to a rule's current, " +
  "stricter standard) are excluded. Nothing is ever " +
  "deleted from the ledger, so this rate can only be improved by better rules, not by hiding rows.";

export const LIVING_VALUE_DEFINITION =
  "Sum over open cases (confirmed or public, not resolved or retracted) of the largest living_value_usd_yr " +
  "any of the case's evidence carries — a benefit-transfer estimate of the ecosystem services the affected " +
  "area provides per year. Order of magnitude only.";

export interface RateCell {
  falsePositives: number;
  decided: number;
  /** null when nothing has been decided yet — "no data" is not "0 %". */
  rate: number | null;
}

export interface SiteStats {
  generatedAt: string;
  /** `contact` is always null: the public site is anonymous (no address, no repo link). `accountability`: which flaring record this edition carries (docs/accountability.md). */
  site: { name: string; baseUrl: string | null; contact: null; trust: boolean; deepImagery: boolean; accountability: false | "places" | "on" };
  ledger: { size: number; root: string | null; checkpoint: string | null };
  lastSweep: Heartbeat | null;
  /** `public` = published and standing; a withdrawn case keeps its page but is counted under `withdrawn`. */
  cases: { total: number; public: number; withdrawn: number; confirmed: number; candidates: number; falsePositives: number };
  byStatus: Record<Status, number>;
  byRule: Record<string, { total: number; public: number; versions: string[] }>;
  byTier: Record<string, number>;
  falsePositiveRate: { definition: string; overall: RateCell; byRule: Record<string, RateCell> };
  /** Present only when some open case carries `living_value_usd_yr` evidence values. */
  livingValue: null | { usdPerYear: number; cases: number; definition: string };
}

const cell = (fp: number, decided: number): RateCell => ({ falsePositives: fp, decided, rate: decided > 0 ? fp / decided : null });

/** Largest `living_value_usd_yr` across a finding's evidence (incl. the confirming signal), or null. */
export function livingValueOf(f: Finding): number | null {
  let best: number | null = null;
  for (const e of [...f.evidence, ...(f.confirmed ? [f.confirmed.signal] : [])]) {
    const v = e.values?.living_value_usd_yr;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && (best === null || v > best)) best = v;
  }
  return best;
}

/** Pure: the counters and rates the landing page and every case page show. */
export function computeStats(
  findings: readonly Finding[],
  ledger: { size: number; root: string | null; checkpoint: string | null },
  lastSweep: Heartbeat | null,
  site: { baseUrl?: string | null; trust?: boolean; deepImagery?: boolean; accountability?: false | "places" | "on" } = {},
  now = new Date(),
): SiteStats {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  const byRule: SiteStats["byRule"] = {};
  const byTier: Record<string, number> = {};
  const fp: Record<string, { fp: number; decided: number }> = {};
  let fpAll = 0;
  let decidedAll = 0;
  let living = 0;
  let livingCases = 0;
  for (const f of findings) {
    byStatus[f.status] += 1;
    const r = (byRule[f.rule.name] ??= { total: 0, public: 0, versions: [] });
    r.total += 1;
    if (standing(f)) r.public += 1;
    if (!r.versions.includes(f.rule.version)) r.versions.push(f.rule.version);
    byTier[String(f.tier)] = (byTier[String(f.tier)] ?? 0) + 1;
    const c = (fp[f.rule.name] ??= { fp: 0, decided: 0 });
    if (f.status === "false_positive") {
      c.fp += 1;
      c.decided += 1;
      fpAll += 1;
      decidedAll += 1;
    } else if (DECIDED_TRUE.includes(f.status)) {
      c.decided += 1;
      decidedAll += 1;
    }
    const lv = LIVING_OPEN.includes(f.status) ? livingValueOf(f) : null;
    if (lv !== null) {
      living += lv;
      livingCases += 1;
    }
  }
  for (const r of Object.values(byRule)) r.versions.sort();
  return {
    generatedAt: now.toISOString(),
    site: { name: SITE.name, baseUrl: site.baseUrl ?? null, contact: null, trust: site.trust ?? false, deepImagery: site.deepImagery ?? false, accountability: site.accountability ?? false },
    ledger,
    lastSweep,
    cases: {
      total: findings.length,
      public: findings.filter(standing).length,
      withdrawn: byStatus.retracted,
      confirmed: findings.filter((f) => f.confirmed !== null).length,
      candidates: byStatus.candidate,
      falsePositives: byStatus.false_positive,
    },
    byStatus,
    byRule,
    byTier,
    falsePositiveRate: {
      definition: FP_DEFINITION,
      overall: cell(fpAll, decidedAll),
      byRule: Object.fromEntries(Object.entries(fp).map(([k, v]) => [k, cell(v.fp, v.decided)])),
    },
    livingValue: livingCases ? { usdPerYear: living, cases: livingCases, definition: LIVING_VALUE_DEFINITION } : null,
  };
}

export interface ExportOptions {
  out: string;
  ledgerDir?: string;
  /** Public origin for canonical/OG/JSON-LD/sitemap. Default SITE.baseUrl; null = none (no sitemap). */
  baseUrl?: string | null;
  /** Accepted for compatibility and ignored (off by default): the public site is anonymous. Replies go through the reply wall. */
  contact?: string;
  /** The reply wall's intake URL (`POST /reply`, the stack's ReplyUrl output). Default SITE.replyEndpoint; null = no form. */
  replyUrl?: string | null;
  /**
   * ArcGIS API key for the map's deep-zoom background (Esri World Imagery): the one source on the site
   * that is not open data. It goes into api/map.json, because the reader's browser sends it; restrict it
   * to the site's addresses (docs/runbook.md, "Deep-zoom imagery"). Absent, empty or malformed = no deep zoom.
   */
  arcgisKey?: string | null;
  /**
   * The flaring record (docs/accountability.md). "places" writes /flaring/ and api/flaring/scoreboard.json by
   * country and site and names no company anywhere. "on" writes them per operator, naming only operators the
   * signed ledger names. "preview" is for the owner's eyes: it also names operators that have not been told,
   * marks the page as not published, and must never be uploaded. Default "off": nothing.
   */
  accountability?: "off" | "places" | "on" | "preview";
  /** The operator records for the flaring record. Default: the pinned extracts in <ledger>/registry (tests pass their own). */
  operators?: OperatorRegistry | null;
  /** Local mirror of the reply wall (`public/<caseId>/<id>.json` are shown). Default <ledger>/../replies. */
  repliesDir?: string;
  /** Built site bundle (index.html template, assets/, og.png). Default dist/site; null = unstyled fallback. */
  siteDir?: string | null;
  /** "auto": fetch a fresh world_pulse, fall back to the cache; "cache": cache only; "off": omit. */
  pulse?: "auto" | "cache" | "off";
  pulseCache?: string;
  pulseTimeoutMs?: number;
  /** Cache for the vital signs (api/vitals.json), read when a source fails. Default <ledger>/../vitals.json. They follow `pulse`: fetched on "auto", cache only on "cache", left out on "off". */
  vitalsCache?: string;
  /** Marine layers (needs GFW_FISHING_TOKEN / AISSTREAM_KEY): "auto" refreshes stale caches, "cache" reads them, "off" (default here; the CLI passes "auto") omits. */
  marine?: "auto" | "cache" | "off";
  marineCacheDir?: string;
  trustFile?: string;
  /** "In the news" headlines from GDELT for decided cases: "auto" fetches (paced, capped, cached
   *  12 h), "cache" reads the cache only, "off" (default) omits. Off because GDELT turned away 5 of 6
   *  well-paced requests (2026-12-22) and a section that is mostly missing tells a reader nothing. */
  news?: "auto" | "cache" | "off";
  newsCacheDir?: string;
  /** Overwrite a non-empty directory that was not written by a previous export. */
  force?: boolean;
  log?: (s: string) => void;
  now?: Date;
}

export interface ExportReport {
  out: string;
  findings: number;
  publicFindings: number;
  pulse: "fresh" | "cached" | "none";
  /** Vital signs with a reading (fresh or cached), and how many of those came from the cache. */
  vitals: { shown: number; cached: number };
  marine: { fishing: boolean; ships: boolean };
  /** Cases that got an "In the news" section. */
  news: number;
  web: boolean;
  trust: boolean;
  sitemap: boolean;
  files: string[];
}

/** What an ArcGIS API key looks like (= validArcgisKey in web/src/layers/basemap.ts). */
const validArcgisKey = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9._~-]{20,2048}$/.test(k);

export async function exportSite(opts: ExportOptions): Promise<ExportReport> {
  const out = resolve(opts.out);
  const lDir = opts.ledgerDir ?? defaultLedgerDir();
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date();
  const rawBase = opts.baseUrl === undefined ? SITE.baseUrl : opts.baseUrl;
  const baseUrl = rawBase ? rawBase.replace(/\/+$/, "") : null;
  if (baseUrl && !/^https?:\/\/[^\s/"'<>]+(\/[^\s"'<>]*)?$/.test(baseUrl)) throw new Error(`--base-url must be an http(s) URL, got ${rawBase}`);
  const rawReply = opts.replyUrl === undefined ? SITE.replyEndpoint : opts.replyUrl;
  const replyEndpoint = rawReply ? `${rawReply.replace(/\/+$/, "")}/reply` : null;
  if (replyEndpoint && !/^https:\/\/[^\s/"'<>]+(\/[^\s"'<>]*)?$/.test(replyEndpoint)) throw new Error(`--reply-url must be an https URL, got ${rawReply}`);
  const repliesDir = opts.repliesDir ?? join(dirname(resolve(lDir)), "replies");
  const arcgisKey = validArcgisKey(opts.arcgisKey) ? opts.arcgisKey : null;
  if (opts.arcgisKey && !arcgisKey && opts.arcgisKey !== "off") log("deep-zoom imagery: the ArcGIS key is not a key (one token of letters, digits, . _ ~ -), left out");

  const accountability = opts.accountability ?? "off";
  const preview = accountability === "preview";
  // The owner preview names operators that were not told. It never goes where a site is deployed from:
  // not in the runner, and not over a directory that holds a public export.
  if (preview && (process.env.EARTHDECK_SITE_BUCKET || process.env.AWS_LAMBDA_FUNCTION_NAME)) throw new Error("--accountability-preview is refused here: this process deploys the site (EARTHDECK_SITE_BUCKET / Lambda)");
  if (preview && existsSync(join(out, MARKER)) && !existsSync(join(out, PREVIEW_MARKER))) {
    throw new Error(`--accountability-preview is refused: ${out} holds a public export. Write the owner preview into a directory of its own`);
  }

  prepareOut(out, opts.force === true);
  const write = (rel: string, body: string | Buffer) => {
    const abs = join(out, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  };
  const body = (r: { body: string | Buffer }) => (typeof r.body === "string" ? r.body : r.body.toString("utf8"));

  // ---- ledger API (same bodies the dashboard serves) ----
  const view = new LedgerView(lDir);
  const ledger = view.open();
  write("api/ledger.json", body(await view.handle("/api/ledger")));
  const findings = ledger?.list() ?? [];
  const cases: CaseData[] = [];
  for (const f of findings) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(f.findingId)) throw new Error(`unsafe finding id ${JSON.stringify(f.findingId)}`);
    const json = body(await view.handle(`/api/ledger/${f.findingId}`));
    write(`api/ledger/${f.findingId}.json`, json);
    cases.push(JSON.parse(json) as CaseData);
  }
  // What pages show: each case with the text an independent review last approved — never a
  // rewrite that is still waiting for its review (ledger/account.ts). The API files above stay raw.
  const shown = cases.map((d) => ({ ...d.finding, narration: accountOf(d.events).narration ?? d.finding.narration }));
  const titleOf = new Map(shown.map((f) => [f.findingId, plainTitle(f)]));
  // A withdrawn case that was replaced points at its replacement, and the replacement points back.
  for (const d of cases) {
    const by = d.finding.retracted?.supersededBy;
    if (!by || !titleOf.has(by)) continue;
    const target = cases.find((x) => x.finding.findingId === by)!;
    d.links = { ...d.links, replacedBy: { id: by, title: titleOf.get(by)!, ...(target.finding.retracted ? { withdrawn: true } : {}) } };
    target.links = { ...target.links, replaces: [...(target.links?.replaces ?? []), { id: d.finding.findingId, title: titleOf.get(d.finding.findingId)! }] };
  }
  const feed = JSON.parse(body(await view.handle("/feed.json"))) as { findings: { findingId: string; url?: string }[] };
  if (baseUrl) for (const item of feed.findings) item.url = `${baseUrl}/watch/case/${item.findingId}/`;
  write("feed.json", JSON.stringify(feed));
  write("feed.geojson", body(await view.handle("/feed.geojson")));
  if (baseUrl) for (const [path, text] of Object.entries(feedFiles(cases, baseUrl, now))) write(path, text);

  // ---- verification surface: plain copies (never ledger.key, never the journal) ----
  const copy = (from: string, to: string) => {
    if (existsSync(join(lDir, from))) cpSync(join(lDir, from), join(out, to), { recursive: true });
  };
  copy("checkpoint", "ledger/checkpoint");
  copy("ledger.pub", "ledger/pub");
  copy("entries.jsonl", "ledger/entries.jsonl");
  copy("tile", "ledger/tile");

  const trustFile = opts.trustFile ?? "TRUST.md";
  const trust = existsSync(trustFile);

  // ---- stats ----
  const stats = computeStats(
    findings,
    { size: ledger?.size ?? 0, root: ledger ? ledger.root().toString("hex") : null, checkpoint: ledger?.checkpointText() ?? null },
    readHeartbeat(join(lDir, "watch")),
    { baseUrl, trust, deepImagery: !!arcgisKey, accountability: accountability === "off" ? false : accountability === "places" ? "places" : "on" },
    now,
  );
  write("api/stats.json", JSON.stringify(stats));
  write("api/metrics.json", JSON.stringify(computeMetrics(findings, stats, now)));
  // The daily Situation (written by the analyst into <ledger>/situation/): latest + one file per day.
  // A draft that failed the checks or the reviewer stays in the ledger dir, never on the site.
  const situations = listSituations(lDir).map(({ draft: _draft, ...r }) => r);
  const situation = situations[0] ?? null;
  if (situation) write("api/situation.json", JSON.stringify(situation));
  for (const r of situations) write(`api/situation/${r.date}.json`, JSON.stringify(r));

  // ---- world pulse ----
  const layerFiles: string[] = []; // data behind the map's Live layers, as far as this export has it
  const pulse = await pulseSnapshot(opts.pulse ?? "auto", opts.pulseCache ?? join(dirname(resolve(lDir)), "pulse.json"), opts.pulseTimeoutMs ?? 45_000, log);
  if (pulse.json) write("api/pulse.json", pulse.json);
  // The vital signs (CO₂, temperature, El Niño, sea ice, earthquakes): each from its own open source,
  // fresh on a live export, else the last good reading from the cache, marked as such.
  const vitals = await fetchVitals({ mode: opts.pulse ?? "auto", cachePath: opts.vitalsCache ?? join(dirname(resolve(lDir)), "vitals.json"), timeoutMs: Math.min(opts.pulseTimeoutMs ?? 45_000, 30_000), now, log });
  if (vitals) write("api/vitals.json", JSON.stringify(vitals));
  // Active tropical cyclones for the map's Live layers — live exports only, best-effort.
  if ((opts.pulse ?? "auto") === "auto") {
    const storms = await stormsSnapshot(now, Math.min(opts.pulseTimeoutMs ?? 45_000, 20_000), log);
    if (storms) write("api/storms.json", storms);
    if (storms) layerFiles.push("api/storms.json");
  }

  // ---- marine layers (server-side keys; each file only if the runner could produce it) ----
  const marine = await marineSnapshots({
    mode: opts.marine ?? "off",
    cacheDir: opts.marineCacheDir ?? join(dirname(resolve(lDir)), "marine"),
    watchlist: join(PKG_ROOT, "watchlists", "marine.json"),
    now,
    log,
  });
  for (const [name, json] of [["fishing", marine.fishing], ["ships", marine.ships]] as const) {
    if (!json) continue;
    write(`api/marine/${name}.json`, json);
    layerFiles.push(`api/marine/${name}.json`);
  }
  write("api/map.json", JSON.stringify({ ...mapData(shown, now, layerFiles), ...(arcgisKey ? { deepImagery: { provider: "esri", key: arcgisKey } } : {}) }));

  // ---- in the news (context only; never evidence) ----
  const newsMode = opts.news ?? "off";
  const news =
    newsMode === "off"
      ? new Map()
      : await newsForCases(findings, {
          cacheDir: opts.newsCacheDir ?? join(resolve(lDir), "news"),
          budget: new CallBudget(newsMode === "auto" ? gdeltCapFromEnv() : 0),
          now,
          log,
        });
  for (const [id, items] of news) write(`api/news/${id}.json`, JSON.stringify({ generatedAt: now.toISOString(), note: NEWS_NOTE, items }));

  const schemaFile = join(PKG_ROOT, "schema", "finding-event.v1.json");
  if (existsSync(schemaFile)) write("schema/finding-event.v1.json", readFileSync(schemaFile));

  // ---- the built bundle: assets + public files; its index.html + page.html are the page templates ----
  const siteDir = opts.siteDir === undefined ? join(PKG_ROOT, "dist", "site") : opts.siteDir;
  const web = siteDir !== null && existsSync(join(siteDir, "index.html"));
  let tpl = FALLBACK_TEMPLATE; // the landing: panel + map
  let pageTpl = FALLBACK_TEMPLATE; // every other page: text, no map code
  if (web) {
    const [land, page] = ["index.html", "page.html"].map((n) => resolve(siteDir!, n)) as [string, string];
    tpl = readFileSync(land, "utf8");
    pageTpl = existsSync(page) ? readFileSync(page, "utf8") : tpl;
    cpSync(siteDir!, out, { recursive: true, filter: (src) => resolve(src) !== land && resolve(src) !== page && !src.endsWith(".map") });
  } else log(`  note: built site not found${siteDir ? ` at ${siteDir}` : ""} — run \`pnpm build\`; pages are written unstyled.`);

  // ---- pages ----
  const ctx = (depth: number, path: string): Ctx => ({ depth, path, baseUrl, stats, verifier: web && existsSync(join(siteDir!, "verify.mjs")) });
  const published = findings.filter((f) => PUBLIC_STATUSES.includes(f.status));
  write("index.html", fillTemplate(tpl, 0, "landing", landingPage(ctx(0, ""), shown, situation, vitals)));
  write("developers/index.html", fillTemplate(pageTpl, 1, "developers", developersPage(ctx(1, "developers/"))));
  write("watch/index.html", fillTemplate(pageTpl, 1, "watch", watchIndexPage(ctx(1, "watch/"), shown)));
  let replyCount = 0;
  for (const d of cases) {
    const path = `watch/case/${d.finding.findingId}/`;
    const isPublic = PUBLIC_STATUSES.includes(d.finding.status);
    // Only public cases show replies (and take new ones); the reviewer only accepts on those anyway.
    const replies = isPublic ? readPublicReplies(repliesDir, d.finding.findingId) : [];
    if (replies.length) {
      write(`api/replies/${d.finding.findingId}.json`, JSON.stringify({ caseId: d.finding.findingId, reviewedBy: "second model", replies: replies.map(({ id, text, role, receivedAt }) => ({ id, text, role, receivedAt })) }));
      replyCount += replies.length;
    }
    write(`${path}index.html`, fillTemplate(pageTpl, 3, "case", casePage(ctx(3, path), d, { replies, replyEndpoint: isPublic && d.finding.status !== "retracted" ? replyEndpoint : null, news: news.get(d.finding.findingId) })));
  }
  if (replyCount) log(`  replies: ${replyCount} public repl${replyCount === 1 ? "y" : "ies"} shown`);
  if (accountability !== "off") {
    // "on": the operator records only explain why a row is unnamed (and fill the owner's preview). "places":
    // they give a site the id of its listed flare. Without them the page still stands and says so.
    let registry: OperatorRegistry | null = opts.operators ?? null;
    try {
      registry ??= operatorRegistry(join(resolve(lDir), "registry"));
    } catch (e) {
      if (preview) throw e;
      log(`  flaring record: ${e instanceof Error ? e.message.split(":")[0] : e}; ${accountability === "places" ? "no site is matched to a listed flare" : 'unnamed rows say only "not attributed yet"'}`);
    }
    if (accountability === "places") {
      const record = buildPlacesRecord(shown, { registry, now });
      write("api/flaring/scoreboard.json", JSON.stringify(record));
      write("flaring/index.html", fillTemplate(pageTpl, 1, "flaring", placesPage(ctx(1, "flaring/"), record)));
      const named = shown.filter((f) => f.attribution?.party).length;
      if (named) log(`  flaring record: NOTE: ${named} case(s) in this ledger name a party; the ledger and their case pages show it, whatever this switch says`);
      log(`  flaring record (places, no company named): ${record.counts.sites} sites in ${record.counts.countries} countries, ${record.counts.sitesInEndorsedCountries} where the government has endorsed`);
    } else {
      const board = buildScoreboard(shown, { registry, preview, now });
      write("api/flaring/scoreboard.json", JSON.stringify(board));
      write("flaring/index.html", fillTemplate(pageTpl, 1, "flaring", flaringPage(ctx(1, "flaring/"), board)));
      if (preview) write(PREVIEW_MARKER, "Owner preview of the flaring record. It names operators that have not been told. Do not upload this directory.\n");
      log(`  flaring record${preview ? " (OWNER PREVIEW: do not publish)" : ""}: ${board.counts.sites} sites, ${board.counts.named} with a named operator`);
    }
  }
  if (trust) {
    const md = readFileSync(trustFile, "utf8");
    write("TRUST.md", md);
    write("trust.html", fillTemplate(pageTpl, 0, "trust", trustPage(ctx(0, "trust.html"), md)));
  }

  write("site.webmanifest", webManifest());

  // ---- crawlers ----
  write("robots.txt", robots(baseUrl));
  if (baseUrl) {
    const pages = [
      { path: "", lastmod: stats.generatedAt },
      { path: "watch/", lastmod: findings[0]?.updatedAt ?? stats.generatedAt },
      { path: "developers/" },
      ...(accountability === "on" || accountability === "places" ? [{ path: "flaring/", lastmod: stats.generatedAt }] : []),
      ...published.map((f) => ({ path: `watch/case/${f.findingId}/`, lastmod: f.updatedAt })),
      ...(trust ? [{ path: "trust.html" }] : []),
    ];
    write("sitemap.xml", sitemap(baseUrl, pages));
  } else log("  note: no --base-url — sitemap.xml, canonical URLs and og:image are omitted.");

  write(MARKER, `${now.toISOString()}\n`);
  return {
    out,
    findings: findings.length,
    publicFindings: stats.cases.public,
    pulse: pulse.kind,
    vitals: { shown: vitals?.vitals.length ?? 0, cached: vitals?.vitals.filter((v) => v.status === "cached").length ?? 0 },
    marine: { fishing: Boolean(marine.fishing), ships: Boolean(marine.ships) },
    news: news.size,
    web,
    trust,
    sitemap: baseUrl !== null,
    files: listFiles(out),
  };
}

/** Refuse to clobber a directory we didn't write; otherwise empty it (stale partial tiles etc.). */
function prepareOut(out: string, force: boolean): void {
  if (existsSync(out)) {
    if (!statSync(out).isDirectory()) throw new Error(`${out} exists and is not a directory`);
    const entries = readdirSync(out);
    if (entries.length && !entries.includes(MARKER) && !force) {
      throw new Error(`${out} is not empty and was not written by \`terrakeep watch export\` — pass --force to overwrite it`);
    }
    for (const e of entries) rmSync(join(out, e), { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
}

async function pulseSnapshot(
  mode: "auto" | "cache" | "off",
  cachePath: string,
  timeoutMs: number,
  log: (s: string) => void,
): Promise<{ kind: "fresh" | "cached" | "none"; json?: string }> {
  if (mode === "off") return { kind: "none" };
  if (mode === "auto") {
    try {
      const { worldPulse } = await import("../tools/worldpulse.js");
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
      });
      const p = await Promise.race([worldPulse(), timeout]).finally(() => clearTimeout(timer));
      if (p.rows.some((r) => r.status === "ok")) {
        const json = JSON.stringify(p);
        try {
          mkdirSync(dirname(cachePath), { recursive: true });
          writeFileSync(cachePath, json);
        } catch {
          /* cache is best-effort */
        }
        return { kind: "fresh", json };
      }
      log("  world pulse: every source unavailable — falling back to the cached snapshot");
    } catch (e) {
      log(`  world pulse: ${(e as Error).message} — falling back to the cached snapshot`);
    }
  }
  if (existsSync(cachePath)) {
    try {
      const json = readFileSync(cachePath, "utf8");
      const parsed = JSON.parse(json) as { rows?: unknown };
      if (Array.isArray(parsed.rows)) return { kind: "cached", json };
    } catch {
      /* unreadable cache → omit */
    }
  }
  return { kind: "none" };
}

async function stormsSnapshot(now: Date, timeoutMs: number, log: (s: string) => void): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const [{ activeStorms }, { stormsGeoJson }] = await Promise.all([import("../clients/storms.js"), import("../tools/weather.js")]);
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    const r = await Promise.race([activeStorms(now.toISOString().slice(0, 10)), timeout]);
    return JSON.stringify({ generatedAt: now.toISOString(), ...stormsGeoJson(r.storms) });
  } catch (e) {
    log(`  storms: ${(e as Error).message} — the cyclone layer is left out`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function listFiles(root: string, rel = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(root, p));
    else out.push(p);
  }
  return out.sort();
}

// ---- CLI ---------------------------------------------------------------------------------------

export async function runExportCli(args: string[]): Promise<void> {
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const out = opt("--out");
  if (!out) {
    process.stdout.write(
      [
        "usage: terrakeep watch export --out <dir> [--base-url https://…] [--reply-url https://…] [--replies <dir>]",
        "                              [--no-pulse | --pulse-cache <file>] [--no-marine] [--news] [--trust TRUST.md] [--force]",
        `Writes the public ${SITE.name} site (landing + case pages + ledger + feeds) as static files.`,
        `--base-url defaults to ${SITE.baseUrl} (src/site.config.ts); it drives canonical URLs, og:*, JSON-LD and sitemap.xml.`,
        "EARTHDECK_ACCOUNTABILITY=places in the environment adds the flaring record (/flaring/) by country and site, with no company named; =on adds it per operator.",
        "--accountability-preview is the owner's local preview, never to be published: docs/accountability.md.",
        "EARTHDECK_ARCGIS_KEY in the environment switches on the map's deep-zoom background (Esri World Imagery, commercial): docs/runbook.md.",
        "",
      ].join("\n"),
    );
    process.exitCode = 2;
    return;
  }
  const report = await exportSite({
    out,
    baseUrl: opt("--base-url"),
    contact: opt("--contact"),
    replyUrl: opt("--reply-url"),
    arcgisKey: process.env.EARTHDECK_ARCGIS_KEY,
    accountability: args.includes("--accountability-preview") ? "preview" : accountabilityMode(),
    repliesDir: opt("--replies"),
    pulse: args.includes("--no-pulse") ? "off" : "auto",
    pulseCache: opt("--pulse-cache"),
    marine: args.includes("--no-marine") ? "off" : "auto",
    news: args.includes("--news") ? "auto" : "off",
    trustFile: opt("--trust"),
    force: args.includes("--force"),
    log: (s) => process.stdout.write(`${s}\n`),
  });
  process.stdout.write(
    `exported ${report.findings} findings (${report.publicFindings} published and standing) → ${report.out}\n` +
      `  ${report.files.length} files · world pulse: ${report.pulse} · vital signs: ${report.vitals.shown}${report.vitals.cached ? ` (${report.vitals.cached} from cache)` : ""} · marine: fishing ${report.marine.fishing ? "yes" : "no"}, ships ${report.marine.ships ? "yes" : "no"} · news: ${report.news} cases · web bundle: ${report.web ? "yes" : "MISSING"} · TRUST.md: ${report.trust ? "rendered" : "not found"} · sitemap: ${report.sitemap ? "yes" : "no"}\n` +
      `  preview: npx -y serve ${report.out}\n`,
  );
}
