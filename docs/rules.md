# The rules

A rule decides when a case opens and what counts as its second signal. This page has one section per rule: what opens a
case, the second signal, the thresholds with the measurement behind each, and what the rule cannot see.

How to read it:

- The code decides, not this page: `src/watch/rules/`. A watchlist can set its own thresholds; the numbers here are the
  rules' defaults unless it says otherwise.
- "Measured" numbers come from [backtest/README.md](../backtest/README.md) and
  [backtest/results/summary.md](../backtest/results/summary.md) (run of 22 December 2026).
- **UNCONFIRMED** means the threshold is a choice we made without a measurement we can point to.
- The full list of blind spots stands in each rule's file and is written into every case it opens. Below are the main ones.
- *Tier* sets who may publish. Tiers 0 to 2 can be published after an independent review; tier 3 only by a named person.
  See [TRUST.md](../TRUST.md).

| Rule | Version | Tier | Keys | Backtest |
| --- | --- | --- | --- | --- |
| [`forest_loss`](#forest_loss-20) | 2.0 | 1 | `GFW_API_KEY`, and Earth Engine or Copernicus | 1 caught, 1 opened but not confirmed, 1 missed; 3 of 4 controls quiet |
| [`fires_in_protected`](#fires_in_protected-30) | 3.0 | 1 | `FIRMS_MAP_KEY`, `GFW_API_KEY` | 6 caught, 1 missed; 5 of 5 controls quiet |
| [`extreme_fire`](#extreme_fire-10) | 1.0 | 1 | `FIRMS_MAP_KEY`, `GFW_API_KEY` | 7 caught, 5 missed; 6 of 6 controls quiet |
| [`flaring`](#flaring-20) | 2.0 | 2 | `FIRMS_MAP_KEY` | not possible before October 2026 |
| [`flaring_stopped`](#flaring_stopped-20) | 2.0 | 2 | `FIRMS_MAP_KEY` | none |
| [`methane_anomaly`](#methane_anomaly-10) | 1.0 | 2 | Copernicus | not run yet |
| [`weather_extreme`](#weather_extreme-20) | 2.0 | 0 | none | 1 caught (rain); storms cannot be replayed |
| [`indicator_threshold`](#indicator_threshold-20) | 2.0 | 1 | none | 2 caught, 1 missed |
| [`indicator_trend`](#indicator_trend-20) | 2.0 | 1 | none | cannot be replayed |
| [`improvement`](#improvement-10) | 1.0 | 1 | depends on the kind | none |
| [`mpa_fishing`](#mpa_fishing-20) | 2.0 | 2 | `GFW_FISHING_TOKEN` | none |

One more event replays both fire rules together (the Palisades fire: one fire, one case) and is caught.

## forest_loss 2.0

**Opens a case** when Global Forest Watch's deforestation alerts (high confidence, last 90 days) cover more ground than the
same box ever had in 90 days over the last five years: at least 1.25 times that record and at least 40 hectares more. The
record never reaches back before 2020 and needs at least three years. There is also a floor of 50 alerts and 5 hectares;
the watchlists set it higher.

**Second signal.** Sentinel-2 is read before and after, on the alerted pixels and on forest without alerts beside them, in
the five cells of about 2 km with the most alerts. Greenness (NDVI) must fall by at least 0.2 more on the alerted pixels, on
at least 40 hectares, with at least 60 % clear view and images at least 10 days after the alerts. Without Earth Engine the
check falls back to the whole box through Copernicus, where the alerts must cover at least a tenth of the box.

| Threshold | Measurement |
| --- | --- |
| 1.25 × the area's own record | 32 areas, weekly, 2023 to 2026 (6,528 area-weeks): a case can open in 2.9 % of them, 19 openings, 6 at control areas. At 1.0, 1.5 and 2.0 it would be 3.6 %, 2.4 % and 1.6 %. It is a margin, not a fitted value. |
| 40 ha above the record | Cuts openings from 21 to 19 and those at controls from 8 to 6. Without it one control opens at 32 ha against a record of 8. |
| net fall of 0.2 | With no clearing, the season alone moved the net change between −0.092 and +0.092 (59 areas, 12 control windows; `src/watch/rules/forestLoss.ts`). |
| loss on 40 ha | Control areas showed up to 31 ha, and one a fall of 0.208 on 24 ha (same file). |
| 60 % clear view, 10 days | UNCONFIRMED |

**Backtest.** Velasco (Bolivia) 2024 was caught. São Félix do Xingu (Brazil) 2024 opened but was never confirmed: fire had
browned the forest beside the alerts as well. São Félix 2025 was missed: 952 hectares, but its second-quietest dry season
on record. The control SEA_37 (New Guinea) opened a false candidate, which was not confirmed.

**Cannot see.** Anything outside 30° N to 30° S. Who cleared, whether it was legal, or whether it was fire or a storm.
Plantation harvest looks like loss. Clearing at a place's usual rate opens no case, however large. Alerts mature over weeks,
so a new record is recognised late. Cloud can delay the second signal for months.

## fires_in_protected 3.0

**Opens a case** when at least 5 heat detections of 20 MW or more (VIIRS on NOAA-20) fall inside a protected area's legal
boundary within two days, and that is more than the same place had in two days in all but one of the earlier years since
2012 (at least five years needed). Detections within 10 km of a volcano that has erupted since 1900 do not count.

**Second signal.** Three detections by another satellite (NOAA-21, Suomi NPP, MODIS), or by the same one on another pass:
within 5 km, at least 6 hours earlier or later, within three days.

| Threshold | Measurement |
| --- | --- |
| more than all but one earlier year | 21 areas, daily, 2019 to 2026 (8,673 area-weeks): 0.22 % of area-weeks, 16 openings in 166 area-years. "Above every year" gives 5 openings, "all but two" 26. Five detections alone occur in 4.6 % of area-weeks. |
| whole years, not the same weeks | Comparing with the same ±15 days would open 63 cases instead of 17: the burning season shifts by weeks. |
| 6 hours apart | The three VIIRS satellites pass within about 50 minutes of each other. Version 2.0's confirmations were 0.4 to 0.9 hours apart, which shows very little. |
| 10 km around volcanoes | Lava opened cases 3 to 8 km from the summit (Mayon, La Palma). |
| 5 detections of 20 MW; 3 detections within 5 km | UNCONFIRMED |

**Backtest.** Caught: Amazon 2019, Gospers Mountain 2019 (12 days after ignition), Pantanal 2020, Quebec 2023, Dadia 2023,
Jasper 2024. Missed: Lahaina 2023, which did not burn inside a protected area; `extreme_fire` was written for that. Quiet:
Jaú, Kafue, Kakadu, Niassa, and the Kilombero burning that version 2.0 had wrongly confirmed.

**Cannot see.** Whether a fire is wild, managed or legal, and its cause. Fires under cloud or smoke, or between passes.
Burning at a place's usual yearly level opens no case, however large. Boundaries are simplified to about 330 m. The two
looks can share the errors of the same kind of sensor.

## extreme_fire 1.0

**Opens a case** for a fire (detections linked within 5 km) that is still strong at the night pass, about 01:30 local time:
at least 5 detections of 20 MW or more within two days, spread over at least 1.5 km, with one within 2 km of the built-up area
of a place of 1,000 people or more. It must also beat what its surroundings (25 km) had at night in all but one earlier year.
Volcanoes, registered gas flares and mapped furnaces are left out.

**Second signal.** As in `fires_in_protected`, counting detections of any strength.

One fire gets one case. If either fire rule already has a case within 15 km and 30 days, the other opens none.

| Threshold | Measurement |
| --- | --- |
| 5 detections, at night | On 9 August 2023 NOAA-20 saw 112,448 detections worldwide, 11,249 of 20 MW or more, and only 360 of those at night. Lahaina had 21 on NOAA-20 and 9 on Suomi NPP 50 minutes earlier, so the floor is five, not ten. |
| near a settlement, and all but one earlier year | Every night of 2017 to 2025, whole world: the own-record test alone gives 583 fires a year. With the settlement, the extent and no volcano it is 26 a year (14 to 44) and keeps 14 of 16 known fires. "Above every year" gives 18, "all but two" 32. |
| 1.5 km across | None: 40 a year. 1 km: 34. 1.5 km: 26. 2 km: 20, but it loses Valparaíso 2024. |
| volcano: 10 km, or 50 km if active since 2000 | Kīlauea's lava broke out 43 to 45 km from the summit in 2018. Cost: two real fires of 142. |
| second look counts any strength | Six hours and more after Lahaina's night pass, no satellite saw a detection of 20 MW. |
| built-up area at 2,000 people per km² | UNCONFIRMED as a general value; checked against Lahaina only. |

**Backtest.** Caught: Pedrógão Grande 2017, Camp Fire 2018, Evia 2021, Lahaina 2023, West Kelowna 2023, Valparaíso 2024,
Palisades 2025. Missed: Mati 2018, the Marshall fire 2021 and Smokehouse Creek 2024 (weak or out by night), Eaton 2025 (the
same surroundings had burned harder in 2016 and 2020), Uiseong 2025 (no place of 1,000 people within 2 km).

**Cannot see.** Fires that do their damage by day. Fires in open country or at small villages. The difference between a
wildfire and a large prescribed burn, an industrial fire or shelling. Damage, casualties or cause.

## flaring 2.0

**Opens a case** when a spot about 1 km wide is hot (5 MW or more) on at least 7 of 30 nights, or on 5 nights when its peak
reaches 20 MW. The Earth Observation Group's flare registry then decides what it is: a known flare, a site it lists in
another year, or a "possible new flare" when no file lists anything within 2 km and no hot industry is mapped there. Where
the registry has something too cool for a flame (under 1,400 K) or of no stated type, no case opens.

**Second signal.** A registry record of a flame-hot flare within 1 km; otherwise a later pass, at least 18 hours on.

**What the case says.** The title and the text name what the registry establishes: "recurring night-time heat at a
registered gas flare", "at a catalogued flare site", or a "possible new gas flare". The heat itself is never called
flaring. The opening evidence also counts the recurring heat sources in the case's own box (at most 0.5° on a side)
and how many of them lie on a registered flare (`sourcesInCaseBox`, `registeredFlaresInCaseBox`, `registryYear`;
cases opened before 2026-12-23 hold the same numbers as `persistentClusters`, `vnfMatched`, `vnfYear`). Those two
counts describe the box, not the source the case is about.

**Thresholds.** All UNCONFIRMED: we have no measurement of the 7, 5 and 30 nights, 5 and 20 MW, or the distances. The
registry files are pinned by checksum in `src/clients/flareRegistry.ts`.

**Backtest.** Not possible for past years: the registry the rule needs was published on 1 October 2026.

**Cannot see.** Cold venting of gas. How much gas burns. Who operates the flare. Flaring between the two passes of a night.
A registry record is from an earlier year: it shows the site is a known flare, not that it burned this week.

## flaring_stopped 2.0

**Opens a case** when registered flares that burned at least 0.05 billion m³ a year show no heat at night within 2 km for a
whole 30-night window, while the rest of the watched box still does.

**Second signal.** The next 30-night window is dark at the same sites. This is a later look by the same satellites.

**Thresholds.** UNCONFIRMED. **Backtest.** None.

**Cannot see.** Whether anything improved: cloud, maintenance, a closed field, or gas vented unburned look the same.

## methane_anomaly 1.0

**Opens a case** when Sentinel-5P's 14-day mean of methane over an area is at least 20 ppb above the area's own mean of the 90
days before, with at least 40 % valid pixels.

**Second signal.** A methane plume seen by NASA's EMIT, a different instrument, in the area within 90 days.

**Thresholds.** UNCONFIRMED. **Backtest.** The Permian Basin 2022 event exists but has not run: the monthly Copernicus quota
was spent.

**Cannot see.** Single sites: a pixel is about 7 × 5.5 km. The season and the wind can look like new emissions. EMIT's public
plume list lags; its newest plume was a year old when last checked (September 2026).

## weather_extreme 2.0

Three hazards, each compared with the same time of year at the same place.

| Hazard | Opens a case when… | Second signal |
| --- | --- | --- |
| Heat | the station grid (NOAA CPC) shows 2 or more days in a row hotter than every day within ±7 days of the date in the last 10 years, and over the city's own hot-day line (default 35 °C) | the ERA5 reanalysis has as many of those days in its hottest 5 % |
| Rain | a day has at least 80 mm (or the city's own line) and more than every day within ±15 days of the date in the last 10 years | ERA5 has at least 20 mm and a day in its wettest 2 %, within a day |
| Cyclone | the forecast path of a storm of category 1 or more touches the region, from an advisory at most 2 days old | ECMWF's model has a low of 1005 hPa or less with 25 knots or more within 1.5° of the storm |

A cyclone case is a forecast. It carries an end date and is closed with what the storm did.

**Thresholds.** The lines per city are in `watchlists/weather.json`. The rest is UNCONFIRMED.

**Backtest.** The rain over upper Sindh (Pakistan) 2022 was caught: opened on 6 July, confirmed on 25 August. Storm
forecasts of past days are not served, so cyclones cannot be replayed.

**Cannot see.** Humidity, night-time heat, or who is exposed. A few stations stand for a whole city. "Unusual" means against ten
already warm years. ERA5 also uses station data, so it is not fully separate.

## indicator_threshold 2.0

| Indicator | Opens a case when… | Second signal |
| --- | --- | --- |
| Sea ice | the 5-day extent (NSIDC) is the lowest on record for the date, by at least 0.2 million km² | OSI SAF's separate record is at a record low too |
| Sea heat | the sea surface (Coral Reef Watch) is over the "strong heatwave" line for 5 days or more: 1.5 °C over normal, or twice the gap between normal and the warmest tenth if that is more | NOAA OISST is at least 1.5 °C over its own normal on every one of those days it has (it must have 60 % of them) |
| River | modelled flow (GloFAS) is above every same-season day of the last 20 years for 2 days or more | a river gauge where one is open (USGS, WSV), otherwise a flood reported by NASA EONET within 100 km |
| Air | for 3 days or more, fine dust (CAMS) is more than 25 % over the season's 95th percentile or the WHO guideline of 15 µg/m³, whichever is higher | ground monitors (OpenAQ) are over 15 µg/m³ and at least 1.25 times their previous 30-day median |
| El Niño / La Niña | NOAA's index has just met NOAA's own definition: five seasons in a row beyond ±0.5 °C | OISST at one grid cell on the equator at 145° W is off by 0.3 °C or more the same way, against its own last ten years (another product, not another agency; one cell, not the Niño-3.4 box mean, so only the sign is compared) |
| Earthquake | the USGS reports magnitude 7.0 or more | EMSC, a separate agency, located it within 60 seconds and 100 km |

A reading that finds no second signal in time expires.

**Thresholds.** El Niño uses NOAA's definition and air the WHO's 24-hour guideline. The other values are UNCONFIRMED.

**Backtest.** Caught: Antarctic sea ice 2023 and the Florida Keys heatwave 2023. Missed: the Indus at Sukkur 2022, where the
modelled flow never beat its own 20-year record for the season.

**Cannot see.** Ice thickness. Sea heat below the surface. River floods nobody reported where no gauge is open. Air that is
always bad: it opens no case, however unhealthy. Earthquake damage.

## indicator_trend 2.0

**Opens a case** when a yearly world statistic (Living Planet Index, Red List Index, fish stocks, ocean pH, tree cover loss,
marine protected areas) was released in the last 180 days, brings a year not yet reported, and moved one way over ten years by
more than the rounding of its last decimal.

**Second signal.** None. Nobody can measure such a number again, so the case is labelled a *published statistic* and cites
the publisher's release record ([TRUST.md](../TRUST.md), gate 2). It closes when the publisher revises the value or a newer
year appears.

**Thresholds.** The rounding test follows from the published decimals. The 180 days are UNCONFIRMED.

**Backtest.** Not possible: the series carry no past release dates.

**Cannot see.** Where in the world it happened. World figures run 1 to 5 years behind. Some series rest on one site (ocean pH) or
on a model with wide uncertainty (Living Planet Index).

## improvement 1.0

Good news, held to the same standard.

| Kind | Opens a case when… | Second signal |
| --- | --- | --- |
| Forest | alerts over 90 days are at most 30 % of the year before (at least 20 ha then) and thinner than in the surroundings | the next 30 days are low too |
| Flaring | yearly flared volume fell by 30 % or more (from at least 0.05 billion m³) and night-time heat fell by 10 % or more against a year earlier | the next window is lower too |
| Reef | heat stress reached Alert Level 1 or more in the last 90 days and has been zero for 14 days | still zero on a later day |
| Air | 7 days average below the WHO guideline after at least 7 days above it | still below on a later day |
| Fires | an area with at least 10 strong detections in clusters in these weeks last year has no cluster for 30 days, while the satellite sees heat within 100 km | still none, 5 days or more later |

**Thresholds.** UNCONFIRMED. **Backtest.** None. The second signal is mostly a later look at the same source.

**Cannot see.** The cause. Rain, cloud, markets or a change in the data can all look like progress. A reef without heat stress is
not a reef that has recovered.

## mpa_fishing 2.0

**Opens a case** when Global Fishing Watch sees at least 50 hours of apparent fishing in 30 days inside a marine reserve, and at
least 1.5 times the most in the same days of the last three years. The reserve must be closed to commercial fishing by a law
that the watchlist cites (`watchlists/marine.json`).

**Second signal.** At least 50 hours again in the following 30 days. This is the same source, later.

| Threshold | Measurement |
| --- | --- |
| read the period 30 days after it ended | Recent totals grow for weeks: Galápagos five-fold, Aldabra two-fold, no change after 30 days (our daily readings; `src/watch/rules/mpaFishing.ts`). |
| 50 hours, 1.5 times | UNCONFIRMED |

**Backtest.** None.

**Cannot see.** Vessels that switch off their transponder, and most small boats. Fishing is inferred from movement, not seen.
Permits and exemptions are not checked. A flag is where a ship is registered, not who is responsible.
