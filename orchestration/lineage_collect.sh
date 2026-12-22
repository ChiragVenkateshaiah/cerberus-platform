#!/usr/bin/env bash
set -euo pipefail

# Cerberus 10.2 L2a -- the offline lineage hook (ADR 0021 Q3). Runs the L1
# extractor (lineage/extract/extract_events.py) on a run's saved Spark driver
# logs and dbt CloudWatch text, then (only with --send) uploads the event files
# to the lineage bucket in the collector's layout.
#
#   orchestration/lineage_collect.sh --execution NAME [--spark-dir DIR]
#       [--dbt-log FILE] [--fetch-dbt --start-time ISO] [--bucket B]
#       [--received-date YYYY-MM-DD] [--send]
#
#   --execution NAME  the run's execution name (checked: [A-Za-z0-9._-], 1-80).
#   --spark-dir DIR   a directory with the saved driver logs (*.log), as
#                     exercise.sh's capture_spark_logs writes them.
#   --dbt-log FILE    saved dbt CloudWatch text (a file; the offline path).
#   --fetch-dbt       read the dbt text from CloudWatch (log group
#                     /ecs/cerberus-orchestration-dbt, stream prefix dbt) since
#                     --start-time. A read-only AWS call; never used offline.
#   --bucket B        the lineage bucket (default: env LINEAGE_BUCKET). Needed
#                     only for --send.
#   --send            upload the files with `aws s3 cp` (profile cerberus-admin).
#                     Without it this is a dry run: the keys and a count are
#                     printed and nothing leaves this machine.
#
# Output names the object keys and a count. The bucket is shown shortened and
# never in full. Exit codes follow the extractor: 0 ok, 1 malformed events, no
# events although markers exist, or a key collision (nothing is uploaded), 2 a
# bad argument. An upload failure exits 1. With no input at all the script
# says so and exits 0.

PROFILE="cerberus-admin"
REGION="us-east-1"
LOG_GROUP="/ecs/cerberus-orchestration-dbt"
STREAM_PREFIX="dbt"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${PYTHON:-python3}"

die() { echo "error: $*" >&2; exit 2; }

EXECUTION="" SPARK_DIR="" DBT_LOG="" FETCH_DBT=false START_TIME=""
BUCKET="${LINEAGE_BUCKET:-}" RECEIVED="" SEND=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --execution) [[ $# -ge 2 ]] || die "--execution needs a value"; EXECUTION="$2"; shift ;;
    --spark-dir) [[ $# -ge 2 ]] || die "--spark-dir needs a value"; SPARK_DIR="$2"; shift ;;
    --dbt-log) [[ $# -ge 2 ]] || die "--dbt-log needs a value"; DBT_LOG="$2"; shift ;;
    --fetch-dbt) FETCH_DBT=true ;;
    --start-time) [[ $# -ge 2 ]] || die "--start-time needs a value"; START_TIME="$2"; shift ;;
    --bucket) [[ $# -ge 2 ]] || die "--bucket needs a value"; BUCKET="$2"; shift ;;
    --received-date) [[ $# -ge 2 ]] || die "--received-date needs a value"; RECEIVED="$2"; shift ;;
    --send) SEND=true ;;
    *) die "unknown argument: $1" ;;
  esac
  shift
done

[[ "$EXECUTION" =~ ^[A-Za-z0-9._-]{1,80}$ ]] || die "--execution must match [A-Za-z0-9._-]{1,80}"
if [[ -n "$BUCKET" ]]; then
  # S3 bucket naming rules: 3-63 characters, lower case, digits, dots, hyphens;
  # starts and ends with a letter or digit; no "..", no IPv4 shape, no xn--.
  if ! [[ "$BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || [[ "$BUCKET" == *..* ]] \
    || [[ "$BUCKET" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || [[ "$BUCKET" == xn--* ]]; then
    die "--bucket is not a valid S3 bucket name"
  fi
fi
if $SEND && [[ -z "$BUCKET" ]]; then
  die "--send needs --bucket or LINEAGE_BUCKET"
fi
if [[ -n "$RECEIVED" && ! "$RECEIVED" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
  die "--received-date must be YYYY-MM-DD"
fi
if $FETCH_DBT; then
  [[ -z "$DBT_LOG" ]] || die "use --dbt-log or --fetch-dbt, not both"
  [[ -n "$START_TIME" ]] || die "--fetch-dbt needs --start-time"
  START_MS="$(date -u -d "$START_TIME" +%s%3N 2>/dev/null)" || die "--start-time is not a date: $START_TIME"
fi
[[ -z "$DBT_LOG" || -f "$DBT_LOG" ]] || die "--dbt-log is not a file: $DBT_LOG"
[[ -z "$SPARK_DIR" || -d "$SPARK_DIR" ]] || die "--spark-dir is not a directory: $SPARK_DIR"

# Shown shortened: the bucket name is never printed in full.
short_bucket() { echo "${BUCKET:0:4}..."; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

INPUTS=()
if [[ -n "$SPARK_DIR" ]]; then
  shopt -s nullglob
  for f in "$SPARK_DIR"/*.log; do
    [[ -s "$f" ]] && INPUTS+=("$f")
  done
  shopt -u nullglob
fi
if $FETCH_DBT; then
  if aws --profile "$PROFILE" --region "$REGION" logs filter-log-events \
    --log-group-name "$LOG_GROUP" --log-stream-name-prefix "$STREAM_PREFIX" \
    --start-time "$START_MS" --query 'events[].[message]' --output text \
    >"$WORK/dbt-cloudwatch.txt" 2>"$WORK/fetch.err"; then
    DBT_LOG="$WORK/dbt-cloudwatch.txt"
  else
    echo "warning: could not fetch the dbt log; continuing without it" >&2
  fi
fi
if [[ -n "$DBT_LOG" && -s "$DBT_LOG" ]]; then
  INPUTS+=("$DBT_LOG")
fi

if [[ ${#INPUTS[@]} -eq 0 ]]; then
  echo "lineage $EXECUTION: no Spark logs and no dbt log; skipped"
  exit 0
fi

ARGS=("${INPUTS[@]}" --out "$WORK/out")
[[ -z "$RECEIVED" ]] || ARGS+=(--received-date "$RECEIVED")
rc=0
"$PY" "$REPO/lineage/extract/extract_events.py" "${ARGS[@]}" >"$WORK/extract.out" 2>&1 || rc=$?
if [[ "$rc" != 0 ]]; then
  sed -E 's/[0-9]{12}/************/g' "$WORK/extract.out" | tail -n 15 >&2
  echo "lineage $EXECUTION: extractor failed (exit $rc); nothing uploaded" >&2
  exit "$rc"
fi

KEYS=()
if [[ -d "$WORK/out" ]]; then
  while IFS= read -r k; do
    KEYS+=("$k")
  done < <(cd "$WORK/out" && find . -type f -name '*.json' | sed 's|^\./||' | sort)
fi

echo "lineage $EXECUTION: mode $($SEND && echo SEND || echo 'DRY RUN')"
for k in "${KEYS[@]+"${KEYS[@]}"}"; do
  echo "  $k"
done
echo "events: ${#KEYS[@]}"

# Key guard: the collector's layout (handler._object_key), which also rules out a
# leading "/" and a "/" in the name; ".." is refused as well.
KEY_RE='^events/received_date=[0-9]{4}-[0-9]{2}-[0-9]{2}/[^/[:space:]]+\.json$'
for k in "${KEYS[@]+"${KEYS[@]}"}"; do
  if ! [[ "$k" =~ $KEY_RE ]] || [[ "$k" == *..* ]]; then
    echo "lineage $EXECUTION: bad object key from the extractor; nothing uploaded" >&2
    exit 1
  fi
done

if [[ ${#KEYS[@]} -eq 0 ]]; then
  echo "lineage $EXECUTION: no events found; nothing to upload"
  exit 0
fi
if ! $SEND; then
  echo "dry run: nothing uploaded (add --send)"
  exit 0
fi

for k in "${KEYS[@]}"; do
  if ! aws --profile "$PROFILE" --region "$REGION" s3 cp "$WORK/out/$k" "s3://$BUCKET/$k" \
    --only-show-errors >"$WORK/cp.out" 2>&1; then
    # Keep the bucket and any 12-digit account id out of any message.
    sed "s|$BUCKET|$(short_bucket)|g" "$WORK/cp.out" | sed -E 's/[0-9]{12}/************/g' | tail -n 5 >&2
    echo "lineage $EXECUTION: upload failed for $k" >&2
    exit 1
  fi
done
echo "uploaded ${#KEYS[@]} file(s) to s3://$(short_bucket)/"
