# Would we have caught it? Backtest results

Generated 2026-12-22 17:55 UTC by `earthdeck backtest`. Each event below was replayed day by day through the production rules with the clock set to the past; no data from after each simulated day was used. How to read and re-run this: [README](../README.md).

- **Documented events (11):** 6 caught (opened and confirmed by a second signal), 0 opened but never confirmed, 3 missed, 2 could not be judged.
- **Controls and known non-events (4):** 1 stayed quiet, 2 opened a false candidate, 1 confirmed a false case, 0 could not be judged.
- **API requests needed** (distinct requests, i.e. what a run with an empty cache sends; a re-run answers them from the cache): firms 519, wdpa 7, noaa-cpc 3, eonet 12, nsidc 1, osisaf 1, gfw 86, gee 16, noaa-crw 179, noaa-oisst 11, open-meteo 935, noaa-psl 118.

Lag is in days, counted from the documented start of the event and from the day it was widely reported, to the simulated day our sweep acted (negative = before). “Opened” is a candidate; “confirmed” is what could have been published.

## Documented events

| Event | Rule(s) | Result | Opened | Confirmed | Opened: lag vs start / vs reported | Confirmed: lag vs start / vs reported | Second signal | API requests |
|---|---|---|---|---|---|---|---|---|
| Amazon fires 2019: the "Day of Fire" at Novo Progresso and Jamanxim National Forest (2019-07-20 … 2019-08-25) | fires_in_protected@2.0 | caught | 2019-07-23 | 2019-07-23 | -18 / -29 | -18 / -29 | sensor: firms-viirs-snpp | firms 13, wdpa 2, noaa-cpc 1, eonet 1 |
| Australian Black Summer: the Gospers Mountain fire, Wollemi National Park (2019-10-20 … 2019-11-20) | fires_in_protected@2.0 | caught | 2019-10-27 | 2019-10-27 | +1 / -15 | +1 / -15 | sensor: firms-viirs-snpp | firms 16, wdpa 1, eonet 1 |
| Pakistan floods 2022: the rain over upper Sindh (2022-07-01 … 2022-09-12) | weather_extreme@2.0 | caught | 2022-07-06 | 2022-08-25 | +22 / -50 | +72 / 0 | provider: ecmwf-era5 | noaa-psl 118, noaa-cpc 1, eonet 2, open-meteo 32 |
| Pakistan floods 2022: the Indus at Sukkur Barrage (2022-08-01 … 2022-09-12) | indicator_threshold@2.0 | MISSED | – | – | – / – | – / – | – | open-meteo 903 |
| Permian Basin methane super-emitter seen by NASA EMIT, August 2022 (2022-08-10 … 2022-09-10) | methane_anomaly@1.0 | not run | – | – | – / – | – / – | – | – |
| Gas flaring at the Rumaila oil field, Basra (BBC investigation, September 2022) (2022-09-20 … 2022-09-30) | flaring@2.0 | not backtestable | – | – | – / – | – / – | – | firms 40 |
| Antarctic sea ice record low, February 2023 (2023-01-15 … 2023-02-28) | indicator_threshold@2.0 | caught | 2023-01-15 | 2023-01-15 | -29 / -30 | -29 / -30 | provider: osisaf-sea-ice-index-v3 | nsidc 1, noaa-cpc 1, eonet 1, osisaf 1 |
| Canada wildfires 2023: the Quebec outbreak at Lebel-sur-Quévillon (2023-05-25 … 2023-06-12) | fires_in_protected@2.0 | caught | 2023-06-03 | 2023-06-03 | +2 / -3 | +2 / -3 | sensor: firms-viirs-noaa21 | firms 28, wdpa 2, eonet 1 |
| Florida Keys marine heatwave and coral bleaching, summer 2023 (2023-06-01 … 2023-07-31) | indicator_threshold@2.0 | caught | 2023-07-17 | 2023-07-17 | +33 / -4 | +33 / -4 | sensor: noaa-oisst-v2.1 | eonet 1, noaa-crw 179, noaa-oisst 11 |
| Maui 2023: the Lahaina fire (2023-08-04 … 2023-08-16) | fires_in_protected@2.0 | MISSED | – | – | – / – | – / – | – | firms 14, wdpa 2 |
| Deforestation at São Félix do Xingu, dry season 2025 (2025-07-01 … 2025-09-30) | forest_loss@1.0 | MISSED | – | – | – / – | – / – | – | gfw 56, gee 1 |

## Controls and known non-events (nothing should be confirmed)

| Place and period | Rule(s) | Result | First false case | Confirmed | Second signal | API requests |
|---|---|---|---|---|---|---|
| Control: Jaú National Park core, fires, one year (2025-11-01 … 2026-10-31) | fires_in_protected@2.0 | quiet (correct) | – | – | – | firms 366 |
| Control: Jaú National Park core, forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@1.0 | false candidate | 2025-12-27 | – | – | eonet 2, gfw 22, gee 7 |
| Control: Salonga National Park core, forest loss, one year (2025-11-01 … 2026-10-31) | forest_loss@1.0 | false candidate | 2025-11-01 | – | – | eonet 2, gfw 8, gee 8 |
| Not a park fire: dry-season burning in the Kilombero Valley read as fires in Selous (2026-09-15 … 2026-10-05) | fires_in_protected@2.0 | FALSE CONFIRMATION | 2026-10-03 | 2026-10-03 | sensor: firms-viirs-noaa21 | firms 42, eonet 1 |

## Per event

### Amazon fires 2019: the "Day of Fire" at Novo Progresso and Jamanxim National Forest

`amazon-fires-2019-dia-do-fogo` · Jamanxim National Forest / BR-163 at Novo Progresso (PA, Brazil) · box [-56,-7.6,-55.2,-6.8] · replayed 2019-07-20 … 2019-08-25 every 24 h (4 of 37 sweeps; stopped: every expected rule confirmed).

On 10 and 11 August 2019 fire detections along the BR-163 in south-west Pará jumped: INPE counted 124 fires in the municipality of Novo Progresso on the 10th and 203 on the 11th, after ranchers and land-grabbers had agreed on a 'Dia do Fogo'. Jamanxim National Forest, west of the road, was among the most burned protected areas of 2019. Ten days later smoke darkened São Paulo and the fires became a world story.

- Documented start: 2019-08-10; widely reported: 2019-08-21.
- How to read it: The box is drawn by hand around the forest west of the BR-163 at Novo Progresso; it is not the legal boundary. The window opens three weeks before the Day of Fire on purpose: if the rule fires on ordinary dry-season burning first, the report shows a negative lag.
- Expected: detect. Result: **caught**.
- `fires_in_protected@2.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 4 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Floresta Nacional Do Jamanxim: 7 hot detections” — opened 2019-07-23, data dated 2019-07-23, confirmed 2019-07-23.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 1.668 here, 0 around.
  - Second signal (sensor, firms-viirs-snpp): 3 detections of 20 MW or more by VIIRS on Suomi NPP, 2019-07-23, inside Floresta Nacional Do Jamanxim and within 5 km of the first ones (median 0.2 km, farthest 0.3 km; closest in time 0.9 h apart).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: ['Dia do fogo' em 2019 gerou poucas multas ambientais](https://diariodonordeste.verdesmares.com.br/ultima-hora/pais/dia-do-fogo-em-2019-gerou-poucas-multas-ambientais-1.2975830) (Diário do Nordeste) — INPE counts for Novo Progresso: 124 fires on 10 August 2019, 203 on the 11th (onset).; [Amazônia: semanas depois de 'dia do fogo', floresta ainda queima no Pará](https://www.nationalgeographicbrasil.com/meio-ambiente/2019/08/amazonia-floresta-dia-do-fogo-para-novo-progresso-ibama-queimadas-incendio) (National Geographic Brasil) — Jamanxim National Forest (Novo Progresso) among the protected areas most affected by the 2019 fires.; [Amazon rainforest fires leave São Paulo in the dark](https://news.mongabay.com/2019/08/amazon-rainforest-fires-leave-sao-paulo-in-the-dark/) (Mongabay) — Smoke darkened São Paulo on the afternoon of 19 August 2019 and drew worldwide attention.; [Tens Of Thousands Of Fires Ravage Brazilian Amazon, Where Deforestation Has Spiked](https://www.npr.org/2019/08/21/753140642/tens-of-thousands-of-fires-ravage-brazilian-amazon-where-deforestation-has-spike) (NPR) — Major international coverage on 21 August 2019 (date widely reported)..
- API requests: firms 13, wdpa 2, noaa-cpc 1, eonet 1.

### Australian Black Summer: the Gospers Mountain fire, Wollemi National Park

`black-summer-2019-gospers-mountain` · Gospers Mountain, Wollemi National Park (NSW, Australia) · box [150.1,-33.4,150.9,-32.8] · replayed 2019-10-20 … 2019-11-20 every 24 h (8 of 32 sweeps; stopped: every expected rule confirmed).

Lightning lit a fire in remote Wollemi National Park north-west of Sydney on 26 October 2019. It burned for about 15 weeks and more than 500,000 hectares, the largest forest fire from a single ignition recorded in Australia. New South Wales declared a state of emergency on 11 November 2019; on 6 December the fire merged with others into what the press called a 'mega fire'.

- Documented start: 2019-10-26; widely reported: 2019-11-11.
- How to read it: 'Widely reported' is the state-wide emergency declaration, not a story about this one fire; the fire itself made international headlines on 6 December.
- Expected: detect. Result: **caught**.
- `fires_in_protected@2.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 8 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Wollemi: 14 hot detections” — opened 2019-10-27, data dated 2019-10-27, confirmed 2019-10-27.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 5.586 here, 0 around.
  - Second signal (sensor, firms-viirs-snpp): 13 detections of 20 MW or more by VIIRS on Suomi NPP, 2019-10-27, inside Wollemi and within 5 km of the first ones (median 0.3 km, farthest 0.8 km; closest in time 0.8 h apart).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_SNPP_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [2019/20 NSW Bushfires Coronial Inquiry, Volume 1](https://coroners.nsw.gov.au/documents/reports/bushfires/2019-20-NSW-Bushfires-Coronial-Inquiry-Vol1.pdf) (Coroners Court of New South Wales) — Ignition by lightning in Wollemi National Park on 26 October 2019 (onset); the chapter on the Gospers Mountain fire.; [Bushfire caused by RFS backburn, coroner finds](https://www.bluemountainsgazette.com.au/story/8581107/bushfire-caused-by-rfs-backburn-coroner-finds/) (Blue Mountains Gazette) — The fire began on 26 October 2019 in Wollemi National Park and burnt about 512,600 hectares over 15 weeks.; [NSW Annual Air Quality Statement 2019: bushfires](https://www.environment.nsw.gov.au/topics/air/nsw-air-quality-statements/annual-air-quality-statement-2019/focus-areas/bushfires-2019-air) (NSW Department of Planning and Environment) — State of emergency declared on 11 November 2019 (date widely reported).; [Australia bushfires combine to form 'mega fire' north of Sydney](https://www.aljazeera.com/news/2019/12/06/australia-bushfires-combine-to-form-mega-fire-north-of-sydney/) (Al Jazeera) — International coverage of the merged fire on 6 December 2019..
- API requests: firms 16, wdpa 1, eonet 1.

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

`canada-wildfires-2023-quebec` · Forest around Lebel-sur-Quévillon (Quebec, Canada) · box [-77.8,48.8,-76.4,49.6] · replayed 2023-05-25 … 2023-06-12 every 24 h (10 of 19 sweeps; stopped: every expected rule confirmed).

At the beginning of June 2023 scores of new fires, many lit by lightning, broke out across Quebec; more than 150 were active by 5 June. About 2,000 residents of Lebel-sur-Quévillon were ordered out on the evening of Friday 2 June. Smoke from these fires reached New York on 6 and 7 June, where air quality was the worst of any large city in the world.

- Documented start: 2023-06-01; widely reported: 2023-06-06.
- How to read it: A plain box around the town, not drawn for a protected area: fires_in_protected 2.0 can only open a case here through whichever designated area in the box holds the detections. The onset is NASA's 'beginning of June'; 2 June is inferred from 'Friday evening' in the CTV report.
- Expected: detect. Result: **caught**.
- `fires_in_protected@2.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 10 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Proposed marais du lac Parent Biodiversity Reserve: 8 hot detections” — opened 2023-06-03, data dated 2023-06-03, confirmed 2023-06-03.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 128.205 here, 21.333 around, ratio 6.01.
  - Second signal (sensor, firms-viirs-noaa21): 16 detections of 20 MW or more by VIIRS on NOAA-21, 2023-06-03, inside Proposed marais du lac Parent Biodiversity Reserve and within 5 km of the first ones (median 0.4 km, farthest 1 km; closest in time 0.4 h apart).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — firms: VIIRS_NOAA21_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Fires Burn Across Quebec](https://science.nasa.gov/earth/earth-observatory/fires-burn-across-quebec-151430/) (NASA Earth Observatory) — Scores of new fires at the beginning of June 2023, some lit by lightning; more than 150 active on 5 June (onset).; [Forest fires in Northern Quebec: Another 2,000 evacuated from their homes](https://montreal.ctvnews.ca/forest-fires-in-northern-quebec-another-2-000-evacuated-from-their-homes-1.6426008) (CTV News Montreal) — Mandatory evacuation of about 2,000 residents of Lebel-sur-Quévillon on a Friday evening (2 June 2023).; [Smoke Smothers the Northeast](https://science.nasa.gov/earth/earth-observatory/smoke-smothers-the-northeast-151433/) (NASA Earth Observatory) — Quebec smoke over the north-eastern United States; New York's record particulate readings on 6 and 7 June 2023 (date widely reported)..
- API requests: firms 28, wdpa 2, eonet 1.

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

### Maui 2023: the Lahaina fire

`maui-lahaina-fire-2023` · Lahaina, West Maui (Hawaii, USA) · box [-156.75,20.8,-156.55,21] · replayed 2023-08-04 … 2023-08-16 every 24 h (13 of 13 sweeps).

A brush fire near Lahainaluna Road was reported at about 06:35 HST on 8 August 2023 and declared contained that morning. At 14:55 HST a fire broke out again in the same area and, driven by strong winds, burned through the town of Lahaina that afternoon and night. 101 people died. In UTC the afternoon fire began at 00:55 on 9 August.

- Documented start: 2023-08-08; widely reported: 2023-08-09.
- How to read it: A town, not a protected area, and a fire that did its damage in about twelve hours. fires_in_protected 1.0 counted detections anywhere in the box; 2.0 counts only those inside a legal boundary, so a miss here says the rule does not watch towns, not that the satellites saw nothing. Dates in the report are UTC days; the onset is the local (HST) date.
- Expected: detect. Result: **MISSED**.
- `fires_in_protected@2.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 13 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Lahaina, Hawaii fire timeline report](https://www.usfa.fema.gov/blog/lahaina-hawaii-fire-timeline-report/) (U.S. Fire Administration) — The fire began at 14:55 HST on 8 August 2023 and the timeline runs to 08:30 on 9 August; 101 deaths (onset).; [Lahaina Fire Comprehensive Timeline Report released by the Attorney General of Hawaii](https://fsri.org/research-update/lahaina-fire-comprehensive-timeline-report-released-attorney-general-hawaii) (UL Fire Safety Research Institute) — The official timeline (released 17 April 2024): morning fire 06:34–14:17, afternoon fire from 14:55 HST on 8 August to 9 August.; [Maui wildfires timeline: how the fires created chaos](https://www.nbcnews.com/news/us-news/maui-wildfires-timeline-fires-created-chaos-rcna99967) (NBC News) — How the fire was reported as it happened, 8 and 9 August 2023 (date widely reported)..
- API requests: firms 14, wdpa 2.

### Deforestation at São Félix do Xingu, dry season 2025

`sao-felix-do-xingu-deforestation-2025` · São Félix do Xingu (PA) · box [-52.4,-6.9,-51.9,-6.4] · replayed 2025-07-01 … 2025-09-30 every 168 h (14 of 14 sweeps).

São Félix do Xingu (Pará) is one of the most cleared municipalities of the Brazilian Amazon. Imazon's quarterly report for April to June 2025 ranked the Triunfo do Xingu Environmental Protection Area, which lies between São Félix do Xingu and Altamira, as the protected area under the most deforestation pressure in the Amazon (15 cells with clearing inside it); it has led that ranking for years. Clearing peaks in the dry season, June to September.

- Documented start: none (Clearing here is chronic and seasonal; no single start date is documented. The question is whether the rule opens and confirms a case during the 2025 dry season.); widely reported: 2025-10-10.
- How to read it: Stepped weekly to stay inside the Global Forest Watch and Earth Engine daily quotas. The watched box is the watchlist's (0.5° by the town); how much of it lies inside the Triunfo do Xingu protection area is UNCONFIRMED. Since 2026-12-22 forest_loss opens a case only where alerts are at least 1.5 times as dense as in the surrounding 25 km; in a municipality where the whole region is being cleared that test can fail by design.
- Expected: detect. Result: **MISSED**.
- `forest_loss@1.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
- Not backtestable — gee-mapbiomas: this map was not published before 2025-09-01; the simulated date is 2025-07-01
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Sources: [Terra Indígena Munduruku volta a ser pressionada pelo desmatamento](https://agenciabrasil.ebc.com.br/meio-ambiente/noticia/2025-10/terra-indigena-munduruku-volta-ser-pressionada-pelo-desmatamento) (Agência Brasil) — Published 10 October 2025: Imazon's 'Ameaça e Pressão' report for April–June 2025; APA Triunfo do Xingu the most pressured protected area, 15 cells (date widely reported).; [Menos de três meses após retirada de garimpeiros, desmatamento volta a ameaçar TI Munduruku](https://www.brasildefato.com.br/2025/10/09/menos-de-tres-meses-apos-retirada-de-garimpeiros-desmatamento-volta-a-ameacar-ti-munduruku/) (Brasil de Fato) — APA Triunfo do Xingu, between Altamira and São Félix do Xingu, most pressured protected area in April–June 2025.; [The Amazon ends 2024 with a 7% drop in deforestation, but a 497% increase in degradation](https://imazon.org.br/en/imprensa/the-amazon-ends-2024-with-a-7-drop-in-deforestation-but-a-497-increase-in-degradation/) (Imazon) — São Félix do Xingu led Imazon's 2024 ranking of municipalities by forest degradation..
- API requests: gfw 56, gee 1.

### Control: Jaú National Park core, fires, one year

`control-jau-fires` · Jaú National Park core (AM, Brazil) · box [-62.5,-2.2,-62,-1.7] · replayed 2025-11-01 … 2026-10-31 every 24 h (365 of 365 sweeps).

An intact, remote forest core in the central Amazon. No large fire is expected inside it; a case here counts against fires_in_protected.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- Expected: stay quiet. Result: **quiet (correct)**.
- `fires_in_protected@2.0`: status quiet; 0 case(s) opened, 0 confirmed, 0 expired; ran in 365 sweep(s), failed in 0, skipped in 0.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Sources: [Central Amazon Conservation Complex](https://whc.unesco.org/en/list/998) (UNESCO World Heritage Centre) — Jaú National Park as the core of the largest protected area of the Amazon basin: a place where nothing should fire..
- API requests: firms 366.

### Control: Jaú National Park core, forest loss, one year

`control-jau-forest` · Jaú National Park core (AM, Brazil) · box [-62.5,-2.2,-62,-1.7] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

The same forest core, watched for deforestation alerts. Radar alerts on seasonally flooded forest are a known source of noise here; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- How to read it: One sweep every 28 days, each looking back 90 days, so every day of the year is covered three times while staying inside the Global Forest Watch daily quota. A daily run could open a case a few weeks earlier but not a different one.
- Expected: stay quiet. Result: **false candidate**.
- `forest_loss@1.0`: status opened; 2 case(s) opened, 0 confirmed, 1 expired; ran in 14 sweep(s), failed in 0, skipped in 0.
  - First case: “Forest loss, Jaú National Park core (AM, Brazil): 68.22 ha in 90 d” — opened 2025-12-27, data dated 2025-12-27, not confirmed.
  - Against its surroundings (25 km ring, alert ha per deg², ring without the area itself): 272.88 here, 180.415 around, ratio 1.513.
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — gee-forest-change: the alert layers are today's (alert dates are honoured, later confidence upgrades are not undone; GLAD-S2 keeps about two years), on the Sentinel-2 archive as reprocessed since.
- Caveat — gfw-integrated-alerts: today's alert layer is filtered by alert date: confidence upgrades and late-arriving alerts (the audit measured +63 % to +169 % backfill) are included, so a replay sees more, and sooner, than the live sweep did.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Sources: [Central Amazon Conservation Complex](https://whc.unesco.org/en/list/998) (UNESCO World Heritage Centre) — Jaú National Park as the core of the largest protected area of the Amazon basin: a place where nothing should fire..
- API requests: eonet 2, gfw 22, gee 7.

### Control: Salonga National Park core, forest loss, one year

`control-salonga-forest` · Salonga National Park core (DRC) · box [20.9,-2.4,21.4,-1.9] · replayed 2025-11-01 … 2026-10-31 every 672 h (14 of 14 sweeps).

Africa's largest tropical rainforest reserve, reachable mainly by river. No clearing is expected in its core; a confirmed case counts against forest_loss.

- Documented start: none (A control: nothing is documented to have happened here.); widely reported: –.
- How to read it: One sweep every 28 days, each looking back 90 days (see control-jau-forest).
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
- How to read it: The false case is documented in docs/audits/2026-12-22_published-cases.md (case 01a0e96e): fires_in_protected 1.0 tested the box, not the boundary. Version 2.0 counts only detections inside the legal boundary, so the audited case (detections of 19–28 September, all outside the reserve) should no longer appear. The window runs a week past it; a case opened there on detections inside the boundary is a different question — whether late dry-season fire inside the reserve is unusual — which the sources cited here do not settle. It is still counted against the rule, because nothing documented happened.
- Expected: stay quiet. Result: **FALSE CONFIRMATION**.
- `fires_in_protected@2.0`: status confirmed; 1 case(s) opened, 1 confirmed, 0 expired; ran in 21 sweep(s), failed in 0, skipped in 0.
  - First case: “Fires inside Selous G.R: 18 hot detections” — opened 2026-10-03, data dated 2026-10-03, confirmed 2026-10-03.
  - Against its surroundings (30 km ring, hot detections per 1,000 km²): 3.265 here, 0.777 around, ratio 4.2.
  - Second signal (sensor, firms-viirs-noaa21): 22 detections of 20 MW or more by VIIRS on NOAA-21, 2026-10-03, inside Selous G.R and within 5 km of the first ones (median 1.3 km, farthest 3.2 km; closest in time 0.9 h apart).
- Caveat — eonet: EONET does not say when an event was entered; an event counts as known from its first dated position, so a curator's delay is not modelled.
- Caveat — firms: VIIRS_NOAA20_SP (reprocessed archive) stands in for the live feed of the time, which keeps only recent weeks; counts can differ slightly from what it showed.
- Caveat — noaa-oni: the file holds today's values: past seasons were later revised (ERSST updates, moving 30-year base), so a replay reads the revised number.
- Caveat — wdpa: boundaries are those of today's World Database on Protected Areas, not those of the simulated date; an area designated or redrawn since counts as it is now.
- Sources: [Information Sheet on Ramsar Wetlands: Kilombero Valley Floodplain (site 1173)](https://rsisd10.unepgrid.ch/RISapp/files/RISrep/TZ1173RIS.pdf) (Ramsar Convention) — The floodplain dries in the dry season, 'accompanied by extensive annual burnings of grass and bush land'.; [Kilombero Valley Important Bird Area factsheet](https://datazone.birdlife.org/site/factsheet/kilombero-valley-iba-tanzania) (BirdLife International) — The valley as a separate site outside the game reserve..
- API requests: firms 42, eonet 1.

## What could not be replayed

- **eog-flare-registry** — the flare registry (annual summaries and the 2012–2025 catalogue) did not exist before 2026-10-01; the simulated date is 2022-09-20 (rumaila-flaring-2022)
- **gee-mapbiomas** — this map was not published before 2025-09-01; the simulated date is 2025-07-01 (sao-felix-do-xingu-deforestation-2025)

