# Running the watch

How the sweep, the ledger commands, the watchlists and the automatic publishing work. What each rule looks for, and
the measurement behind each threshold, is in [rules.md](rules.md). What may be published, and how to challenge it, is in
[TRUST.md](../TRUST.md). The hosted version is described in [infra/README.md](../infra/README.md).

Environment variables keep the prefix `EARTHDECK_` (the product's old name), so existing setups keep working.

## The sweep

`src/watch/` runs every area × rule in `watchlists/*.json` with the same tools the MCP server offers. No language model
is involved. It writes every tool call to a journal, opens a *candidate* on the first signal, and marks it *confirmed*
only when the rule's second signal agrees.

- Runs that were late or missed catch up from stored watermarks. A source that failed is recorded as a coverage gap,
  never as "nothing happened".
- Every rule declares its blind spots, and every case carries them. Cases also carry context: the El Niño phase, nearby
  NASA EONET events and, for some rules, the same measure in the surroundings.
- A rule can look at each place once in so many hours instead of at every sweep (`everyHours`): `forest_loss` and
  `improvement` once a day, because their sources publish daily at most. Each area has its own fixed time, so the calls
  spread over the day. The sweep counts the others as "not due yet"; a failed or skipped check stays due.
- A place's fire record of finished years (`fire_history`) is stored in `watch/cache.json` for up to 90 days. A backtest
  neither reads nor writes it.
- Control areas, where nothing is expected, measure our own false-alarm rate.
- A rule whose keys are missing is skipped, not failed. The indicator and weather rules need no key.

```bash
terrakeep watch --once --dry-run   # what would happen; writes nothing (works with zero keys)
terrakeep watch --once             # sweep watchlists/*.json, findings go to the ledger
terrakeep ledger seed              # demo cases into an empty ledger (data/ledger by default)
terrakeep ledger verify            # re-derive and check the whole ledger
terrakeep ledger show              # list cases; `show <id>` prints one case's events
terrakeep dashboard                # then open the Watch tab
terrakeep doctor                   # its Watch section: ledger, each rule's keys, watchlists and their age, last sweep
```

The ledger lives in `EARTHDECK_LEDGER_DIR` (default `data/ledger`). Its signing key comes from `EARTHDECK_LEDGER_KEY`
(base64 Ed25519 seed); without it a `ledger.key` is generated. **Never commit that file.** `ledger.pub` is what you publish.

The local dashboard also serves the ledger: `GET /feed.json`, `/feed.geojson` (public cases), `/ledger/checkpoint`,
`/ledger/pub`, `/ledger/entries.jsonl` and `/ledger/tile/*`.

## Re-checking and correcting cases

```bash
terrakeep reproduce <case.json | case url | id>          # ask the sources again: match / drift / not reproducible
terrakeep recheck --published --rule forest_loss --dry-run   # would today's rule still confirm these cases? reports only
terrakeep recheck --status candidate --rule forest_loss --max-calls 30 --dry-run --emit proposed.json   # in bulk; resumable (--after <id>)
terrakeep corrections apply <file.json> --reviewer <handle> --dry-run   # retract / supersede / expire / renarrate
node scripts/check-fire-case.mjs <case.json>             # recompute a fires_in_protected case from its public JSON
node scripts/verify-flaring-case.mjs <case.json | URL> [registry.kml]   # the same for a flaring case
```

Corrections are appended, never edits: [TRUST.md](../TRUST.md) ("Correcting a published case") says what a
reader is shown; [schema/README.md](../schema/README.md) documents the evidence fields `reproduce` reads. In
production the ledger's only writer is the runner, so a corrections file goes through it:
`scripts/run-job.sh corrections <file> --reviewer <handle> [--dry-run]` sends it
(`terrakeep corrections payload …` prints the same payload).

`recheck` judges a case as the sweep would judge it today. Where a rule can ask its sources
about a past day (fires in protected areas, gas flaring), the rule's first test is run again
on the case's own days from the archive, then its second signal — so a case of an earlier
rule version is judged under the current one. For other rules only the second check runs.
A source that cannot answer for those days is "cannot be rechecked", never "nothing there".
`--around-km N` asks about the case's own point when an older case covers a whole watch area.

## The flare registry

What counts as a gas flare is decided by three files pinned by SHA-256 in
`src/clients/flareRegistry.ts`: the Earth Observation Group's annual flare surveys for 2023 and
2024 (KML; its own links return 404, the bytes are on the Internet Archive) and its 2012–2025 site
catalogue ([Zenodo](https://doi.org/10.5281/zenodo.23091822), CC BY-NC 4.0). They live in
`<ledger dir>/registry/`. The catalogue downloads itself; the Internet Archive does not serve
programs, so put the two KMLs there once (plain or `.gz`; the error names URL and hash). Until all
three are readable, flaring sweeps record a gap and open no case. Anyone can re-do a case's numbers
from its public JSON: `node scripts/verify-flaring-case.mjs <case.json | URL> [registry.kml]`.

## Watchlists from data

`terrakeep discover --out watchlists/generated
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
`terrakeep watch --once --watchlist watchlists/generated` (`--max` caps pairs; lists are in
rank order). In production a scheduled job re-runs it twice a month and merges the result (see
[infra/README.md](../infra/README.md#generated-watchlists)); locally, `doctor` flags output older than 14 days.

## The public site: what is refreshed, and how its age is shown

`terrakeep watch export --out <dir>` writes the whole site from the ledger. In production it runs after every
sweep (every 6 hours), so nothing on the site is older than that unless a source is.

| On the page | Comes from | Refreshed | How its age is shown |
| --- | --- | --- | --- |
| Cases, tally, "The watch" (24 h / 7 d) | the ledger's own dates | every export | "Last check" with the time of the last sweep |
| "The planet today" (level, reasons) | `situation/<day>.json`, written once a day by fixed rules (`src/watch/situation.ts`) | daily | "written HH:MM UTC"; a briefing from an earlier day is headed "The planet on <day>" and says how many days old it is |
| Vital signs (`api/vitals.json`) | NOAA GML (CO₂), NASA GISS (temperature), NOAA CPC (El Niño), NSIDC (sea ice), USGS (earthquakes), fetched by the export (`src/watch/vitals.ts`) | every export | every reading carries the date it is for; one older than its source's rhythm allows is marked "old reading" |
| Long-term trends (`api/pulse.json`) | Our World in Data | every export, cached | the year of each value |
| Live layers on the map | NASA GIBS, USGS, NOAA, asked by the reader's browser | when switched on | each layer's note says how far behind it runs |

Vital signs: each source is fetched on its own with a timeout. If one fails, its last good reading is used from
the cache beside the ledger (`vitals.json`, same folder as `pulse.json`) and keeps the date it was really
fetched; if there is none, the sign is listed as not available. A number is never filled in. `--no-pulse`
skips both the trends and the vital signs (the offline tests use it); `--pulse-cache <file>` reads the trends
from a file.

A reading is "old" when the end of the period it is for is further back than the source's rhythm plus its
usual delay: CO₂ 50 days, temperature 60, El Niño 75, sea ice 5, earthquakes 2 (`staleAfterDays`). The page
checks this again in the reader's browser, so a tab left open for a week says so too.

The site is drawn by the capture tour in [ui-capture.md](ui-capture.md); its budgets (no blank frame at the
zoom limit, no layout shift on load, transition times) are browser tests in `test/e2e/site-budgets.e2e.mjs`.

## The analyst: writing, reviewing, publishing

`src/analyst/`: `terrakeep analyst --once` takes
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
   is never the writer. Deterministic overrides: a control AOI (a tag on the watch list, never
   the model's answer) ⇒ reject, the model's own `reject` ⇒ hold, an identifiable individual ⇒
   hold, `publish` contradicting its own checks ⇒ hold. A model's answer can make the outcome
   more cautious, never terminal.
3. **Append**: `narrated` → `reviewed` → on publish (tier ≤ 2, gates pass)
   `status_changed confirmed → published` with `gates`; hold stays `confirmed` for a human;
   only a control AOI goes to `false_positive`. Tier 3 is never auto-published. A held case
   whose template has since been reworded is narrated and reviewed again; `terrakeep analyst
   --shadow` runs narration and review on a ledger copy without appending anything.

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
ANTHROPIC_API_KEY=… terrakeep analyst --once              # template narration + Haiku review + publish
terrakeep analyst --once --dry-run --max 2                # prints the narrations; no model call, nothing appended
EARTHDECK_REVIEW_PROVIDER=openrouter OPENROUTER_API_KEY=… terrakeep analyst --once
terrakeep analyst --once --model-narrator claude-opus-5-6 # a model writes instead of the template
```

Caps: `EARTHDECK_MAX_ANALYST_CASES` (10 reviewed cases per UTC day; a failed attempt uses no
slot) and `EARTHDECK_MAX_ANALYST_USD` (3). When the provider itself fails — bad key, no
credit, quota spent, outage — the run stops at the first failure with one line
(`analyst stopped (provider_credit | provider_auth | provider_quota | provider_error): …`),
journals `analyst_stop` and exits 3; exit 1 means individual cases failed. The daily
Situation briefing is the rules-only text (free); `--situation-model` (or
`EARTHDECK_SITUATION_MODEL=1`) has a Claude model write it, at most once a day. All APIs are
called with native `fetch` (no SDK dependency); `ANTHROPIC_BASE_URL` overrides the endpoint.

## From Claude

`ledger_list`, `ledger_get`, `ledger_verify` (read) and
`ledger_advance`, `ledger_narrate`, `ledger_review`, `ledger_propose_attribution` (append)
expose the ledger over MCP. Every write goes through the trust contract, which alone
decides: `ledger_advance` publishes when the gates hold (it computes `gates` via
`publishGates` if the model omits them) and retracts with a reason; `ledger_review` records
a `publish | hold | reject` verdict; naming a party still needs tier ≥ 2, two distinct
reviewer identities and the private-notice clock.

