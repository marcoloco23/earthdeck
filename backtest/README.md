# Backtest: would we have caught it?

`terrakeep backtest` replays the production rules over documented past events with the clock set to the past. For each event it reports whether a case would have been opened, when it would have been confirmed, and how many days that was after the event began and after it was widely reported. Controls and known look-alikes are replayed the same way; a case there is a false alarm.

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
| NASA FIRMS (fires) | `fires_in_protected`, `extreme_fire`, `flaring`, `improvement` | A satellite asked for by name is served by its archive or live feed, whichever holds the day. One request per UTC day with an explicit date; detections acquired after the simulated instant are dropped. The near-real-time feeds keep only weeks, so the standard-processing archive (`*_SP`) stands in, chosen from FIRMS's own availability table. | Archive data is reprocessed: counts can differ slightly from the live feed. VIIRS NOAA-20 from 2018-04, S-NPP from 2012-01, NOAA-21 from 2023-03, MODIS from 2000-11. |
| NASA EONET (events) | confirmation for fires, floods, storms | `start`/`end` set to the simulated day; later positions of an event are cut off and a later `closed` is undone. | EONET does not say when an event was entered. A curator's delay is not modelled, and coverage of past years is thin outside the US. |
| Global Forest Watch integrated alerts | `forest_loss`, `improvement` | Alert date bounded at the simulated day; the area's own past is read from the same request, never from before 2020. | Today's layer filtered by date: alerts are added to past days for weeks and confidence is upgraded later, so a replay sees more than the live system did (the December 2026 audit measured +63 % to +169 %). From 2015. |
| Global Forest Watch copy of NASA's VIIRS fire archive (Suomi NPP, VNP14IMGT) | `fires_in_protected`, `extreme_fire` (the place's own record, `fire_history`) | Asked only through the last complete year before the simulated day; a later year is refused. | Past detections do not change, but the record comes from Suomi NPP while the rule triggers on NOAA-20: over 40 days at Selous the two counted 282 and 316, and single days differed by up to three times. From 2012-01-20. |
| Earth Engine (Sentinel-2 check, land cover) | `forest_loss` confirmation | The after-window ends at the simulated day. MapBiomas and WorldCover are refused before their publication date. Hansen tree cover uses the loss year to rebuild forest as it stood before the window. | Today's alert layers and reprocessed Sentinel-2. GLAD-S2 keeps about two years. |
| Copernicus Sentinel Hub | `methane_anomaly`, `forest_loss` fallback | Requests carry their own dates; the guard refuses any time after the next midnight. | Not exercised live in the first run (monthly quota was spent). |
| EOG flare registry (annual summaries 2023 and 2024, site catalogue 2012–2025) | `flaring`, `flaring_stopped` | Refused as a whole before its newest file was published (2026-10-01, the catalogue): the rules need every file to call a source "known" or "new". The pinned files are copied from `<ledger dir>/registry/` beside the scratch ledger. | A replay before October 2026 cannot run `flaring` at all. After it, the two annual summaries must be in the mirror (they are placed by hand, see `src/clients/flareRegistry.ts`). |
| WDPA protected-area boundaries (UNEP-WCMC) | `fires_in_protected` | None possible: the service holds only the current release. Recorded as a caveat on every result that used it. | An area designated or redrawn after the simulated date counts as it is today. The database's `status_yr` cannot filter this: it is the year of the latest legal act, not of first designation (Wollemi National Park, 1979, carries 2022). |
| OpenStreetMap: Overpass (mapped industry), Nominatim (place names) | `flaring`, `extreme_fire` | Overpass is asked for the map as of the simulated instant (`[date:…]`); a query without it is refused. | Place names are today's. The dated Overpass query has not been exercised live. |
| GeoNames populated places of 1,000 people or more (a file in the repo, retrieved 2026-12-22) | `extreme_fire` (`night_fires`: the settlement a fire is at) | None possible: the list and its populations are today's. Recorded as a caveat on every result that used it. | A place that grew past 1,000 people after the simulated date counts; one that was abandoned still counts. |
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

One JSON file per event in `backtest/events/`. Add one with a pull request; `terrakeep backtest --event <file>` validates it.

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

## What the gates of 2026-12-22 rest on

The first backtest showed two rules deciding by the wrong comparison. `forest_loss` 1.0 asked whether alerts were 1.5 times as dense as in the ring around the area: it missed São Félix do Xingu (0.41 times its surroundings) and let both pristine controls through (Jaú 1.51, Salonga 1.73). `fires_in_protected` 2.0 asked the same of fire and confirmed ordinary dry-season burning in Selous. Both now ask instead whether what they see is unusual for the place itself. What counts as confirmed did not get easier: the forest pixel test is unchanged, and the fire rule's second look got stricter.

All numbers below were measured on 2026-12-22. Replays of forest alerts use today's matured layer, which holds more than a live sweep saw (see the caveat above).

### forest_loss 2.0: more than the area's own record

A case opens when the alerted area of the last N days is at least 1.25 times the most the same box had in any N days of the five years before (never before 2020, at least three years), and at least 40 ha more than that record. The ring is still measured for a case and shown as context.

| Measurement | Result |
|---|---|
| Weekly replay, 32 areas (8 controls), 2023-01 to 2026-11, 6,528 area-weeks | A case can open in 2.9 % of area-weeks: 19 openings in 125 area-years, 6 of them at controls (0.15 per area and year). The floor on alerts and hectares alone is cleared in 83 % of area-weeks. |
| Factor 1.0 / 1.25 / 1.5 / 2.0 (with the 40 ha step) | 3.6 % / 2.9 % / 2.4 % / 1.6 % of area-weeks; 23 / 19 / 17 / 16 openings; 6 / 6 / 6 / 5 at controls. 1.25 is a margin, not a fitted value. |
| The 40 ha step above the record (at 1.25) | Openings 21 → 19, at controls 8 → 6. Without it a control opens at 32 ha against a record of 8. |
| Ring ratio at the largest losses on record (2024 fire season) | São Félix do Xingu 1.58 on 14 September, 0.84 by late November; Velasco (Bolivia) 0.85 to 1.0 from late September to early November. The old gate looks away as a whole region burns. |
| São Félix do Xingu, 90 days to 30 September, by year | 2025: 952 ha. 2024: 16,020. 2023: 610. 2022: 3,555. 2021: 1,241. 2020: 5,895. The 2025 event file is still a miss: clearing went on, but it was the second-quietest dry season the box has on record. |
| The 24 forest cases the December audit looked at (2026 windows) | None opens: every one stood at 0.02 to 0.74 times its own record, most set in 2024. That includes the seven whose loss the pixel test had confirmed (84 to 1,118 ha) and the one still published (Santa Rita do Tocantins, 72 ha against 1,155). |
| Live windows against a matured past | 26 % of the last 90 days' alert area had not yet reached high confidence, against 0.0 to 0.1 % in finished years: a live sweep undercounts its own window, so the test errs towards silence. |

Replays: Jaú and Salonga, false candidates under 1.0, are quiet. Velasco 2024 opens on 28 September 2024 and is confirmed on 12 October (1,488 ha lost canopy on the alerted pixels; net change −0.217). São Félix do Xingu 2024 opens on 14 September and is **not confirmed** in four tries: in the five cells with the most alerts the forest without alerts lost as much greenness (−0.36 to −0.49) as the alerted pixels (−0.38 to −0.50), a net change of −0.01 to −0.02 where −0.2 is required. When fire or drought takes the forest beside the alerts as well, the pixel test cannot tell them apart; it was left as it is. The intact-forest control SEA_37, picked because it is the hardest one for this test, opens on 3 October 2026 (49 ha against a record of 8) and is not confirmed (net change −0.04).

### fires_in_protected 3.0: more than in all but one earlier year, and a second look six hours apart

A case opens when the strong detections inside the legal boundary within two days are more than the same boundary and box had within two days in all but one of the earlier calendar years on record (Suomi NPP, 2012 on; at least five years). The density against the surroundings is reported, not required. Confirmation needs three detections by another satellite, or by the same one on another pass, each within 5 km of a first detection made at least six hours earlier or later, from three days before to three days after.

| Measurement | Result |
|---|---|
| Daily replay, 21 watched areas, 2019-01 to 2026-11, 8,673 area-weeks | Five or more detections inside the boundary: 4.6 % of area-weeks. 2.0's gate (also 1.5 times the surroundings): 3.3 %. Above every earlier year: 0.08 %, 5 openings. **Above all but one: 0.22 %, 16 openings in 166 area-years (0.1 per area and year).** Above all but two: 0.35 %, 26. |
| Of those 16 openings | 7 get a second look from the same archive alone (Suomi NPP on another pass, within 3 days); the live rule also asks NOAA-21, Suomi NPP and MODIS, so 7 is a lower bound. |
| Same weeks of earlier years instead of whole years (same rule otherwise, Selous tile 1/4 included) | A reference of ±15 days opens 63 cases (12 in the Selous tiles), ±30 days 33, ±60 days 20, whole years 17 (1 in Selous): the yearly burning shifts by weeks, and a narrow window reads that as an anomaly. |
| Selous tile 1/4 (the Kilombero file), most within two days, per year 2012 to 2025 | 49, 62, 42, 38, 71, 112, 27, 45, 44, 43, 35, 38, 33, 43. In 2026: 43. The case 2.0 confirmed had 18. |
| The 22 fire cases audited by hand | 16 contradicted as before (outside the boundary, too few inside, volcanic heat). 6 real fires that were usual for their place, among them the 3 that 2.0 confirmed. Tsavo West passes one day after its audited date: 20 detections where only 2020 had as many, confirmed by NOAA-21 22.7 hours apart. |
| Sister satellites | The three VIIRS satellites pass within about 50 minutes of each other. Every confirmation 2.0 made in these replays was 0.4 to 0.9 hours after the first detections; 3.0's are 7.8 to 24.1 hours apart. |

Replays (2.0 → 3.0): Kilombero, Kakadu, Kafue and Niassa were all confirmed as cases under 2.0 on ordinary seasonal burning (9 to 52 detections, 1.8 to 5.2 times their surroundings) and are quiet now. Amazon 2019 opens on 8 August instead of 23 July (2.0 had opened on 7 detections of ordinary burning, 18 days before the Day of Fire). Pantanal 2020 opens on 29 August with 81 detections inside Encontro das Águas instead of 23 August with 6 in a neighbouring territory. Jasper 2024 is confirmed on the first day; 2.0 never confirmed it. Dadia 2023 is unchanged. Two costs: Gospers Mountain 2019 opens on 7 November instead of 27 October, 12 days after ignition and 4 days before the state-wide emergency, because Wollemi had burned harder in 2013 and 2018; and Quebec 2023 is confirmed a day later, because a satellite passing 50 minutes after the first no longer counts.

### extreme_fire 1.0: a fire that burns through the night at a settlement, unusual for its surroundings

Written because `fires_in_protected` counts only inside a legal boundary and so misses a fire like Lahaina 2023 by design. A case opens on a fire of five or more VIIRS (NOAA-20) detections of 20 MW or more at the night overpass (about 01:30 local solar time) within two days, grouped within 5 km, when it is spread over 1.5 km or more, is not volcanic heat, a registered flare or a mapped furnace, has a detection within 2 km of the built-up area of a place of 1,000 people or more, and has more such detections than the fire's surroundings (25 km around it) had at night within two days in all but one earlier year (Suomi NPP, 2012 on; at least five years; a place with no earlier night fire passes). The second look is that of `fires_in_protected`, counting detections of any strength.

Where it looks: the whole world in one FIRMS request per sweep (36 transactions per day of data, measured; 250 land tiles of 10° would cost about 14 times as much), shared by the 101 tiles of `watchlists/extreme-fire.json`.

| Measurement | Result |
|---|---|
| NOAA-20, the whole world, 2023-08-09 | 112,448 detections; 11,249 of 20 MW or more; 360 of those at the night overpass. Grouped within 5 km, groups of ten or more: 198 by day, 12 by night, Lahaina the third largest (21 detections, up to 74.9 MW). Savanna and cropland fires are lit by day and are out or weak by 01:30. |
| Lahaina, pass by pass | NOAA-20 at 12:15 UTC on 9 August: 21 detections of 20 MW or more. Suomi NPP 50 minutes earlier: 9. Hence a floor of five, not ten. Six hours and more later no pass has any of 20 MW: NOAA-20 at 23:26 has four of 10 to 19 MW, NOAA-21 and Suomi NPP two and three weaker ones. Hence a second look that counts any strength. |
| A place's own record alone, replayed on every night of 2017 to 2025 (Suomi NPP archive, the whole world; one fire = detections within 15 km and 30 days) | Fires of five or more strong night detections that beat all but one earlier year of their surroundings: 583 a year (none higher allowed: 400; with a floor of 20 detections: 274 and 207). A forest that has not burned since 2012 is a record whenever it burns. The own-record test cannot make the rule rare. |
| The same replay, with a detection within 2 km of a built-up area, 1.5 km or more across, not volcanic | No own-record test: 67 a year (47 to 84). All but two earlier years: 32. **All but one: 26 a year (14 to 44).** None higher: 18. Of 16 known fires at settlements in those years, all but one keeps 14 (Lahaina, Camp, Tubbs, Pedrógão Grande, Valparaíso 2024, Palisades, Evia, Rhodes, Kelowna, Tenerife 2023, Almeda, central Chile 2017 and 2023, Dadia) and loses the Eaton fire 2025 and Portugal's October 2017; none higher also loses Valparaíso and Rhodes. The replay has neither the flare registry nor the furnace check, so the live rate should be lower; NOAA-20 sees a fire differently from Suomi NPP, so it can also be higher. |
| Extent (longest distance inside the fire), same replay | No floor: 40 a year. 1 km: 34. **1.5 km: 26.** 2 km: 20. 3 km: 14. Valparaíso 2024 was 21 detections within 1.9 km on NOAA-20: a floor of 2 km, the first choice, missed it. Of the 17 fires under 2 km in 2023 most were plants, oil sites and cane fields (Lipetsk steelworks, As Saffaniyah, Bandar-e Emam Khomeyni, Mazabuka), one a warehouse fire (Osijek). |
| Volcanoes, same replay | Lava that would have opened a case: Mayon 2018 and 2023 (3 km from the summit), La Palma 2021 (7 to 8 km), Kīlauea's lower East Rift Zone 2018 at Leilani Estates (43 to 45 km). Hence 10 km around every volcano that has erupted since 1900 and 50 km around those that have erupted since 2000. Cost: two real fires of 142 (Prigen 2019, Los Realejos 2022). The Kīlauea control opened and confirmed a case before the 50 km ring was added. |
| Settlement model | GeoNames gives a point and a population. The built-up area is taken as a circle holding the population at 2,000 people per km² (Lahaina: 11,704 people, 1.4 km), at most 12.6 km. |

Replays: Lahaina 2023 is caught on 9 August, the UTC day of the first night pass after the fire entered the town, with 21 detections against at most 1 in any earlier year. Also caught: the Camp Fire 2018, Pedrógão Grande 2017 (Suomi NPP as the first satellite; NOAA-20 was not yet flying), Valparaíso 2024, Palisades 2025, Evia 2021 (on the fourth day, when the fire reached a place of 1,000 people) and West Kelowna 2023. Missed, each for a stated reason: the Eaton fire 2025 (50 detections at Pasadena; the same surroundings had 146 in 2016 and 104 in 2020), Uiseong 2025 (15 detections, none within 2 km of a place of 1,000 people: the fire burned villages), and Mati 2018, the Marshall fire 2021 and Smokehouse Creek 2024 (over or weak by the night pass: 0, 0 and at most 2 strong night detections). Controls, all quiet: stubble burning in Punjab, early dry season burning in Arnhem Land, savanna burning in Angola, flaring at Rumaila and Zubair, the Gwangyang steelworks, and Kīlauea's lava of 2018.

One fire, one case: each fire rule looks in the ledger for an open case of the other on the same fire (within 15 km and 30 days) before it opens one. In `palisades-fire-2025-one-case` both rules run on one box: `extreme_fire` opens on 8 January; on 11 January `fires_in_protected` finds a real fire inside a legal boundary and opens nothing. Before that check it opened a second case.
