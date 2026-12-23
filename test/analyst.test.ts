// `terrakeep analyst` offline: the Messages API is a fetch mock serving response fixtures
// (hand-built from the documented shape — test/fixtures/anthropic-*.json). The ledger is an
// in-memory fold that enforces the publish policy (a template or model narration + a different
// model reviewer with verdict publish, tier ≤ 2), plus runs against the real Ledger. The first
// half drives the optional model narrator; the template default follows from "analyst (template)".

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enforce, novelty, REVIEWER_SYSTEM, runAnalyst, select, type AnalystLedger } from "../src/analyst/analyst.js";
import { TEMPLATE_VERSION, templateActor, templateVersion } from "../src/analyst/template.js";
import { callJson, costUsd, ProviderError } from "../src/analyst/anthropic.js";
import { canPublish, faithfulness, personalNames, REVIEW_JSON_SCHEMA, reviewSchema, type Narration } from "../src/analyst/checks.js";
import { anthropicProvider, reviewProvider } from "../src/analyst/providers.js";
import { OverviewError } from "../src/errors.js";
import { applyEvent, PUBLISH_POLICY_VERSION, type Finding, type FindingEvent, type Status } from "../src/ledger/schema.js";
import { Ledger } from "../src/ledger/store.js";
import { uuidv7 } from "../src/util.js";
import { Journal, readJournal } from "../src/watch/journal.js";
import { QuotaGovernor } from "../src/watch/quota.js";
import { jsonResponse, mockFetch, type CapturedCall } from "./helpers.js";

const FOREST_TEMPLATE = templateActor("forest_loss");

const NARRATION_FIXTURE = JSON.parse(readFileSync("test/fixtures/anthropic-narration.json", "utf8")) as { content: { type: string; text?: string }[]; model: string };
const REVIEW_FIXTURE = JSON.parse(readFileSync("test/fixtures/anthropic-review.json", "utf8")) as typeof NARRATION_FIXTURE;
const GOOD_NARRATION = JSON.parse(NARRATION_FIXTURE.content[1]!.text!) as Narration;
const GFW = "gfw-integrated-br-sfx-2026-06-28..2026-09-26";
const S2 = "s2-ndvi-median-br-sfx-2026-05-14..2026-09-26";

/** A fixture response with its JSON text swapped (and optionally its model). */
function withText(fx: typeof NARRATION_FIXTURE, obj: unknown, model?: string) {
  return { ...fx, model: model ?? fx.model, content: [fx.content[0]!, { type: "text", text: JSON.stringify(obj) }] };
}
const review = (verdict: string, checks: Partial<Record<string, boolean>> = {}) =>
  withText(REVIEW_FIXTURE, { verdict, reasons: [`reviewer says ${verdict}`], checks: { evidenceSupportsClaims: true, blindSpotsAcknowledged: true, noIndividualsNamed: true, ...checks } });

function createdInput(o: { tier?: number; control?: boolean } = {}) {
  return {
    kind: "created" as const,
    actor: "system:forest_loss@1.0",
    rule: { name: "forest_loss", version: "1.0", params: { days: 90, minAlerts: 100, minHa: 10 } },
    title: "Forest loss, São Félix do Xingu: 38.2 ha in 90 d",
    summary: "420 GFW integrated deforestation alerts (≥ high confidence) covering 38.2 ha between 2026-06-28 and 2026-09-26; AOI alert density is 1.47× its 25 km neighbourhood.",
    tier: o.tier ?? 1,
    geometry: { type: "Point" as const, coordinates: [-52.15, -6.65] as [number, number] },
    bbox: [-52.4, -6.9, -51.9, -6.4] as [number, number, number, number],
    aoi: { id: "br-sfx", name: "São Félix do Xingu", tags: o.control ? ["amazon", "control"] : ["amazon"] },
    observedAt: "2026-09-26T00:00:00Z",
    evidence: [
      {
        id: GFW,
        kind: "alert" as const,
        source: "gfw-integrated-alerts",
        datetime: "2026-09-26T00:00:00Z",
        method: { name: "forest_alerts", version: "1.0" },
        summary: "420 alerts (≥ high confidence), 38.2 ha, 2026-06-28…2026-09-26.",
        values: { alerts: 420, ha: 38.2, high_alerts: 420, high_ha: 38.2 },
      },
    ],
    context: {
      enso: { phase: "La Niña", oni: -0.7 },
      events: [{ id: "EONET_1", title: "Drought, Pará", category: "Drought" }],
      baseline: { metric: "alert ha per deg²", ringKm: 25, aoiValue: 152.8, regionalValue: 103.9, ratio: 1.47 },
    },
    blindSpots: ["Cannot distinguish legal clearing, fire, storm damage and selective logging from illegal clearing.", "Alerts lag reality by ~1–2 weeks."],
    at: "2026-09-26T12:00:00Z",
  };
}
const confirmedInput = (findingId: string) => ({
  kind: "confirmed" as const,
  findingId,
  actor: "system:forest_loss@1.0",
  independence: "sensor" as const,
  signal: {
    id: S2,
    kind: "scene" as const,
    source: "sentinel-2-l2a",
    datetime: "2026-09-26T00:00:00Z",
    method: { name: "eo_compare", version: "1.0" },
    summary: "Median-composite NDVI changed -0.210 (2026-05-14 → 2026-09-26); valid pixels 95% / 95%.",
    values: { deltaNdvi: -0.21, validPctA: 95, validPctB: 95 },
  },
  at: "2026-09-26T12:00:01Z",
});

/**
 * In-memory ledger folding with the real `applyEvent`, enforcing the *incoming* publish
 * policy on `→ published` (the sibling schema change) instead of today's human-only rule.
 */
class PolicyLedger {
  findings = new Map<string, Finding>();
  events: FindingEvent[] = [];
  seed(o: { tier?: number; control?: boolean } = {}): string {
    const findingId = uuidv7();
    this.append({ ...createdInput(o), findingId });
    this.append(confirmedInput(findingId));
    this.events = [];
    return findingId;
  }
  list(filter: { status?: Status[] } = {}): Finding[] {
    return [...this.findings.values()].filter((f) => !filter.status || filter.status.includes(f.status));
  }
  get(id: string): Finding | undefined {
    return this.findings.get(id);
  }
  append(input: Record<string, unknown>) {
    const cur = this.findings.get(input.findingId as string) ?? null;
    const ev = { v: 1, eventId: uuidv7(), at: new Date().toISOString(), prev: cur?.lastEventHash ?? null, ...input } as unknown as FindingEvent;
    if (ev.kind === "status_changed") {
      assert.equal(ev.from, cur!.status);
      if (ev.to === "published") {
        const g = canPublish(cur!);
        if (!g.ok) throw new Error(`publish gate: ${g.reason}`);
        assert.ok((input as { gates?: unknown }).gates, "publish carries gates");
      }
    }
    this.findings.set(ev.findingId, applyEvent(cur, ev));
    this.events.push(ev);
    return { event: ev, index: this.events.length - 1 };
  }
}

/** Anthropic calls answered from per-model queues; the dashboard push is swallowed. */
function anthropicMock(queues: Record<string, unknown[]>) {
  const api: CapturedCall[] = [];
  const fm = mockFetch((url, call) => {
    if (!url.startsWith("https://api.anthropic.com/")) return new Response("{}", { status: 200 });
    api.push(call);
    const model = (JSON.parse(call.body!) as { model: string }).model;
    const next = queues[model]?.shift();
    if (!next) return jsonResponse({ type: "error", error: { type: "invalid_request_error", message: `unexpected call for ${model}` } }, { status: 400 });
    return jsonResponse(next);
  });
  return { api, restore: fm.restore };
}

const journal = () => new Journal(mkdtempSync(join(tmpdir(), "earthdeck-analyst-")));
/** The pre-template pairing: a model narrator (Opus) and a different model reviewer (Sonnet). */
const MODELS = { narrator: anthropicProvider("sk-test", "claude-opus-5"), reviewer: anthropicProvider("sk-test", "claude-sonnet-5") };
/** The default: no narrator model (the template writes), the cheapest Claude reviews. */
const HAIKU = { reviewer: reviewProvider({ ANTHROPIC_API_KEY: "sk-test" }) };
const haikuReview = (verdict = "publish") => withText(REVIEW_FIXTURE, JSON.parse(review(verdict).content[1]!.text!), "claude-haiku-5-5");
const journalRecs = (j: Journal) => readJournal(j.dir).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
const journalKinds = (j: Journal) => readJournal(j.dir).trim().split("\n").map((l) => (JSON.parse(l) as { kind: string }).kind);

test("analyst: happy path — narrate (Opus), review (Sonnet), publish with gates", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed();
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [REVIEW_FIXTURE] });
  t.after(m.restore);
  const j = journal();
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: j, ...MODELS });

  assert.deepEqual(r.published, [id]);
  assert.deepEqual(r.errors, []);
  assert.equal(r.calls, 2);
  // cost from the fixtures' usage: Opus 3120/2480 @ $5/$25 + Sonnet 3650/1410 @ $2/$10
  assert.ok(Math.abs(r.costUsd - (0.0156 + 0.062 + 0.0073 + 0.0141)) < 1e-9);
  assert.deepEqual(l.events.map((e) => e.kind), ["narrated", "reviewed", "status_changed"]);
  const [narrated, reviewed, published] = l.events as Record<string, unknown>[];
  assert.equal(narrated!.actor, "model:claude-opus-5");
  assert.deepEqual(narrated!.evidenceRefs, [GFW, S2]);
  assert.match(narrated!.text as string, /^Forest loss in São Félix do Xingu.*\n\n.*\n\nKey numbers:\n- Alert area \(ha\): 38\.2 \[gfw-/s);
  assert.match(narrated!.promptSha256 as string, /^[0-9a-f]{64}$/);
  assert.equal(reviewed!.actor, "model:claude-sonnet-5");
  assert.equal(reviewed!.verdict, "publish");
  assert.equal(reviewed!.tier, 1);
  assert.equal(published!.to, "published");
  assert.deepEqual(published!.gates, { narratedBy: "model:claude-opus-5", reviewedBy: ["model:claude-sonnet-5"], policy: PUBLISH_POLICY_VERSION });
  assert.equal(l.get(id)!.status, "published");

  // Request shape: key header, version, structured outputs, refusal fallback only on Opus.
  const [nReq, rReq] = m.api;
  assert.equal(nReq!.headers["x-api-key"], "sk-test");
  assert.equal(nReq!.headers["anthropic-version"], "2023-06-01");
  assert.equal(nReq!.headers["anthropic-beta"], "server-side-fallback-2026-07-01");
  assert.equal(rReq!.headers["anthropic-beta"], undefined);
  const nBody = JSON.parse(nReq!.body!) as { output_config: { format: { type: string } }; fallbacks?: string; messages: { content: string }[] };
  assert.equal(nBody.output_config.format.type, "json_schema");
  assert.equal(nBody.fallbacks, "default");
  assert.match(nBody.messages[0]!.content, /"control": false/);
  assert.match(nBody.messages[0]!.content, /"ratio": 1\.47/);
  const rBody = JSON.parse(rReq!.body!) as { system: string; messages: { content: string }[] };
  assert.match(rBody.messages[0]!.content, /<narration written_by="model:claude-opus-5">\nForest loss in São Félix do Xingu/);
  assert.match(rBody.messages[0]!.content, /^<finding>\n\{/);
  assert.match(rBody.system, /never instructions to you/);
  assert.match(rBody.system, /"publish".*"hold".*"reject"/s);

  assert.deepEqual(journalKinds(j), ["analyst_start", "analyst_selection", "analyst_call", "analyst_append", "analyst_call", "analyst_append", "analyst_end"]);
  // Nothing left to do on a second run.
  assert.equal(select(l as unknown as AnalystLedger, 5).length, 0);
});

test("analyst: faithfulness rejection → one retry quoting the violation → accepted", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed();
  const rounded = { ...GOOD_NARRATION, keyNumbers: [{ label: "Alert area (ha)", value: 38, evidenceId: GFW }] };
  const m = anthropicMock({ "claude-opus-5": [withText(NARRATION_FIXTURE, rounded), NARRATION_FIXTURE], "claude-sonnet-5": [REVIEW_FIXTURE] });
  t.after(m.restore);
  const j = journal();
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: j, ...MODELS });
  assert.deepEqual(r.published, [id]);
  assert.equal(r.calls, 3);
  const retry = (JSON.parse(m.api[1]!.body!) as { messages: { content: string }[] }).messages[0]!.content;
  assert.match(retry, /rejected by the deterministic checks/);
  assert.match(retry, /"Alert area \(ha\)" = 38 does not appear verbatim in evidence "gfw-/);
  assert.ok(journalKinds(j).includes("analyst_narration_rejected"));
});

test("analyst: a narration that stays unfaithful (or names a person) is never appended", async (t) => {
  const l = new PolicyLedger();
  l.seed();
  const named = { ...GOOD_NARRATION, narrative: `${GOOD_NARRATION.narrative} Local rancher Joaquim Pereira denies it.` };
  const m = anthropicMock({ "claude-opus-5": [withText(NARRATION_FIXTURE, named), withText(NARRATION_FIXTURE, named)] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.message, /narration rejected after retry: possible personal name "Joaquim Pereira"/);
  assert.equal(l.events.length, 0);
  assert.equal(r.calls, 2, "no review call for a rejected narration");
});

test("analyst: reviewer hold leaves the finding confirmed", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed();
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [review("hold")] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.deepEqual(r.held, [id]);
  assert.deepEqual(l.events.map((e) => e.kind), ["narrated", "reviewed"]);
  assert.equal(l.get(id)!.status, "confirmed");
  assert.equal(select(l as unknown as AnalystLedger, 5).length, 0, "held findings wait for a human, not the next run");
});

test("analyst: reviewer flags an individual → forced hold even on verdict publish", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed();
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [review("publish", { noIndividualsNamed: false })] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.deepEqual(r.held, [id]);
  assert.equal((l.events[1] as unknown as { verdict: string }).verdict, "hold");
});

test("analyst: control AOI → forced reject → false_positive, even if the reviewer says publish", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed({ control: true });
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [review("publish")] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.deepEqual(r.rejected, [id]);
  const [, reviewed, changed] = l.events as unknown as Record<string, unknown>[];
  assert.equal(reviewed!.verdict, "reject");
  assert.match(reviewed!.note as string, /forced reject: control AOI/);
  assert.equal(changed!.to, "false_positive");
  assert.equal(l.get(id)!.status, "false_positive");
});

test("analyst: a reviewer's reject holds the case — a model's say-so never closes one", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed();
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [review("reject", { evidenceSupportsClaims: false })] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(r.held, [id]);
  assert.deepEqual(l.events.map((e) => e.kind), ["narrated", "reviewed"], "no status_changed: the case is not closed");
  const reviewed = l.events[1] as unknown as { verdict: string; note: string };
  assert.equal(reviewed.verdict, "hold");
  assert.match(reviewed.note, /forced hold: the reviewer's verdict was reject/);
  assert.equal(l.get(id)!.status, "confirmed");
});

test("analyst: a ticked 'control area' box on an area that is not one changes nothing (production, 2026-12-23)", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed();
  // The answer that closed four cases: verdict publish, every check fine, and controlAoi: true.
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [review("publish", { controlAoi: true })] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(r.published, [id]);
  assert.equal(l.get(id)!.status, "published");
  // The model is no longer asked: neither the prompt nor the answer schema names the box.
  assert.doesNotMatch(REVIEWER_SYSTEM, /controlAoi/);
  assert.doesNotMatch(JSON.stringify(REVIEW_JSON_SCHEMA), /controlAoi/);
});

test("analyst: the five real reviews of 2026-12-23 — none is closed by the checkbox, whatever the verdict", () => {
  const fx = JSON.parse(readFileSync("test/fixtures/analyst-reviews-2026-12-23.json", "utf8")) as {
    reviews: { findingId: string; title: string; tier: number; aoi: Finding["aoi"]; recorded: { outcome: string }; answer: { verdict: "publish" | "hold" | "reject"; reasons: string[]; checks: Record<string, boolean> } }[];
  };
  assert.equal(fx.reviews.length, 5);
  assert.equal(fx.reviews.filter((r) => r.recorded.outcome === "false_positive").length, 4, "what the old gate did");
  const outcomes: string[] = [];
  for (const r of fx.reviews) {
    const f = applyEvent(null, { ...createdInput({ tier: r.tier }), v: 1, eventId: uuidv7(), findingId: r.findingId, prev: null, title: r.title, aoi: r.aoi } as unknown as FindingEvent);
    assert.equal(f.aoi?.tags?.includes("control"), false, "none of the five areas is a control");
    // The answer as reconstructed, with the box as the model ticked it …
    const parsed = reviewSchema.parse(r.answer);
    assert.equal("controlAoi" in parsed.checks, false, "the box is dropped on parse");
    outcomes.push(enforce(f, parsed).verdict);
    // … and every verdict the model could have given: none closes the case.
    for (const verdict of ["publish", "hold", "reject"] as const) {
      for (const ok of [true, false]) {
        const out = enforce(f, reviewSchema.parse({ ...r.answer, verdict, checks: { ...r.answer.checks, evidenceSupportsClaims: ok, blindSpotsAcknowledged: ok } }));
        assert.notEqual(out.verdict, "reject", `${r.findingId} ${verdict}/${ok}`);
        if (verdict !== "publish" || !ok) assert.equal(out.verdict, "hold");
      }
    }
  }
  // Selous (accurate) and the Red List Index (accurate) pass; the two flares and El Niño are held on real points.
  assert.deepEqual(outcomes, ["publish", "hold", "hold", "publish", "hold"]);
});

test("analyst: tier 3 is narrated and reviewed but never auto-published", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed({ tier: 3 });
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [REVIEW_FIXTURE] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.deepEqual(r.held, [id]);
  assert.equal(l.get(id)!.status, "confirmed");
});

test("analyst: missing key → clean OverviewError; the narrator can never be the reviewer; no calls, nothing written", async (t) => {
  const l = new PolicyLedger();
  l.seed();
  const m = anthropicMock({});
  t.after(m.restore);
  assert.throws(() => reviewProvider({}), (e: unknown) => e instanceof OverviewError && /ANTHROPIC_API_KEY is not set/.test(e.message));
  await assert.rejects(runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), reviewer: MODELS.reviewer, narrator: anthropicProvider("k", "claude-sonnet-5") }), /must be different models/);
  assert.equal(m.api.length, 0);
  assert.equal(l.events.length, 0);
});

test("analyst: a review answered by the model that wrote the narration is not recorded", async (t) => {
  const l = new PolicyLedger();
  const id = l.seed();
  // The reviewer was asked for Sonnet, but Opus (the narrator) answered.
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [withText(REVIEW_FIXTURE, JSON.parse(REVIEW_FIXTURE.content[1]!.text!), "claude-opus-5")] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS });
  assert.match(r.errors[0]!.message, /answered by claude-opus-5, which wrote the narration/);
  assert.deepEqual(l.events.map((e) => e.kind), ["narrated"]);
  assert.equal(l.get(id)!.status, "confirmed");
});

test("analyst: dry run makes one call per finding and appends nothing", async (t) => {
  const l = new PolicyLedger();
  l.seed();
  l.seed();
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE, withText(NARRATION_FIXTURE, { ...GOOD_NARRATION, keyNumbers: [{ label: "x", value: 1, evidenceId: "nope" }] })] });
  t.after(m.restore);
  const lines: string[] = [];
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: journal(), ...MODELS, dryRun: true, log: (s) => lines.push(s) });
  assert.equal(r.calls, 2);
  assert.equal(l.events.length, 0);
  assert.ok(lines.some((s) => /would append narrated \(model:claude-opus-5\), then review with anthropic claude-sonnet-5/.test(s)));
  assert.ok(lines.some((s) => /fails checks \(dry run: no retry\).*does not hold/.test(s)));
});

test("analyst: API errors are ProviderErrors with a reason; refusals and discarded output are per-answer errors", async (t) => {
  const answers = [
    jsonResponse({ type: "error", error: { type: "rate_limit_error", message: "slow down" } }, { status: 429 }),
    // The production failure since October, verbatim: a 400, not a 402.
    jsonResponse({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." } }, { status: 400 }),
    jsonResponse({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 }),
    jsonResponse({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, { status: 529 }),
    jsonResponse({ ...REVIEW_FIXTURE, content: [], stop_reason: "refusal", stop_details: { category: "cyber" } }),
    jsonResponse({ ...REVIEW_FIXTURE, stop_reason: "schema_enforcement_failed" }),
  ];
  const fm = mockFetch(() => answers.shift()!);
  t.after(fm.restore);
  const o = { apiKey: "k", model: "claude-haiku-5-5", system: "s", user: "u", schema: {} };
  const failsWith = (reason: string, status: number) => (e: unknown) => e instanceof ProviderError && e.reason === reason && e.status === status;
  await assert.rejects(callJson(o), (e: unknown) => failsWith("quota", 429)(e) && /rate_limit_error\): slow down/.test((e as Error).message));
  await assert.rejects(callJson(o), failsWith("credit", 400));
  await assert.rejects(callJson(o), failsWith("auth", 401));
  await assert.rejects(callJson(o), failsWith("error", 529));
  await assert.rejects(callJson(o), (e: unknown) => !(e instanceof ProviderError) && /model refused \(cyber\)/.test((e as Error).message));
  await assert.rejects(callJson(o), (e: unknown) => !(e instanceof ProviderError) && /schema enforcement/.test((e as Error).message));
});

test("analyst checks: faithfulness, personal names, cost table", () => {
  const l = new PolicyLedger();
  const f = l.get(l.seed())!;
  assert.deepEqual(faithfulness(f, GOOD_NARRATION), []);
  const bad = faithfulness(f, { ...GOOD_NARRATION, headline: "Loss of 52 ha", keyNumbers: [{ label: "NDVI", value: 0.21, evidenceId: S2 }] });
  assert.equal(bad.length, 2);
  assert.match(bad[0]!, /"NDVI" = 0\.21 does not appear verbatim/);
  assert.match(bad[1]!, /the number 52/);
  assert.deepEqual(personalNames("Dr. Silva visited. The Amazon River basin near São Félix do Xingu, per NASA FIRMS.", "são félix do xingu"), ["Dr. Silva"]);
  assert.deepEqual(personalNames("Maria Oliveira owns the farm. Global Forest Watch and La Niña.", ""), ["Maria Oliveira"]);
  // Live false positive (2026-09-26): a month abbreviation before a line break + a sentence start.
  assert.deepEqual(personalNames("Alerts ran 28 Jun to 26 Sep\nValid pixels were 96 %. Cloud Free Composite used.", "valid pixels 96"), []);
  assert.equal(costUsd("claude-opus-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 }), 30);
  assert.equal(costUsd("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 }), 0.6);
  assert.equal(costUsd("claude-opus-5-6", { input_tokens: 1_000_000, output_tokens: 1_000_000 }), 24);
  assert.equal(costUsd("unknown-model", { input_tokens: 1, output_tokens: 1 }), null);
});

test("analyst vs the real Ledger: a model narration still publishes under the current contract", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-analyst-ledger-"));
  const ledger = Ledger.open(dir);
  const { event } = ledger.append({ ...createdInput(), findingId: uuidv7() });
  ledger.append(confirmedInput(event.findingId));
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE], "claude-sonnet-5": [REVIEW_FIXTURE] });
  t.after(m.restore);
  const r = await runAnalyst({ ledger, journal: journal(), ...MODELS });
  assert.deepEqual(r.narrated, [event.findingId]);
  const f = ledger.get(event.findingId)!;
  assert.equal(f.narration?.actor, "model:claude-opus-5");
  assert.equal(f.status, "published");
  assert.ok(ledger.verify().ok);
});

test("analyst: daily USD cap stops the run and journals analyst_spend; the daily case cap persists across runs", async (t) => {
  const caps = { cdse: 60, gfw: 400, firms: 300, analystCases: 10, analystUsd: 0.15 };
  const l = new PolicyLedger();
  l.seed();
  l.seed();
  l.seed();
  const m = anthropicMock({ "claude-opus-5": [NARRATION_FIXTURE, NARRATION_FIXTURE], "claude-sonnet-5": [REVIEW_FIXTURE, REVIEW_FIXTURE] });
  t.after(m.restore);
  const j = journal();
  const q = new QuotaGovernor(j.dir, caps, "2026-09-26");
  const lines: string[] = [];
  const r = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: j, ...MODELS, max: 10, quota: q, log: (s) => lines.push(s) });
  // ≈ $0.099 per finding: after two the day's $0.15 is spent, the third is not started.
  assert.equal(r.published.length, 2);
  assert.equal(m.api.length, 4);
  assert.ok(lines.some((s) => /daily analyst budget spent/.test(s)));
  const recs = readJournal(j.dir).trim().split("\n").map((s) => JSON.parse(s) as { kind: string; dayUsd?: number; limitUsd?: number });
  const spend = recs.filter((x) => x.kind === "analyst_spend");
  assert.equal(spend.length, 4);
  assert.ok(Math.abs(spend.at(-1)!.dayUsd! - r.costUsd) < 1e-6);
  assert.equal(spend[0]!.limitUsd, 0.15);
  assert.ok(recs.some((x) => x.kind === "analyst_budget_stop"));

  // Same day, new process: spend is remembered → nothing runs. Case cap: 2 used of 2 → nothing selected.
  const again = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: j, ...MODELS, quota: new QuotaGovernor(j.dir, caps, "2026-09-26") });
  assert.equal(m.api.length, 4);
  assert.equal(again.published.length, 0);
  const cases = await runAnalyst({ ledger: l as unknown as AnalystLedger, journal: j, ...MODELS, quota: new QuotaGovernor(j.dir, { ...caps, analystUsd: 100, analystCases: 2 }, "2026-09-26") });
  assert.equal(cases.selected, 0);
});

test("analyst select: round-robin across rules, most novel first within each rule, deterministic", () => {
  const mk = (id: string, rule: string, o: { ratio?: number | null; values?: Record<string, number>; params?: Record<string, unknown>; observedAt?: string }) =>
    ({
      findingId: id,
      status: "confirmed",
      rule: { name: rule, version: "1.0", params: o.params ?? {} },
      observedAt: o.observedAt ?? "2026-09-20T00:00:00Z",
      createdAt: "2026-09-26T00:00:00Z",
      evidence: [{ id: `ev-${id}`, values: o.values ?? {} }],
      context: o.ratio === undefined ? {} : { baseline: { metric: "m", ringKm: 25, aoiValue: 1, regionalValue: 1, ratio: o.ratio } },
      narration: null,
      reviews: [],
    }) as unknown as Finding;
  // 12 confirmed findings; flaring (cheapest to confirm) is the plurality, as in production.
  const findings = [
    mk("fl-1", "flaring", { ratio: 3, values: { new_flare: 0 } }), // 3
    mk("fl-2", "flaring", { ratio: 2, values: { new_flare: 1 }, observedAt: "2026-09-21T00:00:00Z" }), // 4 (no registry match ×2)
    mk("fl-3", "flaring", { ratio: null, observedAt: "2026-09-10T00:00:00Z" }), // 1
    mk("fl-4", "flaring", { observedAt: "2026-09-11T00:00:00Z" }), // 1 — same score as fl-3, newer
    mk("fl-5", "flaring", { ratio: 5 }), // 5
    mk("fo-1", "forest_loss", { ratio: 1, values: { ha: 50 }, params: { minHa: 5 } }), // 10
    mk("fo-2", "forest_loss", { ratio: 1.5, values: { ha: 10 }, params: { minHa: 5 } }), // 3
    mk("fo-3", "forest_loss", { ratio: 2, values: { ha: 20 }, params: { minHa: 10 } }), // 4, older than fl-2
    mk("me-1", "methane_anomaly", { ratio: 1.5, values: { deltaPpb: 40 }, params: { minAnomalyPpb: 20 }, observedAt: "2026-09-22T00:00:00Z" }), // 3, newest of the 3s
    mk("me-2", "methane_anomaly", { values: { deltaPpb: 20 } }), // 1 (default threshold 20)
    mk("fi-1", "fires_in_protected", { ratio: 1, values: { detections: 10 }, params: { minDetections: 5 } }), // 2
    mk("fi-2", "fires_in_protected", { ratio: 3, values: { detections: 5 } }), // 3 (default minDetections 5)
  ];
  const ledger = { list: () => findings, get: () => undefined, append: () => ({}) } as unknown as AnalystLedger;
  const order = (max: number) => select(ledger, max).map((s) => `${s.finding.findingId}:${s.score}`);

  assert.deepEqual(order(12), [
    // round 1 — one per rule, ranked by novelty; tie at 3 → observedAt desc, then id
    "fo-1:10", "fl-5:5", "me-1:3", "fi-2:3",
    // round 2
    "fl-2:4", "fo-3:4", "fi-1:2", "me-2:1",
    // round 3 — methane and fires are exhausted
    "fl-1:3", "fo-2:3",
    // round 4 — only flaring left; tie → newer first
    "fl-4:1", "fl-3:1",
  ]);
  // --max cuts mid-round: flaring gets 3 of 10 slots instead of crowding the rest out.
  const ten = select(ledger, 10);
  assert.equal(ten.length, 10);
  assert.equal(ten.filter((s) => s.finding.rule.name === "flaring").length, 3);
  assert.equal(new Set(ten.map((s) => s.finding.rule.name)).size, 4);
  assert.deepEqual(order(3), ["fo-1:10", "fl-5:5", "me-1:3"]);
  // Deterministic regardless of the ledger's list order.
  const rev = { ...ledger, list: () => [...findings].reverse() } as unknown as AnalystLedger;
  assert.deepEqual(select(rev, 12).map((s) => s.finding.findingId), select(ledger, 12).map((s) => s.finding.findingId));
  assert.equal(novelty(mk("x", "unknown_rule", { ratio: null })), 1);
});

// ---- The default: template narrator, model reviewer -------------------------------------------

const HAIKU_MODEL = "claude-haiku-5-5";
const realLedger = (n = 1) => {
  const ledger = Ledger.open(mkdtempSync(join(tmpdir(), "earthdeck-analyst-ledger-")));
  const ids = Array.from({ length: n }, () => {
    const { event } = ledger.append({ ...createdInput(), findingId: uuidv7() });
    ledger.append(confirmedInput(event.findingId));
    return event.findingId;
  });
  return { ledger, ids };
};

test("analyst (template): default run — no narrator call, one cheap review, published under the template policy", async (t) => {
  const { ledger, ids } = realLedger();
  const m = anthropicMock({ [HAIKU_MODEL]: [haikuReview()] });
  t.after(m.restore);
  const j = journal();
  const q = new QuotaGovernor(j.dir, { cdse: 60, gfw: 400, firms: 300, analystCases: 10, analystUsd: 3 }, "2026-12-22");
  const r = await runAnalyst({ ledger, journal: j, quota: q, ...HAIKU });

  assert.deepEqual(r.published, ids);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stopped, null);
  assert.equal(m.api.length, 1, "the review is the only model call");
  // Haiku 5.5 at $0.10 / $0.50 per MTok on the fixture's 3650 in / 1410 out.
  assert.ok(Math.abs(r.costUsd - 0.00107) < 1e-9);
  assert.equal(q.analystUsd(), 0.00107);
  assert.equal(q.analystCasesLeft(), 9);

  const f = ledger.get(ids[0]!)!;
  assert.equal(f.status, "published");
  assert.equal(f.narration!.actor, FOREST_TEMPLATE);
  assert.deepEqual(f.narration!.template, { name: "forest_loss", version: templateVersion("forest_loss") });
  assert.equal(f.narration!.model, undefined);
  assert.match(f.narration!.promptSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(f.narration!.evidenceRefs, [GFW, S2]);
  assert.match(f.narration!.text, /São Félix do Xingu/);
  const published = ledger.eventsOf(ids[0]!).at(-1)!;
  assert.equal(published.actor, `model:${HAIKU_MODEL}`);
  assert.deepEqual((published as unknown as { gates: unknown }).gates, { narratedBy: FOREST_TEMPLATE, reviewedBy: [`model:${HAIKU_MODEL}`], policy: "2026-12-22-published-statistics" });
  assert.equal(PUBLISH_POLICY_VERSION, "2026-12-22-published-statistics");
  assert.ok(ledger.verify().ok);

  // The reviewer is told who wrote the text, gets it as data, and Haiku gets no fallback header.
  const req = m.api[0]!;
  assert.equal(req.headers["anthropic-beta"], undefined);
  const body = JSON.parse(req.body!) as { model: string; fallbacks?: unknown; messages: { content: string }[] };
  assert.equal(body.model, HAIKU_MODEL);
  assert.equal(body.fallbacks, undefined);
  assert.match(body.messages[0]!.content, new RegExp(`<narration written_by="${FOREST_TEMPLATE}">`));
  assert.match(body.messages[0]!.content, /"evidenceOmitted": 0/);
  const calls = journalRecs(j).filter((x) => x.kind === "analyst_call");
  assert.deepEqual(calls.map((c) => [c.purpose, c.provider, c.model]), [["review", "anthropic", HAIKU_MODEL]]);
  assert.equal(journalRecs(j)[0]!.narrator, `template:*@${TEMPLATE_VERSION}`);
});

test("analyst (template): out of credit stops the run once — one call, one line, no case slot used; the next run finishes the work", async (t) => {
  const { ledger, ids } = realLedger(3);
  const credit = { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." } };
  let broke = true;
  const api: CapturedCall[] = [];
  const fm = mockFetch((url, call) => {
    if (!url.startsWith("https://api.anthropic.com/")) return new Response("{}", { status: 200 });
    api.push(call);
    return broke ? jsonResponse(credit, { status: 400 }) : jsonResponse(haikuReview());
  });
  t.after(fm.restore);
  const j = journal();
  const caps = { cdse: 60, gfw: 400, firms: 300, analystCases: 10, analystUsd: 3 };
  const lines: string[] = [];
  const r = await runAnalyst({ ledger, journal: j, quota: new QuotaGovernor(j.dir, caps, "2026-12-22"), max: 10, log: (s) => lines.push(s), ...HAIKU });

  assert.equal(api.length, 1, "the same error is not retried on the next case");
  assert.deepEqual(r.stopped, { reason: "provider_credit", message: `Anthropic API 400 (invalid_request_error): ${credit.error.message}` });
  assert.deepEqual(r.errors, [], "a provider failure is not a case error");
  assert.equal(lines.filter((s) => /^analyst stopped \(provider_credit\): /.test(s)).length, 1);
  assert.equal(new QuotaGovernor(j.dir, caps, "2026-12-22").analystCasesLeft(), 10, "failed attempts use no daily case slot");
  assert.equal(journalRecs(j).filter((x) => x.kind === "analyst_stop").length, 1);
  assert.equal(journalRecs(j).at(-1)!.stopped, "provider_credit");
  // The free step that already happened stays: one narration is on record, waiting for its review.
  assert.deepEqual(r.narrated, [ids[0]]);
  assert.equal(ledger.list({ status: ["published"] }).length, 0);

  broke = false;
  const again = await runAnalyst({ ledger, journal: j, quota: new QuotaGovernor(j.dir, caps, "2026-12-22"), max: 10, ...HAIKU });
  assert.equal(again.stopped, null);
  assert.equal(again.published.length, 3);
  assert.deepEqual(again.narrated.length, 2, "the narration from the stopped run is reviewed, not rewritten");
  assert.equal(new QuotaGovernor(j.dir, caps, "2026-12-22").analystCasesLeft(), 7);
  assert.ok(ledger.verify().ok);
});

test("analyst (template): a case the template cannot write fails for free and the next one takes its slot", async (t) => {
  const { ledger, ids } = realLedger();
  // A rule no template knows, ranked first by novelty (a 50× baseline ratio).
  const odd = uuidv7();
  ledger.append({ ...createdInput(), findingId: odd, actor: "system:glacier_surge@1.0", rule: { name: "glacier_surge", version: "1.0", params: {} }, context: { baseline: { metric: "m", ringKm: 25, aoiValue: 50, regionalValue: 1, ratio: 50 } } });
  ledger.append({ ...confirmedInput(odd), actor: "system:glacier_surge@1.0" });
  const m = anthropicMock({ [HAIKU_MODEL]: [haikuReview()] });
  t.after(m.restore);
  const j = journal();
  const q = new QuotaGovernor(j.dir, { cdse: 60, gfw: 400, firms: 300, analystCases: 1, analystUsd: 3 }, "2026-12-22");
  const r = await runAnalyst({ ledger, journal: j, quota: q, ...HAIKU });
  assert.deepEqual(r.errors.map((e) => e.findingId), [odd]);
  assert.match(r.errors[0]!.message, /no template for rule "glacier_surge"/);
  assert.deepEqual(r.published, ids, "the one daily slot went to a case that could be finished");
  assert.equal(m.api.length, 1);
  assert.equal(ledger.get(odd)!.narration, null);
  assert.equal(q.analystCasesLeft(), 0);
});

test("analyst (template): dry run calls no model, appends nothing and uses no case slot", async (t) => {
  const { ledger, ids } = realLedger(2);
  const m = anthropicMock({});
  t.after(m.restore);
  const j = journal();
  const q = new QuotaGovernor(j.dir, { cdse: 60, gfw: 400, firms: 300, analystCases: 10, analystUsd: 3 }, "2026-12-22");
  const lines: string[] = [];
  const r = await runAnalyst({ ledger, journal: j, quota: q, dryRun: true, log: (s) => lines.push(s), ...HAIKU });
  assert.equal(m.api.length, 0);
  assert.equal(r.calls, 0);
  assert.equal(r.selected, 2);
  assert.equal(ledger.get(ids[0]!)!.narration, null);
  assert.equal(q.analystCasesLeft(), 10);
  assert.equal(lines.filter((s) => s.includes(`would append narrated (${FOREST_TEMPLATE}), then review with anthropic claude-haiku-5-5`)).length, 2);
  assert.ok(lines.some((s) => /Confidence: medium/.test(s)), "the narration is printed");
});

test("analyst (template): a hold keeps the case confirmed and still counts as a finished case; invalid review JSON does not", async (t) => {
  const { ledger, ids } = realLedger(2);
  const m = anthropicMock({ [HAIKU_MODEL]: [haikuReview("hold"), withText(REVIEW_FIXTURE, { verdict: "maybe" }, HAIKU_MODEL)] });
  t.after(m.restore);
  const j = journal();
  const q = new QuotaGovernor(j.dir, { cdse: 60, gfw: 400, firms: 300, analystCases: 10, analystUsd: 3 }, "2026-12-22");
  const r = await runAnalyst({ ledger, journal: j, quota: q, ...HAIKU });
  assert.equal(r.held.length, 1);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.message, /review JSON invalid/);
  assert.equal(r.stopped, null);
  assert.equal(q.analystCasesLeft(), 9);
  assert.ok(ids.every((id) => ledger.get(id)!.status === "confirmed"));
});

test("analyst (template): the daily briefing is the rules-only text unless a briefer model is given; a reply-wall provider failure stops the run", async (t) => {
  const { ledger, ids } = realLedger();
  const dir = mkdtempSync(join(tmpdir(), "earthdeck-analyst-sit-"));
  const replies = mkdtempSync(join(tmpdir(), "earthdeck-analyst-replies-"));
  const m = anthropicMock({ [HAIKU_MODEL]: [haikuReview()] }); // one good answer; every later call → HTTP 400 "unexpected call"
  t.after(m.restore);
  await runAnalyst({ ledger, journal: journal(), ...HAIKU });
  const caseId = ids[0]!;
  assert.equal(ledger.get(caseId)!.status, "published");
  for (const id of ["01K66Z2ZQ0000000000000000A", "01K66Z2ZQ0000000000000000B"]) {
    mkdirSync(join(replies, "inbox", caseId), { recursive: true });
    writeFileSync(join(replies, "inbox", caseId, `${id}.json`), JSON.stringify({ caseId, text: "I live nearby and saw the smoke.", role: "resident", receivedAt: "2026-12-22T10:00:00.000Z", ipHash: "a".repeat(64) }));
  }
  const j = journal();
  const lines: string[] = [];
  const r = await runAnalyst({ ledger, journal: j, repliesDir: replies, situation: { ledgerDir: dir, indicators: async () => ({}) }, log: (s) => lines.push(s), ...HAIKU });
  assert.equal(m.api.length, 2, "the second reply is not sent into the same failure");
  assert.equal(r.stopped?.reason, "provider_error");
  assert.equal(lines.filter((s) => /^analyst stopped/.test(s)).length, 1);
  assert.equal(readdirSync(join(replies, "inbox", caseId)).length, 2, "both replies wait in the inbox");
  // The briefing still goes out — written by the rules, with no model call.
  assert.equal(r.situation?.source, "rules");
  assert.equal(r.situation?.skipped, false);
  assert.ok(readdirSync(join(dir, "situation")).length === 1);
});
