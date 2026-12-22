// The leak guard: during a backtest every outbound request is judged here before it leaves.
// A request passes only if its host has a rule below AND the request, read on its own, cannot
// return anything dated after the simulated instant. Anything else is refused — an unknown
// host, a "latest N days" query, a forecast — so a client that forgets the clock fails loudly
// instead of quietly reading the future. The clients' own as-of handling (src/clock.ts) is what
// makes requests pass; this file is the independent check that they did.
//
// Two kinds of pass:
//   request — the request itself is bounded (an end date in the URL or body). Safe to cache by request.
//   file    — a whole-history file with no date parameter; the client cuts it at the simulated
//             day (tested per client). A cached copy serves any simulated day up to its fetch time.

export type Provider =
  | "firms"
  | "eonet"
  | "gfw"
  | "gee"
  | "cdse"
  | "eog-vnf"
  | "noaa-cpc"
  | "noaa-gml"
  | "nasa-giss"
  | "nsidc"
  | "noaa-oisst"
  | "noaa-crw"
  | "noaa-psl"
  | "osisaf"
  | "openaq"
  | "emsc"
  | "open-meteo"
  | "usgs"
  | "gfw-fishing"
  | "emit"
  | "wdpa"
  | "osm"
  | "zenodo"
  | "auth"
  | "dashboard"
  | "other";

export type Verdict =
  | { ok: true; provider: Provider; cache: "request"; /** Last day the request can return data for. */ latest: string }
  | { ok: true; provider: Provider; cache: "file"; /** Real-time age after which a cached copy is refetched (online only). */ maxAgeMs?: number }
  | { ok: true; provider: Provider; cache: "never" }
  | { ok: false; provider: Provider; reason: string };

export interface OutboundRequest {
  url: string;
  method: string;
  body: string | null;
}

const DAY = /\d{4}-\d{2}-\d{2}/;
const isDay = (s: string | null | undefined): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const refuse = (provider: Provider, reason: string): Verdict => ({ ok: false, provider, reason });
const bounded = (provider: Provider, latest: string, today: string, what: string): Verdict =>
  latest <= today ? { ok: true, provider, cache: "request", latest } : refuse(provider, `${what} reaches ${latest}, after the simulated day ${today}`);

/** Judge one request against the simulated instant (RFC 3339). Pure. */
export function judgeRequest(req: OutboundRequest, instant: string, dashboardUrl?: string): Verdict {
  let u: URL;
  try {
    u = new URL(req.url);
  } catch {
    return refuse("other", `not a URL: ${req.url.slice(0, 80)}`);
  }
  const today = instant.slice(0, 10);
  const host = u.hostname;
  const q = u.searchParams;
  if (dashboardUrl && req.url.startsWith(dashboardUrl)) return { ok: true, provider: "dashboard", cache: "never" };

  // Credentials only — nothing dated comes back.
  if (host === "oauth2.googleapis.com" || host === "identity.dataspace.copernicus.eu") return { ok: true, provider: "auth", cache: "never" };

  if (host === "firms.modaps.eosdis.nasa.gov") {
    if (u.pathname.startsWith("/api/data_availability/")) return { ok: true, provider: "firms", cache: "file", maxAgeMs: 86_400_000 };
    // /api/area/csv/<key>/<source>/<area>/<dayRange>/<date>
    const m = /^\/api\/area\/csv\/[^/]+\/[^/]+\/[^/]+\/(\d+)(?:\/(\d{4}-\d{2}-\d{2}))?\/?$/.exec(u.pathname);
    if (!m) return refuse("firms", "unrecognised FIRMS request");
    if (!m[2]) return refuse("firms", "a FIRMS area request without a date returns the most recent days");
    return bounded("firms", addDays(m[2], Number(m[1]) - 1), today, "the FIRMS window");
  }

  if (host === "eonet.gsfc.nasa.gov") {
    const end = q.get("end");
    if (!isDay(end)) return refuse("eonet", "an EONET query without `end` (e.g. `days=N`) counts back from today");
    return bounded("eonet", end, today, "the EONET window");
  }

  if (host === "data-api.globalforestwatch.org") {
    const upper = [...(req.body ?? "").matchAll(/<=\s*'(\d{4}-\d{2}-\d{2})'/g)].map((x) => x[1]!);
    if (upper.length === 0) return refuse("gfw", "an alert query without an upper date bound runs to the latest alert");
    return bounded("gfw", upper.sort().pop()!, today, "the alert window");
  }

  if (host === "eogdata.mines.edu") {
    const m = /_v(\d{4})(\d{2})(\d{2})[_.]/.exec(u.pathname);
    if (!m) return refuse("eog-vnf", "this flare summary carries no version date, so when it was published is unknown");
    const published = `${m[1]}-${m[2]}-${m[3]}`;
    return published <= today ? { ok: true, provider: "eog-vnf", cache: "file" } : refuse("eog-vnf", `this flare summary was published ${published}, after the simulated day ${today}`);
  }

  // Reference layers, not observations. Boundaries: today's lines (the client records the caveat).
  if (host === "data-gis.unep-wcmc.org") return { ok: true, provider: "wdpa", cache: "file", maxAgeMs: 30 * 86_400_000 };
  // Place names only (no dates in them); the map itself must be asked as of a date.
  if (host === "nominatim.openstreetmap.org") return { ok: true, provider: "osm", cache: "file" };
  if (u.pathname.endsWith("/api/interpreter")) {
    const m = /\[date:"([^"]+)"\]/.exec(new URLSearchParams(req.body ?? "").get("data") ?? "");
    if (!m) return refuse("osm", "an Overpass query without [date:…] reads today's map");
    return Date.parse(m[1]!) <= Date.parse(instant) ? { ok: true, provider: "osm", cache: "file" } : refuse("osm", `the Overpass query asks for the map of ${m[1]}, after the simulated instant`);
  }
  // The flare site catalogue 2012–2025 (pinned by hash in clients/flareRegistry.ts), published 2026-10-01.
  if (host === "zenodo.org") {
    if (!u.pathname.startsWith("/records/23091822/")) return refuse("zenodo", "only the pinned flare catalogue has a known publication date");
    return today >= "2026-10-01" ? { ok: true, provider: "zenodo", cache: "file" } : refuse("zenodo", `the flare site catalogue was published 2026-10-01, after the simulated day ${today}`);
  }

  // Whole-history files: the client drops rows after the simulated day.
  if (host === "www.cpc.ncep.noaa.gov" && u.pathname.endsWith("/oni.ascii.txt")) return { ok: true, provider: "noaa-cpc", cache: "file" };
  if (host === "gml.noaa.gov") return { ok: true, provider: "noaa-gml", cache: "file" };
  if (host === "data.giss.nasa.gov") return { ok: true, provider: "nasa-giss", cache: "file" };
  if (host === "noaadata.apps.nsidc.org") return { ok: true, provider: "nsidc", cache: "file" };
  // EMIT's plume list: the tool keeps plumes observed inside its own dated window.
  if (host === "earth.jpl.nasa.gov" && u.pathname.includes("/EMIT/")) return { ok: true, provider: "emit", cache: "file" };

  if (host === "osisaf-hl.met.no" && u.pathname.endsWith("_daily.txt")) return { ok: true, provider: "osisaf", cache: "file" };

  // ERDDAP servers: OISST at CoastWatch, Coral Reef Watch at PacIOOS.
  if (host === "coastwatch.pfeg.noaa.gov" || host === "pae-paha.pacioos.hawaii.edu") {
    const erddap = host === "coastwatch.pfeg.noaa.gov" ? "noaa-oisst" : "noaa-crw";
    const query = decodeURIComponent(u.search);
    if (/\(last/i.test(query)) return refuse(erddap, "an ERDDAP `(last)` query returns the newest day");
    const days = [...query.matchAll(/\((\d{4}-\d{2}-\d{2})[T)]/g)].map((x) => x[1]!);
    if (days.length === 0) return refuse(erddap, "an ERDDAP query without a time range");
    return bounded(erddap, days.sort().pop()!, today, "the ERDDAP time range");
  }

  // NOAA CPC station grids (daily highs, rain), cut to days by the subset service.
  if (host === "psl.noaa.gov") {
    const end = q.get("time_end")?.slice(0, 10);
    if (!u.pathname.startsWith("/thredds/ncss/") || !isDay(end)) return refuse("noaa-psl", "a NOAA PSL request without `time_end` runs to the newest day");
    return bounded("noaa-psl", end, today, "the station-grid window");
  }

  // OpenAQ's archive: one file per station and day, the day in its name.
  if (host === "openaq-data-archive.s3.amazonaws.com") {
    const m = /-(\d{4})(\d{2})(\d{2})\.csv\.gz$/.exec(u.pathname);
    if (!m) return refuse("openaq", "an OpenAQ archive request without a day");
    return bounded("openaq", `${m[1]}-${m[2]}-${m[3]}`, today, "the monitor file");
  }

  if (host.endsWith("open-meteo.com")) {
    if (host === "api.open-meteo.com") return refuse("open-meteo", "the forecast endpoint answers for today; past forecasts as issued are not served");
    if (q.has("past_days") || q.has("forecast_days")) return refuse("open-meteo", "`past_days` / `forecast_days` count from today");
    const end = q.get("end_date");
    if (!isDay(end)) return refuse("open-meteo", "an Open-Meteo request without `end_date`");
    return bounded("open-meteo", end, today, "the Open-Meteo window");
  }

  if (host === "earthquake.usgs.gov") {
    const end = q.get("endtime");
    if (!end || !Number.isFinite(Date.parse(end))) return refuse("usgs", "a USGS query without `endtime` runs to now");
    if (Date.parse(end) > Date.parse(instant)) return refuse("usgs", `the USGS window reaches ${end}, after the simulated instant ${instant}`);
    return { ok: true, provider: "usgs", cache: "request", latest: new Date(Date.parse(end)).toISOString().slice(0, 10) };
  }

  if (host === "www.seismicportal.eu") {
    const end = q.get("end");
    if (!end || !Number.isFinite(Date.parse(end))) return refuse("emsc", "an EMSC query without `end` runs to now");
    if (Date.parse(end) > Date.parse(instant)) return refuse("emsc", `the EMSC window reaches ${end}, after the simulated instant ${instant}`);
    return { ok: true, provider: "emsc", cache: "request", latest: new Date(Date.parse(end)).toISOString().slice(0, 10) };
  }

  // USGS river gauges, daily means.
  if (host === "api.waterdata.usgs.gov") {
    const end = /^\d{4}-\d{2}-\d{2}\/(\d{4}-\d{2}-\d{2})$/.exec(q.get("time") ?? "")?.[1];
    if (!end) return refuse("usgs", "a USGS gauge query without a closed `time` range runs to today");
    return bounded("usgs", end, today, "the gauge window");
  }

  if (host === "gateway.api.globalfishingwatch.org") {
    const m = /^(\d{4}-\d{2}-\d{2}),(\d{4}-\d{2}-\d{2})$/.exec(q.get("date-range") ?? "");
    if (!m) return refuse("gfw-fishing", "a fishing-effort report without `date-range`");
    return bounded("gfw-fishing", m[2]!, today, "the fishing-effort window");
  }

  if (host === "earthengine.googleapis.com" || host === "sh.dataspace.copernicus.eu") {
    // Both take their dates in the body, as quoted days or instants.
    const stamps = [...(req.body ?? "").matchAll(new RegExp(`"(${DAY.source}(?:T[0-9:.]+Z?)?)"`, "g"))].map((x) => x[1]!);
    const gee = host.startsWith("earthengine");
    const provider: Provider = gee ? "gee" : "cdse";
    if (stamps.length === 0) return { ok: true, provider, cache: "request", latest: today }; // undated products (annual maps): the client gates those
    const latest = stamps.map((x) => x.slice(0, 10)).sort().pop()!;
    // Earth Engine date filters end exclusive, so the day after the simulated one may be named.
    if (gee) return bounded(provider, addDays(latest, -1), today, "a date in the request");
    // Sentinel Hub ranges are instants: nothing later than the next midnight (an exclusive end).
    const newest = Math.max(...stamps.map((x) => Date.parse(x.length === 10 ? `${x}T00:00:00Z` : x.endsWith("Z") ? x : `${x}Z`)));
    if (!(newest <= Date.parse(`${addDays(today, 1)}T00:00:00Z`))) return refuse(provider, `a time in the request (${latest}) is after the simulated day ${today}`);
    return { ok: true, provider, cache: "request", latest: latest > today ? today : latest };
  }

  return refuse("other", `no as-of rule for ${host}: this source has not been shown to honour a past date (add one to src/backtest/sources.ts with a test)`);
}

/** The request with secrets removed, for cache keys and logs (FIRMS carries its key in the path). */
export function redactUrl(url: string): string {
  return url.replace(/(firms\.modaps\.eosdis\.nasa\.gov\/api\/(?:area|data_availability)\/csv\/)[^/]+/, "$1KEY").replace(/([?&](?:MAP_KEY|key|token|api_key)=)[^&]+/gi, "$1KEY");
}
