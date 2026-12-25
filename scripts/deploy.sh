#!/usr/bin/env bash
# Deploy (or update) the `earthdeck` stack. Idempotent — safe to re-run after any change.
#
#   1. build build/earthdeck-lambda.zip (content-addressed S3 key → CFN sees code changes)
#   2. first deploy only: create the stack without the function (DeployFunction=false) so the
#      artifacts bucket exists before the function that needs a zip in it (chicken-and-egg)
#   3. upload the zip to the artifacts bucket
#   4. SSM SecureStrings under /earthdeck/ — created only if absent, values from ./.env
#      (REPLY_SALT: random, for the reply wall's IP hashing),
#      /earthdeck/ledger-key adopted from .env / data/ledger/ledger.key or freshly generated.
#      Done before the function deploy so the first scheduled run already has them.
#   5. full deploy (function, schedules, alarms, budget)
#   6. alert mail: re-create the SNS subscription if SNS dropped it, say so if it is unconfirmed
#   7. placeholder page into the site bucket if it is empty; print outputs
#
# EARTHDECK_NOTIFY_EMAIL: where alerts go. Required on the first deploy; later ones keep the stack's value.
# Optional env: AWS_PROFILE (default personal), EARTHDECK_SCHEDULES=ENABLED|DISABLED,
#   EARTHDECK_BUDGET_USD, EARTHDECK_NO_CONFIRMATION_HOURS, EARTHDECK_ANALYST_CASES (0 pauses publishing),
#   EARTHDECK_ARCGIS_KEY (the map's deep-zoom background, Esri World Imagery; "off" removes it: docs/runbook.md),
#   EARTHDECK_ACCOUNTABILITY=off|places|on (the flaring record at /flaring/; places = by country and site, no
#   company named; default off: docs/accountability.md);
#   an omitted one keeps the value the stack already has.
set -euo pipefail

PROFILE=${AWS_PROFILE:-personal}
REGION=us-east-1
STACK=earthdeck
EXPECTED_ACCOUNT=185692190330
DOMAIN=${EARTHDECK_DOMAIN:-vitalearth.io}
HOSTED_ZONE_ID=${EARTHDECK_HOSTED_ZONE_ID:-Z07362552JHZID1QJ2DSR}
NOTIFY_EMAIL=${EARTHDECK_NOTIFY_EMAIL:-}
SSM_PREFIX=/earthdeck
SECRETS=(GFW_API_KEY CDSE_CLIENT_ID CDSE_CLIENT_SECRET FIRMS_MAP_KEY ANTHROPIC_API_KEY GFW_FISHING_TOKEN AISSTREAM_KEY GEE_PROJECT GEE_SERVICE_ACCOUNT_JSON)

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
TMPD=$(mktemp -d)
chmod 700 "$TMPD"
trap 'rm -rf "$TMPD"' EXIT

awsx() { aws --profile "$PROFILE" --region "$REGION" "$@"; }
say() { printf '\n==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# KEY's value from ./.env without sourcing it (last assignment wins; surrounding quotes stripped).
env_value() {
  [ -f "$ROOT/.env" ] || return 0
  local line
  line=$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$ROOT/.env" | tail -n 1 || true)
  [ -n "$line" ] || return 0
  line=${line#*=}
  line=${line%$'\r'}
  case "$line" in
    \"*\") line=${line#\"}; line=${line%\"} ;;
    \'*\') line=${line#\'}; line=${line%\'} ;;
  esac
  printf '%s' "$line"
}

stack_output() {
  awsx cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text 2>/dev/null || true
}

cfn_deploy() { # $1 = DeployFunction, $2 = ArtifactKey
  local extra=()
  # An omitted parameter keeps the value the stack already has.
  [ -n "${EARTHDECK_SCHEDULES:-}" ] && extra+=("SchedulesState=$EARTHDECK_SCHEDULES")
  [ -n "$NOTIFY_EMAIL" ] && extra+=("NotifyEmail=$NOTIFY_EMAIL")
  [ -n "${EARTHDECK_BUDGET_USD:-}" ] && extra+=("BudgetUsd=$EARTHDECK_BUDGET_USD")
  [ -n "${EARTHDECK_NO_CONFIRMATION_HOURS:-}" ] && extra+=("NoConfirmationHours=$EARTHDECK_NO_CONFIRMATION_HOURS")
  [ -n "${EARTHDECK_ANALYST_CASES:-}" ] && extra+=("AnalystCasesPerDay=$EARTHDECK_ANALYST_CASES")
  [ -n "${EARTHDECK_ARCGIS_KEY:-}" ] && extra+=("ArcgisApiKey=$EARTHDECK_ARCGIS_KEY")
  [ -n "${EARTHDECK_ACCOUNTABILITY:-}" ] && extra+=("Accountability=$EARTHDECK_ACCOUNTABILITY")
  awsx cloudformation deploy \
    --stack-name "$STACK" \
    --template-file infra/earthdeck.yaml \
    --capabilities CAPABILITY_NAMED_IAM \
    --no-fail-on-empty-changeset \
    --tags Project=earthdeck \
    --parameter-overrides \
      "DomainName=$DOMAIN" \
      "HostedZoneId=$HOSTED_ZONE_ID" \
      "DeployFunction=$1" \
      "ArtifactKey=$2" \
      ${extra[@]+"${extra[@]}"}
}

# CloudFormation creates the email subscription once. SNS deletes it if nobody confirms within 48 h, and
# CloudFormation never notices (no property changed), so every later deploy checks and re-creates it.
ensure_subscription() { # $1 = topic ARN, $2 = address
  local arn
  arn=$(awsx sns list-subscriptions-by-topic --topic-arn "$1" \
    --query "Subscriptions[?Protocol=='email' && Endpoint=='$2'].SubscriptionArn | [0]" --output text)
  case "$arn" in
    arn:*) echo "  = $2 confirmed" ;;
    *) # missing or never confirmed: subscribing (again) sends a fresh confirmation mail
      awsx sns subscribe --topic-arn "$1" --protocol email --notification-endpoint "$2" >/dev/null
      echo "  !! PendingConfirmation: NO ALERT REACHES $2 YET. A confirmation mail was just sent."
      echo "  !! Click \"Confirm subscription\" in it (from AWS Notifications, check spam) within 48 hours, or SNS"
      echo "  !! deletes the subscription. Re-running this script sends a new mail; check with scripts/status.sh" ;;
  esac
}

# SecureString create-if-absent. The value goes through a 0600 temp file, never argv/stdout.
put_secret() { # $1 = name, $2 = value
  local name=$1 value=$2 err
  if err=$(awsx ssm get-parameter --name "$name" --query Parameter.Name --output text 2>&1 >/dev/null); then
    echo "  = $name (exists, left unchanged)"
    return 0
  fi
  case "$err" in *ParameterNotFound*) ;; *) die "ssm get-parameter $name: $err" ;; esac
  if [ -z "$value" ]; then
    echo "  ! $name: no value in .env — skipped (the jobs that need it will report missing keys)"
    return 0
  fi
  printf '%s' "$value" >"$TMPD/v"
  awsx ssm put-parameter --name "$name" --type SecureString --value "file://$TMPD/v" \
    --tags Key=Project,Value=earthdeck >/dev/null
  rm -f "$TMPD/v"
  echo "  + $name (created)"
}

command -v aws >/dev/null || die "aws CLI v2 not found"
say "account check (profile $PROFILE, $REGION)"
ACCOUNT=$(awsx sts get-caller-identity --query Account --output text)
[ "$ACCOUNT" = "$EXPECTED_ACCOUNT" ] || die "profile $PROFILE is account $ACCOUNT, expected $EXPECTED_ACCOUNT"
echo "  account $ACCOUNT ✓"

say "build lambda zip"
bash scripts/build-lambda.sh
ZIP=build/earthdeck-lambda.zip
ARTIFACT_KEY="lambda/earthdeck-$(shasum -a 256 "$ZIP" | cut -c1-16).zip"

STATUS=$(awsx cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo NONE)
case "$STATUS" in
  ROLLBACK_COMPLETE | ROLLBACK_FAILED | DELETE_FAILED)
    die "stack $STACK is $STATUS — delete it first: aws --profile $PROFILE --region $REGION cloudformation delete-stack --stack-name $STACK" ;;
  *_IN_PROGRESS) die "stack $STACK is $STATUS — wait for it to finish, then re-run" ;;
esac

[ "$STATUS" != NONE ] || [ -n "$NOTIFY_EMAIL" ] || die "first deploy: set EARTHDECK_NOTIFY_EMAIL (where alerts are mailed)"

ARTIFACTS=$(stack_output ArtifactsBucketName)
if [ "$STATUS" = NONE ] || [ -z "$ARTIFACTS" ] || [ "$ARTIFACTS" = None ]; then
  say "first deploy, phase 1: buckets, certificate, CloudFront, DNS (no function yet)"
  echo "  ACM DNS validation + CloudFront creation usually take 5–20 min; the command waits."
  cfn_deploy false pending
  ARTIFACTS=$(stack_output ArtifactsBucketName)
fi
[ -n "$ARTIFACTS" ] && [ "$ARTIFACTS" != None ] || die "stack has no ArtifactsBucketName output"

say "upload $ZIP → s3://$ARTIFACTS/$ARTIFACT_KEY"
awsx s3 cp "$ZIP" "s3://$ARTIFACTS/$ARTIFACT_KEY" --only-show-errors

say "secrets under $SSM_PREFIX/ (create-if-absent; values never printed)"
for name in "${SECRETS[@]}"; do
  value=$(env_value "$name")
  # Locally GEE_SERVICE_ACCOUNT_JSON may be a path to the key file; Lambda has no such file, so store its JSON.
  if [ "$name" = GEE_SERVICE_ACCOUNT_JSON ] && [ -n "$value" ] && [ -f "${value/#\~/$HOME}" ]; then
    value=$(tr -d '\n' <"${value/#\~/$HOME}")
  fi
  put_secret "$SSM_PREFIX/$name" "$value"
done

# Ledger signing seed: base64 of 32 bytes (what src/ledger/checkpoint.ts keyFromSeed loads).
# Prefer an existing seed so a seeded ledger keeps verifying under the same key.
LK_NAME="$SSM_PREFIX/ledger-key"
if awsx ssm get-parameter --name "$LK_NAME" --query Parameter.Name --output text >/dev/null 2>&1; then
  echo "  = $LK_NAME (exists, left unchanged)"
else
  SEED=$(env_value EARTHDECK_LEDGER_KEY)
  SRC=".env EARTHDECK_LEDGER_KEY"
  if [ -z "$SEED" ] && [ -f data/ledger/ledger.key ]; then
    SEED=$(tr -d '[:space:]' <data/ledger/ledger.key)
    SRC="data/ledger/ledger.key"
  fi
  if [ -z "$SEED" ]; then
    SEED=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))")
    SRC="freshly generated"
  fi
  PUB=$(printf '%s' "$SEED" | node scripts/ledger-pubkey.mjs) || die "ledger key from $SRC is not a base64 32-byte seed"
  put_secret "$LK_NAME" "$SEED"
  unset SEED
  echo "    source: $SRC — public key (publish this as ledger.pub): $PUB"
fi

# Reply-wall salt: the intake hashes each IP with it (per-IP daily cap) and never stores the IP.
# Random, created once, never printed; rotating it only resets today's counters.
put_secret "$SSM_PREFIX/REPLY_SALT" "$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))")"

say "deploy stack (function + schedules + alarms + budget)"
cfn_deploy true "$ARTIFACT_KEY"

say "alert mail"
NOTIFY_EMAIL=$(awsx cloudformation describe-stacks --stack-name "$STACK" \
  --query "Stacks[0].Parameters[?ParameterKey=='NotifyEmail'].ParameterValue | [0]" --output text)
ensure_subscription "$(stack_output AlertTopicArn)" "$NOTIFY_EMAIL"
SPENT=$(awsx budgets describe-budget --account-id "$ACCOUNT" --budget-name earthdeck-monthly \
  --query Budget.CalculatedSpend.ActualSpend.Amount --output text 2>/dev/null || true)
case "$SPENT" in *[1-9]*) echo "  = budget has counted \$$SPENT this month" ;; *)
  echo "  !! The budget has counted \$0. New budget or first days of a month: normal, look again tomorrow. Otherwise the"
  echo "  !! Project tag is not an active cost allocation tag and the budget alert cannot fire. Activate it once, free:"
  echo "     aws --profile $PROFILE --region $REGION ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=Project,Status=Active" ;;
esac

SITE=$(stack_output SiteBucketName)
if [ -z "$(awsx s3 ls "s3://$SITE/" 2>/dev/null || true)" ]; then
  say "site bucket empty → placeholder page"
  awsx s3 cp infra/placeholder/index.html "s3://$SITE/index.html" \
    --content-type 'text/html; charset=utf-8' --cache-control 'public, max-age=60' --only-show-errors
fi

say "outputs"
awsx cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
echo
echo "Next: smoke-test, then look at the live state:"
echo "  scripts/run-job.sh sweep controls --dry-run"
echo "  scripts/status.sh"
