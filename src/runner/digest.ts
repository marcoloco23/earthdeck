// The weekly digest: one short plain-text mail through the alert topic. It doubles as proof that
// the mail path itself works — a Monday without one means the alarms cannot reach anyone either.

import type { QuotaCaps } from "../watch/quota.js";
import { PROVIDERS } from "../watch/quota.js";
import { quotaValue, type CaseCounts, type QuotaDays } from "./metrics.js";

export const DIGEST_DAYS = 7;

export interface DigestInput {
  now: Date;
  siteUrl?: string;
  cases: CaseCounts;
  /** Failed runs by job and refused calls by provider; null when CloudWatch could not be read. */
  failures: Record<string, number> | null;
  refused: Record<string, number> | null;
  quota: QuotaDays;
  caps: QuotaCaps;
  ledger: { ok: boolean; entries: number };
  /** ISO time of the last site export, null when unknown. */
  lastExport: string | null;
}

/** The UTC days a digest covers, oldest first, ending today. */
export function digestDays(now: Date): string[] {
  return Array.from({ length: DIGEST_DAYS }, (_, i) => new Date(now.getTime() - (DIGEST_DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

const counts = (n: Record<string, number> | null): string => {
  if (!n) return "unknown (CloudWatch could not be read)";
  const some = Object.entries(n).filter(([, v]) => v > 0);
  return some.length ? some.map(([k, v]) => `${k} ${v}`).join(", ") : "none";
};

export function digestText(i: DigestInput): { subject: string; message: string } {
  const days = digestDays(i.now);
  const failed = i.failures ? Object.values(i.failures).reduce((a, b) => a + b, 0) : null;
  const usd = days.reduce((s, d) => s + quotaValue(i.quota, d, "analystUsd"), 0);
  const ageH = i.lastExport ? (i.now.getTime() - Date.parse(i.lastExport)) / 3_600_000 : null;
  const lines = [
    `Week to ${i.now.toISOString().slice(0, 16).replace("T", " ")} UTC`,
    "",
    `Cases:          ${i.cases.opened} opened, ${i.cases.confirmed} confirmed, ${i.cases.published} published`,
    `Failed jobs:    ${counts(i.failures)}`,
    `Refused calls:  ${counts(i.refused)}`,
    `Ledger verify:  ${i.ledger.ok ? "ok" : "FAILED"} (${i.ledger.entries} entries)`,
    `Site export:    ${i.lastExport && ageH !== null ? `${i.lastExport.slice(0, 16).replace("T", " ")} UTC (${ageH.toFixed(1)} h ago)` : "unknown"}`,
    `Model spend:    $${usd.toFixed(2)} (cap $${i.caps.analystUsd} a day)`,
    "",
    "Provider calls (week; busiest day of daily cap):",
    ...PROVIDERS.map((p) => {
      const used = days.map((d) => quotaValue(i.quota, d, p));
      return `  ${p.padEnd(12)} ${used.reduce((a, b) => a + b, 0)}; ${Math.max(...used)} of ${i.caps[p] ?? "?"}`;
    }),
    "",
    ...(i.siteUrl ? [i.siteUrl] : []),
    "If something looks wrong: docs/runbook.md; live state: scripts/status.sh",
  ];
  const bad = [...(i.ledger.ok ? [] : ["LEDGER VERIFY FAILED"]), ...(failed ? [`${failed} failed jobs`] : [])];
  // SNS subjects: ASCII, under 100 characters.
  const subject = `TerraKeep week: ${i.cases.opened} opened, ${i.cases.confirmed} confirmed, ${i.cases.published} published${bad.length ? ` - ${bad.join(", ")}` : ""}`;
  return { subject: subject.slice(0, 99), message: `${lines.join("\n")}\n` };
}
