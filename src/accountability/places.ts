// The flaring record by place (EARTHDECK_ACCOUNTABILITY=places, docs/accountability.md): every public flaring
// case under the country it lies in, with what the watch measured there and whether the government of that
// country is on the World Bank's list of endorsers of "Zero Routine Flaring by 2030".
//
// No company is named or ranked here. Nothing in this module reads an operator name into its result: a site
// whose listed flare is matched with confidence "record" (attribute.ts) gets that flare's id in the open
// dataset and a link to the dataset's public page, and nothing else from the match. An attribution the ledger
// may hold is not read at all. Pure: a fold over findings.

import { PUBLIC_STATUSES, type Finding } from "../ledger/schema.js";
import { governmentCommitment, ZRF, ZRF_GOVERNMENTS } from "./commitments.js";
import { OGIM, WORLD_BANK, type OperatorRegistry } from "./operators.js";
import { countryOf, proposeAttribution } from "./record.js";
import { LIMITS } from "./scoreboard.js";
import { siteRecord, type SiteRecord } from "./site.js";

/** Where a site's listed flare can be looked up: the dataset and the flare's id in it. Never a name from the record. */
export interface PublicRecordPointer {
  dataset: string;
  flareId: string;
  publisher: string;
  licence: string;
  url: string;
}

export interface PlaceSite {
  caseId: string;
  place: string;
  lat: number;
  lon: number;
  status: Finding["status"];
  /** The day the watch opened the case. */
  firstSeen: string;
  nights: SiteRecord["nights"];
  strongest: SiteRecord["strongest"];
  survey: SiteRecord["survey"];
  /** Null when no listed flare was matched with confidence, or the records were not at hand (`recordsChecked`). */
  publicRecord: PublicRecordPointer | null;
  /** The case page and the case's full signed record, relative to the site root. */
  caseUrl: string;
  evidenceUrl: string;
}

export interface Endorsement {
  title: string;
  /** The government as the World Bank's list prints it. */
  listedAs: string;
  /** The day of endorsement where the World Bank states one; null = not published. */
  since: string | null;
  deadline: string;
  url: string;
  textUrl: string;
  /** The day the list was read, and the SHA-256 of the page as served that day. */
  retrieved: string;
  sha256: string;
}

export interface CountryRow {
  /** As the cases' own place names give it ("Iraq"). */
  country: string;
  endorsement: Endorsement | null;
  /** Sites the watch has cases for in this country. Not an estimate of the country's flaring. */
  sites: PlaceSite[];
}

export interface PlacesRecord {
  generatedAt: string;
  mode: "places";
  /** Countries whose government has endorsed first; within each group in alphabetical order, never ranked. */
  countries: CountryRow[];
  /** Public cases of the earlier rule, which describe a whole flare field. */
  fieldCases: { caseId: string; place: string; status: Finding["status"]; firstSeen: string; survey: SiteRecord["survey"]; strongest: SiteRecord["strongest"] }[];
  counts: { sites: number; countries: number; endorsedCountries: number; sitesInEndorsedCountries: number; withPublicRecord: number };
  /** False when the pinned flare records were not at hand for this edition: no site could be matched. */
  recordsChecked: boolean;
  sources: { id: string; title: string; publisher: string; url: string; licence: string; published?: string; retrieved: string; sha256: string; use: string }[];
  limits: string[];
}

/** What the page by place can and cannot say. Shown at the top of the page and carried in the JSON. */
export const PLACES_LIMITS = [
  LIMITS[0]!,
  LIMITS[1]!,
  "We do not name companies. A government's pledge is voluntary and covers routine flaring only.",
  "A country's count is the number of sites this watch has cases for. It is not an estimate of how much that country flares. Countries are listed in alphabetical order, not ranked.",
  "The open public record linked for a flare is another publisher's dataset, cited by the flare's id. It is one snapshot and can be out of date.",
];

const day = (iso: string) => iso.slice(0, 10);
const placeOf = (f: Finding) => f.aoi?.name ?? f.title;

/**
 * The country a case lies in, as its own place name gives it ("Kirkuk District, Kirkuk Governorate (Iraq)"):
 * the same words every other page uses for the place. A case whose name ends in no country falls back to the
 * World Bank's listed name for its registry country code, then to a short table, then to the code.
 */
export function countryNameOf(f: Finding): string {
  const named = /\(([^()]+)\)\s*$/.exec(f.aoi?.name ?? "")?.[1]?.trim();
  if (named && !/^[A-Z]{3}$/.test(named)) return named;
  const code = countryOf(f) ?? (named || undefined);
  return (code && (ZRF_GOVERNMENTS[code]?.listed ?? OTHER_COUNTRIES[code])) ?? code ?? "Country not stated";
}

/** Short names for registry country codes of flaring countries that are not on the endorser list (a place name without a country, "offshore Qatar", needs one). */
const OTHER_COUNTRIES: Readonly<Record<string, string>> = {
  ARE: "United Arab Emirates",
  ARG: "Argentina",
  AUS: "Australia",
  BOL: "Bolivia",
  CHN: "China",
  DZA: "Algeria",
  GHA: "Ghana",
  GNQ: "Equatorial Guinea",
  IND: "India",
  IRN: "Iran",
  KWT: "Kuwait",
  MYS: "Malaysia",
  PAK: "Pakistan",
  QAT: "Qatar",
  SYR: "Syria",
  TCD: "Chad",
  TTO: "Trinidad and Tobago",
  TUN: "Tunisia",
  VEN: "Venezuela",
  VNM: "Vietnam",
  YEM: "Yemen",
};

const lit = (s: PlaceSite, k: "d30" | "d90") => s.nights?.[k].lit ?? -1;
const bySite = (a: PlaceSite, b: PlaceSite) => lit(b, "d90") - lit(a, "d90") || lit(b, "d30") - lit(a, "d30") || (b.strongest?.mw ?? 0) - (a.strongest?.mw ?? 0) || a.caseId.localeCompare(b.caseId);

export interface PlacesOptions {
  /** The pinned flare records, when the mirror holds them: lets a site point at its listed flare. */
  registry?: OperatorRegistry | null;
  now?: Date;
}

export function buildPlacesRecord(findings: readonly Finding[], o: PlacesOptions = {}): PlacesRecord {
  const now = o.now ?? new Date();
  const groups = new Map<string, CountryRow>();
  const fieldCases: PlacesRecord["fieldCases"] = [];
  for (const f of findings) {
    // Withdrawn cases stay on their own pages as a record; they are not listed here.
    if (f.rule.name !== "flaring" || !PUBLIC_STATUSES.includes(f.status) || f.status === "retracted") continue;
    const s = siteRecord(f, day(now.toISOString()));
    if (!s) continue;
    if (!s.perSite) {
      fieldCases.push({ caseId: f.findingId, place: placeOf(f), status: f.status, firstSeen: day(f.createdAt), survey: s.survey, strongest: s.strongest });
      continue;
    }
    // Only the flare's id leaves the match. The name the record carries is dropped here, on purpose.
    const a = o.registry ? proposeAttribution(f, o.registry) : null;
    const publicRecord: PublicRecordPointer | null =
      a?.confidence === "record" && a.asset ? { dataset: "OGIM v3.1", flareId: a.asset.id, publisher: "EDF / MethaneSAT", licence: OGIM.licence, url: OGIM.page } : null;
    const country = countryNameOf(f);
    const g = governmentCommitment(countryOf(f), f.aoi?.name);
    const row = groups.get(country) ?? {
      country,
      endorsement: g ? { title: g.title, listedAs: g.endorser, since: g.since, deadline: g.deadline, url: g.url, textUrl: g.textUrl, retrieved: g.retrieved, sha256: g.sha256 } : null,
      sites: [],
    };
    groups.set(country, row);
    row.sites.push({
      caseId: f.findingId,
      place: placeOf(f),
      lat: s.lat,
      lon: s.lon,
      status: f.status,
      firstSeen: day(f.createdAt),
      nights: s.nights,
      strongest: s.strongest,
      survey: s.survey,
      publicRecord,
      caseUrl: `watch/case/${f.findingId}/`,
      evidenceUrl: `api/ledger/${f.findingId}.json`,
    });
  }
  const countries = [...groups.values()];
  for (const c of countries) c.sites.sort(bySite);
  countries.sort((a, b) => Number(b.endorsement !== null) - Number(a.endorsement !== null) || a.country.localeCompare(b.country));
  fieldCases.sort((a, b) => b.firstSeen.localeCompare(a.firstSeen) || a.caseId.localeCompare(b.caseId));
  const all = countries.flatMap((c) => c.sites);
  const endorsed = countries.filter((c) => c.endorsement);

  return {
    generatedAt: now.toISOString(),
    mode: "places",
    countries,
    fieldCases,
    counts: {
      sites: all.length,
      countries: countries.length,
      endorsedCountries: endorsed.length,
      sitesInEndorsedCountries: endorsed.reduce((n, c) => n + c.sites.length, 0),
      withPublicRecord: all.filter((s) => s.publicRecord).length,
    },
    recordsChecked: !!o.registry,
    sources: [
      { id: ZRF.id, title: `${ZRF.title}: endorsers`, publisher: ZRF.publisher, url: ZRF.url, licence: "World Bank terms and conditions; names of endorsing governments quoted with the source", retrieved: ZRF.retrieved, sha256: ZRF.sha256, use: "Which governments have endorsed the initiative." },
      { id: OGIM.id, title: OGIM.title, publisher: OGIM.publisher, url: OGIM.page, licence: OGIM.licence, published: OGIM.published, retrieved: OGIM.retrieved, sha256: OGIM.sha256, use: "The open public record of listed flares. A site is linked to it by flare id." },
      { id: WORLD_BANK.id, title: WORLD_BANK.title, publisher: WORLD_BANK.publisher, url: WORLD_BANK.page, licence: WORLD_BANK.licence, published: WORLD_BANK.published, retrieved: WORLD_BANK.retrieved, sha256: WORLD_BANK.sha256, use: "A second list of flares: a site is linked to a flare id only where both lists agree about that flare." },
    ],
    limits: PLACES_LIMITS,
  };
}
