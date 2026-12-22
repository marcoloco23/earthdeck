// Plain words for the case page. The ledger's texts are signed and never change; this is how
// they are shown to someone who is not a remote-sensing person:
//
//   - numbers a person can read (no 17-digit floats), dates instead of timestamps;
//   - no internal words: watch "tiles", "AOI", bare coordinates in a headline, registry counts;
//   - jargon that has to stay (NDVI, FRP, PM2.5 …) explained in a few words at its first use;
//   - a run of near-identical evidence rows shown as one row that says how many there are.
//
// Pure string functions, no HTML: callers escape afterwards.

import type { Evidence } from "../ledger/schema.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-09-26…" → "26 Sep 2026" (UTC); anything unparseable is returned as is. */
export function plainDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m && MONTHS[Number(m[2]) - 1] ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

/** A number for a reader: at most 3 decimals (3 significant digits below 1), thousands separated, a real minus sign. */
export function plainNumber(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const r = a >= 1000 ? Math.round(a * 10) / 10 : a >= 1 ? Math.round(a * 1000) / 1000 : a === 0 ? 0 : Number(a.toPrecision(3));
  const s = r >= 1000 ? r.toLocaleString("en-US", { maximumFractionDigits: 1 }) : String(r);
  return `${v < 0 && r !== 0 ? "−" : ""}${s}`;
}

/** Country names for the ISO-3166 alpha-3 codes watch areas carry in their names. */
const COUNTRIES: Record<string, string> = {
  AGO: "Angola", ARE: "United Arab Emirates", ARG: "Argentina", AUS: "Australia", BOL: "Bolivia", BRA: "Brazil", CAF: "Central African Republic", CAN: "Canada",
  CHN: "China", CMR: "Cameroon", COD: "DR Congo", COG: "Congo-Brazzaville", COL: "Colombia", CUB: "Cuba", DRC: "DR Congo", DZA: "Algeria", ECU: "Ecuador", EGY: "Egypt",
  ETH: "Ethiopia", GAB: "Gabon", GUF: "French Guiana", IDN: "Indonesia", IND: "India", IRN: "Iran", IRQ: "Iraq", KAZ: "Kazakhstan", KEN: "Kenya", KWT: "Kuwait",
  LBY: "Libya", MEX: "Mexico", MYS: "Malaysia", NGA: "Nigeria", NIC: "Nicaragua", OMN: "Oman", PAN: "Panama", PER: "Peru", PNG: "Papua New Guinea", QAT: "Qatar",
  RUS: "Russia", SAU: "Saudi Arabia", SUR: "Suriname", TKM: "Turkmenistan", TZA: "Tanzania", USA: "United States", VEN: "Venezuela", ZMB: "Zambia",
};
const COORD = String.raw`-?\d{1,3}(?:\.\d+)?\s?°?\s?[NS]?,\s?-?\d{1,3}(?:\.\d+)?\s?°?\s?[EW]?`;

/**
 * A watch area's name for a reader: "Selous G.R (TZA) — tile 2/4" → "Selous G.R (Tanzania)",
 * "Flare field IRN 30.48, 50.48 (76 VNF sites)" → "Flare field in Iran".
 */
export function plainPlace(name: string): string {
  let s = name
    .replace(/\s+[—–-]\s+tile\s+\d+\/\d+/gi, "")
    .replace(/\s+[—–-]\s+\d+\s+registered sites?/gi, "")
    .replace(/\s*\(\d+\s+VNF sites?\)/gi, "");
  // "Flare field IRN 30.48, 50.48" / "Flare field near 28.5, 49.71 (IRN)": a country, not coordinates.
  s = s.replace(new RegExp(String.raw`\b([A-Z]{3})\s+${COORD}`), (m, c: string) => (COUNTRIES[c] ? `in ${COUNTRIES[c]}` : m));
  s = s.replace(new RegExp(String.raw`\bnear\s+${COORD}\s*\(([A-Z]{3})\)`), (m, c: string) => (COUNTRIES[c] ? `in ${COUNTRIES[c]}` : m));
  s = s.replace(/\(([A-Z]{3})\)/g, (m, c: string) => (COUNTRIES[c] ? `(${COUNTRIES[c]})` : m));
  return s.replace(/\s{2,}/g, " ").trim();
}

/** Which part of a split watch area this is: "Selous G.R (TZA) — tile 2/4" → "part 2 of 4". */
export function tilePart(name: string): string | null {
  const m = /tile\s+(\d+)\/(\d+)/i.exec(name);
  return m ? `part ${m[1]} of ${m[2]}` : null;
}

/** Terms a general reader does not know: how to spot one, and the few words that explain it. */
const GLOSSARY: { term: string; re: RegExp; means: string }[] = [
  { term: "NDVI", re: /\bNDVI\b/, means: "a satellite measure of how green and leafy the ground is, from −1 to 1" },
  { term: "FRP", re: /\bFRP\b/, means: "fire radiative power: how much heat a fire gives off" },
  { term: "MW", re: /\d\s?MW\b/, means: "megawatts of heat, as measured from orbit" },
  { term: "BCM", re: /\bBCM\b/, means: "billion cubic metres of gas a year" },
  { term: "VNF", re: /\bVNF\b/, means: "VIIRS Nightfire, a public yearly list of gas flares seen from space" },
  { term: "ONI", re: /\bONI\b/, means: "the index that says how strong El Niño or La Niña is" },
  { term: "ENSO", re: /\bENSO\b/, means: "the El Niño / La Niña cycle" },
  { term: "p10", re: /\bp10\b/, means: "the level that only the lowest tenth of past years fell below" },
  { term: "PM2.5", re: /\bPM2\.5\b/, means: "fine particles in the air, small enough to reach the lungs" },
  { term: "AIS", re: /\bAIS\b/, means: "the position signal ships broadcast" },
  { term: "MPA", re: /\bMPA\b/, means: "marine protected area" },
  { term: "M km²", re: /\bM km²/, means: "million square kilometres" },
  { term: "ha", re: /\d\s?ha\b/, means: "hectares; one hectare is about 1.4 football fields" },
];

/** Which glossary terms a page has already explained. One per page. */
export type Explained = Set<string>;

/** The glossary terms in `text`, as "TERM: what it means" — for terms a headline uses. */
export function termsIn(text: string, seen: Explained): string[] {
  const out: string[] = [];
  for (const g of GLOSSARY) {
    if (seen.has(g.term) || !g.re.test(text)) continue;
    seen.add(g.term);
    out.push(`${g.term}: ${g.means}`);
  }
  return out;
}

/** Explain each glossary term at its first use on the page: "NDVI" → "NDVI (a satellite measure …)". */
export function explain(text: string, seen: Explained): string {
  let s = text;
  for (const g of GLOSSARY) {
    if (seen.has(g.term)) continue;
    const m = g.re.exec(s);
    if (!m) continue;
    seen.add(g.term);
    const end = m.index + m[0].length;
    s = `${s.slice(0, end)} (${g.means})${s.slice(end)}`;
  }
  return s;
}

/**
 * A signed text as a reader should see it: long floats rounded, timestamps and ISO dates as
 * dates, internal words replaced ("AOI", "tile 2/4", "kt"), stringified objects dropped.
 */
export function plainText(text: string): string {
  return (
    text
      // "Scenes: [object Object], [object Object]" — a list that was never text.
      .replace(/\s*\bScenes?:\s*(?:\[object Object\](?:,\s*)?)+\.?/g, "")
      .replace(/\s*\[object Object\](?:,\s*\[object Object\])*/g, "")
      // 2026-10-08T07:40:33.660Z → 8 Oct 2026, 07:40 UTC; 2026-10-08 → 8 Oct 2026
      .replace(/\b(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?Z\b/g, (_m, d: string, t: string) => (t === "00:00" ? plainDay(d) : `${plainDay(d)}, ${t} UTC`))
      // …but not inside an id ("2026-12-22-template-narration", "gfw-…-2026-06-28")
      .replace(/(?<![\w-])\d{4}-\d{2}-\d{2}(?![\w-])/g, (d) => plainDay(d))
      // 27.327447999999997 → 27.327; −0.16460240001431226 → −0.165
      .replace(/(^|[^\w.])(-?)(\d+\.\d{5,})(?![\d.]*\d)/g, (_m, pre: string, sign: string, n: string) => `${pre}${plainNumber(Number(`${sign}${n}`))}`)
      .replace(/(^|[\s(])-(\d)/g, "$1−$2")
      .replace(/\ban AOI\b/g, "a watch area")
      .replace(/\bAOI(s?)\b/g, "watch area$1")
      .replace(/\(([A-Z]{3})\)/g, (m, c: string) => (COUNTRIES[c] ? `(${COUNTRIES[c]})` : m))
      .replace(/\s+[—–-]\s+tile\s+(\d+)\/(\d+)/gi, " (part $1 of $2)")
      .replace(/\btile\s+(\d+)(?:\/| of )(\d+)/gi, "part $1 of $2")
      .replace(/\btile\s+(\d+)\b/gi, "part $1")
      .replace(/(\d)\s?kt\b/g, "$1 knots")
      .replace(/[ \t]{2,}/g, " ")
  );
}

/**
 * "1 night-time cluster(s)" in words: "1 night-time cluster", "3 night-time clusters". For the titles and
 * summaries rules write, not for a reviewed narration, whose words are its own.
 */
export function plainCounts(text: string): string {
  return text.replace(/([A-Za-z]{2,})\((e?s)\)/g, (_, word: string, s: string, at: number) => {
    const count = text.slice(0, at).split(/\s+/).slice(-6).reverse().find((w) => /^\d[\d.,]*$/.test(w));
    return count === "1" ? word : word + s;
  });
}

/** `plainText` for a reading's technical summary. */
export const plainSummary = (text: string): string => plainText(plainCounts(text));

/**
 * A headline for a reader: `plainText`, and no tile numbers or bare coordinates at all —
 * "inside Virunga (COD) tile 2/2" → "inside Virunga (DR Congo)"; "near 28.5N, 49.71E" → "in Iran".
 * `place` is the watch area's name, used to name the country when the headline has only coordinates.
 */
export function plainHeadline(headline: string, place?: string): string {
  const country = /\b([A-Z]{3})\b/.exec((place ?? "").replace(/\bVNF\b/g, ""))?.[1];
  const named = country && COUNTRIES[country] ? COUNTRIES[country] : null;
  // Coordinates become the country — unless the headline names it already.
  const where = !named ? "in the watched area" : headline.includes(named) || headline.includes(`(${country})`) ? "" : `in ${named}`;
  let s = headline
    .replace(/\s*[—–-]?\s*\btile\s+\d+\/\d+/gi, "")
    .replace(/\b(an? )([A-Z][^,:;]*?)\s+tile\b/g, "$2")
    .replace(/(\b[A-Z][\w.)]*)\s+(?:tile|AOI)\b/g, "$1")
    .replace(new RegExp(String.raw`\s*\b(?:near|at|around)\s+${COORD}`, "g"), where && ` ${where}`)
    .replace(/\bNDVI confirms\b/, "satellite greenness check agrees")
    .replace(/\bNDVI\b/g, "greenness");
  s = plainText(s).replace(/\s+([,:;])/g, "$1");
  return s.trim();
}

export interface EvidenceGroup {
  /** The reading shown for the group: the first one (what the account was written from). */
  first: Evidence;
  /** The most recent reading of the group. */
  latest: Evidence;
  count: number;
  /** Earliest and latest observation date in the group. */
  from: string;
  to: string;
}

/** Same source, same method, same sentence up to its numbers and dates: one kind of reading. */
const shapeOf = (e: Evidence) => `${e.source}|${e.method.name}|${(e.summary ?? "").replace(/-?\d+(?:[.,:/-]\d+)*/g, "#").replace(/\s+/g, " ")}`;

/** Collapse runs of near-identical evidence (the same reading repeated on later days) into groups, in first-seen order. */
export function collapseEvidence(list: readonly Evidence[]): EvidenceGroup[] {
  const groups = new Map<string, EvidenceGroup>();
  for (const e of list) {
    const key = shapeOf(e);
    const g = groups.get(key);
    if (!g) groups.set(key, { first: e, latest: e, count: 1, from: e.datetime, to: e.datetime });
    else {
      g.count += 1;
      if (e.datetime >= g.to) {
        g.to = e.datetime;
        g.latest = e;
      }
      if (e.datetime < g.from) g.from = e.datetime;
    }
  }
  return [...groups.values()];
}

const STOP = new Set(["this", "that", "with", "from", "into", "does", "cannot", "have", "been", "were", "will", "would", "there", "their", "which", "about", "under", "until", "only", "also", "than", "then", "some", "here", "what", "when", "where", "look", "like", "says", "said"]);
/** The words that carry a caveat's meaning, crudely stemmed: "burning", "burns" → "burn". */
const keyWords = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !STOP.has(w))
      .map((w) => w.slice(0, 5)),
  );

/** Do two caveats say the same thing? Same words, or three key words and at least 40% of the shorter one's shared. */
function sameCaveat(a: string, b: string): boolean {
  const [x, y] = [keyWords(a), keyWords(b)];
  const common = [...x].filter((w) => y.has(w)).length;
  const small = Math.min(x.size, y.size);
  return small === 0 ? a.trim().toLowerCase() === b.trim().toLowerCase() : common >= Math.min(3, small) && common / small >= 0.4;
}

/**
 * One caveat list: a caveat that repeats an earlier one (in the same or in other words) is
 * dropped. Earlier lists win, so the reviewed text's own caveats stand and the rule's general
 * blind spots only add what the text did not already say.
 */
export function mergeCaveats(...lists: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  for (const c of lists.flat()) if (c.trim() && !out.some((o) => sameCaveat(o, c))) out.push(c);
  return out;
}
