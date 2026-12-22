# TerraKeep published-case audit

Audit date 2026-12-22. Read-only: no code, ledger or AWS state was changed. Scope: the 105 published cases (published 2026-09-26 to 2026-10-15).

## Result

Of 105 published cases, **46 hold, 23 hold but need a text correction, 26 rest on weak evidence, and 10 should be retracted.** The ledger itself is sound; the failures are in what the rules accept as a second signal and in claims about place.

| Rule | Published | Holds | Text correction | Weak evidence | Retract |
|---|---|---|---|---|---|
| flaring | 50 | 34 | 10 | 5 | 1 |
| fires_in_protected | 22 | 7 | 1 | 7 | 7 |
| forest_loss | 11 | 0 | 0 | 10 | 1 |
| indicator_threshold | 11 | 4 | 6 | 1 | 0 |
| indicator_trend | 6 | 1 | 4 | 0 | 1 |
| mpa_fishing | 4 | 0 | 1 | 3 | 0 |
| weather_extreme | 1 | 0 | 1 | 0 | 0 |
| **Total** | **105** | **46** | **23** | **26** | **10** |

How I used the four verdicts: "holds" means the claim is true as written and the re-fetch matched (or nothing contradicts it), even where the second signal is formally thin; that thinness is listed under the rule weaknesses. "Weak" means the interpretive claim (forest loss confirmed, fire inside a park, persistent flare, fishing in a no-take reserve) depends on a second signal that does not support it. "Retract" means a stated fact is false, or the page is superseded.

## 1. Ledger integrity: passes for all 105

- `ledger verify` on the S3 copy: 8,207 entries, 643 findings, every entry signed and rule-abiding, checkpoint matches. The copy the site serves (8,205 entries) also verifies and is byte-identical to the first 8,205 lines.
- All 105 have the full gate history: confirmed → one narration by `model:claude-opus-5` → one later review by `model:claude-sonnet-5` with verdict publish → publish carrying matching gates under policy `2026-09-26-autonomous`. No tier 3, no `attributed` or `notified` events.
- I found no company or private person named in any of the 105 narrations: an automated scan of all 105 for company suffixes and name patterns, plus my reading of the texts while judging each case. A name the scan pattern misses in a text I only skimmed remains possible.
- Two things the gates do not catch:
  - The review follows the narration by a median of 4.7 seconds (2.8 s to 70 s) and its notes only confirm that numbers match the evidence. All 10 retraction cases passed with "all numeric claims match".
  - 97 of 105 cases kept receiving evidence rows after publication, many up to today. No narration was ever updated.

## 2. Cases to retract (10)

Six of these are fire cases where no detection, or almost none, is inside the **named** protected area. In four of the six the heat is inside a different designated area (given per case), so the alternative to retracting is to re-issue under the right name. Five of the six carry a "box, not legal polygon" caveat in the body, but the headline and the case category say "inside". Boundaries come from the WDPA public service, generalised to about 330 m; two cases have one detection within 1 km of the line.

- `01a0df8a-1654` Kerinci Seblat (IDN) — tile 2/4: Headline says '622 ha of alerts inside Kerinci Seblat national park'. The watched box (101.72–102.86° E, 2.265–1.07° S) is 4 % park (WDPA polygon 4994); 96 % is lowland outside it, and the alert source returns only a count for the box. The 'confirming' greenness drop (−0.223) is the mean of the whole box, of which the alerts are 0.037 %.
- `01a0e060-4c7e` Mavinga National Park (AGO) — tile 2/4: Headline says the fires are inside the named protected area; almost none are. Of 14 sampled, 11 are in no listed protected area and 3 are in the West Zambezi Game Management Area in Zambia: the box crosses the border. Re-fetched: 95 hot detections in the window (ledger 39), 2 inside the legal boundary; revisit 24 (ledger 24), 0 inside. The watched box is 14 % park. Trigger detections lie a median of 66.5 km outside the boundary (2 inside); revisit detections a median of 64.5 km outside (nearest 53.2 km).
- `01a0e071-97f3` Flare field near Atascosa, Texas (United States): Not a gas flare. The headline cluster (28.0584 N, 97.4382 W; re-fetched: 9 nights, 25.6 MW) matches only EOG site USA_UNKNOWN_2024_97.4393W_28.0591N: type 'unknown', 0 BCM, mean temperature 1059 K. The nearest real flare is 17.9 km away. OpenStreetMap shows a steelworks (industrial=steelworks, 'Sinton Steel Mill') 1.4 km from the point. The text says 'known flare sites at both clusters … registered infrastructure' and 'near Atascosa'; the point is in San Patricio County, 150 km from the box centre.
- `01a0e078-f120` Estação Ecológica Da Terra Do Meio (BRA) — tile 2/2: Headline says the fires are inside the named protected area; none of them are. All 6 are in the Triunfo do Xingu Environmental Protection Area (IUCN V, sustainable use), a different designation from the ecological station named. Re-fetched: 6 hot detections in the window (ledger 5), 0 inside the legal boundary; revisit 5 (ledger 5), 0 inside. The watched box is 41 % park. Trigger detections lie a median of 50.6 km outside the boundary (nearest 1.0 km); revisit detections a median of 56.1 km outside (nearest 55.7 km).
- `01a0e1f1-0e95` World: Living Planet Index: Superseded, not an error at publication. The source has since revised the series: 2020 is now 0.2783 (27.8 on the page's scale), not 27.13, and the series runs to 2022. The page still states the old value and that it 'has not been revised'. Mark as replaced by case 01a11a78-5a6f.
- `01a0e6ae-8c99` Virunga (COD) — tile 2/2: Volcano, not fire. The 6 triggering detections (27 Sep, 22:44 UTC, night, 103–118 MW) and all 19 revisit detections sit at 1.401–1.416° S, 29.19–29.21° E: the summit caldera of Nyamulagira (GVP: 1.408° S, 29.20° E; eruption continuing since 2018, lava lake and flows reported in 2026). The page keeps logging 20–48 'fire detections' per 2 days at the same spot through October. Re-fetched: 8 hot detections in the window (ledger 6), 6 inside the legal boundary; revisit 19 (ledger 3), 19 inside. The watched box is 28 % park.
- `01a0e96e-fd2c` Selous G.R (TZA) — tile 1/4: Headline says the fires are inside the named protected area; none of them are. Of the 13, 9 are in the Kilombero Valley game controlled area / Ramsar floodplain, 2 in small forest reserves, 1 on the edge of Nyerere National Park and 2 in no listed area. Re-fetched: 13 hot detections in the window (ledger 13), 0 inside the legal boundary; revisit 4 (ledger 4), 0 inside. The watched box is 22 % park. Trigger detections lie a median of 73.4 km outside the boundary (nearest 0.2 km); revisit detections a median of 83.5 km outside (nearest 51.1 km).
- `01a0ea8b-fc7f` Parque Nacional Serra Das Confusões (BRA): Headline says the fires are inside the named protected area; none of them are. All 10 are in no listed protected area. Re-fetched: 10 hot detections in the window (ledger 9), 0 inside the legal boundary; revisit 4 (ledger 4), 0 inside. The watched box is 39 % park. Trigger detections lie a median of 6.1 km outside the boundary (nearest 5.7 km); revisit detections a median of 21.5 km outside (nearest 7.0 km).
- `01a10326-a113` Estação Ecológica Da Terra Do Meio (BRA) — tile 1/2: Headline says the fires are inside the named protected area; none of them are. All 10 are in the Cachoeira Seca Indigenous Area, not the ecological station named. Re-fetched: 10 hot detections in the window (ledger 10), 0 inside the legal boundary; revisit 29 (ledger 29), 0 inside. The watched box is 58 % park. Trigger detections lie a median of 5.8 km outside the boundary (nearest 5.2 km); revisit detections a median of 3.5 km outside (nearest 1.9 km).
- `01a1032f-44cc` Parque Nacional Da Amazônia (BRA): Headline says the fires are inside the named protected area; none of them are. Five of 8 are in Itaituba II National Forest (IUCN VI), 1 in an Indigenous area, 2 in no listed area. Re-fetched: 8 hot detections in the window (ledger 8), 0 inside the legal boundary; revisit 11 (ledger 11), 0 inside. The watched box is 45 % park. Trigger detections lie a median of 20.6 km outside the boundary (nearest 20.2 km); revisit detections a median of 12.7 km outside (nearest 3.8 km).

## 3. Weak evidence: downgrade to "checking" or re-check (26)

### Forest loss (10)
All ten share one defect.

- The alerts are real. I re-fetched four boxes for the same windows and each now returns more than at publication (+63 % to +169 %, provider backfill).
- The "independent" Sentinel-2 check is the mean greenness change of the **whole watch box** between a late-wet-season composite (about April to mid-May) and a dry-season composite (mid-August to late September), sampled 256 pixels across.
- The alerts cover 0.013 % to 0.31 % of that box. Total canopy loss on every alerted pixel could move the box mean by at most 0.0001 to 0.003; the reported drops are 0.10 to 0.27. The check measures the season and the non-forest part of the box, not the alerts.
- MODIS at the centre of each box (20 km square, same two periods) shows a drop of 0.10 or more in 2024 or 2025 in 9 of 11 boxes (8 in both years): a drop of that size occurs there every year, with or without alerts. The 2026 drop is larger than in both earlier years in 0 of 11 boxes. In 4 boxes MODIS shows less than 0.05 at the centre in 2026 while Sentinel-2 reports 0.10 to 0.22 for the box.

| Case | Box | Alert ha | % of box | S2 drop (ledger) | Density vs ring | MODIS 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|
| `01a0deea-0484` | São Félix do Xingu (PA) | 232 | 0.076 | -0.133 | 0.501× | -0.25 | -0.146 | -0.095 |
| `01a0deea-2ccf` | Novo Progresso / BR-163 corridor (PA) | 727 | 0.238 | -0.169 | 1.108× | -0.175 | -0.152 | -0.116 |
| `01a0df80-ad0d` | Velasco (Bolivia) — tile 4/4 | 6834 | 0.221 | -0.265 | 0.889× | -0.429 | -0.173 | -0.11 |
| `01a0df83-6797` | Nova Maringá (Brazil) — tile 2/2 | 1828 | 0.143 | -0.207 | 1.082× | -0.108 | -0.109 | -0.049 |
| `01a0df85-c90c` | Peixoto de Azevedo (Brazil) — tile 2/2 | 1182 | 0.065 | -0.104 | 0.768× | -0.032 | -0.003 | -0.021 |
| `01a0df8a-1654` | Kerinci Seblat (IDN) — tile 2/4 | 622 | 0.037 | -0.223 | 0.979× | -0.094 | -0.025 | -0.012 |
| `01a0e551-bae4` | Velasco (Bolivia) — tile 3/4 | 9699 | 0.314 | -0.229 | 1.074× | -0.351 | -0.27 | -0.179 |
| `01a0e554-4c3e` | Nova Maringá (Brazil) — tile 1/2 | 1347 | 0.105 | -0.165 | 0.721× | -0.166 | -0.19 | -0.178 |
| `01a0f0e8-cc72` | Kazumba (DRC) | 641 | 0.034 | -0.123 | 0.957× | -0.071 | -0.104 | -0.012 |
| `01a0f4ca-7b73` | Santa Rita do Tocantins (Brazil) | 72 | 0.013 | -0.224 | 1.734× | -0.212 | -0.191 | -0.152 |
| `01a1005c-47cb` | Bagata (DRC) — tile 1/2 | 295 | 0.016 | -0.143 | 0.563× | -0.101 | -0.131 | -0.067 |

Case-specific additions:
- `01a0df80-ad0d` Velasco 4/4: the text says the drop is "consistent with canopy being removed rather than a data artefact", which nothing supports. About 10,000 VIIRS fire detections fell in this box during the window (sampled every 6th day); fire is the likelier driver.
- `01a0e551-bae4` Velasco 3/4: about 7,000 fire detections in the box during the window.
- `01a0df85-c90c` Peixoto de Azevedo: the drop (−0.104) only just clears the −0.10 bar, and MODIS shows no change at the centre in any year.
- `01a0df8a-1654` Kerinci Seblat is in the table for completeness; it is a retraction (section 2).

### Fires in protected areas (7)
- `01a0df8a-64de` Quiçãma National Park (AGO): Half of the trigger detections are outside the legal boundary and none of the confirming detections is inside it. The confirming pass is not a second look at the same fire. Re-fetched: 8 hot detections in the window (ledger 5), 4 inside the legal boundary; revisit 4 (ledger 4), 0 inside. The watched box is 60 % park. Revisit detections are a median 15 km from the original ones.
- `01a0e18e-e323` Upemba (COD): Most of the trigger detections are outside the legal boundary and none of the confirming detections is inside it. Re-fetched: 26 hot detections in the window (ledger 9), 4 inside the legal boundary; revisit 4 (ledger 4), 0 inside. The watched box is 46 % park. Revisit detections are a median 3 km from the original ones.
- `01a0e95d-93e1` Selous G.R (TZA) — tile 4/4: Most of the trigger detections are outside the legal boundary and none of the confirming detections is inside it. The confirming pass is not a second look at the same fire. Re-fetched: 15 hot detections in the window (ledger 15), 4 inside the legal boundary; revisit 6 (ledger 6), 0 inside. The watched box is 19 % park. Revisit detections are a median 20 km from the original ones.
- `01a0e966-fcf2` Sebangau (IDN): Most of the trigger detections are outside the legal boundary and none of the confirming detections is inside it. The confirming pass is not a second look at the same fire. Re-fetched: 6 hot detections in the window (ledger 6), 1 inside the legal boundary; revisit 3 (ledger 3), 0 inside. The watched box is 49 % park. Revisit detections are a median 71 km from the original ones.
- `01a0e96f-1216` Selous G.R (TZA) — tile 3/4: Most of the trigger detections are outside the legal boundary, and so is most of the confirming pass. Re-fetched: 5 hot detections in the window (ledger 5), 1 inside the legal boundary; revisit 11 (ledger 11), 4 inside. The watched box is 64 % park. Revisit detections are a median 6 km from the original ones.
- `01a0ee70-df94` Cameia National Park (AGO): The 6 triggering detections are inside the park, but the confirming 'later pass' is 4 detections 29–36 km outside the park and 94 km from the original fire. No valid second signal for the fire in the park; density is 0.47 of the neighbourhood. Re-fetched: 6 hot detections in the window (ledger 6), 6 inside the legal boundary; revisit 4 (ledger 4), 0 inside. The watched box is 53 % park. Revisit detections are a median 94 km from the original ones.
- `01a12eda-0d6d` Lorentz (IDN) — tile 2/2: Most of the trigger detections are outside the legal boundary, and so is most of the confirming pass. The confirming pass is not a second look at the same fire. Re-fetched: 9 hot detections in the window (ledger 7), 2 inside the legal boundary; revisit 5 (ledger 5), 2 inside. The watched box is 33 % park. Revisit detections are a median 17 km from the original ones.

### Flaring (5)
- `01a0e04a-cc84` Flare field near 26.68, 52.12 (IRN): Five nights, 7 detections, peak 7.31 MW (re-fetched, identical) at a 0.007 BCM site: at the floor of every threshold. Observed 13 Sep, published 7 Oct. Place is given only as coordinates.
- `01a0e077-8c95` Flare field near Qatar: The only registry site the headline cluster matches within 1 km is EOG 'QAT_UNKNOWN', type unknown, 0 BCM, mean temperature 1251 K (too cool for a gas flare). Real refinery/LNG flare sites lie 0.9–2 km away at Ras Laffan. The heat is real (re-fetched: 14 nights, 30.43 MW) but 'flare' is not supported for this point; place is given as 'near Qatar'.
- `01a0f0f0-9a2f` Flare field near Warri South-West, Delta (Nigeria): Five nights, 5 detections ≥ 5 MW, peak 9.94 MW (re-fetched, identical) at a 0.008 BCM site: at the floor of every threshold. The point is in Warri North, 30 km from the named 'Warri South-West'.
- `01a105dc-ebdc` Niger Delta (Rivers / Bayelsa, Nigeria): Three nights in 30 with 4 detections ≥ 5 MW (re-fetched, identical) is below the rule's own default of 5 nights; peak 8.81 MW at a 0.033 BCM site. Not 'persistent'. The point is in Degema, 48 km from the box centre.
- `01a10fdf-7661` Flare field near Eleme, Rivers (Nigeria): Six nights, peak 9.88 MW at a 0.037 BCM site: marginal persistence. The point is in Degema LGA, 25 km from the named Eleme.

### Fishing in marine reserves (3)
- `01a0e22b-237e` Phoenix Islands Protected Area — tile 1/2: Lawful fishing read as a finding. Kiribati lifted the no-take closure (decision Nov 2021, most of the area degazetted 2022; UNESCO/IUCN record commercial fishing resumed). The rule's premise ('no-take or strictly protected reserve') is false here and the text understates it as 'announced a reopening … may be licensed'. Confirmation is the same data re-clipped. Same reserve as case 01a0ead8-3141.
- `01a0e22b-31fb` Galápagos Marine Reserve: Published figure is no longer reproducible: 186.8 h then, 939.5 h now for the same reserve and window at the same resolution (provider backfill). Only Ecuador-flagged vessels with unclassified gear; licensed artisanal fishing is legal in the reserve, so nothing separates this from lawful activity. Confirmation is the same data re-clipped.
- `01a0ead8-3141` Phoenix Islands Protected Area — tile 2/2: Same reserve, same data and same legal position as case 01a0e22b-237e (the other half of one box split in two): lawful fishing since the 2022 reopening. Duplicate; confirmation is the same data re-clipped.

### Indicator threshold (1)
- `01a0f901-2b48` Cairo (Egypt): 17.2 µg/m³ against a 15 µg/m³ line (1.1×) in a ~40 km model cell is inside model error; re-fetch gives 17.4. The model is above the line on 92 % of days. No ground monitor; confirmation is the same model one day later.

## 4. Holds, but the text needs correcting (23)

### Air quality (5)
The readings reproduce, but each page presents the city's permanent state as an episode ("N days running … confirms a sustained episode"). The value is a ~40 km model cell, not a monitor, and the second signal is the same model one day later. Say how often the limit is exceeded.

| Case | City | Published reading (µg/m³) | Re-fetched | Days above 15 µg/m³, year to 15 Oct 2026 | Annual mean |
|---|---|---|---|---|---|
| `01a0e1f0-cb56` | Lahore | 73.9 | 73.9 | 100 % | 74.0 |
| `01a0e5b2-06f0` | Delhi | 24.9 | 24.9 | 100 % | 88.0 (the flagged day was one of the cleanest of the year) |
| `01a0e1f0-d1c6` | Jakarta | 47.8 | 47.8 | 98 % | 45.2 |
| `01a0e1f0-e4c4` | Santiago | 68.7 | 68.7 | 89 % | 41.1 |
| `01a136c9-b25c` | Mexico City | 32.1 | 29.8 | 87 % | 26.2 |

### Other rules (18)
- `01a0e03c-6eb5` Flare field near Mexico: Flaring is real (EOG 2024 site 0.33 km, 0.061 BCM) but the place is given as 'near Mexico'. The point is at Paraíso, Tabasco (Dos Bocas area).
- `01a0e049-e1b0` Flare field near Mirninsky, Sakha Republic (Russia): Heat is real per ledger; 'unregistered' is out of date: EOG's multi-year catalog lists a site 0.06 km away with 347 detections and 0.206 BCM in 2025. The page's own revision trigger has fired.
- `01a0e057-5df5` Flare field near Evenkiysky, Krasnoyarsk (Russia): Heat is real per ledger; 'unregistered' is out of date: EOG's multi-year catalog lists a site 0.1 km away (6 detections in 2024, 235 detections and 0.077 BCM in 2025). The page's own revision trigger has fired.
- `01a0e063-8444` Flare field near Ramshir, Khuzestan (Iran): Flaring is real and matches an EOG 2024 site (0.38 km, 0.266 BCM), but the headline cluster (31.2104 N, 48.9516 E) is in Ahvaz County, about 100 km from Ramshir, inside a 1.7° × 1.0° box. The first evidence row on the page says 'None matched a VNF annual flare site' (the lookup was unavailable that sweep) while the text says all 18 match.
- `01a0e065-1ba3` Flare field near Kirkuk (Iraq): Flaring is real and matches an EOG 2024 site (0.13 km, 0.167 BCM). The first evidence row shown on the page says no cluster matched a flare site (lookup unavailable that sweep), contradicting the text; the case was confirmed only by a same-sensor revisit.
- `01a0e071-5000` Flare field near Al-Basrah, Basra (Iraq): Duplicate headline cluster of case 01a0df46-b82d (Rumaila): both report the same point 30.2109 N, 47.3914 E (29 nights, 57.09 MW; both re-fetched). The two overlapping boxes should be one case; the point is in Safwan subdistrict, 47 km from the box centre named 'Al-Basrah'.
- `01a0e071-ad98` Flare field near Eastern Province (Saudi Arabia): Flaring is real (EOG 2024 site 0.43 km, 0.209 BCM). Headline says 14 of 30 nights; the evidence at publication says 13. Place is given only as 'Eastern Province' and the cluster is 79 km from the box centre.
- `01a0e076-ca82` Flare field near Purovsky, Yamalo-Nenets Autonomous Okrug (Russia): Heat is real (re-fetched: 25 nights, 46.45 MW) but 'outside the flare registry' is out of date: EOG's multi-year site catalog (Zenodo 23091822) lists a site 0.04 km away with 161 detections and 0.056 BCM in 2025. The page's own revision trigger ('appears in a later VNF summary') has fired. Say 'not in the 2023/2024 summaries; listed by EOG from 2025'.
- `01a0e1f1-15fd` World: Red List Index: Re-fetched exactly (0.74 in 2025; 0.75 in 2021–2024). The source publishes two decimals, so 'a change of −1.33 %' is a rounding step, not a measured one-year fall.
- `01a0e1f1-24a8` Ocean surface pH (Station ALOHA): Re-fetched exactly (8.042414). The text says '2024 sat in an El Niño phase (ONI 1.8)': that ONI value is from the September 2026 sweep, not from 2024.
- `01a0e1f1-2bce` World: tree cover loss: Re-fetched exactly (29,559,676 ha in 2024; 28,231,408 in 2023). The text attaches the September 2026 ENSO value and event list (wildfires, storms) to the year 2024.
- `01a0e6b5-a503` Flare field near Hoveyzeh, Khuzestan (Iran): Duplicate of case 01a0e04a-1131: same heat source (31.2365 N, 47.9649 E; both re-fetched at 28 nights, 27.6 MW) found through an overlapping watch box (this box is tagged Iraq, the point is in Iran). Merge into one case.
- `01a0f000-c8b3` Ganges at Patna (India): Re-fetched exactly (47,423.21 and 47,861.99 m³/s; mean 9,765.5). Headline 'nearly 5× its 10-year average' compares a monsoon peak with an all-season mean: the model exceeds 2× that mean on 21 % of all days and the annual peak passes 30,000 m³/s every year (2025 peak 53,087, higher than this). Lead with the same-month ratio (1.57×). Model value, no gauge; no flood report found.
- `01a0f114-f624` Flare field near Irkutsk (Russia): Heat is real (re-fetched: 18 nights, 33.21 MW) but the site is not new: EOG's multi-year catalog has a site 0.34 km away with sporadic detections every year 2021–2025. Correct to 'known intermittent site, now burning most nights'. 'Near Irkutsk' means the oblast; the point is in Ust-Kut district, about 600 km from the city.
- `01a1049c-6e0f` Aldabra Group Marine National Park: Real per the provider: one flag state's drifting longliners on 6 consecutive days (28 Sep–3 Oct). Re-fetch now gives 124.9 h for the window (ledger: 64.8 h + 27.1 h revisit), so the numbers need an 'as of' date. The 'revisit a week later' is the continuation of the same 6-day visit, not a second event. Whether this park zone bans all fishing is UNCONFIRMED.
- `01a106f1-d32c` Lorentz (IDN) — tile 1/2: Re-fetched: 7 hot detections in the window (ledger 7), 4 inside the legal boundary; revisit 13 (ledger 13), 6 inside. The watched box is 69 % park. About half the detections are inside the park (4 of 7, two more within 1 km outside; revisit 6 of 13), at the inhabited northern edge near Ilaga. Headline should say 'in and next to', not 'inside'.
- `01a11934-2f07` Gulf of Mexico & Florida: True when published: NHC intermediate advisory 5A re-fetched (22.8 N 92.4 W, 65 mph ≈ 55 kt). It is a forecast that expired: the storm became a 105 kt hurricane, reached the Florida panhandle on 10 Oct and the event closed on 16 Oct, yet the headline still reads as a live tropical-storm forecast. The page's last evidence row says 'Tropical Depression, 105 kt'. EONET is fed by NHC, so the second signal is not independent (the text says so). Uses 'AOI', 'kt' and raw timestamps.
- `01a11a78-5a6f` World: Living Planet Index: Value re-fetched exactly (0.26767933 for 2022), but the unit is wrong: title and text say 'index, 1970 = 100' for a 0–1 scale (it is 26.8 on a 1970 = 100 scale). The text also says 2022 'sits in an El Niño phase (ONI 2.16)': that is the October 2026 value.

## 5. Holds (46)

- **flaring (34)**: `01a0df46-b82d` Rumaila field (Basra, Iraq); `01a0df7f-93df` IRN 30.48, 50.48; `01a0df7f-a7f1` IRN 27.76, 52.17; `01a0df7f-b6cc` IRN 27.51, 52.64; `01a0df7f-c581` AGO -6.86, 12.39; `01a0df7f-d4fc` LBY 28.91, 19.77; `01a0df7f-ee19` IRN 32.49, 47.21; `01a0df8b-d019` RUS 57.95, 107.08; `01a0df8b-e045` MEX 19.45, -92.09; `01a0df8c-11e9` IRN 25.53, 53.15; `01a0e02c-b52a` Bethioua, Oran (Algeria); `01a0e03c-39bc` Hassi Messaoud, Ouargla (Algeria); `01a0e03c-99de` Al Wahat (Libya); `01a0e03c-ac86` Amadiya, Duhok (Iraq); `01a0e04a-1131` Hoveyzeh, Khuzestan (Iran); `01a0e04a-4151` Irkutsk (Russia); `01a0e04a-93c0` Simón Bolívar, Anzoategui (Venezuela); `01a0e057-403c` 28.5, 49.71 (IRN); `01a0e065-8f2a` Nefteyugansky, Khanty-Mansiysk Autonomous Okrug – Ugra (Russia); `01a0e071-6065` Huimanguillo, Tabasco (Mexico); `01a0e071-770a` Makhmur, Nineveh (Iraq); `01a0e071-872b` Amarah, Maysan (Iraq); `01a0e071-d441` Maysan (Iraq); `01a0e071-e40f` Tchiamba-Nzassi, Pointe-Noire (Congo-Brazzaville); `01a0e072-028f` Dhi Qar (Iraq); `01a0e072-5d98` Dehloran, Ilam (Iran); `01a0e076-6cde` Ezequiel Zamora, Monagas (Venezuela); `01a0e076-7d14` Evenkiysky, Krasnoyarsk (Russia); `01a0e077-02d7` Shatt Al-Arab, Basra (Iraq); `01a10087-fc04` Behbahan, Khuzestan (Iran); `01a10ab9-406b` Minatitlán, Veracruz (Mexico); `01a10ae7-2160` Hassi R'Mel, Laghouat (Algeria); `01a11521-cb5e` Al Wahat (Libya); `01a11522-07bd` Anaco, Anzoategui (Venezuela)
- **fires_in_protected (7)**: `01a0e074-e18a` Selous G.R (TZA) — tile 2/4; `01a0e078-d57b` Mavinga National Park (AGO) — tile 4/4; `01a0e1aa-8fcb` Mavinga National Park (AGO) — tile 3/4; `01a0e6c9-e566` Parque Nacional Do Araguaia (BRA); `01a0e938-9a2c` Moyowosi G.R (N) (TZA); `01a101ff-910d` Central Kalimantan, Sebangau fringe (Indonesia); `01a136ae-d0ce` Tsavo West (KEN)
- **indicator_threshold (4)**: `01a0e1ef-d7fe` Arctic sea ice; `01a0e1f0-5cb8` Western Mediterranean (Balearic Sea); `01a0e1f0-8335` Galápagos (west of Isabela, Ecuador); `01a0ff6d-b404` Antarctic sea ice
- **indicator_trend (1)**: `01a0e1f1-3362` World: marine protected areas

Notes on the holding set:
- Flaring: in 33 of the 34 the headline cluster is within 0.67 km of an EOG 2024 flare site (30 oil upstream, 3 refinery or LNG) with a recorded flared volume and a flame temperature of 1,500 to 1,850 K. The 34th is Hoveyzeh `01a0e04a-1131`, which holds as "persistent heat at a point absent from every registry year"; what burns there is UNCONFIRMED. Night counts were re-fetched for 7 of the 34. Many still carry coordinates instead of a place name, and all are written in the present tense.
- Fires: in the six park cases most detections are inside the legal boundary and so is the later pass (half of it in Mavinga 3/4); the seventh (Sebangau fringe) is labelled as outside the park. In four of the six (Selous 2/4, Mavinga 3/4 and 4/4, Moyowosi) the later pass is 18 to 72 km from the first: it shows burning continued in the park, not that the same fire persisted.

## 6. Systematic weaknesses, as testable changes

Ordered within each rule by published cases affected.

### All rules
1. **Narration is frozen while evidence keeps arriving (97 cases).** Pages show September text above rows dated into December, some contradicting it (the storm page ends on "Tropical Depression, 105 kt"; the Virunga page logs a month of "fire" at a volcano). Change: stop appending rows to a published case, or re-narrate through the same gates when a key number moves; print "situation as of <observed date>" at the top. Test: no published page has an evidence row newer than its narration.
2. **The verify command printed on every page does not work (105 cases).** `npx -y earthdeck ledger verify --remote https://vitalearth.io`: the npm package `earthdeck@0.3.1` (published 2026-06-12) has no `ledger` command, and the current build ignores `--remote`, checks an empty local folder and prints "✓ OK" for 0 entries. The curl mirror plus `ledger verify` from a checkout does work. Test: in an empty folder the printed command must fetch the site's entries and fail on an empty ledger.
3. **A stranger cannot re-fetch from the page (87 cases: fires, flaring, forest, fishing).** "See the source" opens a provider home page; no detection coordinates, scene IDs or query are stored. Change: store the exact query and the returned detections' coordinates. Test: a script given only the case JSON reproduces the headline numbers without a key (I could do this for fires and flaring only by guessing the layer).
4. **The reviewer re-reads the same evidence.** Change: give the review step rule-specific checks it must run itself (polygon test, site type, base rate, unit). Test: seed the four error types found here (steel mill, volcano, outside polygon, 0–1 vs 0–100 unit) and require a hold on each.

### Fires in protected areas (22)
1. **Same sensor, same provider, anywhere in the box (22).** Every case is "confirmed" by ≥ 3 hot detections anywhere in a 1°–2° box on a later day. In 13 of 22 the later detections are a median of more than 10 km from the original ones (up to 166 km). Change: the revisit must fall within 5 km of the original cluster and come from a different sensor (NOAA-21, S-NPP or a burn scar). Test on the re-fetched data: with "≥ 3 detections within 5 km of an original one", 7 of the 22 still confirm (Araguaia, Tsavo West, Sebangau fringe, Lorentz 1/2, Upemba, Mavinga 2/4, Virunga); Cameia and both Terra do Meio cases do not.
2. **Box, not legal boundary (13).** The boxes are 14 % to 69 % park. In 11 of the 21 park cases fewer than half of the trigger detections are inside the boundary (5 have none), and in 11 the confirming pass has none inside. Overall 168 of 393 trigger detections and 130 of 249 revisit detections are inside. Change: clip detections to the WDPA polygon (a zero-key service exists) before counting. Test: the six outside-boundary retractions produce no candidate; Araguaia still does.
3. **No test for "unusual" (13).** Density is below 1.3× the surrounding ring in 13 cases and below 1.0× in 7, in peak dry season. Change: require ≥ 1.5× the ring, or above the same-month multi-year level. Test: Selous 3/4 (0.288) and Cameia (0.468) produce no candidate.
4. **Static heat sources are not excluded (1).** Change: mask a 10 km radius around volcanoes with a current eruption and flag night-time repeats at identical coordinates. Test: the Virunga input produces no candidate.

### Flaring (50)
1. **The confirming file is gone from its URL (42).** EOG's 2023 and 2024 KML links return 404; I used the Wayback copy. Change: mirror the file with its hash. Test: the stored URL returns the hashed bytes.
2. **Place is named after the box anchor, not the cluster (23).** 13 clusters are 25–150 km from the named place and 11 areas have coordinates for names. Change: reverse-geocode the headline cluster; cap box size at 0.5°. Test: Atascosa → San Patricio County, Ramshir → Ahvaz County, "near Mexico" → Paraíso, Tabasco.
3. **"New" is judged against two annual files and confirmed by the same sensor (6).** Four of six "unregistered" sites are in EOG's multi-year catalog with 2025 activity. Change: check the multi-year catalog including the latest year. Test: those four are not labelled new; Hoveyzeh still is.
4. **Any registry placemark counts as a flare (2 published; 2,466 of 14,092 placemarks are type "unknown", 4,600 list 0 BCM).** Change: accept a match only for type ≠ unknown, BCM > 0, temperature ≥ 1,400 K, on the headline cluster itself. Test: Atascosa and the Qatar cluster get no provider confirmation.
5. **Persistence floor is too low (4).** Change: require ≥ 7 nights, or ≥ 5 nights with a peak ≥ 20 MW. Test, run on the ledger numbers: the four weak cases (Niger Delta, Warri, Iran 26.68/52.12, Eleme) produce no candidate; the other 46 published cases still do.
6. **Overlapping boxes publish the same source twice (2 pairs).** Change: de-duplicate on headline cluster within 2 km before creating a case.
7. **A failed registry lookup is recorded as "none matched" (2).** Change: record "unavailable" and retry.

### Forest loss (11)
1. **The confirmation does not test the alerts (11).** Change: compare NDVI on alerted pixels against unalerted forest pixels in the same box (needs alert geometry), or compare the same season a year earlier. Test: run the rule on 2025 dates with the alert count forced to zero; it must not confirm.
2. **Scene IDs are not stored (11).** The summary serialises scenes as "[object Object]"; at least 50 scenes over 13 dates fall in one composite window, so the six used cannot be identified.
3. **Not a hotspot (10).** Alert density is 0.50× to 1.11× the neighbourhood in 10 of 11. Change: require ≥ 1.5×, or say "at the regional rate" in the headline.
4. **Alert totals drift (4 of 4 re-fetched).** Change: store "as of" and re-read before publishing.
5. **Fire is not separated from clearing (2)** and **a box is called a park (1)**. Change: overlay fire detections for the window; clip to the polygon.

### Indicator threshold (11)
1. **Thresholds that are crossed most of the time (9).** PM2.5 above 15 µg/m³ on 87–100 % of days in all six cities; Arctic ice below the 1981–2010 tenth percentile on 93 % of days since 2016 (Antarctic 64 %); Ganges above 2× its all-season mean on 21 % of days and every monsoon. Change: trigger on the site's own same-month history (for example above its 95th percentile). Test: a three-year replay fires on at most about 5 % of days.
2. **Second signal is the same source one day later (11).** For air, add a ground monitor; for rivers, a gauge or flood report.
3. **Marine heatwave cases were published three weeks after the reading (2).**

### Indicator trend (6)
1. **The confirmation is the same number read again six hours later (6).** Publish these as reported statistics, not confirmed findings.
2. **Sweep-day context is attached to annual statistics (3 narrations misuse it).** Drop ENSO and the event list for this rule.
3. **Unit and revisions (2).** Take the unit from the series, and supersede a published case automatically when the source changes that year's value.

### Fishing in marine reserves (4)
1. **Legal status is assumed (3).** Change: a reserve qualifies only with a sourced no-take flag; drop Phoenix Islands, and in Galápagos exclude the domestic artisanal fleet or require gear.
2. **"Method" confirmation is the same data (3)** and **one reserve split into two boxes gives two cases (2)**.
3. **Totals change after publication (Galápagos ×5).** Publish only windows older than the provider's backfill period.

### Weather (1)
Forecast cases need an expiry: close them with the outcome when the advisory series ends.

## 7. Readability and date honesty

Recurring problems for a non-expert, seen in the narrations and on four live pages:
- Unexplained terms: NDVI, FRP, MW, BCM, VNF, ONI, AOI, "tile 2/4", p10, kt, "per deg²".
- False precision: "6.63 °C", "2.875 hot detections per square degree", "17.464169 %", "−0.16460240001431226".
- Headlines carrying tile numbers or coordinates ("Flare field IRN 30.48, 50.48 (76 VNF sites)").
- Length: 900 to 2,100 words above the technical fold; up to 80 near-identical evidence rows; two overlapping caveat lists.
- Visible defects: "[object Object]", raw timestamps, a dollar "nature's work at stake" figure.
- "Why this was published: two separate sources agreed" appears even where the second source is the same sensor or the same data.

Date honesty: every page shows "seen <date> · published <date>", which is honest. The body is written in the present tense with no "as of", and nothing marks a September case as possibly over. Five cases were already 14 to 24 days old when published.

## 8. Unpublished backlog (514 open)

| Rule | Waiting for a second signal | Median age (days) | Confirmed, not published | Median age (days) |
|---|---|---|---|---|
| forest_loss | 399 | 86 | 7 | 86 |
| fires_in_protected | 35 | 68 | 8 | 35 |
| flaring | 0 | | 7 | 20 |
| flaring_stopped | 15 | 86 | 10 | 86 |
| weather_extreme | 1 | 2 | 11 | 56 |
| improvement | 5 | 39 | 4 | 72 |
| methane_anomaly | 9 | 51 | 0 | |
| indicator_threshold | 1 | 0 | 1 | 48 |
| indicator_trend | 0 | | 1 | 25 |
| **Total** | **465** | | **49** | |

Age is days since the case was created; the oldest are 86 days (26 September).

- 367 of the 399 forest candidates date from September and have had no event since; they wait on the NDVI check.
- Of the 49 confirmed, 46 were never narrated (nothing has been narrated since 15 October) and 3 are on reviewer hold from September for real number mismatches.
- The sweeps still run (last 2026-12-22 13:48 UTC).
- Publishing the 7 confirmed forest cases or the 8 confirmed fire cases as they stand would repeat the defects above.

## 9. What was verified by re-fetching, and what was not

| Rule | Re-fetched | Result |
|---|---|---|
| fires (22 of 22) | VIIRS NOAA-20 detections from NASA GIBS for trigger window and revisit day; WDPA polygons | Peak power matched in 19, trigger count identical in 12 (higher in the rest, late data), revisit count identical in 21 |
| flaring (50 of 50 site match; 16 of 50 persistence) | EOG 2024 KML (Wayback), EOG 2023/2024 tables, EOG multi-year catalog; night detections from NASA GIBS | 40 of 42 provider confirmations reproduce; all 16 persistence re-fetches match (peak identical, nights +0 to +3) |
| forest (4 of 11 alerts) | Forest alerts for the same windows (key, 4 calls); MODIS NDVI for 11 of 11; fire detections for 2 boxes | Alerts present but 63–169 % higher now; NDVI confirmation not re-run (Copernicus calls were off limits) |
| fishing (3 reserves, 4 calls) | Global Fishing Watch hours | Phoenix −9 %, Aldabra +36 %, Galápagos 5× the published figure: none matches, all three still show the fishing |
| indicator threshold (11 of 11) | CAMS PM2.5, NSIDC extent and climatology, GloFAS discharge, OISST | Sea ice, river and both sea-temperature cases exact; air 4 exact, 2 within 2.3 µg/m³ |
| indicator trend (6 of 6) | Our World in Data series | Five exact; Living Planet 2020 has been revised by the source |
| weather (1 of 1) | NHC advisory 5A, EONET event | Exact |

Key use: 4 forest-alert calls, 4 fishing calls, 1 FIRMS call (returned nothing: the NRT feed no longer serves September). No Copernicus calls.

UNCONFIRMED:
- What burns at the Hoveyzeh point (flare or other plant).
- FIRMS persistence for the 34 flaring cases not re-fetched (their site match was checked).
- Which of Mavinga 2/4's and Upemba's detections the sweep saw at the time (the final archive holds more than the ledger count).
- For the seven weak fire cases, whether detections outside the named park fall in another designated area (checked only for the six retractions).
- Whether the Aldabra park zone bans all fishing, and whether Galápagos effort was artisanal or industrial.
- Whether the 2025 jump in the marine-protected-area series is real or a method change.
- How much of the Kerinci alert area is inside the park (the box is 4 % park; alert coordinates are not available).
- The publication date of EOG's multi-year catalog relative to the four "new flaring" cases.
- Whether ground monitors agree with the modelled PM2.5.
- The 2026 Nyamulagira activity reports come from a secondary source; the coordinates match the Smithsonian entry.

Supporting data (detections, registry matches, seasonal NDVI) was kept outside the repository.
