// indicator_trend@2.0 — yearly world statistics (Living Planet Index, Red List Index, fish stocks,
// ocean pH, tree cover loss, marine protected areas). These are not detections: a publisher
// releases a number, and the case reports it as a *statistic*. When a recent release brings a
// year this watch has not reported and the ten years up to it moved one way by more than the
// series' own rounding, one case opens for that indicator-year.
//
//   • Unit, release date and citation come from the source's metadata, never from our registry.
//   • A difference no larger than one step of the last published decimal is rounding, not a change.
//   • There is no second measurement and none is claimed: `independence: "statistic"` says the
//     signal is the source's own release record.
//   • No sweep-day context (El Niño, current events): the number describes an earlier year.
//   • `review` reads the source again for every open case: a revised value or a newer year closes it.
//
// Stable case scheme (the kernel keys cases by rule + AOI): one AOI per indicator with
// cooldownDays 1; evidence id `owid-<slug>-<year>`; observedAt `<year>-01-01T00:00:00Z`. Detect
// reads earlier cases from `ledger_list`; a year once reported is never re-opened, except when
// its case expired unpublished or was a closed case of version 1.0. If the ledger read fails the pair is a gap, never a duplicate.

import type { OwidStatistic } from "../../clients/owid.js";
import { PUBLIC_STATUSES, TERMINAL_STATUSES, type Evidence, type Status } from "../../ledger/schema.js";
import { round } from "../../series.js";
import { shared } from "./indicatorThreshold.js";
import { dayStart, defineRule, num, type Candidate, type CaseReview, type Confirmation, type RuleContext } from "./types.js";

interface LedgerListResult {
  findings: { observedAt: string; status: Status; rule: string }[];
}

/** Plain-language tails for the tracked indicators: [worsening, improving]. */
const PLAIN: Record<string, [string, string]> = {
  "global-living-planet-index": ["monitored wildlife populations are smaller on average", "monitored wildlife populations are larger on average"],
  "red-list-index": ["species are closer to extinction overall", "species are further from extinction overall"],
  "fish-stocks-within-sustainable-levels": ["a smaller share of fish stocks is fished sustainably", "a larger share of fish stocks is fished sustainably"],
  "seawater-ph": ["the water has become more acidic", "the water has become less acidic"],
  "tree-cover-loss": ["the world loses more tree cover a year", "the world loses less tree cover a year"],
  "marine-protected-areas": ["less of the ocean is protected", "more of the ocean is protected"],
};

/** Readable number: 29.6 million, 64.5, 0.74, 8.042. */
export function fmtValue(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${round(v / 1e6, 1)} million`;
  if (a >= 1000) return Math.round(v).toLocaleString("en-US");
  if (a >= 10) return String(round(v, 1));
  return String(Number(v.toPrecision(4)));
}

/** The source's unit as it reads after a number: "%", " (1970 = 1)"; nothing where the label says it already. */
export const unitText = (unit = "") => (unit === "" || /^(index|pH)$/i.test(unit) ? "" : `${unit.startsWith("%") ? "" : " "}${unit}`);
const withUnit = (v: number, unit: string) => fmtValue(v) + unitText(unit);

/** −1, 0 or 1: how `to` compares with `from`, 0 when the gap is within the series' rounding. */
export const moved = (from: number, to: number, step: number) => (Math.abs(to - from) <= step * 1.000001 ? 0 : Math.sign(to - from));

const HREF = "https://ourworldindata.org/grapher/";
const ageDays = (now: string, day: string) => (Date.parse(now) - Date.parse(dayStart(day))) / 86_400_000;

async function statistic(ctx: RuleContext): Promise<OwidStatistic> {
  const slug = ctx.params.indicator;
  if (typeof slug !== "string" || !slug) throw new Error("indicator_trend: params.indicator (an OWID slug) is required");
  return (await shared(ctx, "owid_statistic", { slug })) as OwidStatistic;
}

export const indicatorTrend = defineRule({
  name: "indicator_trend",
  version: "2.0",
  supersedes: ["1.0"],
  noSweepContext: true,
  tier: 1,
  description: "A newly released yearly world statistic (wildlife, species, fish, ocean pH, forests, protected ocean), with its direction over ten years. Reported from its publisher, not detected.",
  blindSpots: [
    "This is a published statistic, not something we observed: we have no second measurement of it.",
    "Yearly world figures run 1–5 years behind: a newly released value can describe a year long past.",
    "The direction compares the latest year with the one about ten years earlier; single years go up and down.",
    "World totals hide where it happens: a stable figure can mask collapse in one region and recovery in another.",
    "Some series are single sites (ocean pH is one station off Hawaii) or modelled composites (Living Planet Index) with wide uncertainty we do not show.",
    "Publishers change methods between releases and revise earlier years; part of a change can come from that.",
  ],
  requires: [],
  ringKm: 0,
  defaults: { maxReleaseDays: 180, reviseShare: 0.05 },

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = { ...indicatorTrend.defaults, ...ctx.params };
    const x = await statistic(ctx);
    const last = x.series[x.series.length - 1]!;
    const first = x.series[0]!;
    const prev = x.series[x.series.length - 2];
    if (x.direction === "flat" || last.year - first.year < 8) return null;
    if (ageDays(ctx.now, x.lastUpdated) > num(p.maxReleaseDays, 180)) {
      ctx.note?.(`the last release is from ${x.lastUpdated}`);
      return null;
    }

    const seen = (await ctx.call("ledger_list", { rule: "indicator_trend", aoi: ctx.aoi.id, limit: 500 })) as LedgerListResult;
    // A closed case of version 1.0 does not count: its wording was wrong, so the year may be told again, properly.
    const counts = (f: LedgerListResult["findings"][number]) => (TERMINAL_STATUSES.includes(f.status) ? f.status !== "expired" && f.rule === "indicator_trend@2.0" : true);
    if (seen.findings.some((f) => f.observedAt.startsWith(`${last.year}-`) && counts(f))) return null;

    const improving = x.direction === "improving";
    const good = x.betterWhen === "up" ? 1 : -1;
    if (moved(first.v, last.v, x.step) !== (improving ? good : -good)) return null; // within rounding, or the ends contradict the trend

    const year = String(last.year);
    const now = withUnit(last.v, x.unit);
    const before = prev ? moved(prev.v, last.v, x.step) : null;
    const plain = PLAIN[x.slug]?.[improving ? 1 : 0] ?? `the direction is ${x.direction}`;
    const values: Record<string, number> = { value: last.v, year: last.year, tenYearsAgo: first.v, tenYearsAgoYear: first.year, step: x.step };
    if (prev) Object.assign(values, { previous: prev.v, previousYear: prev.year });
    const observedAt = dayStart(`${year}-01-01`);
    const evidence: Evidence[] = [
      {
        id: `owid-${x.slug}-${year}`,
        kind: "series",
        source: "owid-grapher",
        collection: x.slug,
        datetime: observedAt,
        href: HREF + x.slug,
        method: { name: "indicator_trend", version: "2.0", params: { indicator: x.slug, unit: x.unit, citation: x.citation, released: x.lastUpdated, csvUrl: x.csvUrl } },
        query: { tool: "owid_statistic", args: { slug: x.slug }, recordsPath: "series" },
        asOf: ctx.now,
        records: x.series.map((r) => ({ ...r })),
        summary: `${x.label}: ${now} in ${year}, ${withUnit(first.v, x.unit)} in ${first.year}. Published by ${x.upstream}; read through Our World in Data, series updated ${x.lastUpdated}.`,
        values,
      },
    ];
    return {
      title: `${x.label}: ${now} in ${year}, ${last.v > first.v ? "up" : "down"} from ${fmtValue(first.v)} in ${first.year} — ${plain}`.slice(0, 200),
      summary:
        `${x.label} stood at ${now} in ${year}, against ${withUnit(first.v, x.unit)} in ${first.year}: ${plain}. ` +
        (prev && before !== null ? `${before === 0 ? `The difference to ${prev.year} (${fmtValue(prev.v)}) is within the rounding of the series` : `In ${prev.year} it was ${fmtValue(prev.v)}`}. ` : "") +
        `A statistic published by ${x.upstream}, not a detection of ours. Our World in Data last updated the series on ${x.lastUpdated}.`,
      observedAt,
      evidence,
      values,
      tags: [improving ? "improvement" : "worsening", "statistic"],
    };
  },

  /** The source's release record. Not a second measurement, and labelled so. */
  async confirm(ctx: RuleContext, c): Promise<Confirmation | null> {
    const x = await statistic(ctx);
    const last = x.series[x.series.length - 1]!;
    if (last.year !== c.values.year || last.v !== c.values.value) return null;
    return {
      independence: "statistic",
      signal: {
        id: `owid-release-${x.slug}-${x.lastUpdated}`,
        kind: "document",
        source: "owid-grapher-metadata",
        collection: x.slug,
        datetime: dayStart(x.lastUpdated),
        href: x.metadataUrl,
        method: { name: "release_record", version: "1.0", params: { unit: x.unit, citation: x.citation, nextUpdate: x.nextUpdate } },
        query: { tool: "owid_statistic", args: { slug: x.slug }, valuePaths: { value: `series.[year=${last.year}].v` } },
        asOf: ctx.now,
        values: { value: last.v, year: last.year },
        summary: `Release record: series last updated ${x.lastUpdated}${x.unit ? `, unit "${x.unit}"` : ""}. Citation: ${x.citation}. A record of who published the number and when, not a second measurement.`.slice(0, 2000),
      },
    };
  },

  async review(ctx, f): Promise<CaseReview | null> {
    const e = f.evidence[0];
    const year = e?.values?.year;
    const told = e?.values?.value;
    if (!e || year === undefined || told === undefined) return null;
    const p = { ...indicatorTrend.defaults, ...ctx.params };
    const x = await statistic(ctx);
    const last = x.series[x.series.length - 1]!;
    const then = x.series.find((r) => r.year === year);
    const why: string[] = [];
    const wide = Math.max(x.step, num(p.reviseShare, 0.05) * Math.abs(last.v - x.series[0]!.v));
    if (then && Math.abs(then.v - told) > wide) why.push(`The source has changed the value for ${year}: this case said ${fmtValue(told)}, the source now gives ${withUnit(then.v, x.unit)}.`);
    if (last.year > year) why.push(`The series now runs to ${last.year}, so ${year} is no longer the latest year.`);
    const isPublic = PUBLIC_STATUSES.includes(f.status);
    if (!why.length && !isPublic && ageDays(ctx.now, x.lastUpdated) > num(p.maxReleaseDays, 180)) why.push(`The release of ${x.lastUpdated} is too old to report as new.`);
    if (!why.length) return null;
    return {
      to: isPublic ? "resolved" : "expired",
      reason: why.join(" "),
      evidence: [
        {
          id: `owid-${x.slug}-${year}-as-of-${x.lastUpdated}`,
          kind: "series",
          source: "owid-grapher",
          collection: x.slug,
          datetime: dayStart(x.lastUpdated),
          href: HREF + x.slug,
          method: { name: "indicator_trend", version: "2.0", params: { indicator: x.slug, unit: x.unit, released: x.lastUpdated, csvUrl: x.csvUrl } },
          query: { tool: "owid_statistic", args: { slug: x.slug }, recordsPath: "series" },
          asOf: ctx.now,
          records: x.series.map((r) => ({ ...r })),
          summary: why.join(" "),
          values: { year, ...(then ? { value: then.v } : {}), latestYear: last.year, latestValue: last.v },
        },
      ],
    };
  },
});
