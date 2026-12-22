#!/usr/bin/env bash
# OWNER-RUN, AWS WRITE (Lambda configuration): force N cold starts of the fraud API and
# send one signed request after each (18.7, plan section Measurement).
#
# For each i in 1..N: change the COLD_NONCE environment variable of the function (this
# makes a new execution environment), wait until the update is done, then run k6 once in
# the cold phase. The variable is read by no code.
#
#   API_URL=<https://host> CONFIRM=yes N=20 launch/fraud_cold.sh
#
# Needs AWS_PROFILE (cerberus-admin) and k6, aws and python3 on PATH. N is 1 to 50
# (default 20). Credentials come from `aws configure export-credentials`, evaluated in
# this shell for each round (they may be short-lived); they are never written to a file
# or printed. The aws output of the update (it holds the function ARN) goes to
# /dev/null. The k6 summary on stdout holds counts and client times only.
set -euo pipefail

FUNCTION="cerberus-kelvora-fraud-api"
REGION="ca-central-1"
N="${N:-20}"

[ "${CONFIRM:-}" = "yes" ] || { echo "fraud_cold: set CONFIRM=yes (this changes the Lambda configuration)" >&2; exit 1; }
[ -n "${API_URL:-}" ] || { echo "fraud_cold: set API_URL" >&2; exit 1; }
case "$N" in
  '' | *[!0-9]*) echo "fraud_cold: N must be a whole number" >&2; exit 1 ;;
esac
if [ "$N" -lt 1 ] || [ "$N" -gt 50 ]; then
  echo "fraud_cold: N must be 1 to 50" >&2
  exit 1
fi

cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
python3 launch/fraud_payloads.py --count 50 --seed 7 --out "$tmp/payloads.json" >/dev/null

i=1
while [ "$i" -le "$N" ]; do
  # nonce: the round number plus the epoch seconds, so a rerun never repeats a value
  nonce="${i}-$(date +%s)"
  aws lambda update-function-configuration --function-name "$FUNCTION" --region "$REGION" \
    --environment "Variables={COLD_NONCE=${nonce}}" >/dev/null
  aws lambda wait function-updated --function-name "$FUNCTION" --region "$REGION"
  eval "$(aws configure export-credentials --format env)"
  PHASE=cold PAYLOADS_FILE="$tmp/payloads.json" AWS_REGION="$REGION" \
    k6 run --quiet launch/k6/fraud_score.js
  i=$((i + 1))
done
echo "fraud_cold: $N rounds done"
