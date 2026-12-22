// The reviewer's providers, offline: the OpenAI-style chat client behind the free tiers
// (Gemini, OpenRouter, Groq) against a fetch mock, and the env-driven choice of reviewer.
// Response and error shapes are the documented ones; the three error bodies in "a failing
// provider" are what the live endpoints returned to a keyless probe on 2026-12-22.

import { test } from "node:test";
import assert from "node:assert/strict";
import { REVIEW_JSON_SCHEMA } from "../src/analyst/checks.js";
import { callChat, DEFAULT_REVIEWER, ProviderError, REVIEW_PROVIDERS, reviewProvider } from "../src/analyst/providers.js";
import { OverviewError } from "../src/errors.js";
import { jsonResponse, mockFetch } from "./helpers.js";

const VERDICT = { verdict: "hold", reasons: ["the 38.2 ha figure is not in the evidence shown"], checks: { evidenceSupportsClaims: false, blindSpotsAcknowledged: true, noIndividualsNamed: true, controlAoi: false } };
const completion = (content: string, extra: Record<string, unknown> = {}) => ({ id: "x", model: "served-model", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 3000, completion_tokens: 400 }, ...extra });
const ASK = { system: "You are the reviewer.", user: "<finding>{}</finding>", schema: REVIEW_JSON_SCHEMA };
const config = (name: string, price: [number, number] = [0, 0]) => ({ name, baseUrl: REVIEW_PROVIDERS[name]!.baseUrl!, apiKey: "test-key", model: REVIEW_PROVIDERS[name]!.model, price });

test("chat provider: one strict-JSON request; the answer, the serving model, tokens and a free-tier cost of $0 come back", async (t) => {
  const fm = mockFetch(() => jsonResponse(completion(JSON.stringify(VERDICT))));
  t.after(fm.restore);
  const r = await callChat(config("openrouter"), ASK);

  const call = fm.calls[0]!;
  assert.equal(call.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(call.method, "POST");
  assert.equal(call.headers.authorization, "Bearer test-key");
  const body = JSON.parse(call.body!) as { model: string; messages: { role: string; content: string }[]; response_format: { type: string; json_schema: { strict: boolean; schema: unknown } } };
  assert.equal(body.model, "z-ai/glm-5.3:free");
  assert.deepEqual(body.messages, [{ role: "system", content: ASK.system }, { role: "user", content: ASK.user }]);
  assert.equal(body.response_format.type, "json_schema");
  assert.equal(body.response_format.json_schema.strict, true);
  assert.deepEqual(body.response_format.json_schema.schema, REVIEW_JSON_SCHEMA);

  assert.deepEqual(r.data, VERDICT);
  assert.equal(r.model, "served-model", "the ledger records the model that answered");
  assert.deepEqual(r.usage, { input_tokens: 3000, output_tokens: 400 });
  assert.equal(r.costUsd, 0);
  assert.match(r.requestSha256, /^[0-9a-f]{64}$/);
  assert.match(r.responseSha256, /^[0-9a-f]{64}$/);
});

test("chat provider: a fenced answer parses; Gemini's models/ prefix is dropped; a paid tier is priced; OpenRouter's own cost wins", async (t) => {
  const answers = [
    completion("```json\n" + JSON.stringify(VERDICT) + "\n```", { model: "models/gemini-3.8-flash" }),
    completion(JSON.stringify(VERDICT), { usage: { prompt_tokens: 3000, completion_tokens: 400, cost: 0.00042 } }),
  ];
  const fm = mockFetch(() => jsonResponse(answers.shift()));
  t.after(fm.restore);
  const g = await callChat(config("gemini", [0.3, 2.5]), ASK);
  assert.equal(fm.calls[0]!.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.deepEqual(g.data, VERDICT);
  assert.equal(g.model, "gemini-3.8-flash");
  assert.ok(Math.abs(g.costUsd! - (3000 * 0.3 + 400 * 2.5) / 1e6) < 1e-12);
  assert.equal((await callChat(config("openrouter"), ASK)).costUsd, 0.00042);
});

test("chat provider: a failing provider is a ProviderError with the reason the run stops for", async (t) => {
  const answers: [Response, string, number][] = [
    // Keyless probes of the live endpoints, 2026-12-22.
    [jsonResponse([{ error: { code: 400, message: "Please pass a valid API key", status: "INVALID_ARGUMENT" } }], { status: 400 }), "auth", 400],
    [jsonResponse({ error: { message: "Missing Authentication header", code: 401 } }, { status: 401 }), "auth", 401],
    [jsonResponse({ error: { message: "Invalid API Key", type: "invalid_request_error", code: "invalid_api_key" } }, { status: 401 }), "auth", 401],
    // Documented shapes.
    [jsonResponse({ error: { message: "Insufficient credits", code: 402 } }, { status: 402 }), "credit", 402],
    [jsonResponse({ error: { message: "Rate limit exceeded: free-models-per-day", code: 429 } }, { status: 429 }), "quota", 429],
    [jsonResponse([{ error: { code: 429, message: "You exceeded your current quota", status: "RESOURCE_EXHAUSTED" } }], { status: 429 }), "quota", 429],
    [jsonResponse({ error: { message: "Provider returned error", code: 502 } }, { status: 502 }), "error", 502],
    // OpenRouter can report an upstream failure inside an HTTP 200.
    [jsonResponse({ error: { message: "Rate limit exceeded", code: 429 } }), "quota", 429],
    [jsonResponse({ choices: [{ error: { message: "Upstream provider is down", code: 503 } }] }), "error", 503],
    [new Response("<html>Bad gateway</html>", { status: 502 }), "error", 502],
  ];
  const expected = answers.map(([, reason, status]) => [reason, status]);
  const fm = mockFetch(() => answers.shift()![0]);
  t.after(fm.restore);
  const got: [string, number | undefined][] = [];
  for (let i = 0; i < expected.length; i++) {
    await assert.rejects(callChat(config("openrouter"), ASK), (e: unknown) => {
      assert.ok(e instanceof ProviderError, `#${i}: ${String(e)}`);
      got.push([e.reason, e.status]);
      return true;
    });
  }
  assert.deepEqual(got, expected);

  fm.restore();
  const down = mockFetch(() => {
    throw new TypeError("fetch failed");
  });
  t.after(down.restore);
  await assert.rejects(callChat(config("groq"), ASK), (e: unknown) => e instanceof ProviderError && e.reason === "error" && /groq API unreachable: fetch failed/.test(e.message));
});

test("chat provider: one bad answer is a per-case error, not a provider failure", async (t) => {
  const answers = [
    jsonResponse(completion("I think this should be published.")),
    jsonResponse({ ...completion('{"verdict": "pub'), choices: [{ message: { content: '{"verdict": "pub' }, finish_reason: "length" }] }),
    // Groq, when a model's JSON breaks the schema.
    jsonResponse({ error: { message: "Generated JSON does not match the expected schema. Please adjust your prompt.", type: "invalid_request_error", code: "json_validate_failed" } }, { status: 400 }),
    // A dossier too large for a small free tier.
    jsonResponse({ error: { message: "Request too large for model on tokens per minute (TPM)", code: "rate_limit_exceeded" } }, { status: 413 }),
  ];
  const fm = mockFetch(() => answers.shift()!);
  t.after(fm.restore);
  const perCase = (re: RegExp) => (e: unknown) => e instanceof OverviewError && !(e instanceof ProviderError) && re.test(e.message);
  await assert.rejects(callChat(config("groq"), ASK), perCase(/no parseable JSON/));
  await assert.rejects(callChat(config("groq"), ASK), perCase(/output limit/));
  await assert.rejects(callChat(config("groq"), ASK), perCase(/does not match the expected schema/));
  await assert.rejects(callChat(config("groq"), ASK), perCase(/Request too large/));
});

test("reviewProvider: Anthropic's cheapest model by default; a free tier by env; the key it needs is named", async (t) => {
  const dflt = reviewProvider({ ANTHROPIC_API_KEY: "k" });
  assert.deepEqual([dflt.name, dflt.model], ["anthropic", DEFAULT_REVIEWER]);
  assert.equal(DEFAULT_REVIEWER, "claude-haiku-5-5");
  assert.deepEqual(Object.keys(REVIEW_PROVIDERS), ["anthropic", "gemini", "openrouter", "groq"]);

  for (const [name, p] of Object.entries(REVIEW_PROVIDERS)) {
    const got = reviewProvider({ EARTHDECK_REVIEW_PROVIDER: name, [p.key]: "k" });
    assert.deepEqual([got.name, got.model], [name, p.model]);
    assert.throws(() => reviewProvider({ EARTHDECK_REVIEW_PROVIDER: name }), (e: unknown) => e instanceof OverviewError && e.message.startsWith(`${p.key} is not set`));
  }
  // A key for another provider is not a key for this one.
  assert.throws(() => reviewProvider({ EARTHDECK_REVIEW_PROVIDER: "gemini", ANTHROPIC_API_KEY: "k" }), /GEMINI_API_KEY is not set/);
  assert.throws(() => reviewProvider({ EARTHDECK_REVIEW_PROVIDER: "github", GITHUB_TOKEN: "k" }), /"github" is not one of anthropic, gemini, openrouter, groq/);
  assert.throws(() => reviewProvider({ EARTHDECK_REVIEW_PROVIDER: "constructor" }), /"constructor" is not one of/);

  // Model: the --model-reviewer flag, then EARTHDECK_REVIEW_MODEL, then the provider's default.
  const env = { EARTHDECK_REVIEW_PROVIDER: "OpenRouter", OPENROUTER_API_KEY: "k", EARTHDECK_REVIEW_MODEL: "openrouter/free" };
  assert.equal(reviewProvider(env).model, "openrouter/free");
  assert.equal(reviewProvider(env, "nvidia/nemotron-3.5-super-vl:free").model, "nvidia/nemotron-3.5-super-vl:free");

  // A paid tier of a chat provider is priced by EARTHDECK_REVIEW_PRICE, so the daily $ cap stays true.
  assert.throws(() => reviewProvider({ ...env, EARTHDECK_REVIEW_PRICE: "cheap" }), /EARTHDECK_REVIEW_PRICE must be/);
  const fm = mockFetch(() => jsonResponse(completion(JSON.stringify(VERDICT))));
  t.after(fm.restore);
  const paid = await reviewProvider({ ...env, EARTHDECK_REVIEW_PRICE: "0.5,1.5" }).call(ASK);
  assert.ok(Math.abs(paid.costUsd! - (3000 * 0.5 + 400 * 1.5) / 1e6) < 1e-12);
  assert.equal(JSON.parse(fm.calls[0]!.body!).model, "openrouter/free");
});
