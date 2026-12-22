# Would we have caught it? Backtest results

Generated 2026-12-22 23:32 UTC by `earthdeck backtest`. Each event below was replayed day by day through the production rules with the clock set to the past; no data from after each simulated day was used. How to read and re-run this: [README](../README.md).

- **Documented events (29):** 18 caught (opened and confirmed by a second signal), 1 opened but never confirmed, 8 missed, 2 could not be judged.
- **Controls and known non-events (15):** 14 stayed quiet, 1 opened a false candidate, 0 confirmed a false case, 0 could not be judged.
- **API requests needed** (distinct requests, i.e. what a run with an empty cache sends; a re-run answers them from the cache): firms 1270, wdpa 249, gfw 104, noaa-cpc 7, eonet 21, nsidc 1, osisaf 1, osm 16, gee 9, noaa-crw 179, noaa-oisst 11, open-meteo 935, noaa-psl 118.

Lag is in days, counted from the documented start of the event and from the day it was widely reported, to the simulated day our sweep acted (negative = before). “Opened” is a candidate; “confirmed” is what could have been published.

## Documented events

| Event | Rule(s) | Result | Opened | Confirmed | Opened: lag vs start / vs reported | Confirmed: lag vs start / vs reported | Second signal | API requests |
|---|---|---|---|---|---|---|---|---|
| Portugal 2017: the Pedrógão Grande fire (2017-06-13 … 2017-06-24) | extreme_fire@1.0 | caught | 2017-06-18 | 2017-06-18 | +1 / 0 | +1 / 0 | sensor: firms-modis | firms 12, gfw 1, osm 2, eonet 1 |
| Greece 2018: the Mati fire (2018-07-19 … 2018-07-29) | extreme_fire@1.0 | MISSED | – | – | – / – | – / – | – | firms 12 |
| California 2018: the Camp Fire (2018-11-04 … 2018-11-14) | extreme_fire@1.0 | caught | 2018-11-09 | 2018-11-09 | +1 / +1 | +1 / +1 | sensor: firms-viirs-snpp | firms 12, gfw 1, osm 2, eonet 1 |
| Amazon fires 2019: the "Day of Fire" at Novo Progresso and Jamanxim National Forest (2019-07-20 … 2019-08-25) | fires_in_protected@3.0 | caught | 2019-08-08 | 2019-08-08 | -2 / -13 | -2 / -13 | sensor: firms-viirs-snpp | firms 26, wdpa 15, gfw 1, noaa-cpc 1, eonet 1 |
| Australian Black Summer: the Gospers Mountain fire, Wollemi National Park (2019-10-20 … 2019-11-20) | fires_in_protected@3.0 | caught | 2019-11-07 | 2019-11-07 | +12 / -4 | +12 / -4 | sensor: firms-modis | firms 30, wdpa 8, gfw 1, eonet 1 |
| Pantanal fires 2020: Encontro das Águas State Park, the jaguar reserve at Porto Jofre (2020-08-10 … 2020-09-20) | fires_in_protected@3.0 | caught | 2020-08-29 | 2020-08-29 | – / -11 | – / -11 | sensor: firms-viirs-snpp | firms 27, wdpa 20, gfw 1, noaa-cpc 1, eonet 1 |
| Greece 2021: the fire in northern Evia (2021-07-30 … 2021-08-12) | extreme_fire@1.0 | caught | 2021-08-07 | 2021-08-07 | +4 / +3 | +4 / +3 | sensor: firms-viirs-snpp | firms 15, gfw 1, osm 2, eonet 1 |
| Colorado 2021: the Marshall Fire (2021-12-26 … 2022-01-04) | extreme_fire@1.0 | MISSED | – | – | – / – | – / – | – | firms 11 |
| Pakistan floods 2022: the rain over upper Sindh (2022-07-01 … 2022-09-12) | weather_extreme@2.0 | caught | 2022-07-06 | 2022-08-25 | +22 / -50 | +72 / 0 | provider: ecmwf-era5 | noaa-psl 118, noaa-cpc 1, eonet 2, open-meteo 32 |
| Pakistan floods 2022: the Indus at Sukkur Barrage (2022-08-01 … 2022-09-12) | indicator_threshold@2.0 | MISSED | – | – | – / – | – / – | – | open-meteo 903 |
| Permian Basin methane super-emitter seen by NASA EMIT, August 2022 (2022-08-10 … 2022-09-10) | methane_anomaly@1.0 | not run | – | – | – / – | – / – | – | – |
| Gas flaring at the Rumaila oil field, Basra (BBC investigation, September 2022) (2022-09-20 … 2022-09-30) | flaring@2.0 | not backtestable | – | – | – / – | – / – | – | firms 40 |
| Antarctic sea ice record low, February 2023 (2023-01-15 … 2023-02-28) | indicator_threshold@2.0 | caught | 2023-01-15 | 2023-01-15 | -29 / -30 | -29 / -30 | provider: osisaf-sea-ice-index-v3 | nsidc 1, noaa-cpc 1, eonet 1, osisaf 1 |
| Canada wildfires 2023: the Quebec outbreak at Lebel-sur-Quévillon (2023-05-25 … 2023-06-12) | fires_in_protected@3.0 | caught | 2023-06-03 | 2023-06-04 | +2 / -3 | +3 / -2 | sensor: firms-viirs-noaa21 | firms 32, wdpa 2, gfw 1, eonet 1 |
| Florida Keys marine heatwave and coral bleaching, summer 2023 (2023-06-01 … 2023-07-31) | indicator_threshold@2.0 | caught | 2023-07-17 | 2023-07-17 | +33 / -4 | +33 / -4 | sensor: noaa-oisst-v2.1 | eonet 1, noaa-crw 179, noaa-oisst 11 |
| Maui 2023: the Lahaina fire, under extreme_fire (2023-08-04 … 2023-08-16) | extreme_fire@1.0 | caught | 2023-08-09 | 2023-08-09 | +1 / 0 | +1 / 0 | revisit: firms-viirs-noaa20 | firms 28, gfw 1, osm 2, noaa-cpc 1, eonet 1 |
| Maui 2023: the Lahaina fire (2023-08-04 … 2023-08-16) | fires_in_protected@3.0 | MISSED | – | – | – / – | – / – | – | firms 15, wdpa 3 |
| Evros fire, Greece, August 2023: Dadia–Lefkimi–Soufli Forest National Park (2023-08-10 … 2023-09-05) | fires_in_protected@3.0 | caught | 2023-08-19 | 2023-08-19 | 0 / -3 | 0 / -3 | sensor: firms-modis | firms 26, wdpa 2, gfw 1, eonet 1 |
| British Columbia 2023: the McDougall Creek fire at West Kelowna (2023-08-11 … 2023-08-24) | extreme_fire@1.0 | caught | 2023-08-18 | 2023-08-18 | +3 / +1 | +3 / +1 | sensor: firms-viirs-noaa21 | firms 14, gfw 1, osm 2, eonet 1 |
| Chile 2024: the Valparaíso and Viña del Mar fires (2024-01-29 … 2024-02-09) | extreme_fire@1.0 | caught | 2024-02-03 | 2024-02-03 | +1 / 0 | +1 / 0 | sensor: firms-viirs-noaa21 | firms 12, gfw 1, osm 2, eonet 1 |
| Texas 2024: the Smokehouse Creek Fire (2024-02-22 … 2024-03-04) | extreme_fire@1.0 | MISSED | – | – | – / – | – / – | – | firms 13 |
| Jasper wildfire, July 2024: Jasper National Park and townsite (Alberta, Canada) (2024-07-15 … 2024-08-05) | fires_in_protected@3.0 | caught | 2024-07-23 | 2024-07-23 | +1 / 0 | +1 / 0 | sensor: firms-viirs-noaa21 | firms 15, wdpa 1, gfw 1, eonet 1 |
| São Félix do Xingu (PA, Brazil), 2024: the municipality with the most fire in Brazil (2024-08-03 … 2024-11-09) | forest_loss@2.0 | opened, never confirmed | 2024-09-14 | – | – / +12 | – / – | – | gfw 6, noaa-cpc 1, eonet 1, gee 5 |
| Bolivia's record fire year 2024: Velasco province, Santa Cruz (2024-08-03 … 2024-11-09) | forest_loss@2.0 | caught | 2024-09-28 | 2024-10-12 | – / -2 | – / +12 | revisit: sentinel-2-l2a | gfw 7, eonet 1, gee 2 |
| Los Angeles 2025: the Eaton Fire (2025-01-03 … 2025-01-14) | extreme_fire@1.0 | MISSED | – | – | – / – | – / – | – | firms 14, gfw 1 |
| Los Angeles 2025: the Palisades Fire (2025-01-03 … 2025-01-14) | extreme_fire@1.0 | caught | 2025-01-08 | 2025-01-08 | +1 / +1 | +1 / +1 | sensor: firms-viirs-noaa21 | firms 12, gfw 1, osm 2, eonet 1 |
| Los Angeles 2025, the Palisades Fire, both fire rules: one fire, one case (2025-01-03 … 2025-01-14) | fires_in_protected@3.0, extreme_fire@1.0 | caught | 2025-01-08 | 2025-01-08 | +1 / +1 | +1 / +1 | sensor: firms-viirs-noaa21 | firms 19, wdpa 7, gfw 2, osm 2, noaa-cpc 1, eonet 1 |
| South Korea 2025: the Uiseong and Andong fires (2025-03-18 … 2025-03-30) | extreme_fire@1.0 | MISSED | – | – | – / – | – / – | – | firms 14 |
| Deforestation at São Félix do Xingu, dry season 2025 (2025-07-01 … 2025-09-30) | forest_loss@2.0 | MISSED | – | – | – / – | – / – | – | gfw 14 |

## Controls and known non-events (nothing should be confirmed)

| Place and period | Rule(s) | Result | First false case | Confirmed | Second signal | API requests |
|---|---|---|---|---|---|---|
| Lava, Kīlauea lower East Rift Zone (Hawaii, USA), May and June 2018 (2018-05-20 … 2018-06-10) | extreme_fire@1.0 | quiet (correct) | – | – | – | firms 23 |
| Control: intact forest core AFR_198_1 (Central Africa), forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@2.0 | quiet (correct) | – | – | – | gfw 14 |
| Control: intact forest core SEA_37 (New Guinea), forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@2.0 | false candidate | 2026-10-03 | – | – | gfw 15, eonet 1, gee 2 |
| Control: Jaú National Park core, fires, one year (2025-11-01 … 2026-10-31) | fires_in_protected@3.0 | quiet (correct) | – | – | – | firms 366 |
| Control: Jaú National Park core, forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@2.0 | quiet (correct) | – | – | – | gfw 14 |
| Control: Salonga National Park core, forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@2.0 | quiet (correct) | – | – | – | gfw 14 |
| Steelworks, Gwangyang (South Korea), January 2026 (2026-01-10 … 2026-01-31) | extreme_fire@1.0 | quiet (correct) | – | – | – | firms 23 |
| Early dry season burning, Arnhem Land (NT, Australia), 2026 (2026-05-15 … 2026-06-15) | extreme_fire@1.0 | quiet (correct) | – | – | – | firms 33 |
| Seasonal burning, Kafue National Park (Zambia), dry season 2026 (2026-06-01 … 2026-09-15) | fires_in_protected@3.0 | quiet (correct) | – | – | – | firms 108, wdpa 81, gfw 1 |
| Dry season burning, north-east Angola, 2026 (2026-06-20 … 2026-07-20) | extreme_fire@1.0 | quiet (correct) | – | – | – | firms 32 |
| Seasonal burning, Kakadu National Park (NT, Australia), dry season 2026 (2026-07-01 … 2026-10-15) | fires_in_protected@3.0 | quiet (correct) | – | – | – | firms 108, wdpa 40, gfw 1 |
| Seasonal burning, Niassa Special Reserve (Mozambique), dry season 2026 (2026-07-15 … 2026-10-31) | fires_in_protected@3.0 | quiet (correct) | – | – | – | firms 110, wdpa 69, gfw 1 |
| Gas flaring, Rumaila and Zubair (Basra, Iraq), August 2026 (2026-08-01 … 2026-08-21) | extreme_fire@1.0 | quiet (correct) | – | – | – | firms 22 |
| Not a park fire: dry-season burning in the Kilombero Valley read as fires in Selous (2026-09-15 … 2026-10-05) | fires_in_protected@3.0 | quiet (correct) | – | – | – | firms 23, wdpa 1, gfw 1 |
| Rice stubble burning, Punjab (India), autumn 2026 (2026-10-28 … 2026-11-18) | extreme_fire@1.0 | quiet (correct) | – | – | – | firms 23 |

## Per event

### Portugal 2017: the Pedrógão Grande fire

`pedrogao-grande-fire-2017` · Pedrógão Grande, Castanheira de Pera and Figueiró dos Vinhos (Leiria, Portugal) · box [-8.45,39.8,-8,40.1] · replayed 2017-06-13 … 2017-06-24 every 24 h (6 of 12 sweeps; stopped: every expected rule confirmed).

A fire broke out at Escalos Fundeiros, Pedrógão Grande, in the early afternoon of 17 June 2017 and spread through eucalyptus and pine plantations and villages. 66 people died, 47 of them on one road; 261 permanent homes were hit.

- Documented start: 2017-06-17; widely reported: 2017-06-18.
- How to read it: Before NOAA-20 (launched November 2017): the rule runs on VIIRS on Suomi NPP here, with MODIS as the other satellite. The record of earlier years is then counted by the same satellite as the trigger, and holds five years (2012 to 2016), the fewest the rule accepts.
- Expected: detect. Result: **caught**.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 6 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Figueiró dos Vinhos, Leiria (Portugal): 153 strong detections” — opened 2017-06-18, data dated 2017-06-18, confirmed 2017-06-18.
  - Second signal (sensor, firms-modis): 40 detections of any strength by MODIS on Terra and Aqua, 2017-06-18, each within 5 km of a first detection made at least 6 hours earlier or later (median 3.5 km, farthest 4.9 km; closest in time 9.1 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2017-06-13
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: MODIS_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Sources: [As primeiras 56 horas do incêndio em Pedrógão Grande, minuto a minuto](https://observador.pt/especiais/as-primeiras-56-horas-do-incendio-em-pedrogao-grande-minuto-a-minuto/) (Observador) — Outbreak at about 14:00 on 17 June 2017, firefighters called at 14:43; at 23:45 the government confirmed the first 19 deaths (onset).; [Incêndio em Pedrógão Grande há um ano matou 66 pessoas, feriu 253 e atingiu 261 habitações](https://observador.pt/2018/06/14/incendio-em-pedrogao-grande-ha-um-ano-matou-66-pessoas-feriu-253-e-atingiu-261-habitacoes/) (Observador) — 66 dead, 253 injured, 261 permanent homes hit.; [Forest fires kill 61 people in Portugal](https://www.pbs.org/newshour/world/forest-fires-kill-61-people-portugal) (PBS NewsHour / Associated Press) — Reported worldwide on 18 June 2017 with at least 61 dead (date widely reported)..
- API requests: firms 12, gfw 1, osm 2, eonet 1.

### Greece 2018: the Mati fire

`mati-attica-fire-2018` · Mati, Neos Voutzas and Rafina (East Attica, Greece) · box [23.85,37.95,24.1,38.15] · replayed 2018-07-19 … 2018-07-29 every 24 h (11 of 11 sweeps).

A fire that broke out on Mount Penteli at 16:41 EEST on 23 July 2018 was driven by gale-force wind to the coast at Mati within about two hours. 102 people had died by the first anniversary; more than 1,650 homes burned on 1,431 hectares.

- Documented start: 2018-07-23; widely reported: 2018-07-24.
- How to read it: A known blind spot, kept in the record: the fire did its damage in two hours of daylight and evening. At the night overpasses of 23 and 24 July NOAA-20 recorded 46 and 24 detections here, none of 20 MW or more.
- Expected: detect. Result: **MISSED**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 11 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2018-07-19
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Fire Globe: Attica Region, Greece, July 2018](https://www.iawfonline.org/article/fire-globe-attica-region-greece-july-2018/) (International Association of Wildland Fire) — Erupted on Mount Penteli at 16:41 on 23 July 2018; 1,431 hectares; more than 1,650 homes burned (onset).; [Greece wildfires: Scores killed near Athens, officials say](https://www.aljazeera.com/news/2018/7/24/greece-wildfires-scores-killed-near-athens-officials-say) (Al Jazeera) — Reported on 24 July 2018 with at least 74 dead, Mati hardest hit (date widely reported).; ['Swimming with dead bodies': A year on, Greeks haunted by inferno](https://www.aljazeera.com/gallery/2019/7/23/swimming-with-dead-bodies-a-year-on-greeks-haunted-by-inferno) (Al Jazeera) — The fire engulfed Mati on 23 July 2018; 102 deaths..
- API requests: firms 12.

### California 2018: the Camp Fire

`camp-fire-paradise-2018` · Paradise, Magalia and Concow (Butte County, California, USA) · box [-121.75,39.65,-121.4,39.9] · replayed 2018-11-04 … 2018-11-14 every 24 h (6 of 11 sweeps; stopped: every expected rule confirmed).

The Camp Fire started at about 06:20 PST on 8 November 2018 near Pulga, Butte County, and burned through Concow, Paradise and Magalia that day. 85 people died and 18,804 structures were destroyed; 153,336 acres burned.

- Documented start: 2018-11-08; widely reported: 2018-11-08.
- How to read it: A town in conifer foothills, mostly outside protected land. The fire began after the night overpass of 8 November (NOAA-20 passes at about 01:30 local time), so the first night pass to see it is that of 9 November, about 10:00 UTC.
- Expected: detect. Result: **caught**.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 6 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Magalia, Butte County, California (United States): 252 strong detections” — opened 2018-11-09, data dated 2018-11-09, confirmed 2018-11-09.
  - Second signal (sensor, firms-viirs-snpp): 863 detections of any strength by VIIRS on Suomi NPP, 2018-11-08 to 2018-11-09, each within 5 km of a first detection made at least 6 hours earlier or later (median 1.9 km, farthest 5 km; closest in time 10.6 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2018-11-04
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Sources: [A Case Study of the Camp Fire – Fire Progression Timeline (Technical Note 2135)](https://nvlpubs.nist.gov/nistpubs/TechnicalNotes/NIST.TN.2135.pdf) (National Institute of Standards and Technology) — Started at approximately 06:20 on the morning of 8 November 2018; 153,336 acres, 18,804 structures destroyed, 85 civilian deaths; evacuation orders that morning (onset, date widely reported).; [Camp Fire](https://www.fire.ca.gov/incidents/2018/11/8/camp-fire) (CAL FIRE) — Start 8 November 2018, 6:33 AM; 153,336 acres; 85 deaths; 18,804 structures destroyed.; [New Timeline of Deadliest California Wildfire Could Guide Lifesaving Research and Action](https://www.nist.gov/news-events/news/2021/02/new-timeline-deadliest-california-wildfire-could-guide-lifesaving-research) (National Institute of Standards and Technology) — 85 deaths and more than 18,000 buildings destroyed..
- API requests: firms 12, gfw 1, osm 2, eonet 1.

### Amazon fires 2019: the "Day of Fire" at Novo Progresso and Jamanxim National Forest

`amazon-fires-2019-dia-do-fogo` · Jamanxim National Forest / BR-163 at Novo Progresso (PA, Brazil) · box [-56,-7.6,-55.2,-6.8] · replayed 2019-07-20 … 2019-08-25 every 24 h (20 of 37 sweeps; stopped: every expected rule confirmed).

On 10 and 11 August 2019 fire detections along the BR-163 in south-west Pará jumped: INPE counted 124 fires in the municipality of Novo Progresso on the 10th and 203 on the 11th, after ranchers and land-grabbers had agreed on a 'Dia do Fogo'. Jamanxim National Forest, west of the road, was among the most burned protected areas of 2019. Ten days later smoke darkened São Paulo and the fires became a world story.

- Documented start: 2019-08-10; widely reported: 2019-08-21.
- How to read it: The box is drawn by hand around the forest west of the BR-163 at Novo Progresso; it is not the legal boundary. The window opens three weeks before the Day of Fire on purpose: if the rule fires on ordinary dry-season burning first, the report shows a negative lag.
- Expected: detect. Result: **caught**.
- `fires_in_protected@3.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 20 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Floresta Nacional Do Jamanxim: 83 hot detections” — opened 2019-08-08, data dated 2019-08-08, confirmed 2019-08-08.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 19.78 here, 20.532 around, ratio 0.96.
  - Second signal (sensor, firms-viirs-snpp): 28 detections of 20 MW or more by VIIRS on Suomi NPP, 2019-08-04 to 2019-08-08, inside Floresta Nacional Do Jamanxim, each within 5 km of a first detection made at least 6 hours earlier or later (median 1 km, farthest 5 km; closest in time 22.8 h).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: ['Dia do fogo' em 2019 gerou poucas multas ambientais](https://diariodonordeste.verdesmares.com.br/ultima-hora/pais/dia-do-fogo-em-2019-gerou-poucas-multas-ambientais-1.2975830) (Diário do Nordeste) — INPE counts for Novo Progresso: 124 fires on 10 August 2019, 203 on the 11th (onset).; [Amazônia: semanas depois de 'dia do fogo', floresta ainda queima no Pará](https://www.nationalgeographicbrasil.com/meio-ambiente/2019/08/amazonia-floresta-dia-do-fogo-para-novo-progresso-ibama-queimadas-incendio) (National Geographic Brasil) — Jamanxim National Forest (Novo Progresso) among the protected areas most affected by the 2019 fires.; [Amazon rainforest fires leave São Paulo in the dark](https://news.mongabay.com/2019/08/amazon-rainforest-fires-leave-sao-paulo-in-the-dark/) (Mongabay) — Smoke darkened São Paulo on the afternoon of 19 August 2019 and drew worldwide attention.; [Tens Of Thousands Of Fires Ravage Brazilian Amazon, Where Deforestation Has Spiked](https://www.npr.org/2019/08/21/753140642/tens-of-thousands-of-fires-ravage-brazilian-amazon-where-deforestation-has-spike) (NPR) — Major international coverage on 21 August 2019 (date widely reported)..
- API requests: firms 26, wdpa 15, gfw 1, noaa-cpc 1, eonet 1.

### Australian Black Summer: the Gospers Mountain fire, Wollemi National Park

`black-summer-2019-gospers-mountain` · Gospers Mountain, Wollemi National Park (NSW, Australia) · box [150.1,-33.4,150.9,-32.8] · replayed 2019-10-20 … 2019-11-20 every 24 h (19 of 32 sweeps; stopped: every expected rule confirmed).

Lightning lit a fire in remote Wollemi National Park north-west of Sydney on 26 October 2019. It burned for about 15 weeks and more than 500,000 hectares, the largest forest fire from a single ignition recorded in Australia. New South Wales declared a state of emergency on 11 November 2019; on 6 December the fire merged with others into what the press called a 'mega fire'.

- Documented start: 2019-10-26; widely reported: 2019-11-11.
- How to read it: 'Widely reported' is the state-wide emergency declaration, not a story about this one fire; the fire itself made international headlines on 6 December.
- Expected: detect. Result: **caught**.
- `fires_in_protected@3.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 19 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Wollemi: 215 hot detections” — opened 2019-11-07, data dated 2019-11-07, confirmed 2019-11-07.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 85.78 here, 0 around.
  - Second signal (sensor, firms-modis): 57 detections of 20 MW or more by MODIS on Terra and Aqua, 2019-11-06 to 2019-11-07, inside Wollemi, each within 5 km of a first detection made at least 6 hours earlier or later (median 0.8 km, farthest 4.7 km; closest in time 8.2 h).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: MODIS_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [2019/20 NSW Bushfires Coronial Inquiry, Volume 1](https://coroners.nsw.gov.au/documents/reports/bushfires/2019-20-NSW-Bushfires-Coronial-Inquiry-Vol1.pdf) (Coroners Court of New South Wales) — Ignition by lightning in Wollemi National Park on 26 October 2019 (onset); the chapter on the Gospers Mountain fire.; [Bushfire caused by RFS backburn, coroner finds](https://www.bluemountainsgazette.com.au/story/8581107/bushfire-caused-by-rfs-backburn-coroner-finds/) (Blue Mountains Gazette) — The fire began on 26 October 2019 in Wollemi National Park and burnt about 512,600 hectares over 15 weeks.; [NSW Annual Air Quality Statement 2019: bushfires](https://www.environment.nsw.gov.au/topics/air/nsw-air-quality-statements/annual-air-quality-statement-2019/focus-areas/bushfires-2019-air) (NSW Department of Planning and Environment) — State of emergency declared on 11 November 2019 (date widely reported).; [Australia bushfires combine to form 'mega fire' north of Sydney](https://www.aljazeera.com/news/2019/12/06/australia-bushfires-combine-to-form-mega-fire-north-of-sydney/) (Al Jazeera) — International coverage of the merged fire on 6 December 2019..
- API requests: firms 30, wdpa 8, gfw 1, eonet 1.

### Pantanal fires 2020: Encontro das Águas State Park, the jaguar reserve at Porto Jofre

`pantanal-encontro-das-aguas-2020` · Encontro das Águas State Park, Pantanal (MT, Brazil) · box [-57.3,-17.5,-56.5,-16.8] · replayed 2020-08-10 … 2020-09-20 every 24 h (20 of 42 sweeps; stopped: every expected rule confirmed).

In the 2020 drought the Pantanal had its worst fire season on record. Fire that had been burning around Encontro das Águas State Park in Mato Grosso, known for the densest jaguar population in the world, crossed the rivers into the park at the end of August. On 9 September the Associated Press reported that the flames had been 'wreaking destruction for over a week' inside it; by mid-October more than 85 % of the park had burned.

- Documented start: none (No source found gives the day the fire entered the park. The Associated Press wrote on 9 September 2020 that it had been burning inside 'for over a week', so about the end of August.); widely reported: 2020-09-09.
- How to read it: The box is drawn by hand around the park. The Pantanal burns in most dry seasons: in the eight years before 2020 the most strong detections inside this boundary within two days was 54 (2013; Suomi NPP record). The question is whether the rule waits for the fire that is out of the ordinary and still opens before the world noticed.
- Expected: detect. Result: **caught**.
- `fires_in_protected@3.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 20 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Parque Estadual Encontro Das Águas: 81 hot detections” — opened 2020-08-29, data dated 2020-08-29, confirmed 2020-08-29.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 83.808 here, 27.839 around, ratio 3.01.
  - Second signal (sensor, firms-viirs-snpp): 85 detections of 20 MW or more by VIIRS on Suomi NPP, 2020-08-25 to 2020-08-29, inside Parque Estadual Encontro Das Águas, each within 5 km of a first detection made at least 6 hours earlier or later (median 1.2 km, farthest 3.5 km; closest in time 11.7 h).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Wildfires sweep into Brazil park harboring jaguars](https://phys.org/news/2020-09-brazil-wetland-threaten-jaguar-reserve.html) (Associated Press, via Phys.org) — Published 9 September 2020: the park (more than 1,000 km²) had been surrounded by fire, then 'the flames advanced and have been wreaking destruction for over a week'.; [Jaguar haven in Brazil's Pantanal burns amid 'new normal' of wildfires](https://news.mongabay.com/2023/10/jaguar-haven-in-brazils-pantanal-burns-amid-new-normal-of-wildfires/) (Mongabay) — 'More than 85% of Encontro das Águas State Park was burned that year' (2020), citing the New York Times of 13 October 2020..
- API requests: firms 27, wdpa 20, gfw 1, noaa-cpc 1, eonet 1.

### Greece 2021: the fire in northern Evia

`evia-fire-2021` · Northern Evia: Limni, Rovies, Istiaia and Pefki (Greece) · box [23,38.72,23.55,39.08] · replayed 2021-07-30 … 2021-08-12 every 24 h (9 of 14 sweeps; stopped: every expected rule confirmed).

From the afternoon of 3 August 2021 a wildfire burned across the north of the island of Evia for more than a week. About 50,000 hectares burned, hundreds of homes were reported destroyed, and ferries took about 2,000 people off the island's beaches.

- Documented start: 2021-08-03; widely reported: 2021-08-04.
- How to read it: Mediterranean pine forest with villages and small towns along the coast. The box is drawn around the north of the island by hand. Whether parts of the burned forest lie inside Natura 2000 sites was not checked.
- Expected: detect. Result: **caught**.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 9 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Límni, Euboea Regional Unit, Central Greece (Greece): 138 strong detections” — opened 2021-08-07, data dated 2021-08-07, confirmed 2021-08-07.
  - Second signal (sensor, firms-viirs-snpp): 360 detections of any strength by VIIRS on Suomi NPP, 2021-08-05 to 2021-08-07, each within 5 km of a first detection made at least 6 hours earlier or later (median 2.7 km, farthest 5 km; closest in time 10.5 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2021-07-30
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Sources: [EMSR527 – Wildfires in Greece](https://mapping.emergency.copernicus.eu/activations/EMSR527/) (Copernicus Emergency Management Service) — Activated 4 August 2021, 08:22: "From Tuesday afternoon wildfires are raging the island of Evia and the north sector of Attica region"; Evia and Rovies among the mapped areas (onset 3 August, date widely reported).; [Fire Consumes Large Swaths of Greece](https://science.nasa.gov/earth/earth-observatory/fire-consumes-large-swaths-of-greece-148682) (NASA Earth Observatory) — Published 12 August 2021: an estimated 50,000 hectares burned on Evia; hundreds of homes reported destroyed.; [2021 Greece wildfires](https://en.wikipedia.org/wiki/2021_Greece_wildfires) (Wikipedia) — Over 50,000 hectares burnt in northern Euboea alone; ferries evacuated about 2,000 people..
- API requests: firms 15, gfw 1, osm 2, eonet 1.

### Colorado 2021: the Marshall Fire

`marshall-fire-2021` · Superior and Louisville (Boulder County, Colorado, USA) · box [-105.3,39.88,-105.05,40.03] · replayed 2021-12-26 … 2022-01-04 every 24 h (10 of 10 sweeps).

A wind-driven grass fire started shortly after 11:00 MST on 30 December 2021 in Boulder County and burned into Superior and Louisville that afternoon. Two people died and 1,084 homes were destroyed; 6,080 acres burned.

- Documented start: 2021-12-30; widely reported: 2021-12-30.
- How to read it: A known blind spot, kept in the record: a grass fire that ran through two towns in an afternoon and was nearly out by night, with snow the next day. At the night overpass of 31 December NOAA-20 recorded 28 detections here, none of 20 MW or more.
- Expected: detect. Result: **MISSED**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 10 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2021-12-26
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Marshall Fire, December 30, 2021](https://www.weather.gov/bou/MarshallFire20211230) (US National Weather Service, Boulder) — Started shortly after 11 am on 30 December 2021; 1,084 homes and seven commercial structures destroyed (onset).; [Marshall Fire burns hundreds of homes, forces thousands to evacuate in Boulder County](https://www.kunc.org/news/2021-12-30/marshall-fire-burns-hundreds-of-homes-forces-thousands-to-evacuate-in-boulder-county) (KUNC) — State of emergency at about 3:30 p.m. on 30 December 2021; Superior and Louisville evacuated (date widely reported).; [Marshall Fire was two fires, investigation finds](https://www.cbsnews.com/colorado/news/boulder-county-marshall-fire-two-fires-xcel-energy) (CBS Colorado) — Two deaths, 6,080 acres, more than 1,000 homes..
- API requests: firms 11.

### Pakistan floods 2022: the rain over upper Sindh

`pakistan-sindh-rain-2022` · Sukkur and Larkana (Sindh, Pakistan) · box [68.6,27.43,69.1,27.93] · replayed 2022-07-01 … 2022-09-12 every 24 h (56 of 74 sweeps; stopped: every expected rule confirmed).

Monsoon flooding in Pakistan began in mid-June 2022, affected about 33 million people and killed more than 1,700. A state of emergency was declared on 25 August. Sindh had its wettest August on record, with seven to eight times the usual rain.

- Documented start: 2022-06-14; widely reported: 2022-08-25.
- How to read it: Added after the river test missed the same disaster. The rain line is set the way the live watchlist sets it for each city: the wettest day of a typical year at this grid cell (median of 2012 to 2021, 34 mm). A case also needs a day wetter than every same-season day of the last ten years, and ERA5 has to show the rain too. The onset is the start of the national flood season. ERA5 is published about six days late, so a confirmation cannot come sooner than that. Reading the result: the case of 6 July is an earlier wet day that ERA5 did not confirm, and it expired. The confirmed case opened on 19 August, six days before the emergency.
- Expected: detect. Result: **caught**.
- `weather_extreme@2.0`: status confirmed; 2 case(s) opened, 1 confirmed, 1 expired; ran in 56 sweep(s), failed in 0, skipped in 0.
  - First case: “Extreme rain in Sukkur and Larkana (Sindh, Pakistan): 86.2 mm in one day” — opened 2022-07-06, data dated 2022-07-05, confirmed 2022-08-25.
  - Second signal (provider, ecmwf-era5): ERA5 (0.25° reanalysis) has 106.3 mm on 2022-08-19, in the top 2% of its own same-season days over 10 years (line 17.5 mm).
- Caveat — cpc-precip: the archive holds today's file; gauge reports that arrived late are included.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — era5-precip: past days are the final ERA5, not the preliminary one published about six days after each date.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [2022 Pakistan floods](https://en.wikipedia.org/wiki/2022_Pakistan_floods) (Wikipedia) — Floods from 14–15 June 2022 (onset); state of emergency declared 25 August 2022 (date widely reported); 33 million affected, 1,739 deaths.; [Pakistan declares emergency as millions affected by floods](https://mb.com.ph/2022/08/27/pakistan-declares-emergency-as-millions-affected-by-floods) (Agence France-Presse via Manila Bulletin) — Wire coverage of the emergency, 26–27 August 2022.; [Climate change likely increased extreme monsoon rainfall, flooding highly vulnerable communities in Pakistan](https://www.worldweatherattribution.org/climate-change-likely-increased-extreme-monsoon-rain) (World Weather Attribution) — Sindh and Balochistan had their wettest August on record; Sindh had 7 to 8 times its usual monthly rain..
- API requests: noaa-psl 118, noaa-cpc 1, eonet 2, open-meteo 32.

### Pakistan floods 2022: the Indus at Sukkur Barrage

`pakistan-indus-flood-2022` · Indus at Sukkur Barrage (Sindh, Pakistan) · box [68.6,27.43,69.1,27.93] · replayed 2022-08-01 … 2022-09-12 every 24 h (43 of 43 sweeps).

Monsoon flooding in Pakistan began in mid-June 2022, affected about 33 million people and killed more than 1,700. A state of emergency was declared on 25 August. On the Indus the flood wave passed Sukkur Barrage in the last days of August with every gate open.

- Documented start: 2022-06-14; widely reported: 2022-08-25.
- How to read it: Same test as the river points on the live watchlist: flow above every day of the same season in 20 earlier years, confirmed by a recorded flood nearby (there is no open gauge here). The river itself was not at a record: the peak measured at Sukkur, 579,753 cusecs, was about half of the 1.13 million cusecs of August 2010, and in the GloFAS model six of the 20 earlier years carried more water at the same time of year. What was at a record was the rain: Sindh and Balochistan had their wettest August on record. pakistan-sindh-rain-2022 replays that. The onset is the start of the national flood season; the lag against 'widely reported' is the one to read. The window starts on 1 August to stay inside the free flood API's limits.
- Expected: detect. Result: **MISSED**.
- `indicator_threshold@2.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 43 sweep(s), failed in 0, skipped in 0.
- Caveat — glofas-discharge: past days are the consolidated GloFAS reanalysis, not the forecast issued on the day.
- Sources: [Flooded Sindh awaits another deluge from north](https://www.dawn.com/news/1707315) (Dawn) — 29 August 2022: Sukkur Barrage with all gates open for the flood; the government has declared an emergency.; [2022 Pakistan floods](https://en.wikipedia.org/wiki/2022_Pakistan_floods) (Wikipedia) — Floods from 14–15 June 2022 (onset); state of emergency declared 25 August 2022 (date widely reported); 33 million affected, 1,739 deaths.; [Pakistan declares emergency as millions affected by floods](https://mb.com.ph/2022/08/27/pakistan-declares-emergency-as-millions-affected-by-floods) (Agence France-Presse via Manila Bulletin) — Wire coverage of the emergency, 26–27 August 2022.; [Kotri Barrage to pass peak of high flood today](https://www.dawn.com/news/1708050) (Dawn) — Measured flow: Sukkur Barrage passed its flood peak of 579,753 cusecs (16,400 m³/s) on 25 August 2022..
- API requests: open-meteo 903.

### Permian Basin methane super-emitter seen by NASA EMIT, August 2022

`permian-methane-emit-2022` · Permian Basin — Delaware sub-basin (TX/NM, USA) · box [-104.2,31.4,-103.2,32.4] · replayed 2022-08-10 … 2022-09-10 every 24 h (32 of 32 sweeps).

NASA's EMIT instrument on the International Space Station recorded a methane plume about 3 km long south-east of Carlsbad, New Mexico, in the Permian Basin, in August 2022. NASA estimated about 18,300 kg of methane per hour and published it on 25 October 2022.

- Documented start: none (NASA gives the month (August 2022), not the day, and Permian super-emitters recur; no onset day is documented.); widely reported: 2022-10-25.
- How to read it: methane_anomaly reads Sentinel-5P through Copernicus. Sentinel-5P sees basin-wide column enhancements at ~7 km; a single 3 km plume may be below what it can show, so a miss here would not be surprising.
- Expected: detect. Result: **not run**.
- `methane_anomaly@1.0`: status not run; 0 case(s) opened, 0 confirmed, 0 expired; ran in 0 sweep(s), failed in 0, skipped in 32.
  - Skipped in 32 sweep(s): quota:cdse
- Sources: [Methane 'Super-Emitters' Mapped by NASA's New Earth Space Mission](https://www.jpl.nasa.gov/news/methane-super-emitters-mapped-by-nasas-new-earth-space-mission/) (NASA Jet Propulsion Laboratory) — Published 25 October 2022: plume about 2 miles long south-east of Carlsbad, about 18,300 kg per hour (date widely reported).; [EMIT Spots Methane Hotspots (PIA25592)](https://science.nasa.gov/photojournal/emit-spots-methane-hotspots) (NASA Science Photojournal) — The data were collected by EMIT in August 2022..
- API requests: –.

### Gas flaring at the Rumaila oil field, Basra (BBC investigation, September 2022)

`rumaila-flaring-2022` · Rumaila field (Basra, Iraq) · box [47,30.2,47.6,30.8] · replayed 2022-09-20 … 2022-09-30 every 24 h (11 of 11 sweeps).

Rumaila, Iraq's largest oil field, flares more gas than any other oil site in the world according to satellite data. On 30 September 2022 a BBC News Arabic investigation ('Under Poisoned Skies') reported flares within two miles of homes, measured benzene in nearby communities and described high childhood leukaemia rates in North Rumaila. The flaring is continuous and years old.

- Documented start: none (Flaring at Rumaila is chronic: there is no start date. The question is whether the rule sees it at all in the days before the investigation was published.); widely reported: 2022-09-30.
- How to read it: With no onset, the lag against 'widely reported' only reflects where the window starts; read it as 'visible on any day'. flaring 2.0 needs the whole flare registry (annual summaries 2023 and 2024, site catalogue 2012–2025, published 2026-10-01) to call a source known or new, so no date before that can be replayed without reading the future.
- Expected: detect. Result: **not backtestable**.
- `flaring@2.0`: status not backtestable; 0 case(s) opened, 0 confirmed, 0 expired; ran in 0 sweep(s), failed in 11, skipped in 0.
  - Failed in 1 sweep(s): flaring: flare registry unavailable (not backtestable: eog-flare-registry — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2022-09-20): 16 persistent cluster(s) not judged
  - Failed in 1 sweep(s): flaring: flare registry unavailable (not backtestable: eog-flare-registry — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2022-09-21): 17 persistent cluster(s) not judged
  - Failed in 1 sweep(s): flaring: flare registry unavailable (not backtestable: eog-flare-registry — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2022-09-22): 16 persistent cluster(s) not judged
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2022-09-20
- Caveat — firms: no VIIRS_NOAA21 data is served for 2022-08 (sensor not flying yet, or outside the archive); the query returned nothing for it.
- Caveat — firms: no VIIRS_NOAA21 data is served for 2022-09 (sensor not flying yet, or outside the archive); the query returned nothing for it.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Sources: [BP in oil field where 'cancer is rife'](https://www.the-star.co.ke/news/world/2022-09-30-bp-in-oil-field-where-cancer-is-rife/) (The Star (Kenya), reprinting BBC News) — Published 30 September 2022: Rumaila flares more gas than any other oil site; flares less than two miles from towns (date widely reported).; [How a BBC investigation exposed the impact of gas flaring on Iraqi communities](https://gijn.org/stories/how-a-bbc-investigation-exposed-the-impact-of-gas-flaring-on-iraqi-communities/) (Global Investigative Journalism Network) — The investigation's methods: air monitoring near four fields including Rumaila, and the leaked health ministry report.; [Big Oil in Iraq](https://projects.unearthed.greenpeace.org/big-oil-iraq/) (Unearthed (Greenpeace UK)) — Flaring at Rumaila and the companies' unreported emissions..
- API requests: firms 40.

### Antarctic sea ice record low, February 2023

`antarctic-sea-ice-record-2023` · Antarctic sea ice · box [-180,-90,180,-50] · replayed 2023-01-15 … 2023-02-28 every 24 h (1 of 45 sweeps; stopped: every expected rule confirmed).

On 13 February 2023 Antarctic sea-ice extent fell to 1.91 million km², below the previous satellite-era record low of 1.92 million km² set on 25 February 2022. It reached its minimum of 1.79 million km² on 21 February 2023.

- Documented start: 2023-02-13; widely reported: 2023-02-14.
- How to read it: The rule's test is 'the lowest extent on record for this day of the year, by 0.2 million km² or more', confirmed by a second centre's own series. That is not the same as the lowest extent of any day, which is the record reported on 14 February. Extent was at a record low for the date weeks earlier, so a negative lag is expected; the window opens on 15 January, so an earlier first day would not show.
- Expected: detect. Result: **caught**.
- `indicator_threshold@2.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 1 sweep(s), failed in 0, skipped in 0.
  - First case: “Antarctic sea ice is at a record low for the date — 3.50 M km², 0.53 M km² under the old record” — opened 2023-01-15, data dated 2023-01-14, confirmed 2023-01-15.
  - Second signal (provider, osisaf-sea-ice-index-v3): EUMETSAT OSI SAF, processed separately from NSIDC, also has a record low for the date: 4.001 M km² against 4.299 in 2019, the lowest of 43 earlier years in its own record.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nsidc-sea-ice: the file holds today's (final, reprocessed) extents; the near-real-time value published on the day can differ in the second decimal.
- Caveat — osisaf-sea-ice: the file holds today's reprocessed extents, not the first value published.
- Sources: [Antarctic sea ice extent sets a new record low](https://nsidc.org/sea-ice-today/analyses/antarctic-sea-ice-extent-sets-new-record-low) (National Snow and Ice Data Center) — Published 14 February 2023: extent fell to 1.91 million km² on 13 February, below the 2022 record (onset and date widely reported).; [Antarctic Sea Ice Reaches Another Record Low](https://science.nasa.gov/earth/earth-observatory/antarctic-sea-ice-reaches-another-record-low-151093/) (NASA Earth Observatory) — Minimum of 1.79 million km² on 21 February 2023..
- API requests: nsidc 1, noaa-cpc 1, eonet 1, osisaf 1.

### Canada wildfires 2023: the Quebec outbreak at Lebel-sur-Quévillon

`canada-wildfires-2023-quebec` · Forest around Lebel-sur-Quévillon (Quebec, Canada) · box [-77.8,48.8,-76.4,49.6] · replayed 2023-05-25 … 2023-06-12 every 24 h (11 of 19 sweeps; stopped: every expected rule confirmed).

At the beginning of June 2023 scores of new fires, many lit by lightning, broke out across Quebec; more than 150 were active by 5 June. About 2,000 residents of Lebel-sur-Quévillon were ordered out on the evening of Friday 2 June. Smoke from these fires reached New York on 6 and 7 June, where air quality was the worst of any large city in the world.

- Documented start: 2023-06-01; widely reported: 2023-06-06.
- How to read it: A plain box around the town, not drawn for a protected area: fires_in_protected 2.0 can only open a case here through whichever designated area in the box holds the detections. The onset is NASA's 'beginning of June'; 2 June is inferred from 'Friday evening' in the CTV report.
- Expected: detect. Result: **caught**.
- `fires_in_protected@3.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 11 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Proposed marais du lac Parent Biodiversity Reserve: 8 hot detections” — opened 2023-06-03, data dated 2023-06-03, confirmed 2023-06-04.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 128.205 here, 21.333 around, ratio 6.01.
  - Second signal (sensor, firms-viirs-noaa21): 4 detections of 20 MW or more by VIIRS on NOAA-21, 2023-06-04, inside Proposed marais du lac Parent Biodiversity Reserve, each within 5 km of a first detection made at least 6 hours earlier or later (median 1.3 km, farthest 1.6 km; closest in time 24.1 h).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: MODIS_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Fires Burn Across Quebec](https://science.nasa.gov/earth/earth-observatory/fires-burn-across-quebec-151430/) (NASA Earth Observatory) — Scores of new fires at the beginning of June 2023, some lit by lightning; more than 150 active on 5 June (onset).; [Forest fires in Northern Quebec: Another 2,000 evacuated from their homes](https://montreal.ctvnews.ca/forest-fires-in-northern-quebec-another-2-000-evacuated-from-their-homes-1.6426008) (CTV News Montreal) — Mandatory evacuation of about 2,000 residents of Lebel-sur-Quévillon on a Friday evening (2 June 2023).; [Smoke Smothers the Northeast](https://science.nasa.gov/earth/earth-observatory/smoke-smothers-the-northeast-151433/) (NASA Earth Observatory) — Quebec smoke over the north-eastern United States; New York's record particulate readings on 6 and 7 June 2023 (date widely reported)..
- API requests: firms 32, wdpa 2, gfw 1, eonet 1.

### Florida Keys marine heatwave and coral bleaching, summer 2023

`florida-keys-marine-heatwave-2023` · Florida Keys reef tract (USA) · box [-81.5,24,-80.5,25] · replayed 2023-06-01 … 2023-07-31 every 24 h (47 of 61 sweeps; stopped: every expected rule confirmed).

Sea-surface temperature in the Florida Keys crossed the bleaching threshold in mid-June 2023, weeks earlier than in past bleaching years. NOAA Coral Reef Watch issued a bleaching warning on 14 June, Alert Level 1 on 6 July and Alert Level 2, its highest, on 16 July; alerts stayed active through September. Corals were bleaching and dying by mid-July, in the hottest water of the satellite record.

- Documented start: 2023-06-14; widely reported: 2023-07-21.
- How to read it: The onset is NOAA's first bleaching warning. The rule asks a different question: five days in a row over the line for a strong marine heatwave (twice the gap between normal and the 90th percentile of the last ten years, and at least 1.5 °C), confirmed by a second sea-temperature analysis. Some lag against a warning based on accumulated heat stress is expected.
- Expected: detect. Result: **caught**.
- `indicator_threshold@2.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 47 sweep(s), failed in 0, skipped in 0.
  - First case: “Marine heatwave at Florida Keys reef tract (USA): the sea surface is 1.9 °C warmer than normal, 5 days running” — opened 2023-07-17, data dated 2023-07-15, confirmed 2023-07-17.
  - Second signal (sensor, noaa-oisst-v2.1): OISST, a separate analysis that also uses ship and buoy readings, averaged 2.02 °C above its own normal over 5 of the same days (2023-07-11…2023-07-15), at least 1.5 °C on each.
- Caveat — crw-sst: the archive holds today's version of CoralTemp, not the first near-real-time file.
- Caveat — crw-sst-anomaly: the archive holds today's version of CoralTemp, not the first near-real-time file.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — oisst-sst: the archive holds the final analysis; the preliminary value published a day after each date (and replaced two weeks later) can differ by a few tenths of a degree.
- Sources: [Too hot to handle? The impact of the 2023 marine heatwave on Florida Keys coral](https://www.frontiersin.org/articles/10.3389/fmars.2024.1489273/full) (Frontiers in Marine Science (Neely et al., 2024)) — Bleaching warning 14 June 2023, Alert Level 1 on 6 July, Alert Level 2 on 16 July (onset = the warning).; [Florida Keys coral reefs are already bleaching as water temperatures hit record highs, scientists say](https://www.nbcnews.com/science/environment/florida-keys-coral-reefs-are-already-bleaching-water-temperatures-hit-rcna95619) (Associated Press via NBC News) — Published 21 July 2023: bleaching weeks earlier than normal, surface water about 91 °F (date widely reported).; [Extreme ocean temperatures are affecting Florida's coral reef](https://nesdis.noaa.gov/news/extreme-ocean-temperatures-are-affecting-floridas-coral-reef) (NOAA NESDIS) — All of the Florida Keys at Alert Level 2 in August 2023; record satellite sea-surface temperatures..
- API requests: eonet 1, noaa-crw 179, noaa-oisst 11.

### Maui 2023: the Lahaina fire, under extreme_fire

`lahaina-fire-2023-extreme-fire` · Lahaina, West Maui (Hawaii, USA) · box [-156.75,20.8,-156.55,21] · replayed 2023-08-04 … 2023-08-16 every 24 h (6 of 13 sweeps; stopped: every expected rule confirmed).

A brush fire near Lahainaluna Road was reported at about 06:35 HST on 8 August 2023 and declared contained that morning. At 14:55 HST a fire broke out again in the same area and, driven by strong winds, burned through the town of Lahaina that afternoon and night. 101 people died. In UTC the afternoon fire began at 00:55 on 9 August.

- Documented start: 2023-08-08; widely reported: 2023-08-09.
- How to read it: The same event and box as maui-lahaina-fire-2023, which fires_in_protected misses by design (a town, not a protected area). extreme_fire was written for it: NOAA-20 passed at 12:15 UTC on 9 August (02:15 HST), about eleven hours after the afternoon fire broke out, and recorded 21 detections of 20 MW or more in the town. Sweeps run at the end of each UTC day; in production the list is swept every six hours and FIRMS data arrive about three hours after the overpass.
- Expected: detect. Result: **caught**.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 6 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Lahaina, Maui County, Hawaii (United States): 21 strong detections” — opened 2023-08-09, data dated 2023-08-09, confirmed 2023-08-09.
  - Second signal (revisit, firms-viirs-noaa20): 4 detections of any strength by VIIRS on NOAA-20, 2023-08-09, each within 5 km of a first detection made at least 6 hours earlier or later (median 0.3 km, farthest 0.4 km; closest in time 11.2 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2023-08-04
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: MODIS_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Sources: [Lahaina, Hawaii fire timeline report](https://www.usfa.fema.gov/blog/lahaina-hawaii-fire-timeline-report/) (U.S. Fire Administration) — The fire began at 14:55 HST on 8 August 2023 and the timeline runs to 08:30 on 9 August; 101 deaths (onset).; [Lahaina Fire Comprehensive Timeline Report released by the Attorney General of Hawaii](https://fsri.org/research-update/lahaina-fire-comprehensive-timeline-report-released-attorney-general-hawaii) (UL Fire Safety Research Institute) — The official timeline (released 17 April 2024): morning fire 06:34–14:17, afternoon fire from 14:55 HST on 8 August to 9 August.; [Maui wildfires timeline: how the fires created chaos](https://www.nbcnews.com/news/us-news/maui-wildfires-timeline-fires-created-chaos-rcna99967) (NBC News) — How the fire was reported as it happened, 8 and 9 August 2023 (date widely reported)..
- API requests: firms 28, gfw 1, osm 2, noaa-cpc 1, eonet 1.

### Maui 2023: the Lahaina fire

`maui-lahaina-fire-2023` · Lahaina, West Maui (Hawaii, USA) · box [-156.75,20.8,-156.55,21] · replayed 2023-08-04 … 2023-08-16 every 24 h (13 of 13 sweeps).

A brush fire near Lahainaluna Road was reported at about 06:35 HST on 8 August 2023 and declared contained that morning. At 14:55 HST a fire broke out again in the same area and, driven by strong winds, burned through the town of Lahaina that afternoon and night. 101 people died. In UTC the afternoon fire began at 00:55 on 9 August.

- Documented start: 2023-08-08; widely reported: 2023-08-09.
- How to read it: A town, not a protected area, and a fire that did its damage in about twelve hours. fires_in_protected 1.0 counted detections anywhere in the box; 2.0 counts only those inside a legal boundary, so a miss here says the rule does not watch towns, not that the satellites saw nothing. Dates in the report are UTC days; the onset is the local (HST) date.
- Expected: detect. Result: **MISSED**.
- `fires_in_protected@3.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 13 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Lahaina, Hawaii fire timeline report](https://www.usfa.fema.gov/blog/lahaina-hawaii-fire-timeline-report/) (U.S. Fire Administration) — The fire began at 14:55 HST on 8 August 2023 and the timeline runs to 08:30 on 9 August; 101 deaths (onset).; [Lahaina Fire Comprehensive Timeline Report released by the Attorney General of Hawaii](https://fsri.org/research-update/lahaina-fire-comprehensive-timeline-report-released-attorney-general-hawaii) (UL Fire Safety Research Institute) — The official timeline (released 17 April 2024): morning fire 06:34–14:17, afternoon fire from 14:55 HST on 8 August to 9 August.; [Maui wildfires timeline: how the fires created chaos](https://www.nbcnews.com/news/us-news/maui-wildfires-timeline-fires-created-chaos-rcna99967) (NBC News) — How the fire was reported as it happened, 8 and 9 August 2023 (date widely reported)..
- API requests: firms 15, wdpa 3.

### Evros fire, Greece, August 2023: Dadia–Lefkimi–Soufli Forest National Park

`dadia-evros-fire-2023` · Dadia–Lefkimi–Soufli Forest National Park (Evros, Greece) · box [25.9,40.85,26.5,41.3] · replayed 2023-08-10 … 2023-09-05 every 24 h (10 of 27 sweeps; stopped: every expected rule confirmed).

A fire that broke out near Alexandroupolis on 19 August 2023 joined another on the heights of Dadia and burned for more than two weeks through the Dadia–Lefkimi–Soufli Forest National Park, a refuge for vultures and other birds of prey. On 22 August the bodies of 18 people were found in the burned forest near Avantas. It consumed more than 90,000 hectares and was classed by the European Commission as the largest fire ever recorded in the EU.

- Documented start: 2023-08-19; widely reported: 2023-08-22.
- How to read it: The onset is the day the first fire broke out near Alexandroupolis, outside the park; the day it crossed the park boundary is not documented in the sources (it had reached the Dadia forest by 21–22 August). A fire burned part of the same park in July 2022, so 'more than in any earlier year' would have to beat that; 'more than in all but one' does not.
- Expected: detect. Result: **caught**.
- `fires_in_protected@3.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 10 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside NOTIO DASIKO SYMPLEGMA EVROU: 21 hot detections” — opened 2023-08-19, data dated 2023-08-19, confirmed 2023-08-19.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 114.379 here, 0 around.
  - Second signal (sensor, firms-modis): 7 detections of 20 MW or more by MODIS on Terra and Aqua, 2023-08-19, inside NOTIO DASIKO SYMPLEGMA EVROU, each within 5 km of a first detection made at least 6 hours earlier or later (median 2 km, farthest 4.7 km; closest in time 7.8 h).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: MODIS_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Desolation in Greece's Dadia park after Europe's biggest fire](https://phys.org/news/2023-11-desolation-greece-dadia-europe-biggest.html) (AFP, via Phys.org) — 'A first fire broke out on August 19 before linking up with another on the heights of Dadia'; more than 90,000 hectares; classed by the European Commission as the largest ever recorded in the EU; part of the national park destroyed.; [Greek authorities find 18 bodies as they continue to combat raging wildfires](https://www.npr.org/2023/08/22/1195252627/greece-wildfires-18-bodies-found) (NPR (Associated Press)) — 22 August 2023: 18 bodies found in the area of the fire in north-eastern Greece, near the Dadia forest (widely reported).; [Wildfires in Greece: Parnitha, Evros, Boeotia flare-ups](https://www.in.gr/2023/08/25/english-edition/wildfires-greece-parnitha-evros-boeotia-flare-ups/) (in.gr) — 25 August 2023, the seventh day: 72,344 hectares burned in Evros according to Copernicus; most flare-ups in Dadia..
- API requests: firms 26, wdpa 2, gfw 1, eonet 1.

### British Columbia 2023: the McDougall Creek fire at West Kelowna

`mcdougall-creek-fire-west-kelowna-2023` · West Kelowna and Kelowna (Okanagan, British Columbia, Canada) · box [-119.8,49.78,-119.3,50.08] · replayed 2023-08-11 … 2023-08-24 every 24 h (8 of 14 sweeps; stopped: every expected rule confirmed).

The McDougall Creek fire was discovered on 15 August 2023 about 10 km north-west of West Kelowna. On the evening of 17 August wind drove it into West Kelowna and across Okanagan Lake to Kelowna. It burned 13,970 hectares; at least 35,000 people were under evacuation orders on 19 August.

- Documented start: 2023-08-15; widely reported: 2023-08-17.
- How to read it: Dry interior conifer forest above a city on a lake. Both citations are Wikipedia articles; the BC Wildfire Service page for the fire could not be loaded on 2026-12-23. The fire reached the houses in the evening of 17 August local time, which is 18 August in UTC; the first night overpass after that is about 10:00 UTC on 18 August.
- Expected: detect. Result: **caught**.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 8 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Kelowna, Regional District of Central Okanagan, British Columbia (Canada): 194 strong detections” — opened 2023-08-18, data dated 2023-08-18, confirmed 2023-08-18.
  - Second signal (sensor, firms-viirs-noaa21): 329 detections of any strength by VIIRS on NOAA-21, 2023-08-16 to 2023-08-18, each within 5 km of a first detection made at least 6 hours earlier or later (median 0.6 km, farthest 4.8 km; closest in time 8.5 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2023-08-11
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Sources: [McDougall Creek fire](https://en.wikipedia.org/wiki/McDougall_Creek_fire) (Wikipedia) — Discovered at 5:59 pm on 15 August 2023 about 10 km northwest of West Kelowna; evacuation orders in West Kelowna on 17 August; jumped Okanagan Lake at about 9:55 pm on 17 August; 13,970.4 hectares; provincial state of emergency on 18 August; at least 35,000 people under evacuation orders on 19 August (onset, date widely reported).; [2023 Canadian wildfires](https://en.wikipedia.org/wiki/2023_Canadian_wildfires) (Wikipedia) — West Kelowna evacuated as the McDougall Creek fire grew; provincial emergency imposed on 18 August; at least 35,000 people under evacuation order on 19 August..
- API requests: firms 14, gfw 1, osm 2, eonet 1.

### Chile 2024: the Valparaíso and Viña del Mar fires

`valparaiso-vina-del-mar-fires-2024` · Viña del Mar, Quilpué and Villa Alemana (Valparaíso, Chile) · box [-71.65,-33.25,-71.25,-32.9] · replayed 2024-01-29 … 2024-02-09 every 24 h (6 of 12 sweeps; stopped: every expected rule confirmed).

Fires detected at about midday on 2 February 2024 near the Lago Peñuelas reserve ran into the outskirts of Viña del Mar, Quilpué and Villa Alemana that evening and night. 131 deaths were counted by 12 February and 138 in later reporting; thousands of homes were destroyed.

- Documented start: 2024-02-02; widely reported: 2024-02-03.
- How to read it: City outskirts in Mediterranean scrub and plantations. Part of the burned area is inside the Lago Peñuelas National Reserve; the built-up area is outside it.
- Expected: detect. Result: **caught**.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 6 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Viña del Mar, Provincia de Valparaíso, Valparaiso Region (Chile): 21 strong detections” — opened 2024-02-03, data dated 2024-02-03, confirmed 2024-02-03.
  - Second signal (sensor, firms-viirs-noaa21): 107 detections of any strength by VIIRS on NOAA-21, 2024-02-02 to 2024-02-03, each within 5 km of a first detection made at least 6 hours earlier or later (median 3.7 km, farthest 5 km; closest in time 10.9 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2024-01-29
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Sources: [Megaincendio de Valparaíso: PDI concluye que funcionario de Conaf ordenó anotar alertas de evacuación falsas en la bitácora](https://www.ciperchile.cl/2026/07/25/megaincendio-de-valparaiso-pdi-concluye-que-funcionario-de-conaf-ordeno-anotar-alertas-de-evacuacion-falsas-en-la-bitacora/) (CIPER Chile) — A CONAF tower detected the fire at about 12:06 on 2 February 2024 at Las Tablas; 138 deaths (onset).; [Emergency: Wildfires in Chile, Humanitarian Flash Note No. 1](https://www.unicef.org/media/153111/file/Chile-Humanitarian-Flash-Report-(Wildfire)-No.1-12-February-2024.pdf) (UNICEF) — State of catastrophe declared for two provinces in the early hours of 3 February 2024; 131 deaths by 12 February (date widely reported).; [Inferno Scars Valparaíso](https://science.nasa.gov/earth/earth-observatory/inferno-scars-valparaiso-152417) (NASA Earth Observatory) — Satellites first saw the fires on 2 February 2024; 131 deaths; more than 14,000 buildings damaged or destroyed..
- API requests: firms 12, gfw 1, osm 2, eonet 1.

### Texas 2024: the Smokehouse Creek Fire

`smokehouse-creek-fire-2024` · Stinnett to Canadian (Texas Panhandle, USA) · box [-101.6,35.6,-100.2,36.1] · replayed 2024-02-22 … 2024-03-04 every 24 h (12 of 12 sweeps).

The Smokehouse Creek Fire broke out on 26 February 2024 one mile north of Stinnett in the Texas Panhandle and burned 1,058,482 acres of grassland, the largest wildfire on record in Texas. The Panhandle outbreak killed two people and destroyed about 500 structures.

- Documented start: 2024-02-26; widely reported: 2024-02-27.
- How to read it: A known blind spot, kept in the record: a grass fire that burned a million acres by day. On 27 February NOAA-20 recorded 801 detections of 20 MW or more here by day and one or two at the night overpass.
- Expected: detect. Result: **MISSED**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 12 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2024-02-22
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Governor Abbott Issues Disaster Declaration For Texas Wildfires](https://gov.texas.gov/news/post/governor-abbott-issues-disaster-declaration-for-texas-wildfires) (Office of the Texas Governor) — Disaster declaration issued on 27 February 2024 (date widely reported).; [Broken power pole and downed wires caused Smokehouse Creek Fire, the largest in Texas history](https://www.nbcnews.com/news/us-news/broken-power-pole-downed-wires-caused-smokehouse-creek-fire-rcna142579) (NBC News) — Broke out on 26 February 2024 near Stinnett; 1,058,482 acres (onset).; [Texas firefighters completely contain Panhandle inferno that burned more than 1 million acres](https://www.tpr.org/news/2024-03-17/texas-firefighters-completely-contain-panhandle-inferno-that-burned-more-than-1-million-acres) (Texas Public Radio) — Started on 26 February one mile north of Stinnett; Roberts and Hemphill counties worst damaged..
- API requests: firms 13.

### Jasper wildfire, July 2024: Jasper National Park and townsite (Alberta, Canada)

`jasper-wildfire-2024` · Jasper National Park around the townsite (Alberta, Canada) · box [-118.4,52.5,-117.6,53] · replayed 2024-07-15 … 2024-08-05 every 24 h (9 of 22 sweeps; stopped: every expected rule confirmed).

On the evening of 22 July 2024 several fires were reported within minutes of each other south and north-east of the town of Jasper, inside Jasper National Park. The park and the town of about 4,700 residents were evacuated that night. On 24 July the southern fire ran up Whistlers Mountain and embers set buildings in the town alight; about a third of its structures were destroyed. The fire was declared held on 17 August and under control on 7 September.

- Documented start: 2024-07-22; widely reported: 2024-07-23.
- How to read it: A fast fire: the town burned about 48 hours after the first report. 'Widely reported' is the morning after the night evacuation of 22 July. Dates in the report are UTC days; 7 pm local time on 22 July is 01:00 UTC on the 23rd.
- Expected: detect. Result: **caught**.
- `fires_in_protected@3.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 9 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Jasper National Park Of Canada: 328 hot detections” — opened 2024-07-23, data dated 2024-07-23, confirmed 2024-07-23.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 115.93 here, 0 around.
  - Second signal (sensor, firms-viirs-noaa21): 393 detections of 20 MW or more by VIIRS on NOAA-21, 2024-07-23, inside Jasper National Park Of Canada, each within 5 km of a first detection made at least 6 hours earlier or later (median 2.4 km, farthest 5 km; closest in time 9 h).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Timeline of the Jasper Wildfire](https://parks.canada.ca/pn-np/ab/jasper/visit/feu-alert-fire/feudeforet-jasper-wildfire/chronologie-timeline) (Parks Canada) — 'At 7:02 pm on July 22, 2024, a fire was reported near the Jasper Transfer Station', further fires minutes later; over 3,000 hectares within four hours; embers ignited buildings on 24 July; held 17 August, under control 7 September.; [Jasper wildfire: A timeline of the evacuation](https://globalnews.ca/news/10643218/jasper-wildfire-timeline/) (Global News) — Evacuation alert at 8:35 pm and evacuation order for the park and townsite at 10 pm on 22 July 2024 (widely reported from 23 July)..
- API requests: firms 15, wdpa 1, gfw 1, eonet 1.

### São Félix do Xingu (PA, Brazil), 2024: the municipality with the most fire in Brazil

`sao-felix-do-xingu-fire-season-2024` · São Félix do Xingu (PA) · box [-52.4,-6.9,-51.9,-6.4] · replayed 2024-08-03 … 2024-11-09 every 336 h (8 of 8 sweeps).

In the drought of 2024 São Félix do Xingu became, in the words of InfoAmazonia, 'the epicentre of fires in Brazil': 7,356 fire hotspots in the year, more than any other municipality, 3,334 of them inside the Triunfo do Xingu protection area. In the last week of August alone INPE counted 1,440 fire outbreaks, the highest number in the country. Fire went through standing forest, and forest-disturbance alerts in the watched box reached the highest level since the alert record began.

- Documented start: none (Burning built up through August 2024; no single start date is documented. The question is whether the rule opens and confirms a case during the season.); widely reported: 2024-09-02.
- How to read it: The same box as the 2025 event, in the year when something out of the ordinary did happen there. One sweep every 14 days to stay inside the Global Forest Watch and Earth Engine budgets, so dates are good to two weeks. The alerts here are of forest disturbance, much of it by fire; the rule cannot tell clearing from burning. Alert density stood at 1.58 times the surrounding 25 km on 14 September 2024 and fell to 0.84 times by late November as the whole region burned: version 1.0's test against the surroundings would have opened this late or not at all.
- Expected: detect. Result: **opened, never confirmed**.
- `forest_loss@2.0`: status opened; 1 case(s) opened, 0 confirmed, 0 expired; ran in 8 sweep(s), failed in 0, skipped in 0.
  - First case: “Forest loss, São Félix do Xingu (PA): 10407.71 ha in 90 d” — opened 2024-09-14, data dated 2024-09-14, not confirmed.
  - Against its surroundings (25 km ring, alert ha per deg², ring without the area itself): 41630.84 here, 26282.366 around, ratio 1.584.
- Not backtestable — gee-mapbiomas: this map was not published before 2025-09-01; the simulated date is 2024-09-14
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — gee-forest-change: the alert layers are today's (alert dates are honoured, later confidence upgrades are not undone; GLAD-S2 keeps about two years), on the Sentinel-2 archive as reprocessed since.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Amazon: Wildfires persist in 37 municipalities](https://agenciabrasil.ebc.com.br/en/geral/noticia/2024-09/amazon-wildfires-persist-37-municipalities) (Agência Brasil) — Published 2 September 2024: INPE counted 1,440 fire outbreaks in São Félix do Xingu from 25 to 31 August 2024, the highest number in the country.; [Queimadas em São Félix do Xingu, município mais afetado pelo fogo, ocorreram dentro de imóveis rurais em 2024](https://conexaoto.com.br/2025/03/13/queimadas-em-sao-felix-do-xingu-municipio-mais-afetado-pelo-fogo-ocorreram-dentro-de-imoveis-rurais-em-2024) (InfoAmazonia, via Conexão Tocantins) — 'São Félix do Xingu se tornou o epicentro das queimadas no Brasil em 2024': 7,356 hotspots, first among municipalities (INPE BD Queimadas); 3,334 in the Triunfo do Xingu protection area..
- API requests: gfw 6, noaa-cpc 1, eonet 1, gee 5.

### Bolivia's record fire year 2024: Velasco province, Santa Cruz

`velasco-santa-cruz-fires-2024` · Velasco, Santa Cruz (Bolivia) — tile 4/4 · box [-60.82,-17.41,-59.49,-15.44] · replayed 2024-08-03 … 2024-11-09 every 336 h (6 of 8 sweeps; stopped: every expected rule confirmed).

Bolivia's 2024 fire season was the worst on record: more than 10 million hectares burned, most of it in the tropical east, according to Fundación Tierra. Fires were active in San Ignacio de Velasco from late July; the government declared a national disaster on 30 September. In the forests of Velasco province the area under forest-disturbance alerts was the highest since the alert record began.

- Documented start: none (Fires were reported in the province from late July 2024 and grew through August and September; no single start date is documented.); widely reported: 2024-09-30.
- How to read it: The watched box is tile 4/4 of the province's bounding box, about 2.6 square degrees. One sweep every 14 days to stay inside the Global Forest Watch and Earth Engine budgets. 'Widely reported' is the national disaster declaration; a national emergency was declared earlier in September (date not verified). Alert density here was 0.85 to 1.0 times that of the surrounding 12 km from late September to early November 2024 and passed 1.5 times only in December: version 1.0's test against the surroundings would have opened a case more than two months after this became the largest loss the area has on record.
- Expected: detect. Result: **caught**.
- `forest_loss@2.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 6 sweep(s), failed in 0, skipped in 0.
  - First case: “Forest loss, Velasco, Santa Cruz (Bolivia) — tile 4/4: 42878.06 ha in 90 d” — opened 2024-09-28, data dated 2024-09-28, confirmed 2024-10-12.
  - Against its surroundings (12 km ring, alert ha per deg², ring without the area itself): 16365.047 here, 19327.577 around, ratio 0.847.
  - Second signal (revisit, sentinel-2-l2a): Later satellite passes: in the 5 cells (~2 km) with the most alerts, 1489.5 ha of alerted forest went from NDVI 0.771 (2024-05-01…2024-06-29) to 0.182 (2024-09-29…2024-10-12), a change of -0.589; forest without alerts in the same cells changed -0.372. 1488.2 ha lost at least 0.15 NDVI. Clear views of 100% / 100% of alerted pixels (Cloud Score+ masked medians, 48 / 12 scenes). Of 37238 alerted pixels, radar flagged 37238, optical 82, both 82. Fire was detected (MODIS, 1 km) over 100% of them. Alert layers as of 2026-12-22.
- Not backtestable — gee-mapbiomas: this map was not published before 2025-09-01; the simulated date is 2024-09-28
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — gee-forest-change: the alert layers are today's (alert dates are honoured, later confidence upgrades are not undone; GLAD-S2 keeps about two years), on the Sentinel-2 archive as reprocessed since.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Bolivia wildfires burn record area, scorching homes and farms](https://www.thestar.com.my/news/world/2024/10/08/bolivia-wildfires-burn-record-area-scorching-homes-and-farms) (Reuters, via The Star) — 7 October 2024: more than 10 million hectares burned in 2024, mostly in the tropical east, 'smashing records for its worst-ever fire season' (Fundación Tierra).; [Natural Hazards Monitoring, 1 August 2024](https://www.paho.org/en/natural-hazards-monitoring/natural-hazards-monitoring-1-august-2024) (Pan American Health Organization) — 30 July 2024: active fires in Santa Cruz in the municipalities of San Matías, Concepción, San Rafael and San Ignacio de Velasco (Bolivian Ministry of Defence).; [Bolivia declara "desastre nacional" ante magnitud de incendios forestales](https://primicias.ec/internacional/incendios-bolivia-gobierno-desastre-nacional-80112) (Primicias) — National disaster declared on 30 September 2024. Taken from the headline and search summary; the page itself was not opened..
- API requests: gfw 7, eonet 1, gee 2.

### Los Angeles 2025: the Eaton Fire

`eaton-fire-altadena-2025` · Altadena and Pasadena (Los Angeles County, California, USA) · box [-118.25,34.1,-117.95,34.3] · replayed 2025-01-03 … 2025-01-14 every 24 h (12 of 12 sweeps).

The Eaton Fire started at 18:18 PST on 7 January 2025 in Eaton Canyon above Altadena and burned through Altadena overnight. 19 people died and 9,419 structures were destroyed; 14,021 acres burned.

- Documented start: 2025-01-07; widely reported: 2025-01-08.
- How to read it: In UTC the fire began at 02:18 on 8 January. The foothills behind Altadena are in the Angeles National Forest and burned in the Bobcat Fire of September 2020: the place's own record is the test to watch here. Missed, and kept in the record: 50 strong night detections at Pasadena on 8 January, but the same surroundings (25 km) had 146 within two days in 2016 and 104 in 2020, and a case needs more than all but one earlier year. Allowing two higher years would catch it and open about six more cases a year worldwide.
- Expected: detect. Result: **MISSED**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 12 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2025-01-03
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Sources: [Eaton Fire](https://www.fire.ca.gov/incidents/2025/1/7/eaton-fire) (CAL FIRE) — Started 7 January 2025, 6:18 PM; 14,021 acres; 9,419 structures destroyed; 19 deaths (onset).; [Los Angeles wildfires timeline: Palisades, Eaton and more](https://www.goodmorningamerica.com/news/story/los-angeles-wildfires-timeline-palisades-eaton-117643473) (ABC News / Good Morning America) — The Eaton Fire began at 6:18 p.m. on 7 January and prompted evacuation orders (date widely reported)..
- API requests: firms 14, gfw 1.

### Los Angeles 2025: the Palisades Fire

`palisades-fire-2025` · Pacific Palisades and Malibu (Los Angeles County, California, USA) · box [-118.75,33.98,-118.45,34.15] · replayed 2025-01-03 … 2025-01-14 every 24 h (6 of 12 sweeps; stopped: every expected rule confirmed).

The Palisades Fire broke out on 7 January 2025 in the Santa Monica Mountains above Pacific Palisades during a severe Santa Ana wind event and burned through Pacific Palisades and into Malibu. California's governor proclaimed a state of emergency the same day.

- Documented start: 2025-01-07; widely reported: 2025-01-07.
- How to read it: Chaparral at the edge of a city. Much of the fire is inside the Santa Monica Mountains National Recreation Area, which fires_in_protected does not watch.
- Expected: detect. Result: **caught**.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 6 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Santa Monica, Los Angeles County, California (United States): 148 strong detections” — opened 2025-01-08, data dated 2025-01-08, confirmed 2025-01-08.
  - Second signal (sensor, firms-viirs-noaa21): 211 detections of any strength by VIIRS on NOAA-21, 2025-01-07 to 2025-01-08, each within 5 km of a first detection made at least 6 hours earlier or later (median 0.5 km, farthest 2.3 km; closest in time 10.5 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2025-01-03
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Sources: [Governor Newsom proclaims state of emergency, meets with first responders in Pacific Palisades amid dangerous fire weather](https://www.gov.ca.gov/2025/01/07/governor-newsom-proclaims-state-of-emergency-meets-with-first-responders-in-pacific-palisades-amid-dangerous-fire-weather/) (Office of the Governor of California) — State of emergency proclaimed on 7 January 2025 for the Palisades Fire (onset, date widely reported).; [Los Angeles wildfires timeline: Palisades, Eaton and more](https://www.goodmorningamerica.com/news/story/los-angeles-wildfires-timeline-palisades-eaton-117643473) (ABC News / Good Morning America) — The sequence of the Los Angeles fires from 7 January 2025..
- API requests: firms 12, gfw 1, osm 2, eonet 1.

### Los Angeles 2025, the Palisades Fire, both fire rules: one fire, one case

`palisades-fire-2025-one-case` · Pacific Palisades and Malibu (Los Angeles County, California, USA) · box [-118.75,33.98,-118.45,34.15] · replayed 2025-01-03 … 2025-01-14 every 24 h (12 of 12 sweeps).

The Palisades Fire broke out on 7 January 2025 in the Santa Monica Mountains above Pacific Palisades during a severe Santa Ana wind event and burned through Pacific Palisades and into Malibu. California's governor proclaimed a state of emergency the same day.

- Documented start: 2025-01-07; widely reported: 2025-01-07.
- How to read it: The same event and box as palisades-fire-2025, with fires_in_protected switched on beside extreme_fire. The fire burned from the Santa Monica Mountains into Pacific Palisades and Malibu, and part of it lies inside small designated areas, so both rules have a claim. A test of the hand-over, not of detection: the outcome to look for is one case. extreme_fire opens it on 8 January; on 11 January fires_in_protected finds a real fire inside a legal boundary, sees that case in the ledger and opens none of its own.
- Expected: detect. Result: **caught**.
- `fires_in_protected@3.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 12 sweep(s), failed in 0, skipped in 0.
- `extreme_fire@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 12 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire burning through the night at Santa Monica, Los Angeles County, California (United States): 148 strong detections” — opened 2025-01-08, data dated 2025-01-08, confirmed 2025-01-08.
  - Second signal (sensor, firms-viirs-noaa21): 211 detections of any strength by VIIRS on NOAA-21, 2025-01-07 to 2025-01-08, each within 5 km of a first detection made at least 6 hours earlier or later (median 0.5 km, farthest 2.3 km; closest in time 10.5 h).
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2025-01-03
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nominatim: place names are today's OpenStreetMap names, not those of the simulated date.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Governor Newsom proclaims state of emergency, meets with first responders in Pacific Palisades amid dangerous fire weather](https://www.gov.ca.gov/2025/01/07/governor-newsom-proclaims-state-of-emergency-meets-with-first-responders-in-pacific-palisades-amid-dangerous-fire-weather/) (Office of the Governor of California) — State of emergency proclaimed on 7 January 2025 for the Palisades Fire (onset, date widely reported).; [Los Angeles wildfires timeline: Palisades, Eaton and more](https://www.goodmorningamerica.com/news/story/los-angeles-wildfires-timeline-palisades-eaton-117643473) (ABC News / Good Morning America) — The sequence of the Los Angeles fires from 7 January 2025..
- API requests: firms 19, wdpa 7, gfw 2, osm 2, noaa-cpc 1, eonet 1.

### South Korea 2025: the Uiseong and Andong fires

`uiseong-andong-fires-2025` · Uiseong and Andong (North Gyeongsang, South Korea) · box [128.4,36.25,129,36.6] · replayed 2025-03-18 … 2025-03-30 every 24 h (13 of 13 sweeps).

A fire that started in Uiseong County at about 11:24 KST on 22 March 2025 spread east over the following days through Andong towards the coast, in the worst wildfire outbreak South Korea has recorded. Across all the fires of that outbreak 30 people died, about 48,000 hectares burned and more than 6,000 structures were damaged or destroyed.

- Documented start: 2025-03-22; widely reported: 2025-03-22.
- How to read it: Temperate pine forest and villages. The fire ran for days before its strongest nights (25 and 26 March). Missed, and kept in the record: on those nights NOAA-20 recorded a fire of 15 strong detections, none within 2 km of the built-up area of a place of 1,000 people or more. The fire burned villages; the rule looks only at fires at such places.
- Expected: detect. Result: **MISSED**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 13 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2025-03-18
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Negligence responsible for weekend's devastating wildfires, authorities say](https://www.koreajoongangdaily.com/news/2025-03-24/national/socialAffairs/Negligence-responsible-for-weekends-devastating-wildfires-authorities-say/2268755) (Korea JoongAng Daily) — The Uiseong fire began at about 11:24 a.m. on Saturday 22 March 2025 (onset).; [Gov't declares state of disaster for wildfires in southeast; 4 found dead](https://www.koreatimes.co.kr/amp/southkorea/environment-animals/20250322/govt-declares-state-of-disaster-for-wildfires-in-southeast-4-found-dead) (The Korea Times) — State of disaster declared on 22 March 2025 (date widely reported).; [Deadly South Korean wildfires may have been set in family grave rite](https://www.nbcnews.com/news/world/deadly-south-korean-wildfires-may-set-family-grave-rite-rcna198813) (NBC News / Associated Press) — 30 dead, about 48,000 hectares, more than 6,000 structures damaged or destroyed..
- API requests: firms 14.

### Deforestation at São Félix do Xingu, dry season 2025

`sao-felix-do-xingu-deforestation-2025` · São Félix do Xingu (PA) · box [-52.4,-6.9,-51.9,-6.4] · replayed 2025-07-01 … 2025-09-30 every 168 h (14 of 14 sweeps).

São Félix do Xingu (Pará) is one of the most cleared municipalities of the Brazilian Amazon. Imazon's quarterly report for April to June 2025 ranked the Triunfo do Xingu Environmental Protection Area, which lies between São Félix do Xingu and Altamira, as the protected area under the most deforestation pressure in the Amazon (15 cells with clearing inside it); it has led that ranking for years. Clearing peaks in the dry season, June to September.

- Documented start: none (Clearing here is chronic and seasonal; no single start date is documented. The question is whether the rule opens and confirms a case during the 2025 dry season.); widely reported: 2025-10-10.
- How to read it: Stepped weekly to stay inside the Global Forest Watch and Earth Engine daily quotas. The watched box is the watchlist's (0.5° by the town); how much of it lies inside the Triunfo do Xingu protection area is UNCONFIRMED. forest_loss 1.0 missed this because alerts here were 0.41 times as dense as in the surrounding 25 km. forest_loss 2.0 (2026-12-22) compares the box with its own past instead, and still opens nothing, for a reason the numbers give: the 90 days to 30 September 2025 held 952 ha of alerts, where the same dates held 16,020 ha in 2024, 610 in 2023, 3,555 in 2022, 1,241 in 2021 and 5,895 in 2020. Clearing went on in 2025, but it was the second-quietest dry season this box has on record. A rule that asks 'is this unusual for the place' does not report a chronic frontier in a quiet year; the 2024 season is a separate event (sao-felix-do-xingu-fire-season-2024).
- Expected: detect. Result: **MISSED**.
- `forest_loss@2.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Sources: [Terra Indígena Munduruku volta a ser pressionada pelo desmatamento](https://agenciabrasil.ebc.com.br/meio-ambiente/noticia/2025-10/terra-indigena-munduruku-volta-ser-pressionada-pelo-desmatamento) (Agência Brasil) — Published 10 October 2025: Imazon's 'Ameaça e Pressão' report for April–June 2025; APA Triunfo do Xingu the most pressured protected area, 15 cells (date widely reported).; [Menos de três meses após retirada de garimpeiros, desmatamento volta a ameaçar TI Munduruku](https://www.brasildefato.com.br/2025/10/09/menos-de-tres-meses-apos-retirada-de-garimpeiros-desmatamento-volta-a-ameacar-ti-munduruku/) (Brasil de Fato) — APA Triunfo do Xingu, between Altamira and São Félix do Xingu, most pressured protected area in April–June 2025.; [The Amazon ends 2024 with a 7% drop in deforestation, but a 497% increase in degradation](https://imazon.org.br/en/imprensa/the-amazon-ends-2024-with-a-7-drop-in-deforestation-but-a-497-increase-in-degradation/) (Imazon) — São Félix do Xingu led Imazon's 2024 ranking of municipalities by forest degradation..
- API requests: gfw 14.

### Lava, Kīlauea lower East Rift Zone (Hawaii, USA), May and June 2018

`kilauea-lower-east-rift-2018` · Leilani Estates and Kapoho (Puna, Hawaii, USA) · box [-155.05,19.35,-154.75,19.65] · replayed 2018-05-20 … 2018-06-10 every 24 h (22 of 22 sweeps).

From 3 May 2018 lava broke out in Leilani Estates, 40 km from Kīlauea's summit, and flowed to the sea until early September, covering more than 700 structures. Lava is not a fire: a correct rule stays quiet.

- Documented start: none (A non-event for a fire rule: an eruption.); widely reported: –.
- How to read it: The hardest volcano case: the lava is far outside the 10 km circle around the volcano's summit, hundreds of megawatts strong every night, and among houses.
- Expected: stay quiet. Result: **quiet (correct)**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 22 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2018-05-20
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [2018 lower East Rift Zone Eruption and Summit Collapse](https://www.usgs.gov/volcanoes/kilauea/science/2018-lower-east-rift-zone-eruption-and-summit-collapse-kilauea) (US Geological Survey) — Lava broke out in Leilani Estates on 3 May 2018; more than 700 structures covered.; [Thermal Hotspots Seen in Hawaii's Kilauea Eruption](https://nesdis.noaa.gov/news/thermal-hotspots-seen-hawaiis-kilauea-eruption) (NOAA NESDIS) — VIIRS thermal image of 4 May 2018 showing the eruption's hotspots..
- API requests: firms 23.

### Control: intact forest core AFR_198_1 (Central Africa), forest loss, one year

`control-ifl-afr-198-1-forest` · Intact forest core AFR_198_1 (Central Africa) · box [26.9,-0.52,27.1,-0.32] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

A 0.2° to 0.3° box at the deepest interior of one of the largest tropical Intact Forest Landscapes, tens of kilometres from any edge. Nothing is documented to have happened here; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- How to read it: One sweep every 28 days, each looking back 90 days (see control-jau-forest). Chosen as the first area in watchlists/generated/controls-generated.json, before looking at its numbers.
- Expected: stay quiet. Result: **quiet (correct)**.
- `forest_loss@2.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Sources: [Intact Forest Landscapes](https://intactforests.org/) (intactforests.org (Greenpeace, University of Maryland, World Resources Institute and others)) — Intact Forest Landscapes: unbroken forest with no remotely detected signs of human activity; the box sits at the deepest interior point of one (IFL 2020)..
- API requests: gfw 14.

### Control: intact forest core SEA_37 (New Guinea), forest loss, one year

`control-ifl-sea-37-forest` · Intact forest core SEA_37 (Southeast Asia & New Guinea) · box [142.04,-7.77,142.34,-7.47] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

A 0.2° to 0.3° box at the deepest interior of one of the largest tropical Intact Forest Landscapes, tens of kilometres from any edge. Nothing is documented to have happened here; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- How to read it: One sweep every 28 days, each looking back 90 days (see control-jau-forest). Chosen because it is the hardest control for the new test: in the weekly simulation of 2026-12-22 (matured alerts) this box reached 49 ha of alerts against 8 ha in any 90 days of the five years before, on 3 October 2026, the largest step above its own record at any of the eight controls simulated. If the own-record gate opens a case here, the question is whether the pixel test still refuses to confirm it.
- Expected: stay quiet. Result: **false candidate**.
- `forest_loss@2.0`: status opened; 1 case(s) opened, 0 confirmed, 0 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
  - First case: “Forest loss, Intact forest core SEA_37 (Southeast Asia & New Guinea): 48.52 ha in 90 d” — opened 2026-10-03, data dated 2026-10-03, not confirmed.
  - Against its surroundings (25 km ring, alert ha per deg², ring without the area itself): 539.111 here, 2155.138 around, ratio 0.25.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — gee-forest-change: the alert layers are today's (alert dates are honoured, later confidence upgrades are not undone; GLAD-S2 keeps about two years), on the Sentinel-2 archive as reprocessed since.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Intact Forest Landscapes](https://intactforests.org/) (intactforests.org (Greenpeace, University of Maryland, World Resources Institute and others)) — Intact Forest Landscapes: unbroken forest with no remotely detected signs of human activity; the box sits at the deepest interior point of one (IFL 2020)..
- API requests: gfw 15, eonet 1, gee 2.

### Control: Jaú National Park core, fires, one year

`control-jau-fires` · Jaú National Park core (AM, Brazil) · box [-62.5,-2.2,-62,-1.7] · replayed 2025-11-01 … 2026-10-31 every 24 h (365 of 365 sweeps).

An intact, remote forest core in the central Amazon. No large fire is expected inside it; a case here counts against fires_in_protected.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- Expected: stay quiet. Result: **quiet (correct)**.
- `fires_in_protected@3.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 365 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Sources: [Central Amazon Conservation Complex](https://whc.unesco.org/en/list/998) (UNESCO World Heritage Centre) — Jaú National Park as the core of the largest protected area of the Amazon basin: a place where nothing should fire..
- API requests: firms 366.

### Control: Jaú National Park core, forest loss, one year

`control-jau-forest` · Jaú National Park core (AM, Brazil) · box [-62.5,-2.2,-62,-1.7] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

The same forest core, watched for deforestation alerts. Radar alerts on seasonally flooded forest are a known source of noise here; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- How to read it: One sweep every 28 days, each looking back 90 days, so every day of the year is covered three times while staying inside the Global Forest Watch daily quota. A daily run could open a case a few weeks earlier but not a different one.
- Expected: stay quiet. Result: **quiet (correct)**.
- `forest_loss@2.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Sources: [Central Amazon Conservation Complex](https://whc.unesco.org/en/list/998) (UNESCO World Heritage Centre) — Jaú National Park as the core of the largest protected area of the Amazon basin: a place where nothing should fire..
- API requests: gfw 14.

### Control: Salonga National Park core, forest loss, one year

`control-salonga-forest` · Salonga National Park core (DRC) · box [20.9,-2.4,21.4,-1.9] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

Africa's largest tropical rainforest reserve, reachable mainly by river. No clearing is expected in its core; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- How to read it: One sweep every 28 days, each looking back 90 days (see control-jau-forest).
- Expected: stay quiet. Result: **quiet (correct)**.
- `forest_loss@2.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Sources: [Salonga National Park](https://whc.unesco.org/en/list/280) (UNESCO World Heritage Centre) — Africa's largest tropical rainforest reserve, very isolated: a place where nothing should fire..
- API requests: gfw 14.

### Steelworks, Gwangyang (South Korea), January 2026

`gwangyang-steelworks-2026` · Gwangyang (South Jeolla, South Korea) · box [127.5,34.7,128,35.1] · replayed 2026-01-10 … 2026-01-31 every 24 h (22 of 22 sweeps).

POSCO's Gwangyang works is a blast-furnace steel plant with five furnaces, in a city; its hot spots show in satellite infrared. Steady industrial heat at a settlement is not a fire: a correct rule stays quiet.

- Documented start: none (A non-event: a steel plant in normal operation.); widely reported: –.
- How to read it: Winter, well away from the fire season, so that anything seen is the plant.
- Expected: stay quiet. Result: **quiet (correct)**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 22 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-01-10
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Views from Above: POSCO Gwangyang Steel Plant](https://www.climatetrace.org/news/views-from-above-posco-gwangyang-steel-plant) (Climate TRACE) — A blast-furnace plant with five blast furnaces; satellite infrared sensors pick up its hot spots.; [POSCO Gwangyang steel plant](https://inzonex.co.uk/industryatlas/de/plant/posco-gwangyang-steel-plant.html) (Inzonex Industry Atlas) — Approximate location of the plant (34.92 N, 127.73 E)..
- API requests: firms 23.

### Early dry season burning, Arnhem Land (NT, Australia), 2026

`arnhem-land-early-dry-season-2026` · Central Arnhem Land (NT, Australia) · box [133.5,-13,134.7,-12] · replayed 2026-05-15 … 2026-06-15 every 24 h (32 of 32 sweeps).

Across the Top End and Arnhem Land, savanna is burned deliberately in the early dry season of most years, in May and June, to reduce fuel before the late dry season. A correct rule stays quiet.

- Documented start: none (A non-event: managed savanna burning, every early dry season.); widely reported: –.
- How to read it: Savanna where fire is the yearly norm and settlements are few.
- Expected: stay quiet. Result: **quiet (correct)**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 32 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-05-15
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Fighting Fire with Fire](https://science.nasa.gov/earth/earth-observatory/fighting-fire-with-fire/) (NASA Earth Observatory) — Burning in the Top End and Arnhem Land in 'May and June of most years', lit deliberately to reduce fuel.; [Fire in a warming world: what other countries can learn from northern Australia](https://www.cdu.edu.au/news/fire-warming-world-what-other-countries-can-learn-northern-australia) (Charles Darwin University) — Planned early-dry-season burning almost tripled; nearly three quarters of the land is Indigenous owned or managed..
- API requests: firms 33.

### Seasonal burning, Kafue National Park (Zambia), dry season 2026

`kafue-seasonal-burning-2026` · Kafue National Park, centre (Zambia) · box [25.6,-15.5,26.4,-14.6] · replayed 2026-06-01 … 2026-09-15 every 24 h (107 of 107 sweeps).

Kafue is one of the largest and most frequently burned national parks in Africa. Fire runs from about April to October and peaks in June, when early-dry-season management burns and fires set by people cross the grasslands and miombo; in the peak month about a quarter of the park burns. Nothing out of the ordinary is documented for 2026. A correct rule stays quiet.

- Documented start: none (A non-event: seasonal burning inside the park, every dry season.); widely reported: –.
- How to read it: A look-alike, not an event: this park burns every dry season, much of it lit on purpose. Fire inside the boundary is real here and is what version 2.0 opened cases on; the question for version 3.0 is whether an ordinary season stays quiet. Measured on 2026-12-22 from the Suomi NPP record (2012 to 2025) for this box and boundary: the most strong detections within two days was 53 to 158 per year, and 113 in 2026. The window covers the months in which those peaks fall, to stay inside the FIRMS request budget; the rest of the year lies below them.
- Expected: stay quiet. Result: **quiet (correct)**.
- `fires_in_protected@3.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 107 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [A bottom–up savanna fire fuel consumption inventory and its application to savanna burning in Kafue National Park, Zambia](https://connectsci.au/wf/article/34/2/WF24121/237985/A-bottom-up-savanna-fire-fuel-consumption) (Eames et al., International Journal of Wildland Fire 34 (2025), WF24121) — Kafue as 'one of the largest … and most frequently burned … national parks in Africa'; in 2019 the fire season began in March/April and peaked in June, when 'approximately one-quarter of the park area is burned'..
- API requests: firms 108, wdpa 81, gfw 1.

### Dry season burning, north-east Angola, 2026

`angola-savanna-burning-2026` · Lunda Norte and Malanje (north-east Angola) · box [18,-9,19.2,-8] · replayed 2026-06-20 … 2026-07-20 every 24 h (31 of 31 sweeps).

The savannas of Angola, DR Congo and Zambia burn every dry season: 'vast areas of the continent burn every year', and by mid-June the season is under way. A correct rule stays quiet.

- Documented start: none (A non-event: seasonal savanna burning, every dry season.); widely reported: –.
- How to read it: African savanna at the height of its burning season, among the densest fire activity on Earth by day.
- Expected: stay quiet. Result: **quiet (correct)**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 31 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-06-20
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Fires in Central and Southern Africa](https://science.nasa.gov/earth/earth-observatory/fires-in-central-and-southern-africa) (NASA Earth Observatory) — 'Vast areas of the continent burn every year'; Angola, DR Congo and Zambia in July.; [Fires in Central Africa](https://science.nasa.gov/earth/earth-observatory/fires-in-central-africa-18501/) (NASA Earth Observatory) — 'The annual fire season was underway in mid-June' in Angola, DR Congo, Zambia and Tanzania..
- API requests: firms 32.

### Seasonal burning, Kakadu National Park (NT, Australia), dry season 2026

`kakadu-seasonal-burning-2026` · Kakadu National Park, south-east (NT, Australia) · box [132.2,-13.4,133,-12.5] · replayed 2026-07-01 … 2026-10-15 every 24 h (107 of 107 sweeps).

Kakadu's savanna is burned every year. Traditional Owners and park rangers light small, cool, patchy fires in the early dry season, from about April to July, to break up fuel before the severe fires of the late dry season; large parts of the park burn in a typical year. Nothing out of the ordinary is documented for 2026. A correct rule stays quiet.

- Documented start: none (A non-event: seasonal burning inside the park, every dry season.); widely reported: –.
- How to read it: A look-alike, not an event: this park burns every dry season, much of it lit on purpose. Fire inside the boundary is real here and is what version 2.0 opened cases on; the question for version 3.0 is whether an ordinary season stays quiet. Measured on 2026-12-22 from the Suomi NPP record (2012 to 2025) for this box and boundary: the most strong detections within two days was 31 to 144 per year, and 47 in 2026. The window covers the months in which those peaks fall, to stay inside the FIRMS request budget; the rest of the year lies below them.
- Expected: stay quiet. Result: **quiet (correct)**.
- `fires_in_protected@3.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 107 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Kakadu cultural burns](https://kakadu.gov.au/news/kakadu-cultural-burns/) (Parks Australia, Kakadu National Park) — Burning by Bininj/Mungguy Traditional Owners and rangers in the early dry season (about April to July): 'small, cool and patchy grass fires' that act as a barrier against severe late-dry-season fires.; [Huge fires are burning northern Australia every year: it's time to get them under control](https://theconversation.com/huge-fires-are-burning-northern-australia-every-year-its-time-to-get-them-under-control-49431) (The Conversation) — Planned burns cover roughly 10 % to 30 % of Kakadu and western Arnhem Land each year (31 % of Kakadu in 2015)..
- API requests: firms 108, wdpa 40, gfw 1.

### Seasonal burning, Niassa Special Reserve (Mozambique), dry season 2026

`niassa-seasonal-burning-2026` · Niassa Special Reserve, centre (Mozambique) · box [37.2,-12.6,38.1,-11.8] · replayed 2026-07-15 … 2026-10-31 every 24 h (109 of 109 sweeps).

Niassa's miombo woodland burns year after year: satellite records for 2000 to 2012 show about 45 % of the reserve burning every year or every second year, with fire starting around April and peaking from August to October, mostly set by people for farming, honey gathering and hunting. Nothing out of the ordinary is documented for 2026. A correct rule stays quiet.

- Documented start: none (A non-event: seasonal burning inside the park, every dry season.); widely reported: –.
- How to read it: A look-alike, not an event: this park burns every dry season, much of it lit on purpose. Fire inside the boundary is real here and is what version 2.0 opened cases on; the question for version 3.0 is whether an ordinary season stays quiet. Measured on 2026-12-22 from the Suomi NPP record (2012 to 2025) for this box and boundary: the most strong detections within two days was 39 to 158 per year, and 108 in 2026. The window covers the months in which those peaks fall, to stay inside the FIRMS request budget; the rest of the year lies below them.
- Expected: stay quiet. Result: **quiet (correct)**.
- `fires_in_protected@3.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 108 sweep(s), failed in 1, skipped in 0.
  - Failed in 1 sweep(s): fire_history: GFW query failed (502)
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Fire regime in the Niassa Reserve, northern Mozambique (Ribeiro et al., International Journal of Wildland Fire, 2017)](https://doi.org/10.1071/WF17085) (CSIRO Publishing) — MODIS 2000 to 2012: about 45 % of the reserve burned annually or every two years; mean fire return interval 3.29 years; fire activity from April, peaking August to October. Read from the abstract as quoted by search results and by later papers; the full text was not opened..
- API requests: firms 110, wdpa 69, gfw 1.

### Gas flaring, Rumaila and Zubair (Basra, Iraq), August 2026

`rumaila-zubair-flaring-2026-night-fire` · Rumaila and Zubair fields (Basra, Iraq) · box [47,30,47.8,30.8] · replayed 2026-08-01 … 2026-08-21 every 24 h (21 of 21 sweeps).

The Rumaila and Zubair oil fields flare gas every night, beside the cities of Basra and Az Zubayr; flares near Zubair are among the 100 brightest in the world. Steady industrial heat at a settlement is not a fire: a correct rule stays quiet.

- Documented start: none (A non-event: routine gas flaring, every night.); widely reported: –.
- How to read it: Before 2026-10-01 the flare registry cannot be read in a replay (it did not exist), so here the span test and the place's own record have to keep the rule quiet on their own.
- Expected: stay quiet. Result: **quiet (correct)**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 21 sweep(s), failed in 0, skipped in 0.
- Not backtestable — eog-flare-registry: the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-08-01
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [My encounter with gas flares in Iraq](https://blogs.worldbank.org/en/climatechange/my-encounter-gas-flares-iraq) (World Bank Blogs) — Large flares at Rumaila; routine flaring across Iraq.; [Gas Flaring in Iraq](https://science.nasa.gov/earth/earth-observatory/gas-flaring-in-iraq-83178) (NASA Earth Observatory) — Flares near Zubair are among the 100 brightest in the world; routine at oil sites..
- API requests: firms 22.

### Not a park fire: dry-season burning in the Kilombero Valley read as fires in Selous

`kilombero-seasonal-burning-2026` · Selous G.R (TZA) — tile 1/4 · box [36.09,-8.865,37.415,-7.29] · replayed 2026-09-15 … 2026-10-05 every 24 h (21 of 21 sweeps).

The Kilombero floodplain in Tanzania dries out every year and its grass and bush are burned by farmers and herders; the Ramsar site description calls this 'extensive annual burnings'. The valley lies inside the watch box of 'Selous G.R tile 1/4' but outside the reserve. On 28 September 2026 the live system opened and confirmed a case there headed as fires inside the protected area; the audit of 22 December 2026 found that none of the 13 detections was inside the legal boundary (the box is 22 % park). A correct rule stays quiet here.

- Documented start: none (A non-event: seasonal burning outside the park, every dry season. The window is the weeks around the live system's false case of 28 September 2026.); widely reported: –.
- How to read it: The false case is documented in docs/audits/2026-12-22_published-cases.md (case 01a0e96e): fires_in_protected 1.0 tested the box, not the boundary. Version 2.0 counted only detections inside the legal boundary and no longer opened that case, but on 3 October 2026 it opened and confirmed another: 18 detections inside the reserve, 4.2 times the density of its surroundings, seen again the same day by a second VIIRS satellite. Late dry-season fire inside Selous is real and happens every year: the most strong detections inside this boundary and box within two days was 27 to 112 in each year from 2012 to 2025 (Suomi NPP record), and 43 in 2026. Version 3.0 (2026-12-22) opens a case only above the level all but one of those years stayed under, so this must stay quiet.
- Expected: stay quiet. Result: **quiet (correct)**.
- `fires_in_protected@3.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 21 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — gfw-viirs-fires: earlier years are read from today's copy of the archive; past fire detections do not change, but boundaries are today's.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Information Sheet on Ramsar Wetlands: Kilombero Valley Floodplain (site 1173)](https://rsisd10.unepgrid.ch/RISapp/files/RISrep/TZ1173RIS.pdf) (Ramsar Convention) — The floodplain dries in the dry season, 'accompanied by extensive annual burnings of grass and bush land'.; [Kilombero Valley Important Bird Area factsheet](https://datazone.birdlife.org/site/factsheet/kilombero-valley-iba-tanzania) (BirdLife International) — The valley as a separate site outside the game reserve..
- API requests: firms 23, wdpa 1, gfw 1.

### Rice stubble burning, Punjab (India), autumn 2026

`punjab-stubble-burning-2026` · Sangrur and Bathinda districts (Punjab, India) · box [74.8,29.8,76,30.6] · replayed 2026-10-28 … 2026-11-18 every 24 h (22 of 22 sweeps).

After the rice harvest, farmers in Punjab burn the stubble to clear fields for wheat, as they do every autumn: thousands of fires within about three weeks from mid-October, in a plain full of villages and towns. Punjab recorded 7,159 cases by 25 November 2026. A correct rule stays quiet.

- Documented start: none (A non-event: seasonal stubble burning, every autumn.); widely reported: –.
- How to read it: Cropland burning beside settlements, every year: the hardest of the controls for a rule that looks for fire at towns. Field fires are lit by day and are small; the question is whether any group of them is still strong at 01:30.
- Expected: stay quiet. Result: **quiet (correct)**.
- `extreme_fire@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 22 sweep(s), failed in 0, skipped in 0.
- Caveat — geonames-places: settlements and their populations are today's list (GeoNames, retrieved 2026-12-22), not the list of the simulated day.
- Sources: [Stubble Burning in Punjab, India](https://science.nasa.gov/earth/earth-observatory/stubble-burning-in-punjab-india-86982) (NASA Earth Observatory) — Farmers burn the fields 'as they do every fall'; many fires from mid-October for about three weeks.; [Punjab reports 7,159 stubble burning cases; Patiala records 445 incidents; FIRs filed in 265 cases](https://www.thehansindia.com/news/national/punjab-reports-7159-stubble-burning-cases-patiala-records-445-incidents-firs-filed-in-265-cases-1145945) (The Hans India) — 7,159 cases to 25 November 2026; Sangrur 810 and Bathinda 650 among the districts with the most..
- API requests: firms 23.

## What could not be replayed

- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-06-20 (angola-savanna-burning-2026)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-05-15 (arnhem-land-early-dry-season-2026)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2018-11-04 (camp-fire-paradise-2018)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2025-01-03 (eaton-fire-altadena-2025, palisades-fire-2025-one-case, palisades-fire-2025)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2021-07-30 (evia-fire-2021)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-01-10 (gwangyang-steelworks-2026)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2018-05-20 (kilauea-lower-east-rift-2018)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2023-08-04 (lahaina-fire-2023-extreme-fire)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2021-12-26 (marshall-fire-2021)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2018-07-19 (mati-attica-fire-2018)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2023-08-11 (mcdougall-creek-fire-west-kelowna-2023)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2017-06-13 (pedrogao-grande-fire-2017)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2022-09-20 (rumaila-flaring-2022)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2026-08-01 (rumaila-zubair-flaring-2026-night-fire)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2024-02-22 (smokehouse-creek-fire-2024)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2025-03-18 (uiseong-andong-fires-2025)
- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2024-01-29 (valparaiso-vina-del-mar-fires-2024)
- **gee-mapbiomas** — this map was not published before 2025-09-01; the simulated date is 2024-09-14 (sao-felix-do-xingu-fire-season-2024)
- **gee-mapbiomas** — this map was not published before 2025-09-01; the simulated date is 2024-09-28 (velasco-santa-cruz-fires-2024)

