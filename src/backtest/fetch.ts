// The only way out to the network during a backtest: a `fetch` that (1) asks the leak guard
// whether a request may be sent at the simulated instant, (2) answers from a local cache of
// earlier responses when it can, so re-running after a rule change spends no API quota,
// (3) paces and counts what does go out, per provider, against an optional budget, and
// (4) in offline mode refuses any request the cache cannot answer. Secrets never reach the
// cache: keys in URLs are redacted, headers are not stored.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asOf, NotBacktestable } from "../clock.js";
import { judgeRequest, redactUrl, type Provider } from "./sources.js";

/** A dated request is cached only once its newest day is this old (real time): younger data may still be arriving. */
const SETTLED_DAYS = 3;

/** Smallest gap between two requests to one provider, ms. */
// Open-Meteo counts a ten-year request as many calls against its per-minute limit.
const PACE_MS: Partial<Record<Provider, number>> = { firms: 700, gfw: 700, gee: 1500, cdse: 1500, "gfw-fishing": 1000, "open-meteo": 1500 };
const DEFAULT_PACE_MS = 200;

export class OfflineMiss extends Error {
  constructor(readonly request: string) {
    super(`offline: no cached response for ${request}`);
    this.name = "OfflineMiss";
  }
}

export class BudgetSpent extends Error {
  constructor(readonly provider: Provider) {
    super(`backtest call budget for ${provider} is spent`);
    this.name = "BudgetSpent";
  }
}

export interface GuardedFetchOptions {
  cacheDir: string;
  offline?: boolean;
  /** Most network requests per provider in this run (cache hits are free). */
  maxCalls?: Partial<Record<Provider, number>>;
  /** The dashboard endpoint tools push cards to: swallowed, never contacted. */
  dashboardUrl?: string;
  /** Underlying fetch (default: the global one at construction). */
  fetch?: typeof fetch;
  /** Real clock, ms (tests). */
  realNow?: () => number;
  /** Pause between requests (tests pass 0). */
  pace?: boolean;
}

interface CacheEntry {
  url: string;
  method: string;
  status: number;
  contentType: string | null;
  fetchedAt: string;
  body: string;
  /** Set for binary answers (gzipped files), which text would corrupt. */
  encoding?: "base64";
}

export interface CallCount {
  /** Requests sent to the provider in this run. */
  network: number;
  /** Requests answered from the local cache. */
  cached: number;
  /** Distinct requests asked for: what a run with an empty cache sends. */
  distinct: number;
}

export class GuardedFetch {
  readonly counts: Partial<Record<Provider, CallCount>> = {};
  /** Requests the guard refused (deduplicated by provider + reason). */
  readonly refused = new Map<string, { provider: Provider; reason: string; example: string }>();
  /** Set once a provider's budget ran out: the run should stop asking. */
  budgetSpent: Provider | null = null;
  /** Set once an offline run needed a response it does not have. */
  offlineMisses = 0;

  private readonly inner: typeof fetch;
  private readonly realNow: () => number;
  private readonly lastHit = new Map<Provider, number>();
  private readonly asked = new Set<string>();
  private original: typeof fetch | null = null;

  constructor(private readonly o: GuardedFetchOptions) {
    this.inner = o.fetch ?? globalThis.fetch;
    this.realNow = o.realNow ?? Date.now;
    mkdirSync(o.cacheDir, { recursive: true });
  }

  /** Replace the global fetch; `uninstall()` puts the previous one back. */
  install(): void {
    if (this.original) return;
    this.original = globalThis.fetch;
    globalThis.fetch = this.fetch;
  }

  uninstall(): void {
    if (!this.original) return;
    globalThis.fetch = this.original;
    this.original = null;
  }

  /** Network / cache totals so far (a copy). */
  snapshot(): Partial<Record<Provider, CallCount>> {
    return Object.fromEntries(Object.entries(this.counts).map(([k, v]) => [k, { ...v! }])) as Partial<Record<Provider, CallCount>>;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : null;
    const instant = asOf();
    if (!instant) throw new Error("backtest fetch used without a pinned clock");

    const v = judgeRequest({ url, method, body }, instant, this.o.dashboardUrl);
    const shown = redactUrl(url).slice(0, 200);
    if (!v.ok) {
      this.refused.set(`${v.provider}\n${v.reason}`, { provider: v.provider, reason: v.reason, example: shown });
      throw new NotBacktestable(v.provider, v.reason);
    }
    if (v.provider === "dashboard") return new Response("backtest: dashboard not contacted", { status: 503 });
    if (v.cache === "never") {
      // Credentials: passed through untouched and never stored. Offline, a placeholder token lets
      // the client reach its (cached) data request.
      if (this.o.offline) return new Response(JSON.stringify({ access_token: "offline", expires_in: 3600 }), { status: 200, headers: { "content-type": "application/json" } });
      return this.inner(input, init);
    }

    const count = (this.counts[v.provider] ??= { network: 0, cached: 0, distinct: 0 });
    const file = join(this.o.cacheDir, v.provider, `${createHash("sha256").update(`${method}\n${redactUrl(url)}\n${body ?? ""}`).digest("hex")}.json`);
    if (!this.asked.has(file)) {
      this.asked.add(file);
      count.distinct++;
    }
    const hit = readEntry(file);
    if (hit) {
      // A whole-history file serves a simulated day only if it was fetched after that day.
      const age = this.realNow() - Date.parse(hit.fetchedAt);
      const covers = v.cache === "request" || hit.fetchedAt >= instant;
      const fresh = this.o.offline || v.cache === "request" || v.maxAgeMs === undefined || age <= v.maxAgeMs;
      if (covers && fresh) {
        count.cached++;
        return respond(hit);
      }
    }
    if (this.o.offline) {
      this.offlineMisses++;
      throw new OfflineMiss(shown);
    }
    const cap = this.o.maxCalls?.[v.provider];
    if (cap !== undefined && count.network >= cap) {
      this.budgetSpent = v.provider;
      throw new BudgetSpent(v.provider);
    }
    if (this.o.pace !== false) await this.wait(v.provider);
    count.network++;
    const res = await this.inner(input, init);
    const binary = url.endsWith(".gz");
    const text = binary ? Buffer.from(await res.arrayBuffer()).toString("base64") : await res.text();
    const entry: CacheEntry = { url: redactUrl(url), method, status: res.status, contentType: res.headers.get("content-type"), fetchedAt: new Date(this.realNow()).toISOString(), body: text, ...(binary ? { encoding: "base64" as const } : {}) };
    const settled = v.cache === "file" || v.latest <= new Date(this.realNow() - SETTLED_DAYS * 86_400_000).toISOString().slice(0, 10);
    if (res.status === 200 && settled && looksLikeData(v.provider, text)) writeEntry(file, entry);
    return respond(entry);
  };

  private async wait(provider: Provider): Promise<void> {
    const gap = PACE_MS[provider] ?? DEFAULT_PACE_MS;
    const due = (this.lastHit.get(provider) ?? 0) + gap;
    const now = Date.now();
    if (due > now) await new Promise((r) => setTimeout(r, due - now));
    this.lastHit.set(provider, Date.now());
  }
}

/** FIRMS answers a bad key or a spent quota with a sentence and status 200: never keep that as "no fires". */
function looksLikeData(provider: Provider, body: string): boolean {
  return provider !== "firms" || /^(latitude|data_id|country_id),/.test(body);
}

function respond(e: CacheEntry): Response {
  const body = e.status === 204 ? null : e.encoding ? Buffer.from(e.body, e.encoding) : e.body; // a 204 may not carry a body
  return new Response(body, { status: e.status, headers: e.contentType ? { "content-type": e.contentType } : {} });
}

function readEntry(file: string): CacheEntry | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as CacheEntry;
  } catch {
    return null; // a torn write: fetch again
  }
}

function writeEntry(file: string, e: CacheEntry): void {
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(e));
  renameSync(tmp, file);
}
