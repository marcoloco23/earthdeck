# PROGRESS — TerraKeep

Session-by-session history, newest first. Each entry: focus, what got done, build/smoke
status, next priorities. The live task pointer is in [CONTINUITY.md](CONTINUITY.md).

---

## Session: 2026-12-25 — Flaring record by place: a third switch state that names no company

Owner decision: no name on the project, no legal exposure. The site stays anonymous, no company is named or ranked,
no notices are sent. What goes public is the record by place and governments' own pledges.

- [x] `EARTHDECK_ACCOUNTABILITY=places` (`src/accountability/mode.ts`, `places.ts`, `placesPage` in `page.ts`): `/flaring/`
      and `api/flaring/scoreboard.json` by country and site; endorsing governments first, alphabetical, not ranked; per
      site nights lit of nights checked, last lit, strongest reading, yearly survey, links to case and signed record;
      "OGIM v3.1, flare <id>" instead of a name, only for confidence `record`. `off` and `on` unchanged.
- [x] Test: every operator string of the fixture extracts is searched in every exported byte; a hit fails.
- [x] Guards: the owner preview is refused in a deploying process and over a public export, and marks its output so
      the runner refuses to upload it; `ledger_propose_attribution` refuses a party unless the mode is `on` and the
      party was told 72 h earlier.
- [x] TRUST.md: what the flaring record shows, and that companies are not named. `docs/accountability.md`: the three modes.
- [x] On a read-only copy of the production ledger: 14 sites in 7 countries (11 in 5 endorsing countries), 10 linked to a
      listed flare, 34 whole-field cases; no operator named in any exported file.

**Build status**: `pnpm test` · `pnpm typecheck` · `pnpm typecheck:test` · `pnpm build`.
**Next**: upload the two extracts to `ledger/registry/`, deploy with `EARTHDECK_ACCOUNTABILITY=places`.

---

## Session: 2026-12-24 — Flaring accountability: operator per public record, commitments, a scoreboard, notice drafts (behind a switch, off)

Owner's direction: hold verified cases against who is responsible and what they pledged, and keep a signed public
record of what happened next. First domain: gas flaring. Nothing of it is public: `EARTHDECK_ACCOUNTABILITY` is off.

- [x] Research (`docs/research/2026-12-24_flaring-accountability.md`): operator sources with licence and date,
      commitment lists, who already does this, ground rules, eight legal questions for the owner.
- [x] Operator records (`src/accountability/operators.ts`, `attribute.ts`): OGIM v3.1 flare layer (CC BY 4.0), cross-checked
      against the World Bank's flare-level file (linked and hashed, not republished). `record` / `likely` / `unknown`;
      refuses when two operators are in range or the files disagree. Extracts built by `scripts/build-flare-operators.mjs`.
- [x] Commitments (`commitments.ts`): "Zero Routine Flaring by 2030" endorsers, 60 companies and 37 governments, name for
      name; a pledge attaches only when the record names the pledging company itself.
- [x] Ledger (`record.ts`, `schema.ts`): attribution and commitments as new evidence beside the signed text; an operator is
      written into the ledger no earlier than 72 h after its notice (`notified.sentAt`, `notified.proof`); replies word for
      word; `no_response` after 30 days. Planned first, all or nothing, idempotent.
- [x] Scoreboard (`scoreboard.ts`, `page.ts`): `/flaring/` and `api/flaring/scoreboard.json`; owner preview by flag only.
- [x] Notice drafts (`notice.ts`, `terrakeep accountability notices`): plain text into a private folder. Nothing is sent.
- [x] On a read-only copy of the production ledger: 132 flaring cases → record 104, likely 7, unknown 21. Hand-check of
      26 against a second source: 19 agree, 4 name a parent or contractor, 3 are out of date (table in the research doc).

**Build status**: `pnpm test` 796 pass · `pnpm typecheck` · `pnpm typecheck:test` · `pnpm build`.
**Next**: the owner's answers to the legal questions; a third-source check per operator before any notice; a runner job
for `accountability record`; TRUST.md paragraph when the switch goes on.

---

## Session: 2026-12-23 — Public site: a live state-of-the-planet landing, a designed map, cases at a glance, a capture harness

Who it is for (in the PR body): someone asking how the planet is today; a journalist or analyst who must cite and
verify; someone watching one place; a developer. The landing leads with the day's briefing and six vital signs, each
with its own date.

- [x] Landing: six modes (Today, Cases, Planet, Live, Record, About). Today = the briefing (level, reasons, when
      written, "from N days ago" when stale), vital-sign tiles with real series, what the watch did in 24 h / 7 d, the
      newest signals and published cases. Planet = each vital sign with its record, source, date, "show on the map".
- [x] Vital signs (`src/watch/vitals.ts`, `api/vitals.json`): CO₂, global temperature, ENSO, Arctic and Antarctic sea
      ice, earthquakes. Fetched at export; each carries its as-of date and a stale flag (co2 50 d, temperature 60 d,
      ENSO 75 d, ice 5 d, quakes 2 d). Table of what refreshes how often: `docs/watch.md`.
- [x] Briefing levels (`src/watch/situation.ts`, TRUST.md): a new El Niño case and a sea-ice low are **watch**, not
      urgent. A rules headline that only repeats the first item is shown once. The stored record of a day is rewritten
      by the next analyst run after deploy.
- [x] Map: zoom stops at 13.5, where the imagery does; cloud-free Blue Marble stays under everything, so no black
      holes or cloud swaps; pole fan removed (`gibs-cap://`); country names bundled (no vector tiles before zoom 3.5:
      third-party bytes at first view 5.3 MB → 0.4 MB); town names above pin rings; legends beside the zoom buttons;
      atmosphere, idle turn (off with reduced motion or after any touch); a mode switch never moves the camera;
      closing a case takes its overlays off before the flight back; a link followed inside a case is obeyed.
      The live globe opens at exactly the still globe's size, and the still picture (`scripts/site-globe.mjs`,
      `GLOBE_DISTANCE`) is drawn from the same distance, so the hand-over is a cross-fade, not a change of shape;
      the still one leaves only once the live one is fully in. A case's outline, alerts and pictures are drawn when
      the camera lands (was: when the last base tile had arrived). A flight is not ended by the panel or sheet
      moving under it: it goes on to the same place in the new visible area.
- [x] Case view and case page: status, title, where / seen / how sure / status, key numbers with their source and
      date, the day's own satellite picture with source and date, timeline, check / data / cite / copy-link. On a
      narrow screen the page opens on those facts and the place picture follows. The signed narration is unchanged.
- [x] Phone: the map starts when the page is quiet, as on desktop (was: 8 s or first touch); the sheet keeps its
      height when a case opens and returns to it on close; its text box ends at the screen's edge, so nothing scrolls
      the page behind it; the map's search field is hidden under a full sheet. Closing a case flies the map back
      to where the reader was, also when the case is closed while the camera is still on its way to it (the sheet
      coming down used to stop that flight half-way; the motion a camera call replaces no longer counts as a
      place the reader went); the map's centre moves
      with the sheet, not after it; pulled past its top, the sheet gives 20 px at most and nothing shows below it.
- [x] Vital signs: the temperature line is the same calendar month of every year, so it ends on the figure above it
      (was yearly means, which end a year earlier and lower).
- [x] `scripts/ui-capture.mjs` + `scripts/ui-capture.tour.mjs` + `docs/ui-capture.md`: the same tour, videos, frame
      strips, numbers. `scripts/country-labels.mjs` regenerates the bundled country names.
- [x] Budgets as tests: `test/e2e/site-budgets.e2e.mjs` (no blank at the zoom limit, layout shift at load ≤ 0.02, mode
      switch ≤ 300 ms and no camera move, live globe = still globe in size, case flight ≤ 2.5 s, a closed case's
      overlays off at once, sheet ≤ 0.7 s); phone case open/close in
      `site-layout.e2e.mjs`. `pnpm test:e2e` now runs one file at a time (three software-GL browsers starved each other).
- Checks: `pnpm test` 780/780, typecheck, typecheck:test, build, `pnpm test:e2e` 12/12 against a local export.
  Lighthouse 13.9.1 mobile: landing 99–100/100/100/100, case page 100/100/100/100. axe-core 4.14.1: 0 violations on
  44 page states (11 pages and panel states × desktop/phone × dark/light). Bundle (gzip): text pages 10.4 kB (budget
  14), landing 27.5 kB (32), map 280.4 kB (300).
- Not done: tested in Chromium only (touch emulation), no physical phone, no Safari; wheel zoom near the globe's edge
  still drifts (MapLibre); duplicate village names at the deepest zoom come from OSM; the caption names the sharp
  mosaic over open ocean where only Blue Marble has a picture.

---

## Session: 2026-12-23 — Analyst gate: a model cannot close a case; `reinstate`; reviewer measured

Cause: the run of 2026-12-23 10:27 UTC closed four sound cases as false alarms because the reviewer (claude-haiku-5-5)
ticked `checks.controlAoi` for areas that are not control areas and `enforce()` turned the tick into a reject.

- [x] Gate (`src/analyst/analyst.ts`): only `isControl(f)` closes a case; `controlAoi` is gone from the review schema and
      prompt (old answers still parse, the field is dropped); a model `reject` is recorded as a forced hold. Stated in TRUST.md.
- [x] `reinstated` event + corrections action `reinstate` (reviewer only, from `false_positive`/`expired`, closing entry by
      `model:`/`system:`, never published, no successor case open). Case page banner, metrics by status, JSON schema,
      TRUST.md, `schema/README.md`, runbook. `docs/audits/2026-12-23_reinstate.proposed.json` (4 cases) — NOT applied.
- [x] Templates say what the evidence shows: flaring (headline names the registry result, counts are counts of the case
      box, last-lit date only where the evidence states it, furnace limit on listed flares), El Niño second check (one
      grid cell, own ten-year normal, sign only), improvement (ring caveat no longer reversed), blind-spot caveats in
      every template that lacked them. New template versions; a narrated, unpublished case is written and reviewed again.
- [x] Flaring evidence keys renamed for new cases (`sourcesInCaseBox`, `registeredFlaresInCaseBox`, `registryYear`); the
      summary states the last lit night. Rule version unchanged (no threshold or check changed).
- [x] `terrakeep analyst --shadow` (`src/analyst/shadow.ts`): narration + review on a ledger copy, appends nothing.
- Proof on a scratch copy of the production ledger (8,970 events replayed under a throwaway key, all accepted by
  today's contract; the untouched copy verifies byte for byte; `verify.mjs` accepts the log with the new event).
- Not deployed, nothing applied to production. Publishing stays paused.

---

## Session: 2026-12-23 — Global Forest Watch: every forest area once a day, fires keep their share

- [x] `Rule.everyHours` (forest_loss, improvement: 24): each area has its own fixed time in the day; about 150 of 605 per window.
- [x] `src/watch/cache.ts`: `fire_history` answers are stored in `watch/cache.json` (90 days for a protected area); bypassed under a pinned clock.
- [x] Reservations (`EARTHDECK_RESERVE_<PROVIDER>_CALLS_<RULE>`): 160 calls for fires_in_protected, 20 for extreme_fire; cap 400 → 1,000
      of the 10,000 a day the API's published source gives a key. Arithmetic and sources: `infra/README.md`, Quotas.
- No rule threshold or version changed. Not deployed.

---

## Session: 2026-12-23 — one name: TerraKeep (package, command, server, docs)

- [x] npm package, MCP server and command are `terrakeep` 0.4.0; `earthdeck` stays as a command alias.
- [x] README rewritten; new `docs/rules.md` (every rule, threshold and measurement), `docs/watch.md` (running the watch,
      moved out of the README), `CONTRIBUTING.md`. A test keeps rule versions and the tool count in the docs true.
- [x] Site texts: published yearly statistics are named as the exception to the second signal; the review is no longer
      called human; "1 cluster(s)" reads as words.
- Kept on purpose: ledger ids, policy ids, `EARTHDECK_*`, `~/.cache/earthdeck`, AWS resource names, S3 layout.
- Open: publish to npm, rename the GitHub repo, deprecate the old npm package.

---

## Session: 2026-09-26 (local, 8c) — Vital: the system publishes on its own; living value; hosting ✅

**Focus**: Marc's decisions in one evening: *publishing is an AI act* (fully autonomous,
humans verify after, community votes later as signal); host it on his personal AWS; value
nature *alive* (ecosystem services, Natural Asset Companies, the bioeconomy thesis);
Google Earth Engine as the next data substrate; a public, SEO-indexable site; rename to
**Vital** (earthdeck.co belongs to someone else). Same pattern as 8b: one orchestrator,
Opus workers in worktrees, merged here. 283 offline tests, 43 tools.

**Done**:
- [x] **Trust contract `2026-09-26-autonomous`** (`TRUST.md`, `src/ledger/schema.ts`):
      a `model:` actor may publish only with a narration + a review by a *different* model
      with verdict `publish`, tier ≤ 2; naming a party needs two distinct reviewers and a
      72 h private notice — or an `unreachable` notice that lists ≥ 2 attempted channels;
      `status_changed.gates` records why; `publishGates()`; JSON Schema regenerated.
- [x] **Analyst** (`earthdeck analyst --once`, `src/analyst/`): Opus narrates (strict JSON,
      faithfulness check — every number must exist in evidence, rounding-tolerant; no-persons
      detector), Sonnet reviews, publish/hold/reject appended through the contract. Two
      live bugs from the first run fixed (month abbreviations / line breaks flagged as
      names; "232 ha" vs 232.05 rejected). **First two autonomous publications**: São
      Félix and Novo Progresso — 4 API calls, $0.12; ledger 18 entries, verify OK.
- [x] **Valuing living nature**: `natural_value` (Costanza 2014 / de Groot 2012 per-biome
      values, whale/elephant/tree references, 100-y living value vs one-time clearing,
      method + blind spots; land cover from CLMS 10 m via CDSE — pasture-as-grassland flaw
      flagged), `living_value_*` on forest-loss findings (São Félix bbox ≈ $2.0 bn/yr alive;
      the 232 ha case ≈ $1.56 M/yr), research `docs/research/2026-09-26_valuing-living-
      nature.md` (ESVD/SEEA/IPBES, IEG NACs and the NYSE withdrawal, biodiversity credits,
      debt-for-nature, TFFF, the valuation-provider angle), VISION §15.
- [x] **Public static site** (`earthdeck watch export --out DIR --base-url URL`): landing +
      cases index + one real HTML page per case (SEO: titles, canonical, OG, JSON-LD
      Organization/Dataset/Report, sitemap, robots), in-browser Merkle proof checks, stats
      incl. false-positive rate per rule and living value at stake, `site.config.ts` holds
      the brand (Vital), issue templates for right of reply / false positive.
- [x] **Hosting** (`infra/earthdeck.yaml`, `src/runner/`, `scripts/deploy.sh|run-job.sh|
      seed-state.sh`): S3 site + state, CloudFront + ACM + Route 53, Lambda runner (arm64,
      SSM secrets, verify-before-upload, heartbeat + alarm), EventBridge every 6 h staggered
      per watchlist + analyst + export. Deployed 2026-09-26 evening (see CONTINUITY).
- [x] **Google Earth Engine**: research (`docs/research/2026-09-26_google-earth-engine.md`:
      noncommercial free tier, REST API, MapBiomas pasture / Dynamic World / GEDI / Global
      Pasture Watch / WorldPop) + `gee_query` client with service-account JWT auth (offline
      tested; needs Marc's GCP project + key — UNCONFIRMED live).
- [x] Domain: `vital.earth` is taken; `vitalearth.io` was registered ($71/yr) — Marc finds it
      too long → placeholder only; naming still open. Interim host `vital.marcsperzel.com`.

**Lesson (saved to memory)**: confirm the exact item + price before any purchase, even
under a blanket "just do it".

## Session: 2026-09-26 (local, 8b) — Earth Watch MVP: M2 live-verified, M3 shipped, UI overhaul, life layer ✅

**Focus**: Marc's brief — "build the MVP today": one Fable orchestrator planning and
merging, six Opus workers in isolated worktrees (attribution, methane, flaring, ledger
tools + doctor + schema, UI, biodiversity). Everything below was verified against the real
APIs with the local `.env` keys.

**Done**:
- [x] **First real sweep (M2 exit criterion)**: `watch --once` over 8 AOIs → 8 candidates,
      2 confirmed by median-composite NDVI (São Félix 232 ha, Novo Progresso 727 ha);
      ledger verified (signed, canonical, checkpoint OK). Controls fired at detect stage on
      ~15–19 ha / 90 d (1571 high-confidence radar alerts in Jaú — floodplain water, not
      clearing) → thresholds raised to minHa 25 / minAlerts 300, re-verified quiet, both
      cases advanced to `false_positive` through `ledger_advance` with the reason on record.
- [x] **Three live bugs**: GFW `byConfidence` is nested `{high:{alertCount,areaHa}}` and
      broke the evidence schema (every `created` rejected; dry-run now validates the event
      too); OWID silently ignores `country=` on 5 of 11 charts (filter by `code`, fall back
      to `csvType=full`, per-indicator `column` — disaster deaths was reporting drought
      deaths); FIRMS area API caps `dayRange` at 5.
- [x] **M3 attribution**: `protected_areas` (OSM Overpass incl. `is_in` for containing
      territories, LandMark via GFW, WDPA ids/stats via GFW — no geometry; São Félix → APA
      Triunfo do Xingu) · `emitters` (Climate TRACE v7 has no bbox filter → admins → sources
      → point filter; São Félix: 59 assets, 86 kt CO₂e, 3.2 kt CH₄, nearly all cattle).
- [x] **M3 methane + flaring**: `methane_plumes` (S5P CH₄ via CDSE Statistics, recent vs
      90-day baseline — Permian 1933 vs 1927 ppb; EMIT public plume GeoJSON; MARS gated;
      Carbon Mapper link-only) + `methane_anomaly@1.0` · `flaring` (FIRMS night-time
      persistence in 1 km clusters + EOG VNF annual flare sites, zero-key — Rumaila 25
      persistent clusters, 22 on VNF sites, 3.2 BCM) + `flaring@1.0`, confirmed live.
- [x] **`ledger_*` tools ×7** (list/get/verify/advance/narrate/review/propose_attribution;
      any move into a public status is refused — publishing is a human act), **doctor
      Watch section** (ledger verify, rule keys, watchlists, last-sweep heartbeat), **JSON
      Schema** `schema/finding-event.v1.json` (zod 4 `toJSONSchema`, Ajv-checked).
- [x] **Dashboard UI**: tokenized design system (surfaces, status/tier colours, type +
      spacing scales, motion tokens, reduced-motion), feed with type filters + entrance
      motion + "N new" pill, charts with gridlines/legend/threshold/hover, Watch list with
      filters/skeletons/empty states, case page with lifecycle stepper, evidence, baseline
      ring, blind spots, right of reply, Verify panel (checkpoint + inclusion proof), mobile
      at 390 px. `docs/screenshots/ui-{before,after}-*.jpg`. Emil Kowalski design skills
      vendored in `.agents/skills`.
- [x] **Life layer** (Marc: "biodiversity, animals… fungi… anything that makes a difference
      on a global scale" + "biodiversity metric"): `biodiversity` (GBIF occurrences by bbox/
      place, kingdom filter incl. Fungi, taxon, years → records by kingdom, species, IUCN-
      threatened species, licence mix, sample markers, and a **0–100 score** = 0.4 richness
      + 0.2 record density + 0.2 threatened share + 0.2 kingdom evenness, with a `method`
      block and six blind spots, labelled sampling-effort dependent; Manaus 343k records,
      169 threatened species, score 66; Fungi-only 588 species, score 40) · `species`
      (GBIF match + breadcrumb + IUCN + OpenTree OTT id; jaguar NT, fly agaric, redwood EN)
      · `coral_bleaching` (NOAA Coral Reef Watch 5 km DHW/SST/alert via ERDDAP; GBR peak
      DHW 9.14 on 2024-03-07 = the 2024 mass bleaching) · `world_pulse` → **23 indicators**
      in three groups (civilization / life / planet: Living Planet Index 27 (1970=100),
      Red List Index 0.74, fish stocks 64.5 % sustainable, tree cover loss 29.6 Mha, ocean
      pH 8.04 at ALOHA with a log-aware flat threshold, fertilizer, pesticides, plastics,
      ODS…), all 23 `status: ok` live; grouped pulse card.
- [x] Chores: `pnpm-workspace.yaml` `allowBuilds: esbuild` (pnpm 11), `schema/` shipped in
      the package, doctor summary no longer hardcodes a tool ratio, `scripts/probe-tool.mjs`
      + `scripts/list-tools.mjs`, VISION §14 life-layer paragraph, ROADMAP M2/M3 ticked.

**Verified**: build + all typechecks green; offline tests 156 → 212+ ; doctor fully green
with keys; tier-2 dry-run sweep across 5 watchlists (Rumaila opened + confirmed, others
quiet, one transient FIRMS gap); dashboard serves the real ledger.

**Next**: attribution wired onto cases (`created.context`), `emitters` as the methane
confirmer while EMIT is stale, sweep heartbeat endpoint, then M4 (export + schedule).

## Session: 2026-09-26 — Earth Watch: strategy → research → M1 (verifiable ledger + world_pulse) ✅

**Focus**: the user's brainstorm — "use AI to make the planet healthier, keep everyone
accountable, make it public" — turned into a strategy, a researched ten-year architecture,
and the first shipped milestone.

**Done**:
- [x] **Strategy** (VISION.md §14): the accountability loop *detect → verify → attribute →
      route → track*; public first, leverage second, same ledger; methane/flaring → EUDR
      wedges; trust rests on checkable evidence, not the AI.
- [x] **Architecture research** (`docs/research/2026-09-26_earth-watch-architecture.md`,
      five streams, ~8.9k words): witnessed Merkle logs not hash chains; deterministic
      kernel with the LLM as a journaled step; two-clock/tiered policy from MARS, GFW,
      Carbon Mapper, Berkeley Protocol; verified data-source table with licence traps;
      static-files publishing; v1→v3 ladder. Plan rewritten (rev. 2).
- [x] **Ledger** (`src/ledger/`): `jcs.ts` (RFC 8785, RFC vectors), `merkle.ts` (RFC
      6962/9162 root + inclusion + consistency proofs, RFC vectors; tlog-tiles layout),
      `checkpoint.ts` (C2SP signed note, Ed25519, key hash), `schema.ts` (11 event kinds,
      status machine, tiers, `checkAppend` = the trust contract), `store.ts` (append →
      sign DSSE → tile → consistency-checked checkpoint; `verify`). 21 new tests incl.
      edit/delete/reorder/forge tampering and every contract rule. **Zero new deps.**
- [x] **Dashboard**: `LedgerView` (`/api/ledger*`, `/feed.json`, `/feed.geojson`,
      `/ledger/{checkpoint,pub,entries.jsonl,tile/*}`; re-opens on file change; traversal-
      safe), `finding` + `worldpulse` cards, **Watch tab** (`web/src/watch.ts`: case list,
      case page, finding outline on the map). Screenshotted on the seeded ledger.
- [x] **CLI**: `earthdeck ledger verify | show | seed` (seed refuses non-empty ledgers).
- [x] **`world_pulse` (tool #27)**: `clients/owid.ts` registry with `betterWhen` + upstream
      licence per indicator, `assess()` direction/pace, partial-failure-tolerant tool.
      ⚠️ OWID URL shape unverified live (egress blocked) — fixture-tested only.
- **Status**: 27 tools · **151 offline tests** · build + typecheck (server, test, web) green
  · `ledger verify` ✓ on a seeded ledger · all endpoints 200 · `ledger.key` gitignored.

**M2 — the sweep (same session, later)** ✅
- [x] Principle "view the world whole" folded into the plan → schema: `context` (ENSO,
      EONET events, regional baseline, notes) + `blindSpots[]` on `created`.
- [x] `src/watch/rules/`: `defineRule` (blind spots required), `forest_loss@1.0` (GFW →
      NDVI median-composite drop; ring baseline fitted under GFW's 4 deg² cap),
      `fires_in_protected@1.0` (hot-FRP cluster → EONET wildfire or revisit; coarse centroid
      geometry for Indigenous lands).
- [x] `src/watch/{watchlist,journal,kernel,run}.ts`: zod watchlists (control AOIs,
      cooldowns), file journal (tool calls w/ response hashes, watermarks, finding keys,
      heartbeat), kernel (confirm-open-candidates → detect → context → created →
      confirm; cooldown ⇒ `evidence_added`; TTL expiry; gaps leave watermarks untouched;
      dry run; missing keys ⇒ skip), `earthdeck watch --once` over an in-process MCP client.
- [x] Seed watchlists: Amazon (4 AOIs incl. two Indigenous lands), Congo/Borneo (2),
      controls (Jaú, Salonga cores).
- [x] 5 kernel tests (156 total). Smoke: `watch --once --dry-run` with no keys → 12 pairs
      skipped with the exact missing key named, heartbeat written, exit 0.
- **Not yet**: a *real* case — needs GFW/FIRMS/CDSE keys + network (Mac session). PR #2 open.

**Next**: live sweep with keys → first real case; then M3 (attribution + methane).

---

## Session: 2026-06-13 — narrate · dashboard nav fixes · eo_similar (Horizon 2 #1) ✅

**Focus**: (1) user ask: stream text interpretations to the dashboard; (2) user bug: card
clicks not always navigating; (3) Horizon 2 — AlphaEarth embeddings → eo_similar.

**Done**:
- [x] **`narrate` (tool #25, zero-key)** — rich text notes on the dashboard with
      markdown-lite (## / - / **bold**), kind accents (info/insight/warning), optional map
      anchor. **Streaming**: same noteId + full text → the server upserts by card id and the
      browser swaps the node in place (no jump, no re-focus; SSE replays stay idempotent).
      New `note` card type; /ingest validates text (1–20k chars); DashboardState exported +
      unit-tested. Smoke: 3 calls → ONE evolving card.
- [x] **Card-click navigation fixed**: showImagery early-returned when the overlay already
      existed (re-clicks never flew back) → now moves layer to front + flies; index/search/
      any-bbox cards now navigate via a generic fallback; imagery/compare zoom to 13 (10 m
      overlays stay sharp past the basemap cap).
- [x] **`eo_similar` (tool #26, zero-key, Horizon 2)** — AlphaEarth Foundations 64-d
      embedding similarity over the **open Source Cooperative COG mirror** (CC-BY; no GEE,
      no key). New `src/utm.ts` (Krüger WGS84↔UTM, <1 cm vs PROJ), `src/clients/aef.ts`
      (ranged **binary search of the 798 MB index CSV** — zone-major/year order verified;
      purpose-built **BigTIFF reader** pinned to the dataset: int8 ×64 bands, planar-2,
      1024² tiles, **zstd** via pinned `fzstd`, bottom-up transform; overview pixels are
      renormalized mean embeddings → coarse search for free; coalesced range reads, 5xx
      retry, pooled concurrency). Tool: cosine top-k with spatial thinning, similarity
      stats, `similar` heatmap card (color-ramped cells + ref ring).
- [x] Tests 115 → **130** (note/upsert ×5, utm ×5, aef ×10 incl. a synthetic in-memory
      bottom-up BigTIFF fixture).

**Build/smoke**: build + typecheck green; 130 offline tests. **Live (2026-06-13)**: urban
ref (Manaus −60.02,−3.10) → all top-10 on the city grid, ref cell = 1.0, area mean 0.42
over 43 694 cells / 8 files / 42 s; river ref (−60.25,−3.18) → top-8 trace the Rio Negro;
heatmap card pushed. narrate streamed 3 updates into one card.

**Next**: embedding-difference change detection + few-shot classify (Horizon 2) · CCDC/
BFAST (H1 leftover) · STAC-backed render path.

---

## Session: 2026-06-12 (later still) — temporal-median compositing (Horizon 1 #4) ✅

**Focus**: classic change detection rung 1 — per-pixel temporal-median composites so
residual cloud stops faking change.

**Done**:
- [x] **`composite: "leastCC" | "median"` on `eo_render`/`eo_index`/`eo_compare`** (default
      unchanged). Median uses Sentinel Hub `mosaicking: "ORBIT"`: evaluatePixel gets every
      acquisition in the window; per-pixel median over masked-clear samples. New
      `medianRenderEvalscript()` (water kept; zero-clear pixels fall back to an unmasked
      median — no black holes) + `medianStatEvalscript()` (dataMask=0 when no clear obs →
      validPct reads "% pixels with ≥1 clear observation"). Shared `clearCondition()` means
      the median mask is verbatim-identical to the leastCC stat mask (test-enforced).
- [x] Provenance records the method (`ORBIT per-pixel median of clear observations`),
      median renders list their excluded classes, disclaimers are composite-aware.
- [x] Window defaults widen for median (render 14→45 d, compare 25→45 d; S2 revisit ≈5 d).
- [x] 10 new offline tests (mask reuse byte-exact, water rules, channel order, the embedded
      `median()` JS executed directly) → **101 tests green**.

**Build/smoke**: build + typecheck green; **live-verified with real CDSE** (scripts/
live-median.mjs): Manaus median trueColor visibly cloud-free vs the cumulus-peppered
leastCC mosaic (45 d window, 12 s); NDVI median 0.670 / validPct 76 vs leastCC 0.675 / 61;
eo_compare São Félix do Xingu 2019→2025 NDVI −0.111 at 96%/96% valid — clean change signal.

**Also**: **`forest_alerts` (tool #24, GFW integrated deforestation alerts)** — grounded the
GFW Data API live (OpenAPI + probes: x-api-key header, POST {sql, geometry} to
/dataset/gfw_integrated_alerts/latest/query/json, fields + confidence values 2/3/4 =
nominal/high/highest, keyless 403 message, /latest→daily-version 307). New
`src/clients/gfw.ts` (SQL builders + parsers, pure + tested) and `src/tools/forest.ts`
(summary + confidence breakdown + daily counts → series card; 4 deg² AOI cap; tropics
coverage note). doctor probes the key with a tiny COUNT query. 9 new offline tests →
**111 green**; MCP lists 24 tools; no-key error is clean. Key minted via
/auth/token→/auth/apikey (me@marcsperzel.com, expires 2027-06-12) and **live-verified**:
São Félix do Xingu 90 d = 3697 alerts / 45.2 ha (2546 high + 238 highest + 913 nominal),
minConfidence=high → 2784 / 34.0 ha, doctor ✓. SQL-dialect quirks found live and encoded
in client+tests: origin header required, IN unsupported (OR chain), AS aliases ignored,
transient 403 → 1 retry.

**Next**: Horizon 2 — AlphaEarth embeddings → eo_similar.

---

## Session: 2026-06-12 (later) — npm · rename to earthdeck · s2cloudless masking · NASA CMR ✅

**Focus**: ship the simple-setup story end-to-end (npm), give the project a findable name,
land Horizon 1's cloud-masking upgrade, and integrate NASA's Earthdata catalog.

**Done**:
- [x] **Published to npm**: `overview-mcp@0.2.0`, then renamed → **`earthdeck`** (user-picked
      from vetted options; zero collisions on npm + GitHub). GitHub repo renamed (redirects);
      `overview-mcp` deprecated with a pointer; `overview-mcp` bin alias kept. `npx -y
      earthdeck` installs instantly (prebuilt dist). Env prefix `EARTHDECK_*` (+ `OVERVIEW_*`
      fallback).
- [x] **s2cloudless cloud masking (Horizon 1 #1, rung 1)** — CDSE CLM/CLP bands confirmed
      live, layered on top of SCL in stat evalscripts (either flags → excluded; CLP ≥ 40%).
      Shared constants keep mask ↔ provenance honest. Live: Manaus validPct 64→61%, NDVI
      0.667→0.675. Tests updated to pin the exact combined condition.
- [x] **`earthdata_search` (tool #23)** — NASA CMR collections search, keyless: topic/bbox/
      time → most-used datasets (concept ids, providers, coverage, landing pages); dashboard
      search card lists collections. CMR granule endpoint was down all day → granule search
      delegated to NASA's hosted Earthdata MCP (`https://cmr.earthdata.nasa.gov/mcp/v1`,
      documented in README). doctor now probes 10 zero-key sources.

**Build/smoke**: 91 offline tests green; earthdata_search live-verified (5 real collections
for "soil moisture" over Manaus); fresh `npx -y earthdeck --help` verified from the registry.

**Next**: temporal-median compositing (#4) · GFW alerts (#5) · Horizon 2 (AlphaEarth).

---

## Session: 2026-06-12 (PR #1 verified + merged · Earth Pulse — the planetary indicators layer) ✅

**Focus**: (1) live-verify and land PR #1 (Session 5's blind-built provenance/STAC/SAR/tests);
(2) grow the repo into **the data layer for the Earth system** — ocean temperatures over time
(El Niño tracking), CO₂, the global temperature record, sea ice, earthquakes, air quality,
river discharge, per-place climate history. All free, zero-key, with historic series + trends.

**Done**:
- [x] **PR #1 live-verified with real creds and merged**: 65/65 offline tests; stac_search →
      5 real Sentinel-2 scenes + COG links; eo_index NDVI 0.667 + full provenance block;
      sar_render viewed; sar_water 19.4% (100% valid); sar_flood +2 pts Apr→Jun over Manaus
      (Amazon rising-water season — plausible). Merged; main fast-forwarded; branch deleted.
- [x] **9 data sources live-grounded with curl before writing code** (recorded in
      `.plans/2026-06-12_earth-pulse.md`): NOAA CPC ONI · NOAA GML CO₂ · NASA GISTEMP ·
      NSIDC Sea Ice Index **v4** (v3 path is dead) + 1981–2010 climatology · USGS FDSN ·
      ERDDAP OISST (stride + `(last)` clamp) · Open-Meteo archive/air-quality/flood.
      Finding: Open-Meteo *marine* SST history only reaches ~2022 → ERDDAP OISST (1981→)
      is the long-series source.
- [x] **Shared series model** `src/series.ts` — linearTrend (OLS, per-decade), decimate
      (≤400 pts, ends kept), monthlyMean/annualMean, summarize; all pure, all tested.
- [x] **4 new clients** with pure exported parsers: `indicators.ts` (ONI + NOAA 5-season
      `ensoPhase` rule, CO₂, GISTEMP `***`-safe, NSIDC daily+climatology), `erddap.ts`
      (OISST point series, auto-stride, end clamped to dataset latest), `openmeteo.ts`
      (ERA5 1940→, CAMS, GloFAS), `usgs.ts` (FDSN GeoJSON → normalized quakes).
- [x] **10 new tools (→ 22 total)**: `enso`, `ocean_temp`, `co2`, `global_temp`, `sea_ice`,
      `quakes`, `climate_history`, `air_quality`, `river_discharge`, and `planet_pulse`
      (all vital signs in one parallel, partial-failure-tolerant call). Every result names
      its source and carries the series.
- [x] **Dashboard: 3 new card types** — `series` (hand-rolled SVG chart, `web/src/chart.ts`,
      zero new deps: multi-line, null-gap-aware, dashed thresholds, legend), `quakes`
      (magnitude-scaled GPU circle layer + popups), `pulse` (vital-signs grid). `CARD_TYPES`
      allow-list extended; everything DOM-node/textContent built (XSS-safe).
- [x] **Tests 65 → 88** (series math, ENSO phase rule incl. event definition, all parsers
      from live-shaped fixtures, ERDDAP clamp/stride, Open-Meteo error reasons, USGS bbox
      query bounds, out-of-range lat/lon rejected pre-network).

**Build/smoke**: build + typecheck + typecheck:test green; 88/88 offline tests; **all 16
live E2E calls green in one session** (`scripts/live-drive.mjs`, new). Live values
(2026-06-12): ENSO Neutral ONI +0.48 · Niño3.4 SST 28.03 °C · CO₂ 432.34 ppm (+1.83 YoY) ·
GISTEMP +1.12 °C · Arctic ice −1.282 M km² vs climatology (below p10), Antarctic −1.104
(below p10) · M7.8 Philippines · Delhi AQI 167 ⚠️ · Rio Negro 2.46× mean discharge
(consistent with sar_flood's +2 pts!). Dashboard screenshotted: pulse grid, charts, quake
markers over the GIBS basemap.

**Also this session — onboarding ("make it super simple")**: new `earthdeck demo`
(zero-key: dashboard + in-process MCP over InMemoryTransport + 7 live tool calls + browser
auto-open — verified with a clean env, all ✓, screenshotted) and `earthdeck doctor`
(probes all 9 zero-key sources with 1 retry, validates CDSE OAuth + FIRMS key incl. quota;
verified both no-key and full-key paths — 22/22 ready). README restructured: 30-second
demo + `claude mcp add` one-liner above the fold, free-keys table with links, doctor sample.

**Next**: Horizon 1 leftovers — cloud masking (#1), temporal-median compositing (#4), GFW
alerts (#5); then Horizon 2 (AlphaEarth embeddings → `eo_similar`). Tidy-up candidates:
**npm publish** (would turn `npx -y github:…` into `npx earthdeck` — needs user's npm
account); ERDDAP first-hit latency note (multi-decade strided reads ~60 s, cached after).

---

## Session: 2026-06-06 (Horizon 1 — SAR flood onset) ✅

**Focus**: `sar_flood` — water-extent change between two dates (flood onset). Composes the
`sar_water` measurement across a pre-event baseline and a post-event date; positive Δ over a
short window indicates new water. All-weather, so it works for storm/monsoon flooding optical
can't see through.

**Done**:
- [x] `sar_flood(bbox, dateBefore, dateAfter, windowDays?, thresholdDb?, orbitDirection?)` →
      water % before/after, the Δ (pts of the AOI), per-date validity + provenance, and an
      interpretation; pushes an index card.
- [x] Extracted a **pure `floodResult()`** helper (delta + rounding + low-quality flag +
      interpretation) so the new logic is unit-testable without the network.

**Build/smoke**: 65 tests green (5 new in `test/sar.test.ts`: flood / recede / unchanged /
one-decimal rounding / low-coverage flag); typecheck (src + test) + build green; MCP lists 12
tools. Live S1 stats deferred (no creds/network).

**Next**: cloud-masking upgrade (#1) or classic temporal-median compositing (#4); live-verify
the SAR tools once creds/network exist.

---

## Session: 2026-06-06 (Horizon 1 — SAR water/flood extent) ✅

**Focus**: `sar_water` — all-weather water/flood extent from Sentinel-1 (ROADMAP Horizon 1
item 2 follow-up). Water and smooth surfaces reflect radar away from the sensor → low VV
backscatter, so a threshold on VV γ⁰ is a robust water mask that works through cloud and night.

**Done**:
- [x] `sar_water(bbox, date?, windowDays?, thresholdDb?, orbitDirection?)` → water % of the
      AOI + % valid + threshold + provenance + interpretation; pushes an index card.
- [x] `sarWaterEvalscript(threshLinear)` — binary water band (VV < thresh ? 1 : 0), so the
      Statistical-API **mean = water fraction**; thresholdDb (default −17) → linear via 10^(dB/10).
- [x] Generalized `statistics()` to accept a `source?: DataSourceSpec` (mirrors the earlier
      `process()` refactor); SAR water passes the `sentinel-1-grd` GAMMA0 spec.

**Build/smoke**: 60 tests green (3 new — water evalscript threshold/bands; S1 statistics
request-body shape + water-fraction from a mocked response; S2 statistics unchanged);
typecheck (src + test) + build green; MCP lists 11 tools. **Live S1 stats + threshold tuning
deferred** (no creds/network); −17 dB is a documented starting point.

**Next**: SAR Δ-water (flood onset between two dates); cloud-masking upgrade (#1); live-verify
the SAR tools once creds/network exist.

---

## Session: 2026-06-06 (Horizon 1 — Sentinel-1 SAR) ✅

**Focus**: Sentinel-1 C-band SAR backscatter rendering (`sar_render`) — all-weather imagery
that sees through cloud, smoke, and night. VISION's #1 weakness ("the cloud answer");
ROADMAP Horizon 1 item 2. Built + tested offline; live render deferred (no creds/network).

**Done**:
- [x] `sar_render(bbox, date?, view?, windowDays?, orbitDirection?, width?)` — views
      falseColor (VV/VH/ratio), vv, vh; GAMMA0 terrain-corrected, most-recent scene in a
      lookback window. Image + provenance + imagery card.
- [x] Generalized `CopernicusClient` to target any collection: a `DataSourceSpec`
      (`collection`/`mosaickingOrder`/`dataFilter`/`processing`/`maxCloud`) drives `buildInput`;
      S2 callers use `s2Source()`, which reproduces the **exact previous request body**
      (deep-equality test guards the refactor). `ProcessOpts.source?` threads it through.
- [x] `SAR_EVALSCRIPTS` (sqrt-stretch viz over VV/VH) + `sarProvenance` — SAR has no cloud
      mask, so `cloudMask.method` records "all-weather" as the advantage, with a SAR-specific
      disclaimer (speckle, incidence-angle/orbit sensitivity).

**Build/smoke**: 57 tests green (4 new: SAR evalscripts, S1 vs S2 `/process` request body,
SAR provenance); typecheck (src + test) + build green; MCP lists 10 tools; `sar_render`
without creds returns the clean "set CDSE_*" error. **Live S1 render + visualization-gain
tuning deferred** (no creds/network) — gains are a documented starting point to tune against
real scenes.

**Next**: SAR flood/water mapping + a `sar_*` stat tool; cloud-masking upgrade (#1); and
live-verify the SAR render once creds/network exist.

---

## Session: 2026-06-06 (offline test suite + CI) ✅

**Focus**: A way to make **verified progress fully offline** (no network, no creds) — the
thing this sandbox needs. Stand up real test infrastructure (the repo had none).

**Done**:
- [x] Node built-in `node:test` suite (**zero new deps**), run through the existing `tsx`:
      `node --import tsx --test test/*.test.ts`. **53 tests, 9 files**, all green offline.
- [x] `test/helpers.ts` — a `fetch` mock returning real `Response` objects + call capture, so
      HTTP clients are tested without ever touching the network.
- [x] Coverage: pure logic (`util`, `evalscripts`/SCL mask + byte-identical refactor guard,
      `provenance`, `parseFiresCsv`, `parseStacFeatures`) and clients via the mock — asserting
      the bug-prone bits: Worldview `S,W,N,E` / EONET `W,N,E,S` / FIRMS `W,S,E,N` bbox axis
      order + dayRange clamp; Copernicus OAuth **token cache + single 401-refresh** + stats
      `validPct` + "no valid data" throw + catalog `Accept: */*`; geocode `[S,N,W,E]→[W,S,E,N]`;
      and the `/ingest` **XSS security boundary** (`validateIngest`, now exported — id charset,
      type/mime allow-lists, images cap).
- [x] `tsconfig.test.json` + `pnpm typecheck:test` (type-checks src+test; the `tsc` build still
      only emits `src→dist`, verified no test artifacts leak to `dist/`).
- [x] `.github/workflows/ci.yml` — typecheck → typecheck:test → test → build on push/PR.
- [x] CLAUDE.md documents the offline-first testing approach; ROADMAP "add CI" ticked.

**Build/smoke**: full CI sequence run locally — `tsc` (server) ✅, `tsc -p tsconfig.test.json`
✅, **53/53 tests** ✅, `tsc && vite build` ✅, no test files in `dist/` ✅. The only failure
encountered was a wrong expectation in a test I wrote (heightFor), fixed; the code was correct.

**Why it matters**: live-API verification is great when creds/network exist, but it's no
longer the *only* way to prove a change — Horizon 1 logic work (and refactors) can now land
with regression-proof tests in any sandbox.

**Next**: cloud-masking upgrade (#1) + Sentinel-1 SAR (#2) still need live CDSE; new pure
logic should land with tests here.

---

## Session: 2026-06-06 (Horizon 1 — internal STAC layer) ✅

**Focus**: Second Horizon 1 step — a provider-independent **STAC search** against the open,
no-auth **Earth Search (Element 84)** API (VISION §7/§8 "Internal STAC + COG layer … so we're
not bound to one provider's API"; ROADMAP Horizon 1 item 6).

**Why this item**: this container has no creds **and** no outbound network (every host 403s
via the policy), so nothing external can be live-verified. The STAC layer is the most
offline-verifiable foundational item — its core is a pure parser (fixture-testable, like
`parseFiresCsv`) — and it delivers two things v0.1 lacked: a **zero-key** scene search
(`eo_search` needs CDSE OAuth) and **COG asset URLs** (the substrate Horizon 2 reads).

**Done**:
- [x] `src/clients/stac.ts` — `StacScene`/`StacAsset` types; pure `parseStacFeatures(json,
      maxCloud)` (normalize id/datetime/cloud, 6→4 bbox, split data-COG vs thumbnail assets,
      sort least-cloudy, defensive skips) + thin `stacSearch()` fetch wrapper (POST /search,
      `query` cloud filter, clean errors).
- [x] `src/tools/stac.ts` — `stac_search` tool (no key) → result with source/endpoint/COG
      assets + a `search` dashboard card. Registered in `index.ts` (9 tools); server
      instructions updated.
- [x] `config.stacUrl()` (`EARTHDECK_STAC_URL` ?? Earth Search) so Planetary Computer / a
      self-hosted STAC drop in. README tool table + `.env.example` updated.

**Build/smoke**: `tsc` + `vite build` green; **15 parser fixture checks pass** (3D-bbox
normalize, asset split, least-cloudy sort, `maxCloud` filter, malformed-feature skip,
empty → []); MCP lists `stac_search`; a live call returns a cleanly wrapped error
(`STAC search failed (403) — Host not in allowlist`), confirming the fetch wiring + graceful
failure. **Live Earth Search response parsing deferred** (no network this session).

**Next**: cloud-masking upgrade (#1) + Sentinel-1 SAR (#2) — need live CDSE creds; and
live-verify `stac_search` against Earth Search once a session has network.

---

## Session: 2026-06-06 (Horizon 1 — provenance block) ✅

**Focus**: First Horizon 1 step — make every Copernicus output decision-support by attaching
a structured **provenance block** (VISION §5.4 "verification by default"; ROADMAP Horizon 1
item 3).

**Why this item first**: this container has no CDSE creds/network, so the cloud-masking
upgrade (item 1) and Sentinel-1 SAR (item 2) can't be live-verified — and the project's
discipline is "build → live-verify against real APIs". Provenance is the highest-leverage
item that is **fully offline-verifiable** (pure logic over known parameters).

**Done**:
- [x] New `src/provenance.ts`: `Provenance` type + `s2Provenance({bbox,from,to,kind,index,
      validPct,scenes})` builder. `kind:"stats"` (masked composite → lists excluded SCL
      classes + % valid) vs `kind:"image"` (least-cloudy mosaic, not per-pixel masked).
- [x] Extracted the SCL masked-class list into one shared `SCL_CLEAR_MASK` constant +
      `maskedClassesFor()` in `evalscripts.ts`; rebuilt `statEvalscript` from it so the
      reported mask can't drift from the applied mask (verified byte-identical to the old
      hardcoded condition).
- [x] Wired provenance into `eo_render`/`eo_index`/`eo_compare` (tool text + card payload).
      Contributing scene IDs via a **best-effort** parallel catalog lookup (free metadata;
      4 s timeout + try/catch → never blocks or breaks the tool, mirroring the dashboard-push
      rule).
- [x] Dashboard: safe collapsible provenance footer on imagery/index/compare cards
      (`web/src/cards.ts` + CSS), built via DOM nodes/textContent (scene ids are upstream).

**Build/smoke**: `tsc` + `vite build` green; 27 offline checks pass (mask integrity incl.
NDWI-keeps-water, byte-identical refactor, provenance shapes for both kinds); MCP server
lists all 8 tools. **Live CDSE imagery/stats verification deferred** (no creds in this
container).

**Next**: cloud-masking upgrade (Cloud Score+ / s2cloudless / OmniCloudMask — item 1) and
Sentinel-1 SAR (item 2). Both need live CDSE creds to verify. The shared mask constant +
`provenance.cloudMask.method` field are set up to make the masking upgrade localized.

---

## Session: 2026-06-05 (final deep review + full E2E) ✅

**Focus**: Independent deep review of the shipped code + end-to-end test of everything.

**Found + fixed**:
- **Critical XSS** (compare card): server-built image URLs embed the card `id`, which was
  interpolated into `innerHTML`, and `/ingest` validated `id` only as a non-empty string
  with `*` CORS → a malicious page could POST a compare card with `id="x\" onerror=..."` for
  a drive-by XSS. Fixed both layers: `validateIngest` constrains `id` to
  `^[A-Za-z0-9._-]{1,128}$`; `cards.ts` builds `<img>` via DOM nodes. Exploit payload now
  rejected ("invalid id"); legit UUID accepted. Commit `f9d7d43`.
- Robustness: `handleCard` try/catch (a bad card can't break the feed); `CopernicusClient`
  de-dupes concurrent token refreshes (eo_compare's 4 calls) via an in-flight promise.

**Verified**:
- All 8 tools live via MCP (geo_resolve, eo_snapshot, events, fires_in, eo_search, eo_index,
  eo_render, eo_compare −0.146). Combined dashboard screenshot shows every card type.
- Edge paths graceful: invalid/out-of-range bbox, dashboard-off (best-effort), unknown place,
  no-key. Build + typecheck green.
- **Fresh clone of the public repo installs + builds + runs** (verified on the pushed commit).
- Secret scan of tracked files: clean; `.env` never tracked.

Review verdict: solid, well-engineered; the one critical XSS is fixed. Remaining items are
backlog (see ROADMAP post-ship): transient-EONET retry, sub-2-day stat window guard,
evict-by-card.

---

## Session: 2026-06-05 (Phase 5 — polish & SHIPPED) ✅

**Focus**: geo_resolve, README, and publishing.

**Done**:
- [x] `geo_resolve` (OSM Nominatim, no key) — place → bbox; live-verified (Manaus). 8 tools.
- [x] README (pitch, tool table, install snippet, free-keys howto, transcript, attribution)
      + `.env.example`.
- [x] Secret scan of tracked files (clean), then **published public**:
      https://github.com/marcoloco23/earthdeck (MIT).
- [x] Verified a fresh `npx -y github:marcoloco23/earthdeck --help` (clones + builds + runs).
- [x] Inventions idea 0005 → `shipped`.

**Status**: SHIPPED v0.1.0. Dashboard design pass skipped (already polished) — see ROADMAP
post-ship backlog for optional follow-ups.

---

## Session: 2026-06-05 (Phase 4 — change detection) ✅

**Focus**: `eo_compare` — render two dates + index delta (deforestation/flood/burn).

**Done**:
- [x] Card model carries multiple images (`IngestPayload.images`, `Card.imageUrls`); server
      stores/validates each at `/img/{id}::{n}`. Single-image path unchanged.
- [x] `eo_compare(bbox, dateA, dateB, index, view, windowDays)` in `tools/analysis.ts`:
      2 renders + 2 index stats (parallel) → mean/median delta; returns both images + delta.
- [x] Dashboard `compare` card (before/after thumbnails + colored Δ) + `showCompare` overlay.

**Build/smoke**: build + typecheck green. **Live-verified**: São Félix do Xingu (Pará)
2019→2025 → **NDVI mean −0.146**; before/after renders clearly show forest → cleared land
(also probed Novo Progresso −0.112, Apuí ~0). Dashboard compare card screenshotted.

**Next**: Phase 5 — polish & ship (geo_resolve, design pass, README, publish public).

---

## Session: 2026-06-05 (Phase 3 — Copernicus core) ✅

**Focus**: High-res Sentinel-2 imagery + index statistics + scene search via Copernicus.

**Done**:
- [x] `src/clients/copernicus.ts` — `CopernicusClient`: OAuth client-credentials with an
      in-process token cache (refresh on 401); `process()`, `statistics()`, `search()`.
- [x] `src/evalscripts.ts` — render (trueColor/falseColor/ndvi ramp) + stat (NDVI/NDWI/NBR,
      FLOAT32 + dataMask) evalscripts.
- [x] `src/tools/analysis.ts` — `eo_render`, `eo_index`, `eo_search` (require CDSE creds,
      clean error if unset), registered in `index.ts`.
- [x] Dashboard `index` card (mean + −1..1 gradient marker + min/median/max) and `search`
      card (scene dates + cloud %).

**Build/smoke**: build + typecheck green. **Live-verified with real CDSE creds**:
`eo_render` trueColor + NDVI of Manaus (viewed — 10 m detail, Meeting of Waters);
`eo_index` NDVI mean 0.279 (median 0.27, p75 0.71); `eo_search` listed scenes (June 3,
4.25% cloud); dashboard screenshot shows the Sentinel-2 overlay + index + search cards;
no-creds path returns the clean "set CDSE_*" error. API gotchas fixed: catalog `Accept: */*`,
stats bucket must fit inside the window + `FLOAT32` output.

**Next**: Phase 4 — change detection (`eo_compare`).

---

## Session: 2026-06-05 (Phase 2 — fires) ✅

**Focus**: Add NASA FIRMS active-fire detections + dashboard fire markers.

**Done**:
- [x] `fires()` + header-keyed `parseFiresCsv()` in `src/clients/nasa.ts` (one parser for
      VIIRS `bright_ti4`/string-confidence and MODIS `brightness`/numeric-confidence).
- [x] `fires_in` tool (`src/tools/fires.ts`), registered in `index.ts`; clean
      "set FIRMS_MAP_KEY" error when unconfigured.
- [x] Dashboard: GPU circle layer (`showFires` in `web/src/map.ts`) + `fires` feed card
      (count + peak FRP) + `focusCard` wiring + styling.

**Build/smoke**: build + typecheck green. Verified: parser (both sensors + "Invalid
MAP_KEY" error path), `listTools` shows `fires_in`, no-key call returns isError with the
help message. **Live FIRMS verified** with a real `FIRMS_MAP_KEY`: `fires_in` returned 133
detections over the Western US (25,543 over central Africa), rendered as markers
(screenshotted). VIIRS confidence letters (l/n/h) normalized to low/nominal/high.

**Next**: Phase 3 — Copernicus core (OAuth + `eo_render`/`eo_index`/`eo_search`).

---

## Session: 2026-06-05 (full review + visual verification + hardening)

**Focus**: Eyeball everything end to end and harden the hand-rolled HTTP server.

**Visually verified** (rendered real imagery + screenshotted the live dashboard via Chrome
DevTools Protocol):
- Imagery: trueColor (Egypt/Nile), fires overlay (California thermal anomalies), VIIRS
  false-color (Amazon) — all correct, georeferenced, recognizable.
- Dashboard UI: imagery overlay on the GIBS Blue Marble basemap **and** event markers on
  the world map; live feed populated; "● live" status.

**Bugs found + fixed**:
- WebGL init failure used to take down the whole dashboard (map init threw before SSE
  connected). Now: SSE connects first, `createMap()` is guarded and shows a fallback notice;
  `web/src/map.ts` no-ops if the map isn't ready.
- Duplicate `connect()` in `web/src/main.ts` (opened two SSE streams) — removed.
- `falseColor` switched MODIS Bands721 → VIIRS BandsM11-I2-I1 to avoid low-latitude
  black swath gaps (verified: full coverage now).

**Security/robustness hardening** (`src/dashboard/server.ts`, from an independent review):
- C1: malformed-URL `decodeURIComponent` throw → 400 instead of crashing the process
  (verified `GET /%`, `/img/%ZZ` → 400, server stays up).
- S3: bind to `127.0.0.1` only (verified: LAN IP refused) — was implicitly `0.0.0.0`.
- S1/S5: `/ingest` now validates with an allow-list (`type` ∈ CardType, image mime ∈
  jpeg/png) — verified injection payloads rejected; closes a DOM/XSS vector.
- S2: SSE ping wrapped in try/catch + `res.on("error")` drop; process-level
  `uncaughtException`/`unhandledRejection` safety net.
- S4: `/img` decodes id + strips query + sends `cache-control`.
- Defense-in-depth: `web/src/cards.ts` coerces unknown `card.type` to a safe value.

**Build/smoke**: `pnpm build` + `pnpm typecheck` green; MCP tools re-verified with the
dashboard both ON (cards pushed) and OFF (best-effort, tools still return). Adversarial
HTTP tests pass.

---

## Session: 2026-06-05 (scaffold + zero-key slice) — Phase 0 ✅ + Phase 1 ✅

**Branch**: main
**Focus**: Stand up the repo + roadmap scaffold, then ship the zero-key vertical slice end
to end (MCP tools + live dashboard).

**Done**:
- [x] `git init` + config files (pinned deps mirroring knuspr-mcp + vite/maplibre).
- [x] Roadmap scaffold: CLAUDE/AGENTS/ROADMAP/CONTINUITY/PROGRESS + `.plans/`.
- [x] MCP server: `cli.ts` (dispatch `dashboard` vs stdio), `index.ts`, `result.ts`,
      `config.ts`, `util.ts`, `errors.ts`, `types.ts`.
- [x] Dashboard server `dashboard/server.ts` (`/ingest`, `/img/:id`, `/events` SSE,
      `/api/state`, static + fallback shell) and best-effort `dashboard/push.ts`.
- [x] NASA client `clients/nasa.ts` (Worldview snapshot + EONET) — no keys.
- [x] Tools: `eo_snapshot` (imagery card) + `events` (events card).
- [x] MapLibre dashboard UI (`web/`): GIBS Blue Marble basemap, imagery overlays, event
      markers, live SSE feed, dark mission-control styling.

**Build status**: `pnpm build` (tsc + vite) ✅, `pnpm typecheck` ✅.
**Smoke status**: ✅ Dashboard endpoints curl-tested (ingest → state → `/img`). ✅ MCP via
SDK client: `listTools` → `eo_snapshot, events`; `events` → 3 live events, dashboard
"pushed"; `eo_snapshot` → `image/jpeg` block, dashboard "pushed". Not yet eyeballed inside
a live Claude Code session (mechanically proven).

**Next priorities**:
1. Phase 2 — Fires: FIRMS client + `fires_in` tool + fire markers on the map (needs a free
   `FIRMS_MAP_KEY`).
2. Phase 3 — Copernicus core (OAuth + `eo_render`/`eo_index`/`eo_search`).
3. Eyeball the full visual demo in a live Claude Code session.
