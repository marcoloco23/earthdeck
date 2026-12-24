// The flaring record: for every public flaring case, what the watch measured at the site, who a public record
// names as its operator, what that operator and the government of the place have publicly committed to, and
// whether the operator was told and answered. Pure: a fold over findings; written by the export as
// api/flaring/scoreboard.json and rendered by page.ts as /flaring/.
//
// Who is named (docs/accountability.md):
//   - published: only an operator the signed ledger names, which the ledger accepts only after the operator was
//     told at least 72 hours earlier, or could not be reached (record.ts);
//   - owner preview (never the public site): also an operator the records name with confidence "record" that
//     has not been told yet, marked as such.
// A site whose records are missing, ambiguous or in conflict is listed as not attributed, with the reason.

import { NOTICE_PUBLIC_DAYS, PUBLIC_STATUSES, type Finding } from "../ledger/schema.js";
import { ZRF, type Commitment } from "./commitments.js";
import { OGIM, WORLD_BANK, type OperatorRegistry } from "./operators.js";
import { commitmentsFor, countryOf, onLedger, proposeAttribution } from "./record.js";
import { siteRecord, type SiteRecord } from "./site.js";

export interface Response {
  state: "not_told" | "told" | "unreachable" | "replied" | "no_reply" | "stopped";
  /** The day the notice left. */
  toldOn?: string;
  /** Days since the notice, while no reply is recorded. */
  days?: number;
  repliedOn?: string;
}

export interface SiteRow {
  caseId: string;
  place: string;
  country: string | null;
  lat: number;
  lon: number;
  status: Finding["status"];
  /** The day the watch opened the case. */
  firstSeen: string;
  nights: SiteRecord["nights"];
  strongest: SiteRecord["strongest"];
  survey: SiteRecord["survey"];
  operator: null | {
    name: string;
    asset: { id: string; name: string | null };
    source: string;
    sourceDate: string;
    method: string;
    distanceKm: number | null;
    confidence: "record";
    /** True in the owner preview for an operator that is not on the ledger yet. Never true on the public site. */
    preview?: true;
  };
  /** Why no operator is named, when none is. */
  unattributed: string | null;
  commitments: Commitment[];
  response: Response;
}

export interface OperatorRow {
  name: string;
  sites: number;
  /** The most nights any of its sites was lit in the last 90, and in the last 30. */
  mostLit90: number;
  mostLit30: number;
  commitments: Commitment[];
  told: number;
  replied: number;
  cases: string[];
}

export interface Scoreboard {
  generatedAt: string;
  mode: "published" | "preview";
  operators: OperatorRow[];
  sites: SiteRow[];
  /** Public cases of the earlier rule, which describe a whole flare field and are attributed to nobody. */
  fieldCases: { caseId: string; place: string; status: Finding["status"]; firstSeen: string; survey: SiteRecord["survey"]; strongest: SiteRecord["strongest"] }[];
  counts: { sites: number; named: number; notAttributed: number; told: number; replied: number; withOperatorCommitment: number; withGovernmentCommitment: number };
  sources: { id: string; title: string; publisher: string; url: string; licence: string; published?: string; retrieved: string; sha256: string }[];
  limits: string[];
}

/** What this page can and cannot say. Shown at the top of the page and carried in the JSON. */
export const LIMITS = [
  "The satellites measure heat at night. They cannot tell routine flaring from safety or emergency flaring, and nothing here says that any flaring was unlawful or broke a commitment.",
  "Cloud and smoke hide nights, and the sensors pass twice a night. A night without a detection is not proof that nothing burned.",
  "The operator is the one a public record names for the listed flare. Records name an operator, not owners; they can be out of date after a sale, and a joint venture can appear under one partner's name.",
  "A commitment is listed for the company or government that made it. “Zero Routine Flaring by 2030” is voluntary, covers routine flaring only and runs to 2030.",
];

const place = (f: Finding) => f.aoi?.name ?? f.title;
const day = (iso: string) => iso.slice(0, 10);
const DAY_MS = 86_400_000;

function responseOf(f: Finding, l: ReturnType<typeof onLedger>, now: Date): Response {
  if (f.status === "resolved") return { state: "stopped", ...(l?.notice?.sentAt ? { toldOn: day(l.notice.sentAt) } : {}) };
  if (!l?.notice) return { state: "not_told" };
  if (l.replies.length) return { state: "replied", ...(l.notice.sentAt ? { toldOn: day(l.notice.sentAt) } : {}), repliedOn: day(l.replies.at(-1)!.receivedAt) };
  if (l.notice.unreachable) return { state: "unreachable" };
  const days = Math.floor((now.getTime() - Date.parse(l.notice.sentAt!)) / DAY_MS);
  return { state: f.status === "no_response" || days >= NOTICE_PUBLIC_DAYS ? "no_reply" : "told", toldOn: day(l.notice.sentAt!), days };
}

const lit = (r: SiteRow, k: "d30" | "d90") => r.nights?.[k].lit ?? -1;
const pledged = (r: SiteRow) => r.commitments.some((c) => c.by === "operator");
/** Most persistent sites of operators that have pledged first; then other named operators; then the rest. */
const rank = (r: SiteRow) => (r.operator ? (pledged(r) ? 0 : 1) : 2);
const bySite = (a: SiteRow, b: SiteRow) => rank(a) - rank(b) || lit(b, "d90") - lit(a, "d90") || lit(b, "d30") - lit(a, "d30") || (b.strongest?.mw ?? 0) - (a.strongest?.mw ?? 0) || a.caseId.localeCompare(b.caseId);

export interface ScoreboardOptions {
  /** The operator records, when the mirror holds them: lets an unnamed row say why it is unnamed. */
  registry?: OperatorRegistry | null;
  /** Owner preview: also name operators the records name that have not been told. Never for the public site. */
  preview?: boolean;
  now?: Date;
}

export function buildScoreboard(findings: readonly Finding[], o: ScoreboardOptions = {}): Scoreboard {
  const now = o.now ?? new Date();
  const sites: SiteRow[] = [];
  const fieldCases: Scoreboard["fieldCases"] = [];
  for (const f of findings) {
    // Withdrawn cases stay on their own pages as a record; they are held against nobody here.
    if (f.rule.name !== "flaring" || !PUBLIC_STATUSES.includes(f.status) || f.status === "retracted") continue;
    const s = siteRecord(f, day(now.toISOString()));
    if (!s) continue;
    if (!s.perSite) {
      fieldCases.push({ caseId: f.findingId, place: place(f), status: f.status, firstSeen: day(f.createdAt), survey: s.survey, strongest: s.strongest });
      continue;
    }
    const l = onLedger(f);
    const p = l || !o.registry ? null : proposeAttribution(f, o.registry);
    let operator: SiteRow["operator"] = null;
    let unattributed: string | null = null;
    if (l) operator = { name: l.operator, asset: l.asset, source: l.source, sourceDate: l.sourceDate, method: l.method, distanceKm: l.distanceKm, confidence: "record" };
    else if (!p) unattributed = "Not attributed yet.";
    else if (p.confidence !== "record") unattributed = `Not attributed. ${p.reason ?? ""}`.trim();
    else if (o.preview) operator = { name: p.operator!, asset: { id: p.asset!.id, name: p.asset!.name }, source: p.source, sourceDate: p.sourceDate, method: p.method, distanceKm: p.distanceKm, confidence: "record", preview: true };
    else unattributed = "A public record names an operator for this flare. It has not been told yet, so it is not named here.";
    // On the ledger: exactly what was signed. Otherwise: the government's commitment always, the operator's only in preview.
    const commitments = l ? l.commitments : commitmentsFor(f, operator?.name);
    sites.push({
      caseId: f.findingId,
      place: place(f),
      country: countryOf(f) ?? null,
      lat: s.lat,
      lon: s.lon,
      status: f.status,
      firstSeen: day(f.createdAt),
      nights: s.nights,
      strongest: s.strongest,
      survey: s.survey,
      operator,
      unattributed,
      commitments,
      response: responseOf(f, l, now),
    });
  }
  sites.sort(bySite);
  fieldCases.sort((a, b) => b.firstSeen.localeCompare(a.firstSeen) || a.caseId.localeCompare(b.caseId));

  const byName = new Map<string, SiteRow[]>();
  for (const r of sites) if (r.operator) byName.set(r.operator.name, [...(byName.get(r.operator.name) ?? []), r]);
  const operators: OperatorRow[] = [...byName].map(([name, rows]) => ({
    name,
    sites: rows.length,
    mostLit90: Math.max(...rows.map((r) => lit(r, "d90"))),
    mostLit30: Math.max(...rows.map((r) => lit(r, "d30"))),
    commitments: rows[0]!.commitments.filter((c) => c.by === "operator"),
    told: rows.filter((r) => r.response.toldOn).length,
    replied: rows.filter((r) => r.response.state === "replied").length,
    cases: rows.map((r) => r.caseId),
  }));
  operators.sort((a, b) => Number(b.commitments.length > 0) - Number(a.commitments.length > 0) || b.mostLit90 - a.mostLit90 || b.mostLit30 - a.mostLit30 || a.name.localeCompare(b.name));

  return {
    generatedAt: now.toISOString(),
    mode: o.preview ? "preview" : "published",
    operators,
    sites,
    fieldCases,
    counts: {
      sites: sites.length,
      named: sites.filter((r) => r.operator).length,
      notAttributed: sites.filter((r) => !r.operator).length,
      told: sites.filter((r) => r.response.toldOn).length,
      replied: sites.filter((r) => r.response.state === "replied").length,
      withOperatorCommitment: sites.filter(pledged).length,
      withGovernmentCommitment: sites.filter((r) => r.commitments.some((c) => c.by === "government")).length,
    },
    sources: [
      { id: OGIM.id, title: OGIM.title, publisher: OGIM.publisher, url: OGIM.page, licence: OGIM.licence, published: OGIM.published, retrieved: OGIM.retrieved, sha256: OGIM.sha256 },
      { id: WORLD_BANK.id, title: WORLD_BANK.title, publisher: WORLD_BANK.publisher, url: WORLD_BANK.page, licence: WORLD_BANK.licence, published: WORLD_BANK.published, retrieved: WORLD_BANK.retrieved, sha256: WORLD_BANK.sha256 },
      { id: ZRF.id, title: `${ZRF.title}: endorsers`, publisher: ZRF.publisher, url: ZRF.url, licence: "World Bank terms and conditions; names of endorsers quoted with the source", retrieved: ZRF.retrieved, sha256: ZRF.sha256 },
    ],
    limits: LIMITS,
  };
}
