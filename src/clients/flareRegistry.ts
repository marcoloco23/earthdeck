// The files that decide whether a hot spot is a registered gas flare, pinned by SHA-256.
//
//  - EOG annual flare summaries 2024 and 2023 (KML: type, volume and flame temperature per site,
//    including the hot spots EOG could not type). EOG's own links to them return 404 since 2026;
//    `url` is the Internet Archive's byte-exact capture, checked against the pinned hash. On every
//    typed 2024 site it equals the spreadsheet EOG still serves (`publisherUrl`; compared 2026-12-22).
//  - EOG's multi-year site catalogue MYC25Q4, 2012–2025 (Zenodo DOI, hash published with it).
//    Upstream flares only, no temperature — so it says "this site is known", not "this is a flame".
//
// Copies live, gzipped, under <ledger dir>/registry/, which the runner syncs with the private state
// bucket. The catalogue is downloaded when missing. The two KMLs are not: the Internet Archive
// refuses this program as bot traffic (429, seen 2026-12-22), and that is its call. A person
// downloads them once from `url` and puts them in that folder; only the pinned bytes are accepted.
//
// We do not publish the copies — EOG states no redistribution terms for the annual KMLs — a case
// cites the public URL and the hash instead. A file that is missing or does not match its hash is
// an error, never an empty registry.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { ledgerDir, USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";

export interface RegistryFile {
  name: string;
  /** Returns the hashed bytes. */
  url: string;
  /** The publisher's own current copy of the same records. */
  publisherUrl: string;
  sha256: string;
  retrieved: string;
  licence: string;
  /** Its host does not serve programs: a person puts it in the mirror. */
  byHand?: true;
}

const EOG_FILES = "https://eogdata.mines.edu/global_flare_data";
const EOG_TERMS = "no licence stated on the file; public EOG download, credit required";

export const VNF_2024: RegistryFile = {
  name: "2024_flare_summary_v20250730_j01.kml",
  url: `https://web.archive.org/web/20260411015636id_/${EOG_FILES}/2024_flare_summary_v20250730_j01.kml`,
  publisherUrl: `${EOG_FILES}/VIIRS_Global_flaring_d.7_slope_0.029353_2024_v20240730_web_IDmatch.xlsx`,
  sha256: "69496f8ea065f81919e22e5845c049cf3f1bdae35674411592c3d704debc13b1",
  retrieved: "2026-12-22",
  licence: EOG_TERMS,
  byHand: true,
};
export const VNF_2023: RegistryFile = {
  name: "2023_flare_summary_v20240314_npp.kml",
  url: `https://web.archive.org/web/20260411015623id_/${EOG_FILES}/2023_flare_summary_v20240314_npp.kml`,
  publisherUrl: `${EOG_FILES}/VIIRS_Global_flaring_d.7_slope_0.029353_2023_v20230614_web_IDmatch.xlsx`,
  sha256: "23055cd8e6925e9930bd313abbdc16230e0ac84438c5df1ee6a11abad8239927",
  retrieved: "2026-12-22",
  licence: EOG_TERMS,
  byHand: true,
};
export const FLARE_CATALOGUE: RegistryFile = {
  name: "annual_flare_site_records.csv",
  url: "https://zenodo.org/records/23091822/files/annual_flare_site_records.csv?download=1",
  publisherUrl: "https://doi.org/10.5281/zenodo.23091822",
  sha256: "a462555fcb03ecfa37bb1e04ed28127121bcdaaefa3c8a04a790f291eb2001cb",
  retrieved: "2026-12-22",
  licence: "CC BY-NC 4.0",
};

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const mirrorDir = () => join(ledgerDir(), "registry");

/** The mirrored file (`<name>.gz` or `<name>`), or null when absent or not the pinned bytes. */
export function mirroredText(f: RegistryFile): string | null {
  for (const [ext, open] of [[".gz", gunzipSync], ["", (b: Buffer) => b]] as const) {
    const path = join(mirrorDir(), f.name + ext);
    if (!existsSync(path)) continue;
    try {
      const b = open(readFileSync(path));
      if (sha256(b) === f.sha256) return b.toString("utf8");
    } catch {
      /* damaged copy: as good as none */
    }
  }
  return null;
}

/** The file's text, from the mirror or (where a program may fetch it) its URL — only ever the pinned bytes. */
export async function registryText(f: RegistryFile): Promise<string> {
  const held = mirroredText(f);
  if (held !== null) return held;
  if (f.byHand) throw new OverviewError(`flare registry file ${f.name} is not in the mirror: download ${f.url} once and put it in the ledger folder under registry/ (SHA-256 ${f.sha256})`);
  const res = await fetch(f.url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new OverviewError(`flare registry file ${f.name} not available (${res.status})`, res.status);
  const b = Buffer.from(await res.arrayBuffer());
  if (sha256(b) !== f.sha256) throw new OverviewError(`flare registry file ${f.name} does not match its pinned SHA-256 (got ${sha256(b).slice(0, 12)}…)`);
  // Only beside an existing ledger: a plain MCP session must not create folders where it runs.
  if (existsSync(ledgerDir())) {
    try {
      mkdirSync(mirrorDir(), { recursive: true });
      const path = join(mirrorDir(), `${f.name}.gz`);
      writeFileSync(`${path}.tmp`, gzipSync(b, { level: 9 }));
      renameSync(`${path}.tmp`, path);
    } catch {
      /* the mirror is a convenience; the bytes in hand are verified */
    }
  }
  return b.toString("utf8");
}

/** One site of the multi-year catalogue, its 14 annual rows folded. */
export interface CatalogueSite {
  id: string;
  /** "oil" | "gas" | "mixed-unknown" */
  type: string;
  country: string;
  lat: number;
  lon: number;
  /** Years with at least one satellite detection, ascending. */
  activeYears: number[];
  /** Flared volume in the last active year (billion m³); 0 when never active. */
  bcm: number;
}

/** Parse `annual_flare_site_records.csv` (one row per site and year, no quoted fields). */
export function parseFlareCatalogue(csv: string): CatalogueSite[] {
  const lines = csv.split("\n");
  const head = lines[0]!.trim().split(",");
  const col = (n: string) => {
    const i = head.indexOf(n);
    if (i < 0) throw new OverviewError(`unexpected flare catalogue: no column "${n}"`);
    return i;
  };
  const [id, year, lat, lon, iso, cls, det, bcm] = ["flare_id", "year", "lat", "lon", "country_iso", "upstream_class", "n_det", "bcm"].map(col) as [number, number, number, number, number, number, number, number];
  const sites = new Map<string, CatalogueSite>();
  for (const line of lines.slice(1)) {
    const c = line.trim().split(",");
    if (c.length < head.length) continue;
    let s = sites.get(c[id]!);
    if (!s) sites.set(c[id]!, (s = { id: c[id]!, type: c[cls]!, country: c[iso]!, lat: Number(c[lat]), lon: Number(c[lon]), activeYears: [], bcm: 0 }));
    if (Number(c[det]) > 0) {
      s.activeYears.push(Number(c[year])); // rows are in year order
      s.bcm = Number(c[bcm]);
    }
  }
  return [...sites.values()];
}

/** Registry country codes → names (contested areas left out), for hot spots at sea where no administrative area answers. */
export const COUNTRY_NAMES: Readonly<Record<string, string>> = {
  AGO: "Angola", ALB: "Albania", ARE: "United Arab Emirates", ARG: "Argentina", AUS: "Australia", AZE: "Azerbaijan", BGD: "Bangladesh", BGR: "Bulgaria", BHR: "Bahrain",
  BLR: "Belarus", BLZ: "Belize", BOL: "Bolivia", BRA: "Brazil", BRN: "Brunei", CAN: "Canada", CHL: "Chile", CHN: "China", CIV: "Côte d'Ivoire",
  CMR: "Cameroon", COD: "DR Congo", COG: "Congo-Brazzaville", COL: "Colombia", CUB: "Cuba", CZE: "Czech Republic", DEU: "Germany", DNK: "Denmark",
  DOM: "Dominican Republic", DZA: "Algeria", ECU: "Ecuador", EGY: "Egypt", ERI: "Eritrea", ESP: "Spain", ETH: "Ethiopia", FRA: "France", GAB: "Gabon",
  GBR: "United Kingdom", GEO: "Georgia", GHA: "Ghana", GNQ: "Equatorial Guinea", GRC: "Greece", GTM: "Guatemala", GUY: "Guyana", HRV: "Croatia", HUN: "Hungary",
  IDN: "Indonesia", IND: "India", IRN: "Iran", IRQ: "Iraq", ISR: "Israel", ITA: "Italy", JOR: "Jordan", JPN: "Japan", KAZ: "Kazakhstan", KEN: "Kenya", KGZ: "Kyrgyzstan",
  KHM: "Cambodia", KOR: "South Korea", KWT: "Kuwait", KWTCROP: "Kuwait", LBY: "Libya", MAR: "Morocco", MEX: "Mexico", MMR: "Myanmar", MNG: "Mongolia", MOZ: "Mozambique",
  MRT: "Mauritania", MYS: "Malaysia", NER: "Niger", NGA: "Nigeria", NLD: "Netherlands", NOR: "Norway", NZL: "New Zealand", OMN: "Oman", PAK: "Pakistan", PAN: "Panama",
  PER: "Peru", PHL: "Philippines", PNG: "Papua New Guinea", POL: "Poland", QAT: "Qatar", ROU: "Romania", RUS: "Russia", RWA: "Rwanda",
  SAU: "Saudi Arabia", SAUCROP: "Saudi Arabia", SAUKWTNZ: "Saudi-Kuwait Neutral Zone", SDN: "Sudan", SEN: "Senegal", SGP: "Singapore", SOM: "Somalia", SRB: "Serbia",
  SVK: "Slovakia", SWE: "Sweden", SYR: "Syria", TCD: "Chad", THA: "Thailand", TKM: "Turkmenistan", TTO: "Trinidad and Tobago", TUN: "Tunisia", TUR: "Turkey",
  TZA: "Tanzania", UKR: "Ukraine", USA: "United States", UZB: "Uzbekistan", VEN: "Venezuela", VNM: "Vietnam", YEM: "Yemen",
  ZAF: "South Africa", ZWE: "Zimbabwe",
};
