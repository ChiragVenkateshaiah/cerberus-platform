#!/usr/bin/env bash
# terraform init for envs/customer-kelvora, shared by `make customer-plan`,
# `make customer-apply`, `make customer-destroy` and customer_check.sh so they all
# use the same backend.
#
# customer-kelvora has a partial S3 backend: the state bucket name holds the
# account ID, which a committed file must not. The account ID comes from one
# sts:GetCallerIdentity call (read-only) and goes to terraform as
# -backend-config flags. This script does not echo it; terraform's own error
# text can name the bucket, so do not paste that output into a public place.
#
# The state bucket is in us-east-1, the one Region where it exists (ADR 0032
# Decision 5: the state holds metadata only; this is a stated residency limit).
# The root's own resources are all in ca-central-1, so AWS_REGION here is only
# the backend's. The provider sets its own Region and ignores AWS_REGION.
#
# Usage: customer_init.sh [extra terraform init flags]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TF="${TF_BIN:-terraform}"
export AWS_PROFILE="${AWS_PROFILE:-cerberus-admin}" AWS_REGION="${AWS_REGION:-us-east-1}"

acct="$(aws sts get-caller-identity --query Account --output text)"
exec "$TF" -chdir="$REPO/terraform/envs/customer-kelvora" init -input=false \
  -backend-config="bucket=cerberus-platform-tfstate-$acct" \
  -backend-config="key=envs/customer-kelvora/terraform.tfstate" \
  -backend-config="region=us-east-1" \
  -backend-config="dynamodb_table=cerberus-platform-tfstate-lock" \
  -backend-config="encrypt=true" \
  "$@"
