// `ledger verify` for a stranger: fetch the three files a site publishes — the log, the signed
// checkpoint and the public key — and re-derive everything with the same code that checks the
// local ledger (`verifyLog`). Nothing is trusted but the bytes: every signature, the canonical
// form of every line, every trust rule and the Merkle root are recomputed here.
//
// An empty or missing ledger is a failure, never "OK": a check over nothing proves nothing.
//
// This module is also the whole of the site's own single-file verifier (`verify.mjs`, built by
// vite.verify.config.ts from standalone.ts), so it imports only the ledger code.

import { verifyingKey, type VerifyingKey } from "./checkpoint.js";
import { verifyLog, type VerifyReport } from "./store.js";

export interface RemoteReport extends VerifyReport {
  /** Base64 raw Ed25519 public key the site serves (null when it could not be fetched). */
  publicKey: string | null;
}

export interface RemoteOptions {
  fetch?: typeof fetch;
  /** Base64 public key the caller already trusts; the site's key must be this one. */
  pinnedKey?: string;
  /** Text of an earlier checkpoint: the log must extend it (no history rewritten). */
  trustedCheckpoint?: string;
}

/** `https://example.org/` → `https://example.org`; throws unless it is an http(s) URL. */
export function remoteBase(url: string): string {
  if (!/^https?:\/\/[^\s/"'<>]+(\/[^\s"'<>]*)?$/.test(url)) throw new Error(`--remote needs an http(s) URL (got "${url}")`);
  return url.replace(/\/+$/, "");
}

/** Download `<base>/ledger/{pub,checkpoint,entries.jsonl}` and verify them. Never throws on a bad ledger; reports. */
export async function verifyRemote(base: string, opts: RemoteOptions = {}): Promise<RemoteReport> {
  const root = remoteBase(base);
  const get = opts.fetch ?? fetch;
  const problems: VerifyReport["problems"] = [];
  const text = async (path: string): Promise<string | null> => {
    try {
      const res = await get(`${root}/${path}`, { redirect: "follow" });
      if (!res.ok) {
        problems.push({ message: `${root}/${path}: HTTP ${res.status}` });
        return null;
      }
      return await res.text();
    } catch (e) {
      problems.push({ message: `${root}/${path}: ${e instanceof Error ? e.message : String(e)}` });
      return null;
    }
  };
  const [pub, checkpoint, entries] = await Promise.all([text("ledger/pub"), text("ledger/checkpoint"), text("ledger/entries.jsonl")]);

  const publicKey = pub?.trim() || null;
  const keys: VerifyingKey[] = [];
  if (publicKey) {
    try {
      keys.push(verifyingKey(Buffer.from(publicKey, "base64")));
    } catch {
      problems.push({ message: `${root}/ledger/pub is not an Ed25519 public key` });
    }
    if (opts.pinnedKey && opts.pinnedKey.trim() !== publicKey) problems.push({ message: "the site's public key is not the pinned key (--pubkey)" });
  }
  if (entries === null || keys.length === 0) {
    // Nothing to check against: say so once instead of failing every line for the same reason.
    return { ok: false, size: 0, root: "", signedBy: [], findings: 0, publicFindings: 0, problems, publicKey };
  }
  const report = verifyLog(entries, checkpoint, keys, { trustedCheckpoint: opts.trustedCheckpoint });
  problems.push(...report.problems, ...emptyProblems(report));
  return { ...report, ok: problems.length === 0, problems, publicKey };
}

/** An empty log is not a verified log. */
export function emptyProblems(report: Pick<VerifyReport, "size">): VerifyReport["problems"] {
  return report.size === 0 ? [{ message: "the ledger is empty (0 entries): there is nothing to verify" }] : [];
}

const MAX_PROBLEMS_SHOWN = 20;

/** The lines `ledger verify` prints, for a local directory or a remote site. */
export function reportLines(where: string, r: VerifyReport & { publicKey?: string | null }): string[] {
  const out = [`ledger: ${where}`];
  if (r.publicKey) out.push(`public key: ${r.publicKey}`);
  out.push(`entries: ${r.size}   findings: ${r.findings}   published (not withdrawn): ${r.publicFindings}   root: ${r.root || "(none)"}`);
  out.push(`checkpoint signed by: ${r.signedBy.join(", ") || "(nobody known)"}`);
  for (const p of r.problems.slice(0, MAX_PROBLEMS_SHOWN)) out.push(`  ✗ ${p.index !== undefined ? `entry ${p.index}: ` : ""}${p.message}`);
  if (r.problems.length > MAX_PROBLEMS_SHOWN) out.push(`  … and ${r.problems.length - MAX_PROBLEMS_SHOWN} more`);
  out.push(r.ok ? "✓ OK — every entry is signed, canonical, rule-abiding, and the checkpoint matches." : `✗ FAILED with ${r.problems.length} problem(s)`);
  return out;
}
