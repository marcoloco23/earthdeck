// mpa_fishing@2.0 — primary: Global Fishing Watch apparent fishing hours inside a marine reserve
// that is closed to commercial fishing by law, over `days` that ended `settleDays` ago. GFW clips
// the effort to the reserve's legal polygon server-side (region `public-mpa-all/<mpaId>`), so one
// call covers a whole reserve and one reserve is one case.
//   closed    — the watchlist must carry `closure`: what the law says, where it says so and when
//               that was last checked. Without it no case can open (`skip`): in Galápagos, the
//               Phoenix Islands or most of Papahānaumokuākea the same hours can be lawful.
//   settled   — recent totals grow for weeks: GFW reviews its list of fishing vessels monthly
//               (our own daily readings: Galápagos ×5, Aldabra ×2, no change after 30 days).
//   unusual   — ≥ `minHours` and ≥ `factor` × the busiest same 30 days of the last `years`.
// Confirmation: revisit — fishing in the next `days`, a period that shares no day with the first.
// Those totals may still grow; a bar already met stays met. Never the same days counted again.
// Aggregated effort only; the title and summary never name a vessel or company.

import { PUBLIC_STATUSES, type Evidence } from "../../ledger/schema.js";
import { addDays } from "../../util.js";
import { yearsBefore } from "../../clients/seasonal.js";
import { bboxPolygon, dayStart, defineRule, num, type Candidate, type CaseReview, type Confirmation, type RuleContext } from "./types.js";

interface FishingResult {
  dataset: string;
  totalHours: number;
  activeDays: number;
  lastDataDate: string | null;
  byFlag: { flag: string; hours: number }[];
  provenance?: { attribution?: string };
}

/** What makes a reserve eligible: the closure in one plain sentence, its source, the day it was checked. */
export interface Closure {
  law: string;
  /** Fishing the same law still allows, if any. */
  except?: string;
  url: string;
  checked: string;
}

const GFW_HREF = "https://globalfishingwatch.org/map";
const r1 = (v: number) => Math.round(v * 10) / 10;

export function closureOf(p: Record<string, unknown>): Closure | null {
  const c = p.closure as Partial<Closure> | undefined;
  return c && typeof c.law === "string" && /^https:\/\//.test(c.url ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(c.checked ?? "") ? (c as Closure) : null;
}

const nameOf = (ctx: RuleContext) => (typeof ctx.params.mpaName === "string" && ctx.params.mpaName.trim()) || (ctx.aoi.name ?? ctx.aoi.id);

async function hoursIn(ctx: RuleContext, from: string, to: string) {
  const args = { mpaId: ctx.params.mpaId, from, to, resolution: "HIGH", byGear: false };
  const r = (await ctx.call("fishing_activity", args)) as FishingResult;
  const flags = r.byFlag.filter((f) => f.hours > 0);
  return { r, args, flags, byFlag: flags.slice(0, 3).map((f) => `${f.flag} ${Math.round(f.hours)} h`).join(", ") };
}

export const mpaFishing = defineRule({
  name: "mpa_fishing",
  version: "2.0",
  supersedes: ["1.0"],
  tier: 2,
  description: "Unusually many apparent fishing hours (Global Fishing Watch) inside a marine reserve that is closed to commercial fishing by law.",
  blindSpots: [
    "Only vessels broadcasting AIS are seen: 'dark' vessels (AIS off, absent or spoofed) are invisible, and most small-scale boats carry no AIS at all.",
    "Apparent fishing is inferred by a GFW model from vessel movement, not observed catch — it can be wrong for a given track.",
    "Transiting, drifting or waiting vessels can be misread as fishing (and slow fishing as transit).",
    "The legal boundary is GFW's copy of the WDPA polygon (0.01° cells, centre-in rule). Zoning inside a reserve is not modelled.",
    "The closure was read from the cited law on the date given. Permits, exemptions, later changes and whether the law is enforced are not checked.",
    "GFW totals are revised for weeks after the event: the first period is read 30 days late, the later one may still grow.",
    "Both periods come from one provider and one model: a second period shows the activity lasted, not that another source agrees.",
    "Says nothing about who is responsible; flag state is where a vessel is registered, not who owns or controls it.",
  ],
  requires: ["GFW_FISHING_TOKEN"],
  ringKm: 0,
  defaults: { days: 30, minHours: 50, settleDays: 30, years: 3, factor: 1.5, maxAgeDays: 100 },

  skip(params) {
    if (typeof params.mpaId !== "string") return "no mpaId: the legal boundary is needed";
    return closureOf(params) ? null : `not verified as closed to commercial fishing${typeof params.notClosed === "string" ? ` — ${params.notClosed}` : ""}`;
  },

  async detect(ctx: RuleContext): Promise<Candidate | null> {
    const p = { ...mpaFishing.defaults, ...ctx.params };
    const closure = closureOf(p);
    if (!closure) return null;
    const days = num(p.days, 30);
    const today = ctx.now.slice(0, 10);
    const to = addDays(today, -num(p.settleDays, 30));
    const from = addDays(to, -days);
    const { r, args, flags, byFlag } = await hoursIn(ctx, from, to);
    if (!(r.totalHours >= num(p.minHours, 50)) || !r.lastDataDate) return null;

    const past: { year: number; hours: number }[] = [];
    for (let y = 1; y <= num(p.years, 3); y++) {
      const [f, t] = [yearsBefore(from, y), yearsBefore(to, y)];
      past.push({ year: Number(t.slice(0, 4)), hours: r1((await hoursIn(ctx, f, t)).r.totalHours) });
    }
    const busiest = past.reduce((a, b) => (b.hours > a.hours ? b : a), { year: 0, hours: 0 });
    if (r.totalHours < num(p.factor, 1.5) * busiest.hours) return null;

    const name = nameOf(ctx);
    const hours = Math.round(r.totalHours);
    const values = { hours: r1(r.totalHours), days, activeDays: r.activeDays, flagStates: flags.length, past_hours_max: busiest.hours, years_compared: past.length };
    const evidence: Evidence[] = [
      {
        id: `gfw-fishing-${ctx.aoi.id}-${from}-${to}`,
        kind: "record",
        source: "globalfishingwatch-fishing-effort",
        collection: r.dataset,
        datetime: dayStart(r.lastDataDate),
        href: GFW_HREF,
        method: { name: "fishing_activity", version: "1.0", params: { ...args, sameDaysBefore: past } },
        query: { tool: "fishing_activity", args, keyEnv: "GFW_FISHING_TOKEN", valuePaths: { hours: "totalHours", activeDays: "activeDays" } },
        asOf: ctx.now,
        summary:
          `${r1(r.totalHours)} h of apparent fishing inside the legal boundary of MPA ${String(p.mpaId)} (GFW polygon clip), ${from}..${to}, as of ${today}` +
          `${byFlag ? `; by flag state: ${byFlag}` : ""}. Same days in earlier years: ${past.map((x) => `${x.year} ${x.hours} h`).join(", ")}. ${r.provenance?.attribution ?? "Global Fishing Watch"}.`,
        values,
      },
      {
        id: `closure-${ctx.aoi.id}-${closure.checked}`,
        kind: "record",
        source: "legal-text",
        // Dated like the reading it applies to; `asOf` is the day the text was read.
        datetime: dayStart(r.lastDataDate),
        asOf: dayStart(closure.checked),
        href: closure.url,
        method: { name: "closure_check", version: "1.0", params: { ...closure } },
        summary: `${closure.law}${closure.except ? ` Exception: ${closure.except}` : ""} (Read on ${closure.checked}.)`,
      },
    ];
    return {
      title: `Fishing activity inside ${name}, closed to commercial fishing: ${hours} hours in ${days} days`,
      summary:
        `Global Fishing Watch shows ${hours} hours of apparent fishing inside ${name} from ${from} to ${to}, as of ${today}` +
        `${flags.length ? ` (vessels of ${flags.length} flag state${flags.length === 1 ? "" : "s"})` : ""}; the busiest of the same ${days} days in the ${past.length} years before had ${busiest.hours}. ` +
        `${closure.law} Awaiting a second period: fishing in the ${days} days after.`,
      observedAt: dayStart(r.lastDataDate),
      evidence,
      values,
      geometry: bboxPolygon(ctx.aoi.bbox),
      notes: ["Apparent fishing is model-inferred from AIS; vessels without AIS are not counted. Flag state ≠ owner.", ...(closure.except ? [`Still allowed: ${closure.except}`] : [])],
      tags: ["fishing", "marine-protected-area"],
    };
  },

  async confirm(ctx, candidate): Promise<Confirmation | null> {
    const p = { ...mpaFishing.defaults, ...ctx.params };
    const from = (candidate.evidence[0]?.method.params as { to?: string } | undefined)?.to; // `to` is exclusive: the day after the first period
    if (!from) return null;
    const today = ctx.now.slice(0, 10);
    const days = num(p.days, 30);
    const to = addDays(from, days) < today ? addDays(from, days) : today;
    if (from >= to) return null;
    const { r, args, byFlag } = await hoursIn(ctx, from, to);
    if (!(r.totalHours >= num(p.minHours, 50)) || !r.lastDataDate) return null;
    return {
      independence: "revisit",
      signal: {
        id: `gfw-fishing-${ctx.aoi.id}-${from}-${to}-later`,
        kind: "record",
        source: "globalfishingwatch-fishing-effort",
        collection: r.dataset,
        datetime: dayStart(r.lastDataDate),
        href: GFW_HREF,
        method: { name: "fishing_activity", version: "1.0", params: args },
        query: { tool: "fishing_activity", args, keyEnv: "GFW_FISHING_TOKEN", valuePaths: { hours: "totalHours", activeDays: "activeDays" } },
        asOf: ctx.now,
        summary: `Fishing went on: ${r1(r.totalHours)} h from ${from} to ${to}, as of ${today}${byFlag ? `; by flag state: ${byFlag}` : ""}. No day in common with the first period.`,
        values: { hours: r1(r.totalHours), days: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000), activeDays: r.activeDays },
      },
    };
  },

  async review(ctx, f): Promise<CaseReview | null> {
    const isPublic = PUBLIC_STATUSES.includes(f.status);
    if (f.rule.version !== mpaFishing.version) return null; // a public case of the first version is a person's to correct
    const newest = Math.max(...f.evidence.map((e) => Date.parse(e.datetime)));
    const maxAge = num(ctx.params.maxAgeDays, 100);
    if ((Date.parse(ctx.now) - newest) / 86_400_000 <= maxAge) return null;
    return isPublic
      ? { to: "resolved", reason: `No unusual fishing seen in the reserve for ${maxAge} days.` }
      : { to: "expired", reason: `The newest reading is more than ${maxAge} days old: too old to report as news.` };
  },
});
