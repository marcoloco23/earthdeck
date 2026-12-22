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
the site gets no new ones. Only one of the four daily analyst runs fails: the failing cases use up the daily
case cap, so the next three runs have nothing to do and report ok. Seen from 2026-10-16.

**Confirm.**

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '"credit balance"' --format short
```

**Fix.** Add credit in the provider's console (Plans & Billing), and turn on auto-reload if you want it. If
the key itself was replaced, see "Key rotation" in [infra/README.md](../infra/README.md). The case cap resets
at 00:00 UTC, so the first real run is the one at 01:20 UTC. Check it with `scripts/status.sh`.

## Copernicus processing units exhausted

**Symptom.** `earthdeck-copernicus-refused`. Forest and methane pairs end in a gap, `Copernicus Process failed
(403)`. Sweeps still report ok, and rules that use other providers still confirm.

The allowance is monthly. In 2026 the refusals began on 17 October, 18 November and 18 December, and stopped on
the 1st of the next month.

**Confirm.**

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '"Copernicus" "(403)"' --format short
```

The account's own count is in the Copernicus dashboard: <https://shapps.dataspace.copernicus.eu/dashboard/>.
If units are left there, the 403 has another cause. Test the credentials with `earthdeck doctor`.

**Fix.** Wait for the 1st, or lower the daily cap so that a month fits: `EARTHDECK_MAX_CDSE_CALLS` in
`infra/earthdeck.yaml`, then `scripts/deploy.sh`. At a cap of 40 the units lasted about 17 days (roughly 600
calls), which points to a cap of about 20. That figure is derived from the refusal dates, not measured in units.

`quota:cdse` in the log is different: that is our own daily cap doing its job.

## GDELT 429

**Symptom.** Cases have no "In the news" headlines. No alarm: headlines are context, not evidence, and the
export succeeds without them.

**Confirm.**

```bash
aws $P logs tail $LOG --since 1d --filter-pattern '"news:"' --format short
```

`GDELT rate limit — no more lookups this export` is the 429.

**Fix.** None needed. One 429 stops the lookups for that export and the next export tries again. If it never
recovers, add `--no-news` to the export arguments in `cliArgs` (`src/runner/core.ts`).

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

`quota:firms` in the log is our own daily cap (6,000), which is spent on most days.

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

**Symptom.** Few or no new forest cases although forests are being cleared elsewhere. The generated lists are a
30-day snapshot of hotspots and ship inside the deployed zip. No alarm.

**Confirm.** More than 14 days old is stale:

```bash
node -p "require('./watchlists/generated/_summary.json').generatedAt"
```

**Fix.** Regenerate, look at the diff, commit, deploy:

```bash
pnpm build && node --env-file=.env dist/cli.js discover --out watchlists/generated
git diff --stat watchlists/generated
scripts/deploy.sh
```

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

## AWS spend

**Symptom.** The budget mail.

**Confirm.** Compare with the estimate in [infra/README.md](../infra/README.md). The usual suspects are Lambda time
and the size of the state bucket, whose old versions are kept for 90 days:

```bash
aws $P budgets describe-budget --account-id 185692190330 --budget-name earthdeck-monthly --query Budget.CalculatedSpend
aws $P cloudwatch get-metric-statistics --namespace AWS/S3 --metric-name BucketSizeBytes --statistics Average --period 86400 \
  --dimensions Name=BucketName,Value=earthdeck-state-185692190330 Name=StorageType,Value=StandardStorage \
  --start-time "$(date -u -v-3d +%FT%TZ)" --end-time "$(date -u +%FT%TZ)"
```

A calculated spend of exactly 0 means the `Project` tag is not an active cost allocation tag, and the budget
cannot warn. `scripts/deploy.sh` prints the command that activates it.

**Fix.** Depends on the cause. `EARTHDECK_BUDGET_USD=<n> scripts/deploy.sh` changes the threshold.
