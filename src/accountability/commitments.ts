// Public commitments a flare site's operator, or the government of the place, has made about flaring.
// First list: the World Bank's "Zero Routine Flaring by 2030" initiative (ZRF), copied name for name from
// the endorser page on the day in `retrieved`; `sha256` is the page as it was served that day.
//
// What an endorsement is, in the initiative's own words (initiative text and FAQ, same site):
//   - it "pertains to routine flaring and not to flaring for safety reasons or non-routine flaring";
//   - companies commit for the "oil fields they operate", "no later than 2030";
//   - "The Initiative is not legally binding", "voluntary and does not include any enforcement measures or penalties".
// A heat sensor cannot tell routine flaring from safety flaring, so a listed commitment beside a lit site
// is context, never a finding that the commitment was broken (docs/accountability.md, rule 4).
//
// The World Bank publishes no endorsement date per endorser. `since` is set only where its own programme
// page states the day; everywhere else the date is unknown and shown as such.
//
// Matching is deliberately narrow: an operator carries a company's commitment only when the public record
// names that company as the operator, under one of the spellings in `match`. A joint venture whose record
// names no endorser carries none, whoever owns it. Successor companies are not guessed.

export interface CommitmentList {
  id: string;
  title: string;
  publisher: string;
  /** Where the list of endorsers is published. */
  url: string;
  /** Where the commitment's wording is published. */
  textUrl: string;
  retrieved: string;
  /** SHA-256 of `url` as served on `retrieved`. */
  sha256: string;
  /** What is promised, in the publisher's words (short quotes). */
  promise: string;
  /** What it does not cover or cannot do, in the publisher's words. */
  limits: string;
  deadline: string;
}

export const ZRF: CommitmentList = {
  id: "zrf-2030",
  title: "Zero Routine Flaring by 2030",
  publisher: "World Bank",
  url: "https://www.worldbank.org/en/programs/zero-routine-flaring-by-2030/endorsers",
  textUrl: "https://www.worldbank.org/en/programs/zero-routine-flaring-by-2030/initiative-text",
  retrieved: "2026-12-24",
  sha256: "44a205eac3dbac0a19aa74c40ee3d22df7096d13089b6e95c89a449db6bc787c",
  promise: "Endorsers “agree to cooperate to eliminate routine flaring no later than 2030”; oil companies commit for the oil fields they operate and to report their flaring every year.",
  limits: "It “pertains to routine flaring and not to flaring for safety reasons or non-routine flaring”, and it “is not legally binding”.",
  deadline: "2030-12-31",
};

export interface CompanyEndorser {
  /** As the list prints it. */
  listed: string;
  /** The day of endorsement where the World Bank's programme page states one. */
  since?: string;
  /** An earlier date the list itself notes ("Committed to ZRF by 2025"). */
  ownDeadline?: string;
  /** Names an operator record must carry, as whole words, to be this endorser (lower case, no punctuation). */
  match: readonly string[];
}

// 60 oil companies, in the list's order of reading. `match` holds the listed name and the spellings operator
// registries use for the same company; a subsidiary that carries the group's name ("Shell Petroleum Development
// Company of Nigeria") matches through that word. A subsidiary under another name (Agip, Mobil Producing Nigeria)
// is left out on purpose: such companies are sold, and the name then says nothing about the group. Short names
// (bp, Eni, Shell) match as whole words only, never as a fragment of another word.
export const ZRF_COMPANIES: readonly CompanyEndorser[] = [
  { listed: "ADNOC", match: ["adnoc", "abu dhabi national oil company"] },
  { listed: "bp", match: ["bp"] },
  { listed: "Cairn Energy", match: ["cairn energy"] },
  { listed: "Cepsa", match: ["cepsa"] },
  { listed: "Chevron", match: ["chevron"] },
  { listed: "Chord Energy", match: ["chord energy"] },
  { listed: "Civitas Resources", match: ["civitas resources", "civitas"] },
  { listed: "ConocoPhillips", match: ["conocophillips"] },
  { listed: "Ecopetrol", match: ["ecopetrol"] },
  { listed: "Eni", match: ["eni"] },
  { listed: "Entreprise Tunisienne d’Activités Pétrolières", match: ["entreprise tunisienne d activites petrolieres", "etap"] },
  { listed: "EOG Resources", ownDeadline: "2025", match: ["eog resources", "eog"] },
  { listed: "Equinor", match: ["equinor"] },
  { listed: "ExxonMobil", match: ["exxonmobil", "exxon mobil", "exxon"] },
  { listed: "Frontier Oil Limited", match: ["frontier oil limited", "frontier oil"] },
  { listed: "Galp Energia", match: ["galp energia", "galp"] },
  { listed: "Gazprom Neft", match: ["gazprom neft", "gazpromneft"] },
  { listed: "Harbour Energy", match: ["harbour energy"] },
  { listed: "Hess Corporation", ownDeadline: "the end of 2025", match: ["hess corporation", "hess"] },
  { listed: "Ithaca Energy", match: ["ithaca energy"] },
  { listed: "KazMunayGas", match: ["kazmunaygas", "kazmunaigas"] },
  { listed: "KazPetrol Group", match: ["kazpetrol group", "kazpetrol"] },
  { listed: "Kuwait Oil Company", match: ["kuwait oil company"] },
  { listed: "LUKOIL", match: ["lukoil"] },
  { listed: "MOL Group", match: ["mol group"] },
  { listed: "Neptune Energy", since: "2021-10-21", match: ["neptune energy"] },
  { listed: "Niger Delta Petroleum Resources Ltd.", match: ["niger delta petroleum resources"] },
  { listed: "Nigerian National Petroleum Corporation (NNPC)", match: ["nigerian national petroleum corporation", "nigerian national petroleum company", "nnpc"] },
  { listed: "Nile Petroleum Corporation", match: ["nile petroleum corporation", "nilepet"] },
  { listed: "Oando Energy Resources", match: ["oando energy resources", "oando"] },
  { listed: "Occidental", match: ["occidental", "oxy"] },
  { listed: "Oil India Limited", match: ["oil india limited", "oil india"] },
  { listed: "OMV Group", match: ["omv group", "omv"] },
  { listed: "ONGC", match: ["ongc", "oil and natural gas corporation"] },
  { listed: "Pan Ocean Oil Corporation Ltd.", match: ["pan ocean oil corporation", "pan ocean oil"] },
  { listed: "Pemex", match: ["pemex", "petroleos mexicanos"] },
  { listed: "Pertamina", match: ["pertamina"] },
  { listed: "Petroecuador", match: ["petroecuador"] },
  { listed: "Petrobras", match: ["petrobras", "petroleo brasileiro"] },
  { listed: "Petroleum Development Oman (PDO)", match: ["petroleum development oman", "pdo"] },
  { listed: "Petronas", since: "2021-11-04", match: ["petronas"] },
  { listed: "Pioneer Natural Resources", since: "2021-09-09", match: ["pioneer natural resources"] },
  { listed: "QatarEnergy", since: "2021-03-17", match: ["qatarenergy", "qatar energy", "qatar petroleum"] },
  { listed: "Range Resources", match: ["range resources"] },
  { listed: "Repsol", match: ["repsol"] },
  { listed: "Santos", match: ["santos ltd", "santos limited", "santos"] },
  { listed: "Saudi Aramco", since: "2019-11-06", match: ["saudi aramco", "saudi arabian oil company", "aramco"] },
  { listed: "Seplat Petroleum Development Company Plc", match: ["seplat petroleum development company", "seplat energy", "seplat"] },
  { listed: "Savannah Energy", match: ["savannah energy"] },
  { listed: "Shell", ownDeadline: "2025", match: ["shell"] },
  { listed: "SOCAR", match: ["socar", "state oil company of azerbaijan republic", "state oil company of the azerbaijan republic"] },
  { listed: "Societé Nationale des Hydrocarbures (SNH)", match: ["societe nationale des hydrocarbures", "snh"] },
  { listed: "Societé Nationale des Petroles du Congo (SNPC)", match: ["societe nationale des petroles du congo", "snpc"] },
  { listed: "Sonangol", match: ["sonangol"] },
  { listed: "Sonatrach", match: ["sonatrach"] },
  { listed: "TotalEnergies", match: ["totalenergies", "total energies"] },
  { listed: "Uzbekneftegaz", match: ["uzbekneftegaz"] },
  { listed: "Vista", match: ["vista energy", "vista oil gas", "vista oil and gas"] },
  { listed: "Wintershall Dea", match: ["wintershall dea"] },
  { listed: "Woodside", match: ["woodside"] },
];

/** 37 governments as listed, keyed by the country code the flare registry uses (three sub-national endorsers by their own key). */
export const ZRF_GOVERNMENTS: Readonly<Record<string, { listed: string; since?: string }>> = {
  AGO: { listed: "Angola" },
  AZE: { listed: "Azerbaijan" },
  BHR: { listed: "Bahrain" },
  BRA: { listed: "Brazil" },
  "USA-CA": { listed: "California (U.S.)" },
  CMR: { listed: "Cameroon" },
  CAN: { listed: "Canada" },
  COL: { listed: "Colombia", since: "2023-03-09" },
  "USA-CO": { listed: "Colorado (U.S.)" },
  COG: { listed: "Republic of Congo" },
  DNK: { listed: "Denmark" },
  ECU: { listed: "Ecuador" },
  EGY: { listed: "Egypt" },
  FRA: { listed: "France" },
  GAB: { listed: "Gabon" },
  DEU: { listed: "Germany" },
  IDN: { listed: "Indonesia" },
  IRQ: { listed: "Iraq" },
  KAZ: { listed: "Kazakhstan" },
  LBY: { listed: "Libya" },
  MAR: { listed: "Morocco" },
  MEX: { listed: "Mexico" },
  NLD: { listed: "Netherlands" },
  NZL: { listed: "New Zealand" },
  NER: { listed: "Niger" },
  NGA: { listed: "Nigeria" },
  NOR: { listed: "Norway" },
  OMN: { listed: "Oman" },
  PER: { listed: "Peru" },
  RUS: { listed: "Russia" },
  SAU: { listed: "Saudi Arabia" },
  SSD: { listed: "South Sudan" },
  TKM: { listed: "Turkmenistan" },
  GBR: { listed: "United Kingdom" },
  USA: { listed: "United States of America" },
  UZB: { listed: "Uzbekistan" },
  "AUS-WA": { listed: "Western Australia" },
};

export interface Commitment {
  list: string;
  title: string;
  /** Who made it: the operator's company, or the government of the country the site lies in. */
  by: "operator" | "government";
  /** The endorser as the list prints it. */
  endorser: string;
  /** The spelling in the operator record that matched (operator commitments only). */
  matched?: string;
  since: string | null;
  deadline: string;
  ownDeadline?: string;
  url: string;
  textUrl: string;
  retrieved: string;
  sha256: string;
}

/** Lower case, accents and punctuation removed, "&" as "and": the form `match` spellings are written in. */
export function normalName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const commitmentOf = (by: Commitment["by"], endorser: string, since: string | undefined, extra: Partial<Commitment> = {}): Commitment => ({
  list: ZRF.id,
  title: ZRF.title,
  by,
  endorser,
  since: since ?? null,
  deadline: ZRF.deadline,
  url: ZRF.url,
  textUrl: ZRF.textUrl,
  retrieved: ZRF.retrieved,
  sha256: ZRF.sha256,
  ...extra,
});

/**
 * The company commitments an operator name carries: every endorser one of whose spellings appears in the name
 * as whole words. Two different endorsers in one name (a joint venture named after both) are both returned.
 */
export function operatorCommitments(operator: string): Commitment[] {
  const name = ` ${normalName(operator)} `;
  const out: Commitment[] = [];
  for (const c of ZRF_COMPANIES) {
    const hit = c.match.find((m) => name.includes(` ${m} `));
    if (hit) out.push(commitmentOf("operator", c.listed, c.since, { matched: hit, ...(c.ownDeadline ? { ownDeadline: c.ownDeadline } : {}) }));
  }
  return out;
}

/**
 * The commitment of the government of the country a site lies in: by the flare registry's country code, or,
 * for a case without one, by the country its place name ends with ("Basra Governorate (Iraq)"), which must be
 * a listed name exactly.
 */
export function governmentCommitment(country: string | undefined, place?: string): Commitment | null {
  const named = /\(([^()]+)\)\s*$/.exec(place ?? "")?.[1]?.replace(/^United States$/, "United States of America");
  const g = (country ? ZRF_GOVERNMENTS[country.replace(/CROP$/, "")] : undefined) ?? (named ? Object.values(ZRF_GOVERNMENTS).find((x) => x.listed === named) : undefined);
  return g ? commitmentOf("government", g.listed, g.since) : null;
}
