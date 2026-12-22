// Where the analyst's model calls run. With the template narrator the independent review is
// the only model call a published case needs, and which provider answers it is a deployment
// choice (EARTHDECK_REVIEW_PROVIDER):
//
//   anthropic   Claude Messages API (anthropic.ts) — the default, claude-haiku-5-5
//   gemini      Google Gemini API free tier
//   openrouter  OpenRouter ":free" models
//   groq        Groq free tier
//
// The three free ones speak the same OpenAI-style chat-completions dialect (JSON-schema
// `response_format`), so one client serves them all. Native `fetch`, no SDK. Every provider
// returns the same `JsonCallResult`; a failure of the provider itself (bad key, no credit,
// quota spent, outage) is a `ProviderError`, which stops an analyst run instead of being
// retried case after case.

import { createHash } from "node:crypto";
import { OverviewError } from "../errors.js";
import { callJson, failureReason, ProviderError, type JsonCallOptions, type JsonCallResult } from "./anthropic.js";

export { ProviderError, type ProviderFailure } from "./anthropic.js";

export interface ProviderCall {
  system: string;
  user: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
  effort?: JsonCallOptions["effort"];
}

export interface Provider {
  /** anthropic | gemini | openrouter | groq */
  name: string;
  /** The model asked for; the ledger records the one that answered (`JsonCallResult.model`). */
  model: string;
  call(o: ProviderCall): Promise<JsonCallResult>;
}

export function anthropicProvider(apiKey: string, model: string): Provider {
  return { name: "anthropic", model, call: (o) => callJson({ apiKey, model, ...o }) };
}

// ---- OpenAI-style chat completions (Gemini, OpenRouter, Groq) ---------------------------------

const TIMEOUT_MS = 5 * 60_000;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

interface ChatConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** $ per 1M tokens [input, output]; the free tiers are [0, 0]. */
  price: [number, number];
}

interface ChatError {
  message?: string;
  code?: number | string;
  status?: string;
}
interface ChatResponse {
  model?: string;
  choices?: { message?: { content?: string | null }; finish_reason?: string; error?: ChatError }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: ChatError;
}

/** One JSON answer from an OpenAI-compatible `/chat/completions` endpoint, constrained by `schema`. */
export async function callChat(c: ChatConfig, o: ProviderCall): Promise<JsonCallResult> {
  const body = JSON.stringify({
    model: c.model,
    messages: [
      { role: "system", content: o.system },
      { role: "user", content: o.user },
    ],
    response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: o.schema } },
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const t0 = Date.now();
  let raw: string;
  let status: number;
  try {
    const res = await fetch(`${c.baseUrl.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${c.apiKey}` }, body, signal: controller.signal });
    status = res.status;
    raw = await res.text();
  } catch (err) {
    throw new ProviderError(`${c.name} API unreachable: ${err instanceof Error ? err.message : String(err)}`, "error");
  } finally {
    clearTimeout(timer);
  }
  let json: ChatResponse;
  try {
    const parsed = JSON.parse(raw) as ChatResponse | ChatResponse[];
    json = (Array.isArray(parsed) ? parsed[0] : parsed) ?? {}; // Gemini wraps its errors in an array
  } catch {
    throw new ProviderError(`${c.name} API returned non-JSON (HTTP ${status})`, failureReason(status, ""), status, raw.slice(0, 500));
  }
  // OpenRouter can report a provider error inside a 200.
  const error = json.error ?? json.choices?.[0]?.error;
  if (status < 200 || status >= 300 || error) {
    const msg = error?.message ?? `HTTP ${status}`;
    const code = typeof error?.code === "number" && status >= 200 && status < 300 ? error.code : status;
    // This one request, not the provider: an answer that broke the schema (Groq) or a prompt too large for the tier.
    if (code === 413 || /does not match the expected schema|json_validate_failed/i.test(`${msg} ${error?.code ?? ""}`)) throw new OverviewError(`${c.name} API ${code}: ${msg}`, code, json);
    throw new ProviderError(`${c.name} API ${code}: ${msg}`, failureReason(code, `${msg} ${error?.status ?? ""}`), code, json);
  }
  const choice = json.choices?.[0];
  if (choice?.finish_reason === "length") throw new OverviewError("model hit its output limit before finishing its JSON", status);
  const text = (choice?.message?.content ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new OverviewError("model returned no parseable JSON", status, text.slice(0, 500));
  }
  const usage = { input_tokens: json.usage?.prompt_tokens ?? 0, output_tokens: json.usage?.completion_tokens ?? 0 };
  const costUsd = typeof json.usage?.cost === "number" ? json.usage.cost : (usage.input_tokens * c.price[0] + usage.output_tokens * c.price[1]) / 1_000_000;
  return { data, text, model: (json.model ?? c.model).replace(/^models\//, ""), usage, costUsd, ms: Date.now() - t0, requestSha256: sha256(body), responseSha256: sha256(raw) };
}

// ---- Choosing the reviewer --------------------------------------------------------------------

/** Cheapest current Claude: ≈ $0.001 a case review (first-party prices in anthropic.ts). */
export const DEFAULT_REVIEWER = "claude-haiku-5-5";
/** The optional model narrator (`--model-narrator`, EARTHDECK_NARRATOR_MODEL); the default narrator is the template. */
export const DEFAULT_MODEL_NARRATOR = "claude-opus-5-6";

/** Key variable, default model and endpoint per review provider. Free-tier model ids change: override with EARTHDECK_REVIEW_MODEL. */
export const REVIEW_PROVIDERS: Readonly<Record<string, { key: string; model: string; baseUrl?: string }>> = {
  anthropic: { key: "ANTHROPIC_API_KEY", model: DEFAULT_REVIEWER },
  gemini: { key: "GEMINI_API_KEY", model: "gemini-3.8-flash", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  openrouter: { key: "OPENROUTER_API_KEY", model: "z-ai/glm-5.3:free", baseUrl: "https://openrouter.ai/api/v1" },
  groq: { key: "GROQ_API_KEY", model: "openai/gpt-oss-120b", baseUrl: "https://api.groq.com/openai/v1" },
};

type Env = Record<string, string | undefined>;

/**
 * The reviewer this deployment uses: EARTHDECK_REVIEW_PROVIDER (default anthropic), its API key,
 * and `model` or EARTHDECK_REVIEW_MODEL over the provider's default. The free tiers count as
 * $0 a call unless EARTHDECK_REVIEW_PRICE ("in,out" in $ per 1M tokens) says the tier is paid.
 */
export function reviewProvider(env: Env = process.env, model?: string): Provider {
  const name = (env.EARTHDECK_REVIEW_PROVIDER ?? "anthropic").toLowerCase();
  const p = Object.hasOwn(REVIEW_PROVIDERS, name) ? REVIEW_PROVIDERS[name] : undefined;
  if (!p) throw new OverviewError(`EARTHDECK_REVIEW_PROVIDER "${name}" is not one of ${Object.keys(REVIEW_PROVIDERS).join(", ")}`);
  const apiKey = env[p.key];
  if (!apiKey) throw new OverviewError(`${p.key} is not set — the analyst's reviewer (${name}) needs it (nothing was changed)`);
  const id = model ?? env.EARTHDECK_REVIEW_MODEL ?? p.model;
  if (!p.baseUrl) return anthropicProvider(apiKey, id);
  const price = (env.EARTHDECK_REVIEW_PRICE ?? "0,0").split(",").map(Number);
  if (price.length !== 2 || price.some((x) => !Number.isFinite(x) || x < 0)) throw new OverviewError('EARTHDECK_REVIEW_PRICE must be "input,output" in $ per 1M tokens, e.g. "0.3,2.5"');
  const config: ChatConfig = { name, baseUrl: p.baseUrl, apiKey, model: id, price: [price[0]!, price[1]!] };
  return { name, model: id, call: (o) => callChat(config, o) };
}
