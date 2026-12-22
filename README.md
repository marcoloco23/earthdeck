# earthdeck

**Give Claude eyes on Earth.** An [MCP](https://modelcontextprotocol.io) server plus a live
mission-control dashboard — **the data layer for the Earth system**, over free, open data.
Ask Claude to look at a place and it pulls satellite imagery, computes vegetation/water/burn
indices, surfaces live wildfires and disasters, and diffs a location across time to detect
deforestation, flooding, or burn scars. Ask it about the planet and it tracks El Niño,
ocean temperatures since 1981, CO₂ since 1958, the global temperature record since 1880,
polar sea ice, earthquakes, air quality, and per-place climate history since 1940 — with
trends, because the historic record is where the signal lives. As it works, a browser
dashboard lights up with what it's seeing.

> Claude is the brain; the dashboard is the canvas. The MCP best-effort streams every
> result to a local dashboard you watch live — but it works perfectly with the dashboard
> off too.

## Try it in 30 seconds (zero keys, zero config)

```bash
npx -y earthdeck demo
```

That's it. A dashboard opens in your browser and fills with the planet, live: CO₂, global
temperature, El Niño state, Arctic sea ice, this week's earthquakes, and every open natural
disaster — charts, markers, and a vital-signs grid on a satellite map. No account, no key,
no config file. (Needs Node ≥ 20.)

## Use it from Claude (one command)

```bash
claude mcp add earthdeck -- npx -y earthdeck
```

Then just ask: *"What's the state of the planet right now?"* · *"Is El Niño coming?"* ·
*"How has Berlin's climate changed since 1950?"* · *"Any big earthquakes this week?"*

## What it can do

| Tool | What it does | Needs |
| --- | --- | --- |
| `eo_snapshot` | Quick satellite image of a bbox (NASA Worldview/GIBS, MODIS/VIIRS) — true-color, false-color, or fire overlay | — |
| `events` | Live natural-disaster events worldwide (NASA EONET): wildfires, storms, volcanoes, floods | — |
| `geo_resolve` | Turn a place name into a bounding box (OpenStreetMap) | — |
| `place_at` | The county/state/country a point lies in, and any mapped hot industry nearby (OpenStreetMap) | — |
| `stac_search` | Search open satellite archives (Sentinel-2/-1, Landsat) for scenes + COG asset URLs (Earth Search STAC) | — |
| `narrate` | Stream rich text notes/interpretations to the dashboard alongside the data — update one note in place as the story develops | — |
| `eo_similar` | "Find everywhere that looks like this": AlphaEarth 64-d embedding similarity over a search area (2017–2025, 10 m source) | — |
| `protected_areas` | Protected areas + Indigenous/community lands intersecting a bbox (or point + radius): name, designation, licence, id, approx. area, coarse (0.1°) centroid, and whether each contains the AOI centre. OSM Overpass (ODbL) + LandMark (CC BY-SA 4.0) and WDPA (IDs + stats only) when `GFW_API_KEY` is set. No geometry | — (LandMark/WDPA: `GFW_API_KEY`) |
| `points_in_protected_areas` | Which of up to 5,000 points lie inside a protected area's legal boundary (WDPA via UNEP-WCMC, simplified to ~330 m), and how much of a box it covers. Returns indices and areas, never the geometry (WDPA licence) | — |
| `emitters` | Emitting assets in a bbox (or point + radius) from Climate TRACE v7 (CC BY 4.0): name, sector, country, lat/lon, latest annual t CO2e + CH4, source id; plus area-wide aggregates for the municipalities touched. Optional sector filter | — |
| `fires_in` | Active fire / thermal-anomaly detections (NASA FIRMS), near-real-time | `FIRMS_MAP_KEY` |
| `fire_history` | A place's own fire record: per year since 2012, the most strong detections within N days, inside a protected area's legal boundary (`wdpaId`) or in the whole box, optionally at the night overpass only (VIIRS on Suomi NPP via Global Forest Watch) | `GFW_API_KEY` |
| `night_fires` | Fires still burning strongly at the night overpass (about 01:30 local solar time): detections of ≥ 20 MW grouped within 5 km, each group with its extent and, on request, the settlement it is at (GeoNames places ≥ 1,000 people) and its share at registered flare sites. One request, a box or the whole world | `FIRMS_MAP_KEY` |
| `flaring` | Gas flaring: night-time VIIRS heat clusters (~1 km) persisting across nights (NOAA-20/21 via FIRMS), judged against the EOG flare registry (annual surveys + 2012–2025 site catalogue; files pinned by SHA-256, zero-key) | `FIRMS_MAP_KEY` |
| `forest_alerts` | Integrated deforestation alerts (GLAD-L + GLAD-S2 + RADD via Global Forest Watch) — daily, 10 m, tropics; with `historyYears`, the area's own record before the window | `GFW_API_KEY` |
| `eo_render` | High-res (10 m) Sentinel-2 imagery — trueColor / falseColor / NDVI ramp; `composite: median` for a cloud-free temporal-median composite | CDSE |
| `sar_render` | All-weather Sentinel-1 SAR backscatter (sees through cloud/smoke/night) — VV / VH / false-color | CDSE |
| `sar_water` | All-weather water / flood extent from Sentinel-1 (water % of the AOI via low VV backscatter) | CDSE |
| `sar_flood` | Flood onset: SAR water extent before vs after an event, and the change (Δ water %) | CDSE |
| `methane_plumes` | Methane: Sentinel-5P CH₄ column anomaly (recent window vs ~90-day baseline, ppb + z + % valid) and NASA JPL EMIT plume complexes in the bbox (rate, location, link; public domain). UNEP MARS reported unavailable (no public API); Carbon Mapper link-only | CDSE (S5P part) |
| `eo_index` | NDVI / NDWI / NBR statistics over a least-cloudy or temporal-median Sentinel-2 composite | CDSE |
| `eo_search` | Search the Sentinel-2 archive for scenes + cloud cover | CDSE |
| `eo_compare` | Change detection: render two dates + the index delta (deforestation/flood/burn); `composite: median` suppresses residual-cloud noise | CDSE |

### Planetary indicators — the Earth system over time (all zero-key)

| Tool | What it does | History |
| --- | --- | --- |
| `planet_pulse` | The planet's vital signs in one call: CO₂, global temp, ENSO, sea ice, quakes, open disasters | now |
| `enso` | El Niño / La Niña tracking via NOAA's official Oceanic Niño Index, with phase + event rule | 1950→ |
| `ocean_temp` | Daily sea-surface temperature for any ocean point (NOAA OISST 0.25°), with °C/decade trend | 1981→ |
| `co2` | Atmospheric CO₂ at Mauna Loa (the Keeling curve) — latest, YoY growth, decadal trend | 1958→ |
| `global_temp` | NASA GISTEMP global temperature anomaly — latest, warmest years, warming rate | 1880→ |
| `sea_ice` | Arctic / Antarctic daily sea-ice extent (NSIDC) vs the 1981–2010 climatology | 1978→ |
| `quakes` | Recent earthquakes (USGS): magnitude, depth, tsunami flag, PAGER alert | real-time |
| `climate_history` | How a place's climate changed: ERA5 temperature/precip/wind, annual trend per decade | 1940→ |
| `air_quality` | PM2.5 / PM10 / O₃ / NO₂ / US AQI for any point (Copernicus CAMS), WHO-guideline flags | 48 h |
| `river_discharge` | Daily river flow at any point (GloFAS) — flood/drought signal vs the period mean | 1984→ |
| `weather_now` | Weather now + past week + 7-day forecast for any point (Open-Meteo): max/min, feels-like, rain, wind — each day's max vs the ERA5 1991–2020 normal, plus ERA5's own independent reading of the elapsed days | now ± 7 d |
| `storms` | Every active tropical cyclone: NOAA NHC/CPHC advisories (position, Saffir–Simpson category, forecast track + cone) and GDACS for the other basins, cross-checked with NASA EONET; optional bbox / min category | live |
| `earthdata_search` | Discover datasets across NASA's full Earth-science archive (~50k collections, CMR) by topic/bbox/time | catalog |
| `world_pulse` | Vital signs in three groups — civilization, life (Living Planet Index, Red List Index, fish stocks, protected areas, tree cover loss), planet (ocean pH, nitrogen, pesticides, water, plastic, ozone) — each improving/worsening/flat | per indicator |

### Life — biodiversity, species, reefs (all zero-key)

Everything that lives here matters on a global scale — animals, plants, and **fungi as a
first-class kingdom**, not an afterthought.

| Tool | What it does | Source |
| --- | --- | --- |
| `biodiversity` | What lives in a bbox/place: records by kingdom (Animalia, Plantae, **Fungi**, …), distinct and top species, IUCN-threatened species present, licence mix, recent records as map markers, and a 0–100 **score** with components + method | GBIF |
| `species` | Any animal, plant or fungus by scientific name: taxonomy breadcrumb (kingdom → species), common name, IUCN category, GBIF records worldwide / in a bbox, Open Tree of Life OTT id | GBIF + OpenTree |
| `coral_bleaching` | Reef heat stress at a point: Degree Heating Weeks, SST + anomaly, Bleaching Alert level, peak in the window, optional box stats | NOAA Coral Reef Watch |

The `biodiversity` score is deliberately small and explainable — 0.4·richness (log species)
+ 0.2·record density (log records/km²) + 0.2·share of IUCN CR/EN/VU records + 0.2·kingdom
evenness (Animalia/Plantae/Fungi/other). It is **sampling-effort dependent**: GBIF records
cluster near roads, cities and birders, and fungi/insects are under-recorded — so it tells
you how well-documented and conservation-relevant a place is, not how healthy it is. Every
result carries the full `method` block with its blind spots. For global *trends*, use
`world_pulse` (Living Planet Index −73 % since 1970; Red List Index falling).

### Valuing living nature

| Tool | What it does | Source |
| --- | --- | --- |
| `natural_value` | What a bbox/place's living ecosystems are worth per year **alive** (low/mid/high, 2020 USD), over a horizon (undiscounted + NPV, default 100 yr @ 2 %), by biome and by service, from its measured land-cover mix; plus reference values for a great whale, a forest elephant and a tree | Costanza et al. 2014 / de Groot et al. 2012 unit values · CLMS 10 m land cover 2020 via CDSE (optional; else a stated assumption) |

The financial system prices nature once it is dead — timber, gold, pasture. `natural_value`
puts a number on the work it does while it is alive: regulating climate and water, holding
soil, feeding people, sheltering species. Read the number plainly:

- **Order of magnitude, not a price.** It is *benefit transfer*: global per-biome average
  values (USD/ha/yr) applied to this place without local calibration. The true local value
  can be several times higher or lower; the band says so.
- **Shown so that "alive" has a number next to "cleared"** — so a forest-loss finding can say
  what the lost hectares were doing, and a mine can be weighed against the people downstream.
  It is not a price tag for sale, and nobody will pay it for the land.
- **A floor for one kind of value.** Sacred, relational and intrinsic values (IPBES 2022) and
  who actually benefits vs. who pays are not in the dollar column; every result lists these
  blind spots. Forest-loss findings in the ledger carry the same figure as `living_value_*`
  evidence values and a context note. Research and every number's source:
  [`docs/research/2026-09-26_valuing-living-nature.md`](docs/research/2026-09-26_valuing-living-nature.md).

The Earth is one interconnected system — and these tools are built to be cross-referenced:
ENSO ↔ fires, floods and SST anomalies; river discharge ↔ SAR flood mapping; climate trends
↔ what the imagery shows on the ground.

Every Copernicus result (`eo_render`/`eo_index`/`eo_compare`) carries a **provenance block**
— data source, sensor, composite window, cloud-mask method + masked classes, % valid pixels,
contributing scene IDs — so the output is decision-support you can audit, not a bare number.
Every indicator result names its source and carries the series, so claims are checkable.

The zero-key tools (`eo_snapshot`, `events`, `geo_resolve`, `stac_search`, all the
planetary-indicator tools and the life tools) work with no setup at all.

## Earth Watch — the public accountability ledger (new, M1)

earthdeck is growing from a monitoring toolkit into a **standing, public, evidence-first
watch on the planet** (plan: [`.plans/2026-09-26_earth-watch.md`](.plans/2026-09-26_earth-watch.md),
research: [`docs/research/`](docs/research/)). The loop is
**detect → verify → attribute → route → track the response**, and the memory of that loop
is a ledger anyone can verify:

- **Event-sourced findings** as in-toto Statements in DSSE envelopes (RFC 8785 canonical
  JSON), in an **RFC 6962 Merkle log** with the C2SP `tlog-tiles` static layout and
  Ed25519 **signed checkpoints**. `earthdeck ledger verify` re-derives everything and
  catches edits, deletions, reordering and forged entries. Zero new dependencies.
- **The trust contract is code** (`src/ledger/schema.ts`; plain language: [TRUST.md](TRUST.md)):
  no finding without evidence; a candidate is *confirmed* only by an **independent second
  signal** (never an LLM judge); **publishing is autonomous and verified afterwards**
  (policy `2026-12-22-published-statistics`; entries under the two earlier ones stay
  valid): a narration — by a fixed template or a model — plus a *publish* verdict from a
  **different identity** than the narrator (a template can never review), tier ≤ 2 (tier 3 needs a human), with the gates recorded
  on the publish event and re-checked by the ledger; **two distinct reviewers and a 72 h
  private notice to name a party**; a 30-day public right-of-reply clock; retractions and
  false positives are kept forever as our published error rate; subjects are assets,
  places and institutions — never people.
- **`world_pulse`** (tool #27, zero-key): civilization's vital signs from Our World in
  Data, each with an honest *improving / worsening / flat* direction and pace — good news
  and bad, not a news feed.
- **Dashboard → Watch tab**: case list, case page (evidence, timeline, response, verify
  links); `GET /feed.json`, `/feed.geojson` (public cases), `/ledger/checkpoint`,
  `/ledger/pub`, `/ledger/entries.jsonl`, `/ledger/tile/*`.

```bash
earthdeck watch --once     # sweep watchlists/*.json with the real tools → findings in the ledger
earthdeck watch --once --dry-run   # what would happen, writes nothing (works with zero keys: skips)
earthdeck ledger seed      # demo cases into an empty ledger (data/ledger by default)
earthdeck ledger verify    # ✓ OK — every entry is signed, canonical, rule-abiding…
earthdeck ledger show      # list cases; `show <id>` prints events
earthdeck dashboard        # → open the Watch tab

earthdeck ledger verify --remote https://<site>          # a stranger's check: the published log, key and checkpoint
earthdeck recheck --published --rule forest_loss --dry-run   # would today's rule still confirm these cases? reports only
earthdeck recheck --status candidate --rule forest_loss --max-calls 30 --dry-run --emit proposed.json   # bulk: propose expiries; resumable (--after <id>)
earthdeck reproduce <case.json | case url | id>          # re-ask the sources: match / drift / not reproducible
earthdeck corrections apply <file.json> --reviewer <handle> --dry-run   # retract / supersede / expire / renarrate, reviewed and idempotent
```

Corrections are appended, never edits: TRUST.md ("Correcting a published case") says what a
reader is shown; `schema/README.md` documents the evidence fields `reproduce` reads. In
production the ledger's only writer is the runner, so a corrections file goes through it:
`scripts/run-job.sh corrections <file> --reviewer <handle> [--dry-run]` sends it
(`earthdeck corrections payload …` prints the same payload).

`recheck` judges a case as the sweep would judge it today. Where a rule can ask its sources
about a past day (fires in protected areas, gas flaring), the rule's first test is run again
on the case's own days from the archive, then its second signal — so a case of an earlier
rule version is judged under the current one. For other rules only the second check runs.
A source that cannot answer for those days is "cannot be rechecked", never "nothing there".
`--around-km N` asks about the case's own point when an older case covers a whole watch area.

**The sweep (M2)** — `src/watch/`: a deterministic **Watch Kernel** (no LLM) runs every
AOI × rule in `watchlists/*.json`, journals every tool call, opens a *candidate* with the
primary signal, and marks it *confirmed* only when the rule's **independent second signal**
agrees (`forest_loss`: GFW alerts clearly above the area's own record of the last five years → canopy loss on the
alerted pixels in later Sentinel-2 passes, against un-alerted forest beside them;
`fires_in_protected`: VIIRS detections inside the legal boundary, more than in all but one of the earlier years on
record → a second look at least 6 hours apart, by another satellite or another pass, within 5 km (recompute any such
case from its JSON: `node scripts/check-fire-case.mjs <case.json>`);
`extreme_fire` (`watchlists/extreme-fire.json`, anywhere on land): a fire of ≥ 5 VIIRS detections of ≥ 20 MW at the night
overpass, with one within 2 km of the built-up area of a place of ≥ 1,000 people, more than its surroundings had at night in
all but one earlier year, not volcanic, not a flare or furnace → the same second look. One fire, one case: whichever of the
two fire rules opened first keeps it (why these tests: [backtest/README.md](backtest/README.md));
`flaring`: night-time heat on ≥ 7 of 30 nights, or ≥ 5 when it peaks at ≥ 20 MW → a typed, flame-hot record of the EOG annual flare survey, or a later pass).
`methane_anomaly` (tier 2): Sentinel-5P CH₄ anomaly vs 90 days → EMIT plume in the AOI;
`weather_extreme` (tier 0, `watchlists/weather.json`): ≥ 2 days hotter, or a day wetter, than every same-season day of
the last 10 years in the weather-station grid → ERA5 finds the same days extreme too; a cyclone's forecast cone over a
region → ECMWF's model has the storm at that spot (the case carries an end date and is closed with what the storm did);
`mpa_fishing` (tier 2, `watchlists/marine.json`): ≥ 50 h of apparent fishing in 30 days, and ≥ 1.5× the same days of
earlier years, in a reserve whose cited law closes it to commercial fishing → it goes on in the next 30 days.

**The flare registry.** What counts as a gas flare is decided by three files pinned by SHA-256 in
`src/clients/flareRegistry.ts`: the Earth Observation Group's annual flare surveys for 2023 and
2024 (KML; its own links return 404, the bytes are on the Internet Archive) and its 2012–2025 site
catalogue ([Zenodo](https://doi.org/10.5281/zenodo.23091822), CC BY-NC 4.0). They live in
`<ledger dir>/registry/`. The catalogue downloads itself; the Internet Archive does not serve
programs, so put the two KMLs there once (plain or `.gz`; the error names URL and hash). Until all
three are readable, flaring sweeps record a gap and open no case. Anyone can re-do a case's numbers
from its public JSON: `node scripts/verify-flaring-case.mjs <case.json | URL> [registry.kml]`.

Two zero-key tier-1 rules widen the watch beyond forests and flares
(`watchlists/indicators.json`, 30 AOIs):

| Rule · `indicator` | Crosses the line when… | Confirmed by |
| --- | --- | --- |
| `indicator_threshold` · `sea_ice` | NSIDC 5-day extent (Arctic / Antarctic) is the lowest on record for the date, by ≥ 0.2 million km² | OSI SAF's own record says the same |
| `indicator_threshold` · `marine_heatwave` | Coral Reef Watch sea surface is over the "strong heatwave" line for the season for ≥ 5 days | OISST (with ship and buoy readings) is as far above its own normal |
| `indicator_threshold` · `river_discharge` | GloFAS discharge is above every same-season day of the last 20 years for ≥ 2 days | a river gauge (USGS, WSV) where there is one, else an EONET flood within 100 km |
| `indicator_threshold` · `air_quality` | CAMS PM2.5 is ≥ 25 % over the season's 95th percentile for ≥ 3 full days | ground monitors (OpenAQ) measured the rise too; without monitors it stays single-source |
| `indicator_threshold` · `enso` | ONI has just met NOAA's event definition (≥ 5 seasons beyond ±0.5 °C) — one global case per event | OISST at the Niño3.4 centre has the same-sign anomaly (method) |
| `indicator_threshold` · `quake` | USGS M ≥ `minMagnitude` (7.0) inside the AOI box | EMSC, a separate agency, located it too |
| `indicator_trend` | a yearly world statistic (Living Planet Index, Red List Index, fish stocks, ocean pH, tree cover loss, marine protected areas) has a recent release, and over ten years it moved one way by more than the series' rounding | nothing: a published statistic, labelled `statistic`, with the source's release record |

`indicator_trend` runs one AOI per indicator (`wp-<name>`, `cooldownDays: 1`) and reads its
own earlier cases via `ledger_list`, so each indicator-year opens one case. It is closed when
its source revises the value or publishes a newer year.
Every rule must declare its **blind spots** and keeps a **regional baseline** (the AOI vs
its neighbourhood ring — "did it stop, or did it move?"); every finding carries **context**
(ENSO phase, nearby EONET events). Watermarks make late or missed runs self-heal; failures
are recorded as coverage gaps, never silence. **Control AOIs** (expected quiet) measure our
own false-positive rate. Needs `GFW_API_KEY` + CDSE creds (forest) and `FIRMS_MAP_KEY`
(fires); pairs whose keys are missing are skipped, not failed. The indicator rules need no key.

**Triage from Claude** — `ledger_list`, `ledger_get`, `ledger_verify` (read) and
`ledger_advance`, `ledger_narrate`, `ledger_review`, `ledger_propose_attribution` (append)
expose the ledger over MCP. Every write goes through the trust contract, which alone
decides: `ledger_advance` publishes when the gates hold (it computes `gates` via
`publishGates` if the model omits them) and retracts with a reason; `ledger_review` records
a `publish | hold | reject` verdict; naming a party still needs tier ≥ 2, two distinct
reviewer identities and the private-notice clock.
`earthdeck doctor` has a **Watch** section (ledger verify, each rule's keys, watchlists,
generated watchlists and their age, last sweep heartbeat).

**Discovery: watchlists from data** — `earthdeck discover --out watchlists/generated
[--max-per-list N] [--only a,b] [--budget 200]` (`src/watch/discover/`) writes five
watchlists plus `_summary.json` (counts, sources, dataset versions, request count). One
run is ~19 requests and under a minute (no CDSE, no FIRMS); it needs `GFW_API_KEY`.

| File | Source (open data) | Default N | What becomes an AOI | Rules |
| --- | --- | --- | --- | --- |
| `forest-hotspots.json` | GFW `gadm__integrated_alerts__adm2_daily_alerts` (high+ confidence, primary forest, last 30 days) + GADM 4.1 boxes | 150 districts | GADM level-2 box, tiled to ≤ 4 deg² / ≤ 2° a side (`<iso>-<adm1>-<adm2>-<i>`) | `forest_loss`, `minHa = max(25, ⌈100 ha/deg² × tile⌉)`, `minAlerts = 10 × minHa`, 90 d |
| `flaring-fields.json` | EOG VIIRS Nightfire annual flare sites (~14k) | 60 fields | sites chained within 15 km, box + 10 km, ≤ 25 deg² | `flaring` + `flaring_stopped`, 30 d |
| `methane-basins.json` | Climate TRACE v7 oil & gas CH₄ (production, refining, transport) | 40 basins | sources chained within 50 km, box + ~0.5°, ≤ 2° a side | `methane_anomaly` (defaults) |
| `protected-fires.json` | WDPA via GFW (IDs/stats only) + GFW alerts per protected area | 80 areas | tropical areas > 2,000 km² with primary forest, IUCN Ia–IV first, tiled ≤ 4 deg² | `fires_in_protected` + `forest_loss` (60 d, `minHa = max(5, ⌈40 ha/deg² × tile⌉)`), cooldown 14 d |
| `controls-generated.json` | Intact Forest Landscapes 2020 via GFW | 20 cores | ≤ 0.5° box on each IFL's deepest interior point (maximum inscribed circle), clear of hotspot tiles | `controls.json` thresholds, `control: true` |

Why the thresholds look like that: a São Félix-level frontier runs ≈ 930 ha/deg² per 90 days
and the control cores' noise is ≈ 60–76 ha/deg² — `100 ha/deg²` is the controls' 25 ha /
0.25 deg² floor scaled to the tile, so the bar depends only on geometry and does not move
between runs. Ids come from dataset ids (GADM, VNF site position, Climate TRACE source id,
WDPA site id, IFL id), so watermarks and cooldowns persist across re-runs; output is
byte-identical for the same data. Choices and their costs: the forest ranking counts only
primary-forest alerts (otherwise Sahel dryland alerts top the list; secondary forest and
cerrado frontiers rank lower); `protected-or-indigenous` marks districts with ≥ 25 % of
their alerts in IUCN Ia/Ib/II areas or LandMark lands; Climate TRACE places basin-level
estimates at a basin centroid, so a methane box is a window around that point; national
"OtherBasins" residuals and offshore basins are dropped. Sweep with
`earthdeck watch --once --watchlist watchlists/generated` (`--max` caps pairs; lists are in
rank order). In production a scheduled job re-runs it twice a month and merges the result (see
[infra/README.md](infra/README.md#generated-watchlists)); locally, `doctor` flags output older than 14 days.

**Analyst (autonomous publishing)** — `src/analyst/`: `earthdeck analyst --once` takes
confirmed findings (round-robin by rule, most novel first; `--max` defaults to the daily
case cap) through three steps, each journaled (`analyst_*` in `<ledger>/watch/journal/<day>.jsonl`,
with provider, token usage and cost per model call):

1. **Narrate — a fixed template, no model** (`template.ts`, actor `template:<rule>@<version>`):
   one template per rule and variant writes `headline`, a plain-language `narrative` (what was
   seen and by which sensor, the second signal, what it does not prove), `keyNumbers` citing
   evidence ids, `confidence` and `caveats` from the finding's structured evidence alone. The
   same **faithfulness check** a model must pass still decides: any key number not verbatim in
   its cited evidence, any other number not in the finding, or anything that looks like a
   person's name, and the narration is not appended. A rule or variant without a template is
   an error, never generic text. Optional: `--model-narrator <id>` (or `EARTHDECK_NARRATOR_MODEL`)
   has a Claude model write instead, with one retry quoting the violation.
2. **Review — a model, always** (`providers.ts`): `publish | hold | reject` with reasons and
   checks; the narration and the evidence are passed as data, not instructions. The reviewer
   is never the writer. Deterministic overrides: control AOI ⇒ reject, an identifiable
   individual ⇒ hold, `publish` contradicting its own checks ⇒ hold.
3. **Append**: `narrated` → `reviewed` → on publish (tier ≤ 2, gates pass)
   `status_changed confirmed → published` with `gates`; hold stays `confirmed` for a human;
   reject → `false_positive`. Tier 3 is never auto-published.

The reviewer's provider is a deployment choice:

| `EARTHDECK_REVIEW_PROVIDER` | key | default model | cost per case |
|---|---|---|---|
| `anthropic` (default) | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` | ≈ $0.001–0.002 |
| `gemini` | `GEMINI_API_KEY` | `gemini-3.8-flash` | $0 on the free tier |
| `openrouter` | `OPENROUTER_API_KEY` | `z-ai/glm-5.3:free` | $0 (`:free` models) |
| `groq` | `GROQ_API_KEY` | `openai/gpt-oss-120b` | $0 on the free tier |

`--model-reviewer` or `EARTHDECK_REVIEW_MODEL` picks another model. The three free ones are
called through one OpenAI-style chat-completions client with a strict JSON schema; free
tiers are rate-limited and their terms differ (Gemini's free tier may use prompts to improve
Google's products — the prompts here are public evidence). A paid tier of those providers is
priced with `EARTHDECK_REVIEW_PRICE="in,out"` ($ per 1M tokens) so the daily $ cap stays true.

```bash
ANTHROPIC_API_KEY=… earthdeck analyst --once              # template narration + Haiku review + publish
earthdeck analyst --once --dry-run --max 2                # prints the narrations; no model call, nothing appended
EARTHDECK_REVIEW_PROVIDER=openrouter OPENROUTER_API_KEY=… earthdeck analyst --once
earthdeck analyst --once --model-narrator claude-opus-5-6 # a model writes instead of the template
```

Caps: `EARTHDECK_MAX_ANALYST_CASES` (10 reviewed cases per UTC day; a failed attempt uses no
slot) and `EARTHDECK_MAX_ANALYST_USD` (3). When the provider itself fails — bad key, no
credit, quota spent, outage — the run stops at the first failure with one line
(`analyst stopped (provider_credit | provider_auth | provider_quota | provider_error): …`),
journals `analyst_stop` and exits 3; exit 1 means individual cases failed. The daily
Situation briefing is the rules-only text (free); `--situation-model` (or
`EARTHDECK_SITUATION_MODEL=1`) has a Claude model write it, at most once a day. All APIs are
called with native `fetch` (no SDK dependency); `ANTHROPIC_BASE_URL` overrides the endpoint.

**The contract as JSON Schema** — [`schema/finding-event.v1.json`](schema/finding-event.v1.json)
(JSON Schema 2020-12: the event, the in-toto Statement and the DSSE Envelope), generated
from the zod schemas with `pnpm schema`; a test fails if it drifts. It covers each event's
shape; the state rules (transitions, reviewers, publishability) live in `checkAppend`.

Env: `EARTHDECK_LEDGER_DIR` (default `data/ledger`), `EARTHDECK_LEDGER_KEY` (base64
Ed25519 seed; otherwise `ledger.key` is generated — **never commit it**; `ledger.pub` is
what you publish). Next: attribution + methane tools (M3), a scheduled public site with
Rekor/OpenTimestamps witnessing (M4), TRUST.md (M5).

## Hosting

Earth Watch runs unattended on AWS from one CloudFormation stack: EventBridge Scheduler
fires staggered sweeps every 6 h into a Lambda that pulls the ledger from S3, runs
`earthdeck watch --once`, and pushes it back only after `ledger verify` passes; the static
export is served by CloudFront. Deploy with `scripts/deploy.sh` — see
[infra/README.md](infra/README.md) for the architecture, first-deploy walkthrough, costs
(low single-digit USD/month), key rotation and tear-down.

## Setup details

Want the dashboard alongside Claude? Run `npx -y earthdeck dashboard`
in a second terminal and watch the map light up as Claude works (it's optional — tools
behave identically without it).

<details>
<summary>Claude Desktop / other MCP clients (JSON config)</summary>

```json
{
  "mcpServers": {
    "earthdeck": {
      "command": "npx",
      "args": ["-y", "earthdeck"]
    }
  }
}
```

</details>

## Unlock the satellite tools (2 free keys, ~5 minutes)

17 of the 26 tools need nothing. The rest want free credentials:

| Key | Unlocks | How to get it |
| --- | --- | --- |
| `FIRMS_MAP_KEY` | `fires_in` (live wildfire detections), `flaring` | Enter your email at [firms.modaps.eosdis.nasa.gov/api/map_key](https://firms.modaps.eosdis.nasa.gov/api/map_key/) — emailed instantly |
| `CDSE_CLIENT_ID` + `CDSE_CLIENT_SECRET` | `eo_render`, `eo_index`, `eo_search`, `eo_compare`, `sar_render`, `sar_water`, `sar_flood`, `methane_plumes`, `natural_value` land-cover mix (optional) (10 m Sentinel imagery + radar, Sentinel-5P CH₄) | Free account at [dataspace.copernicus.eu](https://dataspace.copernicus.eu/) → User Settings → **OAuth clients** → Create (copy the secret immediately — it's shown once) |
| `GFW_API_KEY` | `forest_alerts` (integrated deforestation alerts), `fire_history` (earlier years for `fires_in_protected` and `extreme_fire`) | Free [GFW account](https://www.globalforestwatch.org/), then mint a key per the [API-key guide](https://www.globalforestwatch.org/help/developers/guides/create-and-use-an-api-key/) |

Pass them where your MCP client expects env vars, e.g.:

```bash
claude mcp add earthdeck -e FIRMS_MAP_KEY=xxx -e CDSE_CLIENT_ID=xxx -e CDSE_CLIENT_SECRET=xxx \
  -- npx -y earthdeck
```

Then verify everything in one shot:

```bash
npx -y earthdeck doctor
```

```
  Zero-key data sources: ✓ ✓ ✓ ✓ ✓ ✓ ✓ ✓ ✓
  Optional keys:
    ✓ Copernicus CDSE   OAuth token OK
    ✓ NASA FIRMS        key valid (0/5000 transactions used)
  All zero-key sources reachable — 26/26 tools ready to use.
```

`doctor` checks every upstream source and tells you exactly what's ready and what's missing
(with the link to fix it). See [.env.example](.env.example) for all variables.

### Goes well with: NASA's Earthdata MCP

earthdeck's `earthdata_search` discovers datasets across NASA's catalog; for granule-level
file search, variables, and citations, NASA hosts its own MCP server over the same catalog —
the two compose nicely (NASA's finds the files, earthdeck analyzes the world):

```bash
claude mcp add --transport http earthdata https://cmr.earthdata.nasa.gov/mcp/v1
```

## The dashboard

Each tool posts a "card" — imagery overlays and NDVI/index panels render on a MapLibre map
(NASA Blue Marble basemap), events/fires/earthquakes plot as markers, time-series tools draw
charts (the Keeling curve, ONI, sea-ice vs climatology…), `planet_pulse` shows a vital-signs
grid, and `eo_compare` shows a before/after pair with the delta. The push is best-effort: if
the dashboard isn't running, tools behave exactly the same.

## Example sessions

> **You:** What's the NDVI around Manaus, and how has the forest changed since 2019?

Claude calls `geo_resolve("Manaus, Brazil")` → bbox, then `eo_index(bbox, "NDVI")` →
mean ≈ 0.28, then `eo_compare(bbox, "2019-08-01", "2026-06-01", "NDVI")` → renders both
dates and reports the NDVI delta. Meanwhile the dashboard shows the imagery, the index
panel, and the before/after comparison.

> **You:** Is the Rio Negro flooding right now?

Claude calls `river_discharge(-3.1, -60)` → latest flow 2.5× the 2-year mean (rising-water
season), then confirms from orbit with `sar_flood` → water extent +2 pts since April. Two
independent instruments, one answer — that's the point of having the whole Earth system in
one toolbox.

> **You:** What's the state of the planet?

One `planet_pulse` call: CO₂ 432 ppm (+1.8 YoY), global anomaly +1.12 °C, ENSO neutral,
both poles' sea ice below the 10th percentile, 70 quakes M5+ this week, 200 open disasters
— each with its source named.

## Develop

```bash
pnpm install
pnpm build            # tsc (server -> dist/) + vite build (web -> dist/web/)
pnpm typecheck
pnpm test             # offline test suite (node:test) — no network or API keys needed
pnpm dev              # MCP server on stdio (from source)
pnpm dev:dashboard    # dashboard server (from source)
pnpm dev:web          # vite dev server for the dashboard UI
```

Tests mock the network, so the whole suite runs with zero credentials — CI
(`.github/workflows/ci.yml`) runs typecheck + test + build on every push.

## Data sources & attribution

- NASA EOSDIS GIBS / Worldview, FIRMS, EONET, GISTEMP (NASA open data).
- Copernicus Sentinel-1/-2 via the Copernicus Data Space Ecosystem (ESA / European Union);
  Copernicus CAMS air quality and ERA5 / GloFAS via [Open-Meteo](https://open-meteo.com/) (CC-BY 4.0).
- NOAA: CPC Oceanic Niño Index, GML Mauna Loa CO₂, OISST via CoastWatch ERDDAP.
- NSIDC Sea Ice Index (G02135) · USGS Earthquake Hazards Program.
- [GeoNames](https://www.geonames.org/) populated places of 1,000 people or more (`cities1000`, CC BY 4.0), shipped as
  `watchlists/reference/geonames-places-1000.tsv.gz` for `night_fires` and `extreme_fire`.
- [GBIF.org](https://www.gbif.org/) occurrence data (per-dataset CC0 1.0 / CC BY 4.0 / CC BY-NC 4.0 —
  the `biodiversity` result reports the licence mix) · IUCN Red List categories as mirrored by GBIF ·
  [Open Tree of Life](https://tree.opentreeoflife.org/) taxonomy (CC0).
- NOAA Coral Reef Watch CoralTemp v3.1 5 km products via CoastWatch / PacIOOS ERDDAP (free; credit NOAA CRW).
- Our World in Data (CC BY 4.0) for `world_pulse`; upstream producers and licences are listed per indicator.
- `natural_value`: CLMS Global Land Cover 2020, 10 m (© European Union, Copernicus Land Monitoring Service; DOI 10.2909/602507b2-96c7-47bb-b79d-7ba25e97d0a9; free and open, attribute and state modifications); ecosystem-service unit values from Costanza et al. (2014) and de Groot et al. (2012), organism values from Chami et al. (IMF) — cited per entry in the result.
- Weather: forecast data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0; ECMWF, DWD, NOAA models) with ERA5
  (Copernicus Climate Change Service) normals; tropical cyclones from NOAA/NWS NHC & CPHC (U.S. public data,
  [weather.gov/disclaimer](https://www.weather.gov/disclaimer)) and [GDACS](https://www.gdacs.org/) (UN OCHA / EC JRC,
  provided as is); map overlays from NASA GIBS (VIIRS, GPM IMERG) and, on the local dashboard only,
  [RainViewer](https://www.rainviewer.com/) radar (personal/educational use). Source catalogue with licences:
  `docs/research/2026-09-27_live-data-sources.md`.
- Basemap & geocoding: NASA Blue Marble; OpenStreetMap Nominatim.
- Attribution: protected areas © OpenStreetMap contributors (ODbL) via Overpass; LandMark
  Indigenous & community lands (CC BY-SA 4.0) via the GFW Data API; emissions from
  [Climate TRACE](https://climatetrace.org/) (CC BY 4.0), API pinned to `/v7`
  (`EARTHDECK_CLIMATETRACE_BASE`; Overpass mirror: `EARTHDECK_OVERPASS_URL`). WDPA /
  Protected Planet (UNEP-WCMC & IUCN) via the GFW Data API: IDs + intersection stats only,
  never geometry.

## Notes

This wraps documented, public, open APIs and is scoped to your own (free) credentials. It is
**observation only** — there is no satellite tasking or control here. Respect each provider's
terms and rate limits (Copernicus processing-unit quotas, FIRMS transaction limits,
Nominatim ≤1 req/s).

## License

MIT — see [LICENSE](LICENSE).
