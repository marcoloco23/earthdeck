// Who a public record names as the operator at a flare site: two pinned files, read from the same private
// mirror as the flare registry (<ledger dir>/registry/, src/clients/flareRegistry.ts).
//
//  - OGIM v3.1 (Oil and Gas Infrastructure Mapping database, Environmental Defense Fund / MethaneSAT; Zenodo,
//    CC BY 4.0), layer `Natural_Gas_Flaring_Detections`: one row per flare site with the operator and the field
//    name. This is the record a case cites. The licence allows a mirrored subset with attribution.
//  - The World Bank's "Flare Volume Estimates by Individual Flare Location 2012–2025" (Global Flaring and
//    Methane Reduction partnership): the origin of those names and the newer of the two. It is the cross-check:
//    where the two files disagree about a flare, the site is not attributed. The World Bank's site terms allow
//    non-commercial use with attribution and say nothing clear about copies, so the file is linked and its
//    hash cited; it is not republished.
//
// Both use the flare ids of the Earth Observation Group's site catalogue (`s_37774`, `m_145`), so a record is
// found by place and its id is checked against the case's own registry evidence.
//
// What the mirror holds is an extract of each file: the eight columns below, tab-separated, one row per flare,
// written by scripts/build-flare-operators.mjs from the pinned original. The extract is pinned by its own hash
// too, so anyone can rebuild it and compare. A missing or altered OGIM extract is an error, never an empty
// registry. Without the World Bank extract nothing can be cross-checked, and no attribution reaches "record".
//
// What these files are, in the World Bank's words: "the flare data has been combined with metadata, obtained
// from several sources. Although the metadata is updated on a regular basis, changes may have taken place since
// the last update." The operator column is one snapshot: it is the same in every year of the file, so it never
// says who ran a site in an earlier year.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { ledgerDir } from "../config.js";
import { OverviewError } from "../errors.js";

export interface OperatorSource {
  /** Short id used in evidence (`source`). */
  id: "ogim" | "worldbank-gfmr";
  title: string;
  publisher: string;
  /** The original file. */
  url: string;
  /** Where the publisher describes it. */
  page: string;
  /** SHA-256 of the original file. */
  sha256: string;
  /** The date the publisher gives the file. */
  published: string;
  retrieved: string;
  licence: string;
  /** Required credit line. */
  credit: string;
  /** The extract in the mirror: its name and its own SHA-256. */
  extract: { name: string; sha256: string };
}

export const OGIM: OperatorSource = {
  id: "ogim",
  title: "Oil and Gas Infrastructure Mapping (OGIM) database v3.1, layer Natural_Gas_Flaring_Detections",
  publisher: "Environmental Defense Fund / MethaneSAT",
  url: "https://zenodo.org/records/24505991/files/OGIM_v3.1.gpkg?download=1",
  page: "https://doi.org/10.5281/zenodo.24505991",
  sha256: "c782abe323389ad98e7eb168deea1e618a32f7d944ba0d977af90df0240538d6",
  published: "2026-11-24",
  retrieved: "2026-12-24",
  licence: "CC BY 4.0",
  credit: "Oil and Gas Infrastructure Mapping (OGIM) database v3.1, Environmental Defense Fund and MethaneSAT, CC BY 4.0",
  extract: { name: "ogim-v3.1-flare-operators.tsv", sha256: "9e41f0b1f18bd73a29da75c741ae97a7eb80379da6be444a6822bc044eb6a33d" },
};

export const WORLD_BANK: OperatorSource = {
  id: "worldbank-gfmr",
  title: "Flare Volume Estimates by Individual Flare Location 2012–2025",
  publisher: "World Bank, Global Flaring and Methane Reduction partnership",
  url: "https://thedocs.worldbank.org/en/doc/b34e0c054bb3fe3695e70154c28eef3f-0400072026/related/Flare-Volume-Estimates-by-individual-Flare-Location-2012-2025.xlsx",
  page: "https://www.worldbank.org/en/programs/gasflaringreduction/global-flaring-data",
  sha256: "8b6052d23c09584d5964d6549026961b5ee8529b9b882edb4073fd6e9bc40354",
  published: "2026-09-12",
  retrieved: "2026-12-24",
  licence: "World Bank terms and conditions: non-commercial use with attribution; no licence stated on the file",
  credit: "World Bank Global Flaring and Methane Reduction partnership, Global Gas Flaring Tracker data. The World Bank Group authorizes the use of this material subject to the terms and conditions on its website.",
  extract: { name: "worldbank-2025-flare-operators.tsv", sha256: "1bd9b3930f8ed1f123849464bf6c2ccd73af9f6bc40d525e9d7a1a826b6fb9ad" },
};

/** One flare site as a file lists it. */
export interface OperatorRecord {
  /** The flare id both files share with the Earth Observation Group's catalogue. */
  id: string;
  lat: number;
  lon: number;
  country: string;
  /** As printed; null when the file names none ("N/A", "NA", "0", blank). */
  operator: string | null;
  /** The field or facility name; null when the file names none. */
  field: string | null;
  /** "OIL" | "GAS" | "LNG" | … as printed. */
  type: string | null;
  /** "ONSHORE" | "OFFSHORE" as printed. */
  setting: string | null;
}

export const EXTRACT_COLUMNS = ["id", "lat", "lon", "country", "operator", "field", "type", "setting"] as const;

/** What the files write where they know nothing. */
const blank = (s: string | undefined): string | null => {
  const t = (s ?? "").trim();
  return t === "" || /^(n\/?a|0|none|unknown)$/i.test(t) ? null : t;
};

/** Parse an extract (header row, then one flare per line, tab-separated). Throws on anything else. */
export function parseOperatorExtract(tsv: string): OperatorRecord[] {
  const lines = tsv.split("\n");
  if (lines[0]?.trim() !== EXTRACT_COLUMNS.join("\t")) throw new OverviewError(`unexpected operator extract: the first line is not ${EXTRACT_COLUMNS.join(", ")}`);
  const out: OperatorRecord[] = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const c = line.split("\t");
    const lat = Number(c[1]);
    const lon = Number(c[2]);
    if (!c[0] || !Number.isFinite(lat) || !Number.isFinite(lon)) throw new OverviewError(`unexpected operator extract: bad row "${line.slice(0, 80)}"`);
    out.push({ id: c[0], lat, lon, country: (c[3] ?? "").trim(), operator: blank(c[4]), field: blank(c[5]), type: blank(c[6]), setting: blank(c[7]) });
  }
  return out;
}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** The extract from the mirror (`<name>.gz` or `<name>`), or null when absent or not the pinned bytes. */
export function mirroredExtract(s: OperatorSource, dir = join(ledgerDir(), "registry")): string | null {
  for (const [ext, open] of [[".gz", gunzipSync], ["", (b: Buffer) => b]] as const) {
    const path = join(dir, s.extract.name + ext);
    if (!existsSync(path)) continue;
    try {
      const b = open(readFileSync(path));
      if (sha256(b) === s.extract.sha256) return b.toString("utf8");
    } catch {
      /* damaged copy: as good as none */
    }
  }
  return null;
}

export interface OperatorRegistry {
  ogim: readonly OperatorRecord[];
  /** Null when the World Bank extract is not in the mirror: attribution then stops at "likely". */
  worldBank: readonly OperatorRecord[] | null;
}

/** Both files from the mirror. The OGIM extract must be there; the World Bank one may be missing. */
export function operatorRegistry(dir?: string): OperatorRegistry {
  const ogim = mirroredExtract(OGIM, dir);
  if (ogim === null) {
    throw new OverviewError(
      `operator file ${OGIM.extract.name} is not in the mirror: build it with scripts/build-flare-operators.mjs from ${OGIM.url} and put it in the ledger folder under registry/ (SHA-256 ${OGIM.extract.sha256})`,
    );
  }
  const wb = mirroredExtract(WORLD_BANK, dir);
  return { ogim: parseOperatorExtract(ogim), worldBank: wb === null ? null : parseOperatorExtract(wb) };
}
