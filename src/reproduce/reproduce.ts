// `earthdeck reproduce` — given only a case's public JSON, ask each source again.
//
// Every piece of evidence that carries its exact request (`query`, schema.ts) is re-fetched and
// compared with what the case recorded: the returned `records`, the `values` named in
// `query.valuePaths`, or the `digest` of the raw answer. Nothing here knows a rule or a source:
// it follows the evidence schema, so any rule that stores a query is reproducible for free.
//
// Two rules keep their request and their detections under `method.params` instead (fires in
// protected areas, gas flaring; version 2.0). `storedQuestion` reads those two shapes: the same
// tool is asked again, and every detection the case stored must still be in the answer. Their
// first versions stored the arguments but not the day asked about: those stay "not reproducible".
//
//   match              the source returns today what the case recorded
//   drift              it returns something else (sources revise and backfill): what changed
//   not reproducible   no query stored, or nothing stored to compare the answer with
//   could not ask      a key is missing, or the source failed
//
// Drift is not an accusation: evidence carries `asOf`, the moment the source was asked.

import { createHash } from "node:crypto";
import { z } from "zod";
import { evidence as evidenceSchema, type Evidence, type EvidenceQuery } from "../ledger/schema.js";
import { storedDetection } from "../watch/rules/firesInProtected.js";

export type ReproOutcome = "match" | "drift" | "not_reproducible" | "could_not_ask";

export interface ReproRow {
  evidenceId: string;
  source: string;
  /** "evidence" or "confirming signal". */
  role: string;
  outcome: ReproOutcome;
  detail: string;
  /** When the case asked the source (evidence `asOf`), if recorded. */
  asOf?: string;
}

export interface ReproOptions {
  fetch?: typeof fetch;
  /** Calls an earthdeck tool (for `query.tool`); omitted → such evidence "could not ask". */
  call?: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  env?: Record<string, string | undefined>;
}

/** The case JSON a site serves at `api/ledger/<id>.json` — only what reproduction needs. */
const caseJson = z.object({
  finding: z.object({
    findingId: z.string(),
    title: z.string().optional(),
    evidence: z.array(evidenceSchema),
    confirmed: z.object({ signal: evidenceSchema }).nullable().optional(),
  }),
});

export function parseCase(raw: unknown): { findingId: string; title?: string; items: { role: string; evidence: Evidence }[] } {
  const r = caseJson.safeParse(raw);
  if (!r.success) throw new Error(`not a case JSON (expected { finding: { findingId, evidence[] } }): ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const f = r.data.finding;
  return {
    findingId: f.findingId,
    ...(f.title ? { title: f.title } : {}),
    items: [...f.evidence.map((evidence) => ({ role: "evidence", evidence })), ...(f.confirmed ? [{ role: "confirming signal", evidence: f.confirmed.signal }] : [])],
  };
}

/** `a.b.0.c`, with `[key=value]` picking the first array element whose `key` equals `value`. */
export function atPath(root: unknown, path: string | undefined): unknown {
  let cur = root;
  for (const seg of (path ?? "").split(".").filter(Boolean)) {
    const pick = /^\[([^=\]]+)=([^\]]*)\]$/.exec(seg);
    if (pick) {
      cur = Array.isArray(cur) ? cur.find((x) => x && typeof x === "object" && String((x as Record<string, unknown>)[pick[1]!]) === pick[2]) : undefined;
    } else if (cur && typeof cur === "object") cur = (cur as Record<string, unknown>)[seg];
    else return undefined;
  }
  return cur;
}

/** Minimal CSV → records (first line = header; quoted fields; numbers parsed): FIRMS and OWID answer in CSV. */
export function parseCsv(text: string): Record<string, string | number>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  const [header, ...body] = rows;
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] !== undefined && r[i] !== "" && Number.isFinite(Number(r[i])) ? Number(r[i]) : (r[i] ?? "")])));
}

const same = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b);
const show = (v: unknown) => (v === undefined ? "nothing" : typeof v === "object" ? JSON.stringify(v) : String(v));
/** A record reduced to the stored record's keys, in a fixed key order, as a comparable string. */
const keyOf = (rec: Record<string, unknown>, keys: readonly string[]) => JSON.stringify(keys.map((k) => rec[k] ?? null));

async function ask(q: EvidenceQuery, o: ReproOptions): Promise<{ body: unknown; raw: string } | { cannot: string }> {
  const env = o.env ?? process.env;
  if (q.keyEnv && !env[q.keyEnv]) return { cannot: `needs the key ${q.keyEnv} (not set here)` };
  if ("tool" in q) {
    if (!o.call) return { cannot: `needs the earthdeck tool ${q.tool}` };
    const body = await o.call(q.tool, q.args);
    return { body, raw: JSON.stringify(body) };
  }
  const url = q.keyEnv ? q.url.replaceAll("{KEY}", encodeURIComponent(env[q.keyEnv]!)) : q.url;
  const res = await (o.fetch ?? fetch)(url, { method: q.method ?? "GET", ...(q.body ? { body: q.body, headers: { "content-type": "application/json" } } : {}) });
  if (!res.ok) return { cannot: `the source answered HTTP ${res.status}` };
  const raw = await res.text();
  try {
    return { body: JSON.parse(raw), raw };
  } catch {
    return { body: parseCsv(raw), raw };
  }
}

/** A question kept under `method.params`: the tool calls to make again, and the detections that must still be in the answers. */
interface StoredQuestion {
  asks: { tool: string; args: Record<string, unknown> }[];
  /** The stored detection rows, and the rows the fresh answers hold, as comparable strings. */
  stored: string[];
  returned: (answers: unknown[]) => string[];
}

const isObj = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x);
const isRow = (x: unknown): x is (string | number | null)[] => Array.isArray(x) && x.length > 0 && x.every((v) => v === null || typeof v === "string" || typeof v === "number");
/** Every array of plain values anywhere in an answer. */
function rowsIn(x: unknown, out: string[] = []): string[] {
  if (isRow(x)) out.push(JSON.stringify(x));
  else if (Array.isArray(x)) for (const v of x) rowsIn(v, out);
  else if (isObj(x)) for (const v of Object.values(x)) rowsIn(v, out);
  return out;
}

export function storedQuestion(e: Evidence): StoredQuestion | null {
  const p = e.method.params;
  const q = p?.query;
  if (!isObj(p) || !isObj(q) || !Array.isArray(p.detections) || !p.detections.every(isRow)) return null;
  const stored = p.detections.map((d) => JSON.stringify(d));
  // { tool, args } beside the detection rows the tool itself returned (flaring@2.0).
  if (typeof q.tool === "string" && isObj(q.args)) return { asks: [{ tool: q.tool, args: q.args }], stored, returned: (answers) => rowsIn(answers) };
  // The exact FIRMS feeds asked, each for its own days (fires_in_protected@2.0, extreme_fire's second look); detections stored as [lon, lat, MW, time].
  const feeds = Array.isArray(q.sources) ? q.sources.filter((s): s is { source: string; date: string; dayRange: number } => isObj(s) && typeof s.source === "string" && typeof s.date === "string" && typeof s.dayRange === "number") : [];
  if ((e.method.name.startsWith("fires_in_protected") || e.method.name === "extreme_fire.confirm") && feeds.length && Array.isArray(q.bbox) && typeof q.minFrp === "number") {
    const minFrp = q.minFrp;
    const dec = typeof p.coordinatesRoundedDeg === "number" ? Math.round(-Math.log10(p.coordinatesRoundedDeg)) : null;
    const coarse = (v: number) => (dec === null ? v : Math.round(v * 10 ** dec) / 10 ** dec);
    return {
      // A bare satellite name with a date is served from the archive or the live feed, whichever holds those days now.
      asks: feeds.map((s) => ({ tool: "fires_in", args: { bbox: q.bbox, source: s.source.replace(/_(NRT|SP)$/, ""), date: s.date, dayRange: s.dayRange } })),
      stored,
      returned: (answers) =>
        answers
          .flatMap((a) => (isObj(a) && Array.isArray(a.fires) ? (a.fires as Parameters<typeof storedDetection>[0][]) : []))
          .filter((f) => (f.frp ?? 0) >= minFrp)
          .map(storedDetection)
          .map(([lon, lat, frp, at]) => JSON.stringify([coarse(lon), coarse(lat), frp, at])),
    };
  }
  return null;
}

async function reproduceStored(s: StoredQuestion, o: ReproOptions): Promise<{ outcome: ReproOutcome; detail: string }> {
  if (!o.call) return { outcome: "could_not_ask", detail: `needs the earthdeck tool ${s.asks[0]!.tool}` };
  const answers: unknown[] = [];
  try {
    for (const a of s.asks) answers.push(await o.call(a.tool, a.args));
  } catch (err) {
    return { outcome: "could_not_ask", detail: err instanceof Error ? err.message : String(err) };
  }
  const now = s.returned(answers);
  const left = new Map<string, number>();
  for (const k of now) left.set(k, (left.get(k) ?? 0) + 1);
  let gone = 0;
  for (const k of s.stored) {
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1);
    else gone++;
  }
  const asked = `${s.asks.length} request(s) to ${s.asks[0]!.tool}`;
  return gone
    ? { outcome: "drift", detail: `${gone} of the ${s.stored.length} stored detection(s) are not in the source's answer now (${asked})` }
    : { outcome: "match", detail: `all ${s.stored.length} stored detection(s) are in the source's answer now (${asked})` };
}

/** Re-fetch one piece of evidence and compare. Never throws. */
export async function reproduceEvidence(e: Evidence, role: string, o: ReproOptions = {}): Promise<ReproRow> {
  const row = (outcome: ReproOutcome, detail: string): ReproRow => ({ evidenceId: e.id, source: e.source, role, outcome, detail, ...(e.asOf ? { asOf: e.asOf } : {}) });
  const q = e.query;
  if (!q) {
    const s = storedQuestion(e);
    if (s) {
      const r = s.stored.length ? await reproduceStored(s, o) : { outcome: "not_reproducible" as const, detail: "a question is stored, but no detections to compare its answer with" };
      return row(r.outcome, r.detail);
    }
    const kept = Object.keys(e.method.params ?? {});
    return row("not_reproducible", kept.length ? `no query stored (the evidence keeps its method's settings — ${kept.slice(0, 6).join(", ")} — but not a request that can be sent again)` : "no query stored");
  }
  const paths = Object.entries(q.valuePaths ?? {});
  if (!e.records && !paths.length && !e.digest) return row("not_reproducible", "a query is stored, but no records, value paths or digest to compare its answer with");
  let got: Awaited<ReturnType<typeof ask>>;
  try {
    got = await ask(q, o);
  } catch (err) {
    return row("could_not_ask", err instanceof Error ? err.message : String(err));
  }
  if ("cannot" in got) return row("could_not_ask", got.cannot);

  const drift: string[] = [];
  const checked: string[] = [];
  if (e.records) {
    const now = atPath(got.body, q.recordsPath);
    if (!Array.isArray(now)) drift.push(`the answer holds no list at "${q.recordsPath ?? "(root)"}"`);
    else {
      const keys = [...new Set(e.records.flatMap((r) => Object.keys(r)))].sort();
      const before = e.records.map((r) => keyOf(r, keys));
      const after = now.map((r) => keyOf((r ?? {}) as Record<string, unknown>, keys));
      const left = new Map<string, number>();
      for (const k of after) left.set(k, (left.get(k) ?? 0) + 1);
      let common = 0;
      for (const k of before) {
        const n = left.get(k) ?? 0;
        if (n > 0) {
          common++;
          left.set(k, n - 1);
        }
      }
      checked.push(`${before.length} record(s)`);
      if (common !== before.length || after.length !== before.length) drift.push(`records: ${before.length} recorded, ${after.length} returned now (${common} unchanged, ${before.length - common} gone or changed, ${after.length - common} new)`);
    }
  }
  for (const [key, path] of paths) {
    const stored = e.values?.[key];
    const now = atPath(got.body, path);
    checked.push(key);
    if (!same(stored, now)) drift.push(`${key}: ${show(stored)} recorded, ${show(now)} now`);
  }
  if (!e.records && !paths.length && e.digest) {
    const digest = createHash("sha256").update(got.raw).digest("hex");
    checked.push("digest of the raw answer");
    if (digest !== e.digest) drift.push(`the raw answer's sha256 is ${digest.slice(0, 16)}…, recorded ${e.digest.slice(0, 16)}…`);
  }
  return drift.length ? row("drift", drift.join("; ")) : row("match", `same as recorded: ${checked.join(", ")}`);
}

/** Reproduce every piece of evidence of a case (its public JSON). */
export async function reproduceCase(raw: unknown, o: ReproOptions = {}): Promise<{ findingId: string; title?: string; rows: ReproRow[] }> {
  const c = parseCase(raw);
  const rows: ReproRow[] = [];
  for (const item of c.items) rows.push(await reproduceEvidence(item.evidence, item.role, o));
  return { findingId: c.findingId, ...(c.title ? { title: c.title } : {}), rows };
}

export const OUTCOME_WORDS: Record<ReproOutcome, string> = {
  match: "match",
  drift: "drift",
  not_reproducible: "not reproducible",
  could_not_ask: "could not ask",
};
