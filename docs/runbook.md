# Runbook

What breaks in production, how to tell, and what to do. Start with the one-screen status (read-only):

```bash
scripts/status.sh
```

The commands below assume these shortcuts:

```bash
P="--profile personal --region us-east-1"
STATE=s3://earthdeck-state-185692190330
LOG=/aws/lambda/earthdeck
```

## What you get by mail

| Mail | Means | Go to |
| --- | --- | --- |
| `earthdeck-no-successful-job-14h` | nothing at all has succeeded for 14 h | [No job succeeds](#no-job-succeeds) |
| `earthdeck-analyst-failed` | an analyst run failed in the last 30 h | [Model provider out of credit](#model-provider-out-of-credit) |
| `earthdeck-run-killed` | Lambda stopped a run, or it could not start | [Run killed](#run-killed) |
| `earthdeck-watchlists-stale-21d` | the forest watchlist is older than 21 days | [Stale generated watchlists](#stale-generated-watchlists) |
| `earthdeck-copernicus-refused` | Copernicus answered 401, 403 or 429 in the last 30 h | [Copernicus processing units exhausted](#copernicus-processing-units-exhausted) |
| `earthdeck-nothing-confirmed` | no case confirmed for 72 h (`NoConfirmationHours`) | [Nothing confirmed](#nothing-confirmed) |
| `earthdeck-nothing-published-7d` | no case published for 7 days | [Nothing published](#nothing-published) |
| `earthdeck-no-export-24h` | no successful site export for 24 h | [Site export failed](#site-export-failed) |
| AWS Budgets, `earthdeck-monthly` | this month's AWS spend passed `BudgetUsd` | [AWS spend](#aws-spend) |
| `TerraKeep week: …`, Mondays 05:00 UTC | the weekly digest | nothing, unless it reports trouble |

Each alarm mails once when it fires and then stays in ALARM until the cause is gone. Only the 14 h alarm
also mails when it recovers. **A Monday without a digest means mail is not reaching you**, so treat it as
[SNS subscription unconfirmed](#sns-subscription-unconfirmed).

Pausing the schedules (`EARTHDECK_SCHEDULES=DISABLED`) sets off the "nothing happened" alarms. That is expected.

## Model provider out of credit

**Symptom.** `earthdeck-analyst-failed`, later `earthdeck-nothing-published-7d`. Confirmed cases pile up and
the site gets no new ones. The first provider failure (no credit, rate limit, bad key, outage) stops the run: it
exits with code 3 and journals `analyst_stop` with the reason. The cases stay queued and use no daily slot.

**Confirm.** `scripts/status.sh` names the provider (`REFUSED by …`) and the exit code. The reason, from today's journal:

```bash
aws $P s3 cp $STATE/ledger/watch/journal/$(date -u +%F).jsonl - | grep '"analyst_stop"'
```

**Fix.** By reason:

- `provider_credit`: add credit in the provider's console, or switch to a free reviewer (below).
- `provider_quota` (rate limit or the free tier's daily quota): nothing to do. The next run, 6 hours later, goes on where this one stopped. If it
  happens every day, lower `EARTHDECK_ANALYST_CASES` or switch.
- `provider_auth` (bad key): see "Key rotation" in [infra/README.md](../infra/README.md).
- `provider_error`: an outage at the provider. The next run tries again.

Switch the reviewer with two SSM parameters, the provider's name and its key (`gemini`, `openrouter` or `groq` with
`GEMINI_API_KEY`, `OPENROUTER_API_KEY` or `GROQ_API_KEY`). The next run picks them up, no deploy:

```bash
aws $P ssm put-parameter --name /earthdeck/EARTHDECK_REVIEW_PROVIDER --type SecureString --overwrite --value groq
aws $P ssm put-parameter --name /earthdeck/GROQ_API_KEY --type SecureString --overwrite --value file://<file with the key>
```

## Publishing paused

**Symptom.** `scripts/status.sh` says `Publishing PAUSED`. Analyst runs report ok and select nothing. After a week
`earthdeck-nothing-published-7d` fires and stays, as expected. Sweeps, confirmations and the export go on.

This is a switch, not a fault: the stack parameter `AnalystCasesPerDay` is 0. Someone set it, so find out why first.

**Fix.** Pause and resume the same way. A deploy without the variable keeps the current value:

```bash
EARTHDECK_ANALYST_CASES=0 scripts/deploy.sh    # pause
EARTHDECK_ANALYST_CASES=10 scripts/deploy.sh   # resume, 10 cases a day
```

**Before resuming, measure the reviewer.** `terrakeep analyst --shadow` writes today's template text for the
confirmed cases and has the reviewer judge each one exactly as a real run would, but appends nothing, writes no
journal and charges no cap. It works on a copy of the ledger without the signing key:

```bash
aws $P s3 sync s3://earthdeck-state-185692190330/ledger/ /tmp/tk/ledger --exclude 'assets/*'   # read-only copy
EARTHDECK_LEDGER_DIR=/tmp/tk/ledger node --env-file=.env dist/cli.js analyst --shadow --max 25 --max-usd 0.25 --out /tmp/tk/shadow.jsonl
```

Read every case it would publish, and the reasons for the holds. Resume only if you would sign each "publish"
yourself. Delete the copy afterwards.

## A machine closed a case by mistake

**Symptom.** A confirmed, unpublished case is `false_positive` or `expired`, the closing entry was written by a
`model:` or `system:` actor, and the reason it gives is wrong (2026-12-23: the reviewer ticked "control area" for
four areas that are not control areas).

**Fix.** First fix and deploy the cause. Then write a corrections file with action `reinstate` and a plain reason
for each case, and apply it like any other correction (dry run first, read the plan):

```bash
scripts/run-job.sh corrections docs/audits/<date>_reinstate.proposed.json --reviewer audit-<date> --dry-run
scripts/run-job.sh corrections docs/audits/<date>_reinstate.proposed.json --reviewer audit-<date>
```

Each case returns to `confirmed` and the analyst reviews it again. The plan refuses a case that was published, that
a person closed, or for which the watch has opened a new case since (same rule, same area). Rename the file to
`.applied.json` afterwards.

## Copernicus processing units exhausted

**Symptom.** `earthdeck-copernicus-refused`, once. `scripts/status.sh` shows `cdse … monthly quota SPENT until` the
1st. Methane pairs are skipped until then. Forest cases are not affected: they are confirmed on Earth Engine, and
Copernicus is only the fallback when Earth Engine cannot be asked.

The allowance is monthly. In 2026 the refusals began on 17 October, 18 November and 18 December, and stopped on
the 1st of the next month. The first refusal is remembered in `quota.json`, so the runner stops asking until then.

**Confirm.**

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '"monthly quota used up"' --format short
```

The account's own count is in the Copernicus dashboard: <https://shapps.dataspace.copernicus.eu/dashboard/>.
If units are left there, the 403 has another cause. Test the credentials with `terrakeep doctor`.

**Fix.** Usually none: wait for the 1st. If methane matters, lower the daily cap so that a month fits: `EARTHDECK_MAX_CDSE_CALLS` in
`infra/earthdeck.yaml`, then `scripts/deploy.sh`. At a cap of 40 the units lasted about 17 days (roughly 600
calls), which points to a cap of about 20. That figure is derived from the refusal dates, not measured in units.

`quota:cdse` in the log without that message is our own daily cap doing its job.

## Earth Engine quota or slow-down

**Symptom.** No alarm of its own; after 72 hours without a confirmation, `earthdeck-nothing-confirmed`. In
`scripts/status.sh`, `gee` stands at its cap or appears under REFUSED. Candidates wait longer for confirmation.

The project is on the free Community tier: 150 EECU-hours a month. When they are used up, Google slows requests down
or refuses them. Our own cap, `EARTHDECK_MAX_GEE_CALLS` (100 a day), keeps a normal month at about 58 hours.

**Confirm.** Look for refusals and time-outs. The month's use is in the Google Cloud console, under Earth Engine:

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '?gee_query ?"quota:gee" ?"confirmation deferred"' --format short
```

**Fix.** `quota:gee` alone is our cap: nothing is lost, the longest-waiting candidates go first the next day. If
Google refuses, wait for the next month or lower the cap in `infra/earthdeck.yaml`. Meanwhile Copernicus is asked as
the fallback, within its own small allowance. If every call fails, test the key with `terrakeep doctor`.

## GDELT 429

"In the news" is off: `watch export` looks nothing up unless it is given `--news`. In a test on 2026-12-22, GDELT
answered 5 of 6 requests with 429 although they were about 20 seconds apart, so most cases would never get headlines.

**If you switch it on** (add `--news` to the export arguments in `cliArgs`, `src/runner/core.ts`): one 429 stops the
lookups for that export and the next export tries again. No alarm: headlines are context, not evidence, and the
export succeeds without them. The log line is `GDELT rate limit — no more lookups this export`:

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '"news:"' --format short
```

## FIRMS throttling

**Symptom.** Fire and flaring pairs end in a gap mentioning `429` or `transaction limit`. In the digest,
`firms` appears under "Refused calls". No alarm of its own.

**Confirm.** The first command shows the log. The second asks FIRMS, and reads the key from `.env`:

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '?"transaction limit" ?"FIRMS request failed (429)"' --format short
node --env-file=.env dist/cli.js doctor | grep FIRMS
```

**Fix.** FIRMS allows 5,000 transactions per 10 minutes per key, so it clears by itself. If it comes back,
something else is using the same key, or `EARTHDECK_MAX_FIRMS_CALLS` is too high.

`quota:firms` in the log is our own daily cap (6,400, of which `extreme_fire` may use 400). Reaching it late in the day is normal.

## Global Forest Watch allowance spent

**Symptom.** Forest pairs are skipped with `quota:gfw`; in `scripts/status.sh`, `gfw` stands near its cap.

**Confirm.** A normal day uses about 650 of 1,000 calls, spread over the four windows
([infra/README.md](../infra/README.md#quotas)). `gfw` under REFUSED means Global Forest Watch itself said no.

**Fix.** `quota:gfw` for `forest_loss` alone is our cap: 180 calls are held back for the fire rules, the areas not looked at
stay due and go first the next day. If it happens daily, the lists have outgrown the cap: raise `EARTHDECK_MAX_GFW_CALLS` in
`infra/earthdeck.yaml` (the key's own limit is 10,000 requests a day). If they refuse, lower it.

## SNS subscription unconfirmed

**Symptom.** None, which is the danger: alarms fire and nobody is told. This is how the 2026 outages went
unnoticed. The subscription was created on 26 September, was not confirmed, and SNS deleted it. CloudFormation
still lists it as created and does not put it back.

**Confirm.**

```bash
aws $P sns list-subscriptions-by-topic --topic-arn arn:aws:sns:us-east-1:185692190330:earthdeck-alerts
```

An empty list means deleted. `PendingConfirmation` means the mail was not clicked. An ARN means it works.

**Fix.** Run `scripts/deploy.sh`. It re-creates a missing subscription and says whether it is confirmed. Click
"Confirm subscription" in the mail from AWS Notifications within 48 hours (look in spam). To change the address,
run `EARTHDECK_NOTIFY_EMAIL=<address> scripts/deploy.sh`. Then test the whole path, which sends a digest now:

```bash
scripts/run-job.sh digest
```

Alarms that fired before you confirmed are not sent again. `scripts/status.sh` lists the ones still in ALARM.

## Ledger verify failure

**Symptom.** Jobs fail with `ledger verify failed (exit 1)`, or the digest subject says `LEDGER VERIFY FAILED`.
Nothing from a failing run is uploaded, so the stored ledger stays as it was.

**Confirm.** Verify a copy of the stored ledger:

```bash
D=$(mktemp -d)
aws $P s3 sync $STATE/ledger/ "$D" --exclude 'checkpoints/*' --exclude 'watch/*' --only-show-errors
EARTHDECK_LEDGER_DIR="$D" node dist/cli.js ledger verify
```

- **The copy verifies.** The failing job produced bad entries, or `/earthdeck/ledger-key` changed. Look at that
  job's log. Never overwrite the key: old entries would stop verifying.
- **The copy fails.** The stored ledger is damaged. The output names the entry.

**Fix.** For a damaged ledger, pause the schedules (`EARTHDECK_SCHEDULES=DISABLED scripts/deploy.sh`) and find
the last good version. The bucket keeps old versions for 90 days:

```bash
aws $P s3api list-object-versions --bucket earthdeck-state-185692190330 --prefix ledger/entries.jsonl \
  --query 'Versions[:20].[LastModified,VersionId,Size]' --output table
```

Restore `entries.jsonl`, `checkpoint` and `tile/` from the same moment, verify the copy as above, and only then
put it back. Published history depends on this, so do not edit entries by hand.

## Stale generated watchlists

**Symptom.** `earthdeck-watchlists-stale-21d`. New clearing fronts are not watched: the forest list is a 30-day
snapshot of hotspots. The job `discover` rebuilds the lists on the 1st and 15th at 04:00 UTC.

**Confirm.** `scripts/status.sh` shows each list's age. The last run's errors and changes:

```bash
aws $P s3 cp $STATE/ledger/watch/watchlists/_summary.json - | grep -E '"(file|generatedAt|error)"'
```

**Fix.** Run it by hand. It is one of the normal jobs, and the sweeps use the new lists at once, without a deploy:

```bash
scripts/run-job.sh discover --dry-run   # shows the changes, writes nothing
scripts/run-job.sh discover
```

A list whose source failed keeps its old content and age, and the run reports `failed` although the other lists were
updated. If a source has moved, its address is in `src/watch/discover/` or `src/clients/`. To go back to earlier lists,
restore the older versions under `ledger/watch/watchlists/` (kept 90 days).

## Nothing confirmed

**Symptom.** `earthdeck-nothing-confirmed`.

**Confirm.** In `scripts/status.sh`, look for providers marked REFUSED and for failed sweeps.

**Fix.** If a provider refuses calls, use its section above. If none does and sweeps are ok, it can be a quiet
spell: from October to December 2026 confirmations came about every second day, with gaps of up to 6 days. If
such lulls mail you too often, raise the window: `EARTHDECK_NO_CONFIRMATION_HOURS=168 scripts/deploy.sh`.

## Nothing published

**Symptom.** `earthdeck-nothing-published-7d`.

**Confirm.** Did the analyst fail, or did it have nothing to publish?

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '"analyst" "selected"' --format short
```

**Fix.** With errors in that line, see [Model provider out of credit](#model-provider-out-of-credit). With
`0 selected` on the 01:20 UTC run, no confirmed case was waiting: see [Nothing confirmed](#nothing-confirmed).
With cases held or rejected, the reviewer is turning them down, and the log gives its reasons.

## Site export failed

**Symptom.** `earthdeck-no-export-24h`. The site still loads but its data is old.

**Confirm.**

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '"[runner]" "export"' --format short
```

**Fix.** The `reason` in that line says what failed. After fixing it, run `scripts/run-job.sh export`.

## No job succeeds

**Symptom.** `earthdeck-no-successful-job-14h`.

**Confirm.**

```bash
aws $P s3 cp $STATE/state/heartbeat.json -
aws $P logs tail $LOG --since 1d --filter-pattern '?ERROR ?"job failed" ?"Task timed out"' --format short
aws $P scheduler list-schedules --group-name earthdeck --query 'Schedules[].[Name,State]' --output table
```

**Fix.** Disabled schedules: `EARTHDECK_SCHEDULES=ENABLED scripts/deploy.sh`. Every job failing the same way after
a deploy: check out the previous release and run `scripts/deploy.sh` again. For known messages, see
"Troubleshooting" in [infra/README.md](../infra/README.md).

## Run killed

**Symptom.** `earthdeck-run-killed`. Lambda ended a run at its 15-minute limit or for lack of memory, or the function
could not start at all (a bad deploy). Such a run reports nothing itself and leaves no `durationMs` line.

**Confirm.**

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '?"Task timed out" ?"Runtime exited" ?"Runtime.ImportModuleError"' --format short
```

**Fix.** Once: nothing. The ledger is uploaded only at the end of a run, so the stored one is intact, and the next
window repeats the work. Again and again, by cause:

- **Time.** See which job it is. Sweeps stop themselves 90 seconds early, so one call must have hung.
- **Memory.** Compare `Max Memory Used` in the log's REPORT lines with `MemorySize` in `infra/earthdeck.yaml`, and raise it.
- **Cannot start.** Check out the previous release and run `scripts/deploy.sh`.

## Deep-zoom imagery (Esri World Imagery)

The map's open imagery ends at about 10 m a pixel (EOX Sentinel-2 cloudless, map zoom 13.5). With an ArcGIS API key
the public map goes on to map zoom 18.5 (about 0.3 m a pixel) on Esri World Imagery. This is the **one source on the
site that is not open data** (owner's decision, 23 Dec 2026): commercial, undated, possibly years old, a backdrop and
never evidence. The map says so while it shows, the reader can switch it off ("Open imagery only" in the map's credits,
remembered in the browser), and without a key the site is exactly the open one.

**What Esri's documents say** (read 23 Dec 2026):

- *Service.* World Imagery is the `arcgis/imagery/standard` style of the ArcGIS Basemap Styles service,
  `https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/imagery/standard?token=<key>`.
  Esri says not to address the tile service behind a style directly ("Use the style JSON"), so the site reads the
  style document and takes the tile address, the deepest level and the credit line from it.
  [Basemap Styles service](https://developers.arcgis.com/rest/basemap-styles/),
  [introduction](https://developers.arcgis.com/documentation/mapping-and-location-services/mapping/basemaps/introduction-basemap-styles-service/)
- *Allowance and cost.* "2 million tiles per month are free, then $0.15 per 1,000 tiles."
  [pricing](https://location.arcgis.com/pricing/). "Pay-as-you-go is turned off by default for new accounts", and "A
  payment method is required to enable pay-as-you-go". [billing](https://location.arcgis.com/help/billing/). "Without
  pay-as-you-go, each affected service is disabled until its free tier is reset."
  [deployment considerations](https://location.arcgis.com/help/deployment-considerations/). **So the account cannot be
  charged as long as pay-as-you-go stays off and no payment method is added.** When a month's tiles are used up Esri
  refuses the tiles, the site notices and shows the open map until the next billing month (which starts on the day of
  the month the account was created).
- *Credit.* Required: the words "Powered by Esri", "clearly displayed on the map, application, or in a window that is
  accessible from a menu or button", and the names of the data providers, taken from the service's `copyrightText`
  ("Attribution can change frequently"), with "an expandable UI to display all names when they can not be displayed on
  small screens". The site shows "Powered by Esri" in the always-visible caption and, in the map's credits, `Powered by
  Esri | <copyrightText>` as in Esri's own MapLibre example.
  [Esri and data attribution](https://developers.arcgis.com/documentation/esri-and-data-attribution/interactive-maps/)
- *The key in the browser.* Intended: "API keys are designed to be included in public-facing applications". Esri's
  advice: limit the key's privileges, "set up allowed referrers", watch its usage, keep the expiry short, rotate.
  [security best practices](https://developers.arcgis.com/documentation/security-and-authentication/security-best-practices/).
  A key is valid for at most one year.
- *Terms* ([ArcGIS Location Platform Agreement](https://www.esri.com/en-us/legal/requirements/arcgis-location-platform-agreement),
  revised 21 Nov 2025, §3.1). Allowed: "both non-revenue generating and revenue-generating" applications, public ones
  included. To keep: output "for visualization purposes and only within Customer Applications"; no scraping,
  downloading or storing of tiles beyond what the caching headers allow (a screenshot "in a static format" is
  allowed); the credit must not be removed or obscured; nothing may put Esri's output under an open licence (so: never
  in an evidence image, the ledger or a data file); readers must be held to Esri's terms (the map's credits and the
  site footer link them).

**Create the key** (the owner; about five minutes; no payment method):

1. Sign up at <https://location.arcgis.com> (ArcGIS Location Platform, free). Do **not** enable pay-as-you-go and do not
   add a payment method.
2. Dashboard → **My portal** → **Content** → **My content** → **New item** → **Developer credentials** → **API key
   credentials** → Next.
3. Expiration: up to one year (put the date in the calendar: on that day the map quietly returns to open imagery).
4. Referrers: `https://vitalearth.io`, and `http://localhost:8080` and `http://127.0.0.1:8080` for the local tests.
5. Privileges: **Location services → Basemaps → Basemap styles service** (`premium:user:basemaps`) and nothing else.
   No item access.
6. Title it, then "Generate the API key and go to item details page" and copy the key: it is shown only this once.

**Deploy it.** The key is a stack parameter and reaches the site through the export (`EARTHDECK_ARCGIS_KEY` →
`api/map.json`). It is public by nature (every reader's browser sends it), but keep it out of git all the same:

```bash
EARTHDECK_ARCGIS_KEY='<the key>' scripts/deploy.sh
scripts/run-job.sh export          # or wait for the next scheduled export
```

Check it first against a local export: `ARCGIS_API_KEY='<the key>' E2E_BASE=http://127.0.0.1:8080 pnpm test:e2e`
(the last test in `test/e2e/deep-zoom.e2e.mjs` then runs against Esri), and
`ARCGIS_API_KEY='<the key>' node scripts/ui-capture.mjs --dir <export> --out /tmp/ui/deep` for pictures of the deep zoom.

**Turn it off.** `EARTHDECK_ARCGIS_KEY=off scripts/deploy.sh`, then `scripts/run-job.sh export`. For an immediate stop,
delete or regenerate the key in the ArcGIS portal: the site falls back by itself.

**Usage.** Nothing is counted on our side. The site keeps demand low instead: nothing is asked of Esri until a reader
zooms to map zoom 12 (then one style document), tiles only from zoom 13 up and only for what is on screen, levels above
19 never. One reader zooming all the way in at one place uses about 200 tiles, so the free 2 million cover roughly
10,000 such dives a month. See the count at <https://location.arcgis.com> → Dashboard → **Usage** (per day of the
billing month), and per key on the key's item page.

**Symptom: the map does not zoom past the mosaic.** If `api/map.json` has no `deepImagery`, the export did not take
the key: its log says `the ArcGIS key is not a key` when the value is not one token of letters, digits and `. _ ~ -`.
Otherwise look at the browser console for `deep-zoom imagery unavailable`: the key expired, the referrer does not
match the site's address, the month's tiles are used up, or Esri changed its style document. The site is otherwise
unaffected.

**Not confirmed without a key** (the keyed browser test checks the first three on the first run): that the style
document's raster source carries `tiles`, `maxzoom` and `copyrightText` as Esri's attribution page shows them; that
the keyed tile host answers a missing level with the same 2,521-byte "Map data not yet available" tile as the public
World Imagery service (measured there); that Esri refuses tiles, rather than bills, once the free tier is used up
with pay-as-you-go off (stated by Esri for services in general, not for basemap tiles by name); the exact form the
Referrers field wants (`https://vitalearth.io`, or with `/*`).

## AWS spend

**Symptom.** The budget mail.

**Confirm.** Compare with the estimate in [infra/README.md](../infra/README.md). The usual suspects are Lambda time
and the size of the state bucket (in `scripts/status.sh`), whose old versions are kept for 90 days, the journal's for 7:

```bash
aws $P budgets describe-budget --account-id 185692190330 --budget-name earthdeck-monthly --query Budget.CalculatedSpend
aws $P cloudwatch get-metric-statistics --namespace AWS/S3 --metric-name BucketSizeBytes --statistics Average --period 86400 \
  --dimensions Name=BucketName,Value=earthdeck-state-185692190330 Name=StorageType,Value=StandardStorage \
  --start-time "$(date -u -v-3d +%FT%TZ)" --end-time "$(date -u +%FT%TZ)"
```

A calculated spend of exactly 0 means the `Project` tag is not an active cost allocation tag, and the budget
cannot warn. `scripts/deploy.sh` prints the command that activates it.

**Fix.** Depends on the cause. `EARTHDECK_BUDGET_USD=<n> scripts/deploy.sh` changes the threshold.
