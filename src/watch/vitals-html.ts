// The vital signs as HTML: the six tiles on the landing's first screen and the full cards in Planet
// mode. Drawn at export time as inline SVG from the real series in api/vitals.json, so they are on
// screen with the first paint and work without JavaScript. The page script (web/src/site/panel.ts)
// only adds the hover read-out, and re-checks each reading's age against the reader's own clock.
//
// A chart here is one series on one axis: a 2 px line (bars for counts), a shaded reference range
// where the source publishes one, a dot on the latest value, the first and last date under it, the
// scale's ends beside it. No decoration, nothing drawn that is not a measurement.

import { ageDays, isStale, type Vital, type Vitals } from "./vitals.js";
import { esc } from "./site-render.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A point's date as the axis says it: a year, "Nov 2026", or "21 Dec 2026". */
export function tickLabel(t: string): string {
  if (t.length <= 4) return t;
  const m = MONTHS[Number(t.slice(5, 7)) - 1] ?? "";
  return t.length >= 10 ? `${Number(t.slice(8, 10))} ${m} ${t.slice(0, 4)}` : `${m} ${t.slice(0, 4)}`;
}

/** The ends of a time axis: a month-by-month series over many years is named by its years. */
const axisLabel = (t: string, n: number) => (t.length === 7 && n > 36 ? t.slice(0, 4) : tickLabel(t));

/** A round step for about `n` intervals over `span` (1, 2 or 5 times a power of ten). */
function niceStep(span: number, n: number): number {
  const raw = span / n;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

export interface Scale {
  lo: number;
  hi: number;
  /** Decimals the scale's ends are written with. */
  digits: number;
}
/** The value axis: every point, the reference band and (for anomalies and counts) zero are inside it. */
export function scaleOf(v: Pick<Vital, "series" | "band" | "zero" | "chart">): Scale {
  const vals = v.series.map((p) => p.v);
  for (const b of v.band ?? []) vals.push(b.lo, b.hi);
  if (v.zero || v.chart === "bars") vals.push(0);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (!(hi > lo)) hi = lo + 1;
  const step = niceStep(hi - lo, 4);
  lo = Math.floor(lo / step + 1e-9) * step;
  hi = Math.ceil(hi / step - 1e-9) * step;
  const digits = Math.max(0, Math.min(3, -Math.floor(Math.log10(step) + 1e-9)));
  return { lo, hi, digits };
}

/** At most `max` of `n` indexes, evenly spread, first and last always in. */
export function strideIdx(n: number, max: number): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const step = Math.ceil((n - 1) / (max - 1));
  const out: number[] = [];
  for (let i = 0; i < n - 1; i += step) out.push(i);
  out.push(n - 1);
  return out;
}

interface Box {
  w: number;
  h: number;
  l: number;
  r: number;
  t: number;
  b: number;
}
const f1 = (x: number) => (Math.round(x * 10) / 10).toString();

/** The marks alone (band, zero line, line or bars, latest dot) inside `box`. X is by index in the full series, so the page script can map a pointer back to a point. */
function marks(v: Vital, box: Box, maxPts: number): string {
  const s = scaleOf(v);
  const n = v.series.length;
  const pw = box.w - box.l - box.r;
  const ph = box.h - box.t - box.b;
  const x = (i: number) => box.l + (n > 1 ? (i / (n - 1)) * pw : pw / 2);
  const y = (val: number) => box.t + (1 - (val - s.lo) / (s.hi - s.lo)) * ph;
  let out = "";
  if (v.band?.length) {
    const at = new Map(v.series.map((p, i) => [p.t, i]));
    const pts = v.band.flatMap((b) => (at.has(b.t) ? [{ i: at.get(b.t)!, lo: b.lo, hi: b.hi }] : []));
    const pick = strideIdx(pts.length, Math.ceil(maxPts / 2)).map((k) => pts[k]!);
    if (pick.length > 1) out += `<path class="ch-band" d="M${pick.map((p) => `${f1(x(p.i))},${f1(y(p.hi))}`).join("L")}L${[...pick].reverse().map((p) => `${f1(x(p.i))},${f1(y(p.lo))}`).join("L")}Z"/>`;
  }
  if (v.zero && s.lo < 0 && s.hi > 0) out += `<line class="ch-zero" x1="${f1(box.l)}" x2="${f1(box.w - box.r)}" y1="${f1(y(0))}" y2="${f1(y(0))}"/>`;
  if (v.chart === "bars") {
    const step = pw / n;
    const bw = Math.max(1, step - Math.min(2, step * 0.25));
    out += v.series.map((p, i) => (p.v > 0 ? `<rect class="ch-bar" x="${f1(box.l + i * step + (step - bw) / 2)}" y="${f1(y(p.v))}" width="${f1(bw)}" height="${f1(Math.max(1, y(0) - y(p.v)))}" rx="${Math.min(2, bw / 2)}"/>` : "")).join("");
  } else if (n > 1) {
    const idx = strideIdx(n, maxPts);
    out += `<path class="ch-line" vector-effect="non-scaling-stroke" d="M${idx.map((i) => `${f1(x(i))},${f1(y(v.series[i]!.v))}`).join("L")}"/>`;
    out += `<circle class="ch-now" cx="${f1(x(n - 1))}" cy="${f1(y(v.series[n - 1]!.v))}" r="3"/>`;
  }
  return out;
}

/** The size the full chart is drawn at (the page script reads these to map the pointer). */
export const CARD_BOX: Box = { w: 340, h: 136, l: 40, r: 8, t: 8, b: 22 };
const TILE_BOX: Box = { w: 120, h: 34, l: 2, r: 4, t: 4, b: 4 };

function tileChart(v: Vital): string {
  return `<svg class="vt-spark" viewBox="0 0 ${TILE_BOX.w} ${TILE_BOX.h}" preserveAspectRatio="none" aria-hidden="true">${marks(v, TILE_BOX, 48)}</svg>`;
}

function cardChart(v: Vital): string {
  const s = scaleOf(v);
  const b = CARD_BOX;
  const first = v.series[0];
  const last = v.series.at(-1);
  const fmt = (x: number) => x.toFixed(s.digits).replace("-", "−");
  const mid = (s.lo + s.hi) / 2;
  const yOf = (val: number) => b.t + (1 - (val - s.lo) / (s.hi - s.lo)) * (b.h - b.t - b.b);
  const grid = [s.hi, mid, s.lo].map((g) => `<line class="ch-grid" x1="${b.l}" x2="${b.w - b.r}" y1="${f1(yOf(g))}" y2="${f1(yOf(g))}"/>`).join("");
  const alt = `${v.label}: ${v.seriesLabel.toLowerCase()}. ${first ? `From ${first.v} in ${tickLabel(first.t)} to ${last!.v} in ${tickLabel(last!.t)}.` : ""}`;
  return `<svg class="vc-chart" viewBox="0 0 ${b.w} ${b.h}" role="img" aria-label="${esc(alt)}" data-lo="${s.lo}" data-hi="${s.hi}">
      ${grid}
      <text class="ch-t" x="${b.l - 6}" y="${f1(yOf(s.hi) + 4)}" text-anchor="end">${fmt(s.hi)}</text>
      <text class="ch-t" x="${b.l - 6}" y="${f1(yOf(s.lo) + 4)}" text-anchor="end">${fmt(s.lo)}</text>
      ${marks(v, b, 170)}
      <g class="ch-hover" hidden><line class="ch-cross" y1="${b.t}" y2="${b.h - b.b}"/><circle class="ch-dot" r="4"/></g>
      ${first ? `<text class="ch-t" x="${b.l}" y="${b.h - 5}">${esc(axisLabel(first.t, v.series.length))}</text><text class="ch-t" x="${b.w - b.r}" y="${b.h - 5}" text-anchor="end">${esc(axisLabel(last!.t, v.series.length))}</text>` : ""}
    </svg>`;
}

const ARROW: Record<NonNullable<Vital["departure"]>, [string, string]> = { above: ["▲", "above its reference"], below: ["▼", "below its reference"], near: ["", ""] };

/** What the page says about a reading's age: nothing while it is current, the plain fact when it is not. */
export function ageNote(v: Vital, now: number): string {
  const parts: string[] = [];
  if (isStale(v, now)) parts.push(`${ageDays(v.asOf, now)} days old: the source has not published a newer value, or this page has not been refreshed`);
  if (v.status === "cached") parts.push(`could not be refreshed; last fetched ${tickLabel(v.fetchedAt.slice(0, 10))}`);
  return parts.join("; ");
}

const dataAttrs = (v: Vital) => `data-vital="${esc(v.id)}" data-asof="${esc(v.asOf)}" data-stale-after="${v.staleAfterDays}"`;

/** The landing's first screen: every sign as one tile (name, reading, date, small chart). Each opens its card in Planet mode. */
export function vitalTiles(vitals: Vitals | null, nowIso: string): string {
  if (!vitals?.vitals.length) return "";
  const now = Date.parse(nowIso);
  const tile = (v: Vital) => {
    const old = ageNote(v, now);
    const [mark] = v.departure ? ARROW[v.departure] : [""];
    return `<li><a class="vt${old ? " is-old" : ""}" href="#vital-${esc(v.id)}" ${dataAttrs(v)}>
        <span class="vt-l">${esc(v.label)}</span>
        <span class="vt-v"><b>${esc(v.display)}</b> <span class="vt-u">${esc(v.unit)}</span>${mark ? ` <span class="vt-a" aria-hidden="true">${mark}</span>` : ""}</span>
        ${tileChart(v)}
        <span class="vt-d"><time datetime="${esc(v.asOf)}">${esc(v.asOfLabel)}</time><span class="vt-old"${old ? "" : " hidden"}>old reading</span></span>
      </a></li>`;
  };
  return `<section class="vitals" aria-labelledby="vitals-h">
      <div class="sec-head"><h2 class="pane-h" id="vitals-h">Vital signs</h2><a class="link" href="#pane-planet" data-go="planet">Charts and sources</a></div>
      <ul class="vt-grid">${vitals.vitals.map(tile).join("")}</ul>
    </section>`;
}

const LAYER_SAYS: Record<string, string> = {
  "cl-sst": "Show ocean heat on the map",
  "cl-ice": "Show sea ice on the map",
  "eq-week": "Show this week’s earthquakes on the map",
};

/** Planet mode: every sign in full: reading, date, how unusual, the chart with its scale, the source, its map layer. */
export function vitalCards(vitals: Vitals | null, nowIso: string): string {
  if (!vitals) return "";
  const now = Date.parse(nowIso);
  const card = (v: Vital) => {
    const old = ageNote(v, now);
    const [mark, says] = v.departure ? ARROW[v.departure] : ["", ""];
    const pole = v.id === "ice_n" ? ' data-look="-30,66,0"' : v.id === "ice_s" ? ' data-look="0,-66,0"' : v.id === "enso" ? ' data-look="-150,0,0"' : "";
    return `<li class="vc" id="vital-${esc(v.id)}" ${dataAttrs(v)}>
        <div class="vc-top"><h3 class="vc-l">${esc(v.label)}</h3><time class="vc-d" datetime="${esc(v.asOf)}">${esc(v.asOfLabel)}</time></div>
        <p class="vc-v"><b>${esc(v.display)}</b> <span class="vc-u">${esc(v.unit)}</span>${mark ? ` <span class="vc-a" title="${esc(says)}" aria-hidden="true">${mark}</span>` : ""}</p>
        <p class="vc-old"${old ? "" : " hidden"}>${old ? `This reading is ${esc(old)}.` : ""}</p>
        <p class="vc-x">${esc(v.context)}</p>
        <figure class="vc-fig">
          ${cardChart(v)}
          <figcaption><span class="vc-read" aria-hidden="true"></span><span class="vc-cap">${esc(v.seriesLabel)}${v.bandLabel ? `. Shaded: ${esc(v.bandLabel)}` : ""}. Source: <a class="link" href="${esc(v.source.url)}" rel="noopener">${esc(v.source.name)}</a>.</span></figcaption>
        </figure>
        ${v.layer && LAYER_SAYS[v.layer] ? `<button class="btn vc-map needs-js" type="button" data-layer="${esc(v.layer)}"${pole} aria-pressed="false">${LAYER_SAYS[v.layer]}</button>` : ""}
      </li>`;
  };
  const missing = vitals.unavailable.length ? `<p class="pane-note">Not available right now: ${vitals.unavailable.map((u) => esc(u.label)).join(", ")}. The source did not answer when this page was made; nothing is shown in its place.</p>` : "";
  return `<ul class="vc-list">${vitals.vitals.map(card).join("")}</ul>${missing}`;
}

/** The same numbers as one plain sentence each (below the fold: crawlers, readers without styles). */
export function vitalText(vitals: Vitals | null): string {
  if (!vitals?.vitals.length) return "";
  return vitals.vitals.map((v) => `${v.label}: ${v.display} ${v.unit} (${v.asOfLabel}).`).join(" ");
}
