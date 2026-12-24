// Build the two operator extracts the accountability module reads (src/accountability/operators.ts) from
// their pinned originals. Run by hand, once per new release of a source; nothing here runs in production.
//
//   node scripts/build-flare-operators.mjs --ogim <OGIM_v3.1.gpkg> --out <dir>
//   node scripts/build-flare-operators.mjs --worldbank <Flare-Volume-Estimates-by-individual-Flare-Location-2012-2025.xlsx> --out <dir>
//
// Each run prints the SHA-256 of the original and of the extract; both are pinned in operators.ts, and the
// module accepts no other bytes. Put the extract (plain or gzipped) into <ledger dir>/registry/.
//
// The OGIM file is a GeoPackage (SQLite): read with node:sqlite (Node 22.13 or newer), layer
// Natural_Gas_Flaring_Detections. The World Bank file is an xlsx: its first sheet is unzipped and read row by
// row here, with no dependency; only the rows of the newest year are kept (the operator column is the same in
// every year). Volumes are left out of both extracts on purpose: the case's own evidence carries them.

import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, inflateRawSync } from "node:zlib";

const COLUMNS = ["id", "lat", "lon", "country", "operator", "field", "type", "setting"];
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
const coord = (v) => Number(v).toFixed(6);

async function sha256File(path) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}

function write(outDir, name, rows) {
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) || Number(a[1]) - Number(b[1]) || Number(a[2]) - Number(b[2]));
  const text = `${COLUMNS.join("\t")}\n${rows.map((r) => r.join("\t")).join("\n")}\n`;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, name), text);
  writeFileSync(join(outDir, `${name}.gz`), gzipSync(text, { level: 9 }));
  const named = rows.filter((r) => r[4] && !/^(n\/?a|0)$/i.test(r[4])).length;
  console.log(`${name}: ${rows.length} flares, ${named} with an operator`);
  console.log(`  extract sha256 ${createHash("sha256").update(text).digest("hex")}`);
}

async function ogim(path, outDir) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = db
    .prepare("SELECT FAC_ID, LATITUDE, LONGITUDE, COUNTRY, OPERATOR, FAC_NAME, FAC_TYPE, ON_OFFSHORE FROM Natural_Gas_Flaring_Detections")
    .all()
    .map((r) => [clean(r.FAC_ID), coord(r.LATITUDE), coord(r.LONGITUDE), clean(r.COUNTRY), clean(r.OPERATOR), clean(r.FAC_NAME), clean(r.FAC_TYPE), clean(r.ON_OFFSHORE)]);
  db.close();
  console.log(`original sha256 ${await sha256File(path)}`);
  write(outDir, "ogim-v3.1-flare-operators.tsv", rows);
}

/** The bytes of one member of a zip archive (stored or deflated), found through the central directory. */
function zipEntry(buf, name) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip archive");
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("damaged zip directory");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    if (buf.toString("utf8", p + 46, p + 46 + nameLen) === name) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return method === 0 ? data : inflateRawSync(data, { maxOutputLength: 2 ** 31 - 1 });
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`no ${name} in the archive`);
}

const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, "&");

async function worldBank(path, outDir) {
  const zip = readFileSync(path);
  const strings = [...zipEntry(zip, "xl/sharedStrings.xml").toString("utf8").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unescape(m[1].replace(/<[^>]+>/g, "")));
  const sheet = zipEntry(zip, "xl/worksheets/sheet1.xml");
  const cell = /<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(?:<v>([^<]*)<\/v>)?<\/c>)/g;
  const all = [];
  let header = null;
  // Row by row over the bytes: the sheet is about 200 MB of XML and is never held as one string.
  for (let from = sheet.indexOf("<row "); from >= 0; ) {
    const to = sheet.indexOf("</row>", from);
    if (to < 0) break;
    const row = {};
    for (const m of sheet.toString("utf8", from, to).matchAll(cell)) if (m[3] !== undefined) row[m[1]] = m[2].includes('t="s"') ? strings[Number(m[3])] : m[3];
    if (!header) header = row;
    else if (row.A) all.push(row);
    from = sheet.indexOf("<row ", to);
  }
  const want = { A: "id", B: "lat", C: "lon", D: "Country", G: "Year", H: "Field type", I: "Operator", J: "Field name", K: "Location" };
  for (const [col, name] of Object.entries(want)) if (header?.[col] !== name) throw new Error(`unexpected workbook: column ${col} is "${header?.[col]}", not "${name}"`);
  const year = String(all.reduce((y, r) => Math.max(y, Number(r.G)), 0));
  const rows = all.filter((r) => r.G === year).map((r) => [clean(r.A), coord(r.B), coord(r.C), clean(r.D), clean(r.I), clean(r.J), clean(r.H), clean(r.K)]);
  console.log(`original sha256 ${await sha256File(path)}`);
  write(outDir, `worldbank-${year}-flare-operators.tsv`, rows);
}

const out = arg("--out");
if (!out || (!arg("--ogim") && !arg("--worldbank"))) {
  console.error("usage: node scripts/build-flare-operators.mjs (--ogim <file.gpkg> | --worldbank <file.xlsx>) --out <dir>");
  process.exit(2);
}
if (arg("--ogim")) await ogim(arg("--ogim"), out);
if (arg("--worldbank")) await worldBank(arg("--worldbank"), out);
