// Quota governor: keeps the scheduled sweeps inside the free API tiers. Every tool call the
// watch makes goes through `wrap()`, which maps the tool to a provider, charges its cost
// against a per-UTC-day cap persisted in the journal dir (`quota.json`), and refuses the
// call (QuotaExceeded) once the cap would be crossed. A 429 — or a 403 that says quota —
// marks the provider exhausted for the rest of the run; Copernicus saying its monthly
// processing units are gone marks it exhausted until the 1st, in the same file, so later runs
// don't ask again. The analyst's case count and USD spend ride there too.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, type ToolCall } from "./rules/types.js";

/** `gfw` = Global *Forest* Watch Data API; `gfw_fishing` = Global *Fishing* Watch API (separate token + terms). */
export type Provider = "cdse" | "gfw" | "firms" | "gfw_fishing" | "gee";
export const PROVIDERS: readonly Provider[] = ["cdse", "gfw", "firms", "gfw_fishing", "gee"];

export interface QuotaCaps {
  cdse: number;
  gfw: number;
  firms: number;
  /** Optional so older callers' caps objects stay valid; missing → the default (200). */
  gfw_fishing?: number;
  /** Earth Engine calls (`gee_query`); optional like gfw_fishing, missing → the default. */
  gee?: number;
  analystCases: number;
  analystUsd: number;
  /** Per-rule sub-caps inside a provider's cap, keyed by ruleKey(rule name): e.g. methane may
   *  spend at most 10 CDSE calls so forest confirmations keep the rest. */
  perRule?: Record<string, Partial<Record<Provider, number>>>;
  /** Units of a provider's cap only this rule may use, keyed like `perRule`: the other rules stop that much
   *  earlier, so a rule that runs late in the day still finds its share. At most half a cap is held back. */
  reserve?: Record<string, Partial<Record<Provider, number>>>;
}

// gfw_fishing: conservative — GFW publishes no hard daily cap for the 4Wings report API; 200/day
// covers the marine watchlist (~46 tiles, 1 call each) + confirmations with room to spare.
// gee: one forest confirmation is one call and cost 60–70 EECU-seconds on average (max 253;
// n = 52, measured 2026-12-22). 100/day ≈ 58 EECU-hours a month of the 150 a Community-tier
// noncommercial project gets: https://developers.google.com/earth-engine/guides/noncommercial_tiers
// extreme_fire: its world screen costs 72 FIRMS units a sweep (see costOf), four sweeps a day; the rest of the 400
// is for second looks (8 calls a try). Its own record of a place is one Global Forest Watch call per fire at a
// settlement that passes the first tests: under one a day on average (34 such fires a year, each asked on up to
// eight sweeps), 20 a day at most.
// gfw: Global Forest Watch gives a key 10,000 requests a day, 10 a second (usage plan `external_apps` in the API's own
// source: github.com/wri/gfw-data-api, terraform/variables.tf, read 2026-12-23; its help pages name no number). 1,000 is
// a tenth of that, and above our need: about 605 forest areas once a day, 4 % of them with a second call for the
// surroundings, some 20 calls for `improvement`, and the two reservations below.
// reserve: every protected area with fires can ask for its record on one day (153 areas; normally the answer is
// stored, see cache.ts), and extreme_fire its 20.
const DEFAULT_CAPS: QuotaCaps = {
  cdse: 60, gfw: 1000, firms: 300, gfw_fishing: 200, gee: 100, analystCases: 10, analystUsd: 3,
  perRule: { METHANE_ANOMALY: { cdse: 10 }, EXTREME_FIRE: { firms: 400, gfw: 20 } },
  reserve: { FIRES_IN_PROTECTED: { gfw: 160 }, EXTREME_FIRE: { gfw: 20 } },
};

/** `methane-anomaly` / `methane_anomaly` → `METHANE_ANOMALY` (the env-var suffix form). */
export function ruleKey(rule: string): string {
  return rule.toUpperCase().replace(/[-_\s]+/g, "_");
}

/**
 * Caps from EARTHDECK_MAX_{CDSE,GFW,FIRMS,GFW_FISHING,GEE}_CALLS, EARTHDECK_MAX_ANALYST_CASES, EARTHDECK_MAX_ANALYST_USD,
 * plus per rule (name upper-cased) sub-caps EARTHDECK_MAX_<PROVIDER>_CALLS_<RULE> and reservations EARTHDECK_RESERVE_<PROVIDER>_CALLS_<RULE>.
 */
export function capsFromEnv(env: NodeJS.ProcessEnv = process.env): QuotaCaps {
  const n = (name: string, dflt: number) => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === "") return dflt;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) throw new Error(`${name} must be a non-negative number (got "${raw}")`);
    return v;
  };
  return {
    cdse: n("EARTHDECK_MAX_CDSE_CALLS", DEFAULT_CAPS.cdse),
    gfw: n("EARTHDECK_MAX_GFW_CALLS", DEFAULT_CAPS.gfw),
    firms: n("EARTHDECK_MAX_FIRMS_CALLS", DEFAULT_CAPS.firms),
    gfw_fishing: n("EARTHDECK_MAX_GFW_FISHING_CALLS", DEFAULT_CAPS.gfw_fishing!),
    gee: n("EARTHDECK_MAX_GEE_CALLS", DEFAULT_CAPS.gee!),
    analystCases: n("EARTHDECK_MAX_ANALYST_CASES", DEFAULT_CAPS.analystCases),
    analystUsd: n("EARTHDECK_MAX_ANALYST_USD", DEFAULT_CAPS.analystUsd),
    perRule: perRuleFromEnv("MAX", DEFAULT_CAPS.perRule!, env, n),
    reserve: perRuleFromEnv("RESERVE", DEFAULT_CAPS.reserve!, env, n),
  };
}

function perRuleFromEnv(what: "MAX" | "RESERVE", defaults: NonNullable<QuotaCaps["perRule"]>, env: NodeJS.ProcessEnv, n: (name: string, dflt: number) => number): NonNullable<QuotaCaps["perRule"]> {
  const out: NonNullable<QuotaCaps["perRule"]> = Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, { ...v }]));
  for (const name of Object.keys(env).sort()) {
    const m = /^EARTHDECK_(MAX|RESERVE)_(CDSE|GFW_FISHING|GFW|FIRMS|GEE)_CALLS_(.+)$/.exec(name);
    if (!m || m[1] !== what || env[name] === undefined || env[name]!.trim() === "") continue;
    const provider = m[2]!.toLowerCase() as Provider;
    (out[ruleKey(m[3]!)] ??= {})[provider] = n(name, 0);
  }
  return out;
}

const TOOL_PROVIDER: Record<string, Provider> = {
  forest_alerts: "gfw",
  eo_compare: "cdse",
  eo_render: "cdse",
  eo_index: "cdse",
  eo_search: "cdse",
  methane_plumes: "cdse",
  fires_in: "firms",
  fire_history: "gfw",
  night_fires: "firms",
  flaring: "firms",
  fishing_activity: "gfw_fishing",
  gee_query: "gee",
};

/** Provider + billable units for one tool call (null = not governed, e.g. EONET/ENSO). */
export function costOf(tool: string, args: Record<string, unknown>): { provider: Provider; units: number } | null {
  const provider = TOOL_PROVIDER[tool];
  if (!provider) return null;
  // The EMIT plume search is NASA CMR (keyless) — it spends no Copernicus units.
  if (tool === "methane_plumes" && args.include === "plumes") return null;
  if (tool === "flaring") {
    // FIRMS area API: one transaction per ≤5-day chunk per VIIRS source (default 30 d × 2 sources = 12).
    const days = typeof args.days === "number" ? args.days : 30;
    const sources = Array.isArray(args.sources) ? args.sources.length : 2;
    return { provider, units: Math.max(1, Math.ceil(days / 5)) * sources };
  }
  if (tool === "night_fires") {
    // FIRMS counts an area request by its size: 36 transactions per day of data for the whole world and 18 for
    // half of it (measured against the key's own counter, 2026-12-22). A small box counts as one call, as `fires_in` does.
    const [w, s, e, n] = Array.isArray(args.bbox) ? (args.bbox as number[]) : [0, 0, 0, 0];
    const days = typeof args.dayRange === "number" ? args.dayRange : 2;
    return { provider, units: days * Math.max(1, Math.ceil((36 * (e! - w!) * (n! - s!)) / (360 * 180))) };
  }
  // One 4Wings report for flag/daily/cells, plus one for the gear breakdown unless byGear: false.
  if (tool === "fishing_activity") return { provider, units: args.byGear === false ? 1 : 2 };
  return { provider, units: 1 };
}

/** Env keys a rule requires → the providers it will spend. */
export function providersForRequires(requires: readonly string[]): Provider[] {
  const out = new Set<Provider>();
  for (const k of requires) {
    if (k === "GFW_API_KEY") out.add("gfw");
    else if (k.startsWith("CDSE_")) out.add("cdse");
    else if (k === "FIRMS_MAP_KEY") out.add("firms");
    else if (k === "GFW_FISHING_TOKEN") out.add("gfw_fishing");
    else if (k.startsWith("GEE_")) out.add("gee");
  }
  return [...out];
}

/** Does this tool error mean "the provider's quota is spent"? 429 always; 403 only when it says so. */
export function isQuotaError(message: string, status?: number, body?: unknown): boolean {
  const text = `${message} ${typeof body === "string" ? body : JSON.stringify(body ?? "")}`;
  if (status === 429 || /\(429\)|too many requests|rate limit/i.test(text)) return true;
  const is403 = status === 403 || /\(403\)/.test(message);
  if (is403 && /quota|limit|exceed|processing units/i.test(text)) return true;
  return /transaction limit|exceed(?:ed|ing)? (?:the )?allowed/i.test(text); // FIRMS plain-text limit notice
}

/** Copernicus refusing because the account's monthly processing units or requests are used up. */
export function isMonthlyExhaustion(message: string, body?: unknown): boolean {
  const text = `${message} ${typeof body === "string" ? body : JSON.stringify(body ?? "")}`;
  return /ACCESS_INSUFFICIENT_(PROCESSING_UNITS|REQUESTS)|insufficient processing units/i.test(text);
}

/** First day of the month after `day` (YYYY-MM-DD) — when Copernicus refills the free quota. */
function nextMonth(day: string): string {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

export class QuotaExceeded extends ToolError {
  constructor(
    tool: string,
    readonly provider: Provider,
    /** The provider's own refusal, if it made one: the runner's refusal alarm reads it in the journal. */
    refusal?: string,
  ) {
    super(tool, `quota:${provider}${refusal ? ` — ${refusal}` : ""}`);
    this.name = "QuotaExceeded";
  }
}

interface DayRecord {
  cdse?: number;
  gfw?: number;
  firms?: number;
  gfw_fishing?: number;
  gee?: number;
  /** Providers that said their monthly quota is spent → first day (UTC) worth asking again. */
  exhaustedUntil?: Partial<Record<Provider, string>>;
  /** Per-rule provider usage (only for rules with a sub-cap or a reservation), keyed by ruleKey. */
  rules?: Record<string, Partial<Record<Provider, number>>>;
  analystCases?: number;
  analystUsd?: number;
}

const KEEP_DAYS = 14;

export class QuotaGovernor {
  private days: Record<string, DayRecord>;
  private readonly exhausted = new Map<Provider, string>();
  private readonly file: string | null;

  /** `dir` = the journal dir (null = in-memory only); `day` = UTC YYYY-MM-DD the counters belong to. */
  constructor(
    dir: string | null,
    readonly caps: QuotaCaps,
    readonly day: string = new Date().toISOString().slice(0, 10),
  ) {
    this.file = dir ? join(dir, "quota.json") : null;
    this.days = this.file && existsSync(this.file) ? readDays(this.file) : {};
    // Still-running monthly exhaustions carry over to today's record (old days are pruned).
    for (const rec of Object.values(this.days))
      for (const [p, until] of Object.entries(rec.exhaustedUntil ?? {}) as [Provider, string][])
        if (until > this.day) {
          (this.today.exhaustedUntil ??= {})[p] = until;
          this.markExhausted(p);
        }
  }

  private get today(): DayRecord {
    return (this.days[this.day] ??= {});
  }

  used(provider: Provider): number {
    return this.today[provider] ?? 0;
  }

  /** Calls `rule` spent on `provider` today (counted only when the rule has a sub-cap or a reservation). */
  ruleUsed(rule: string, provider: Provider): number {
    return this.today.rules?.[ruleKey(rule)]?.[provider] ?? 0;
  }

  /** Units of `provider` still held back for rules other than `rule`. */
  private heldForOthers(provider: Provider, rule: string): number {
    return Object.entries(this.caps.reserve ?? {}).reduce((sum, [key, r]) => (key === ruleKey(rule) ? sum : sum + Math.max(0, (r[provider] ?? 0) - this.ruleUsed(key, provider))), 0);
  }

  /** Why the provider can't be used now (by `rule`, when given — its sub-cap and the others' reservations apply too), or null. */
  blocked(provider: Provider, units = 1, rule?: string): string | null {
    const hit = this.exhausted.get(provider);
    if (hit) return hit;
    const cap = this.caps[provider] ?? DEFAULT_CAPS[provider]!;
    const held = rule === undefined ? 0 : Math.min(this.heldForOthers(provider, rule), Math.floor(cap / 2));
    if (this.used(provider) + units > cap - held) return `quota:${provider}`;
    const sub = rule === undefined ? undefined : this.caps.perRule?.[ruleKey(rule)]?.[provider];
    return sub !== undefined && this.ruleUsed(rule!, provider) + units > sub ? `quota:${provider}` : null;
  }

  /** Count a rule's spend against its sub-cap and its reservation (no-op for rules without either). */
  chargeRule(rule: string, provider: Provider, units: number): void {
    const key = ruleKey(rule);
    if (this.caps.perRule?.[key]?.[provider] === undefined && this.caps.reserve?.[key]?.[provider] === undefined) return;
    const r = ((this.today.rules ??= {})[key] ??= {});
    r[provider] = (r[provider] ?? 0) + units;
    this.save();
  }

  markExhausted(provider: Provider): void {
    this.exhausted.set(provider, `quota:${provider}`);
  }

  /** The day the provider's spent monthly quota refills, or null when it isn't spent. */
  exhaustedUntil(provider: Provider): string | null {
    return this.today.exhaustedUntil?.[provider] ?? null;
  }

  /** Charge units (also when the call later fails — the provider still counted the request). */
  charge(provider: Provider, units: number): void {
    this.today[provider] = this.used(provider) + units;
    this.save();
  }

  /** Wrap a ToolCall: refuse over-cap calls, charge the rest, learn from 429/403-quota errors. */
  wrap(call: ToolCall): ToolCall {
    return async (tool, args) => {
      const cost = costOf(tool, args);
      if (!cost) return call(tool, args);
      if (this.blocked(cost.provider, cost.units)) throw new QuotaExceeded(tool, cost.provider);
      this.charge(cost.provider, cost.units);
      try {
        return await call(tool, args);
      } catch (err) {
        const e = err as { message?: string; status?: number; body?: unknown };
        if (cost.provider === "cdse" && isMonthlyExhaustion(String(e.message ?? err), e.body)) {
          this.markExhausted("cdse");
          (this.today.exhaustedUntil ??= {}).cdse = nextMonth(this.day);
          this.save();
          throw new QuotaExceeded(tool, "cdse", String(e.message ?? err));
        }
        if (isQuotaError(String(e.message ?? err), e.status, e.body)) this.markExhausted(cost.provider);
        throw err;
      }
    };
  }

  // ── analyst ──────────────────────────────────────────────────────────────────────────

  analystCasesLeft(): number {
    return Math.max(0, this.caps.analystCases - (this.today.analystCases ?? 0));
  }
  /** One case reviewed (published, held or rejected). A failed attempt is not a case and is never charged. */
  chargeAnalystCase(): void {
    this.today.analystCases = (this.today.analystCases ?? 0) + 1;
    this.save();
  }
  analystUsd(): number {
    return this.today.analystUsd ?? 0;
  }
  /** Add spend; returns today's running total. */
  addAnalystUsd(usd: number): number {
    this.today.analystUsd = Math.round((this.analystUsd() + usd) * 1e6) / 1e6;
    this.save();
    return this.today.analystUsd;
  }
  analystBudgetSpent(): boolean {
    return this.analystUsd() >= this.caps.analystUsd;
  }

  snapshot(): DayRecord {
    return { ...this.today };
  }

  private save(): void {
    if (!this.file) return;
    const keep = Object.keys(this.days).sort().slice(-KEEP_DAYS);
    this.days = Object.fromEntries(keep.map((d) => [d, this.days[d]!]));
    writeFileSync(this.file, JSON.stringify(this.days, null, 2));
  }
}

// ── news (GDELT) ─────────────────────────────────────────────────────────────────────────
// Per export, not per day: the site export is the only caller, and GDELT asks for pacing
// (≤1 req / 5 s) rather than a daily cap. A rate-limit answer stops fetching for the run.

const DEFAULT_GDELT_CALLS = 40;

/** EARTHDECK_MAX_GDELT_CALLS — news lookups one export may make (default 40). */
export function gdeltCapFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.EARTHDECK_MAX_GDELT_CALLS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_GDELT_CALLS;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0) throw new Error(`EARTHDECK_MAX_GDELT_CALLS must be a non-negative number (got "${raw}")`);
  return Math.floor(v);
}

/** In-memory call budget for one run; `stop()` after a rate limit refuses the rest. */
export class CallBudget {
  private used = 0;
  private stopped = false;
  constructor(readonly cap: number) {}
  take(): boolean {
    if (this.stopped || this.used >= this.cap) return false;
    this.used += 1;
    return true;
  }
  stop(): void {
    this.stopped = true;
  }
  get spent(): number {
    return this.used;
  }
  get halted(): boolean {
    return this.stopped;
  }
}

function readDays(file: string): Record<string, DayRecord> {
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, DayRecord>) : {};
  } catch {
    return {};
  }
}
