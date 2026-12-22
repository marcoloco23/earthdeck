// The feeds a person can follow, each as Atom (feeds/<name>.xml) and JSON Feed 1.1 (feeds/<name>.json):
//
//   published     the cases that stand, by when they went public
//   corrections   every withdrawal, replacement and correction, by when it happened
//
// Two feeds, because following only the first would hide exactly what a reader must hear about.
// They need absolute links, so they are written only when the site knows its address (--base-url).

import { accountOf } from "../ledger/account.js";
import { SITE } from "../site.config.js";
import { groupOf } from "./map-data.js";
import { publishedAt } from "./metrics.js";
import { plainDay, plainSummary, plainText } from "./plain.js";
import { esc, FEEDS, parseNarration, plainTitle, type CaseData } from "./site-render.js";

const MAX_ITEMS = 200;

export interface FeedItem {
  /** Stable for good: feed readers use it to tell a new entry from a known one. */
  id: string;
  url: string;
  title: string;
  text: string;
  published: string;
  updated: string;
}

/** Pure: the entries of both feeds, newest first. `cases` carry the reviewed text (export.ts, `shown`). */
export function feedItems(cases: readonly CaseData[], baseUrl: string): Record<(typeof FEEDS)[number]["name"], FeedItem[]> {
  const published: FeedItem[] = [];
  const corrections: FeedItem[] = [];
  const withdrawn = new Set(cases.filter((c) => c.finding.retracted).map((c) => c.finding.findingId));
  for (const { finding: f, events } of cases) {
    const at = publishedAt(f);
    if (!at) continue; // never public: nothing to announce, nothing to take back
    const url = `${baseUrl}/watch/case/${f.findingId}/`;
    const acct = accountOf(events);
    const shown = { ...f, narration: acct.narration ?? f.narration };
    const title = plainTitle(shown);
    const fixed = acct.corrected;
    if (groupOf(f.status) === "published") {
      const body = shown.narration ? parseNarration(shown.narration.text).body.split("\n\n")[0]! : "";
      published.push({ id: url, url, title, text: body ? plainText(body) : plainSummary(f.summary), published: at, updated: fixed && fixed.at > at ? fixed.at : at });
      if (fixed) corrections.push({ id: `${url}#corrected-${fixed.at}`, url, title: `Corrected: ${title}`, text: plainText(fixed.reason), published: fixed.at, updated: fixed.at });
    } else if (f.retracted) {
      const word = f.retracted.supersededBy ? "Replaced" : "Withdrawn";
      const text = `${word} on ${plainDay(f.retracted.at)}. ${plainText(f.retracted.reason)}${f.retracted.supersededBy ? ` ${withdrawn.has(f.retracted.supersededBy) ? "The case that replaced it has since been withdrawn too:" : "Read instead:"} ${baseUrl}/watch/case/${f.retracted.supersededBy}/` : ""}`;
      corrections.push({ id: `${url}#withdrawn`, url, title: `${word}: ${title}`, text, published: f.retracted.at, updated: f.retracted.at });
    }
  }
  const newest = (l: FeedItem[]) => l.sort((a, b) => b.published.localeCompare(a.published) || a.id.localeCompare(b.id)).slice(0, MAX_ITEMS);
  return { published: newest(published), corrections: newest(corrections) };
}

/** Pure: path → body of every feed file. */
export function feedFiles(cases: readonly CaseData[], baseUrl: string, now: Date): Record<string, string> {
  const items = feedItems(cases, baseUrl);
  const out: Record<string, string> = {};
  for (const { name, title } of FEEDS) {
    const list = items[name];
    const self = `${baseUrl}/feeds/${name}`;
    const full = `${SITE.name}: ${title}`;
    const updated = list.map((i) => i.updated).sort().pop() ?? now.toISOString();
    out[`feeds/${name}.xml`] = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${esc(SITE.locale)}">
  <title>${esc(full)}</title>
  <id>${esc(`${self}.xml`)}</id>
  <link rel="self" type="application/atom+xml" href="${esc(`${self}.xml`)}"/>
  <link rel="alternate" type="text/html" href="${esc(`${baseUrl}/watch/`)}"/>
  <updated>${esc(updated)}</updated>
  <author><name>${esc(SITE.organization.name)}</name></author>
${list
  .map(
    (i) => `  <entry>
    <title>${esc(i.title)}</title>
    <id>${esc(i.id)}</id>
    <link rel="alternate" type="text/html" href="${esc(i.url)}"/>
    <published>${esc(i.published)}</published>
    <updated>${esc(i.updated)}</updated>
    <summary>${esc(i.text)}</summary>
  </entry>`,
  )
  .join("\n")}
</feed>
`;
    out[`feeds/${name}.json`] = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: full,
      home_page_url: `${baseUrl}/watch/`,
      feed_url: `${self}.json`,
      language: SITE.locale,
      authors: [{ name: SITE.organization.name, url: baseUrl }],
      items: list.map((i) => ({ id: i.id, url: i.url, title: i.title, content_text: i.text, date_published: i.published, date_modified: i.updated })),
    });
  }
  return out;
}
