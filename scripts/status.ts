// The body of scripts/status.sh: read-only AWS CLI calls, printed as one screen.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import type { StepResult } from "../src/runner/core.js";
import { countCases, parseQuotaDays, quotaValue } from "../src/runner/metrics.js";
import { capsFromEnv, PROVIDERS } from "../src/watch/quota.js";
import { listTimes, SCHEDULED_LISTS } from "../src/watch/watchlist.js";

const PROFILE = process.env.AWS_PROFILE ?? "personal";
const run = promisify(execFile);
const aws = async (...args: string[]): Promise<string> => (await run("aws", ["--profile", PROFILE, "--region", "us-east-1", ...args], { maxBuffer: 1 << 30 })).stdout;
const awsJson = async <T>(...args: string[]): Promise<T> => JSON.parse(await aws(...args, "--output", "json")) as T;

const now = Date.now();
const hours = (iso: string) => (now - Date.parse(iso)) / 3_600_000;
const ago = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC, ${hours(iso).toFixed(1)} h ago`;
const row = (label: string, text: string) => console.log(`  ${label.padEnd(20)} ${text}`);
/** One section: a failed read prints as unknown and the rest still shows. */
async function show(label: string, f: () => Promise<string | [string, string][]>): Promise<void> {
  try {
    const r = await f();
    if (typeof r === "string") row(label, r);
    else r.forEach(([l, t]) => row(l, t));
  } catch (e) {
    row(label, `unknown: ${(e instanceof Error ? e.message : String(e)).trim().split("\n").at(-1)}`);
  }
}

const account = (await aws("sts", "get-caller-identity", "--query", "Account", "--output", "text")).trim();
const STATE = `earthdeck-state-${account}`;
const functionEnv = () => awsJson<Record<string, string>>("lambda", "get-function-configuration", "--function-name", "earthdeck", "--query", "Environment.Variables");
const object = (key: string) => aws("s3", "cp", `s3://${STATE}/${key}`, "-");

console.log(`earthdeck production, ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC (account ${account})\n`);

await show("Heartbeat", async () => {
  const hb = JSON.parse(await object("state/heartbeat.json")) as { at: string; job: string; reason: string | null };
  return `${hours(hb.at) > 14 ? "STALE  " : ""}${ago(hb.at)} (${hb.job}: ${hb.reason ?? "ok"})`;
});
await show("Site export", async () => {
  const at = new Date(await awsJson<string>("s3api", "head-object", "--bucket", `earthdeck-site-${account}`, "--key", "index.html", "--query", "LastModified")).toISOString();
  return `${hours(at) > 24 ? "STALE  " : ""}${ago(at)}`;
});

await show("Publishing", async () => {
  const cases = capsFromEnv(await functionEnv()).analystCases;
  return cases === 0 ? "PAUSED (AnalystCasesPerDay=0); resume with EARTHDECK_ANALYST_CASES=<n> scripts/deploy.sh" : `on, up to ${cases} cases a day`;
});
await show("Watchlists", async () => {
  const scheduled = `ledger/${SCHEDULED_LISTS}/_summary.json`;
  const found = await awsJson<string[] | null>("s3api", "list-objects-v2", "--bucket", STATE, "--prefix", scheduled, "--query", "Contents[].Key");
  const times = Object.entries(listTimes(found?.length ? await object(scheduled) : readFileSync("watchlists/generated/_summary.json", "utf8")));
  const days = (at: string) => Math.floor(hours(at) / 24);
  const stale = times.some(([name, at]) => name === "forest-hotspots" && hours(at) > 21 * 24);
  return `${stale ? "STALE  " : ""}${times.map(([name, at]) => `${name} ${days(at)} d`).join(", ")}${found?.length ? "" : " (no scheduled discovery yet: the lists in this checkout)"}`;
});
await show("State bucket", async () => {
  const points = await awsJson<{ Timestamp: string; Average: number }[]>(
    "cloudwatch", "get-metric-statistics", "--namespace", "AWS/S3", "--metric-name", "BucketSizeBytes", "--statistics", "Average", "--period", "86400",
    "--dimensions", `Name=BucketName,Value=${STATE}`, "Name=StorageType,Value=StandardStorage", "--start-time", new Date(now - 4 * 86_400_000).toISOString(), "--end-time", new Date(now).toISOString(), "--query", "Datapoints",
  );
  const last = points.sort((a, b) => Date.parse(a.Timestamp) - Date.parse(b.Timestamp)).at(-1);
  return last ? `${(last.Average / 1e9).toFixed(1)} GB with old versions (measured ${new Date(last.Timestamp).toISOString().slice(0, 10)})` : "no measurement in the last 4 days";
});

console.log("\nJobs, last 24 h");
await show("Jobs", async () => {
  // The runner logs each finished step as one JSON object: … [runner] {"job":…,"durationMs":…}
  const events = await awsJson<{ timestamp: number; message: string }[]>(
    "logs", "filter-log-events", "--log-group-name", "/aws/lambda/earthdeck", "--start-time", String(now - 86_400_000), "--filter-pattern", '"[runner]" "durationMs"', "--query", "events",
  );
  const steps = events.map((e) => ({ at: new Date(e.timestamp).toISOString(), r: JSON.parse(e.message.slice(e.message.indexOf("{"))) as StepResult }));
  return ["sweep", "analyst", "export"].map((job): [string, string] => {
    const mine = steps.filter((s) => s.r.job === job && !s.r.dryRun);
    const last = mine.at(-1);
    if (!last) return [job, "NO RUNS"];
    const failed = mine.filter((s) => !s.r.ok);
    const refused: Record<string, number> = {};
    for (const s of mine) for (const [p, n] of Object.entries(s.r.outcome?.refused ?? {})) refused[p] = (refused[p] ?? 0) + n;
    const lines = [
      `${mine.length - failed.length} ok, ${failed.length} failed; last ${last.r.ok ? "ok" : "FAILED"} ${ago(last.at)}`,
      ...(failed.length ? [`last failure ${failed.at(-1)!.at.slice(11, 16)} UTC: ${failed.at(-1)!.r.reason ?? "?"}`] : []),
      ...(Object.keys(refused).length ? [`REFUSED by ${Object.entries(refused).map(([p, n]) => `${p} x${n}`).join(", ")}`] : []),
    ];
    return [job, lines.join(`\n${" ".repeat(23)}`)];
  });
});

console.log("\nAlerting");
await show("Alarms", async () => {
  const alarms = await awsJson<{ AlarmName: string; StateValue: string; StateUpdatedTimestamp: string }[]>("cloudwatch", "describe-alarms", "--alarm-name-prefix", "earthdeck-", "--query", "MetricAlarms");
  return alarms.length ? alarms.map((a): [string, string] => [a.StateValue, `${a.AlarmName} (since ${new Date(a.StateUpdatedTimestamp).toISOString().slice(0, 10)})`]) : "NONE DEFINED";
});
await show("Mail subscription", async () => {
  const subs = await awsJson<{ SubscriptionArn: string; Protocol: string }[]>("sns", "list-subscriptions-by-topic", "--topic-arn", `arn:aws:sns:us-east-1:${account}:earthdeck-alerts`, "--query", "Subscriptions");
  if (!subs.length) return "MISSING: no alert reaches anyone; run scripts/deploy.sh, then confirm the mail";
  return subs.map((s) => (s.SubscriptionArn.startsWith("arn:") ? `confirmed (${s.Protocol})` : `PENDING (${s.Protocol}): open the mail and confirm it`)).join("; ");
});

console.log("\nQuota today (UTC)");
await show("Quota", async () => {
  const [quota, env] = await Promise.all([
    object("ledger/watch/quota.json").then(parseQuotaDays),
    functionEnv(),
  ]);
  const caps = capsFromEnv(env);
  const day = new Date(now).toISOString().slice(0, 10);
  return [
    ...PROVIDERS.map((p): [string, string] => {
      const until = Object.values(quota).map((d) => (d.exhaustedUntil as Record<string, string> | undefined)?.[p]).find((u) => u && u > day);
      return [p === "gee" ? "gee (Earth Engine)" : p, `${quotaValue(quota, day, p)} of ${caps[p]} calls${until ? `; monthly quota SPENT until ${until}` : ""}`];
    }),
    ["analyst", `${quotaValue(quota, day, "analystCases")} of ${caps.analystCases} cases, $${quotaValue(quota, day, "analystUsd").toFixed(2)} of $${caps.analystUsd}`],
  ];
});

console.log("\nCases, last 7 days");
await show("Cases", async () => {
  const c = countCases(await object("ledger/entries.jsonl"), { since: new Date(now - 7 * 86_400_000) });
  return `${c.opened} opened, ${c.confirmed} confirmed, ${c.published} published`;
});
