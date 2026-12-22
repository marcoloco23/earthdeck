# Backtest: would we have caught it?

`earthdeck backtest` replays the production rules over documented past events with the clock set to the past. For each event it reports whether a case would have been opened, when it would have been confirmed, and how many days that was after the event began and after it was widely reported. Controls and known look-alikes are replayed the same way; a case there is a false alarm.

The results are in [`results/summary.md`](results/summary.md) (readable) and `results/summary.json` plus one JSON file per event (what a public page can render).

## Run it

```sh
pnpm build
node --env-file=.env dist/cli.js backtest --all                    # every event in backtest/events
node --env-file=.env dist/cli.js backtest --event maui-lahaina-fire-2023.json
node dist/cli.js backtest --all --offline                          # no network: fails on a cache miss
```

| Flag | Meaning |
|---|---|
| `--event <file.json>` | One event (repeatable). A bare file name is looked up in `--events-dir`. |
| `--all` | Every `*.json` in `--events-dir` (default `backtest/events`; files starting with `_` are skipped). |
| `--out <dir>` | Where results go (default `backtest/results`). `summary.*` is rebuilt from every event file in the directory, so events can be run in batches. |
| `--cache <dir>` | Response cache (default `$EARTHDECK_BACKTEST_CACHE`, else `~/.cache/earthdeck/backtest`). Outside the repository on purpose. |
| `--offline` | Answer only from the cache. A request with no cached response fails, the run exits 1. |
| `--max-calls firms=600,gfw=150,gee=40` | Most network requests per provider in this run. When one is spent the run stops and the event in progress is marked `incomplete`. |
| `--deny cdse,gee` | Switch a provider off: rules that need it are skipped and reported as `not_run`. Providers: `cdse`, `gfw`, `firms`, `gfw_fishing`, `gee`. |
| `--full-window` | Keep sweeping after the expected rule has confirmed (default: stop there, to save requests). Controls always run their whole window. |
| `--verbose` | Print the kernel's log line per sweep. |

Offline runs still need the provider keys to be set (`--env-file=.env`): the kernel skips a rule whose key is missing, and such an event is reported as `not_run`. The key values are not used and nothing is sent.

Re-running after a rule change costs nothing for requests already in the cache. The cache is keyed by method, URL (keys redacted) and body; it never stores headers or credentials. A dated response is cached only when its newest day is more than three days old, so data that is still arriving is fetched again.

## How it works

1. **The clock.** `src/clock.ts` holds one pin-able clock. `isoDate()` and `nowIso()` in `src/util.ts`, which every tool uses for "the last N days", read it. Production never pins it. The backtest pins it to 23:59:59 UTC of each simulated day.
2. **The same kernel.** `src/backtest/replay.ts` calls the production `sweep()` with that instant as `now`, over a one-area watchlist, through the same in-process tools the live watcher uses. There is no second copy of any rule.
3. **A scratch ledger.** Each event gets a fresh ledger in a temp directory, and `EARTHDECK_LEDGER_DIR` points at it for the run. The real ledger is never opened; the replay refuses to start if the two paths are the same.
4. **As-of in each client.** A client that has its own idea of "latest" reads the pinned clock and asks for the past instead (table below), or throws `not backtestable`.
5. **The leak guard.** Every outbound request is judged by `src/backtest/sources.ts` before it leaves. It passes only if its host has a rule there and the request, read on its own, cannot return data from after the simulated day. An unknown host, a "last N days" query or a forecast endpoint is refused. So a client that forgets the clock fails loudly; it cannot read the future quietly.

## What each source can replay

| Source | Used by | As-of handling | Limit |
|---|---|---|---|
| NASA FIRMS (fires) | `fires_in_protected`, `flaring`, `improvement` | A satellite asked for by name is served by its archive or live feed, whichever holds the day. One request per UTC day with an explicit date; detections acquired after the simulated instant are dropped. The near-real-time feeds keep only weeks, so the standard-processing archive (`*_SP`) stands in, chosen from FIRMS's own availability table. | Archive data is reprocessed: counts can differ slightly from the live feed. VIIRS NOAA-20 from 2018-04, S-NPP from 2012-01, NOAA-21 from 2023-03, MODIS from 2000-11. |
| NASA EONET (events) | confirmation for fires, floods, storms | `start`/`end` set to the simulated day; later positions of an event are cut off and a later `closed` is undone. | EONET does not say when an event was entered. A curator's delay is not modelled, and coverage of past years is thin outside the US. |
| Global Forest Watch integrated alerts | `forest_loss`, `improvement` | Alert date bounded at the simulated day. | Today's layer filtered by date: alerts are added to past days for weeks and confidence is upgraded later, so a replay sees more than the live system did (the December 2026 audit measured +63 % to +169 %). From 2015. |
| Earth Engine (Sentinel-2 check, land cover) | `forest_loss` confirmation | The after-window ends at the simulated day. MapBiomas and WorldCover are refused before their publication date. Hansen tree cover uses the loss year to rebuild forest as it stood before the window. | Today's alert layers and reprocessed Sentinel-2. GLAD-S2 keeps about two years. |
| Copernicus Sentinel Hub | `methane_anomaly`, `forest_loss` fallback | Requests carry their own dates; the guard refuses any time after the next midnight. | Not exercised live in the first run (monthly quota was spent). |
| EOG flare registry (annual summaries 2023 and 2024, site catalogue 2012–2025) | `flaring`, `flaring_stopped` | Refused as a whole before its newest file was published (2026-10-01, the catalogue): the rules need every file to call a source "known" or "new". The pinned files are copied from `<ledger dir>/registry/` beside the scratch ledger. | A replay before October 2026 cannot run `flaring` at all. After it, the two annual summaries must be in the mirror (they are placed by hand, see `src/clients/flareRegistry.ts`). |
| WDPA protected-area boundaries (UNEP-WCMC) | `fires_in_protected` | None possible: the service holds only the current release. Recorded as a caveat on every result that used it. | An area designated or redrawn after the simulated date counts as it is today. The database's `status_yr` cannot filter this: it is the year of the latest legal act, not of first designation (Wollemi National Park, 1979, carries 2022). |
| OpenStreetMap: Overpass (mapped industry), Nominatim (place names) | `flaring` | Overpass is asked for the map as of the simulated instant (`[date:…]`); a query without it is refused. | Place names are today's. The dated Overpass query has not been exercised live. |
| NOAA OISST (ERDDAP) | marine heatwave confirmation, ENSO check | Latest day = simulated day − 1; `(last)` queries refused; the final set is read instead of the near-real-time one, which keeps only recent months. | Final OISST replaces the preliminary value after about two weeks. |
| NOAA Coral Reef Watch CoralTemp (PacIOOS ERDDAP) | marine heatwave | Latest day = simulated day − 2; `(last)` queries refused. | Today's version of the archive. |
| OSI SAF Sea Ice Index | sea-ice confirmation | Whole-history file, cut at the simulated day − 1. | Today's reprocessed values, not the ones first published. |
| NOAA CPC station grids (NOAA PSL) | heat, rain | `time_end` ≤ simulated day − 1. | Late station reports are included. |
| USGS river gauges | river confirmation | Closed `time` range ending by the simulated day − 1. | Approved daily means, not the provisional ones. |
| OpenAQ archive (ground monitors) | air-quality confirmation | One file per station and day, none younger than the simulated day − 4. | The delay is today's; it is not known for past years. |
| EMSC earthquakes | earthquake confirmation | `end` = simulated instant. | Magnitudes are today's. |
| NSIDC Sea Ice Index, NOAA ONI, GML CO₂, GISTEMP | `indicator_threshold` | Whole-history files, cut at the simulated day (ONI: at each season's release date). | Today's revised values, not the ones first published. |
| Open-Meteo archive (ERA5), flood (GloFAS), air quality (CAMS) | river discharge, air quality | Explicit `end_date` ≤ simulated day (ERA5 as a second signal: − 6 days, its real delay); `past_days`/`forecast_days` refused. | GloFAS and ERA5 are reanalysis, better than the forecast of the day. CAMS global is served from 2022-08. |
| USGS earthquakes | `indicator_threshold` (quakes) | `endtime` = simulated instant. | Magnitudes and review status are today's. |
| Global Fishing Watch | `mpa_fishing` | `date-range` ends at the simulated day. | AIS data arrive with a delay of days that is not modelled. |

### Not backtestable

These are reported per event as "not backtestable", with the reason. They are never approximated.

| Source | Rule affected | Why |
|---|---|---|
| Open-Meteo forecast (`weather_now`) | `weather_extreme` | A forecast as it was issued on a past day is not served. |
| NHC / GDACS active storms | `weather_extreme` (storms) | The feeds list only storms active now. |
| ECMWF model lows (Open-Meteo forecast) | `weather_extreme` (storm confirmation) | A forecast as it was issued on a past day is not served. |
| WSV Pegelonline (Rhine gauge) | river confirmation at Duisburg | The service answers with the current level only. |
| Our World in Data series | `indicator_trend` | Annual series without publication dates: what was known on a past day cannot be reconstructed. |
| EOG flare registry before 2026-10-01 | `flaring`, `flaring_stopped` | The site catalogue the rules require did not exist yet. |
| MapBiomas / WorldCover before publication | context for `forest_loss` | Same. |
| CAMS air quality before 2022-08 | air-quality indicators | Not in the archive Open-Meteo serves. |
| Any host without a rule in `sources.ts` | — | Not shown to honour a past date. Add a rule with a test. |

## Event files

One JSON file per event in `backtest/events/`. Add one with a pull request; `earthdeck backtest --event <file>` validates it.

```jsonc
{
  "version": 1,
  "id": "maui-lahaina-fire-2023",           // lowercase, digits, dashes; unique; the result file's name
  "title": "Maui 2023: the Lahaina fire",
  "kind": "event",                          // event | non_event (a known look-alike) | control (a quiet place)
  "summary": "What happened, in plain words.",
  "citations": [                            // at least one; public https URLs
    { "title": "…", "publisher": "…", "url": "https://…", "supports": "Which fact or date this source backs." }
  ],
  "place": { "name": "Lahaina, West Maui", "bbox": [-156.75, 20.8, -156.55, 21.0] },
  // or an area of a watchlist, whose rules and thresholds come along:
  // "place": { "watchlist": "controls.json", "aoi": "ctl-br-jau-core" },
  "onset": "2023-08-08",                    // documented first day; null for a chronic condition or a control
  "onsetNote": "Required when onset is null: why there is no start date.",
  "widelyReported": "2023-08-09",           // major outlets or an official declaration; null if never
  "window": { "from": "2023-08-04", "to": "2023-08-16", "stepHours": 24 },   // days replayed; one sweep per step
  "rules": [ { "name": "fires_in_protected", "params": { "dayRange": 2, "minFrp": 20, "minDetections": 5 } } ],
  // required for a bbox place; for a watchlist place it narrows the area's rules (params override)
  "expected": "should_detect",              // or should_not_detect (required for non_event and control)
  "notes": "Anything a reader needs to judge the result."
}
```

Rules for a good event: every date comes from a cited source; the window opens before the onset, so a rule that fires on something else first shows a negative lag; thresholds are the ones the live watchlists use, never tuned to the outcome.

## Results

`results/<id>.json` per event and `results/summary.json` (`schema: "terrakeep-backtest/1"`):

- `outcome`: `caught` (opened and confirmed), `opened_not_confirmed`, `missed`, `quiet`, `false_candidate`, `false_confirmation`, `not_run` (a key or provider was missing or denied), `not_backtestable`, `incomplete` (call budget spent).
- `pass`: `true` when the outcome is what the event expected, `false` when not, `null` when it could not be judged.
- `firstOpened`, `firstConfirmed`: the simulated day of the sweep that acted. `lagDays`: those days minus `onset` and minus `widelyReported` (negative = before).
- `secondSignal`: what confirmed the case (independence, source, date, sentence).
- `rules[]`: per rule, its status, cases, the sweeps it ran, failed or was skipped in, and why.
- `notBacktestable[]`, `caveats[]`: sources that could not answer for these dates, and limits on those that could.
- `apiCalls`: per provider, `distinct` requests the replay asked for (what a run with an empty cache sends), and how many this run `network`-sent or answered from `cached`.
- `notes`: the event file's note on how to read the result.
- `rules[].baseline`: the first case's value against the ring around the area, when the rule measured one.
- `timeline[]`: what changed on which simulated day.

An unexpected result is a finding about the rule, not a failure of the run.
