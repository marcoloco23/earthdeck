// attribute(site): which operator a public record names for the flare at these coordinates, and how sure
// that is. Pure; the records come from operators.ts.
//
//   record   a listed flare within 1 km names an operator in OGIM, and the World Bank's current file names
//            the same operator for the same flare id;
//   likely   the same, but the World Bank's file could not be compared (not in the mirror, or it does not
//            list the flare); or no listed flare within 1 km, while every listed flare within 5 km names one
//            and the same operator in both files;
//   unknown  everything else, with the reason: nothing listed within 5 km, the record names no operator,
//            two records in range name different operators, or the two files disagree.
//
// It refuses rather than guesses: "unknown" is the answer whenever two readings are possible. Only "record"
// is ever shown with a name on the public site or written into a notice (docs/accountability.md).
// The files name an operator, not owners: neither has ownership shares, so `owners` is never filled here.

import { kmBetween, MATCH_KM } from "../clients/vnf.js";
import { normalName } from "./commitments.js";
import { OGIM, WORLD_BANK, type OperatorRecord, type OperatorRegistry } from "./operators.js";

/** A listed flare this close is the site itself (the flare rule's own matching distance). */
export const RECORD_KM = MATCH_KM;
/** Listed flares this close are neighbours: enough for "likely" when they all name one operator. */
export const NEIGHBOUR_KM = 5;

export interface Attribution {
  confidence: "record" | "likely" | "unknown";
  /** As the record prints it (the World Bank's spelling where both files name it). */
  operator?: string;
  /** Not available from these files; kept so a source with ownership shares can fill it. */
  owners?: { name: string; share?: number }[];
  /** The listed flare the attribution rests on. */
  asset?: { id: string; name: string | null; type: string | null; setting: string | null; country: string; lat: number; lon: number };
  /** The file the record is cited from, and its date. */
  source: string;
  sourceDate: string;
  /** What the second file says about the same flare id; null when it could not be asked. */
  crossCheck: null | { source: string; sourceDate: string; listed: boolean; operator: string | null; agrees: boolean };
  method: "flare-record" | "neighbouring-flares" | "none";
  /** From the site to the listed flare, in km (2 decimals). */
  distanceKm: number | null;
  /** Why this is not "record", in one plain sentence. */
  reason?: string;
}

interface Site {
  lat: number;
  lon: number;
  /** The catalogue id the case's own registry evidence holds, when it has one. */
  catalogueId?: string;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const same = (a: string, b: string) => normalName(a) === normalName(b);
const distinct = (names: string[]) => names.filter((n, i) => names.findIndex((m) => same(m, n)) === i);

function within(site: Site, records: readonly OperatorRecord[], km: number): { r: OperatorRecord; km: number }[] {
  const out: { r: OperatorRecord; km: number }[] = [];
  for (const r of records) {
    if (Math.abs(r.lat - site.lat) * 110 > km) continue;
    const d = kmBetween(site.lat, site.lon, r.lat, r.lon);
    if (d <= km) out.push({ r, km: d });
  }
  return out.sort((a, b) => a.km - b.km || a.r.id.localeCompare(b.r.id));
}

const assetOf = (r: OperatorRecord): NonNullable<Attribution["asset"]> => ({ id: r.id, name: r.field, type: r.type, setting: r.setting, country: r.country, lat: r.lat, lon: r.lon });

export function attribute(site: Site, reg: OperatorRegistry): Attribution {
  const base = { source: OGIM.id, sourceDate: OGIM.published };
  const unknown = (reason: string, extra: Partial<Attribution> = {}): Attribution => ({ confidence: "unknown", ...base, crossCheck: null, method: "none", distanceKm: null, reason, ...extra });

  const near = within(site, reg.ogim, NEIGHBOUR_KM);
  if (near.length === 0) return unknown(`No listed flare within ${NEIGHBOUR_KM} km of this spot.`);
  const at = near.filter((x) => x.km <= RECORD_KM);

  /** The World Bank's row for the same flare id, if it lies where OGIM puts it. */
  const second = (r: OperatorRecord): Attribution["crossCheck"] => {
    if (!reg.worldBank) return null;
    const wb = reg.worldBank.find((w) => w.id === r.id && kmBetween(w.lat, w.lon, r.lat, r.lon) <= RECORD_KM);
    const agrees = !!wb?.operator && !!r.operator && same(wb.operator, r.operator);
    return { source: WORLD_BANK.id, sourceDate: WORLD_BANK.published, listed: !!wb, operator: wb?.operator ?? null, agrees };
  };

  if (at.length > 0) {
    const pick = at.find((x) => x.r.id === site.catalogueId) ?? at[0]!;
    const found = { asset: assetOf(pick.r), method: "flare-record" as const, distanceKm: round2(pick.km) };
    const named = distinct(at.map((x) => x.r.operator).filter((o): o is string => o !== null));
    if (named.length > 1) return unknown(`Listed flares within ${RECORD_KM} km of this spot name different operators (${named.join("; ")}).`, found);
    if (!pick.r.operator) return unknown("The listed flare at this spot names no operator.", found);
    const cc = second(pick.r);
    if (cc === null) return { confidence: "likely", operator: pick.r.operator, ...base, ...found, crossCheck: null, reason: "The World Bank's file was not available to compare." };
    if (!cc.listed) return { confidence: "likely", operator: pick.r.operator, ...base, ...found, crossCheck: cc, reason: "The World Bank's current file does not list this flare." };
    if (!cc.agrees) {
      return unknown(`The two files disagree about this flare: OGIM names ${pick.r.operator}, the World Bank's file names ${cc.operator ?? "no operator"}.`, { ...found, crossCheck: cc });
    }
    return { confidence: "record", operator: cc.operator!, ...base, ...found, crossCheck: cc };
  }

  // No record of this spot itself. Neighbours count only when every one of them names the same operator.
  const nearest = near[0]!;
  const found = { asset: assetOf(nearest.r), method: "neighbouring-flares" as const, distanceKm: round2(nearest.km) };
  const far = `The nearest listed flare is ${found.distanceKm} km away, too far to be this site`;
  if (near.some((x) => !x.r.operator)) return unknown(`${far}, and not every listed flare within ${NEIGHBOUR_KM} km names an operator.`, found);
  const named = distinct(near.map((x) => x.r.operator!));
  if (named.length > 1) return unknown(`${far}, and listed flares within ${NEIGHBOUR_KM} km name different operators (${named.join("; ")}).`, found);
  const checks = near.map((x) => second(x.r));
  if (checks.some((c) => c !== null && c.listed && !c.agrees)) return unknown(`${far}, and the two files disagree about a listed flare within ${NEIGHBOUR_KM} km.`, { ...found, crossCheck: checks[0]! });
  return {
    confidence: "likely",
    operator: checks[0]?.operator ?? nearest.r.operator!,
    ...base,
    ...found,
    crossCheck: checks[0] ?? null,
    reason: `${far}; every listed flare within ${NEIGHBOUR_KM} km (${near.length}) names the same operator.`,
  };
}
