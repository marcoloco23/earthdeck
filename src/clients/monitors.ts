// Instruments on the ground, used as second sources: OpenAQ air-quality monitors and the
// German federal waterway gauges. Both free, no key.
//
// OpenAQ's API needs a key, but its full archive is a public bucket with one small gzipped CSV
// per station and (local) day, a few days behind (https://docs.openaq.org/aws/about).

import { gunzipSync } from "node:zlib";
import { asOfDay, NotBacktestable } from "../clock.js";
import { USER_AGENT } from "../config.js";
import { OverviewError } from "../errors.js";
import { round } from "../series.js";
import { addDays } from "../util.js";

export const openaqUrl = (station: number, date: string) =>
  `https://openaq-data-archive.s3.amazonaws.com/records/csv.gz/locationid=${station}/year=${date.slice(0, 4)}/month=${date.slice(5, 7)}/location-${station}-${date.replaceAll("-", "")}.csv.gz`;

/** Split one CSV line, honouring double quotes (station names contain commas). */
function csvCells(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) {
      out.push(cell);
      cell = "";
    } else cell += ch;
  }
  return [...out, cell];
}

/**
 * Pure: the PM2.5 mean of one station-day file, averaged per clock hour first so a sensor that
 * reports every few minutes weighs the same as an hourly one. Null under 18 hours of data.
 */
export function parseOpenaqDay(csv: string): { v: number; hours: number; lat: number; lon: number } | null {
  const [head, ...rows] = csv.trim().split(/\r?\n/).map(csvCells);
  const col = (name: string) => head!.indexOf(name);
  const byHour = new Map<string, number[]>();
  let at: [number, number] | null = null;
  for (const r of rows) {
    const v = Number(r[col("value")]);
    if (r[col("parameter")] !== "pm25" || r[col("units")] !== "µg/m³" || !(v >= 0 && v < 2000)) continue;
    const hour = r[col("datetime")]!.slice(0, 13);
    byHour.set(hour, [...(byHour.get(hour) ?? []), v]);
    at ??= [Number(r[col("lat")]), Number(r[col("lon")])];
  }
  if (byHour.size < 18 || !at) return null;
  const means = [...byHour.values()].map((x) => x.reduce((s, y) => s + y, 0) / x.length);
  return { v: round(means.reduce((s, x) => s + x, 0) / means.length, 1), hours: byHour.size, lat: at[0], lon: at[1] };
}

export interface MonitorDay {
  t: string;
  /** Median of the stations' daily means. */
  v: number;
  stations: number;
}

/** Days until a station-day is in the archive (measured 2026-12-22): a backtest sees no younger one. */
const OPENAQ_LAG_DAYS = 4;

/** Daily PM2.5 across a few stations, `from`…`to` inclusive. Days without a full station-day are absent. */
export async function monitorDays(stations: number[], from: string, to: string): Promise<MonitorDay[]> {
  const days: string[] = [];
  const pinned = asOfDay();
  if (pinned && to > addDays(pinned, -OPENAQ_LAG_DAYS)) to = addDays(pinned, -OPENAQ_LAG_DAYS);
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const jobs = days.flatMap((d) => stations.map((s) => ({ d, s })));
  const found = new Map<string, number[]>();
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < jobs.length) {
        const { d, s } = jobs[next++]!;
        const res = await fetch(openaqUrl(s, d), { headers: { "user-agent": USER_AGENT } });
        // A missing file is a day the station did not report (S3 answers 404, or 403 without list rights).
        if (res.status === 404 || res.status === 403) continue;
        if (!res.ok) throw new OverviewError(`OpenAQ archive request failed (${res.status})`, res.status);
        const day = parseOpenaqDay(gunzipSync(Buffer.from(await res.arrayBuffer())).toString("utf8"));
        if (day) found.set(d, [...(found.get(d) ?? []), day.v]);
      }
    }),
  );
  return days.flatMap((t) => {
    const v = found.get(t)?.sort((a, b) => a - b);
    return v ? [{ t, v: round((v[(v.length - 1) >> 1]! + v[v.length >> 1]!) / 2, 1), stations: v.length }] : [];
  });
}

export interface WsvLevel {
  station: string;
  at: string;
  levelCm: number;
  /** Mean of the yearly high waters at this gauge, cm. */
  meanHighWaterCm: number | null;
  /** The operator's own rating against mean low/high water: low | normal | high. */
  state: string;
  url: string;
}

/** Current water level at a German federal gauge (WSV Pegelonline), with the operator's own rating. */
export async function wsvLevel(station: string): Promise<WsvLevel> {
  if (asOfDay()) throw new NotBacktestable("wsv-pegelonline", "the gauge service answers with the current level; past years are not served");
  if (!/^[A-ZÄÖÜ0-9 -]{2,40}$/.test(station)) throw new OverviewError(`bad Pegelonline station name: ${station}`);
  const url = `https://www.pegelonline.wsv.de/webservices/rest-api/v2/stations/${encodeURIComponent(station)}/W.json?includeCurrentMeasurement=true&includeCharacteristicValues=true`;
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new OverviewError(`Pegelonline request failed (${res.status})`, res.status);
  return parseWsvLevel(await res.json(), station, url);
}

export function parseWsvLevel(json: unknown, station: string, url: string): WsvLevel {
  const j = json as { unit?: string; currentMeasurement?: { timestamp?: string; value?: number; stateMnwMhw?: string }; characteristicValues?: { shortname?: string; value?: number }[] };
  const m = j.currentMeasurement;
  if (j.unit !== "cm" || !m?.timestamp || typeof m.value !== "number") throw new OverviewError("unexpected Pegelonline response shape");
  return { station, at: new Date(m.timestamp).toISOString().replace(/\.\d+Z$/, "Z"), levelCm: m.value, meanHighWaterCm: j.characteristicValues?.find((c) => c.shortname === "MHW")?.value ?? null, state: m.stateMnwMhw ?? "unknown", url };
}
