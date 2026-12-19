# customer-kelvora

The E1 customer root of [ADR 0032](../../../docs/adr/0032-e1-rtr-participant-readiness.md)
(Decision 5): the AWS side of Kelvora Digital Bank (fictional), an engagement of
[ADR 0031](../../../docs/adr/0031-fde-engagement-program.md). It is human-run, like
`dev-launch`. CI never plans or applies it. Task 18.5, PR 1: this root is built and
validated offline. Nothing here is applied.

Everything is in `ca-central-1`. The provider is one literal Region with no alias.
The one exception is the state backend, in the existing `us-east-1` state bucket
under `envs/customer-kelvora/terraform.tfstate`. The state holds metadata only: the
data is in Canada, the Terraform state metadata is not (ADR 0032 Decision 5).

## What it contains

| File | Resources |
|---|---|
| `storage.tf` | 4 S3 buckets (bronze, silver, gold, athena-results) with versioning, SSE-S3, public access block, ownership controls and lifecycle |
| `analytics.tf` | Glue database `kelvora`; Athena workgroup `cerberus_kelvora` |
| `bronze_tables.tf` | Glue external table `bronze_rtr_events` (JSON, partition projection on `run_id` and `dt`) over `rtr_bulk/` in the bronze bucket (18.6 PR B; not applied) |
| `fraud_api.tf` | Lambda `cerberus-kelvora-fraud-api` (python3.12, arm64, 128 MB, rules scorer from `.build/package`, one env var `COLD_NONCE` with `ignore_changes`), its role and logs policy, 2 log groups (7 days), an HTTP API with `POST /score` (AWS_IAM), the `$default` stage (throttle 100, burst 200), the invoke permission, 2 alarms with no actions |
| `agent.tf` | Role `cerberus-kelvora-triage-agent` and its inline policy: read-only, trust only `cerberus-admin`, 1 hour, no bronze read |
| `budget.tf` | Budget `cerberus-kelvora-e1`, $20 a month, tag filter `engagement=e1`, alerts at 80% and 100% actual |

Bucket names are `cerberus-kelvora-<layer>-<account id>`. The account ID comes from
`aws_caller_identity`, never from a file. A destroy leaves nothing: `force_destroy`
on buckets and the workgroup, non-current versions expire after 1 day, the results
bucket also expires current objects after 7 days.

## Tags

Every taggable resource gets `Project=cerberus-platform`, `Stack=customer-kelvora`
and `engagement=e1` from the provider's `default_tags`. The teardown proof asks the
tagging API for `engagement=e1` in every Region.

## Usage (owner)

```
export AWS_PROFILE=cerberus-admin
export TF_VAR_alert_email=<your address>            # never commit it
export TF_VAR_inference_profile_id=<us. profile id> # (U), no default
export TF_VAR_bedrock_source_region=<Region>        # (U), no default
export TF_VAR_routed_regions='["<Region>", "..."]'  # (U), no default
make fraud-package      # OFFLINE: build .build/package first; plan and apply fail without it
make customer-plan      # READ-ONLY: init, plan, then orchestration/customer_plan_check.py
make customer-apply     # AWS WRITE, owner-run only: applies the saved, checked plan
make customer-clean     # deletes the saved plan; run it if you do not apply
make customer-destroy   # AWS WRITE, owner-run only: the teardown to $0
make customer-check     # READ-ONLY: leftovers (see below); run it after a destroy
```

### Optional: Amazon Ergo grant (OFF by default)

Three optional values add a second model grant on the same agent role (ADR 0032
amendment 2). Set all three or none:

```
export TF_VAR_ergo_inference_profile_id=<us. Ergo profile id>   # default ""
export TF_VAR_ergo_source_region=<Region>                       # default ""
export TF_VAR_ergo_routed_regions='["<us- or ca- Region>", "..."]'  # default []
```

Example values, from the AWS model card (V, read 2026-12-14,
https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html):

```
export TF_VAR_ergo_inference_profile_id=us.amazon.ergo-1.0
export TF_VAR_ergo_source_region=us-east-1
export TF_VAR_ergo_routed_regions='["us-east-1","us-east-2","us-west-1","us-west-2"]'
```

The routed list is a snapshot from that page and must include every destination, or calls
fail with AccessDenied. The owner cannot run `get-inference-profile` (cerberus-admin has no
bedrock permission), so the smoke run confirms the routing. ca-central-1 is not a valid
Ergo source Region.

Unset means no Ergo grant: the plan is the same as before and Haiku is untouched. A
`global.` profile and any Region outside `us-` and `ca-` are refused. The foundation-model
ARN form for Ergo copies the Haiku form and is not on the model card (U). `customer-destroy`
does not need these values. The Opus security pass is still required before apply.

`customer-plan` writes `.build/plan.out` and, only when the plan check passes,
`.build/plan.ok`. `customer-apply` refuses without both, and refuses when a `.tf` or
`.py` file of the root is newer than the marker. It applies that saved plan and
deletes both files afterwards. `plan.out` holds the alert email in plaintext, under
the gitignored `.build/`: delete it after use (`make customer-clean`).

`customer-destroy` also needs the four `TF_VAR` values, because the variables have no
default and their validations run. Destroy should not depend on the values, so the
target fills any unset one with a placeholder and a teardown needs no export. That
reasoning is not tested (U); a real destroy plan has not been run.

`customer-check` counts 0 only for these: no `engagement=e1` resource in the tagging
API of every enabled Region, no role named `cerberus-kelvora-*`, no budget
`cerberus-kelvora-e1`, no workgroup `cerberus_kelvora`, no database `kelvora`. For the
last three, 0 means AWS answered NotFound; any other error prints `error` and fails.
The tagging API lags after a delete, so a false leftover can appear: it fails closed,
so run the check again later.

`customer_plan_check.py` fails on a second provider, on an alias, on a Region other
than `ca-central-1`, and on an ARN in another Region. The only exceptions are the
budget and IAM roles (global services) and Bedrock ARNs in the agent policy, each with
its reason in the code. It reads `planned_values` only, and computed strings (such as
an ARN built from a resource ID) are unknown at plan time. So it is a guard, not a
proof. The proof is the post-apply residency check (ADR 0032 Decision 6).
`make verify` also runs `terraform validate` and an offline test that reads these
`.tf` files (one provider, a literal Region, no `us-east-1` outside the backend
comment, `engagement=e1` in `default_tags`, no 12-digit run, no email address).

## Inference Region fallback (2026-12-19)

Owner decision, 2026-12-19: the agent calls Bedrock from `ca-central-1` when the
account can use the inference profile there. Otherwise it calls from a US Region, and
the `us.` profile routes in US Regions. The fallback uses `us-east-1` as the source.

The three values come from `TF_VAR` only. No file in the repository holds them. Set
these for the fallback:

```
export TF_VAR_bedrock_source_region=us-east-1
export TF_VAR_routed_regions='["us-east-1","us-east-2","us-west-2"]'
# TF_VAR_inference_profile_id stays unchanged (the us. profile id).
```

The routed list is unverified until the smoke run confirms it.

Then run the two steps in this order:

1. `make customer-plan`. Read the plan first. Only the two Bedrock statements in the
   agent policy may change.
2. `make customer-apply`. Run it only after the plan is correct.

The provider stays in `ca-central-1`. The plan checker accepts Bedrock ARNs in another
Region only in the agent policy, so the fallback passes it.

## Agent results prefix (Opus security pass 2026-12-05)

The agent role reads and writes the results bucket under the prefix `agent/` only
(`S3ResultsReadWrite` on `<results bucket>/agent/*`; `s3:ListBucket` on the bucket
with `s3:prefix` `agent/*`). The agent client must set
`ResultConfiguration.OutputLocation = s3://<results bucket>/agent/`.
`enforce_workgroup_configuration` stays false in `analytics.tf`, so the client value
applies.

Athena also gets `s3:GetBucketLocation` on the results bucket (`S3ResultsBucketMeta`, bucket ARN only; no prefix condition is possible) and `s3:AbortMultipartUpload` and `s3:ListMultipartUploadParts` on `agent/*`. These come from AmazonAthenaFullAccess (checked 2026-12-07), which does not mark them required. They are unproven until `make triage-tools-check` runs live. `s3:ListBucketMultipartUploads` is left out: it would show in-progress upload keys under all prefixes.

Note for 18.7: the fraud-api handler must not log request bodies. The agent can read
the function log group.

## Unverified (U)

- The inference profile id, its source Region and its routed Regions. O1 (the day-1
  `GetInferenceProfile` call from `ca-central-1`) is not done, so the variables have
  no default.
- The 5 GiB Athena cutoff is a guard, not a measurement.
- `engagement` must be activated as a cost allocation tag before the budget filter
  sees spend, and activation is not retroactive.
- The 5xx alarm dimensions (`ApiId` and `Stage`) for an HTTP API `$default` stage.
- The API access log group name `/aws/lambda/cerberus-kelvora-fraud-api-access` fits
  the ADR's `/aws/lambda/cerberus-kelvora-*` pattern. Whether API Gateway needs
  more than the log group's resource policy to write there is untested.
- Prices (ADR 0032 Decision 11).

## Known limits

- The HTTP API default endpoint answers on the internet, but `POST /score` needs a
  SigV4 signature (AWS_IAM) and any other route returns 404.
  `disable_execute_api_endpoint` stays false (the default) on purpose: there is no
  custom domain, and an IAM-authorised call reaches the API only through that
  endpoint (check on first apply, U).
- No bucket policy forces TLS-only access. This is a known gap that matches the
  other roots, which have none either (a review finding, skipped on purpose).

## Owner-only steps

- Activate `engagement` as a cost allocation tag in Billing.
- Paste the `cerberus-admin-e1` policy at root (PR 2, after the Sonnet review, the
  simulation and the Opus security pass). Until then an apply fails closed.
- PR 2 checklist for the `cerberus-admin-e1` policy: delivery of the API access log
  needs caller permissions beyond the log group itself (`logs:CreateLogDelivery`,
  `logs:PutResourcePolicy` and similar; the exact list is derived and simulated in
  PR 2). Lambda, the Lambda permission, the role policies, Glue and Athena also
  need grants; their leftovers are covered by `customer-check`.
- Record the December exception in `docs/adr-status.md` and land the bronze
  expiry PR first (ADR 0032 Actions 1 and 2).
- Run `make customer-apply`, and later `make customer-destroy` then
  `make customer-check`.
- At teardown, detach `cerberus-admin-e1` from the admin user and remove its JSON
  (ADR 0032 Action 10).
