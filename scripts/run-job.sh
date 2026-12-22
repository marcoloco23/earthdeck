#!/usr/bin/env bash
# Invoke the `earthdeck` Lambda synchronously, print its result, then tail its log group.
#
#   scripts/run-job.sh sweep controls --dry-run
#   scripts/run-job.sh sweep amazon
#   scripts/run-job.sh sweep all-generated --shard 3/8
#   scripts/run-job.sh sweep generated/forest-hotspots --time-budget 300 --dry-run
#   scripts/run-job.sh analyst
#   scripts/run-job.sh export
#   scripts/run-job.sh discover [--dry-run]   (rebuilds the generated watchlists)
#   scripts/run-job.sh digest          (mails the weekly digest now)
#   scripts/run-job.sh corrections docs/audits/<file>.json --reviewer audit-2026-12 [--dry-run]
#                                      (applies a reviewed corrections file; the runner holds the signing key)
#
# Concurrency is 1: if a scheduled job is running, this invoke is throttled — retry later.
set -euo pipefail

PROFILE=${AWS_PROFILE:-personal}
REGION=us-east-1
FUNCTION=earthdeck

usage() {
  echo "usage: $0 <sweep|analyst|export|digest|discover|all> [watchlist] [--shard i/n] [--time-budget SEC] [--dry-run]" >&2
  echo "       $0 corrections <file.json> --reviewer <handle> [--dry-run]" >&2
  exit 2
}
[ $# -ge 1 ] || usage
JOB=$1
shift
WATCHLIST=""
SHARD=""
BUDGET=""
REVIEWER=""
DRY=false
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=true ;;
    --shard) [ $# -ge 2 ] || usage; SHARD=$2; shift ;;
    --time-budget) [ $# -ge 2 ] || usage; BUDGET=$2; shift ;;
    --reviewer) [ $# -ge 2 ] || usage; REVIEWER=$2; shift ;;
    -*) usage ;;
    *) WATCHLIST=$1 ;;
  esac
  shift
done
case "$SHARD" in "" | [0-9]*/[0-9]*) ;; *) usage ;; esac
case "$BUDGET" in "" | *[!0-9]*) [ -z "$BUDGET" ] || usage ;; esac
case "$JOB" in sweep | analyst | export | digest | discover | all | corrections) ;; *) usage ;; esac

OUT=$(mktemp)
IN=$(mktemp)
trap 'rm -f "$OUT" "$IN"' EXIT
if [ "$JOB" = corrections ]; then
  # The file travels in the payload: the runner validates it, plans it against the ledger and refuses it whole on any error.
  { [ -f "$WATCHLIST" ] && [ -n "$REVIEWER" ] && [ -z "$SHARD$BUDGET" ]; } || usage
  node -e 'const fs=require("fs");const [file,reviewer,dry,out]=process.argv.slice(1);
    if(!/^[a-z0-9][a-z0-9._-]{1,62}$/.test(reviewer)){console.error("--reviewer must be a neutral handle like audit-2026-12 (lower-case letters, digits, . _ -)");process.exit(2)}
    const f=JSON.parse(fs.readFileSync(file,"utf8"));
    if(!Array.isArray(f.corrections)||!f.corrections.length){console.error(file+": no corrections");process.exit(2)}
    fs.writeFileSync(out,JSON.stringify({job:"corrections",reviewer,corrections:f,...(dry==="true"?{dryRun:true}:{})}));
    console.error(f.corrections.length+" correction(s) from "+file+", decided by reviewer:"+reviewer+(dry==="true"?" (dry run)":""))' "$WATCHLIST" "$REVIEWER" "$DRY" "$IN"
  PAYLOAD="file://$IN"
else
  [ -z "$REVIEWER" ] || usage
  PAYLOAD="{\"job\":\"$JOB\""
  [ -n "$WATCHLIST" ] && PAYLOAD="$PAYLOAD,\"watchlist\":\"$WATCHLIST\""
  [ -n "$SHARD" ] && PAYLOAD="$PAYLOAD,\"shard\":\"$SHARD\""
  [ -n "$BUDGET" ] && PAYLOAD="$PAYLOAD,\"timeBudgetSec\":$BUDGET"
  [ "$DRY" = true ] && PAYLOAD="$PAYLOAD,\"dryRun\":true"
  PAYLOAD="$PAYLOAD}"
fi

echo "invoking $FUNCTION with $PAYLOAD (sync, up to 15 min)…"
START=$(date +%s)
META=$(aws --profile "$PROFILE" --region "$REGION" lambda invoke \
  --function-name "$FUNCTION" \
  --cli-binary-format raw-in-base64-out \
  --cli-read-timeout 960 \
  --payload "$PAYLOAD" \
  "$OUT")
echo "$META"
echo "--- result ---"
node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");try{console.log(JSON.stringify(JSON.parse(t),null,2))}catch{console.log(t)}' "$OUT"

MINUTES=$(( ( $(date +%s) - START ) / 60 + 2 ))
echo "--- log (last ${MINUTES} min) ---"
aws --profile "$PROFILE" --region "$REGION" logs tail "/aws/lambda/$FUNCTION" --since "${MINUTES}m" --format short || true

case "$META" in *FunctionError*) exit 1 ;; esac
