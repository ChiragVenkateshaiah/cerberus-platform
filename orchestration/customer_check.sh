#!/usr/bin/env bash
set -uo pipefail

# Phase 18.5 -- the account check for the E1 customer root (ADR 0032 Decision 6
# and the teardown row of "Acceptance evidence"). Read-only: it creates and
# changes nothing. Prints `key value` lines and exits 1 when any count is not
# zero. A value it cannot read prints `error` and also fails: a failed read is
# never taken as a zero.
#
#   orchestration/customer_check.sh
#
# Five checks:
#  1. The tagging API, in every enabled Region, finds 0 resources tagged
#     engagement=e1. IAM is global and the tagging API lists it under us-east-1,
#     so a tagged role is found there.
#  2. 0 IAM roles are named cerberus-kelvora-*. This one needs no tag.
#  3. The budget, the Athena workgroup and the Glue database are gone. Each
#     reads 0 only when AWS says NotFound; any other error is `error` and fails.
#
# The tagging API lags after a delete: a resource just destroyed can still be
# listed for a while. A false leftover fails closed; run the check again later.
# Nothing here prints the account ID, an ARN or a bucket name, and AWS error
# text is discarded because it can carry ARNs.

export AWS_PROFILE="${AWS_PROFILE:-cerberus-admin}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
FAIL=0

report() {
  echo "$1 $2"
  [[ "$2" == "0" ]] || FAIL=1
}
# Run a query; print its value, or "error".
val() {
  local out
  if out="$("$@" 2>/dev/null)"; then echo "$out"; else echo "error"; fi
}

# 1 if the call succeeds, 0 if the error text says not found, else "error".
# The error text is matched and then discarded, never printed.
absent() {
  local out
  if "$@" >/dev/null 2>&1; then
    echo 1
    return
  fi
  out="$("$@" 2>&1)"
  if grep -Eq 'NotFoundException|EntityNotFoundException|is not found|WorkGroup .* not found' <<<"$out"; then echo 0; else echo error; fi
}

regions="$(val aws ec2 describe-regions --query 'Regions[].RegionName' --output text)"
if [[ "$regions" == "error" || -z "$regions" ]]; then
  report regions error
else
  for r in $regions; do
    report "tagged_engagement_e1_$r" "$(val aws --region "$r" resourcegroupstaggingapi get-resources \
      --tag-filters Key=engagement,Values=e1 \
      --query 'length(ResourceTagMappingList)' --output text)"
  done
fi

# shellcheck disable=SC2016  # the backticks are JMESPath literals, not shell
report iam_roles_cerberus_kelvora "$(val aws iam list-roles \
  --query "length(Roles[?starts_with(RoleName, 'cerberus-kelvora-')] || \`[]\`)" --output text)"

# The account ID is used inside the call and never printed.
acct="$(val aws sts get-caller-identity --query Account --output text)"
if [[ "$acct" == "error" || -z "$acct" ]]; then
  report budget_cerberus_kelvora_e1 error
else
  report budget_cerberus_kelvora_e1 "$(absent aws --region us-east-1 budgets describe-budget \
    --account-id "$acct" --budget-name cerberus-kelvora-e1)"
fi
report athena_workgroup_cerberus_kelvora "$(absent aws --region ca-central-1 athena get-work-group \
  --work-group cerberus_kelvora)"
report glue_database_kelvora "$(absent aws --region ca-central-1 glue get-database --name kelvora)"

if ((FAIL)); then
  echo "customer_check FAILED: something tagged engagement=e1 is still up, or could not be read"
  exit 1
fi
echo "customer_check ok"
