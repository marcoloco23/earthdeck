// `terrakeep analyst --shadow` — measure the reviewer without recording anything.
//
// For each case it writes today's template text, shows the reviewer exactly what a real run would
// (same system prompt, same dossier, same schema), applies the same deterministic layer, and
// prints what would have happened. It appends nothing: the ledger is opened read-only (a copy
// without the signing key works), no journal line is written, no daily cap is charged. The only
// side effect is the model call itself, bounded by `--max` and `--max-usd`.
//
// Use it before publishing resumes or the reviewer model changes: the output is the evidence for
// "how often does this reviewer hold, and is it right when it does".

import { enforce, REVIEWER_SYSTEM, reviewRequest, templateNarrated } from "./analyst.js";
import { isControl, REVIEW_JSON_SCHEMA, reviewSchema, type Review } from "./checks.js";
import { ProviderError, type Provider } from "./providers.js";
import type { Finding, Status } from "../ledger/schema.js";
import type { Ledger } from "../ledger/store.js";
import { RULES } from "../watch/rules/index.js";

export interface ShadowOptions {
  ledger: Pick<Ledger, "list" | "get">;
  reviewer: Provider;
  /** Most cases to send to the model (default 25). */
  max?: number;
  /** Stop before a call once this much has been spent (default 0.25). */
  maxUsd?: number;
  /** Statuses to draw from, in this order (default: confirmed only — the cases a real run would take). */
  statuses?: Status[];
  /** Exactly these cases, whatever their status (still subject to `max`). */
  ids?: string[];
  log?: (line: string) => void;
}

export interface ShadowCase {
  findingId: string;
  rule: string;
  status: Status;
  control: boolean;
  headline: string;
  narration: string;
  /** The model's own verdict, before the fixed rules. */
  verdict: Review["verdict"];
  /** What a real run would have recorded. */
  enforced: Review["verdict"];
  /** confirmed → published | stays confirmed | false_positive (control areas only). */
  outcome: "published" | "held" | "false_positive";
  checks: Review["checks"];
  reasons: string[];
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
}

export interface ShadowReport {
  reviewer: string;
  cases: ShadowCase[];
  skipped: { findingId: string; rule: string; reason: string }[];
  stopped: string | null;
  costUsd: number;
}

/** Cases of rule versions the watch runs today, newest first within each status. */
export function shadowQueue(ledger: Pick<Ledger, "list" | "get">, statuses: Status[], ids?: string[]): Finding[] {
  const current = (f: Finding) => RULES.get(f.rule.name)?.version === f.rule.version;
  if (ids?.length) return ids.map((id) => ledger.get(id)).filter((f): f is Finding => f !== undefined);
  return statuses.flatMap((st) =>
    ledger
      .list({ status: [st] })
      .filter((f) => f.confirmed && current(f))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
}

export async function runShadow(o: ShadowOptions): Promise<ShadowReport> {
  const log = o.log ?? (() => {});
  const max = o.max ?? 25;
  const maxUsd = o.maxUsd ?? 0.25;
  const report: ShadowReport = { reviewer: o.reviewer.model, cases: [], skipped: [], stopped: null, costUsd: 0 };
  for (const f of shadowQueue(o.ledger, o.statuses ?? ["confirmed"], o.ids)) {
    if (report.cases.length >= max) break;
    if (report.costUsd >= maxUsd) {
      report.stopped = `spend limit reached ($${report.costUsd.toFixed(4)} ≥ $${maxUsd})`;
      break;
    }
    const skip = (reason: string) => {
      report.skipped.push({ findingId: f.findingId, rule: f.rule.name, reason });
      log(`– skipped ${f.rule.name} [${f.findingId}]: ${reason}`);
    };
    let text: ReturnType<typeof templateNarrated>;
    try {
      text = templateNarrated(f);
    } catch (err) {
      skip(err instanceof Error ? err.message : String(err));
      continue;
    }
    try {
      const res = await o.reviewer.call({ system: REVIEWER_SYSTEM, user: reviewRequest(f, text.evidenceRefs, text.actor, text.text), schema: REVIEW_JSON_SCHEMA });
      report.costUsd += res.costUsd ?? 0;
      const parsed = reviewSchema.safeParse(res.data);
      if (!parsed.success) {
        skip(`review JSON invalid: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
        continue;
      }
      const e = enforce(f, parsed.data);
      const c: ShadowCase = {
        findingId: f.findingId,
        rule: `${f.rule.name}@${f.rule.version}`,
        status: f.status,
        control: isControl(f),
        headline: text.text.split("\n")[0]!,
        narration: text.text,
        verdict: parsed.data.verdict,
        enforced: e.verdict,
        outcome: e.verdict === "publish" ? "published" : e.verdict === "reject" ? "false_positive" : "held",
        checks: parsed.data.checks,
        reasons: e.reasons,
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        costUsd: res.costUsd,
      };
      report.cases.push(c);
      log(`• ${c.rule} [${c.findingId}] ${c.status}${c.control ? " CONTROL" : ""}`);
      log(`    ${c.headline}`);
      log(`    verdict ${c.verdict} → ${c.enforced}${c.verdict === c.enforced ? "" : " (fixed rule)"} · checks ${Object.entries(c.checks).map(([k, v]) => `${k}=${v ? "yes" : "NO"}`).join(" ")}`);
      for (const r of c.reasons) log(`    - ${r}`);
      log(`    ${c.model} · ${c.inputTokens} in / ${c.outputTokens} out · ${c.costUsd == null ? "cost n/a" : `$${c.costUsd.toFixed(4)}`}`);
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      report.stopped = `provider_${err.reason}: ${err.message}`;
      break;
    }
  }
  const n = (v: Review["verdict"]) => report.cases.filter((c) => c.enforced === v).length;
  log("");
  log(`shadow review by ${report.reviewer}: ${report.cases.length} cases · would publish ${n("publish")} · hold ${n("hold")} · close (control area) ${n("reject")} · skipped ${report.skipped.length} · $${report.costUsd.toFixed(4)}${report.stopped ? ` · STOPPED ${report.stopped}` : ""}`);
  log("nothing was appended to any ledger");
  return report;
}
