// AWS Lambda entry point (handler `dist/runner/lambda.handler`, Node.js 22). EventBridge
// Scheduler invokes it with `{ job, watchlist?, shard?, timeBudgetSec?, dryRun? }`; it loads secrets from SSM, pulls
// the ledger from the state bucket into /tmp, runs `node dist/cli.js …`, and — only when
// `ledger verify` passes — pushes the ledger back. See infra/README.md.
//
// Not imported by the MCP server / CLI; only Lambda loads this module.

import { fileURLToPath } from "node:url";
import { cloudFrontInvalidator, metricsClient, readParameters, s3Store, snsNotifier } from "./aws.js";
import { envFromParameters, parsePayload, runPayload, spawnCli, stepsFor, type Payload, type RunnerDeps, type RunResult } from "./core.js";
import { metricsFor } from "./metrics.js";

interface LambdaContext {
  getRemainingTimeInMillis(): number;
}

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name}`);
  return v;
};

/** Leave this much of the 900 s for verify + upload after the CLI child. */
const RESERVE_MS = 120_000;

export async function handler(event: unknown, context?: LambdaContext): Promise<RunResult> {
  const payload = parsePayload(event);
  const region = process.env.AWS_REGION ?? "us-east-1";
  const metrics = await metricsClient(region);
  let result: RunResult;
  try {
    result = await run(payload, region, metrics, context);
  } catch (e) {
    // Broke before or between steps (SSM, S3, a missing env var): no step reported it, so report it here.
    const jobs = new Set(stepsFor(payload).map((s) => s.job));
    await metrics.putMetrics([...jobs].flatMap((job) => metricsFor({ job, status: "failed" }))).catch((m: unknown) => console.log(`[runner] metrics not sent: ${String(m)}`));
    throw e;
  }
  // A thrown error marks the invocation failed (Lambda Errors metric, async retry policy);
  // "unavailable" steps (subcommand not in this build) are reported but are not failures.
  if (!result.ok) throw new Error(`terrakeep job failed: ${JSON.stringify(result.steps.map((s) => ({ job: s.job, watchlist: s.watchlist, status: s.status, reason: s.reason, exitCode: s.exitCode })))}`);
  return result;
}

async function run(payload: Payload, region: string, metrics: Pick<RunnerDeps, "putMetrics" | "sumMetric">, context?: LambdaContext): Promise<RunResult> {
  const prefix = process.env.EARTHDECK_SSM_PREFIX ?? "/earthdeck";
  const log = (s: string) => console.log(s);
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const cliPath = fileURLToPath(new URL("../cli.js", import.meta.url));

  const secrets = envFromParameters(prefix, await readParameters(region, prefix));
  log(`[runner] payload ${JSON.stringify(payload)}; secrets loaded: ${Object.keys(secrets).sort().join(", ") || "(none)"}`);

  return runPayload(
    payload,
    {
      stateBucket: need("EARTHDECK_STATE_BUCKET"),
      siteBucket: need("EARTHDECK_SITE_BUCKET"),
      distributionId: need("EARTHDECK_DISTRIBUTION_ID"),
      ledgerDir: "/tmp/ledger",
      siteDir: "/tmp/site",
      repliesDir: "/tmp/replies",
      env: { ...process.env, ...secrets, HOME: "/tmp" },
      budgetMs: () => (context ? context.getRemainingTimeInMillis() - RESERVE_MS : 780_000),
      // Sweeps get `--time-budget` = remaining − 90 s from this (see sweepTiming in core.ts).
      ...(context ? { remainingMs: () => context.getRemainingTimeInMillis() } : {}),
    },
    {
      store: await s3Store(region),
      invalidateAll: await cloudFrontInvalidator(region),
      ...metrics,
      notify: await snsNotifier(region, need("EARTHDECK_ALERT_TOPIC_ARN")),
      exec: spawnCli(cliPath, root, log),
      log,
      now: () => new Date(),
    },
  );
}
