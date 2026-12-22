# Would we have caught it? Backtest results

Generated 2026-12-22 16:48 UTC by `earthdeck backtest`. Each event below was replayed day by day through the production rules with the clock set to the past; no data from after each simulated day was used. How to read and re-run this: [README](../README.md).

- **Documented events (10):** 7 caught (opened and confirmed by a second signal), 2 opened but never confirmed, 0 missed, 1 could not be judged.
- **Controls and known non-events (4):** 1 stayed quiet, 2 opened a false candidate, 1 confirmed a false case, 0 could not be judged.
- **API requests needed** (distinct requests, i.e. what a run with an empty cache sends; a re-run answers them from the cache): firms 487, noaa-cpc 1, eonet 37, nsidc 2, gfw 30, gee 11, noaa-oisst 43, open-meteo 33.

Lag is in days, counted from the documented start of the event and from the day it was widely reported, to the simulated day our sweep acted (negative = before). “Opened” is a candidate; “confirmed” is what could have been published.

## Documented events

| Event | Rule(s) | Result | Opened | Confirmed | Opened: lag vs start / vs reported | Confirmed: lag vs start / vs reported | Second signal | API requests |
|---|---|---|---|---|---|---|---|---|
| Amazon fires 2019: the "Day of Fire" at Novo Progresso and Jamanxim National Forest (2019-07-20 … 2019-08-25) | fires_in_protected@1.0 | caught | 2019-07-23 | 2019-07-26 | -18 / -29 | -15 / -26 | revisit: firms-viirs_noaa20_nrt | firms 11, noaa-cpc 1, eonet 5 |
| Australian Black Summer: the Gospers Mountain fire, Wollemi National Park (2019-10-20 … 2019-11-20) | fires_in_protected@1.0 | caught | 2019-10-27 | 2019-10-28 | +1 / -15 | +2 / -14 | revisit: firms-viirs_noaa20_nrt | firms 12, eonet 3 |
| Pakistan floods 2022: the Indus at Sukkur Barrage (2022-08-01 … 2022-09-12) | indicator_threshold@1.0 | caught | 2022-09-01 | 2022-09-02 | +79 / +7 | +80 / +8 | revisit: glofas-v4 | eonet 3, open-meteo 33 |
| Permian Basin methane super-emitter seen by NASA EMIT, August 2022 (2022-08-10 … 2022-09-10) | methane_anomaly@1.0 | not run | – | – | – / – | – / – | – | – |
| Gas flaring at the Rumaila oil field, Basra (BBC investigation, September 2022) (2022-09-20 … 2022-09-30) | flaring@1.0 | caught | 2022-09-20 | 2022-09-21 | – / -10 | – / -9 | revisit: firms-viirs_noaa20_nrt+viirs_noaa21_nrt | firms 31, eonet 1 |
| Antarctic sea ice record low, February 2023 (2023-01-15 … 2023-02-28) | indicator_threshold@1.0 | caught | 2023-01-15 | 2023-01-16 | -29 / -30 | -28 / -29 | revisit: nsidc-g02135-v4 | eonet 1, nsidc 2 |
| Canada wildfires 2023: the Quebec outbreak at Lebel-sur-Quévillon (2023-05-25 … 2023-06-12) | fires_in_protected@1.0 | caught | 2023-06-02 | 2023-06-03 | +1 / -4 | +2 / -3 | revisit: firms-viirs_noaa20_nrt | firms 13, eonet 3 |
| Florida Keys marine heatwave and coral bleaching, summer 2023 (2023-06-01 … 2023-07-31) | indicator_threshold@1.0 | caught | 2023-07-11 | 2023-07-12 | +27 / -10 | +28 / -9 | revisit: noaa-oisst-v2.1 | eonet 1, noaa-oisst 43 |
| Maui 2023: the Lahaina fire (2023-08-04 … 2023-08-16) | fires_in_protected@1.0 | opened, never confirmed | 2023-08-09 | – | +1 / 0 | – / – | – | firms 16, eonet 9 |
| Deforestation at São Félix do Xingu, dry season 2025 (2025-07-01 … 2025-09-30) | forest_loss@1.0 | opened, never confirmed | 2025-07-01 | – | – / -101 | – / – | – | eonet 1, gfw 4 |

## Controls and known non-events (nothing should be confirmed)

| Place and period | Rule(s) | Result | First false case | Confirmed | Second signal | API requests |
|---|---|---|---|---|---|---|
| Control: Jaú National Park core, fires, one year (2025-11-01 … 2026-10-31) | fires_in_protected@1.0 | quiet (correct) | – | – | – | firms 366 |
| Control: Jaú National Park core, forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@1.0 | false candidate | 2025-11-01 | – | – | eonet 2, gfw 18, gee 3 |
| Control: Salonga National Park core, forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@1.0 | false candidate | 2025-11-01 | – | – | eonet 2, gfw 8, gee 8 |
| Not a park fire: dry-season burning in the Kilombero Valley read as fires in Selous (2026-09-15 … 2026-10-05) | fires_in_protected@1.0 | FALSE CONFIRMATION | 2026-09-15 | 2026-09-19 | revisit: firms-viirs_noaa20_nrt | firms 38, eonet 6 |

## Per event

### Amazon fires 2019: the "Day of Fire" at Novo Progresso and Jamanxim National Forest

`amazon-fires-2019-dia-do-fogo` · Jamanxim National Forest / BR-163 at Novo Progresso (PA, Brazil) · box [-56,-7.6,-55.2,-6.8] · replayed 2019-07-20 … 2019-08-25 every 24 h (7 of 37 sweeps; stopped: every expected rule confirmed).

On 10 and 11 August 2019 fire detections along the BR-163 in south-west Pará jumped: INPE counted 124 fires in the municipality of Novo Progresso on the 10th and 203 on the 11th, after ranchers and land-grabbers had agreed on a 'Dia do Fogo'. Jamanxim National Forest, west of the road, was among the most burned protected areas of 2019. Ten days later smoke darkened São Paulo and the fires became a world story.

- Documented start: 2019-08-10; widely reported: 2019-08-21.
- Expected: detect. Result: **caught**.
- `fires_in_protected@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 7 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire cluster inside Jamanxim National Forest / BR-163 at Novo Progresso (PA, Brazil): 7 hot detections” — opened 2019-07-23, data dated 2019-07-23, confirmed 2019-07-26.
  - Against its surroundings (30 km ring, hot detections per deg²): 10.938 here, 5.547 around, ratio 1.972.
  - Second signal (revisit, firms-viirs_noaa20_nrt): 63 hot detections again on a later pass (2019-07-26).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for VIIRS_NOAA20_NRT, which keeps only recent weeks; counts can differ slightly from what the live feed showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: ['Dia do fogo' em 2019 gerou poucas multas ambientais](https://diariodonordeste.verdesmares.com.br/ultima-hora/pais/dia-do-fogo-em-2019-gerou-poucas-multas-ambientais-1.2975830) (Diário do Nordeste) — INPE counts for Novo Progresso: 124 fires on 10 August 2019, 203 on the 11th (onset).; [Amazônia: semanas depois de 'dia do fogo', floresta ainda queima no Pará](https://www.nationalgeographicbrasil.com/meio-ambiente/2019/08/amazonia-floresta-dia-do-fogo-para-novo-progresso-ibama-queimadas-incendio) (National Geographic Brasil) — Jamanxim National Forest (Novo Progresso) among the protected areas most affected by the 2019 fires.; [Amazon rainforest fires leave São Paulo in the dark](https://news.mongabay.com/2019/08/amazon-rainforest-fires-leave-sao-paulo-in-the-dark/) (Mongabay) — Smoke darkened São Paulo on the afternoon of 19 August 2019 and drew worldwide attention.; [Tens Of Thousands Of Fires Ravage Brazilian Amazon, Where Deforestation Has Spiked](https://www.npr.org/2019/08/21/753140642/tens-of-thousands-of-fires-ravage-brazilian-amazon-where-deforestation-has-spike) (NPR) — Major international coverage on 21 August 2019 (date widely reported)..
- API requests: firms 11, noaa-cpc 1, eonet 5.

### Australian Black Summer: the Gospers Mountain fire, Wollemi National Park

`black-summer-2019-gospers-mountain` · Gospers Mountain, Wollemi National Park (NSW, Australia) · box [150.1,-33.4,150.9,-32.8] · replayed 2019-10-20 … 2019-11-20 every 24 h (9 of 32 sweeps; stopped: every expected rule confirmed).

Lightning lit a fire in remote Wollemi National Park north-west of Sydney on 26 October 2019. It burned for about 15 weeks and more than 500,000 hectares, the largest forest fire from a single ignition recorded in Australia. New South Wales declared a state of emergency on 11 November 2019; on 6 December the fire merged with others into what the press called a 'mega fire'.

- Documented start: 2019-10-26; widely reported: 2019-11-11.
- Expected: detect. Result: **caught**.
- `fires_in_protected@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 9 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire cluster inside Gospers Mountain, Wollemi National Park (NSW, Australia): 14 hot detections” — opened 2019-10-27, data dated 2019-10-27, confirmed 2019-10-28.
  - Against its surroundings (30 km ring, hot detections per deg²): 29.167 here, 8.493 around, ratio 3.434.
  - Second signal (revisit, firms-viirs_noaa20_nrt): 5 hot detections again on a later pass (2019-10-28).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for VIIRS_NOAA20_NRT, which keeps only recent weeks; counts can differ slightly from what the live feed showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [2019/20 NSW Bushfires Coronial Inquiry, Volume 1](https://coroners.nsw.gov.au/documents/reports/bushfires/2019-20-NSW-Bushfires-Coronial-Inquiry-Vol1.pdf) (Coroners Court of New South Wales) — Ignition by lightning in Wollemi National Park on 26 October 2019 (onset); the chapter on the Gospers Mountain fire.; [Bushfire caused by RFS backburn, coroner finds](https://www.bluemountainsgazette.com.au/story/8581107/bushfire-caused-by-rfs-backburn-coroner-finds/) (Blue Mountains Gazette) — The fire began on 26 October 2019 in Wollemi National Park and burnt about 512,600 hectares over 15 weeks.; [NSW Annual Air Quality Statement 2019: bushfires](https://www.environment.nsw.gov.au/topics/air/nsw-air-quality-statements/annual-air-quality-statement-2019/focus-areas/bushfires-2019-air) (NSW Department of Planning and Environment) — State of emergency declared on 11 November 2019 (date widely reported).; [Australia bushfires combine to form 'mega fire' north of Sydney](https://www.aljazeera.com/news/2019/12/06/australia-bushfires-combine-to-form-mega-fire-north-of-sydney/) (Al Jazeera) — International coverage of the merged fire on 6 December 2019..
- API requests: firms 12, eonet 3.

### Pakistan floods 2022: the Indus at Sukkur Barrage

`pakistan-indus-flood-2022` · Indus at Sukkur Barrage (Sindh, Pakistan) · box [68.6,27.43,69.1,27.93] · replayed 2022-08-01 … 2022-09-12 every 24 h (33 of 43 sweeps; stopped: every expected rule confirmed).

Monsoon flooding in Pakistan began in mid-June 2022, affected about 33 million people and killed more than 1,700. A state of emergency was declared on 25 August. On the Indus the flood wave passed Sukkur Barrage in the last days of August with every gate open.

- Documented start: 2022-06-14; widely reported: 2022-08-25.
- Expected: detect. Result: **caught**.
- `indicator_threshold@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 33 sweep(s), failed in 0, skipped in 0.
  - First case: “Indus at Sukkur Barrage (Sindh, Pakistan) is running high: 11,694 m³/s, 2.83× its 10-year average” — opened 2022-09-01, data dated 2022-09-01, confirmed 2022-09-02.
  - Second signal (revisit, glofas-v4): Still 2.78× the period mean on 2022-09-02 (11507 m³/s).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — glofas-discharge: past days are the consolidated GloFAS reanalysis, not the forecast issued on the day.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Flooded Sindh awaits another deluge from north](https://www.dawn.com/news/1707315) (Dawn) — 29 August 2022: Sukkur Barrage with all gates open for the flood; the government has declared an emergency.; [2022 Pakistan floods](https://en.wikipedia.org/wiki/2022_Pakistan_floods) (Wikipedia) — Floods from 14–15 June 2022 (onset); state of emergency declared 25 August 2022 (date widely reported); 33 million affected, 1,739 deaths.; [Pakistan declares emergency as millions affected by floods](https://mb.com.ph/2022/08/27/pakistan-declares-emergency-as-millions-affected-by-floods) (Agence France-Presse via Manila Bulletin) — Wire coverage of the emergency, 26–27 August 2022..
- API requests: eonet 3, open-meteo 33.

### Permian Basin methane super-emitter seen by NASA EMIT, August 2022

`permian-methane-emit-2022` · Permian Basin — Delaware sub-basin (TX/NM, USA) · box [-104.2,31.4,-103.2,32.4] · replayed 2022-08-10 … 2022-09-10 every 24 h (32 of 32 sweeps).

NASA's EMIT instrument on the International Space Station recorded a methane plume about 3 km long south-east of Carlsbad, New Mexico, in the Permian Basin, in August 2022. NASA estimated about 18,300 kg of methane per hour and published it on 25 October 2022.

- Documented start: none (NASA gives the month (August 2022), not the day, and Permian super-emitters recur; no onset day is documented.); widely reported: 2022-10-25.
- Expected: detect. Result: **not run**.
- `methane_anomaly@1.0`: status not run; 0 case(s) opened, 0 confirmed, 0 expired; ran in 0 sweep(s), failed in 0, skipped in 32.
  - Skipped in 32 sweep(s): quota:cdse
- Sources: [Methane 'Super-Emitters' Mapped by NASA's New Earth Space Mission](https://www.jpl.nasa.gov/news/methane-super-emitters-mapped-by-nasas-new-earth-space-mission/) (NASA Jet Propulsion Laboratory) — Published 25 October 2022: plume about 2 miles long south-east of Carlsbad, about 18,300 kg per hour (date widely reported).; [EMIT Spots Methane Hotspots (PIA25592)](https://science.nasa.gov/photojournal/emit-spots-methane-hotspots) (NASA Science Photojournal) — The data were collected by EMIT in August 2022..
- API requests: –.

### Gas flaring at the Rumaila oil field, Basra (BBC investigation, September 2022)

`rumaila-flaring-2022` · Rumaila field (Basra, Iraq) · box [47,30.2,47.6,30.8] · replayed 2022-09-20 … 2022-09-30 every 24 h (2 of 11 sweeps; stopped: every expected rule confirmed).

Rumaila, Iraq's largest oil field, flares more gas than any other oil site in the world according to satellite data. On 30 September 2022 a BBC News Arabic investigation ('Under Poisoned Skies') reported flares within two miles of homes, measured benzene in nearby communities and described high childhood leukaemia rates in North Rumaila. The flaring is continuous and years old.

- Documented start: none (Flaring at Rumaila is chronic: there is no start date. The question is whether the rule sees it at all in the days before the investigation was published.); widely reported: 2022-09-30.
- Expected: detect. Result: **caught**.
- `flaring@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 2 sweep(s), failed in 0, skipped in 0.
  - First case: “Persistent flaring near Rumaila field (Basra, Iraq): 17 cluster(s), up to 30 nights” — opened 2022-09-20, data dated 2022-09-20, confirmed 2022-09-21.
  - Second signal (revisit, firms-viirs_noaa20_nrt+viirs_noaa21_nrt): Night-time heat with FRP ≥ 5 MW again at the flagged cluster on a later pass (2022-09-21).
- Not backtestable — eog-vnf-annual: the 2024 flare summary was published 2025-07-30, after the simulated date 2022-09-20
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: no VIIRS_NOAA21 data is served for 2022-08 (sensor not flying yet, or outside the archive); the query returned nothing for it.
- Caveat — firms: no VIIRS_NOAA21 data is served for 2022-09 (sensor not flying yet, or outside the archive); the query returned nothing for it.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for VIIRS_NOAA20_NRT, which keeps only recent weeks; counts can differ slightly from what the live feed showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [BP in oil field where 'cancer is rife'](https://www.the-star.co.ke/news/world/2022-09-30-bp-in-oil-field-where-cancer-is-rife/) (The Star (Kenya), reprinting BBC News) — Published 30 September 2022: Rumaila flares more gas than any other oil site; flares less than two miles from towns (date widely reported).; [How a BBC investigation exposed the impact of gas flaring on Iraqi communities](https://gijn.org/stories/how-a-bbc-investigation-exposed-the-impact-of-gas-flaring-on-iraqi-communities/) (Global Investigative Journalism Network) — The investigation's methods: air monitoring near four fields including Rumaila, and the leaked health ministry report.; [Big Oil in Iraq](https://projects.unearthed.greenpeace.org/big-oil-iraq/) (Unearthed (Greenpeace UK)) — Flaring at Rumaila and the companies' unreported emissions..
- API requests: firms 31, eonet 1.

### Antarctic sea ice record low, February 2023

`antarctic-sea-ice-record-2023` · Antarctic sea ice · box [-180,-90,180,-50] · replayed 2023-01-15 … 2023-02-28 every 24 h (2 of 45 sweeps; stopped: every expected rule confirmed).

On 13 February 2023 Antarctic sea-ice extent fell to 1.91 million km², below the previous satellite-era record low of 1.92 million km² set on 25 February 2022. It reached its minimum of 1.79 million km² on 21 February 2023.

- Documented start: 2023-02-13; widely reported: 2023-02-14.
- Expected: detect. Result: **caught**.
- `indicator_threshold@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 2 sweep(s), failed in 0, skipped in 0.
  - First case: “Antarctic sea ice is below the lowest tenth of past years — 3.40 M km², 1.02 M km² under the p10 line” — opened 2023-01-15, data dated 2023-01-14, confirmed 2023-01-16.
  - Second signal (revisit, nsidc-g02135-v4): Antarctic extent still below p10 on a later day: 3.355 M km² vs p10 4.306 M km² (2023-01-15).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — nsidc-sea-ice: the file holds today's (final, reprocessed) extents; the near-real-time value published on the day can differ in the second decimal.
- Sources: [Antarctic sea ice extent sets a new record low](https://nsidc.org/sea-ice-today/analyses/antarctic-sea-ice-extent-sets-new-record-low) (National Snow and Ice Data Center) — Published 14 February 2023: extent fell to 1.91 million km² on 13 February, below the 2022 record (onset and date widely reported).; [Antarctic Sea Ice Reaches Another Record Low](https://science.nasa.gov/earth/earth-observatory/antarctic-sea-ice-reaches-another-record-low-151093/) (NASA Earth Observatory) — Minimum of 1.79 million km² on 21 February 2023..
- API requests: eonet 1, nsidc 2.

### Canada wildfires 2023: the Quebec outbreak at Lebel-sur-Quévillon

`canada-wildfires-2023-quebec` · Forest around Lebel-sur-Quévillon (Quebec, Canada) · box [-77.8,48.8,-76.4,49.6] · replayed 2023-05-25 … 2023-06-12 every 24 h (10 of 19 sweeps; stopped: every expected rule confirmed).

At the beginning of June 2023 scores of new fires, many lit by lightning, broke out across Quebec; more than 150 were active by 5 June. About 2,000 residents of Lebel-sur-Quévillon were ordered out on the evening of Friday 2 June. Smoke from these fires reached New York on 6 and 7 June, where air quality was the worst of any large city in the world.

- Documented start: 2023-06-01; widely reported: 2023-06-06.
- Expected: detect. Result: **caught**.
- `fires_in_protected@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 10 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire cluster inside Forest around Lebel-sur-Quévillon (Quebec, Canada): 139 hot detections” — opened 2023-06-02, data dated 2023-06-02, confirmed 2023-06-03.
  - Against its surroundings (30 km ring, hot detections per deg²): 124.107 here, 97.464 around, ratio 1.273.
  - Second signal (revisit, firms-viirs_noaa20_nrt): 95 hot detections again on a later pass (2023-06-03).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for VIIRS_NOAA20_NRT, which keeps only recent weeks; counts can differ slightly from what the live feed showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Fires Burn Across Quebec](https://science.nasa.gov/earth/earth-observatory/fires-burn-across-quebec-151430/) (NASA Earth Observatory) — Scores of new fires at the beginning of June 2023, some lit by lightning; more than 150 active on 5 June (onset).; [Forest fires in Northern Quebec: Another 2,000 evacuated from their homes](https://montreal.ctvnews.ca/forest-fires-in-northern-quebec-another-2-000-evacuated-from-their-homes-1.6426008) (CTV News Montreal) — Mandatory evacuation of about 2,000 residents of Lebel-sur-Quévillon on a Friday evening (2 June 2023).; [Smoke Smothers the Northeast](https://science.nasa.gov/earth/earth-observatory/smoke-smothers-the-northeast-151433/) (NASA Earth Observatory) — Quebec smoke over the north-eastern United States; New York's record particulate readings on 6 and 7 June 2023 (date widely reported)..
- API requests: firms 13, eonet 3.

### Florida Keys marine heatwave and coral bleaching, summer 2023

`florida-keys-marine-heatwave-2023` · Florida Keys reef tract (USA) · box [-81.5,24,-80.5,25] · replayed 2023-06-01 … 2023-07-31 every 24 h (42 of 61 sweeps; stopped: every expected rule confirmed).

Sea-surface temperature in the Florida Keys crossed the bleaching threshold in mid-June 2023, weeks earlier than in past bleaching years. NOAA Coral Reef Watch issued a bleaching warning on 14 June, Alert Level 1 on 6 July and Alert Level 2, its highest, on 16 July; alerts stayed active through September. Corals were bleaching and dying by mid-July, in the hottest water of the satellite record.

- Documented start: 2023-06-14; widely reported: 2023-07-21.
- Expected: detect. Result: **caught**.
- `indicator_threshold@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 42 sweep(s), failed in 0, skipped in 0.
  - First case: “Marine heatwave at Florida Keys reef tract (USA): the sea surface is 1.6 °C warmer than normal, 5 days running” — opened 2023-07-11, data dated 2023-07-10, confirmed 2023-07-12.
  - Second signal (revisit, noaa-oisst-v2.1): Still 1.82 °C above normal on 2023-07-11 (6 days running).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — noaa-oisst: the archive holds the final analysis; the preliminary value published a day after each date (and replaced two weeks later) can differ by a few tenths of a degree.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Too hot to handle? The impact of the 2023 marine heatwave on Florida Keys coral](https://www.frontiersin.org/articles/10.3389/fmars.2024.1489273/full) (Frontiers in Marine Science (Neely et al., 2024)) — Bleaching warning 14 June 2023, Alert Level 1 on 6 July, Alert Level 2 on 16 July (onset = the warning).; [Florida Keys coral reefs are already bleaching as water temperatures hit record highs, scientists say](https://www.nbcnews.com/science/environment/florida-keys-coral-reefs-are-already-bleaching-water-temperatures-hit-rcna95619) (Associated Press via NBC News) — Published 21 July 2023: bleaching weeks earlier than normal, surface water about 91 °F (date widely reported).; [Extreme ocean temperatures are affecting Florida's coral reef](https://nesdis.noaa.gov/news/extreme-ocean-temperatures-are-affecting-floridas-coral-reef) (NOAA NESDIS) — All of the Florida Keys at Alert Level 2 in August 2023; record satellite sea-surface temperatures..
- API requests: eonet 1, noaa-oisst 43.

### Maui 2023: the Lahaina fire

`maui-lahaina-fire-2023` · Lahaina, West Maui (Hawaii, USA) · box [-156.75,20.8,-156.55,21] · replayed 2023-08-04 … 2023-08-16 every 24 h (13 of 13 sweeps).

A brush fire near Lahainaluna Road was reported at about 06:35 HST on 8 August 2023 and declared contained that morning. At 14:55 HST a fire broke out again in the same area and, driven by strong winds, burned through the town of Lahaina that afternoon and night. 101 people died. In UTC the afternoon fire began at 00:55 on 9 August.

- Documented start: 2023-08-08; widely reported: 2023-08-09.
- Expected: detect. Result: **opened, never confirmed**.
- `fires_in_protected@1.0`: status opened; 1 case(s) opened, 0 confirmed, 0 expired; ran in 13 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire cluster inside Lahaina, West Maui (Hawaii, USA): 21 hot detections” — opened 2023-08-09, data dated 2023-08-09, not confirmed.
  - Against its surroundings (30 km ring, hot detections per deg²): 525 here, 102.325 around, ratio 5.131.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for VIIRS_NOAA20_NRT, which keeps only recent weeks; counts can differ slightly from what the live feed showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Lahaina, Hawaii fire timeline report](https://www.usfa.fema.gov/blog/lahaina-hawaii-fire-timeline-report/) (U.S. Fire Administration) — The fire began at 14:55 HST on 8 August 2023 and the timeline runs to 08:30 on 9 August; 101 deaths (onset).; [Lahaina Fire Comprehensive Timeline Report released by the Attorney General of Hawaii](https://fsri.org/research-update/lahaina-fire-comprehensive-timeline-report-released-attorney-general-hawaii) (UL Fire Safety Research Institute) — The official timeline (released 17 April 2024): morning fire 06:34–14:17, afternoon fire from 14:55 HST on 8 August to 9 August.; [Maui wildfires timeline: how the fires created chaos](https://www.nbcnews.com/news/us-news/maui-wildfires-timeline-fires-created-chaos-rcna99967) (NBC News) — How the fire was reported as it happened, 8 and 9 August 2023 (date widely reported)..
- API requests: firms 16, eonet 9.

### Deforestation at São Félix do Xingu, dry season 2025

`sao-felix-do-xingu-deforestation-2025` · São Félix do Xingu (PA) · box [-52.4,-6.9,-51.9,-6.4] · replayed 2025-07-01 … 2025-09-30 every 168 h (14 of 14 sweeps).

São Félix do Xingu (Pará) is one of the most cleared municipalities of the Brazilian Amazon. Imazon's quarterly report for April to June 2025 ranked the Triunfo do Xingu Environmental Protection Area, which lies between São Félix do Xingu and Altamira, as the protected area under the most deforestation pressure in the Amazon (15 cells with clearing inside it); it has led that ranking for years. Clearing peaks in the dry season, June to September.

- Documented start: none (Clearing here is chronic and seasonal; no single start date is documented. The question is whether the rule opens and confirms a case during the 2025 dry season.); widely reported: 2025-10-10.
- Expected: detect. Result: **opened, never confirmed**.
- `forest_loss@1.0`: status opened; 1 case(s) opened, 0 confirmed, 0 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
  - First case: “Forest loss, São Félix do Xingu (PA): 229.58 ha in 90 d” — opened 2025-07-01, data dated 2025-07-01, not confirmed.
  - Against its surroundings (25 km ring, alert ha per deg², ring without the area itself): 918.32 here, 2229.008 around, ratio 0.412.
- Not backtestable — gee-mapbiomas: this map was not published before 2025-09-01; the simulated date is 2025-07-01
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Terra Indígena Munduruku volta a ser pressionada pelo desmatamento](https://agenciabrasil.ebc.com.br/meio-ambiente/noticia/2025-10/terra-indigena-munduruku-volta-ser-pressionada-pelo-desmatamento) (Agência Brasil) — Published 10 October 2025: Imazon's 'Ameaça e Pressão' report for April–June 2025; APA Triunfo do Xingu the most pressured protected area, 15 cells (date widely reported).; [Menos de três meses após retirada de garimpeiros, desmatamento volta a ameaçar TI Munduruku](https://www.brasildefato.com.br/2025/10/09/menos-de-tres-meses-apos-retirada-de-garimpeiros-desmatamento-volta-a-ameacar-ti-munduruku/) (Brasil de Fato) — APA Triunfo do Xingu, between Altamira and São Félix do Xingu, most pressured protected area in April–June 2025.; [The Amazon ends 2024 with a 7% drop in deforestation, but a 497% increase in degradation](https://imazon.org.br/en/imprensa/the-amazon-ends-2024-with-a-7-drop-in-deforestation-but-a-497-increase-in-degradation/) (Imazon) — São Félix do Xingu led Imazon's 2024 ranking of municipalities by forest degradation..
- API requests: eonet 1, gfw 4.

### Control: Jaú National Park core, fires, one year

`control-jau-fires` · Jaú National Park core (AM, Brazil) · box [-62.5,-2.2,-62,-1.7] · replayed 2025-11-01 … 2026-10-31 every 24 h (365 of 365 sweeps).

An intact, remote forest core in the central Amazon. No large fire is expected inside it; a case here counts against fires_in_protected.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- Expected: stay quiet. Result: **quiet (correct)**.
- `fires_in_protected@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 365 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for VIIRS_NOAA20_NRT, which keeps only recent weeks; counts can differ slightly from what the live feed showed.
- Sources: [Central Amazon Conservation Complex](https://whc.unesco.org/en/list/998) (UNESCO World Heritage Centre) — Jaú National Park as the core of the largest protected area of the Amazon basin: a place where nothing should fire..
- API requests: firms 366.

### Control: Jaú National Park core, forest loss, one year

`control-jau-forest` · Jaú National Park core (AM, Brazil) · box [-62.5,-2.2,-62,-1.7] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

The same forest core, watched for deforestation alerts. Radar alerts on seasonally flooded forest are a known source of noise here; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- Expected: stay quiet. Result: **false candidate**.
- `forest_loss@1.0`: status opened; 2 case(s) opened, 0 confirmed, 1 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
  - First case: “Forest loss, Jaú National Park core (AM, Brazil): 80.7 ha in 90 d” — opened 2025-11-01, data dated 2025-11-01, not confirmed.
  - Against its surroundings (25 km ring, alert ha per deg², ring without the area itself): 322.8 here, 242.609 around, ratio 1.331.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — gee-forest-change: the alert layers are today's (alert dates are honoured, later confidence upgrades are not undone; GLAD-S2 keeps about two years), on the Sentinel-2 archive as reprocessed since.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Central Amazon Conservation Complex](https://whc.unesco.org/en/list/998) (UNESCO World Heritage Centre) — Jaú National Park as the core of the largest protected area of the Amazon basin: a place where nothing should fire..
- API requests: eonet 2, gfw 18, gee 3.

### Control: Salonga National Park core, forest loss, one year

`control-salonga-forest` · Salonga National Park core (DRC) · box [20.9,-2.4,21.4,-1.9] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

Africa's largest tropical rainforest reserve, reachable mainly by river. No clearing is expected in its core; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- Expected: stay quiet. Result: **false candidate**.
- `forest_loss@1.0`: status opened; 2 case(s) opened, 0 confirmed, 1 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
  - First case: “Forest loss, Salonga National Park core (DRC): 106.32 ha in 90 d” — opened 2025-11-01, data dated 2025-11-01, not confirmed.
  - Against its surroundings (25 km ring, alert ha per deg², ring without the area itself): 425.28 here, 245.312 around, ratio 1.734.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — gee-forest-change: the alert layers are today's (alert dates are honoured, later confidence upgrades are not undone; GLAD-S2 keeps about two years), on the Sentinel-2 archive as reprocessed since.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Salonga National Park](https://whc.unesco.org/en/list/280) (UNESCO World Heritage Centre) — Africa's largest tropical rainforest reserve, very isolated: a place where nothing should fire..
- API requests: eonet 2, gfw 8, gee 8.

### Not a park fire: dry-season burning in the Kilombero Valley read as fires in Selous

`kilombero-seasonal-burning-2026` · Selous G.R (TZA) — tile 1/4 · box [36.09,-8.865,37.415,-7.29] · replayed 2026-09-15 … 2026-10-05 every 24 h (21 of 21 sweeps).

The Kilombero floodplain in Tanzania dries out every year and its grass and bush are burned by farmers and herders; the Ramsar site description calls this 'extensive annual burnings'. The valley lies inside the watch box of 'Selous G.R tile 1/4' but outside the reserve. On 28 September 2026 the live system opened and confirmed a case there headed as fires inside the protected area; the audit of 22 December 2026 found that none of the 13 detections was inside the legal boundary (the box is 22 % park). A correct rule stays quiet here.

- Documented start: none (A non-event: seasonal burning outside the park, every dry season. The window is the weeks around the live system's false case of 28 September 2026.); widely reported: –.
- Expected: stay quiet. Result: **FALSE CONFIRMATION**.
- `fires_in_protected@1.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 21 sweep(s), failed in 0, skipped in 0.
  - First case: “Fire cluster inside Selous G.R (TZA) — tile 1/4: 7 hot detections” — opened 2026-09-15, data dated 2026-09-15, confirmed 2026-09-19.
  - Against its surroundings (30 km ring, hot detections per deg²): 3.354 here, 2.526 around, ratio 1.328.
  - Second signal (revisit, firms-viirs_noaa20_nrt): 10 hot detections again on a later pass (2026-09-19).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for VIIRS_NOAA20_NRT, which keeps only recent weeks; counts can differ slightly from what the live feed showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Information Sheet on Ramsar Wetlands: Kilombero Valley Floodplain (site 1173)](https://rsisd10.unepgrid.ch/RISapp/files/RISrep/TZ1173RIS.pdf) (Ramsar Convention) — The floodplain dries in the dry season, 'accompanied by extensive annual burnings of grass and bush land'.; [Kilombero Valley Important Bird Area factsheet](https://datazone.birdlife.org/site/factsheet/kilombero-valley-iba-tanzania) (BirdLife International) — The valley as a separate site outside the game reserve..
- API requests: firms 38, eonet 6.

## What could not be replayed

- **eog-vnf-annual** — the 2024 flare summary was published 2025-07-30, after the simulated date 2022-09-20 (rumaila-flaring-2022)
- **gee-mapbiomas** — this map was not published before 2025-09-01; the simulated date is 2025-07-01 (sao-felix-do-xingu-deforestation-2025)

