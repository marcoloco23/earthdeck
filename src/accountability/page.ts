// /flaring/: the scoreboard as a page. Text only (the page template without map code); every number comes
// from scoreboard.ts, every word about what it cannot show from its LIMITS.

import { NOTICE_PRIVATE_HOURS, NOTICE_PUBLIC_DAYS } from "../ledger/schema.js";
import { SITE } from "../site.config.js";
import { esc, head, siteFoot, siteTop, type Ctx } from "../watch/site-render.js";
import { ZRF, type Commitment } from "./commitments.js";
import type { CountryRow, PlaceSite, PlacesRecord } from "./places.js";
import type { OperatorRow, Response, Scoreboard, SiteRow } from "./scoreboard.js";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const link = (href: string, text: string) => `<a class="link" href="${esc(href)}" rel="noopener">${esc(text)}</a>`;
const ZRF_ENDORSERS = ZRF.url;
const ZRF_READ = ZRF.retrieved;
const SOURCE_NAME: Record<string, string> = { ogim: "OGIM v3.1", "worldbank-gfmr": "World Bank flare file" };

function commitmentHtml(c: Commitment): string {
  const who = c.by === "operator" ? c.endorser : `Government of ${c.endorser}`;
  const when = c.since ? `endorsed ${c.since}` : "endorsement date not published";
  return `<li>${esc(who)}: ${link(c.url, c.title)} (${esc(when)}${c.ownDeadline ? `; the list notes its own date: ${esc(c.ownDeadline)}` : ""})</li>`;
}

export function responseText(r: Response): string {
  switch (r.state) {
    case "not_told":
      return "Not yet told";
    case "told":
      return `Told on ${r.toldOn}. No reply yet (${plural(r.days ?? 0, "day")})`;
    case "no_reply":
      return `Told on ${r.toldOn}. No reply after ${plural(r.days ?? NOTICE_PUBLIC_DAYS, "day")}`;
    case "replied":
      return `${r.toldOn ? `Told on ${r.toldOn}. ` : ""}Replied on ${r.repliedOn}`;
    case "unreachable":
      return "Could not be reached (the attempts are on the case page)";
    case "stopped":
      return "Case closed: the flare is no longer seen lit";
  }
}

const nightsText = (p: { lit: number; checked: number }) => (p.checked ? `<b>${p.lit}</b> of ${plural(p.checked, "night")} checked` : "not checked in this period");

function siteHtml(r: SiteRow, caseBase: string): string {
  const facts: [string, string][] = [];
  if (r.nights) {
    facts.push(["Lit, last 30 nights", nightsText(r.nights.d30)], ["Lit, last 90 nights", nightsText(r.nights.d90)]);
    if (r.nights.lastLit) facts.push(["Last seen lit", esc(r.nights.lastLit)]);
  }
  if (r.strongest) facts.push(["Strongest reading", `${esc(r.strongest.mw)} MW${r.strongest.night ? ` (${esc(r.strongest.night)})` : ""}`]);
  facts.push(["First seen by the watch", esc(r.firstSeen)]);
  if (r.survey) facts.push([`Yearly survey, ${r.survey.year}`, `${esc(r.survey.bcm)} billion m³ flared`]);
  const op = r.operator;
  facts.push([
    "Operator, per public record",
    op
      ? `<b>${esc(op.name)}</b>${op.preview ? ` <span class="board-flag">preview: not told, not published</span>` : ""}<br /><span class="board-src">${esc(op.asset.name ?? `flare ${op.asset.id}`)} · ${esc(SOURCE_NAME[op.source] ?? op.source)}, ${esc(op.sourceDate)} · listed flare ${op.distanceKm ?? "?"} km from the source · confirmed by a second file</span>`
      : esc(r.unattributed ?? "Not attributed."),
  ]);
  facts.push(["Response", esc(responseText(r.response))]);
  return `<li class="board-site">
        <h3><a class="link" href="${caseBase}${esc(r.caseId)}/">${esc(r.place)}</a></h3>
        <dl class="board-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>
        ${r.commitments.length ? `<p class="board-k">Listed commitments</p><ul class="board-pledges">${r.commitments.map(commitmentHtml).join("")}</ul>` : `<p class="board-src">No listed commitment found for this operator or the government of this place.</p>`}
      </li>`;
}

function operatorsHtml(rows: OperatorRow[]): string {
  if (!rows.length) return "";
  const pledge = (o: OperatorRow) => (o.commitments.length ? o.commitments.map((c) => `${esc(c.title)}${c.since ? `, endorsed ${esc(c.since)}` : ""}`).join("; ") : "None listed");
  return `<div class="board-wrap" role="region" aria-label="Operators" tabindex="0"><table class="board">
        <thead><tr><th scope="col">Operator, per public record</th><th scope="col">Sites</th><th scope="col">Most nights lit, of the last 90</th><th scope="col">Listed commitment</th><th scope="col">Told</th><th scope="col">Replied</th></tr></thead>
        <tbody>${rows.map((o) => `<tr><th scope="row">${esc(o.name)}</th><td>${o.sites}</td><td>${o.mostLit90 >= 0 ? o.mostLit90 : "–"}</td><td>${pledge(o)}</td><td>${o.told} of ${o.sites}</td><td>${o.replied}</td></tr>`).join("")}</tbody>
      </table></div>`;
}

export function flaringPage(c: Ctx, b: Scoreboard): { head: string; body: string } {
  const rel = (p: string) => `${"../".repeat(c.depth)}${p}`;
  const caseBase = rel("watch/case/");
  const preview = b.mode === "preview";
  const n = b.counts;
  const section = (title: string, body: string, count?: number) => `<section class="case-section"><h2 class="section-h">${esc(title)}${count !== undefined ? `<span class="section-n">${count}</span>` : ""}</h2>${body}</section>`;
  const body = `${siteTop(c, "flaring")}
    <main class="wrap page" id="main" tabindex="-1">
      <header class="page-head">
        <h1 class="page-h">Gas flaring: the record</h1>
        <p class="page-lede">Every published flaring case, site by site: on how many nights the satellites saw it lit, who a public record names as its operator, what that operator and the government of the place have publicly committed to, and whether the operator was told and answered.</p>
        ${preview ? `<p class="banner banner--withdrawn"><b>Owner preview. Not published.</b> This copy names operators that have not been told. It must not be put online.</p>` : ""}
        <div class="notice"><b>What this page cannot show.</b><ul class="board-limits">${b.limits.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>
      </header>
      ${section(
        "Operators",
        n.named
          ? `<p class="section-lede">Operators that have publicly pledged to end routine flaring come first, by their most persistent site. ${preview ? "" : `An operator appears here only after it was told, at least ${NOTICE_PRIVATE_HOURS} hours earlier.`}</p>${operatorsHtml(b.operators)}`
          : `<p class="section-lede">No operator is named yet. An operator is told privately first and named here no earlier than ${NOTICE_PRIVATE_HOURS} hours later; nobody has been told so far.</p>`,
        n.named ? b.operators.length : undefined,
      )}
      ${section(
        "Sites",
        b.sites.length
          ? `<p class="section-lede">${plural(n.sites, "site")}: ${n.named} with a named operator, ${n.notAttributed} without. ${n.withGovernmentCommitment} lie in a country whose government has endorsed “Zero Routine Flaring by 2030”. Each links to its case, with the evidence and the signed record.</p><ol class="board-sites">${b.sites.map((r) => siteHtml(r, caseBase)).join("")}</ol>`
          : `<p class="section-lede">No published case describes a single flare site yet.</p>`,
        b.sites.length,
      )}
      ${
        b.fieldCases.length
          ? `<details class="case-group"><summary><h2 class="group-h">Earlier cases about a whole flare field</h2><span class="section-n">${b.fieldCases.length}</span></summary><p class="group-lede">These cases were opened under an earlier rule that described every flare in a watch area at once. They are not about one operator's site, so no operator is attributed and no nights are counted per site.</p><ul class="board-fields">${b.fieldCases.map((f) => `<li><a class="link" href="${caseBase}${esc(f.caseId)}/">${esc(f.place)}</a><span>opened ${esc(f.firstSeen)}${f.survey ? ` · largest listed flare ${esc(f.survey.bcm)} billion m³ in ${f.survey.year}` : ""}</span></li>`).join("")}</ul></details>`
          : ""
      }
      ${section(
        "If you operate one of these sites",
        `<p class="section-lede">Every case page has a reply form. An operator's reply is recorded word for word and shown next to the case, and a record that names the wrong operator is corrected: the correction is appended to the signed log, and nothing is deleted. ${c.stats.site.trust ? `The rules are in ${`<a class="link" href="${rel("trust.html")}">How we decide</a>`}.` : ""} A reply is expected within ${NOTICE_PUBLIC_DAYS} days of a notice; after that the row says that none came.</p>`,
      )}
      ${section(
        "Sources",
        `<ul class="board-fields">${b.sources.map((s) => `<li>${link(s.url, s.title)}<span>${esc(s.publisher)} · ${esc(s.licence)}${s.published ? ` · dated ${esc(s.published)}` : ""} · read ${esc(s.retrieved)}</span></li>`).join("")}</ul>
        <p class="page-note">The same record as data: <a class="link" href="${rel("api/flaring/scoreboard.json")}">api/flaring/scoreboard.json</a>. Night counts are redone from each case's stored detections.</p>`,
      )}
    </main>
    ${siteFoot(c)}`;
  return {
    head: head(c, {
      title: `Gas flaring: the record · ${SITE.name}`,
      description: "Published gas-flaring cases site by site: nights lit, the operator a public record names, its public commitments, and whether it was told and answered.",
      noindex: preview,
    }),
    body,
  };
}

// ---- the record by place (EARTHDECK_ACCOUNTABILITY=places): countries and sites, no company anywhere --------

function placeSiteHtml(s: PlaceSite, root: string, checked: boolean): string {
  const facts: [string, string][] = [];
  if (s.nights) {
    facts.push(["Lit, last 30 nights", nightsText(s.nights.d30)], ["Lit, last 90 nights", nightsText(s.nights.d90)]);
    facts.push(["Last seen lit", s.nights.lastLit ? esc(s.nights.lastLit) : "not in the stored nights"]);
  }
  if (s.strongest) facts.push(["Strongest reading", `${esc(s.strongest.mw)} MW${s.strongest.night ? ` (${esc(s.strongest.night)})` : ""}`]);
  if (s.survey) facts.push([`Yearly survey, ${s.survey.year}`, `${esc(s.survey.bcm)} billion m³ flared`]);
  facts.push(["First seen by the watch", esc(s.firstSeen)]);
  const r = s.publicRecord;
  const record = r
    ? `The open public record for this flare: <a class="link" href="${esc(r.url)}" rel="noopener">${esc(r.dataset)}, flare ${esc(r.flareId)}</a> (${esc(r.publisher)}, ${esc(r.licence)}).`
    : checked
      ? "The open public record: no listed flare matched."
      : "The open public record of listed flares was not at hand for this edition.";
  return `<li class="board-site">
          <h4><a class="link" href="${root}${esc(s.caseUrl)}">${esc(s.place)}</a></h4>
          ${s.status === "resolved" ? `<p class="board-src">Case closed: the flare is no longer seen lit.</p>` : ""}
          <dl class="board-facts board-facts--even">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>
          <p class="board-src">${record}</p>
          <p class="board-src"><a class="link" href="${root}${esc(s.caseUrl)}">The case</a> · <a class="link" href="${root}${esc(s.evidenceUrl)}">its evidence and signed record (JSON)</a></p>
        </li>`;
}

function countryHtml(c: CountryRow, root: string, checked: boolean): string {
  const e = c.endorsement;
  const pledge = e
    ? `The World Bank lists the government${e.listedAs === c.country ? "" : ` (as “${esc(e.listedAs)}”)`} as an endorser of ${link(e.url, `“${e.title}”`)}: ${e.since ? `endorsed ${esc(e.since)}` : "endorsement date not published"}; list read ${esc(e.retrieved)}.`
    : `The government is not on the World Bank's ${link(ZRF_ENDORSERS, "list of endorsers")} of “Zero Routine Flaring by 2030” (list read ${esc(ZRF_READ)}).`;
  return `<li class="board-country">
        <h3>${esc(c.country)}<span class="section-n">${plural(c.sites.length, "site")}</span></h3>
        <p class="board-src">${pledge}</p>
        <ol class="board-sites">${c.sites.map((s) => placeSiteHtml(s, root, checked)).join("")}</ol>
      </li>`;
}

export function placesPage(c: Ctx, b: PlacesRecord): { head: string; body: string } {
  const rel = (p: string) => `${"../".repeat(c.depth)}${p}`;
  const root = rel("");
  const n = b.counts;
  const section = (title: string, body: string, count?: number) => `<section class="case-section"><h2 class="section-h">${esc(title)}${count !== undefined ? `<span class="section-n">${count}</span>` : ""}</h2>${body}</section>`;
  const endorsed = b.countries.filter((x) => x.endorsement);
  const others = b.countries.filter((x) => !x.endorsement);
  const list = (rows: CountryRow[]) => `<ol class="board-countries">${rows.map((x) => countryHtml(x, root, b.recordsChecked)).join("")}</ol>`;
  const counted = "The number beside a country is how many sites this watch has cases for there. It is not an estimate of that country's flaring.";
  const body = `${siteTop(c, "flaring")}
    <main class="wrap page" id="main" tabindex="-1">
      <header class="page-head">
        <h1 class="page-h">Gas flaring: the record</h1>
        <p class="page-lede">Every published flaring case, country by country and site by site: on how many nights the satellites saw it lit, how strong it burned, and whether the government of the place has publicly pledged to end routine flaring by 2030.</p>
        <div class="notice"><b>What this page cannot show.</b><ul class="board-limits">${b.limits.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>
      </header>
      ${
        n.sites === 0
          ? section("By country", `<p class="section-lede">No published case describes a single flare site yet.</p>`)
          : `${section(
              "Countries whose government has endorsed “Zero Routine Flaring by 2030”",
              endorsed.length
                ? `<p class="section-lede">${plural(n.sitesInEndorsedCountries, "site")} in ${plural(n.endorsedCountries, "country", "countries")}. The endorsement is the government's own public pledge, as the World Bank lists it. ${counted}</p>${list(endorsed)}`
                : `<p class="section-lede">None of the sites lies in a country whose government is on the list.</p>`,
              endorsed.length,
            )}
            ${others.length ? section("Countries without a listed endorsement", `<p class="section-lede">${plural(n.sites - n.sitesInEndorsedCountries, "site")} in ${plural(others.length, "country", "countries")}. ${counted}</p>${list(others)}`, others.length) : ""}`
      }
      ${
        b.fieldCases.length
          ? `<details class="case-group"><summary><h2 class="group-h">Earlier cases about a whole flare field</h2><span class="section-n">${b.fieldCases.length}</span></summary><p class="group-lede">These cases were opened under an earlier rule that described every flare in a watch area at once. They are not about a single site, so no nights are counted per site.</p><ul class="board-fields">${b.fieldCases.map((f) => `<li><a class="link" href="${root}watch/case/${esc(f.caseId)}/">${esc(f.place)}</a><span>opened ${esc(f.firstSeen)}${f.survey ? ` · largest listed flare ${esc(f.survey.bcm)} billion m³ in ${f.survey.year}` : ""}</span></li>`).join("")}</ul></details>`
          : ""
      }
      ${section(
        "Sources",
        `<ul class="board-fields">${b.sources.map((s) => `<li>${link(s.url, s.title)}<span>${esc(s.publisher)} · ${esc(s.licence)}${s.published ? ` · dated ${esc(s.published)}` : ""} · read ${esc(s.retrieved)} · ${esc(s.use)}</span></li>`).join("")}</ul>
        <p class="page-note">The same record as data: <a class="link" href="${rel("api/flaring/scoreboard.json")}">api/flaring/scoreboard.json</a>. Night counts are redone from each case's stored detections. If a case is wrong, say so under the case: a wrong record is corrected by an entry added to the signed log, and nothing is deleted.</p>`,
      )}
    </main>
    ${siteFoot(c)}`;
  return {
    head: head(c, {
      title: `Gas flaring: the record · ${SITE.name}`,
      description: "Published gas-flaring cases by country and site: nights lit, the strongest reading, the yearly survey, and whether the government of the place has endorsed Zero Routine Flaring by 2030.",
    }),
    body,
  };
}
