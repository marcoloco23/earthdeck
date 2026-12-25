// Server-side (export-time) HTML for the public site. Every page ships its full
// content in the HTML — crawlers and no-JS readers get the whole case — and the small site
// bundle (web/src/site/{page,main}.ts) only enhances: relative times, copy buttons, the in-browser
// proof check and, on the landing, the panel and the live map.
//
// Ledger content is public input: every interpolated string goes through `esc`, URLs are
// allow-listed to http(s), and JSON-LD is emitted with `<` escaped so it can't close its tag.
// The look lives in web/src/site/*.css.

import { accountOf, type Account } from "../ledger/account.js";
import { PUBLIC_STATUSES, TERMINAL_STATUSES, type Evidence, type Finding, type FindingEvent } from "../ledger/schema.js";
import { SITE } from "../site.config.js";
import type { NewsItem } from "../clients/gdelt.js";
import { livingValueOf, type SiteStats, type RateCell } from "./export.js";
import { groupOf, indicatorOf, isGlobalCase, type MapGroup } from "./map-data.js";
import { publishedAt } from "./metrics.js";
import { vitalCards, vitalText, vitalTiles } from "./vitals-html.js";
import type { Vitals } from "./vitals.js";
import { LEVEL_LABEL, type SituationRecord } from "./situation.js";
import { collapseEvidence, explain, mergeCaveats, plainCounts, plainDay, plainHeadline, plainNumber, plainPlace, plainSummary, plainText, termsIn, tilePart, type EvidenceGroup, type Explained } from "./plain.js";
import { indicatorBlindSpots } from "./rules/indicatorThreshold.js";

// TODO: import { GLOBAL_NATURE_VALUE } from "../clients/naturalvalue.js" once natural_value
// (a3ab7a9) is on main — these are its figures (2007 US$, 2011 vs 1997 biome areas).
export const GLOBAL_NATURE_VALUE = {
  usdPerYear: { low: 1.25e14, high: 1.45e14 },
  source: "Costanza et al. 2014, “Changes in the global value of ecosystem services”, Global Environmental Change 26:152–158 (2007 US$)",
} as const;

// ---- primitives ---------------------------------------------------------------------------------

export const esc = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Only http(s) links from the ledger become hrefs (a zod `.url()` happily accepts `javascript:`). */
export const safeUrl = (u: unknown): string | null => (typeof u === "string" && /^https?:\/\/[^\s"<>]+$/i.test(u) ? u : null);

export function jsonLd(obj: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, "")}</script>`;
}

const safeStatus = (s: string) => (/^[a-z_]+$/.test(s) ? s : "unknown");
const words = (s: string) => s.replace(/_/g, " ");
const dateOf = (iso: string) => (iso.length >= 10 ? iso.slice(0, 10) : iso);
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const fmtLat = (v: number) => `${Math.abs(v).toFixed(2)}°${v < 0 ? "S" : "N"}`;
const fmtLon = (v: number) => `${Math.abs(v).toFixed(2)}°${v < 0 ? "W" : "E"}`;

/** "$3.4M" — order-of-magnitude money for headline tiles. */
export function fmtUsd(v: number): string {
  const a = Math.abs(v);
  const [d, u] = a >= 1e12 ? [1e12, "T"] : a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "k"] : [1, ""];
  const x = v / d;
  return `$${Math.abs(x) >= 100 ? x.toFixed(0) : x.toPrecision(2).replace(/\.0$/, "")}${u}`;
}

export function formatRate(c: RateCell | undefined): string {
  if (!c || c.rate === null) return "no decided findings yet";
  return `${(c.rate * 100).toFixed(c.rate > 0 && c.rate < 0.1 ? 1 : 0)} % · ${c.falsePositives} of ${c.decided} decided`;
}

// ---- plain words (landing + top of case pages: for a general reader, no ids or jargon) -----------------

/** One plain status word per status. */
export const PLAIN_STATUS: Record<string, string> = {
  candidate: "Being checked",
  confirmed: "Being reviewed",
  published: "Published",
  notified: "Published",
  replied: "Published",
  no_response: "Published",
  ignored: "Published",
  resolved: "Resolved",
  expired: "Couldn’t confirm",
  false_positive: "Turned out wrong",
  retracted: "Withdrawn",
};
/** What a reader calls the state a case is in. */
export const statusWord = (f: Pick<Finding, "status" | "retracted">): string => (f.retracted?.supersededBy ? "Replaced" : (PLAIN_STATUS[f.status] ?? words(f.status)));

/** Friendly names for the data sources evidence cites (fallback: the raw source id). */
const SOURCE_NAMES: [RegExp, string][] = [
  [/^gfw/, "Global Forest Watch alerts"],
  [/^sentinel-2/, "Sentinel-2 satellite images"],
  [/^sentinel-5p/, "Sentinel-5P satellite (methane)"],
  [/^sentinel-1/, "Sentinel-1 radar images"],
  [/^firms/, "NASA fire detections"],
  [/^climate-trace/, "Climate TRACE facility records"],
  [/nightfire|^eog/, "Gas-flare detections (VIIRS Nightfire)"],
  [/^gbif/, "GBIF species records"],
  [/^owid/, "Our World in Data"],
  [/^nsidc/, "NSIDC Sea Ice Index"],
  [/^noaa-nhc/, "NOAA National Hurricane Center advisories"],
  [/^noaa-oisst|^noaa-crw/, "NOAA sea-surface temperature"],
  [/^noaa-cpc/, "NOAA Climate Prediction Center"],
  [/^nasa-eonet/, "NASA natural-event list (EONET)"],
  [/^globalfishingwatch/, "Global Fishing Watch"],
  [/^cams/, "Copernicus air-quality model (CAMS)"],
  [/^glofas/, "Copernicus river-flow model (GloFAS)"],
  [/^open-meteo/, "Open-Meteo weather forecast"],
  [/^ecmwf/, "ECMWF weather reanalysis"],
  [/^gdacs/, "GDACS disaster alerts"],
];
export const sourceName = (src: string) => SOURCE_NAMES.find(([re]) => re.test(src))?.[1] ?? src;

/** 2 significant figures with thousands separators: 324.9 → "320", 12345 → "12,000". */
const sig2 = (v: number) => Number(v.toPrecision(2)).toLocaleString("en-US");

/** Largest area (hectares) any evidence reports, or null. */
export function areaHaOf(f: Finding, list: readonly Evidence[] = [...f.evidence, ...(f.confirmed ? [f.confirmed.signal] : [])]): number | null {
  let best: number | null = null;
  for (const e of list) {
    for (const k of ["ha", "area_ha", "areaHa"]) {
      const v = e.values?.[k];
      if (typeof v === "number" && Number.isFinite(v) && v > 0 && (best === null || v > best)) best = v;
    }
  }
  return best;
}

/** "232 hectares — about 320 football fields" (a 105 × 68 m pitch ≈ 0.714 ha). */
export function plainArea(ha: number): string {
  const fields = ha / 0.714;
  const v = ha >= 10 ? Math.round(ha).toLocaleString("en-US") : String(Number(ha.toFixed(1)));
  return `${v} hectare${v === "1" ? "" : "s"}${fields >= 1.5 ? ` — about ${sig2(fields)} football fields` : ""}`;
}

/** The analyst writes `headline ⏎⏎ narrative ⏎⏎ Key numbers: … Confidence: … Caveats: …`; split it. */
export function parseNarration(text: string): { headline: string | null; body: string; caveats: string[] } {
  const lines = text.split("\n");
  const isLabel = (l: string) => /^(Key numbers|Confidence|Caveats):/.test(l.trim());
  if (!lines.some(isLabel)) return { headline: null, body: text, caveats: [] };
  const first = lines.findIndex((l) => l.trim());
  const headline = lines[first]!.replace(/^#+\s*/, "").trim() || null;
  const rest = lines.slice(first + 1);
  const stop = rest.findIndex(isLabel);
  const body = rest.slice(0, stop < 0 ? undefined : stop).join("\n").trim();
  const ci = lines.findIndex((l) => l.trim() === "Caveats:");
  const caveats = ci < 0 ? [] : lines.slice(ci + 1).map((l) => /^\s*-\s+(.*)$/.exec(l)?.[1]).filter((x): x is string => !!x);
  return { headline, body, caveats };
}

/** The plain headline: the narration's when present, else the finding title — without tile numbers, bare coordinates or raw floats. */
export const plainTitle = (f: Finding) => plainHeadline((f.narration ? parseNarration(f.narration.text).headline : null) ?? plainCounts(f.title), f.aoi?.name);

/** "Sep 2, 2026" — a date a person reads. */
const plainDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? dateOf(iso) : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/** How a case's text was produced — said on the page, truthfully, for both kinds of writer. */
export function writtenBy(f: Pick<Finding, "narration">): string {
  return f.narration?.template
    ? "Written by a fixed template straight from the measurements below: no AI chose the words or the numbers. A separate AI reviewer then checked it against the evidence before publication."
    : "Written by AI, then checked by a separate reviewer before publication. Every claim points at the evidence below.";
}

/** Ledger actor ids can carry people's handles; pages never show them. */
function plainActor(a: string): string {
  if (a.startsWith("system:")) return `automatic rule ${a.slice(7).replace("@", " v")}`;
  if (a.startsWith("model:")) return "AI model";
  if (a.startsWith("template:")) return "fixed template (no AI)";
  if (a.startsWith("reviewer:")) return "a reviewer";
  return "the watch";
}

const REPLY_TEXT =
  "If a case names or affects you, or you know the place, reply under the case itself. Replies are public and anonymous: no account, no email. An AI reviewer reads each one before it appears, and turns away spam, abuse and anything that names a private person.";
const REPLY_LEDE = "Know this place? Say what you see. Replies are checked before they appear. No account, no email.";
const REPLY_NOJS = "Replies are open on the interactive site (it needs JavaScript).";
const REPLY_NOTE = "Every reply here was read and accepted by an AI reviewer before it appeared. They are the writers’ own words, not checked facts.";
export const ROLE_LABEL: Record<string, string> = {
  resident: "Lives nearby",
  operator: "Works on site",
  company: "From a company",
  official: "Public official",
  researcher: "Researcher",
  other: "Someone who knows the place",
};

/** A reviewed public reply, as the export reads it from the reply wall (src/replies/review.ts). */
export interface ShownReply {
  id: string;
  text: string;
  role: string;
  receivedAt: string;
}

// ---- page context ---------------------------------------------------------------------------------

export interface Ctx {
  /** Directory depth of the page below the site root (0 = index.html, 3 = watch/case/<id>/). */
  depth: number;
  /** Site-relative path of this page ("" for the landing, "watch/case/<id>/"). */
  path: string;
  baseUrl: string | null;
  stats: SiteStats;
  /** True when this export serves the single-file verifier at /verify.mjs (the built bundle was present). */
  verifier?: boolean;
}

/**
 * The command that verifies this site's ledger, for someone with nothing but Node. With the
 * bundle: fetch the site's own single-file verifier and run it (works for an anonymous site;
 * nothing to install). Without it: the same check from a checkout of the source.
 */
export function verifyCommand(c: Ctx, extra = ""): string {
  const base = c.baseUrl ?? "https://<this-site>";
  return c.verifier ? `curl -sfO ${base}/verify.mjs && node verify.mjs ${base}${extra}` : `node dist/cli.js ledger verify --remote ${base}${extra}`;
}

const root = (c: Ctx) => (c.depth === 0 ? "./" : "../".repeat(c.depth));
const rel = (c: Ctx, target: string) => (target === "" ? root(c) : `${c.depth === 0 ? "" : "../".repeat(c.depth)}${target}`);
const abs = (c: Ctx, path: string) => (c.baseUrl ? `${c.baseUrl}/${path}` : null);

export interface HeadSpec {
  title: string;
  description: string;
  type?: "website" | "article";
  noindex?: boolean;
  jsonld?: unknown[];
  publishedTime?: string;
  modifiedTime?: string;
  /** Absolute URL of a 1200×630 picture for link previews; the site's own card when absent. */
  image?: string;
}

/** The two feeds people can follow (src/watch/feeds.ts writes both as Atom and JSON Feed). */
export const FEEDS = [
  { name: "published", title: "published cases" },
  { name: "corrections", title: "withdrawn and corrected cases" },
] as const;

/** <title>, description, canonical, Open Graph, Twitter card, robots, JSON-LD. */
export function head(c: Ctx, h: HeadSpec): string {
  const canonical = abs(c, c.path);
  const image = c.baseUrl ? (h.image ?? abs(c, SITE.ogImage)) : null;
  const desc = clip(h.description.replace(/\s+/g, " ").trim(), 180);
  const m: string[] = [
    `<title>${esc(h.title)}</title>`,
    `<meta name="description" content="${esc(desc)}" />`,
    canonical ? `<link rel="canonical" href="${esc(canonical)}" />` : "",
    h.noindex ? `<meta name="robots" content="noindex, follow" />` : "",
    `<meta property="og:site_name" content="${esc(SITE.name)}" />`,
    `<meta property="og:type" content="${h.type ?? "website"}" />`,
    `<meta property="og:title" content="${esc(h.title)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    `<meta property="og:locale" content="${esc(SITE.locale)}" />`,
    canonical ? `<meta property="og:url" content="${esc(canonical)}" />` : "",
    image ? `<meta property="og:image" content="${esc(image)}" />` : "",
    image ? `<meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" />` : "",
    h.publishedTime ? `<meta property="article:published_time" content="${esc(h.publishedTime)}" />` : "",
    h.modifiedTime ? `<meta property="article:modified_time" content="${esc(h.modifiedTime)}" />` : "",
    `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${esc(h.title)}" />`,
    `<meta name="twitter:description" content="${esc(desc)}" />`,
    image ? `<meta name="twitter:image" content="${esc(image)}" />` : "",
    `<link rel="icon" href="${rel(c, "favicon.ico")}" sizes="48x48" />`,
    `<link rel="icon" href="${rel(c, "favicon.svg")}" type="image/svg+xml" />`,
    `<link rel="apple-touch-icon" href="${rel(c, "apple-touch-icon.png")}" />`,
    `<link rel="manifest" href="${rel(c, "site.webmanifest")}" />`,
    ...(c.baseUrl
      ? FEEDS.flatMap((f) => [
          `<link rel="alternate" type="application/atom+xml" href="${rel(c, `feeds/${f.name}.xml`)}" title="${esc(`${SITE.name}: ${f.title}`)}" />`,
          `<link rel="alternate" type="application/feed+json" href="${rel(c, `feeds/${f.name}.json`)}" title="${esc(`${SITE.name}: ${f.title}`)}" />`,
        ])
      : []),
    `<link rel="alternate" type="application/geo+json" href="${rel(c, "feed.geojson")}" title="Published findings (GeoJSON)" />`,
    ...(h.jsonld ?? []).map(jsonLd),
  ];
  return m.filter(Boolean).join("\n    ");
}

// ---- chrome -----------------------------------------------------------------------------------------

/** The mark (a ring — the limits — with a horizon across it); same drawing as web/site/public/favicon.svg. */
const BRAND_MARK = `<svg class="brand-mark" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.1 12.2a7.2 7.2 0 0 0 13.8 0z" fill="currentColor" opacity="0.3"/><circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M1.2 12.2h17.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

/** The shared header. */
export function siteTop(c: Ctx, current: "landing" | "cases" | "trust" | "developers" | "flaring" | null): string {
  const cur = (k: string) => (current === k ? ` aria-current="page"` : "");
  return `<a class="skip" href="#main">Skip to content</a>
    <header class="site-top">
      <div class="wrap${current === "landing" ? " wrap--wide" : ""} site-top-in">
        <a class="brand" href="${rel(c, "")}">${BRAND_MARK}<span class="brand-name">${esc(SITE.name)}</span><span class="brand-sub">${esc(SITE.byline)}</span></a>
        <nav class="site-nav" aria-label="Site">
          <a href="${rel(c, "watch/")}"${cur("cases")}>All cases</a>
          ${c.stats.site.accountability ? `<a class="nav-wide" href="${rel(c, "flaring/")}"${cur("flaring")}>Flaring record</a>` : ""}
          ${c.stats.site.trust ? `<a class="nav-wide" href="${rel(c, "trust.html")}"${cur("trust")}>How we decide</a>` : ""}
          <a href="${rel(c, "developers/")}"${cur("developers")}>Developers</a>
        </nav>
      </div>
    </header>`;
}

export function siteFoot(c: Ctx): string {
  const gen = c.stats.generatedAt.replace("T", " ").slice(0, 16);
  return `<footer class="site-foot" id="sources">
      <div class="wrap${c.depth === 0 && c.path === "" ? " wrap--wide" : ""}">
        <h2 class="foot-h">Data sources &amp; attributions</h2>
        <ul class="attrib">
          <li><b>Global Forest Watch</b> — integrated deforestation alerts, World Resources Institute. CC BY 4.0.</li>
          <li><b>Copernicus</b> — contains modified Copernicus Sentinel data, processed via the Copernicus Data Space Ecosystem; CAMS, ERA5 and GloFAS information from the Copernicus services.</li>
          <li><b>NASA FIRMS</b> — we acknowledge the use of data and imagery from LANCE FIRMS operated by NASA’s Earth Science Data and Information System (ESDIS). Imagery: NASA GIBS (Blue Marble, VIIRS daily true colour).</li>
          <li><b>EOX</b> — map imagery when zoomed in, and the picture on each case page: EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025). CC BY-NC-SA 4.0.</li>
          ${c.stats.site.deepImagery ? `<li><b>Esri</b> — the one source here that is not open data: the map’s background picture when you zoom in past the Sentinel-2 mosaic is Esri World Imagery, a commercial product. Its pictures are undated and can be years old. No case, number or evidence image uses it, and “Open imagery only” in the map’s credits switches it off. Powered by <a class="link" href="https://www.esri.com" rel="noopener">Esri</a>; providers are named in the map’s credits; use is under <a class="link" href="https://www.esri.com/en-us/legal/requirements/arcgis-location-platform-agreement" rel="noopener">Esri’s terms</a>.</li>` : ""}
          <li><b>OpenStreetMap</b> — map place names and roads: © OpenStreetMap contributors, ODbL; tiles by OpenFreeMap, OpenMapTiles schema.</li>
          <li><b>Climate TRACE</b> — asset-level emissions inventory. CC BY 4.0.</li>
          <li><b>Our World in Data</b> — world pulse indicators. CC BY 4.0; upstream licences per indicator.</li>
          <li><b>GBIF</b> — GBIF.org occurrence data; licence per dataset (CC0, CC BY or CC BY-NC).</li>
          <li><b>NOAA</b> — ONI (CPC), OISST, Mauna Loa CO₂ (GML), Coral Reef Watch. U.S. Government work, public domain.</li>
          <li><b>EOG</b> — VIIRS Nightfire, Earth Observation Group, Payne Institute, Colorado School of Mines. Monthly and annual aggregates only.</li>
          ${
            c.stats.site.accountability === "places"
              ? `<li><b>OGIM</b> — the open public record of listed flares, cited by flare id: Oil and Gas Infrastructure Mapping (OGIM) database v3.1, Environmental Defense Fund and MethaneSAT. CC BY 4.0.</li><li><b>World Bank</b> — the list of governments that have endorsed “Zero Routine Flaring by 2030”, and the Global Flaring and Methane Reduction partnership's flare-level estimates (a second list of flares). The World Bank Group authorizes the use of this material subject to the terms and conditions on its website; it has not endorsed this site.</li>`
              : c.stats.site.accountability
                ? `<li><b>OGIM</b> — operator and field names of listed flares: Oil and Gas Infrastructure Mapping (OGIM) database v3.1, Environmental Defense Fund and MethaneSAT. CC BY 4.0.</li><li><b>World Bank</b> — Global Flaring and Methane Reduction partnership, flare-level estimates (cross-check of operator names), and the list of endorsers of “Zero Routine Flaring by 2030”. The World Bank Group authorizes the use of this material subject to the terms and conditions on its website; it has not endorsed this site.</li>`
                : ""
          }
        </ul>
        <p class="foot-note">${esc(SITE.fullName)} — cases are found by automatic rules on open satellite data and written up from the evidence, by a fixed template or (where the case says so) by AI; nothing is published without a separate review and a second, independent signal (yearly statistics from official publishers are the exception and say so). ${esc(SITE.credit)} · ${c.stats.site.trust ? `<a class="link" href="${rel(c, "trust.html")}">How we decide</a> · ` : ""}${c.stats.site.accountability ? `<a class="link" href="${rel(c, "flaring/")}">Flaring record</a> · ` : ""}<a class="link" href="${rel(c, "developers/")}">For developers</a> · updated ${esc(gen)} UTC</p>
      </div>
    </footer>`;
}

// ---- small pieces (mirror web/src/ui.ts + watch.ts) ------------------------------------------------------

const time = (iso: string, text = dateOf(iso), cls = "") => `<time${cls ? ` class="${cls}"` : ""} datetime="${esc(iso)}">${esc(text)}</time>`;
const copyBtn = (value: string) => `<button class="btn btn--ghost btn--xs" type="button" data-copy="${esc(value)}" hidden>Copy</button>`;
const hash = (h: string) => `<span class="hashrow"><code class="hash" title="${esc(h)}">${esc(h.slice(0, 12))}…${esc(h.slice(-6))}</code>${copyBtn(h)}</span>`;
const cmdline = (cmd: string, attrs = "") => `<div class="cmdline"><code class="cmd"${attrs}>${esc(cmd)}</code>${copyBtn(cmd)}</div>`;
const section = (title: string, body: string, count?: number | string, id?: string) =>
  `<section class="case-section"${id ? ` id="${id}"` : ""}><h2 class="section-h">${esc(title)}${count !== undefined ? `<span class="section-n">${esc(count)}</span>` : ""}</h2>${body}</section>`;

/** A case in plain words: status word, date, headline, then place · size · value of nature at stake. */
function caseRow(f: Finding, href: string, cls = "", brief = false): string {
  const ha = areaHaOf(f);
  const lv = livingValueOf(f);
  // Brief (the newest signals on Today): a rule's own title is "what, where: measure", and the place and the
  // measure are then said once, the measure in plain words.
  const cut = brief && !f.narration && ha !== null ? f.title.lastIndexOf(": ") : -1;
  const meta = (brief ? [ha !== null ? plainArea(ha) : ""] : [f.aoi?.name ? plainPlace(f.aoi.name) : "", ha !== null ? plainArea(ha) : "", lv !== null ? `nature’s work worth ≈ ${fmtUsd(lv)} a year` : ""]).filter(Boolean).join(" · ");
  const title = cut > 0 ? plainHeadline(plainCounts(f.title.slice(0, cut)), f.aoi?.name) : plainTitle(f);
  // The date is when it was seen, not when the record last changed: a correction must not make an old case look new.
  return `<a class="case-row${cls ? ` ${cls}` : ""}" href="${esc(href)}" data-case="${esc(f.findingId)}"><span class="key key--${groupOf(f.status)}"></span><span class="case-title">${esc(title)}</span><span class="case-meta">${stands(f) ? "" : `${esc(statusWord(f))} · `}Seen ${time(f.observedAt, plainDay(f.observedAt))}${meta ? ` · ${esc(meta)}` : ""}</span></a>`;
}

// ---- markdown-lite (TRUST.md, narration) -------------------------------------------------------------------

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\.{0,2}\/|#)[^)\s]*)\)/g, '<a class="link" href="$2">$1</a>')
    .replace(/\[([^\]]+)\]\([\w-]+(?:[./][\w-]+)+\)/g, "$1"); // a file in the source tree: not on this site, so just its name
}

/** Pure: render the Markdown subset TRUST.md and narrations use. Text is escaped before any tag is added. */
export function renderMarkdown(md: string, headingOffset = 0): string {
  const html: string[] = [];
  let list: "ul" | "ol" | null = null;
  let para: string[] = [];
  let code: string[] | null = null;
  const flush = () => {
    if (para.length) html.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  let item: string[] | null = null; // the open list item; wrapped lines join it
  const endItem = () => {
    if (item) html.push(`<li>${inline(item.join(" "))}</li>`);
    item = null;
  };
  const close = () => {
    endItem();
    if (list) html.push(`</${list}>`);
    list = null;
  };
  for (const raw of md.split("\n")) {
    const line = raw.trimEnd();
    if (code) {
      if (line.startsWith("```")) {
        html.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
        code = null;
      } else code.push(raw);
      continue;
    }
    if (line.startsWith("```")) {
      flush();
      close();
      code = [];
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (h) {
      flush();
      close();
      const lvl = Math.min(6, h[1]!.length + headingOffset);
      html.push(`<h${lvl}>${inline(h[2]!)}</h${lvl}>`);
    } else if (ul || ol) {
      flush();
      endItem();
      const kind = ul ? "ul" : "ol";
      if (list !== kind) {
        close();
        html.push(`<${kind}>`);
        list = kind;
      }
      item = [(ul ?? ol)![1]!];
    } else if (line.startsWith(">")) {
      flush();
      close();
      html.push(`<blockquote>${inline(line.replace(/^>\s?/, ""))}</blockquote>`);
    } else if (line === "") {
      flush();
      close();
    } else if (item && /^\s/.test(raw)) item.push(line.trim());
    else {
      close();
      para.push(line);
    }
  }
  if (code) html.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
  flush();
  close();
  return html.join("\n");
}

// ---- the static maps (no script, no third party) ---------------------------------------------------

const isPlace = (f: Finding) => !isGlobalCase({ bbox: f.bbox, aoiId: f.aoi?.id, indicator: indicatorOf(f) });
const stands = (f: Finding) => groupOf(f.status) === "published";
/** Newest first by when it was seen. */
const bySeen = (a: Finding, b: Finding) => b.observedAt.localeCompare(a.observedAt);

/** Links to the cases on a picture of the Earth; `at` says where a lon/lat falls on it (% from left, top), or null when out of sight. */
function pinsHtml(cases: Finding[], caseBase: string, at: (lon: number, lat: number) => [number, number] | null): string {
  return cases
    .flatMap((f) => {
      const [w, so, e, n] = f.bbox;
      const p = at((w + e) / 2, (so + n) / 2);
      return p ? [`<a class="pin pin--${groupOf(f.status)}" href="${esc(caseBase)}case/${esc(f.findingId)}/" style="left:${p[0].toFixed(2)}%;top:${p[1].toFixed(2)}%" data-case="${esc(f.findingId)}" tabindex="-1"></a>`] : [];
    })
    .join("");
}

/**
 * The landing's first paint: the Earth as a globe (web/site/public/globe.webp, made by
 * scripts/site-globe.mjs from the same viewpoint), with the standing cases on the visible side. The
 * live map (web/src/site/map) lays itself over it. The pins are out of the accessibility tree and the
 * tab order: the list beside the globe holds the same links with their names.
 */
export const GLOBE_CENTER = [-20, 12] as const; // = DEFAULT_VIEW.center in web/src/site/map/model.ts
/**
 * How far the picture's eye is from the Earth's centre, in Earth radii. The live map looks from 4 radii
 * on a desktop screen and 7 on a phone (1.5 screen heights from the surface), so continents are larger
 * in the middle than seen from infinitely far: 5 keeps the still picture within a few percent of both.
 */
export const GLOBE_DISTANCE = 5;
function globeFigure(cases: Finding[], caseBase: string): string {
  const rad = Math.PI / 180;
  const [lon0, lat0] = GLOBE_CENTER.map((v) => v * rad) as [number, number];
  const k = GLOBE_DISTANCE;
  const at = (lon: number, lat: number): [number, number] | null => {
    const [l, p] = [lon * rad - lon0, lat * rad];
    const z = Math.sin(lat0) * Math.sin(p) + Math.cos(lat0) * Math.cos(p) * Math.cos(l); // toward the eye
    if (z < 1 / k + 0.06) return null; // behind the edge, or so close to it that a dot would hang over
    const m = Math.sqrt(k * k - 1) / (k - z); // the edge of the globe lands at 1
    return [50 + 50 * m * Math.cos(p) * Math.sin(l), 50 - 50 * m * (Math.cos(lat0) * Math.sin(p) - Math.sin(lat0) * Math.cos(p) * Math.cos(l))];
  };
  return `<figure class="world" data-map>
            <div class="stage"><div class="globe"><img src="globe.webp" width="900" height="900" alt="The Earth from space, with a dot on each place where a published case still stands" fetchpriority="high" /><div class="pins" aria-hidden="true">${pinsHtml(cases, caseBase, at)}</div></div></div>
          </figure>`;
}

/** The cases index: a flat map of the world (web/site/public/earth.webp, equirectangular, so lon/lat → % is linear). */
function worldFigure(cases: Finding[], caseBase: string, img: string): string {
  return `<figure class="world" data-map>
            <div class="flat"><img src="${esc(img)}" width="1440" height="720" alt="World map with a dot on each published or withdrawn case" decoding="async" /><div class="pins" aria-hidden="true">${pinsHtml(cases, caseBase, (lon, lat) => [((lon + 180) / 360) * 100, ((90 - lat) / 180) * 100])}</div></div>
            <figcaption class="legend"><span class="key key--published"></span>Published<span class="key key--withdrawn"></span>Withdrawn</figcaption>
          </figure>`;
}

// ---- the record in five numbers, and the pause notice --------------------------------------------------

/** Every case is in exactly one of these; the order runs from what stands to what is still open. */
export const TALLY: readonly [MapGroup, string][] = [
  ["published", "Published"],
  ["withdrawn", "Withdrawn"],
  ["dropped", "False alarms"],
  ["expired", "Not confirmed"],
  ["checking", "Being checked"],
];
function tallyHtml(s: SiteStats, casesHref: string): string {
  const n = (g: MapGroup) => Object.entries(s.byStatus).reduce((a, [st, k]) => a + (groupOf(st) === g ? k : 0), 0);
  return `<ul class="tally" aria-label="All cases so far, by outcome">${TALLY.map(([g, label]) => `<li><a class="tally-b tally-b--${g}" href="${esc(casesHref)}#${g}" data-group="${g}"><b><span class="key key--${g}"></span>${n(g).toLocaleString("en-US")}</b><span class="tally-k">${label}</span></a></li>`).join("")}</ul>`;
}

const WEEK_MS = 7 * 86_400_000;
/** Said on the landing and the index when nothing has been published for a while (SITE.pause); "" otherwise. */
export function pauseNotice(findings: readonly Finding[], s: Pick<SiteStats, "generatedAt" | "lastSweep">): string {
  const last = findings.map(publishedAt).filter((x): x is string => x !== null).sort().pop();
  const now = Date.parse(s.generatedAt);
  const weeks = last ? Math.floor((now - Date.parse(last)) / WEEK_MS) : 0;
  if (!last || weeks < SITE.pause.afterWeeks) return "";
  const running = s.lastSweep && now - Date.parse(s.lastSweep.at) < 3 * 86_400_000;
  return `<p class="notice"><b>Publishing is paused ${esc(SITE.pause.reason)}.</b> The newest case went public on ${time(last, plainDay(last))}, ${weeks} weeks ago. ${running ? "The watch still runs; what it finds stays “Being checked” until publishing resumes." : ""}</p>`;
}

// ---- landing -------------------------------------------------------------------------------------------------

/** The three levels as they read after “Planet today:”. */
const LEVEL_SAYS: Record<SituationRecord["level"], string> = { quiet: "quiet", watch: "something to watch", urgent: "urgent" };
const SIT_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A briefing's indicator → the vital sign that shows it (src/watch/vitals.ts); the rest are world-pulse rows. */
const SIT_VITAL: Record<string, string> = { enso: "enso", sea_ice_north: "ice_n", sea_ice_south: "ice_s", quake: "quakes", co2: "co2" };
/** A briefing line for a reader: plain numbers and dates, and the percentile shorthand said in words. */
const sitText = (s: string) => plainText(s).replace(/\((\d{4}–\d{4}) p10 ([\d.,]+)\)/g, "(in $1, only one year in ten was below $2)");
/** One briefing item: a case opens in the map (`#case=<id>`), an indicator scrolls to its Planet row. */
function situationItem(i: SituationRecord["text"]["items"][number]): string {
  const line = esc(sitText(i.line));
  if (i.caseId && SIT_ID.test(i.caseId)) return `<li><a class="sit-link" href="#case=${esc(i.caseId)}" data-case="${esc(i.caseId)}">${line}</a></li>`;
  if (i.indicator && SIT_ID.test(i.indicator)) return `<li><a class="sit-link" href="#${SIT_VITAL[i.indicator] ? `vital-${SIT_VITAL[i.indicator]}` : `pulse-${esc(i.indicator)}`}" data-indicator="${esc(i.indicator)}">${line}</a></li>`;
  return `<li>${line}</li>`;
}
/** The rules' own texts repeat: a cut-off headline and a summary that just joins the items. Say each thing once. */
const sitParts = (r: SituationRecord) => {
  const t = r.text;
  const joined = t.items.length > 0 && t.items.every((i) => t.summary.includes(i.line));
  // "Urgent: <the first item>": the level is shown beside it and the item right below.
  const said = t.headline.replace(/^[A-Z][a-z ]+: /, "").replace(/\.$/, "");
  const echo = t.items.some((i) => i.line.replace(/\.$/, "") === said);
  return { headline: t.headline.endsWith("…") || echo ? "" : sitText(t.headline), summary: joined ? "" : sitText(t.summary) };
};
const sitWhy = (r: SituationRecord) =>
  r.reasons.length ? `<ul class="sit-reasons">${r.reasons.map((x) => `<li><b>${esc(LEVEL_LABEL[x.level])}</b> ${esc(sitText(x.text))}</li>`).join("")}</ul>` : `<p class="sit-note">No rule fired: no newly confirmed case in 7 days, no watched indicator outside its usual range.</p>`;
const sitBy = (r: SituationRecord) =>
  r.source === "model" ? "Level set by fixed rules. Briefing written by AI and checked by a second, separate AI against the facts before it went up." : "Level set by fixed rules. This text comes straight from those rules — no AI wording today.";

/** Said under a briefing that is not from the day the page was made: a level is only "today's" on its own day. */
/** When today's briefing was written: its numbers are the readings of that moment, and a vital sign below may already be a day newer. */
const sitAt = (r: SituationRecord) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(r.generatedAt ?? "") ? `, written <time datetime="${esc(r.generatedAt)}">${esc(r.generatedAt.slice(11, 16))} UTC</time>` : "");
function sitAge(r: SituationRecord, nowIso: string | undefined): string {
  if (!nowIso || r.date >= nowIso.slice(0, 10)) return "";
  const days = Math.round((Date.parse(nowIso.slice(0, 10)) - Date.parse(r.date)) / 86_400_000);
  return `This is the briefing from ${plainDay(r.date)}, ${days} day${days === 1 ? "" : "s"} before this page was made. No newer one has been written.`;
}

/** The day's briefing, at the top of Today: the level, what is behind it, why, and the day it is for. */
export function situationBrief(r: SituationRecord | null | undefined, nowIso?: string): string {
  if (!r) return "";
  const p = sitParts(r);
  const old = sitAge(r, nowIso);
  return `<section class="sit-brief sit--${r.level}${old ? " is-old" : ""}" id="sit-brief" aria-label="The planet today">
    <p class="sit-level"><span class="sit-mark" aria-hidden="true"></span><span class="sit-k">${old ? `The planet on ${esc(plainDay(r.date))}` : `The planet today${sitAt(r)}`}</span> <b>${LEVEL_SAYS[r.level]}</b></p>
    ${p.headline ? `<p class="sit-title">${esc(p.headline)}</p>` : ""}${p.summary ? `<p class="sit-sum">${esc(p.summary)}</p>` : ""}
    ${r.text.items.length ? `<ul class="sit-items">${r.text.items.map(situationItem).join("")}</ul>` : ""}
    ${old ? `<p class="sit-note sit-stale">${esc(old)}</p>` : ""}
    <details class="sit-why"><summary>Why this level</summary>${sitWhy(r)}<p class="sit-note">${esc(sitBy(r))} ${time(r.date, `As of ${plainDay(r.date)}.`)}</p></details>
  </section>`;
}

/** Below the fold: the same briefing as plain text, for crawlers and readers without JavaScript. */
export function situationStatic(r: SituationRecord | null | undefined): string {
  if (!r) return "";
  const p = sitParts(r);
  const text = [p.headline, p.summary, ...(p.summary ? [] : r.text.items.map((i) => sitText(i.line)))].filter(Boolean).join(" ");
  return `<div id="situation"><h2 class="strip-h">Planet today: ${LEVEL_SAYS[r.level]} (${esc(plainDay(r.date))})</h2><p>${esc(text)}</p></div>`;
}

/** What the watch did in the last 24 hours and 7 days, counted from the ledger's own dated entries. */
export function watchActivity(findings: readonly Finding[], nowIso: string): { label: string; day: number; week: number }[] {
  const now = Date.parse(nowIso);
  const within = (iso: string | null | undefined, hours: number) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) && t <= now && now - t <= hours * 3_600_000;
  };
  const count = (at: (f: Finding) => string | null | undefined) => ({ day: findings.filter((f) => within(at(f), 24)).length, week: findings.filter((f) => within(at(f), 168)).length });
  return [
    { label: "Signals picked up", ...count((f) => f.createdAt) },
    { label: "Confirmed by a second source", ...count((f) => f.confirmed?.at) },
    { label: "Published", ...count(publishedAt) },
    { label: "Closed as false alarms", ...count((f) => (f.status === "false_positive" ? f.history.find((h) => h.status === "false_positive")?.at : null)) },
  ];
}

function activityHtml(findings: readonly Finding[], s: SiteStats): string {
  const rows = watchActivity(findings, s.generatedAt);
  const n = (x: number) => (x ? x.toLocaleString("en-US") : `<span class="wa-0">0</span>`);
  return `<table class="wa">
      <caption class="sr-only">What the watch did, counted from its record</caption>
      <thead><tr><th scope="col"><span class="sr-only">Step</span></th><th scope="col">24 hours</th><th scope="col">7 days</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.label)}</th><td>${n(r.day)}</td><td>${n(r.week)}</td></tr>`).join("")}</tbody>
    </table>`;
}

const lastCheck = (s: SiteStats) => (s.lastSweep ? `Last check ${time(s.lastSweep.at, `${plainDay(s.lastSweep.at)}, ${s.lastSweep.at.slice(11, 16)} UTC`, "ago")}. ` : "");

export function landingPage(c: Ctx, findings: Finding[], situation: SituationRecord | null = null, vitals: Vitals | null = null): { head: string; body: string } {
  const s = c.stats;
  const site = c.baseUrl ?? SITE.organization.url;
  const orgId = `${site}#org`;
  const ld = [
    { "@context": "https://schema.org", "@type": "Organization", "@id": orgId, name: SITE.organization.name, url: c.baseUrl ?? SITE.organization.url, ...(abs(c, SITE.logo) ? { logo: abs(c, SITE.logo) } : {}) },
    { "@context": "https://schema.org", "@type": "WebSite", name: SITE.fullName, alternateName: SITE.name, url: abs(c, "") ?? undefined, description: SITE.description, publisher: { "@id": orgId } },
    datasetLd(c, orgId),
  ];
  // Cases shows what stands. Everything else is counted beside it and one tap away.
  const standing = findings.filter(stands).sort(bySeen);
  const planet = standing.filter((f) => !isPlace(f));
  const row = (f: Finding) => `<li>${caseRow(f, `watch/case/${f.findingId}/`)}</li>`;
  const rows = standing.length ? standing.slice(0, 12).map(row).join("") : `<li class="live-empty">No case has been published yet.</li>`;
  // Today leads with what the watch saw most recently, whatever became of it: each row says its status.
  // (Only what is still open or stands: a closed or withdrawn case is in the record, not in the news.)
  const newest = findings.filter((f) => !f.retracted && !TERMINAL_STATUSES.includes(f.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const nStanding = standing.length;

  const fp = s.falsePositiveRate.overall;
  const nWithdrawn = s.byStatus.retracted;
  const flow: [string, string][] = [
    ["Spot", "satellites flag a change"],
    ["Double-check", "a second, independent signal must agree; a yearly statistic from an official publisher rests on its release record instead"],
    ["Review", "a reviewer reads the evidence"],
    ["Warn first", "the people named hear first"],
    ["Keep the record", "nothing is edited or deleted"],
  ];
  const modes: [string, string][] = [
    ["today", "Today"],
    ["cases", "Cases"],
    ["planet", "Planet"],
    ["live", "Live"],
    ["metrics", "Record"],
    ["about", "About"],
  ];
  const pane = (id: string, inner: string) => `<section class="pane${id === "today" ? " is-on" : ""}" id="pane-${id}" role="tabpanel" aria-labelledby="tab-${id}">${inner}</section>`;
  const caughtInTime = !findings.some((f) => f.status === "false_positive" && publishedAt(f));
  const wrongLine = fp.decided
    ? `Of the ${fp.decided} cases we could settle so far, ${fp.falsePositives} turned out to be false alarms. ${caughtInTime ? "Our own second check caught them before anything went public — and they stay" : "They stay"} on this site, counted, not hidden.${nWithdrawn ? ` Of the ${s.cases.public + nWithdrawn} cases we did publish, ${nWithdrawn} ${nWithdrawn === 1 ? "has" : "have"} been withdrawn since. They stay online, marked as withdrawn, with the reason.` : ""}`
    : "No case has been settled yet, so there is no false-alarm rate to show. When there is, it is shown here — counted, not hidden.";
  const pause = pauseNotice(findings, s);

  const body = `${siteTop(c, "landing")}
    <main class="land" id="main" tabindex="-1">
      <section class="hero" id="hero" aria-label="The planet today, and what the watch has found">
        <div class="hero-map">
          ${globeFigure(standing.filter(isPlace), "watch/")}
        </div>
        <div class="panel" id="panel">
          <div class="panel-grip" aria-hidden="true"><span></span></div>
          <div class="panel-head">
            <div class="modes" role="tablist" aria-label="What to show">${modes.map(([k, label]) => `<a class="mode" role="tab" id="tab-${k}" href="#pane-${k}" data-mode="${k}" aria-controls="pane-${k}" aria-selected="${k === "today"}">${label}</a>`).join("")}</div>
            <button class="panel-toggle" type="button" aria-expanded="true" aria-controls="panel-body" aria-label="Hide the panel" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          </div>
          <div class="panel-body" id="panel-body" tabindex="-1">
            <h1 class="top-line">${esc(SITE.oneLine)}</h1>
            <div class="case-view" hidden></div>
            ${pane(
              "today",
              `${situationBrief(situation, s.generatedAt)}
              ${vitalTiles(vitals, s.generatedAt)}
              <section class="watchline" aria-labelledby="watch-h">
                <div class="sec-head"><h2 class="pane-h" id="watch-h">The watch</h2><p class="last-check">${lastCheck(s)}</p></div>
                ${activityHtml(findings, s)}
                ${newest.length ? `<h3 class="pane-sub">Newest signals</h3><p class="pane-note">The latest things the satellites flagged that are still open. Each says where it stands.</p><ol class="rows" id="fresh-rows">${newest.map((f) => `<li>${caseRow(f, `watch/case/${f.findingId}/`, "", true)}</li>`).join("")}</ol>` : ""}
              </section>
              <section aria-labelledby="pub-h">
                <div class="sec-head"><h2 class="pane-h" id="pub-h">Published cases</h2><a class="link" href="#pane-cases" data-go="cases">${nStanding ? `All ${nStanding}` : "The record"}</a></div>
                ${pause}
                <ol class="rows">${standing.length ? standing.slice(0, 3).map(row).join("") : `<li class="live-empty">No case has been published yet.</li>`}</ol>
                ${s.site.accountability === "places" ? `<p class="pane-note"><a class="link" href="flaring/">Gas flaring, country by country: the record</a></p>` : ""}
              </section>`,
            )}
            ${pane(
              "cases",
              `${tallyHtml(s, "watch/")}
              ${pause}
              <div class="list-head"><h2 class="pane-h" id="list-h" aria-live="polite">Latest cases</h2><div class="filters" hidden></div></div>
              <ol class="rows" id="case-rows">${rows}</ol>
              <p class="last-check">${lastCheck(s)}<a class="link" href="watch/">Every case on one page</a></p>`,
            )}
            ${pane(
              "planet",
              `<h2 class="pane-h">Vital signs</h2>
              <p class="pane-lede">The latest reading of each, the date it is for, and how it compares with its own record. Every chart is the source’s own data.</p>
              ${vitalCards(vitals, s.generatedAt) || `<p class="pane-note">The vital signs could not be fetched when this page was made.</p>`}
              ${planet.length ? `<h3 class="pane-sub">Planet-wide cases</h3><ol class="rows">${planet.map(row).join("")}</ol>` : ""}
              <h3 class="pane-sub" id="pulse-h">Long-term trends, year by year</h3>
              <p class="pane-note">Slower indicators, updated once a year by their publishers: wildlife, forests, energy, people.</p>
              <div id="pulse" class="pulse"></div>
              <p class="global-value">Nature does about $${GLOBAL_NATURE_VALUE.usdPerYear.low / 1e12}–${GLOBAL_NATURE_VALUE.usdPerYear.high / 1e12} trillion worth of work for us every year. <cite>${esc(GLOBAL_NATURE_VALUE.source)}</cite></p>`,
            )}
            ${pane(
              "live",
              `<h2 class="pane-h">Live layers</h2>
              <p class="pane-lede">What the sky and the sea are doing now, from open satellite and weather data. Each layer says how fresh it is.</p>
              <div class="layer-groups" id="layer-groups"><p class="pane-note">The layers arrive with the map.</p></div>`,
            )}
            ${pane(
              "metrics",
              `<h2 class="pane-h">How often we were wrong</h2>
              <p class="pane-lede">${esc(wrongLine)}</p>
              <div id="metrics" class="metrics"></div>`,
            )}
            ${pane(
              "about",
              `<h2 class="pane-h">How a case is made</h2>
              <ol class="flow">${flow.map(([k, v]) => `<li><b>${esc(k)}:</b> <span>${esc(v)}</span></li>`).join("")}</ol>
              <h3 class="pane-sub">Why you can trust it — or check it</h3>
              <p>Automatic rules watch open satellite data. Each case is written up in plain words from the measurements — by a fixed template or, where the case says so, by AI — and a separate AI reviewer checks it. Nothing is published without a reviewer’s approval and a second, independent signal (yearly statistics from official publishers are the exception, and say so), and every step is written to a signed record that can’t be edited or deleted — so anyone can check it.</p>
              <p>To check the whole record yourself, run this on any computer with Node 20 or newer. It downloads the record from this site and tests every signature and every rule.</p>
              ${cmdline(verifyCommand(c), c.baseUrl ? "" : ' data-base-cmd=""')}
              <h3 class="pane-sub">When we are wrong</h3>
              <p>${esc(wrongLine)}</p>
              <h3 class="pane-sub" id="challenge">Named in a case? Think it’s wrong?</h3>
              <p>${esc(REPLY_TEXT)}</p>
              <p>If a case turns out wrong, it is marked “Turned out wrong” — in public — and it stays on this site.</p>
              <p class="pane-links">${s.site.trust ? `<a class="link" href="trust.html">How we decide</a>` : ""}<a class="link" href="watch/">Every case</a><a class="link" href="developers/">For developers</a><a class="link" href="#sources">Data sources and credits</a></p>`,
            )}
          </div>
        </div>
      </section>
      <section class="wrap wrap--wide seo" aria-label="About ${esc(SITE.name)}">
        ${situationStatic(situation)}
        ${vitals?.vitals.length ? `<div><h2 class="strip-h">Vital signs</h2><p>${esc(vitalText(vitals))}</p></div>` : ""}
        <div><h2 class="strip-h">What the watch has found</h2><p>${standing.length} published case${standing.length === 1 ? "" : "s"} that stand${standing.length === 1 ? "s" : ""}, in forests, fire, gas flaring, methane, oceans, ice, air and weather. <a class="link" href="watch/">See every case</a>.</p></div>
        <div><h2 class="strip-h">How a case is made</h2><p>${flow.map(([k, v]) => `${esc(k)}: ${esc(v)}.`).join(" ")}</p></div>
        <div><h2 class="strip-h">World pulse</h2><p>How the planet is doing — good news and bad: wildlife, forests, oceans, air and the energy we use, as long-running open indicators.</p></div>
      </section>
    </main>
    ${siteFoot(c)}`;
  return {
    head: head(c, { title: `${SITE.fullName} — ${SITE.tagline.join(" ")}`, description: SITE.description, jsonld: ld }),
    body,
  };
}

/** For developers: every command, feed and machine-readable link the landing leaves out. */
export function developersPage(c: Ctx): { head: string; body: string } {
  const s = c.stats;
  const base = c.baseUrl ?? "https://<this-site>";
  const r = (p: string) => rel(c, p);
  const link = (p: string, label: string, what: string) => `<li><a class="link" href="${r(p)}">${esc(label)}</a><span>${esc(what)}</span></li>`;
  const body = `${siteTop(c, "developers")}
    <main class="wrap page" id="main" tabindex="-1">
      <header class="page-head">
        <h1 class="page-h">For developers</h1>
        <p class="page-lede">Verify it yourself, pull the data feeds, read the schema. No account and no trust in this website needed.</p>
      </header>
      ${section(
        "Verify it yourself",
        `<p class="section-lede">The ledger is a transparency log: every event is signed (DSSE, Ed25519), hashed into an RFC 6962 Merkle tree and sealed by a signed checkpoint. Three commands:</p>
        <ol class="steps-v">
          <li><h3>Re-derive everything</h3><p>One file, nothing to install but Node 20 or newer. It downloads the log, the signed checkpoint and the public key from this site, then checks every signature, the canonical form of every entry, every trust rule (no publication without confirmation and review), and that the root matches the checkpoint. An empty or missing log fails.${c.verifier ? " The verifier is plain JavaScript: read it before you run it." : ""}</p>${cmdline(verifyCommand(c), c.baseUrl ? "" : ' data-base-cmd=""')}</li>
          <li><h3>Keep today’s checkpoint</h3><p>The raw entries, the signed checkpoint and the public key are static files on this site. Save the checkpoint and pin the key.</p>${cmdline(`curl -sf ${base}/ledger/checkpoint -o saved-checkpoint && curl -sf ${base}/ledger/pub`, c.baseUrl ? "" : ' data-base-cmd=""')}</li>
          <li><h3>Prove history wasn’t rewritten</h3><p>Next time, check that the new log extends the checkpoint you saved — a consistency proof, not a promise.</p>${cmdline(verifyCommand(c, " --trusted saved-checkpoint"), c.baseUrl ? "" : ' data-base-cmd=""')}</li>
        </ol>
        <dl class="kv">${s.ledger.root ? `<dt>Signed root</dt><dd>${hash(s.ledger.root)}</dd>` : ""}<dt>Entries</dt><dd>${esc(s.ledger.size)}</dd></dl>`,
        undefined,
        "verify",
      )}
      ${section(
        "Data feeds & API",
        `<ul class="dev-links">
          ${c.baseUrl ? FEEDS.map((f) => link(`feeds/${f.name}.xml`, `feeds/${f.name}.xml`, `${f.title}, to follow in a feed reader (Atom)`) + link(`feeds/${f.name}.json`, `feeds/${f.name}.json`, `the same as JSON Feed`)).join("") : ""}
          ${link("feed.json", "feed.json", "every public case with its full record (JSON)")}
          ${link("feed.geojson", "feed.geojson", "published cases as GeoJSON")}
          ${link("api/ledger.json", "api/ledger.json", "every finding, public or not")}
          ${link("api/stats.json", "api/stats.json", "counts and false-positive rate per rule")}
          ${link("api/pulse.json", "api/pulse.json", "world pulse snapshot (when available)")}
          ${s.site.accountability ? link("api/flaring/scoreboard.json", "api/flaring/scoreboard.json", s.site.accountability === "places" ? "the flaring record: sites by country, nights lit, governments' listed pledges; no company is named" : "the flaring record: sites, operators per public record, commitments, responses") : ""}
          ${link("ledger/checkpoint", "ledger/checkpoint", "signed checkpoint")}
          ${link("ledger/pub", "ledger/pub", "ledger public key")}
          ${link("ledger/entries.jsonl", "ledger/entries.jsonl", "the full log")}
          ${link("schema/finding-event.v1.json", "schema/finding-event.v1.json", "event schema (JSON Schema)")}
          ${s.site.trust ? link("trust.html", "Trust policy", "what gets published, and why") : ""}
        </ul>`,
      )}
      ${section("Source code", `<p class="section-lede">Source code: coming.</p>`)}
      <p class="page-note">Every case page also carries its own inclusion proof, checked in your browser, under “Technical details”.</p>
    </main>
    ${siteFoot(c)}`;
  return { head: head(c, { title: `For developers · ${SITE.name}`, description: `Verify every ${SITE.name} case yourself: the signed ledger, three commands, data feeds, API and schema.` }), body };
}

/** BreadcrumbList from the landing down to this page; [] without a base URL (items must be absolute). */
const breadcrumbs = (c: Ctx, trail: [string, string][]): unknown[] =>
  c.baseUrl
    ? [{ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [[SITE.name, ""] as [string, string], ...trail].map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: abs(c, path) })) }]
    : [];

function datasetLd(c: Ctx, orgId: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "@id": `${abs(c, "watch/") ?? "watch/"}#dataset`,
    name: `${SITE.fullName} findings ledger`,
    description:
      `Every environmental finding ${SITE.name} has opened — candidates, confirmations, reviews, publications, replies and false positives — as signed in-toto/DSSE events in an RFC 6962 transparency log with a signed checkpoint.`,
    url: abs(c, "watch/") ?? undefined,
    creator: { "@id": orgId, "@type": "Organization", name: SITE.organization.name },
    ...(SITE.dataLicense ? { license: SITE.dataLicense } : {}),
    isAccessibleForFree: true,
    dateModified: c.stats.generatedAt,
    keywords: ["environmental monitoring", "deforestation", "wildfire", "methane", "gas flaring", "earth observation", "transparency log"],
    distribution: [
      { "@type": "DataDownload", encodingFormat: "application/json", contentUrl: abs(c, "feed.json") ?? "feed.json" },
      { "@type": "DataDownload", encodingFormat: "application/geo+json", contentUrl: abs(c, "feed.geojson") ?? "feed.geojson" },
      { "@type": "DataDownload", encodingFormat: "application/jsonl", contentUrl: abs(c, "ledger/entries.jsonl") ?? "ledger/entries.jsonl" },
    ],
  };
}

// ---- cases index ----------------------------------------------------------------------------------------------

export function watchIndexPage(c: Ctx, findings: Finding[]): { head: string; body: string } {
  const s = c.stats;
  const orgId = `${c.baseUrl ?? SITE.organization.url}#org`;
  const inGroup = (g: MapGroup) => findings.filter((f) => groupOf(f.status) === g).sort(bySeen);
  const nStand = inGroup("published").length;
  const LEDE: Record<MapGroup, string> = {
    published: "Checked, reviewed, and still standing.",
    withdrawn: "Published once, then taken back. They no longer stand; each one says why.",
    dropped: "Turned out wrong on a closer look, before anything was published.",
    expired: "No second check confirmed them in time, or they fell short of our current standard. Never published.",
    checking: "Seen once, waiting for a second check or a review. Not published.",
  };
  // What was published is listed openly; the rest is folded, never hidden.
  const groups = TALLY.map(([g, label]) => {
    const list = inGroup(g);
    if (!list.length) return "";
    const pub = g === "published" || g === "withdrawn";
    const rows = `<p class="group-lede">${esc(LEDE[g])}</p><ul class="rows">${list.map((f) => `<li${pub ? "" : ' class="is-unpublished"'}>${caseRow(f, `case/${f.findingId}/`)}</li>`).join("")}</ul>`;
    const h = `${esc(label)} <span class="section-n">${list.length.toLocaleString("en-US")}</span>`;
    return pub ? `<section class="case-group" id="${g}"><h2 class="group-h">${h}</h2>${rows}</section>` : `<details class="case-group" id="${g}"><summary><h2 class="group-h">${h}</h2></summary>${rows}</details>`;
  }).join("");
  const body = `${siteTop(c, "cases")}
    <main class="wrap page" id="main" tabindex="-1">
      <header class="page-head">
        <h1 class="page-h">Cases</h1>
        <p class="page-lede">Every case the watch has opened. The published ones come with their evidence, how each was checked, the review and a proof that nothing was changed later. The ones we did not publish stay here too, marked as what they are.</p>
        ${tallyHtml(s, "")}
        ${pauseNotice(findings, s)}
      </header>
      <section class="cases-map" aria-label="Where the cases are">${worldFigure([...inGroup("withdrawn"), ...inGroup("published")].filter(isPlace), "", rel(c, "earth.webp"))}</section>
      ${groups}
      ${nStand || s.byStatus.retracted ? "" : `<div class="empty"><h2 class="empty-title">Nothing published yet</h2><p class="empty-text">${findings.length ? `The ledger holds ${findings.length} finding${findings.length === 1 ? "" : "s"}; none has passed a second check and an independent review yet.` : "The sweep hasn’t opened a finding yet."}</p></div>`}
    </main>
    ${siteFoot(c)}`;
  return {
    head: head(c, {
      title: `Cases · ${SITE.name}`,
      description: `${nStand} published environmental case${nStand === 1 ? "" : "s"} — each with its evidence, how it was checked, an independent review by an AI model or a person, and a proof against a signed, append-only ledger.`,
      jsonld: [datasetLd(c, orgId), ...breadcrumbs(c, [["Cases", "watch/"]])],
    }),
    body,
  };
}

// ---- case page ---------------------------------------------------------------------------------------------------
//
// Top of the page is for anyone: headline, the plain write-up, a map, what we saw / what it might
// not be / what would change our mind, why it was (not) published, and how to reply. Everything
// technical — rule, ids, evidence methods, history, the proof — sits in a closed "Technical
// details" block at the bottom. Actor ids from the ledger (which can carry people's handles) are
// never rendered; they stay in the ledger files for verification only.

export interface CaseData {
  finding: Finding;
  events: FindingEvent[];
  inclusion: null | { index: number; leafHash: string; proof: string[]; size: number; root: string };
  /** Other cases this one points at or is pointed at by (filled by the export from `retracted.supersededBy`). */
  links?: { replacedBy?: { id: string; title: string; /** The replacement was itself withdrawn later. */ withdrawn?: boolean }; replaces?: { id: string; title: string }[] };
}

const MAIN_PATH = ["candidate", "confirmed", "published", "notified", "resolved"];
const NOT_PUBLIC: Record<string, string> = {
  candidate: "Not published yet: only one signal has seen this so far. We wait for a second, independent check before anything goes up.",
  confirmed: "Not published yet: a second check agreed, and it is now waiting for a reviewer.",
  expired: "Never published: no second check confirmed it in time, or it did not meet our current, stricter standard, so it was dropped — but it stays on this site.",
  false_positive: "Never published: on a closer look it turned out wrong. It stays on this site so mistakes are counted, not hidden.",
};
const CHANGE_MIND =
  "Newer satellite images that show no change, a correction from the data source, or a reply with evidence from the ground. If that happens, the case is marked “Turned out wrong” — in public — and it stays on this site.";
const NOT_SURE_DEFAULT =
  "Satellite signals can be wrong: clouds, smoke, the seasons and sensor glitches can all look like change. That is why a case needs a second, independent signal before it is published. The one exception is a yearly statistic from an official publisher, which is labelled as such and cites the publisher’s own release record.";

export const NEWS_NOTE = "News found by place and topic. It is context, not evidence: our checks don't use it.";

/** "In the news" — headline links only (no bodies, no images); "" when there is nothing. */
export function newsHtml(items: readonly NewsItem[] | undefined): string {
  const li = (items ?? [])
    .map((n) => {
      const href = safeUrl(n.url);
      if (!href || !n.title) return "";
      const when = n.seendate ? ` <span class="seen-when">(${esc(plainDate(n.seendate))})</span>` : "";
      return `<li><a class="link" href="${esc(href)}" rel="noopener nofollow">${esc(n.title)}</a> <span class="news-src">${esc(n.domain)}</span>${when}</li>`;
    })
    .filter(Boolean);
  return li.length ? section("In the news", `<ul class="plain-list news-list">${li.join("")}</ul><p class="section-lede">${esc(NEWS_NOTE)}</p>`) : "";
}

/** What kind of second check confirmed a case, in words — never "a separate source" when it was not one. */
const INDEPENDENCE: Record<string, string> = {
  sensor: "a different instrument",
  provider: "a different data provider",
  revisit: "the same source again, on a later date",
  method: "the same data, checked a second way",
  human: "a person",
  statistic: "no second measurement; the publisher's own release record",
};

/** The independence a reader is told: the label the confirmation carries, downgraded when the second signal is the first one's own source. */
function independenceOf(f: Finding): string | null {
  if (!f.confirmed) return null;
  const same = f.evidence.some((x) => x.source === f.confirmed!.signal.source);
  const label = f.confirmed.independence;
  return same && (label === "sensor" || label === "provider") ? "revisit" : label;
}

/** Rule versions whose cases are forecasts without an end date of their own: current only while new advisories keep arriving. */
const FORECAST_RULES = new Set(["weather_extreme@1.0"]);
const FORECAST_STALE_MS = 2 * 86_400_000;

/** A sentence saying a time-limited case is over, or "" while it is current (or not time-limited). */
function expiredNote(f: Finding, a: Account, now: string): string {
  if (a.validUntil) return a.validUntil < now ? `This was a time-limited observation. It was valid until ${plainDay(a.validUntil)} and has expired; it is kept as a record.` : "";
  if (!FORECAST_RULES.has(`${f.rule.name}@${f.rule.version}`)) return "";
  const last = [...a.evidence, ...a.since].map((x) => x.datetime).sort().pop();
  return last && Date.parse(now) - Date.parse(last) > FORECAST_STALE_MS ? `This was a forecast. The last advisory on record is dated ${plainDay(last)}; the forecast has expired and is kept as a record.` : "";
}

/** "26 Sep 2026" — or just "2022" when the latest observation is a yearly value. */
function asOfWords(a: Account): string | null {
  if (!a.asOf) return null;
  const year = Number(a.asOf.slice(0, 4));
  const yearly = a.asOf.endsWith("-01-01T00:00:00Z") && [...a.evidence, ...(a.signal ? [a.signal] : [])].some((x) => x.datetime === a.asOf && x.values?.year === year);
  return yearly ? `${year} (the latest yearly value)` : plainDay(a.asOf);
}

/** The date of one observation: a day, or just the year for a yearly value. */
const obsDay = (x: Evidence) => (x.datetime.endsWith("-01-01T00:00:00Z") && x.values?.year === Number(x.datetime.slice(0, 4)) ? x.datetime.slice(0, 4) : plainDay(x.datetime));

/** One row of "What we saw" / "Since then": a kind of reading, said once. */
function seenRow(g: EvidenceGroup, seen: Explained, which: "first" | "latest", label?: string): string {
  const x = which === "first" ? g.first : g.latest;
  const href = safeUrl(x.href);
  const more =
    g.count > 1
      ? which === "first"
        ? ` — and ${g.count - 1} more reading${g.count === 2 ? "" : "s"} of the same kind, up to ${plainDay(g.to)}`
        : ` — the latest of ${g.count} readings of the same kind, ${plainDay(g.from)} to ${plainDay(g.to)}`
      : "";
  return `<li><b>${esc(label ?? sourceName(x.source))}</b>${x.summary ? ` — ${esc(explain(plainSummary(x.summary), seen))}` : ""} <span class="seen-when">(${esc(obsDay(x))})</span>${esc(more)}${href ? ` <a class="link" href="${esc(href)}" rel="noopener nofollow">See the source ↗</a>` : ""}</li>`;
}

export function casePage(c: Ctx, d: CaseData, wall: { replies?: ShownReply[]; replyEndpoint?: string | null; news?: readonly NewsItem[] } = {}): { head: string; body: string } {
  const f = d.finding;
  const s = c.stats;
  const isPublic = PUBLIC_STATUSES.includes(f.status);
  const pubEv = d.events.find((e) => e.kind === "status_changed" && e.to === "published");
  /** Why a published case was closed: for a forecast, what actually happened. */
  const closed = f.status === "resolved" ? d.events.find((e) => e.kind === "status_changed" && e.to === "resolved") : undefined;
  const published = pubEv?.at;
  const where = f.aoi?.name ? plainPlace(f.aoi.name) : f.aoi?.id;
  const [w, so, e, n] = f.bbox;
  // The reviewed account: the last text an independent review approved, the evidence it was
  // written from, and its date. Later evidence is shown apart ("Since then"), never mixed in.
  const acct = accountOf(d.events);
  const shown = acct.narration ?? f.narration;
  const nar = shown ? parseNarration(shown.text) : null;
  const title = plainHeadline(nar?.headline ?? plainCounts(f.title), f.aoi?.name);
  const seen: Explained = new Set();
  const headTerms = termsIn(title, seen);
  const asOf = asOfWords(acct);
  const indep = independenceOf(f);

  // What we saw: size and value in words, then each kind of reading once, by its source's plain name.
  const account = { evidence: acct.evidence.length ? acct.evidence : f.evidence, signal: acct.narration ? acct.signal : (f.confirmed?.signal ?? null) };
  const ha = areaHaOf(f, [...account.evidence, ...(account.signal ? [account.signal] : [])]);
  const lv = livingValueOf(f);
  const seenList = [
    ...(ha !== null ? [`<li><b>Area:</b> ${esc(plainArea(ha))}</li>`] : []),
    ...(lv !== null ? [`<li><b>Nature’s work at stake:</b> about ${esc(fmtUsd(lv))} a year (a rough estimate of what this land does for people — clean water, carbon, food).</li>`] : []),
    ...collapseEvidence(account.evidence).map((g) => seenRow(g, seen, "first")),
    ...(account.signal ? [seenRow({ first: account.signal, latest: account.signal, count: 1, from: account.signal.datetime, to: account.signal.datetime }, seen, "first", indep === "statistic" ? `Release record: ${sourceName(account.signal.source)}` : `Second check (${INDEPENDENCE[indep ?? ""] ?? "a second signal"}): ${sourceName(account.signal.source)}`)] : []),
  ];
  const sinceGroups = acct.narration ? collapseEvidence(acct.since) : [];
  const sinceLast = acct.since.map((x) => x.datetime).sort().pop();
  const sinceHtml = sinceGroups.length
    ? section(
        "Since then",
        `<p class="section-lede">${esc(`${acct.since.length} later reading${acct.since.length === 1 ? "" : "s"} arrived after the account above was written${sinceLast ? `, the latest dated ${plainDay(sinceLast)}` : ""}. They are listed as recorded. They are not part of the reviewed text, and nobody has reviewed them.`)}</p><ul class="plain-list">${sinceGroups.map((g) => seenRow(g, seen, "latest")).join("")}</ul>`,
        acct.since.length,
        "since",
      )
    : "";
  // One list of caveats: the text's own, then the rule's blind spots, repeats dropped.
  // Older indicator_threshold entries carry every indicator's blind spots; show only this case's.
  const spots = f.rule.name === "indicator_threshold" ? indicatorBlindSpots(f.blindSpots ?? [], indicatorOf(f)) : (f.blindSpots ?? []);
  const doubts = mergeCaveats(nar?.caveats ?? [], spots).map((x) => explain(plainText(x), seen));
  const replies = rightOfReplyHtml(f);

  // Banners, most important first: withdrawn / replaced, a correction, a forecast that is over.
  const link = (x: { id: string; title: string }) => `<a class="link" href="../${esc(x.id)}/">${esc(x.title)}</a>`;
  const banners: string[] = [];
  if (f.retracted) {
    const by = d.links?.replacedBy;
    banners.push(
      `<p class="banner banner--withdrawn"><b>${f.retracted.supersededBy ? "Replaced" : "Withdrawn"} on ${time(f.retracted.at, plainDay(f.retracted.at))}.</b> ${esc(plainText(f.retracted.reason))}${by ? (by.withdrawn ? ` The case that replaced it has since been withdrawn too: ${link(by)}.` : ` Read instead: ${link(by)}.`) : ""} What was published is kept below as a record. It no longer stands.</p>`,
    );
  }
  for (const old of d.links?.replaces ?? []) banners.push(`<p class="banner banner--muted">This case ${f.retracted ? "had replaced" : "replaces"} an earlier one, which was withdrawn: ${link(old)}.</p>`);
  if (acct.pending && !f.retracted) {
    banners.push(
      `<p class="banner banner--muted"><b>Correction pending since ${time(acct.pending.at, plainDay(acct.pending.at))}.</b> ${esc(plainText(acct.pending.reason))} The text below is the last version that passed review. ${acct.pending.rewritten ? "A rewritten text is waiting for an independent review and will replace it once approved." : "A rewritten text will follow."}</p>`,
    );
  } else if (acct.corrected && !f.retracted) {
    banners.push(`<p class="banner banner--muted"><b>Corrected on ${time(acct.corrected.at, plainDay(acct.corrected.at))}.</b> ${esc(plainText(acct.corrected.reason))} The text below is the corrected version${acct.reviewedAt ? `, reviewed on ${plainDay(acct.reviewedAt)}` : ""}.</p>`);
  }
  // A wrong closure that was undone: both dates and the reason, plainly, for as long as the case exists.
  if (f.reinstated) {
    banners.push(`<p class="banner banner--muted"><b>Closed by mistake on ${time(f.reinstated.closedAt, plainDay(f.reinstated.closedAt))}, reinstated on ${time(f.reinstated.at, plainDay(f.reinstated.at))}:</b> ${esc(plainText(f.reinstated.reason))} The entries that closed it stay in the ledger.</p>`);
  }
  const outcome = closed?.kind === "status_changed" && closed.reason ? `Closed on ${plainDay(closed.at)}. ${plainText(closed.reason)}` : "";
  const over = outcome || expiredNote(f, acct, s.generatedAt);
  if (over && !f.retracted) banners.push(`<p class="banner banner--muted">${esc(over)}</p>`);
  // A case a reviewer closed (a recheck, a correction) says so in the reviewer's words; the stock sentence would be wrong for it.
  const closedBy = isPublic ? undefined : [...d.events].reverse().find((e) => e.kind === "status_changed" && e.to === f.status && e.actor.startsWith("reviewer:") && e.reason);
  const notPublic = closedBy?.kind === "status_changed" ? `Never published: dropped on ${plainDay(closedBy.at)}. ${plainText(closedBy.reason ?? "")} It stays on this site.` : !isPublic ? whySentence(f, undefined) : "";
  if (notPublic) banners.push(`<p class="banner banner--muted">${esc(notPublic)}</p>`);
  const dated = asOf ? ` It describes the situation as of ${asOf}.${sinceGroups.length ? " Readings that arrived later are listed under “Since then” and are not part of this text." : ""}` : "";

  // Technical details (collapsed).
  const part = f.aoi?.name ? tilePart(f.aoi.name) : null;
  const facts: [string, string][] = [
    ["Rule", `${f.rule.name} v${f.rule.version}`],
    ["Tier", `T${f.tier}`],
    ...(f.aoi?.tags?.length ? ([["Tags", f.aoi.tags.join(", ")]] as [string, string][]) : []),
    ["Confirmed", indep === "statistic" ? `Published statistic — ${INDEPENDENCE.statistic}` : f.confirmed ? `Yes — by ${INDEPENDENCE[indep ?? ""] ?? indep}, ${plainDay(f.confirmed.at)}` : "Not yet — single signal"],
    ...(f.attribution ? ([["Subject", `${f.attribution.subject.kind}: ${f.attribution.subject.name}`]] as [string, string][]) : []),
    ...(f.attribution?.party ? ([["Party", `${f.attribution.party.name} (via ${f.attribution.party.registry.name}; ${f.attribution.reviewers.length} reviewers)`]] as [string, string][]) : []),
    ["Rule FP rate", formatRate(s.falsePositiveRate.byRule[f.rule.name])],
    ["Location", `${fmtLat((so + n) / 2)} ${fmtLon((w + e) / 2)}${part ? ` — ${part} of the watched area` : ""}`],
    ["Observed", plainDay(f.observedAt)],
    ["Opened", `${plainDay(f.createdAt)} by ${plainActor(f.createdBy)}`],
  ];
  const techGroups = collapseEvidence(account.evidence);
  const ev = [...techGroups.map((g) => evidenceHtml(g.first, false, g.count)), ...(account.signal ? [evidenceHtml(account.signal, true, 1, indep === "statistic" ? "Release record" : "Second check")] : [])];
  const evSince = sinceGroups.map((g) => evidenceHtml(g.latest, false, g.count));
  const ctxHtml = contextHtml(f, doubts);
  const hist = [...f.history].reverse().map((h) => tl(h.at, `${words(h.kind)} → ${words(h.status)}`, plainActor(h.actor))).join("");
  const badge = `<span class="status-badge"><span class="key key--${groupOf(f.status)}"></span>${esc(statusWord(f))}</span>`;

  // The page stands on its own: it needs neither the map nor a script to be read. The picture of the
  // place comes first (beside the text on a wide screen), and one link opens the case on the live map.
  const body = `${siteTop(c, "cases")}
    <main class="wrap case-layout" id="main" tabindex="-1">
      <nav class="crumbs" aria-label="Breadcrumb"><a class="link" href="../../">All cases</a><a class="link needs-js" href="../../../#case=${esc(f.findingId)}">See it on the live map</a></nav>
      <div class="case-map">${heroHtml(f)}</div>
      <article class="case" itemscope itemtype="https://schema.org/Report" data-case="${esc(f.findingId)}">
        <header class="case-head">
          <div class="case-top">${badge}</div>
          <h1 class="case-h" itemprop="headline">${esc(title)}</h1>
          <p class="case-sub">${[where ? esc(where) : "", asOf ? `<span class="as-of">Situation as of ${esc(asOf)}</span>` : `seen ${time(f.observedAt, plainDay(f.observedAt))}`, published ? `published ${time(published, plainDay(published))}` : ""].filter(Boolean).join(" · ")}</p>
          ${headTerms.length ? `<p class="case-sub case-terms">${esc(`In the headline — ${headTerms.join("; ")}.`)}</p>` : ""}
        </header>
        ${banners.join("\n        ")}
        ${glanceHtml(f, account.evidence, indep, published)}
        ${actionsHtml(c, f, title, published)}
        ${nar ? `<div class="case-summary narrative${f.retracted ? " narrative--withdrawn" : ""}" itemprop="articleBody">${renderMarkdown(explain(plainText(nar.body), seen), 1)}<p class="disclosure">${esc(writtenBy({ narration: shown }))}${esc(dated)}</p></div>` : `<p class="case-summary" itemprop="abstract">${esc(explain(plainSummary(f.summary), seen))}</p>`}
        ${dayFigure(f)}
        ${section("What we saw", `${asOf ? `<p class="section-lede">${esc(`What the account above was written from, as of ${asOf}.`)}</p>` : ""}<ul class="plain-list">${seenList.join("")}</ul>`)}
        ${sinceHtml}
        ${newsHtml(wall.news)}
        ${section("How it came about", timelineHtml(f, indep))}
        ${section("What it might not be", doubts.length ? `<ul class="plain-list">${doubts.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : `<p class="section-lede">${esc(NOT_SURE_DEFAULT)}</p>`)}
        ${section("What would change our mind", `<p class="section-lede">${esc(CHANGE_MIND)}</p>`)}
        ${section(isPublic ? "Why this was published" : "Why this is not published", `<p class="section-lede">${esc(notPublic || whySentence(f, pubEv, account.evidence))}</p>`)}
        ${section("Replies", `${replies}${replyWallHtml(f.findingId, wall.replies ?? [], wall.replyEndpoint ?? null)}<p class="case-id">Ledger id <code>${esc(f.findingId)}</code>${copyBtn(f.findingId)}</p>`, wall.replies?.length || undefined, "challenge")}
        <details class="tech" id="technical">
          <summary class="tech-sum">Technical details <span>rule, evidence ids, history, proof</span></summary>
          <dl class="kv kv--case">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd${k === "Rule FP rate" ? ` title="${esc(s.falsePositiveRate.definition)}"` : ""}>${esc(v)}</dd>`).join("")}</dl>
          ${stepperHtml(f)}
          ${section(acct.narration ? "Evidence the account rests on" : "Evidence", ev.join(""), account.evidence.length + (account.signal ? 1 : 0))}
          ${evSince.length ? section("Evidence since then (not reviewed)", evSince.join(""), acct.since.length) : ""}
          ${ctxHtml ? section("Context", ctxHtml) : ""}
          ${section("Publication gates", whyHtml(f, pubEv))}
          ${section("History", `<ol class="tl">${hist}</ol>`, f.history.length)}
          ${section("Verify", verifyHtml(c, d), undefined, "verify")}
        </details>
      </article>
    </main>
    ${siteFoot(c)}`;

  const orgId = `${c.baseUrl ?? SITE.organization.url}#org`;
  const geo = f.geometry.type === "Point"
    ? { "@type": "GeoCoordinates", latitude: f.geometry.coordinates[1], longitude: f.geometry.coordinates[0] }
    : { "@type": "GeoShape", box: `${so} ${w} ${n} ${e}` };
  const report = {
    "@context": "https://schema.org",
    "@type": "Report",
    headline: clip(title, 110),
    description: plainSummary(f.summary),
    url: abs(c, c.path) ?? undefined,
    image: caseImage(f, 1200, 630).url,
    datePublished: published ?? f.createdAt,
    dateCreated: f.createdAt,
    dateModified: f.updatedAt,
    author: { "@type": "Organization", "@id": orgId, name: SITE.organization.name, url: SITE.organization.url },
    publisher: { "@type": "Organization", "@id": orgId, name: SITE.organization.name, url: SITE.organization.url },
    about: { "@type": "Place", name: where ?? `${fmtLat((so + n) / 2)} ${fmtLon((w + e) / 2)}`, geo },
    keywords: [f.rule.name, ...(f.aoi?.tags ?? [])].join(", "),
    isBasedOn: [...new Set([...account.evidence, ...(account.signal ? [account.signal] : [])].map((x) => safeUrl(x.href)).filter(Boolean))],
    isPartOf: { "@id": `${abs(c, "watch/") ?? "watch/"}#dataset` },
    creativeWorkStatus: f.retracted ? "Withdrawn" : isPublic ? "Published" : "Draft",
    ...(f.retracted ? { correction: { "@type": "CorrectionComment", text: plainText(f.retracted.reason), datePublished: f.retracted.at } } : {}),
  };
  return {
    head: head(c, {
      // A withdrawn case stays findable, but says so wherever its title travels: search results, link previews.
      title: `${f.retracted ? `${f.retracted.supersededBy ? "Replaced" : "Withdrawn"}: ` : ""}${title} · ${SITE.name}`,
      description: f.retracted ? `${f.retracted.supersededBy ? "Replaced" : "Withdrawn"} on ${plainDay(f.retracted.at)}: ${plainText(f.retracted.reason)}` : plainSummary(f.summary),
      image: caseImage(f, 1200, 630).url,
      type: "article",
      noindex: !isPublic,
      publishedTime: published,
      modifiedTime: f.updatedAt,
      jsonld: [report, ...breadcrumbs(c, [["Cases", "watch/"], [clip(title, 110), c.path]])],
    }),
    body,
  };
}

// ---- a case at a glance ------------------------------------------------------------------------------------
// The numbers a reader wants first, taken from the reading the account was written from (never from
// the prose, never computed here). Only values whose meaning is fixed by their rule are listed: an
// unknown key is left to "What we saw" and the technical details. [rule, key, what the number counts].
const KEY_NUMBERS: readonly [rule: string, key: string, label: string][] = [
  ["fires_in_protected", "detections", "strong heat detections"],
  ["fires_in_protected", "maxFrp", "megawatts, the strongest"],
  ["flaring", "maxNights", "nights lit, the steadiest source"],
  ["flaring", "persistentClusters", "persistent heat sources"],
  ["flaring", "maxFrp", "megawatts at peak"],
  ["flaring_stopped", "stopped_sites", "registered flares gone dark"],
  ["flaring_stopped", "windowDays", "nights without a detection"],
  ["forest_loss", "alerts", "loss alerts"],
  ["methane_anomaly", "deltaPpb", "ppb above its own baseline"],
  ["mpa_fishing", "hours", "hours of apparent fishing"],
  ["mpa_fishing", "flagStates", "flag states"],
  ["indicator_threshold", "extent_mkm2", "million km² of sea ice"],
  ["indicator_threshold", "anomaly_mkm2", "million km² against the average"],
  ["indicator_threshold", "anomaly_c", "°C above normal"],
  ["indicator_threshold", "pm25_mean_ugm3", "µg/m³ of fine dust, mean"],
  ["indicator_threshold", "times_guideline", "times the WHO guideline"],
  ["indicator_threshold", "days_over", "days over the threshold"],
  ["weather_extreme", "tmaxC", "°C, the day’s high"],
  ["weather_extreme", "anomalyC", "°C above normal"],
  ["weather_extreme", "runDays", "days in a row"],
  ["weather_extreme", "maxWindKt", "knots of wind"],
];
const keyFmt = (v: number) => (Number.isInteger(v) ? v.toLocaleString("en-US") : String(Number(v.toPrecision(3)))).replace("-", "−");

/** Up to four key numbers of a case, each straight from its first reading or its baseline. Pure. */
export function keyNumbers(f: Finding, evidence: readonly Evidence[]): { value: string; label: string }[] {
  const first = evidence[0];
  const out: { value: string; label: string }[] = [];
  const ha = areaHaOf(f, [...evidence]);
  if (ha !== null) out.push({ value: ha >= 10 ? Math.round(ha).toLocaleString("en-US") : String(Number(ha.toFixed(1))), label: "hectares" });
  for (const [rule, key, label] of KEY_NUMBERS) {
    const v = rule === f.rule.name ? first?.values?.[key] : undefined;
    if (typeof v === "number" && Number.isFinite(v)) out.push({ value: keyFmt(v), label });
  }
  const b = f.context?.baseline;
  if (b && typeof b.ratio === "number" && b.ratio > 0 && typeof b.ringKm === "number") out.push({ value: `${keyFmt(b.ratio)}×`, label: `the rate in the ${b.ringKm} km around it` });
  return out.slice(0, 4);
}

/** How sure, in one sentence that never says more than the record does. */
function howSure(f: Finding, indep: string | null): string {
  if (f.retracted) return "Withdrawn. This case no longer stands.";
  if (indep === "statistic") return "A published statistic. No second measurement: it rests on the publisher’s own release.";
  if (f.confirmed) return `Seen twice. The second check (${plainDay(f.confirmed.at)}) was ${INDEPENDENCE[indep ?? ""] ?? "a second signal"}.`;
  return f.status === "false_positive" ? "Closed as a false alarm." : "One signal only. No second check has confirmed it.";
}

/** Where, when, how sure, and the key numbers: readable in five seconds, before any prose. */
function glanceHtml(f: Finding, evidence: readonly Evidence[], indep: string | null, published: string | undefined): string {
  const [w, so, e, n] = f.bbox;
  const wide = e - w > 300;
  const where = f.aoi?.name ? plainPlace(f.aoi.name) : null;
  const facts: [string, string][] = [
    ["Where", `${where ? esc(where) : ""}${wide ? (where ? "" : "The whole planet") : `${where ? " " : ""}<span class="glance-geo">${esc(`${fmtLat((so + n) / 2)} ${fmtLon((w + e) / 2)}`)}</span>`}`],
    ["Seen", time(f.observedAt, plainDay(f.observedAt))],
    ["How sure", esc(howSure(f, indep))],
    ["Status", `${esc(statusWord(f))}${published && PUBLIC_STATUSES.includes(f.status) && !f.retracted ? ` since ${time(published, plainDay(published))}` : ""}`],
  ];
  const nums = keyNumbers(f, evidence);
  const first = evidence[0];
  return `<section class="glance" aria-label="At a glance">
          <dl class="glance-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
          ${nums.length ? `<ul class="keynums">${nums.map((x) => `<li><b>${esc(x.value)}</b> <span>${esc(x.label)}</span></li>`).join("")}</ul>${first ? `<p class="keynums-src">${esc(`As first measured: ${sourceName(first.source)}, ${obsDay(first)}.`)}</p>` : ""}` : ""}
        </section>`;
}

/** The case's life as dated steps in plain words, from its own history. Later readings fold into one line. */
function timelineHtml(f: Finding, indep: string | null): string {
  const rows: { at: string; what: string }[] = [{ at: f.observedAt, what: "The satellite data this case rests on is dated to this day." }];
  let later = 0;
  let laterAt = "";
  for (const h of f.history) {
    const who = h.actor.startsWith("model:") ? "AI" : h.actor.startsWith("template") ? "a fixed template" : h.actor.startsWith("reviewer:") ? "a reviewer" : "a rule";
    if (h.kind === "evidence_added") {
      later++;
      laterAt = h.at;
      continue;
    }
    const what =
      h.kind === "created" ? "Signal picked up by a rule. Not yet checked."
      : h.kind === "confirmed" ? (indep === "statistic" ? "Release record found for the statistic." : `Second check passed: ${INDEPENDENCE[indep ?? ""] ?? "a second signal"}.`)
      : h.kind === "narrated" ? `Account written by ${who}.`
      : h.kind === "reviewed" ? "Account checked by a separate reviewer."
      : h.kind === "retracted" ? "Withdrawn."
      : h.kind === "status_changed" ? (h.status === "published" ? "Published." : h.status === "false_positive" ? "Closed as a false alarm." : h.status === "expired" ? (who === "a reviewer" ? "Dropped by a reviewer. The reason is at the top of this page." : "Closed without being published.") : h.status === "resolved" ? "Closed: the event is over." : `Status: ${words(h.status)}.`)
      : (h.kind as string) === "reinstated" ? "Reinstated after a closure by mistake."
      : "";
    if (what) rows.push({ at: h.at, what });
  }
  if (later) rows.push({ at: laterAt, what: `${later} later reading${later === 1 ? "" : "s"} recorded, the latest on this day. Not part of the reviewed account.` });
  rows.sort((a, b) => a.at.localeCompare(b.at));
  return `<ol class="when">${rows.map((r) => `<li>${time(r.at, plainDay(r.at))}<span>${esc(r.what)}</span></li>`).join("")}</ol>`;
}

/**
 * The day's own satellite picture for cases a daily picture can show: NASA's VIIRS true colour with that
 * day's heat detections for fire and flaring cases, the clouds for a storm. Dated and credited in its
 * caption; other kinds of case (a 90-day forest total, a gas reading, an index) get no such picture,
 * because none would show them.
 */
export function dayImage(f: Finding, width = 800, height = 450): { url: string; day: string; caption: string; alt: string } | null {
  const fire = f.rule.name === "fires_in_protected" || f.rule.name === "extreme_fire" || f.rule.name === "flaring";
  const storm = f.rule.name === "weather_extreme" && f.evidence[0]?.values?.hazardCode === 2;
  const day = f.observedAt.slice(0, 10);
  if ((!fire && !storm) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "2018-01-05") return null; // NOAA-20 imagery starts in January 2018
  const [w, s, e, n] = f.bbox;
  const k = width / height;
  const cy = (s + n) / 2;
  const stretch = Math.cos((Math.min(80, Math.abs(cy)) * Math.PI) / 180);
  const spanLat = Math.min(60, Math.max(storm ? 12 : 2.4, (n - s) * 1.8, ((e - w) * 1.8 * stretch) / k));
  const spanLon = Math.min(360, (spanLat * k) / stretch);
  const S = Math.min(90 - spanLat, Math.max(-90, cy - spanLat / 2));
  const W = Math.min(180 - spanLon, Math.max(-180, (w + e) / 2 - spanLon / 2));
  const layers = `VIIRS_NOAA20_CorrectedReflectance_TrueColor${fire ? ",VIIRS_NOAA20_Thermal_Anomalies_375m_All" : ""}`;
  const where = f.aoi?.name ? plainPlace(f.aoi.name) : "the area";
  return {
    url: `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=${layers}&STYLES=&SRS=EPSG:4326&BBOX=${[W, S, W + spanLon, S + spanLat].map((v) => v.toFixed(4)).join(",")}&WIDTH=${width}&HEIGHT=${height}&FORMAT=image/jpeg&TIME=${day}`,
    day,
    alt: `Satellite picture of ${where} on ${plainDay(day)}`,
    caption: fire
      ? `${plainDay(day)}, as the satellite saw it: true colour, with every place it measured strong heat that day in red (NASA VIIRS on NOAA-20, via GIBS). Cloud and smoke can hide the ground. A red dot is a heat detection; it does not say what burned or why.`
      : `${plainDay(day)}, as the satellite saw it: true colour (NASA VIIRS on NOAA-20, via GIBS). The picture is of one daytime pass; the storm moved on after it.`,
  };
}
const dayFigure = (f: Finding) => {
  const d = dayImage(f);
  return d ? `<figure class="case-day"><img src="${esc(d.url)}" width="800" height="450" alt="${esc(d.alt)}" loading="lazy" decoding="async" /><figcaption>${esc(d.caption)}</figcaption></figure>` : "";
};

/** Use this case: check it, take its data, quote it, pass it on. The quote says so first if the case was withdrawn. */
function actionsHtml(c: Ctx, f: Finding, title: string, published: string | undefined): string {
  const url = abs(c, c.path);
  const state = f.retracted ? `WITHDRAWN on ${plainDay(f.retracted.at)}. ` : "";
  const cite = `${state}${SITE.name}: “${title}”. Seen ${plainDay(f.observedAt)}${published && !f.retracted ? `, published ${plainDay(published)}` : `, status: ${statusWord(f).toLowerCase()}`}. Ledger id ${f.findingId}.${url ? ` ${url}` : ""}`;
  const copy = (label: string, value: string) => `<button class="btn" type="button" data-copy="${esc(value)}" data-label="${esc(label)}" hidden>${esc(label)}</button>`;
  return `<nav class="case-actions" aria-label="Use this case"><a class="btn" href="#verify" data-open="technical">Check the proof</a><a class="btn" href="../../../api/ledger/${esc(f.findingId)}.json">Get the data</a>${copy("Copy citation", cite)}${url ? copy("Copy link", url) : ""}</nav>`;
}

/** "Why this was published", in one plain sentence — saying what kind of second check it really was. */
function whySentence(f: Finding, pub: FindingEvent | undefined, evidence: readonly Evidence[] = f.evidence): string {
  if (f.status === "retracted") return "It was published, then withdrawn. The reason is at the top of this page.";
  if (!PUBLIC_STATUSES.includes(f.status)) return NOT_PUBLIC[f.status] ?? `Not published: ${PLAIN_STATUS[f.status] ?? words(f.status)}.`;
  const first = [...new Set(evidence.map((x) => sourceName(x.source)))].join(" and ");
  const second = f.confirmed ? sourceName(f.confirmed.signal.source) : null;
  const gates = pub && pub.kind === "status_changed" ? (pub as unknown as { gates?: { reviewedBy?: unknown } }).gates : undefined;
  const reviewers = Math.max(new Set(f.reviews.filter((r) => r.decision === "approve").map((r) => r.actor)).size, Array.isArray(gates?.reviewedBy) ? gates.reviewedBy.length : 0);
  const checked = `${reviewers <= 1 ? "a reviewer" : `${reviewers} reviewers`} checked the evidence before it went up.`;
  switch (independenceOf(f)) {
    case "provider":
      return `A different data provider agreed with the first signal — ${first}, then ${second} — and ${checked}`;
    case "sensor":
      return `A different instrument agreed with the first signal — ${first}, then ${second} — and ${checked}`;
    case "revisit":
      return `The same source showed it again on a later date (${second}). That is a repeat observation, not a second, separate source. Then ${checked}`;
    case "method":
      return `The same data was checked a second way (${second}). That is a cross-check, not a second, separate source. Then ${checked}`;
    case "statistic":
      return `This is a published statistic, not something our rules detected (${first}). The check behind it is the source's own release record, not a second measurement. Then ${checked}`;
    case "human":
      return `A person confirmed the first signal (${first}), and ${checked}`;
    default:
      return `One signal (${first}) was seen, and ${checked}`;
  }
}

/**
 * A satellite picture around the case: the cloud-free Sentinel-2 mosaic (10 m) where the case is a
 * place, NASA's Blue Marble where it is a wide region. Fires stay coarse on purpose (map-data.ts).
 */
function caseImage(f: Finding, width: number, height: number): { url: string; box: [number, number, number, number]; credit: string } {
  const [w, s, e, n] = f.bbox;
  const k = width / height;
  const cx = (w + e) / 2;
  const cy = (s + n) / 2;
  const stretch = Math.cos((Math.min(80, Math.abs(cy)) * Math.PI) / 180); // a degree of longitude is shorter away from the equator
  const least = f.rule.name === "fires_in_protected" || f.rule.name === "extreme_fire" ? 2.4 : 0.3;
  const spanLat = Math.min(180, 360 / k, Math.max(least, (n - s) * 1.8, ((e - w) * 1.8 * stretch) / k));
  const spanLon = Math.min(360, (spanLat * k) / stretch);
  const S = Math.min(90 - spanLat, Math.max(-90, cy - spanLat / 2));
  const W = Math.min(180 - spanLon, Math.max(-180, cx - spanLon / 2));
  const box: [number, number, number, number] = [W, S, W + spanLon, S + spanLat];
  const sharp = spanLat <= 8 && least < 1;
  const [base, layer, credit] = sharp
    ? ["https://tiles.maps.eox.at/wms", "s2cloudless-2025", "Cloud-free Sentinel-2 mosaic 2025, EOX"]
    : ["https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi", "BlueMarble_NextGeneration", "NASA Blue Marble"];
  return { url: `${base}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=${layer}&STYLES=&SRS=EPSG:4326&BBOX=${box.map((v) => v.toFixed(4)).join(",")}&WIDTH=${width}&HEIGHT=${height}&FORMAT=image/jpeg`, box, credit };
}

function heroHtml(f: Finding): string {
  const { url, box: [W, S, E, N], credit } = caseImage(f, 800, 450);
  const px = (lon: number, lat: number) => `${(((lon - W) / (E - W)) * 800).toFixed(1)},${(((N - lat) / (N - S)) * 450).toFixed(1)}`;
  let shapes = "";
  const g = f.geometry;
  const rings = g.type === "Polygon" ? g.coordinates : g.type === "MultiPolygon" ? g.coordinates.flat() : [];
  for (const ring of rings) shapes += `<polygon points="${ring.map((p) => px(p[0]!, p[1]!)).join(" ")}"/>`;
  if (g.type === "Point") {
    const [x, y] = px(g.coordinates[0]!, g.coordinates[1]!).split(",");
    shapes += `<circle cx="${x}" cy="${y}" r="18"/><circle cx="${x}" cy="${y}" r="5"/>`;
  }
  const where = f.aoi?.name ?? "the finding";
  return `<figure class="case-hero"><img class="case-hero-img" src="${esc(url)}" width="800" height="450" alt="${esc(`Cloud-free satellite view around ${where}, with the finding area outlined`)}" decoding="async" fetchpriority="high" /><svg class="case-hero-geom${f.retracted ? " case-hero-geom--withdrawn" : ""}" viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${shapes}</svg><figcaption class="case-hero-cap"><span>${esc(`${fmtLat((S + N) / 2)} ${fmtLon((W + E) / 2)}`)}</span><span>${esc(credit)}. Not an image of the event; the outline is the area of the case.</span></figcaption></figure>`;
}

function stepperHtml(f: Finding): string {
  const taken: string[] = [];
  for (const h of f.history) if (taken[taken.length - 1] !== h.status) taken.push(h.status);
  if (taken[taken.length - 1] !== f.status) taken.push(f.status);
  let future: string[] = [];
  if (!TERMINAL_STATUSES.includes(f.status)) {
    const i = MAIN_PATH.indexOf(f.status);
    future = i >= 0 ? MAIN_PATH.slice(i + 1) : ["resolved"];
    if (f.tier < 3) future = future.filter((x) => x !== "notified");
  }
  const li = (st: string, state: string) =>
    `<li class="step step--${state}"${state === "current" ? ' aria-current="step"' : ""}><span class="step-dot"></span><span class="step-label">${esc(words(st))}</span></li>`;
  return `<ol class="steps" aria-label="Case lifecycle">${taken.map((st, i) => li(st, i === taken.length - 1 ? "current" : "done")).join("")}${future.map((st) => li(st, "future")).join("")}</ol>`;
}

function evidenceHtml(e: Evidence, confirming: boolean, count: number, role = "Second check"): string {
  const vals = e.values && Object.keys(e.values).length
    ? `<div class="chips">${Object.entries(e.values).map(([k, v]) => `<span class="chip chip--num"><span class="chip-k">${esc(humanKey(k))}</span> ${esc(plainNumber(v))}</span>`).join("")}</div>`
    : "";
  const href = safeUrl(e.href);
  const similar = count > 1 ? `<span class="evidence-flag">${esc(`1 of ${count} readings of this kind — all are in the case JSON`)}</span>` : "";
  const asked = e.asOf ? ` · source asked ${esc(plainDay(e.asOf))}` : "";
  return `<div class="evidence${confirming ? " evidence--confirm" : ""}"><div class="evidence-top"><span class="evidence-kind">${esc(e.kind)}</span><span class="evidence-src">${esc(e.source)}</span>${confirming ? `<span class="evidence-flag">${role}</span>` : ""}${similar}</div>${e.summary ? `<p class="evidence-sum">${esc(plainSummary(e.summary))}</p>` : ""}${vals}<div class="evidence-meta">${time(e.datetime, plainDay(e.datetime))}${asked} · ${esc(e.method.name)} v${esc(e.method.version)} · <code>${esc(e.id)}</code></div>${href ? `<a class="link" href="${esc(href)}" rel="noopener nofollow">Source ↗</a>` : ""}</div>`;
}

/** Baseline, climate and event context. Notes already said in the caveat list (`said`) are not repeated. */
function contextHtml(f: Finding, said: readonly string[] = []): string {
  const out: string[] = [];
  const b = f.context?.baseline;
  if (b && Number.isFinite(b.aoiValue) && Number.isFinite(b.regionalValue)) {
    const max = Math.max(Math.abs(b.aoiValue), Math.abs(b.regionalValue)) || 1;
    const ratio = b.ratio ?? (b.regionalValue !== 0 ? b.aoiValue / b.regionalValue : null);
    out.push(
      `<div class="baseline"><svg viewBox="0 0 64 64" class="baseline-ring" aria-hidden="true"><circle cx="32" cy="32" r="24" class="ring-outer" style="opacity:${(0.25 + 0.75 * (Math.abs(b.regionalValue) / max)).toFixed(3)}"/><circle cx="32" cy="32" r="11" class="ring-inner" style="opacity:${(0.25 + 0.75 * (Math.abs(b.aoiValue) / max)).toFixed(3)}"/></svg><div class="baseline-text"><div class="baseline-ratio">${ratio === null ? "—" : `${esc(ratio.toFixed(2))}×`}</div><div class="baseline-cap">This area against the ${esc(b.ringKm)} km around it</div><dl class="kv kv--tight"><dt>Here</dt><dd class="num">${esc(plainNumber(b.aoiValue))}</dd><dt>Around</dt><dd class="num">${esc(plainNumber(b.regionalValue))}</dd><dt>Measured as</dt><dd>${esc(b.metric)}</dd></dl></div></div>`,
    );
  }
  const chips: string[] = [];
  if (f.context?.enso) chips.push(`<span class="chip">${esc(f.context.enso.phase)} when recorded · strength index ${f.context.enso.oni >= 0 ? "+" : "−"}${esc(plainNumber(Math.abs(f.context.enso.oni)))}</span>`);
  for (const x of f.context?.events ?? []) chips.push(`<span class="chip">${esc(x.category)}: ${esc(x.title)}</span>`);
  if (chips.length) out.push(`<div class="chips">${chips.join("")}</div>`);
  const notes = mergeCaveats(f.context?.notes ?? []).map((x) => plainSummary(x)).filter((x) => mergeCaveats(said, [x]).length > said.length);
  if (notes.length) out.push(`<ul class="notes">${notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`);
  return out.join("");
}

function tl(at: string | null, what: string, sub: string, cls = ""): string {
  return `<li class="tl-item${cls ? ` ${cls}` : ""}"><span class="tl-dot"></span>${at ? time(at, plainDay(at), "tl-when") : '<span class="tl-when"></span>'}<span class="tl-what">${esc(what)}</span>${sub ? `<span class="tl-sub">${esc(sub)}</span>` : ""}</li>`;
}

/** The public reply wall under a case: reviewed replies, then the form's mount point (built by web/src/site/reply.ts). */
export function replyWallHtml(caseId: string, list: ShownReply[], endpoint: string | null): string {
  const items = list.map(
    (r) =>
      `<li class="reply"><p class="reply-meta"><b>${esc(ROLE_LABEL[r.role] ?? ROLE_LABEL.other)}</b> · ${time(r.receivedAt, plainDate(r.receivedAt))}</p><p class="reply-text">${esc(r.text).replace(/\n/g, "<br />")}</p></li>`,
  );
  const listHtml = items.length ? `<ol class="replies">${items.join("")}</ol><p class="reply-note">${esc(REPLY_NOTE)}</p>` : "";
  const box = endpoint
    ? `<div class="reply-box" data-case="${esc(caseId)}" data-endpoint="${esc(endpoint)}"><p class="reply-lede">${esc(REPLY_LEDE)}</p><p class="reply-nojs">${esc(REPLY_NOJS)}</p></div>`
    : "";
  return `${listHtml}${box}${!items.length && !endpoint ? `<p class="section-lede">No replies yet.</p>` : ""}`;
}

function rightOfReplyHtml(f: Finding): string {
  if (!f.notifications.length && !f.replies.length) return "";
  const items = f.notifications.map((x) => tl(x.at, `Told ${x.to.name} first`, `Public from ${plainDate(x.publicAt)}`));
  items.push(...f.replies.map((r) => tl(r.receivedAt, `Reply from ${r.from}`, `“${r.text}”`, "tl--reply")));
  if (f.notifications.length && !f.replies.length) items.push(tl(null, "No response recorded yet", "", "tl--waiting"));
  return `<ol class="tl">${items.join("")}</ol>`;
}

function check(ok: boolean, text: string): string {
  return `<li class="check ${ok ? "check--ok" : "check--no"}"><span class="check-mark" aria-hidden="true">${ok ? "✓" : "–"}</span><span>${esc(text)}<span class="sr-only">${ok ? " — met" : " — not met"}</span></span></li>`;
}

function whyHtml(f: Finding, pub: FindingEvent | undefined): string {
  const needed = f.tier >= 2 ? 2 : f.tier >= 1 ? 1 : 0;
  const approvers = [...new Set(f.reviews.filter((r) => r.decision === "approve" && r.tier >= f.tier).map((r) => r.actor))];
  const sources = [...new Set(f.evidence.map((x) => x.source))];
  const items = [
    check(f.evidence.length > 0, `Evidence — ${f.evidence.length} piece${f.evidence.length === 1 ? "" : "s"} from ${sources.join(", ")}`),
    check(f.confirmed !== null, independenceOf(f) === "statistic" ? `Published statistic — ${INDEPENDENCE.statistic} (${f.confirmed!.signal.source})` : f.confirmed ? `Second check — ${INDEPENDENCE[independenceOf(f) ?? ""] ?? f.confirmed.independence} (${f.confirmed.signal.source}), ${plainDay(f.confirmed.at)}` : "Second check — not yet"),
    check(
      approvers.length >= needed,
      needed === 0 ? "Human approval — not required at tier 0" : `Human approval — ${approvers.length} of ${needed} needed at tier ${f.tier}`,
    ),
  ];
  if (f.tier >= 3) {
    const notice = f.notifications.find((x) => x.to.kind !== "public");
    items.push(check(!!notice, notice ? `Private notice to ${notice.to.name} — public from ${plainDay(notice.publicAt)}` : "Private notice + right-of-reply window — not yet"));
  }
  if (f.narration) {
    const by = f.narration.template ? `written by the fixed template ${f.narration.template.name} v${f.narration.template.version} from the evidence (no AI)` : `AI-drafted by ${f.narration.model?.id ?? "a model"}`;
    items.push(check(true, `Narration — ${by}${f.narration.reviewedBy ? ", reviewed by a reviewer" : ""}`));
  }
  let detail = "";
  if (pub && pub.kind === "status_changed") {
    const rows: [string, string][] = [["Published", `${plainDay(pub.at)} by ${plainActor(pub.actor)}`]];
    // `gates` is written by newer publishers; render whatever it holds, generically — but
    // identities (narratedBy, reviewedBy, …) only as roles: ledger actor ids stay off the page.
    const gates = (pub as unknown as { gates?: unknown }).gates;
    const g = gates && typeof gates === "object" && !Array.isArray(gates) ? (gates as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(g)) rows.push([humanKey(k), /By$/.test(k) ? [v].flat().map((x) => plainActor(String(x))).join(", ") : show(v)]);
    if (!("policy" in g) && !("policyVersion" in g)) rows.push(["Policy", "version not recorded on this event"]);
    if (pub.reason) rows.push(["Note", pub.reason]);
    detail = `<dl class="kv gates-detail">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
  } else {
    detail = `<p class="section-lede gates-detail">Publication is decided by the ledger’s rules, not by the AI: the event that publishes a finding is refused unless every gate above is met.</p>`;
  }
  return `<ul class="checks">${items.join("")}</ul>${detail}`;
}

function humanKey(k: string): string {
  const s = k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function show(v: unknown): string {
  if (Array.isArray(v)) return v.map(show).join(", ");
  if (v && typeof v === "object") return Object.entries(v).map(([k, x]) => `${humanKey(k)}: ${show(x)}`).join("; ");
  if (typeof v === "number") return plainNumber(v);
  return plainText(String(v));
}

function verifyHtml(c: Ctx, d: CaseData): string {
  const f = d.finding;
  const cpText = c.stats.ledger.checkpoint;
  const inc = d.inclusion;
  const cmd = verifyCommand(c);
  const rows: string[] = [];
  const row = (k: string, v: string) => rows.push(`<dt>${esc(k)}</dt><dd>${v}</dd>`);
  if (cpText) {
    const [origin, size] = cpText.split("\n");
    row("Checkpoint", esc(`${origin} · ${size} entries`));
  }
  if (c.stats.ledger.root) row("Signed root", hash(c.stats.ledger.root));
  row("This case", esc(`${f.eventCount} signed event${f.eventCount === 1 ? "" : "s"}`));
  if (inc) {
    row("Leaf", esc(`#${inc.index} of ${inc.size} — this case’s latest event`));
    row("Leaf hash", hash(inc.leafHash));
    row("Proof", `<details class="proof-path"><summary>${inc.proof.length}-hash audit path</summary><ol class="proof-list">${inc.proof.map((h) => `<li>${esc(h)}</li>`).join("")}</ol></details>`);
  }
  row("Last event", hash(f.lastEventHash));
  if (cpText) row("Note", `<details class="proof-path"><summary>Checkpoint text</summary><pre class="checkpoint-text">${esc(cpText)}</pre></details>`);
  const checks = [
    "Checkpoint signed by the published ledger key (Ed25519)",
    "This case’s latest event is in the log’s hash tile",
    "Its audit path rebuilds the signed Merkle root",
  ]
    .map((t, i) => `<li class="check check--wait" data-check="${i}"><span class="check-mark" aria-hidden="true">…</span><span>${esc(t)}</span></li>`)
    .join("");
  return `<div class="verify" data-finding="${esc(f.findingId)}"${inc ? ` data-leaf="${esc(inc.leafHash)}" data-index="${inc.index}" data-size="${inc.size}" data-root="${esc(inc.root)}" data-proof="${esc(inc.proof.join(","))}"` : ""}>
          <p class="section-lede verify-live" hidden>Checked in your browser just now, against the files this site serves:</p>
          <ul class="checks checks--verify" hidden aria-live="polite">${checks}</ul>
          <noscript><p class="section-lede">Turn on JavaScript to check this proof in your browser — or run the command below.</p></noscript>
          <dl class="kv">${rows.join("")}</dl>
          <p class="section-lede verify-cli">Re-derive every entry, signature and trust rule yourself${c.verifier ? " (needs only Node 20 or newer; the verifier is one readable file served by this site)" : ""}:</p>
          ${cmdline(cmd, c.baseUrl ? "" : ' data-base-cmd="remote"')}
          <div class="verify-links"><a class="link" href="../../../api/ledger/${esc(f.findingId)}.json">Case events + proof (JSON)</a><a class="link" href="../../../ledger/checkpoint">Signed checkpoint</a><a class="link" href="../../../ledger/pub">Public key</a><a class="link" href="../../../ledger/entries.jsonl">Full log (JSONL)</a></div>
        </div>`;
}

// ---- trust page -----------------------------------------------------------------------------------------------------

export function trustPage(c: Ctx, md: string): { head: string; body: string } {
  const title = /^#\s+(.+)$/m.exec(md)?.[1] ?? "Trust policy";
  const firstPara = md.split("\n\n").find((p) => p.trim() && !p.trim().startsWith("#")) ?? SITE.description;
  return {
    head: head(c, { title: `${title} · ${SITE.name}`, description: firstPara.replace(/[#*`>_[\]]/g, "") }),
    body: `${siteTop(c, "trust")}
    <main class="wrap page prose" id="main" tabindex="-1">${renderMarkdown(md)}</main>
    ${siteFoot(c)}`,
  };
}

// ---- web app manifest (icons for home screens; names from SITE) ------------------------------------------

export function webManifest(): string {
  return `${JSON.stringify(
    {
      name: SITE.fullName,
      short_name: SITE.name,
      description: SITE.byline,
      start_url: "./",
      scope: "./",
      display: "browser",
      background_color: SITE.themeColor,
      theme_color: SITE.themeColor,
      icons: [
        { src: "icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "favicon.svg", sizes: "any", type: "image/svg+xml" },
      ],
    },
    null,
    2,
  )}\n`;
}

// ---- sitemap / robots ---------------------------------------------------------------------------------------------------

export function sitemap(baseUrl: string, pages: { path: string; lastmod?: string }[]): string {
  const urls = pages
    .map((p) => `  <url><loc>${esc(`${baseUrl}/${p.path}`)}</loc>${p.lastmod ? `<lastmod>${esc(p.lastmod.slice(0, 10))}</lastmod>` : ""}</url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robots(baseUrl: string | null): string {
  return `User-agent: *\nAllow: /\n${baseUrl ? `Sitemap: ${baseUrl}/sitemap.xml\n` : ""}`;
}

// ---- template ---------------------------------------------------------------------------------------------------------

/** Used when the site bundle isn't built (tests, `tsc`-only installs): valid pages, no CSS/JS. */
export const FALLBACK_TEMPLATE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <!--ssr:head-->
  </head>
  <body class="site" data-page="">
    <!--ssr:body-->
  </body>
</html>
`;

/** Fill the built template for a page at `depth`: head, body, page name, and asset paths rebased. */
export function fillTemplate(tpl: string, depth: number, page: string, parts: { head: string; body: string }): string {
  const prefix = depth === 0 ? "./" : "../".repeat(depth);
  return tpl
    .replace(/(src|href)="\.\/(assets\/[^"]+)"/g, (_m, attr: string, p: string) => `${attr}="${prefix}${p}"`)
    .replace('data-page=""', `data-page="${page}"`)
    .replace("<!--ssr:head-->", () => parts.head)
    .replace("<!--ssr:body-->", () => parts.body);
}
