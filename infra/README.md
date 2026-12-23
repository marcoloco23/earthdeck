# Hosting TerraKeep on AWS

One CloudFormation stack (`infra/earthdeck.yaml`, stack name `earthdeck`, **us-east-1**)
runs the scheduled watch sweeps on Lambda, keeps the signed findings ledger in S3, and
serves the static TerraKeep site at `https://vitalearth.io`. The stack and its resources keep the product's old name,
`earthdeck`: renaming them would replace live infrastructure.

```
                EventBridge Scheduler (UTC, every 6 h from 00/06/12/18, staggered)
     +0:00…+1:10 generated shards 0–7   +1:20 analyst   +1:30 export   +1:40 hand-written lists
                               │  async invoke, JSON payload
                               ▼
  SSM /earthdeck/* ──► Lambda "earthdeck" (Node 22, arm64, 900 s, 1 GB, concurrency 1)
  (SecureString)        │ 1. secrets → env      2. s3://…state/ledger/ → /tmp/ledger
                        │ 3. node dist/cli.js watch --once | analyst --once | watch export
                        │ 4. ledger verify ✓ → push /tmp/ledger back (+ ledger/checkpoints/<iso>)
                        │ 5. state/heartbeat.json + metrics (namespace earthdeck)
                        ▼                                   ▼
          S3 earthdeck-state-<acct>             S3 earthdeck-site-<acct> (export output)
          (versioned, private)                    │ OAC (private bucket)
                                                  ▼
          CloudWatch alarms, weekly         CloudFront (ACM cert, http2+3, IPv6)
          digest → SNS → email                    ▲
                                          Route 53 A/AAAA alias vitalearth.io
```

Files: `infra/earthdeck.yaml` (the whole stack) · `src/runner/` (Lambda handler; not part
of the MCP server) · `scripts/build-lambda.sh` · `scripts/deploy.sh` · `scripts/run-job.sh`
· `scripts/seed-state.sh` · `scripts/status.sh` · `infra/placeholder/index.html`. When something breaks:
[docs/runbook.md](../docs/runbook.md).

## First deploy

Prereqs: AWS CLI v2 with profile `personal` (account `185692190330`), Node 22, pnpm, and
`.env` in the repo root with `GFW_API_KEY`, `CDSE_CLIENT_ID`, `CDSE_CLIENT_SECRET`,
`FIRMS_MAP_KEY`, `ANTHROPIC_API_KEY` (any left empty are skipped with a warning).

```bash
pnpm install --frozen-lockfile
EARTHDECK_NOTIFY_EMAIL=<address for alerts> scripts/deploy.sh   # later deploys keep the address
```

That one command:

1. checks the profile really is account `185692190330` (aborts otherwise);
2. builds `build/earthdeck-lambda.zip` (~5.5 MB) and names it by content hash;
3. **first run only**: deploys the stack with `DeployFunction=false` — buckets, ACM
   certificate (DNS-validated automatically in zone `Z00187933CPH1RMT9RKHT`), CloudFront,
   Route 53 records. **Expect 5–20 minutes** (ACM validation, then CloudFront rollout); the
   command waits. This phase exists because the function's zip must be in the artifacts
   bucket before the function can be created, and that bucket is part of the stack
   (the chicken-and-egg);
4. uploads the zip to `s3://earthdeck-artifacts-<acct>/lambda/earthdeck-<hash>.zip`;
5. creates the SSM SecureStrings `/earthdeck/<NAME>` **only if absent** (values read from
   `.env`, passed via a 0600 temp file, never printed) and `/earthdeck/ledger-key`:
   `EARTHDECK_LEDGER_KEY` from `.env` if set, else `data/ledger/ledger.key` if present
   (so a seeded local ledger keeps verifying), else a fresh random 32-byte seed. It prints
   the resulting **public** key — that is the `ledger.pub` to publish;
6. deploys the full stack (function, schedules, alarms, budget) — ~1–2 min;
7. checks the alert subscription: re-creates it if SNS dropped it, warns while it is unconfirmed;
8. uploads the "first export pending" placeholder if the site bucket is empty; prints outputs.

Then:

- **Confirm the SNS subscription** mail within 48 hours (otherwise no alarm reaches you).
- Optional — carry the local ledger over (before the first scheduled sweep, or with
  `EARTHDECK_SCHEDULES=DISABLED scripts/deploy.sh` to pause schedules meanwhile):
  `scripts/seed-state.sh` (verifies locally, checks the key matches SSM, refuses to
  overwrite a non-empty production ledger without `--force`).
- Smoke test: `scripts/run-job.sh sweep controls --dry-run`, then
  `scripts/run-job.sh sweep controls`, then `scripts/run-job.sh export`.

Re-running `scripts/deploy.sh` any time is safe: a changed zip gets a new key and CFN
updates the function; unchanged code → "No changes to deploy"; existing secrets are never
touched. Pause/resume all schedules: `EARTHDECK_SCHEDULES=DISABLED|ENABLED scripts/deploy.sh`.

## How a run works

Payload: `{ "job": "sweep"|"analyst"|"export"|"digest"|"discover"|"all", "watchlist"?: W, "shard"?: "i/n", "timeBudgetSec"?: N, "dryRun"?: true }`
where `W` is a hand-written list (`amazon`|`congo-borneo`|`controls`|`methane`|`flaring` →
`watchlists/<W>.json`), `all-handwritten` (those five), `all-generated` (every generated
list) or `generated/<name>` (one of them); see [Generated watchlists](#generated-watchlists).
`watchlist`/`shard`/`timeBudgetSec` only with `sweep`, `dryRun` with `sweep` and `discover`; no `watchlist` = every
top-level `watchlists/*.json`. `all` = five hand-written sweeps + analyst + export, manual use —
it may not fit in 900 s.

- **Every sweep in Lambda is time-budgeted**: the runner passes
  `--time-budget` = remaining invocation time − 90 s (or `timeBudgetSec`, whichever is smaller)
  to `node dist/cli.js watch --once`. The kernel stops opening new pairs when one more pair (as
  slow as the slowest so far) would overrun, finishes the current one, writes watermarks /
  journal / ledger as usual and exits 0 with `budget exhausted: k of n pairs done`. As a
  backstop the child is SIGTERMed at remaining − 60 s, leaving the rest for verify + upload.
- **Shards**: `--shard i/n` keeps only pairs with `sha256(aoi.id, rule) mod n == i` — disjoint,
  deterministic, independent of file order. Within a sweep, pairs run **least-recently-swept
  first** (never-swept first of all, by watermark), so a budget- or quota-cut sweep resumes
  where the last one left off and nothing starves.
- **Quotas** (below): pairs whose provider's daily cap is spent are `skipped` with reason
  `quota:<provider>` (journaled, watermark untouched).

- The ledger working copy is `ledger/` in the state bucket minus `ledger/checkpoints/` (the
  archive) and `ledger.key` (never stored). It is downloaded fresh every run, except finished journal days.
- The **journal** (every call and decision) is one append-only file per UTC day,
  `ledger/watch/journal/<YYYY-MM-DD>.jsonl`, so a job uploads only today's (under 1 MB). Read it with `readJournal`
  (`src/watch/journal.ts`), which joins the days. The former single `journal.jsonl` is split by the first job that
  finds it. Old versions of journal files expire after 7 days, of everything else after 90.
- After a non-dry sweep / analyst the runner runs `terrakeep ledger verify`. Only if that
  passes **and** the ledger did not shrink does it push changed files back (and delete tiles
  the CLI removed), then archive the new checkpoint as `ledger/checkpoints/<iso>`.
  A sweep that crashed after appending still has its verified entries kept, but the job is
  reported failed.
- Writing jobs refuse to start without `/earthdeck/ledger-key` — otherwise the CLI would
  mint a new key and sign with it.
- `analyst` and `watch export` are probed via `node dist/cli.js --help`; if this build
  lacks them the step reports `unavailable` ("not available in this build") and is not an
  error. Export uploads `/tmp/site` with per-file `Content-Type`/`Cache-Control`
  (`*.html`, `api/*`, `ledger/*` 60 s; hashed `assets/*-<hash>.*` 1 year immutable; rest 5 min),
  then deletes what it no longer writes under `api/` and `watch/`, and `assets/` bundles that neither this export
  nor the one before it wrote (`state/site-assets.json` remembers them), then invalidates `/*`.
- Success (non-dry) → `state/heartbeat.json` + metric `earthdeck/JobSuccess = 1` (see Monitoring).
  Failure → the invocation errors (visible in Lambda `Errors`); async retries are 0 —
  the next slot catches up via watermarks.

The AWS SDK v3 is **not** in the zip: the Lambda Node.js 22 runtime ships it. The
`@aws-sdk/client-*` packages are exact-pinned devDependencies for typechecking only; the
runner loads them lazily (`import()`, falling back to `require` via `NODE_PATH`).

## Schedule

Every 6 hours, windows starting 00:00 / 06:00 / 12:00 / 18:00 UTC (12 schedules, plus the weekly
digest `earthdeck-digest`, Mondays 05:00, and the discovery `earthdeck-discover`, 1st and 15th at 04:00; all behind
`SchedulesState`):

| Offset | Schedule | Payload |
| --- | --- | --- |
| +0:00 | `earthdeck-sweep-shard-0` | `{"job":"sweep","watchlist":"all-generated","shard":"0/8"}` |
| +0:10 … +1:10 | `earthdeck-sweep-shard-1` … `-7` (every 10 min) | same, `shard` `1/8` … `7/8` |
| +1:20 | `earthdeck-analyst` | `{"job":"analyst"}` |
| +1:30 | `earthdeck-export` | `{"job":"export"}` |
| +1:40 | `earthdeck-sweep-handwritten` | `{"job":"sweep","watchlist":"all-handwritten"}` |
| +1:55 | `earthdeck-sweep-extreme-fire` | `{"job":"sweep","watchlist":"extreme-fire"}` |

- ~350 generated AOIs / 8 shards ≈ 44 pairs per shard; at 1.5 s politeness delay + a few
  seconds of API time per pair that is ~5–8 min, inside the ~13 min budget. A shard that runs
  long is cut by its budget and resumes least-recently-swept first next window.
- Slots are 10 min apart but a run may take up to 15: with concurrency 1 an overlapping
  invocation is throttled and Lambda's async queue retries it (event age ≤ 6 h), so the chain
  drifts later instead of dropping a run. Only one writer ever touches the ledger.
- The hand-written lists run after the export, so their findings are narrated/published in
  the next window (≤ 6 h later).
- `extreme-fire` (101 world tiles, rule `extreme_fire`) runs on its own because the hand-written run already uses 8.5 to
  11.5 of its 12.5 minutes (measured 2026-12-22). All its tiles read one world-wide FIRMS request; about 3 minutes.
- 48 invocations/day.

## Generated watchlists

`terrakeep discover` builds the generated lists from open data. The scheduled job (`{"job":"discover"}`, about 30
requests, 1–2 minutes) writes them to `ledger/watch/watchlists/`, and every later sweep reads them from there: no
deploy needed. `watchlists/generated/` in the repo ships in the zip and is only used until the first discovery has run.

- An AOI with an open case keeps its previous definition: a dropped AOI stays while its candidate waits for
  confirmation, and a box does not move while its case can still take evidence.
- One run adds, removes and moves at most half of a list each; the rest follows in the next run.
- A list whose source fails stays as it was, with its age, and the run is reported as failed.
- The counts are in the log and in `_summary.json`; the ids are in the journal (`"kind":"discovery"`).

Try it without writing: `scripts/run-job.sh discover --dry-run`.

## Monitoring

After every real (non-dry) step the runner sends datapoints to the CloudWatch namespace `earthdeck`. They are
measured from the files the job changed (`src/runner/metrics.ts`): new ledger entries, new journal records and
`watch/quota.json`, not from log text.

| Metric | Dimension | Value |
| --- | --- | --- |
| `JobSuccess` | none | 1 per successful sweep, analyst or export (the 14 h heartbeat) |
| `JobSuccess`, `JobFailure` | `Job` = sweep, analyst, export, digest, discover | 1 or 0 per run |
| `CasesOpened`, `CasesConfirmed`, `CasesPublished` | none | cases per run, 0 included |
| `ModelSpendUsd` | none | model API spend per run |
| `ProviderRefused` | `Provider` = cdse, gfw, firms, gfw_fishing, gee, and the review providers anthropic, gemini, openrouter, groq | calls the provider refused (quota, credit, throttling, bad key); sent only when above 0, our own daily caps not counted |
| `WatchlistAgeDays` | none | age of the forest hotspot list, sent by every sweep of the generated lists |

| Alarm | Fires when | Missing data |
| --- | --- | --- |
| `earthdeck-no-successful-job-14h` | no `JobSuccess` for 14 h | breaching: silence is the fault |
| `earthdeck-analyst-failed` | any failed analyst run in 30 h | not breaching: most hours have no run |
| `earthdeck-copernicus-refused` | any refused Copernicus call in 30 h | not breaching: nothing is sent when nothing is refused |
| `earthdeck-nothing-confirmed` | no case confirmed in `NoConfirmationHours` (72) | breaching |
| `earthdeck-nothing-published-7d` | no case published in 7 days | breaching |
| `earthdeck-no-export-24h` | no successful export in 24 h | breaching |
| `earthdeck-watchlists-stale-21d` | the forest hotspot list is older than 21 days | not breaching: no sweeps is the 14 h alarm's case |
| `earthdeck-run-killed` | Lambda counted more `Errors` in a 6 h window than the runner reported as `JobFailure` | not breaching |

30 h is a day plus one window: a job that fails once a day holds the alarm instead of re-firing it. A run that
Lambda kills outright (timeout, out of memory) sends nothing itself; `earthdeck-run-killed` catches that.

`earthdeck-monthly` is an AWS budget on resources tagged `Project=earthdeck` (`BudgetUsd`, default 20). It mails
the address directly. It counts nothing until `Project` is an active cost allocation tag; `deploy.sh` says how.

## Quotas

Per-UTC-day caps, counted in the ledger's `watch/quota.json` (synced with the ledger, so they
hold across invocations) and set as function env vars in the template:

| Env var | Default (deployed) | Counts |
| --- | --- | --- |
| `EARTHDECK_MAX_CDSE_CALLS` | 60 (40) | `eo_compare`, `methane_plumes`, `eo_*` tool calls (1 each) |
| `EARTHDECK_MAX_<PROVIDER>_CALLS_<RULE>` | `…_CDSE_CALLS_METHANE_ANOMALY` 10 | per-rule sub-cap inside a provider's cap (rule name upper-cased, `-`→`_`); keeps methane from spending the whole CDSE budget |
| `EARTHDECK_MAX_GFW_CALLS` | 1,000 | `forest_alerts` and `fire_history` calls (1 each; a `forest_alerts` call without `historyYears` sends two requests, so 1,000 calls are at most 2,000 requests) |
| `EARTHDECK_RESERVE_<PROVIDER>_CALLS_<RULE>` | `…_GFW_CALLS_FIRES_IN_PROTECTED` 160, `…_GFW_CALLS_EXTREME_FIRE` 20 | part of a provider's cap that only this rule may use: the others are stopped that much earlier. At most half a cap is held back |
| `EARTHDECK_MAX_GEE_CALLS` | 100 | Earth Engine calls (`gee_query`): one per forest confirmation, on average 70 EECU-seconds, so 100 a day is about 58 of the 150 EECU-hours a month of the free Community tier |
| `EARTHDECK_MAX_GFW_FISHING_CALLS` | 200 | `fishing_activity` calls (2 each, 1 without the gear breakdown) |
| `EARTHDECK_MAX_FIRMS_CALLS` | 300 (6,400) | FIRMS transactions: `fires_in` 1; `flaring` ⌈days/5⌉ × sources (30 d × 2 = 12); `night_fires` what FIRMS itself charges: 36 per day of data for the whole world (measured), 2 per day for a small box |
| `EARTHDECK_MAX_FIRMS_CALLS_EXTREME_FIRE`, `EARTHDECK_MAX_GFW_CALLS_EXTREME_FIRE` | 400, 20 | `extreme_fire`'s share: four world screens a day at 72 units (two days of data) = 288, the rest for second looks; one Global Forest Watch call per fire at a settlement. The total FIRMS cap was raised from 6,000 to 6,400 with it, so the rule takes nothing from the others. A sub-cap limits a rule; only a reservation (above) keeps quota free for it |
| `EARTHDECK_MAX_ANALYST_CASES` | 10 (stack parameter `AnalystCasesPerDay`) | findings the analyst takes on per day (also the `--max` default); 0 pauses publishing |
| `EARTHDECK_MAX_ANALYST_USD` | 3 | analyst API spend per day; journaled as `analyst_spend` |

A pair is skipped `quota:<provider>` when any provider its rule needs (from the rule's
`requires`) is spent. `forest_loss` detects with GFW and confirms on Earth Engine, with Copernicus as a rarely
used fallback; when neither has quota left it keeps detecting and puts the confirmation off. A call that would cross a cap mid-pair is refused (skip, not gap). An HTTP 429,
a 403 whose body says quota/limit, or FIRMS's "transaction limit" text marks that provider
exhausted for the rest of the run. When Copernicus says its monthly processing units are gone, that is remembered
in `quota.json` (`exhaustedUntil`) and it is not asked again before the 1st of the next month.

**Global Forest Watch, counted on the production lists of 2026-12-23** (605 forest areas, 153 fire areas):

| Rule | Checks a day | Calls a day |
| --- | --- | --- |
| `forest_loss` | once per area (`everyHours: 24`), about 150 in each of the four windows | 605, and about 25 for the surroundings of areas above their record |
| `improvement` (forest kind) | once for each of 4 areas | at most 12, 2 per open candidate |
| `fires_in_protected` | every window, but one call only for an area with ≥ 5 strong detections inside and no stored answer | about 2 on average; at most 153, on a day when every area burns and nothing is stored. In January answers are stored for a day only |
| `extreme_fire` | every window | at most 20 |
| **Together** | | **about 650, at worst about 820, of 1,000** |

The forest and improvement rules can use 820 (1,000 less the 180 reserved) for the 645 or so they need. Before 2026-12-23
every area was due in every window: 4 × 605 = 2,420 calls wanted a day against a cap of 400, spent by 02:00 UTC.

- *What Global Forest Watch allows:* its [guide](https://globalnaturewatch.org/help/developers/guides/create-and-use-an-api-key/)
  speaks of a "service quota associated with your key" without a number, and the [terms](https://www.wri.org/about/wri-data-platforms-tos)
  (2.2) forbid overburdening the service. The number is in the API's published source: usage plan `external_apps`,
  10,000 requests a day, 10 a second, bursts of 20
  ([variables.tf](https://github.com/wri/gfw-data-api/blob/146c4004a8af1b183893310e5524c4d75ee74fd7/terraform/variables.tf#L202-L217)).
  UNCONFIRMED for the running service: answers carry no rate-limit headers.
- *Why once a day:* the integrated alert layer is published
  [daily](https://data-api.globalforestwatch.org/dataset/gfw_integrated_alerts) (29 versions in the 31 days to 2026-12-23).
- *What is stored:* `fire_history` answers, in `ledger/watch/cache.json` (`src/watch/cache.ts`): 90 days for a protected
  area. Stored answers cost nothing and are marked `cachedFrom` in the journal. Deleting the file is safe.

Expected demand of the other providers (GFW: above; FIRMS measured, the rest for an assumed ~350 AOIs):

| Provider | Per pair | Per full pass | Per day (4 passes) | Daily cap | Effective revisit under the cap | Provider's own limit |
| --- | --- | --- | --- | --- | --- | --- |
| CDSE | methane 1, forest only as the fallback confirmer | ~45 | ~180 | 40, methane at most 10 | methane every ~4–5 days | processing units per month; ~600 calls used them up in 2026 |
| Earth Engine (`gee`) | forest 0–1 (confirm only, re-check every 5–30 days) | — | ≤ 100 | 100 | oldest unchecked candidate first | 150 EECU-hours a month (Community tier) |
| FIRMS | fires 2 (1 when quiet), flaring ~12; `extreme_fire` 72 per world screen, shared by all its tiles | ~1,000–1,250 (measured 2026-09-28, before `extreme_fire`) + 72 | ~4,300–5,300, plus second looks | 6,400, `extreme_fire` at most 400 | every pass, until the cap is spent | 5,000 transactions / 10 min per map key |
| Reviewer model | ≈ $0.001–0.002 per case with the default (the narration is a template and costs nothing) | — | ≤ 10 cases | $3 | — | — |

The caps, not Lambda time, set the revisit rate. FIRMS's own limit is per 10 minutes, so
`EARTHDECK_MAX_FIRMS_CALLS` can be raised without a cost: the key is free. Deployed is 6,400 a day in total, of which
`extreme_fire` may use at most 400. (3,000 ran out by about 13:00 UTC and starved the evening sweep. The default without the
template's setting is 300, in `src/watch/quota.ts`.) Raising CDSE needs the account's monthly PU budget checked first. Caps
reset at 00:00 UTC, so the 00:00 window's shards spend them first; later windows sweep what
is left, least-recently-swept first within each shard.

## Monthly cost (estimate)

| Item | Usage | ≈ USD/month |
| --- | --- | --- |
| Lambda (arm64, 1 GB) | 48 invocations/day ≈ 1,440/month; shards ~8 min, others ~2 min ≈ 500k GB-s (worst case 900 s each ≈ 1.19M GB-s) | ~1.5 over the 400k GB-s free tier; ≤ 11 worst case |
| S3 (3 buckets, versioned state) | ~21 GB, nearly all of it 90 days of old `entries.jsonl` versions (16 MB × ~14 a day); grows with the ledger | ~0.50 |
| CloudFront | low traffic; 1 TB + 10M requests/month always-free; ~120 `/*` invalidations (1,000 free) | ~0 |
| Route 53 | existing zone (already paid); alias queries free | 0 extra |
| SSM + KMS | standard parameters free; `aws/ssm` key free; ~5k decrypts | < 0.05 |
| CloudWatch | ~13–18 custom metrics at 0.30 + 8 alarms at 0.10 (`earthdeck-run-killed` reads 6 metrics: 0.60) + small log ingest (30-day retention); the first 10 of each are free per account | ~1–6 |
| EventBridge Scheduler, ACM, SNS email | well inside free tiers | 0 |
| **Total** | | **~3–11** (analyst Anthropic spend is separate, capped at $3/day ≈ $90/month) |

## Key rotation

- **API keys** (`/earthdeck/GFW_API_KEY` etc.): `deploy.sh` never overwrites; rotate with
  `aws --profile personal --region us-east-1 ssm put-parameter --name /earthdeck/FIRMS_MAP_KEY --type SecureString --overwrite --value file://<(printf %s "$NEW")`
  (or delete the parameter and re-run `deploy.sh` with the new value in `.env`). The next
  invocation picks it up.
- **Ledger signing key**: do **not** simply overwrite `/earthdeck/ledger-key` — entries and
  the checkpoint signed by the old key would stop verifying under the new one, and every run
  would refuse to upload. Rotating needs ledger support for multiple verifying keys
  (C2SP notes allow extra signature lines; the store currently verifies with one key).
  Until then, keep the seed stable; it is recoverable from SSM
  (`get-parameter --with-decryption`) and should be backed up offline.

## Tear-down

```bash
P="--profile personal --region us-east-1"; A=185692190330
aws $P s3 rm s3://earthdeck-artifacts-$A --recursive     # the only bucket CFN deletes
aws $P cloudformation delete-stack --stack-name earthdeck
aws $P cloudformation wait stack-delete-complete --stack-name earthdeck
# kept on purpose (DeletionPolicy: Retain): earthdeck-state-$A (the ledger) and earthdeck-site-$A.
# Delete them by hand only if you mean it (versioned: remove all versions first).
aws $P ssm delete-parameters --names /earthdeck/GFW_API_KEY /earthdeck/CDSE_CLIENT_ID \
  /earthdeck/CDSE_CLIENT_SECRET /earthdeck/FIRMS_MAP_KEY /earthdeck/ANTHROPIC_API_KEY   # keep ledger-key unless abandoning the ledger
```

If you redeploy after a tear-down, delete or import the retained state/site buckets first —
CFN cannot create a bucket whose name already exists.

## Troubleshooting

- **Stack stuck on the certificate** — ACM DNS validation normally completes in minutes;
  check the `_…acm-validations.aws.` CNAME appeared in zone `marcsperzel.com.` and that no
  CAA record forbids `amazon.com`.
- **`ROLLBACK_COMPLETE` after a failed first create** — `deploy.sh` stops; delete the stack
  and re-run. Retained buckets from the failed attempt must be emptied/deleted first.
- **`ReservedConcurrentExecutions` rejected** ("decreases account's UnreservedConcurrentExecution
  below its minimum value") — new accounts can have a concurrency quota of 10; request a
  Lambda concurrent-executions quota increase (Service Quotas), then re-deploy.
- **`run-job.sh` gets `TooManyRequestsException`** — a scheduled job is running (concurrency 1). Retry.
- **Job fails with "EARTHDECK_LEDGER_KEY missing"** — `/earthdeck/ledger-key` absent; re-run `deploy.sh`.
- **"ledger verify failed" every run** — the production ledger was signed by a different key
  than `/earthdeck/ledger-key` (e.g. seeded with a mismatched key). Nothing was uploaded;
  fix the key or restore a previous object version (the state bucket is versioned).
- **Alarm email "no successful job for 14 h"** — `aws --profile personal --region us-east-1 logs tail /aws/lambda/earthdeck --since 1d`,
  and `s3://earthdeck-state-185692190330/state/heartbeat.json` for the last success.
- **Site shows the placeholder** — the export job is `unavailable` in this build or hasn't
  run yet; `scripts/run-job.sh export`.
- **Sweeps time out at 900 s** — should not happen (every Lambda sweep is time-budgeted); if
  one does, a single call hung past the budget. Watermarks mean a killed sweep resumes next
  slot. `budget exhausted: k of n pairs done` in the log is normal, not an error.
- **Many `quota:<provider>` skips** — the daily cap is spent (see Quotas); check
  `ledger/watch/quota.json` in the state bucket, raise the env var in the template if the
  provider allows it.
