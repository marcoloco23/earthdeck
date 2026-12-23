# TerraKeep

**Keeping Earth within its limits.** An open, evidence-first watch on the planet: forests, fires, methane, oceans,
rivers, air and ice.

**Live: [vitalearth.io](https://vitalearth.io)**

Satellites and measuring stations publish what they see. TerraKeep reads those open feeds several times a day, opens a
case when a place does something unusual, looks for a second, independent signal, has the write-up reviewed, and only then
publishes it. Every step is a signed entry in a public log that anyone can check, including the cases that turned out
to be wrong.

This repository holds two things:

1. **An MCP server with 56 tools** that gives Claude (or any MCP client) open Earth data: satellite images, fires, floods,
   El Niño, CO₂, sea ice, species, storms and more. 41 of them need no key.
2. **The watch** behind the site: the rules, the signed ledger, the backtest and the site itself.

## Try it in 60 seconds (no key, no account)

You need Node 20 or newer.

```bash
npx -y terrakeep demo
```

A dashboard opens in your browser and fills with live data: CO₂, global temperature, El Niño, Arctic sea ice, this
week's earthquakes and open natural disasters.

Add it to Claude Code:

```bash
claude mcp add terrakeep -- npx -y terrakeep
```

Then ask: *"What's the state of the planet right now?"* · *"Is El Niño coming?"* · *"How has Berlin's climate changed
since 1950?"* · *"Any big earthquakes this week?"*

<details>
<summary>Claude Desktop and other MCP clients (JSON config)</summary>

```json
{
  "mcpServers": {
    "terrakeep": {
      "command": "npx",
      "args": ["-y", "terrakeep"]
    }
  }
}
```

</details>

For the live map beside your chat, run `npx -y terrakeep dashboard` in a second terminal. Tools send it their results when
it is there and work the same without it.

## Check our work

You do not have to trust the site. This downloads the published log and checks every signature, the order of events, the
publishing rules and the signed checkpoint:

```bash
npx -y terrakeep ledger verify --remote https://vitalearth.io
```

Or use the single-file verifier the site serves, with nothing to install but Node:

```bash
curl -sO https://vitalearth.io/verify.mjs && node verify.mjs https://vitalearth.io
```

To ask the original sources again about one case, take its JSON from its page:
`npx -y terrakeep reproduce <case url or file>`. Newer cases store the exact request behind each number. For older ones it
says "not reproducible".

How it is built: findings are events in in-toto Statements with DSSE envelopes (RFC 8785 canonical JSON), in an RFC 6962
Merkle log with the C2SP `tlog-tiles` layout and Ed25519 signed checkpoints. The event format is a
[JSON Schema](schema/README.md). What may be published, by whom, and how to challenge it: **[TRUST.md](TRUST.md)**.

## The rules

A rule decides when a case opens and what counts as the second signal. Fixed code decides both, never a language model.
Each rule has a version, a list of blind spots, and a place in **[docs/rules.md](docs/rules.md)** with its thresholds and
the measurements behind them.

| Rule | Version | Opens a case when… | Second signal |
| --- | --- | --- | --- |
| `forest_loss` | 2.0 | deforestation alerts exceed the area's own record of up to five years | canopy loss on the alerted pixels in later Sentinel-2 passes |
| `fires_in_protected` | 3.0 | strong fire inside a protected area's boundary exceeds all but one earlier year | another satellite or pass, at least 6 hours apart |
| `extreme_fire` | 1.0 | a fire burns strongly through the night at a settlement, unusual for its surroundings | another satellite or pass, at least 6 hours apart |
| `flaring` | 2.0 | night-time heat persists for weeks at a gas flare | the annual flare survey, or a later pass |
| `flaring_stopped` | 2.0 | a known flare stays dark for 30 nights | the next 30 nights are dark too |
| `methane_anomaly` | 1.0 | Sentinel-5P sees methane well above the area's 90-day mean | a methane plume seen by NASA's EMIT |
| `weather_extreme` | 2.0 | heat or rain beats every same-season day of ten years, or a cyclone's forecast path crosses a region | the ERA5 reanalysis, or ECMWF's model |
| `indicator_threshold` | 2.0 | sea ice, sea heat, a river, air, El Niño or an earthquake crosses its line | a separate record or agency for each |
| `indicator_trend` | 2.0 | a yearly world statistic has a new release and a clear ten-year direction | none: labelled a *published statistic* |
| `improvement` | 1.0 | good news: less clearing, flaring, reef heat, smoke or fire than before | mostly a later look at the same source |
| `mpa_fishing` | 2.0 | apparent fishing in a reserve whose law closes it to commercial fishing | it goes on for the next 30 days |

**Would they have caught it?** `terrakeep backtest` replays the rules over documented past events, using only data from
before each simulated day. Of 29 events (run of 22 December 2026), 18 were caught, 1 was opened but never confirmed, 8 were
missed and 2 could not be judged. Of 15 quiet places and look-alikes, 14 stayed quiet, 1 opened a false candidate and none was
confirmed. All results, misses included: [backtest/results/summary.md](backtest/results/summary.md).

```bash
git clone https://github.com/marcoloco23/terrakeep.git && cd terrakeep
pnpm install && pnpm build
cp .env.example .env     # add the keys you have; a rule without its key is reported as not run
node --env-file=.env dist/cli.js backtest --event maui-lahaina-fire-2023.json
```

How the replay works and how to add an event: [backtest/README.md](backtest/README.md). Running the sweeps, the ledger
and the publishing step yourself: [docs/watch.md](docs/watch.md). Hosting it on AWS: [infra/README.md](infra/README.md).

## The 56 tools

"Key" names the free credential a tool needs; "—" means none.

### Look at a place

| Tool | What it does | Key |
| --- | --- | --- |
| `geo_resolve` | Place name → bounding box (OpenStreetMap) | — |
| `place_at` | The administrative area at a point, and mapped heavy industry nearby | — |
| `eo_snapshot` | Quick satellite image (NASA Worldview, MODIS/VIIRS) | — |
| `stac_search` | Find Sentinel and Landsat scenes, with links to the files | — |
| `eo_similar` | "Find everywhere that looks like this", with AlphaEarth satellite embeddings | — |
| `eo_search` | Search the Sentinel-2 archive by date and cloud cover | CDSE |
| `eo_render` | 10 m Sentinel-2 image: true colour, false colour or vegetation | CDSE |
| `eo_index` | Vegetation, water or burn index statistics (NDVI, NDWI, NBR) | CDSE |
| `eo_compare` | The same place at two dates, and what changed | CDSE |
| `sar_render` | Sentinel-1 radar image, through cloud, smoke and darkness | CDSE |
| `sar_water` | Share of an area under water, by radar | CDSE |
| `sar_flood` | Newly flooded area between two dates, by radar | CDSE |
| `gee_query` | Land cover, biomass, population or forest change for a box (Google Earth Engine) | GEE |

### Fires, forests, gas, fishing

| Tool | What it does | Key |
| --- | --- | --- |
| `events` | Open natural disasters worldwide (NASA EONET) | — |
| `fires_in` | Fires and heat sources seen by satellite (NASA FIRMS) | FIRMS |
| `night_fires` | Fires still burning strongly at about 01:30 local time, grouped, with the nearest settlement | FIRMS |
| `fire_history` | A place's own fire record, year by year since 2012 | GFW |
| `forest_alerts` | Deforestation alerts in the tropics (Global Forest Watch), with the area's own past | GFW |
| `flaring` | Gas flares: heat that persists night after night, checked against the flare registry | FIRMS |
| `methane_plumes` | Methane: Sentinel-5P anomaly, and EMIT plumes (the plume part needs no key) | CDSE |
| `emitters` | Emitting sites in an area (Climate TRACE) | — |
| `fishing_activity` | Apparent fishing hours in an area or marine reserve (Global Fishing Watch) | GFW Fishing |

### The planet over time

| Tool | What it does | Key |
| --- | --- | --- |
| `planet_pulse` | The vital signs in one call: CO₂, temperature, El Niño, sea ice, quakes, disasters | — |
| `world_pulse` | How people and nature are doing, each indicator improving, worsening or flat (Our World in Data) | — |
| `owid_statistic` | One yearly world statistic with its unit, release date and citation | — |
| `co2` | CO₂ in the air at Mauna Loa, since 1958 | — |
| `global_temp` | Global temperature, since 1880 (NASA GISTEMP) | — |
| `enso` | El Niño and La Niña, since 1950 (NOAA) | — |
| `ocean_temp` | Sea-surface temperature at any point, since 1981 (NOAA OISST) | — |
| `sea_ice` | Arctic and Antarctic sea ice, since 1978 (NSIDC) | — |
| `climate_history` | How a place's climate changed, since 1940 (ERA5) | — |
| `seasonal_history` | Recent days against the same weeks of earlier years | — |
| `earthdata_search` | Search NASA's catalogue of about 50,000 datasets | — |

### Weather, water, air, earthquakes

| Tool | What it does | Key |
| --- | --- | --- |
| `weather_now` | Weather now and for 7 days, against the 1991–2020 normal | — |
| `storms` | Active tropical cyclones with forecast paths (NHC, GDACS) | — |
| `storm_track` | Where a past cyclone went (NASA EONET) | — |
| `model_low` | Whether ECMWF's weather model shows a storm at a point | — |
| `river_discharge` | River flow at any point, since 1984 (GloFAS model) | — |
| `river_level` | Measured level at a German federal river gauge | — |
| `air_quality` | Fine dust, ozone and NO₂ at any point (CAMS model) | — |
| `air_monitors` | Fine dust measured on the ground (OpenAQ) | — |
| `quakes` | Recent earthquakes (USGS) | — |

### Life and land

| Tool | What it does | Key |
| --- | --- | --- |
| `biodiversity` | What lives in a place, by kingdom, with threatened species (GBIF) | — |
| `species` | Any animal, plant or fungus: taxonomy, threat status, records | — |
| `coral_bleaching` | Heat stress on a reef (NOAA Coral Reef Watch) | — |
| `protected_areas` | Protected and Indigenous lands in an area (more sources with a GFW key) | — |
| `points_in_protected_areas` | Which points lie inside a protected area's legal boundary | — |
| `natural_value` | An order-of-magnitude value of what an area's living ecosystems do each year (measured land cover with CDSE) | — |

`biodiversity` reflects where people have looked, not how healthy a place is. `natural_value` applies global averages to one
place and is not a price; the sources of every number are in [the research note](docs/research/2026-09-26_valuing-living-nature.md).

### The ledger and the dashboard

| Tool | What it does | Key |
| --- | --- | --- |
| `ledger_list` · `ledger_get` · `ledger_verify` | Read and check the local ledger | — |
| `ledger_narrate` · `ledger_review` · `ledger_advance` · `ledger_propose_attribution` | Append to the local ledger; its rules decide what is accepted | — |
| `narrate` | Post a note to the dashboard | — |

Results name their source, and imagery comes with the scenes, dates and cloud mask it was made from, so an answer can be checked.

## Free keys

| Key | Needed by | Where to get it |
| --- | --- | --- |
| FIRMS: `FIRMS_MAP_KEY` | `fires_in`, `night_fires`, `flaring` | By email, at once: [firms.modaps.eosdis.nasa.gov/api/map_key](https://firms.modaps.eosdis.nasa.gov/api/map_key/) |
| CDSE: `CDSE_CLIENT_ID`, `CDSE_CLIENT_SECRET` | `eo_search`, `eo_render`, `eo_index`, `eo_compare`, `sar_*`, `methane_plumes` | Account at [dataspace.copernicus.eu](https://dataspace.copernicus.eu/) → User Settings → OAuth clients (the secret is shown once) |
| GFW: `GFW_API_KEY` | `forest_alerts`, `fire_history` | [Global Forest Watch guide](https://www.globalforestwatch.org/help/developers/guides/create-and-use-an-api-key/) |
| GEE: `GEE_SERVICE_ACCOUNT_JSON`, `GEE_PROJECT` | `gee_query` | A Google Cloud project registered for Earth Engine: [setup notes](docs/research/2026-09-26_google-earth-engine.md) |
| GFW Fishing: `GFW_FISHING_TOKEN` | `fishing_activity` | [Global Fishing Watch API](https://globalfishingwatch.org/our-apis/) (non-commercial use) |

```bash
claude mcp add terrakeep -e FIRMS_MAP_KEY=xxx -e CDSE_CLIENT_ID=xxx -e CDSE_CLIENT_SECRET=xxx -- npx -y terrakeep
npx -y terrakeep doctor     # what is reachable, which keys work, and where to get the missing ones
```

All variables: [.env.example](.env.example). For file-level search in NASA's archive, NASA runs its own MCP server, which
works well next to this one: `claude mcp add --transport http earthdata https://cmr.earthdata.nasa.gov/mcp/v1`.

## The old name

The project used to be called `earthdeck`. Some things keep that name on purpose, because changing them would break something:

- the command `earthdeck`, an alias of `terrakeep` in this package. The old npm package `earthdeck` is separate and gets no
  new versions from here, so change `npx -y earthdeck` to `npx -y terrakeep` in your config;
- environment variables (`EARTHDECK_*`) and the cache folder `~/.cache/earthdeck`;
- everything inside the signed ledger: the signer `earthdeck`, the log's origin line and the schema ids under `earthdeck.dev`.
  They are identifiers, not links. Changing them would make past entries fail their check;
- the names of the AWS resources that run the site.

## Develop

```bash
pnpm install          # also builds
pnpm test             # offline: no network, no keys
pnpm typecheck && pnpm typecheck:test
pnpm build            # server, dashboard, site
pnpm dev              # MCP server from source
```

Want to add a rule, an event or a tool? Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Data sources and attribution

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
- **The one source that is not open data:** on the public site, when its owner has set a key, the map's background
  picture zoomed in past the Sentinel-2 mosaic (about 10 m a pixel) is Esri World Imagery, a commercial product used on
  its free tier (Powered by Esri; providers are named in the map's credits). Its pictures are undated and can be years
  old. It is a backdrop only: every case, number and evidence image comes from the open sources above. The map says so
  while it shows, and "Open imagery only" in the map's credits switches it off. Without a key the map stops at the
  mosaic. See [docs/runbook.md](docs/runbook.md#deep-zoom-imagery-esri-world-imagery).
- Protected areas © OpenStreetMap contributors (ODbL) via Overpass; LandMark
  Indigenous & community lands (CC BY-SA 4.0) via the GFW Data API; emissions from
  [Climate TRACE](https://climatetrace.org/) (CC BY 4.0), API pinned to `/v7`
  (`EARTHDECK_CLIMATETRACE_BASE`; Overpass mirror: `EARTHDECK_OVERPASS_URL`). WDPA /
  Protected Planet (UNEP-WCMC & IUCN) via the GFW Data API: IDs + intersection stats only,
  never geometry.
- Global Forest Watch (integrated alerts, VIIRS fire archive) and Global Fishing Watch (apparent fishing effort; non-commercial terms).
- Gas flares: Earth Observation Group, VIIRS Nightfire annual surveys and the 2012–2025 site catalogue (CC BY-NC 4.0).

TerraKeep only observes. It uses public, open interfaces with your own free credentials (the deep-zoom background above is the one exception) and cannot task a satellite. Please
respect each provider's terms and limits (Copernicus processing units, FIRMS transactions, Nominatim's one request a second).

## Licence

The code is MIT: see [LICENSE](LICENSE). The data belongs to its providers under the terms above, some of them non-commercial.
