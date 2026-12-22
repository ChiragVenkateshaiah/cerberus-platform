# cerberus-admin's IAM policies

_7.3 — least-privilege IAM review, repaying Phase 0's `AdministratorAccess`
shortcut._

`cerberus-admin` (the human-operator IAM user created by hand in 0.2) ran
with `AdministratorAccess` from Phase 0 through the end of Phase 6. This
directory holds the six customer-managed policies that replace it (plus two
demo-console policies added in 9.2, see Files), generated
from this project's actual, complete CloudTrail history rather than guessed
from the Terraform code.

## Why these aren't Terraform-managed

Every other IAM resource in this project (`terraform/modules/iam`) is
Terraform-managed. These policies deliberately are not — managing
`cerberus-admin`'s own permissions via `cerberus-admin`'s own `terraform
apply` creates a bootstrapping risk: if a self-policy change is wrong, or an
apply is interrupted mid-way, the identity can lock itself out of the very
mechanism needed to fix it. This isn't hypothetical — it happened twice
live during this cutover (see checkpoint.md's 2026-09-29 entry): a bug in
the first draft required root intervention to push a corrected version,
specifically because `cerberus-admin` was never granted permission to
manage its own managed policies (deliberately — see below).

This mirrors `terraform/bootstrap/`'s own justification for managing the
state backend outside of the state it depends on, and is consistent with
`cerberus-admin` itself having never been Terraform-managed (it was
hand-created via CLI in 0.2, same as these policies).

These JSON files are the audit trail — the actual live policies were
created/updated via plain `aws iam create-policy` /
`aws iam create-policy-version`, not `terraform apply`.

## What's deliberately NOT granted

`cerberus-admin` cannot manage its own IAM user or these policies
(`iam:CreatePolicy`, `iam:CreatePolicyVersion`, `iam:AttachUserPolicy`,
`iam:DetachUserPolicy`, etc., scoped to itself) — confirmed via
`iam:simulate-custom-policy` before this cutover went live. Changing
`cerberus-admin`'s own permission boundary is a deliberate root-only
action, not something the identity can do to itself. If one of these
policies ever needs a real change, that requires the same root-console
path used during this cutover (see checkpoint.md).

Since 9.2, `cerberus-admin` holds `iam:CreatePolicy` and
`iam:CreatePolicyVersion` on `policy/cerberus-ci-apply-*` only, for the CI
console policy. It still cannot touch `cerberus-admin-*` policies or its own
user.

## Methodology

Each policy's actions were derived from `cerberus-admin`'s complete
CloudTrail history (25,516 events / 241 distinct operations, spanning the
whole project since 2026-07-31 — within the default 90-day Event History,
no CloudTrail trail needed), cross-checked against every Terraform resource
type in this repo, supplemented with the data-plane actions CloudTrail's
management-events-only view doesn't show (S3 object ops, DynamoDB item
ops), and `iam:PassRole` (never its own CloudTrail event) scoped to the
exact 5 services this project's own trust policies actually use.

Every action name and every scoped resource ARN's shape was verified
against AWS's Service Authorization Reference JSON
(`servicereference.us-east-1.amazonaws.com`) — not assumed from CloudTrail's
event names, which sometimes diverge from real IAM action names (e.g. the
event `GetBucketLifecycle` requires IAM action `s3:GetLifecycleConfiguration`,
not `s3:GetBucketLifecycle`). Tested via `iam:simulate-custom-policy`
against a battery of real and deliberately-unrelated resources before ever
attaching anything live, then verified against real `terraform plan` runs
across all three roots (`bootstrap`, `dev-standing`, `dev-compute`) with
`AdministratorAccess` fully detached.

## Files

| Policy | Covers |
|---|---|
| `cerberus-admin-storage.json` | S3 (6 project buckets), DynamoDB lock table |
| `cerberus-admin-analytics.json` | Glue Data Catalog, Athena workgroup |
| `cerberus-admin-compute.json` | Lambda, ECR, ECS, EKS, one scoped KMS key |
| `cerberus-admin-orchestration.json` | Step Functions, EventBridge Scheduler, SNS, CloudWatch, Logs |
| `cerberus-admin-network.json` | EC2/VPC (`Resource: "*"` — most EC2 actions have no resource-level permission support) |
| `cerberus-admin-iam-and-governance.json` | IAM role management (`role/cerberus-*` only), `PassRole`, Well-Architected Tool, budgets/cost anomaly detection, read-only Cost Explorer + tag inventory (added 7.5), Service Quotas (read, plus a raise request on `iam/*` quotas only), CloudTrail self-audit, API Gateway |
| `cerberus-admin-console-edge.json` | Demo console, standing edge (9.2): site bucket, workgroup `cerberus_platform_console`, `cerberus-console-*` Lambda, CloudFront (create and change only with the `Project` tag), Cognito user pools |
| `cerberus-admin-console-host.json` | Demo console, session host (9.2): EC2 describe, tag-scoped terminate, security group ingress, AMI alias, Session Manager, instance profile and `PassRole` to EC2 for `cerberus-console-grafana*`, and `policy/cerberus-ci-apply-*` management |
| `cerberus-admin-launch.json` | Launch day (17.3a, [ADR 0030](../../docs/adr/0030-launch-day.md) Decision 14), the `dev-launch` root: CloudFront public key, key group, Function and KeyValueStore, KVS data plane, vended log delivery, CloudWatch Logs v2 delivery, `cerberus-platform-launch-*` buckets, `parameter/cerberus/launch/*`, instance profile and `PassRole` to EC2 for `cerberus-launch-*`, Spot cancel. Temporary: detach after 17.9 |
| `cerberus-admin-e1.json` | E1 customer root (18.5 PR2, [ADR 0032](../../docs/adr/0032-e1-rtr-participant-readiness.md) Action 10): S3 `cerberus-kelvora-*`, Glue `kelvora`, Athena `cerberus_kelvora`, Lambda `cerberus-kelvora-*`, HTTP API, `/aws/lambda/cerberus-kelvora-*` logs, alarms, budget tags, `execute-api:Invoke` on `POST /score`, all `ca-central-1`. Temporary: detach and delete at E1 teardown. Derivation in `e1-derivation.md` |

### Placeholder and size

The two console files, and the `ServiceQuotasIamIncrease` statement in
`cerberus-admin-iam-and-governance.json`, hold `<ACCOUNT_ID>` instead of the
account ID, because this repo is public. Render a file before the root paste:

```
ACCT=$(AWS_PROFILE=cerberus-admin aws sts get-caller-identity --query Account --output text)
sed "s/<ACCOUNT_ID>/$ACCT/g" iam/cerberus-admin/policies/cerberus-admin-console-edge.json > /tmp/edge.json
sed "s/<ACCOUNT_ID>/$ACCT/g" iam/cerberus-admin/policies/cerberus-admin-console-host.json > /tmp/host.json
```

IAM limits a managed policy to 6,144 characters and does not count
whitespace. Check the counted size with
`jq -c . FILE | tr -d ' \n\t' | wc -c`. The file size with whitespace is
larger and is not the limit.

### Launch policy (17.3a): root paste and detach

`cerberus-admin-launch.json` is a new ninth policy. Nothing in an existing
file changes. Counted size: 5,139 of 6,144 characters (5,081 before Decision 15). It holds no Deny, and
`cerberus-admin` has 8 of 10 managed-policy slots used, so the attach fits.
Role create, tag and policy actions for `cerberus-launch-*` are already
covered by `IamRoleMgmt` (`role/cerberus-*`, no permissions boundary).
`ec2:Describe*` (so `DescribeSpotInstanceRequests`), `RunInstances`,
`CreateServiceLinkedRole` and the tag-scoped terminate also exist already.

Root paste, by Thursday 2026-11-26 evening IST (fallback at Friday noon IST
is in the ADR). Render as `cerberus-admin`, then create and attach in the
root console. No root access key is used:

```
export AWS_PROFILE=cerberus-admin
ACCT=$(aws sts get-caller-identity --query Account --output text)
F=$(mktemp)
sed "s/<ACCOUNT_ID>/${ACCT}/g" iam/cerberus-admin/policies/cerberus-admin-launch.json > "$F"
jq -c . "$F" | tr -d ' \n\t' | wc -c        # expect 5139, limit 6144
cat "$F"
```

0. A managed policy keeps at most 5 versions. If `create-policy-version` or the
   console save fails with LimitExceeded, list them with
   `aws iam list-policy-versions --policy-arn <policy ARN>` and delete the oldest
   non-default one with `aws iam delete-policy-version --policy-arn <policy ARN> --version-id vN`.
   The default version cannot be deleted.
1. Sign in to the console as root. Open IAM, Policies, Create policy, JSON.
2. Paste the printed JSON. Name the policy `cerberus-admin-launch`.
3. Open Users, `cerberus-admin`, Add permissions, Attach policies directly.
   Attach `cerberus-admin-launch`.
4. Sign out of root. In the shell, run `rm -f "$F"`.

Then check, as `cerberus-admin`, in the same shell (so `ACCT` is set). Each
line must print `allowed`, except where noted:

```
P="arn:aws:iam::${ACCT}:user/cerberus-admin"
aws iam simulate-principal-policy --policy-source-arn $P --action-names cloudfront:CreatePublicKey cloudfront:CreateKeyGroup cloudfront:CreateFunction cloudfront:CreateKeyValueStore cloudfront:ListFunctions --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names cloudfront:PublishFunction --resource-arns "arn:aws:cloudfront::${ACCT}:function/cerberus-launch-x" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names cloudfront-keyvaluestore:PutKey cloudfront-keyvaluestore:UpdateKeys --resource-arns "arn:aws:cloudfront::${ACCT}:key-value-store/x" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names cloudfront:AllowVendedLogDeliveryForResource --resource-arns "arn:aws:cloudfront::${ACCT}:distribution/E1" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names logs:PutDeliverySource logs:PutDeliveryDestination --resource-arns "arn:aws:logs:us-east-1:${ACCT}:delivery-source:cerberus-launch-x" "arn:aws:logs:us-east-1:${ACCT}:delivery-destination:cerberus-launch-x" --query 'EvaluationResults[].[EvalActionName,EvalResourceName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names logs:DescribeDeliveries logs:DescribeConfigurationTemplates ssm:DescribeParameters ssm:DescribeInstanceInformation freetier:GetFreeTierUsage --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names s3:PutBucketPolicy s3:CreateBucket s3:ListBucketMultipartUploads s3:PutMetricsConfiguration s3:GetMetricsConfiguration --resource-arns arn:aws:s3:::cerberus-platform-launch-x --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names s3:PutObjectTagging s3:GetObjectTagging s3:AbortMultipartUpload --resource-arns arn:aws:s3:::cerberus-platform-launch-x/k --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names ssm:PutParameter ssm:GetParameter ssm:DeleteParameter ssm:AddTagsToResource --resource-arns "arn:aws:ssm:us-east-1:${ACCT}:parameter/cerberus/launch/cookies" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names iam:CreateInstanceProfile iam:AddRoleToInstanceProfile --resource-arns "arn:aws:iam::${ACCT}:instance-profile/cerberus-launch-x" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names iam:UntagRole iam:ListRoleTags iam:UpdateRole --resource-arns "arn:aws:iam::${ACCT}:role/cerberus-launch-x" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names iam:PassRole --resource-arns "arn:aws:iam::${ACCT}:role/cerberus-launch-x" --context-entries ContextKeyName=iam:PassedToService,ContextKeyValues=ec2.amazonaws.com,ContextKeyType=string --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names ec2:CancelSpotInstanceRequests --resource-arns "arn:aws:ec2:us-east-1:${ACCT}:spot-instances-request/sir-1" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
```

Must be `implicitDeny` (the scope holds): `cloudfront:PublishFunction` on
`function/cerberus-console-x`, `s3:PutBucketPolicy` on
`cerberus-platform-bronze-${ACCT}`, `ssm:PutParameter` on
`parameter/cerberus/other`, `iam:PassRole` on `role/cerberus-x` with
`iam:PassedToService=ec2.amazonaws.com`, `iam:AttachUserPolicy` on
`user/cerberus-admin`, `iam:CreatePolicyVersion` on
`policy/cerberus-admin-launch`, and `cloudfront:UpdateDistribution` on a
distribution without the `Project` tag (no `aws:ResourceTag/Project` context).

Detach only after `launch-check` is 0: stage 2 needs this policy. First
confirm that no `cerberus-launch-*` role remains
(`aws iam list-roles --query "Roles[?starts_with(RoleName,'cerberus-launch-')].RoleName"`).

Detach after 17.9 (the cost read and the final `launch-check` of 0): in the
root console, Users, `cerberus-admin`, remove `cerberus-admin-launch`.

Deleting the policy is optional; the JSON file stays as the audit trail.

Why some grants are wide:

- `ec2:CancelSpotInstanceRequests` is not tag-scoped. The request ID
  (`sir-*`) does not exist before launch, and the cancel is a cleanup action
  on a temporary policy. It can only cancel Spot requests, not terminate
  instances.
- `logs:*Delivery` on `delivery:*`: a delivery ARN holds a generated ID, so
  it cannot carry the `cerberus-launch-` prefix. The source and destination
  ARNs stay prefixed.
- `cloudfront:AllowVendedLogDeliveryForResource` on `distribution/*`: the
  distribution ID does not exist until the distribution is created, so the
  ARN cannot be named. The action only allows log delivery from a
  distribution; it cannot change one.

Risk: `cerberus-admin` is already admin-equivalent. `IamRoleMgmt` (no
permissions boundary) plus `sts:AssumeRole` on `role/cerberus-*` lets it
create an admin role and assume it. So "cannot change its own policies" holds
for direct calls only. `PassLaunchRoleToEc2` adds one more path to the same
end, on EC2. The detach after 17.9 removes that path only; the older paths
stay. The fix is a permissions boundary on `IamRoleMgmt`, which needs its own
decision.

`SecureString` needs no KMS grant with the default `aws/ssm` key ([Parameter
Store access](https://docs.aws.amazon.com/systems-manager/latest/userguide/sysman-paramstore-access.html)).
Omit `--key-id` and use the standard tier (4,096 bytes maximum). Do not call
`kms:DescribeKey`; it is denied. The 17.6 smoke confirms it.

For `simulate-custom-policy`, pass one statement per input; an input over
2,000 characters is rejected.

Two limits of the checks. `simulate-principal-policy` does not model the
request tags on `CreateDistribution`. The KeyValueStore ARN uses an ID, not
the name, so that statement uses `key-value-store/*`.

### Service Quotas (ADR 0032 action 11): root paste

Why: the E1 policy needs a tenth managed-policy slot on `cerberus-admin`
(9 of 10 used). The quota "Managed policies per user" is 10 by default and
adjustable. The change is in `cerberus-admin-iam-and-governance.json`, not a
new policy file, because a new file would use the tenth slot itself. This PR
does not apply anything. The owner pastes as root.

What changed: statement `ServiceQuotas` (on `*`) now holds
`servicequotas:GetServiceQuota`, `GetAWSDefaultServiceQuota`,
`ListServiceQuotas` and `ListRequestedServiceQuotaChangeHistoryByQuota`. New
statement `ServiceQuotasIamIncrease` holds `servicequotas:RequestServiceQuotaIncrease`
on `arn:aws:servicequotas:*:<ACCOUNT_ID>:iam/*`. The Service Authorization
Reference gives a `quota` resource type for it
(`arn:${Partition}:servicequotas:${Region}:${Account}:${ServiceCode}/${QuotaCode}`),
so the write is scoped to IAM quotas (all of them, not only the per-user one:
role, group and policy-size counts too). The region part is `*` because the IAM
quota ARN is expected to have an empty region (`arn:aws:servicequotas::<ACCOUNT_ID>:iam/L-...`;
unverified, no source in the repo), and `*` matches an empty or a real region.
The simulator uses a made-up ARN, so only the real raise request proves the
pattern. If that request is denied, widen the resource; do not retry. A raise request only asks AWS for more; AWS approves or not.
The four read actions stay on `*`: two of them have no resource type, and
the other two are read-only. Counted size: 4,544 before, 4,845 after, of 6,144.

Quota code: `L-0DA4ABF3` is "Managed policies per ROLE" (value 20, read live
with the existing `GetServiceQuota` grant), not the per-user quota. The code
for "Managed policies per user" is unverified (U): `ListServiceQuotas` is
denied until the paste. The steps below find it.

Root paste (render as `cerberus-admin`, then create the new default version in the root console; no root access key):

```
export AWS_PROFILE=cerberus-admin
ACCT=$(aws sts get-caller-identity --query Account --output text)
F=$(mktemp)
sed "s/<ACCOUNT_ID>/${ACCT}/g" iam/cerberus-admin/policies/cerberus-admin-iam-and-governance.json > "$F"
jq -c . "$F" | tr -d ' \n\t' | wc -c        # expect 4845, limit 6144
cat "$F"
```

1. Sign in to the console as root. Open IAM, Policies, `cerberus-admin-iam-and-governance`.
2. Open Edit, JSON. Replace the text with the printed JSON. Save as a new default version.
   (A CLI paste as root is the same: `aws iam create-policy-version --policy-arn <policy ARN> --policy-document file://"$F" --set-as-default`.)
3. Sign out of root. In the shell, run `rm -f "$F"`.

Then check, as `cerberus-admin`, in the same shell. The first two simulate lines must print `allowed`, and the third
must print `implicitDeny` (the scope holds). The last two lines print quota data:

```
P="arn:aws:iam::${ACCT}:user/cerberus-admin"
aws iam simulate-principal-policy --policy-source-arn $P --action-names servicequotas:GetServiceQuota servicequotas:GetAWSDefaultServiceQuota servicequotas:ListServiceQuotas servicequotas:ListRequestedServiceQuotaChangeHistoryByQuota --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names servicequotas:RequestServiceQuotaIncrease --resource-arns "arn:aws:servicequotas:us-east-1:${ACCT}:iam/L-0DA4ABF3" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy --policy-source-arn $P --action-names servicequotas:RequestServiceQuotaIncrease --resource-arns "arn:aws:servicequotas:us-east-1:${ACCT}:ec2/L-EXAMPLE" --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws service-quotas get-service-quota --service-code iam --quota-code L-0DA4ABF3 --region us-east-1
aws service-quotas list-service-quotas --service-code iam --region us-east-1 --query "Quotas[?contains(QuotaName,'user')].[QuotaCode,QuotaName,Value,Adjustable]" --output text
```

The last command prints the per-user quota code. Read the "Managed policies per
user" row, then (the owner, or a later task) request the raise to 20 with
`aws service-quotas request-service-quota-increase --service-code iam --quota-code <that code> --desired-value 20 --region us-east-1`.

### E1 policy (18.5 PR2, ADR 0032 Action 10): root paste and detach

`cerberus-admin-e1.json` is a new tenth policy. Nothing in an existing file changes.
It covers the Terraform control plane of `terraform/envs/customer-kelvora` and the
data-plane use of E1 in 18.6 to 18.9: S3 objects, Athena and Glue DML for dbt,
Lambda `UpdateFunctionCode` and `InvokeFunction`, and `execute-api:Invoke` on
`POST /score`. Every ARN is `ca-central-1` and an E1 name (`cerberus-kelvora-*`,
`cerberus_kelvora`, `kelvora`). It holds two `iam:` actions only (`iam:UntagRole` and `iam:ListRoleTags` on
`role/cerberus-kelvora-*`, owner answer 2026-12-05), no `bedrock:` action, no
`s3:*` and no `*` action; the agent role, not the admin, calls Bedrock. Role create
and `PassRole` for `cerberus-kelvora-*` come from `IamRoleMgmt` and `IamPassRole`
(`role/cerberus-*`). The derivation, every (U) and the simulation output are in
[`e1-derivation.md`](e1-derivation.md). Counted size: 6,140 of 6,144 characters.
A split would need the quota raise of ADR 0032 Action 11, so the policy fits in one.
`orchestration/verify.sh` runs `tests/test_e1_policy.py` on it.

The user has 9 of 10 managed-policy slots used, so this is the last free slot.
Check before the paste (expect 9):

```
export AWS_PROFILE=cerberus-admin
aws iam list-attached-user-policies --user-name cerberus-admin --query 'length(AttachedPolicies)'
```

Render as `cerberus-admin`, then create and attach in the root console. No root
access key is used:

```
ACCT=$(aws sts get-caller-identity --query Account --output text)
F=$(mktemp)
sed "s/<ACCOUNT_ID>/${ACCT}/g" iam/cerberus-admin/policies/cerberus-admin-e1.json > "$F"
jq -c . "$F" | tr -d ' \n\t' | wc -c        # expect 6140, limit 6144
cat "$F"
```

0a. Read-only validation, as `cerberus-admin`, on the rendered JSON. Fix every
   ERROR finding before the paste:

   ```
   aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document file://"$F" --region ca-central-1
   ```

   If the root console editor refuses the `apigateway:TagResource` and
   `UntagResource` names, create the policy as root with `aws iam create-policy`
   in CloudShell instead (`--policy-name cerberus-admin-e1 --policy-document file://...`).
   Unverified: that only the console editor validates these names. console-edge
   carries the same names and is live.
0. Pre-paste check (do this first). Sign in as root, open IAM, Policies, Create
   policy, JSON, paste the printed JSON and read the validation panel. The editor
   once refused `apigateway:TagResource` and `UntagResource` ("The policy failed
   legacy parsing", 2026-11-25, see Changes below), and both are in the statement
   `E1ApiGatewayTags`. If the editor refuses them, STOP before saving and tell
   the owner. Do not widen to a wildcard. The fallback is a Terraform change so
   the API stage carries no tags (for example `tags_all` stripped on that
   resource, or a stage without `default_tags`), decided and merged before the
   paste. Then the two actions are removed from the policy and the size is
   recounted.
1. In the same editor (or Create policy, JSON again), paste the printed JSON.
2. Name the policy `cerberus-admin-e1`.
3. Open Users, `cerberus-admin`, Add permissions, Attach policies directly.
   Attach `cerberus-admin-e1`.
4. Sign out of root. In the shell, run `rm -f "$F"`.

Every E1 AWS CLI call must pass `--region ca-central-1`. Without it the call goes to
the profile Region and `aws:RequestedRegion` denies it.

For the O1 day-1 step: the first Anthropic model call in a new source Region may need
an account-level model access or an AWS Marketplace subscription. The admin has no
`aws-marketplace:*`. This affects the agent, not the apply.

Then check, as `cerberus-admin`, in the same shell (so `ACCT` is set). Define a helper
once, then run the lines. Every line of the first block must print `allowed`:

```
P="arn:aws:iam::${ACCT}:user/cerberus-admin"
R=ca-central-1
sim() { aws iam simulate-principal-policy --policy-source-arn $P --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text "$@"; }
B="arn:aws:s3:::cerberus-kelvora-gold-${ACCT}"
FN="arn:aws:lambda:${R}:${ACCT}:function:cerberus-kelvora-fraud-api"
RG="ContextKeyName=aws:RequestedRegion,ContextKeyValues=$R,ContextKeyType=string"
sim --action-names s3:CreateBucket --resource-arns $B --context-entries $RG ContextKeyName=s3:LocationConstraint,ContextKeyValues=$R,ContextKeyType=string
sim --action-names s3:ListBucket s3:PutBucketVersioning s3:PutLifecycleConfiguration s3:PutBucketPublicAccessBlock s3:DeleteBucket --resource-arns $B --context-entries $RG
sim --action-names s3:GetObject s3:PutObject s3:DeleteObjectVersion --resource-arns $B/k --context-entries $RG
sim --action-names glue:CreateDatabase glue:DeleteDatabase --resource-arns arn:aws:glue:$R:${ACCT}:catalog arn:aws:glue:$R:${ACCT}:database/kelvora --context-entries $RG
sim --action-names glue:CreateTable glue:UpdateTable glue:BatchCreatePartition --resource-arns arn:aws:glue:$R:${ACCT}:table/kelvora/t --context-entries $RG
sim --action-names athena:CreateWorkGroup athena:StartQueryExecution athena:GetQueryResults --resource-arns arn:aws:athena:$R:${ACCT}:workgroup/cerberus_kelvora --context-entries $RG
sim --action-names lambda:CreateFunction --resource-arns $FN --context-entries $RG ContextKeyName=aws:RequestTag/engagement,ContextKeyValues=e1,ContextKeyType=string
sim --action-names lambda:UpdateFunctionCode lambda:InvokeFunction lambda:DeleteFunction lambda:RemovePermission --resource-arns $FN --context-entries $RG
sim --action-names lambda:AddPermission --resource-arns $FN --context-entries $RG ContextKeyName=lambda:Principal,ContextKeyValues=apigateway.amazonaws.com,ContextKeyType=string
sim --action-names apigateway:POST apigateway:PATCH apigateway:DELETE --resource-arns arn:aws:apigateway:$R::/apis arn:aws:apigateway:$R::/apis/x/routes/y --context-entries $RG
sim --action-names apigateway:TagResource apigateway:UntagResource --resource-arns arn:aws:apigateway:$R::/apis/x/stages --context-entries $RG
sim --action-names iam:UntagRole iam:ListRoleTags --resource-arns arn:aws:iam::${ACCT}:role/cerberus-kelvora-fraud-api
sim --action-names execute-api:Invoke --resource-arns 'arn:aws:execute-api:'$R':'${ACCT}':abc/$default/POST/score'
sim --action-names logs:CreateLogGroup logs:PutRetentionPolicy --resource-arns arn:aws:logs:$R:${ACCT}:log-group:/aws/lambda/cerberus-kelvora-fraud-api --context-entries $RG
sim --action-names cloudwatch:PutMetricAlarm --resource-arns arn:aws:cloudwatch:$R:${ACCT}:alarm:cerberus-kelvora-fraud-api-api-5xx --context-entries $RG
sim --action-names budgets:TagResource --resource-arns arn:aws:budgets::${ACCT}:budget/cerberus-kelvora-e1
```

Every line of the second block must print `implicitDeny`:

```
sim --action-names s3:CreateBucket s3:PutObject --resource-arns arn:aws:s3:::cerberus-other-x arn:aws:s3:::cerberus-other-x/k --context-entries $RG
sim --action-names s3:PutObject --resource-arns arn:aws:s3:::cerberus-kelvora-gold-x/k --context-entries $RG
sim --action-names s3:PutBucketPolicy --resource-arns $B --context-entries $RG
sim --action-names s3:CreateBucket --resource-arns $B --context-entries ContextKeyName=aws:RequestedRegion,ContextKeyValues=us-east-1,ContextKeyType=string ContextKeyName=s3:LocationConstraint,ContextKeyValues=us-east-1,ContextKeyType=string
sim --action-names s3:PutObject --resource-arns $B/k --context-entries ContextKeyName=aws:RequestedRegion,ContextKeyValues=us-east-1,ContextKeyType=string
sim --action-names iam:UntagRole --resource-arns arn:aws:iam::${ACCT}:role/cerberus-other-x
sim --action-names glue:CreateTable --resource-arns arn:aws:glue:us-east-1:${ACCT}:table/kelvora/t --context-entries ContextKeyName=aws:RequestedRegion,ContextKeyValues=us-east-1,ContextKeyType=string
sim --action-names athena:StartQueryExecution --resource-arns arn:aws:athena:us-east-1:${ACCT}:workgroup/cerberus_kelvora --context-entries ContextKeyName=aws:RequestedRegion,ContextKeyValues=us-east-1,ContextKeyType=string
sim --action-names lambda:CreateFunction --resource-arns $FN --context-entries $RG
sim --action-names lambda:AddPermission --resource-arns $FN --context-entries $RG ContextKeyName=lambda:Principal,ContextKeyValues=s3.amazonaws.com,ContextKeyType=string
sim --action-names iam:CreateUser iam:CreateAccessKey iam:PutUserPolicy --resource-arns arn:aws:iam::${ACCT}:user/cerberus-admin
sim --action-names iam:AttachUserPolicy --resource-arns $P
sim --action-names iam:CreatePolicyVersion iam:SetDefaultPolicyVersion --resource-arns arn:aws:iam::${ACCT}:policy/cerberus-admin-e1
sim --action-names bedrock:InvokeModel --resource-arns arn:aws:bedrock:$R:${ACCT}:inference-profile/x
sim --action-names cloudwatch:PutMetricAlarm --resource-arns arn:aws:cloudwatch:$R:${ACCT}:alarm:other --context-entries $RG
```

Not in the deny list on purpose: a `us-east-1` `lambda:CreateFunction`,
`apigateway:POST` or `logs:CreateLogDelivery` is allowed today by the standing
`cerberus-*` grants (compute, `ApiGatewayLineage`, `HttpApiLogDelivery`), before and
after the paste. The E1 policy adds nothing there.

`simulate-principal-policy` was run before the paste (every E1 line `implicitDeny`,
except `logs:*LogDelivery`, which console-edge grants); the output is in `e1-derivation.md`. A custom-policy run
of each statement, one per call (2,000 character limit), is in the same file.

The paste is also the first test of every (U) in `e1-derivation.md`. If
`make customer-apply` fails with `AccessDenied`, read the action in the message (or
`cloudtrail:LookupEvents`), do not retry with a wildcard, and report it.

Teardown (ADR 0032 Action 10), after `make customer-destroy` and `make customer-check`
print 0. Detach in the root console (Users, `cerberus-admin`, remove
`cerberus-admin-e1`), then delete the policy:

```
aws iam list-attached-user-policies --user-name cerberus-admin   # must not list cerberus-admin-e1
aws iam delete-policy --policy-arn arn:aws:iam::${ACCT}:policy/cerberus-admin-e1   # root, after the detach
```

Then, in one PR, delete `policies/cerberus-admin-e1.json`, `e1-derivation.md`,
`tests/test_e1_policy.py` and the check block in `orchestration/verify.sh` (this
policy is not archived). The detach and `delete-policy` are root actions, because
`cerberus-admin` holds no `iam:DetachUserPolicy` or `iam:DeletePolicy`.

Why some grants are wide:

- `logs:*LogDelivery` (the stage access log) are NOT in this policy: they have no
  resource type, and the standing `HttpApiLogDelivery` statement of
  `cerberus-admin-console-edge` already grants them on `*`. A simulation on
  2026-12-05 showed all five `allowed` for the live user. E1 depends on that
  standing policy: if it is detached or edited, the stage create fails with
  `AccessDenied`.
- `apigateway` GET, POST, PATCH and DELETE on `/apis/*` and `/tags/*`, and
  `TagResource` and `UntagResource` on `/apis/*` (HTTP API tags are written with
  `POST /tags/{arn}`, and `PUT /apis/{id}` is ReimportApi, so `PUT` is not granted): the API ID does not exist before
  the create. The scope is HTTP APIs in `ca-central-1`; domain names, VPC links and
  REST APIs are outside it.
- `execute-api:Invoke` on `*/*/POST/score`: the API ID is generated. Only `POST /score`
  in this account and Region.
- Glue actions on `catalog`: the catalog ARN has no name. The database, table and
  function ARNs stay `kelvora`.
- `lambda:AddPermission` is limited to the principal `apigateway.amazonaws.com`, but
  the policy cannot force the `SourceArn`. `lambda:RemovePermission` is in the
  general Lambda statement, because a remove request carries no principal.

Accepted residual risks (owner, 2026-12-05). Both stay open on purpose:

- `AddPermission` cannot force the `SourceArn`, so another API in the account could
  use a permission on an E1 function. Reason: only the admin can act, the Lambda is
  a stub, and only `cerberus-kelvora-*` functions in `ca-central-1` are reachable.
- `apigateway` POST and PATCH on `/apis/*` could create an open route (no
  authorisation) on an E1 API. Reason: only the admin can act, the Lambda is a stub,
  and the Terraform sets `AWS_IAM` on `POST /score`. A check of the route's
  authorisation type (`aws apigatewayv2 get-routes`) can verify it; `make
  customer-check` does not do that today (it counts leftovers only).

## Changes since 7.3

- **2026-10-02 (7.5):** `cerberus-admin-iam-and-governance` gained
  `ce:GetCostAndUsage`, `ce:GetCostForecast`, `ce:ListCostAllocationTags`
  (in `CostExplorer`) and `tag:GetResources` (new `TagCoverageRead` Sid),
  all read-only, for [docs/cost-security-summary.md](../../docs/cost-security-summary.md).
  The write-side neighbours (`ce:UpdateCostAllocationTagsStatus`,
  `tag:TagResources`) stay denied, confirmed via `iam:simulate-custom-policy`.
  Pushed as a new default policy version from the root console, the
  path described above. Verified live afterwards, when
  `ce:GetCostAndUsage` succeeded where it had returned AccessDenied. A
  standing policy-edit IAM user was considered and rejected (see the
  summary's residual risk 3).
- **2026-10-03 (7.7):** `cerberus-admin-iam-and-governance` gained three
  Amazon Managed Service for Prometheus (AMP) Sids for
  [ADR 0016](../../docs/adr/0016-prometheus-for-eks-spark.md):
  `AmpWorkspaceAccount` (`aps:CreateWorkspace`, `aps:ListWorkspaces`, on
  `*` because neither action supports a resource type), `AmpWorkspaceMgmt`
  (describe/delete, alias, tags, and the retention setting) and `AmpQuery`
  (`QueryMetrics`, `GetSeries`, `GetLabels`, `GetMetricMetadata`). The
  last two are scoped to `workspace/*` in `us-east-1`. Action names were
  checked against AWS's service reference and against the provider source.
  `aws_prometheus_workspace`'s read always calls
  `DescribeLoggingConfiguration`, so that action is included even though
  no logging is configured. `iam:simulate-custom-policy` showed the 15
  intended actions allowed. It also showed `RemoteWrite` (the in-cluster
  agent's IRSA role holds that), the logging/resource-policy/rule-group/
  alert-manager writes, `CreateScraper` and every other region all denied.
  The two new IRSA roles need nothing here: `IamRoleMgmt` already covers
  `cerberus-*` roles with inline policies.
- **2026-10-03 (7.7, second paste):** added `AmpTagOnCreate`
  (`aps:TagResource` on `arn:aws:aps:us-east-1:131715059025:*`).
  The first local apply 403'd: a tagged `CreateWorkspace` (and
  `default_tags` always tags it) also checks `aps:TagResource` against the
  workspaces *collection* ARN. That ARN isn't in the Service Authorization
  Reference, and `iam:simulate-custom-policy` can't evaluate it at all (it
  returns `implicitDeny` even for `"Resource": "*"`), so the live apply is
  the only verification. The console's policy validator also rejects that
  ARN literally (an error, not a warning), so the grant uses the
  region/account wildcard instead. It's `TagResource` only, and the
  workspace is this account's only AMP resource. Nothing was orphaned: the 403 came before any
  workspace existed. `cerberus-ci-apply` got the same grant in
  `terraform/modules/github_oidc`.
- **2026-10-25 (8.10):** `cerberus-admin-orchestration` gained
  `CloudwatchMetricsRead` (`cloudwatch:GetMetricData`,
  `cloudwatch:GetMetricStatistics`, `cloudwatch:ListMetrics`), read-only,
  for the local Grafana's Step Functions panel
  ([ADR 0022](../../docs/adr/0022-live-observability-for-a-recorded-run.md)).
  On `*` because these three actions do not support resource-level
  permissions. Pushed as a new default policy version from the root
  console, the path described above. Verified live afterwards:
  `list-metrics` on `AWS/States` and `get-metric-data` (the Grafana
  panel's call) succeeded where they had returned AccessDenied.
- **2026-10-27 (9.2):** root created two customer-managed policies,
  `cerberus-admin-console-edge` and `cerberus-admin-console-host`, and
  attached both to `cerberus-admin` (now 8 of 10 managed policies). They
  cover the demo console's standing edge and its per-session host
  ([ADR 0024](../../docs/adr/0024-demo-console.md)). Verified live
  afterwards. Reads that had returned AccessDenied now succeed:
  `cloudfront list-distributions`, `cognito-idp list-user-pools`,
  `ec2 describe-managed-prefix-lists` (CloudFront origin-facing),
  `ec2 describe-images`, `ssm get-parameter` (the AL2023 arm64 AMI alias)
  and `lambda get-account-settings`. `iam:simulate-principal-policy` on
  `user/cerberus-admin` matched expectations. `CreateDistribution` and
  `CreateVpcOrigin` are allowed with the `Project` request tag, and
  `CreateDistribution` is denied without it. `TerminateInstances` on an
  untagged instance is denied. `AdminCreateUser` is allowed and
  `AdminSetUserPassword` is denied. `CreatePolicyVersion` is denied on
  `policy/cerberus-admin-console-edge` and allowed on
  `policy/cerberus-ci-apply-console`. `PassRole` of
  `cerberus-console-grafana` to EC2 is allowed, and
  `aps:UpdateWorkspaceConfiguration` on the workspace is allowed. The CI
  role's side is recorded in the plan's outcome section
  ([docs/plans/2026-10-27-console-iam-prerequisites.md](../../docs/plans/2026-10-27-console-iam-prerequisites.md)).
- **2026-11-09 (9.2, standing edge, plan A1 and risk 10):**
  `cerberus-admin-console-edge` gained two statements. `ApiGatewayTags`
  allows `apigateway:GET`, `POST` and `DELETE` on
  `arn:aws:apigateway:us-east-1::/tags/*`: the first local apply of the
  standing edge failed on `CreateApi` with `AccessDenied` on
  `/tags/arn:aws:apigateway:us-east-1::/v2/apis/*`, so creating a tagged
  HTTP API needs it. `HttpApiLogDelivery` allows `logs:CreateLogDelivery`,
  `GetLogDelivery`, `UpdateLogDelivery`, `DeleteLogDelivery` and
  `ListLogDeliveries` on `*` (these actions take no resource ARN), for the
  stage's access log. `iam simulate-principal-policy` showed all five as
  `implicitDeny` before the change. A second apply then failed on
  `CreateStage` with `AccessDenied` on `apigateway:TagResource` for
  `/apis/<id>/stages`, so a third statement, `ApiGatewayStageTags`, allows
  `apigateway:TagResource` and `UntagResource` on
  `arn:aws:apigateway:us-east-1::/apis/*`. Counted size after the change:
  4,730 of 6,144 characters. `cerberus-ci-apply-console` does not get either
  statement: CI changes the API's tags or the stage's log settings only
  when they change ([the standing-edge plan](../../docs/plans/2026-11-02-standing-edge.md)).
- **2026-11-20 (9.7, PR 2, ADR 0026 finding A3):**
  `cloudwatch:DescribeAlarms` on `*` (the action has no resource-level scoping,
  so the alarm-ARN grant in `cerberus-admin-orchestration` never matched it)
  for the owner's read-back of the live alarms. `iam simulate-principal-policy`
  showed `implicitDeny` before the paste. `cerberus-ci-apply` needs nothing: it
  already allows the alarm actions on `cerberus-*` and `DescribeAlarms` on `*`.
  **Moved 2026-11-25:** the grant first sat in `cerberus-admin-console-edge` as
  `AlarmsRead`. The root console refused to save that file ("The policy failed
  legacy parsing"): its `ApiGatewayStageTags` statement uses
  `apigateway:TagResource` and `UntagResource`, which the editor flags as
  invalid actions (lines 195-196, Errors: 2). Instead the action is now in the
  `CloudwatchAccount` statement of `cerberus-admin-orchestration` (3,066 of
  6,144 counted characters); `console-edge` is back to 4,730. The paste is not
  done yet; this line is updated when it is. The `ApiGatewayStageTags` actions
  are an open question: AWS lists tagging under `apigateway:PATCH`, `POST` and
  `PUT`, so the statement needs a corrected grant before `console-edge` can be
  pasted again.
- **2026-11-20 (10.2d, [ADR 0021](../../docs/adr/0021-pipeline-status-and-alerting.md)
  amendment):** `cerberus-admin-iam-and-governance` gains `aps:RemoteWrite` in
  the statement now named `AmpQueryAndStatusWrite` (was `AmpQuery`). It stays
  on `workspace/*` in `us-east-1`; no new ARN line. The pipeline status
  publisher (`observability/status/publish.py --send`) signs its remote-write
  as `cerberus-admin`. Counted size after the change: 4,100 of 6,144
  characters. The paste is pending: push the file as a new default policy
  version from the root console, the path described above, then check
  `aws iam simulate-principal-policy ... --action-names aps:RemoteWrite`
  returns `allowed`. Until then `exercise.sh` preflight warns and the status
  publish fails open. This line is updated when the paste is done.
- **2026-11-21 (10.4b, [ADR 0021](../../docs/adr/0021-pipeline-status-and-alerting.md)
  amendment):** `cerberus-admin-iam-and-governance` gains, in
  `AmpQueryAndStatusWrite`, the AMP rule and Alertmanager actions:
  `aps:CreateRuleGroupsNamespace`, `PutRuleGroupsNamespace`,
  `DescribeRuleGroupsNamespace`, `DeleteRuleGroupsNamespace`,
  `ListRuleGroupsNamespaces`, `CreateAlertManagerDefinition`,
  `PutAlertManagerDefinition`, `DescribeAlertManagerDefinition`,
  `DeleteAlertManagerDefinition`, and the three tag actions
  (`ListTagsForResource`, `TagResource`, `UntagResource`). The statement's
  `Resource` is now a list: the existing `workspace/*` line and
  `arn:aws:aps:us-east-1:*:rulegroupsnamespace/*` (the rule-group actions take
  a `rulegroupsnamespace` ARN; the account part is `*`, so the file gets no new
  account-ID line). Counted size after the change: 4,511 of 6,144 characters.
  The paste is pending. It is needed for the owner's own describe and put of
  rule groups and for the first local `make standing-apply` of 10.4b (CI's
  role cannot widen its own policy, so the owner applies first). One paste of
  this file also carries the 10.2d `aps:RemoteWrite` change above. The steps
  are in [observability/alerts/README.md](../../observability/alerts/README.md#putting-the-rules-live-owner).
  This line is updated when the paste is done.
- **2026-11-25 (17.3a, [ADR 0030](../../docs/adr/0030-launch-day.md) Decision 14):**
  new file `cerberus-admin-launch.json` (ninth slot), counted size 5,081 of
  6,144 characters. The `console-edge` file is not edited. Every action name
  was checked against the Service Authorization JSON for `cloudfront`,
  `cloudfront-keyvaluestore`, `logs`, `s3`, `ssm`, `iam`, `ec2` and
  `freetier`. The paste and the detach after 17.9 are pending; this line is
  updated when they are done.
- **2026-11-26 (17.1, ADR 0030 Decision 15):** `LaunchBuckets` gained
  `s3:PutMetricsConfiguration` and `s3:GetMetricsConfiguration`; counted size
  5,139. Root pasted and attached the policy on 2026-11-26; the
  `simulate-principal-policy` checks printed `allowed`. A pre-paste
  `simulate-custom-policy` check must test one statement only (for example
  `jq -c '{Version, Statement: [.Statement[] | select(.Sid=="LaunchBuckets")]}'`):
  that API refuses a policy longer than 2,000 characters. Detach after 17.9 is
  pending.
- **2026-11-29 (10.4/10.5, [ADR 0021](../../docs/adr/0021-pipeline-status-and-alerting.md)
  amendment of 2026-11-28, step 4):** `cerberus-admin-iam-and-governance` gains
  `aps:ListRules` and `aps:ListAlerts` (both read-only) in
  `AmpQueryAndStatusWrite`. Both are authorised on the workspace ARN, so the
  existing `workspace/*` line covers them; no new `Resource` line, no `*`.
  Why: `cerberus-admin` could not see rule health, so a rule that never
  evaluated (the budget rule) could stay dead unseen. `make alerts-health`
  (`observability/alerts/alerts_health.py`) reads both APIs. Counted size after
  the change: 4,544 of 6,144 characters. The paste is pending: push the file as
  a new default policy version from the root console, then check
  `aws iam simulate-principal-policy ... --action-names aps:ListRules aps:ListAlerts --resource-arns <a workspace ARN>`
  returns `allowed`. The simulate call needs a workspace resource ARN: a
  resource-less simulation reports `implicitDeny`. Until then
  `make alerts-health` stops with "needs the aps:ListRules grant: root paste
  pending". This line is updated when the paste is done.
- **2026-11-30 (console-edge, API Gateway stage tags):** the statement
  `ApiGatewayStageTags` listed `apigateway:TagResource` and
  `apigateway:UntagResource`. These are not IAM actions for API Gateway
  Management V2. The root console refused to save the file ("The policy failed
  legacy parsing", Errors: 2). AWS maps `CreateStage` to `apigateway:POST` and
  `PUT`, `TagResource` to `PATCH`, `POST` and `PUT`, and `UntagResource` to
  `DELETE` and `PATCH`. The role already holds `GET`, `POST`, `PATCH` and
  `DELETE` on `/apis/*` (`ApiGatewayLineage` in
  `cerberus-admin-iam-and-governance`), and `GET`, `POST` and `DELETE` on
  `/tags/*`. Nothing granted `apigateway:PUT`, so the 2026-11-09 denial was most
  likely the missing `PUT`. This root cause is UNPROVEN until a stage apply.
  Change: `ApiGatewayStageTags` is now exactly `["apigateway:PUT"]` on the two
  stage paths `arn:aws:apigateway:us-east-1::/apis/*/stages` and
  `arn:aws:apigateway:us-east-1::/apis/*/stages/*`, and `ApiGatewayTags` gains
  `apigateway:PUT` on `/tags/*`. The stage statement is deliberately NOT on
  `/apis/*`: the AWS table lists `ReimportApi` with `apigateway:DELETE`, `POST`
  and `PUT`, so `PUT` on a whole API path would let this role overwrite an API's
  routes and integrations. No Terraform resource here needs that. Source for the
  verb mapping (read 2026-11-30, the table lists verbs, not paths):
  [Service Authorization Reference, API Gateway Management V2](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonapigatewaymanagementv2.html).
  UNVERIFIED: whether Terraform's stage tag call needs the `/tags/*` PUT, the
  stage PUT, or both (the table lists `TagResource` as `PATCH`, `POST` and
  `PUT` without saying if they are alternatives), and the exact resource paths
  API Gateway evaluates for them; if the stage apply still fails, widen only as
  far as the denial message and the docs prove. Counted size after the change:
  4,770 of 6,144 characters. **The corrected file has NOT been pasted.** Risk if left as is:
  the live statement grants nothing, or at worst `TagResource` and
  `UntagResource` on `/apis/*`, so it is no wider than the file. The file
  differs from the live policy until it is pasted. Owner order:
  1. Run `aws iam simulate-principal-policy` for the `cerberus-admin` user with
     `--action-names apigateway:PUT apigateway:POST apigateway:PATCH apigateway:DELETE` and
     `--resource-arns` set to `arn:aws:apigateway:us-east-1::/apis/abc123/stages`,
     `arn:aws:apigateway:us-east-1::/apis/abc123/stages/$default` and
     `arn:aws:apigateway:us-east-1::/tags/arn%3Aaws%3Aapigateway%3Aus-east-1%3A%3A%2Fapis%2Fabc123%2Fstages%2F%24default`.
     Keep the output.
  2. Paste the new `console-edge` JSON as a new default policy version from the
     root console. Render `<ACCOUNT_ID>` first, as the placeholder section
     above describes.
  3. Run the simulation again.
  4. Run `make standing-plan`, then a `-replace` of the stage as the real test.
     The stage is `module.console_edge.aws_apigatewayv2_stage.default` in
     `terraform/envs/dev-standing` (module call at `main.tf` line 205; resource
     at `terraform/modules/console_edge/main.tf` line 402). `make console-plan`
     is the `dev-console` root and does not hold it. The Makefile has no target
     for `-replace`: run `terraform -chdir=terraform/envs/dev-standing plan
     -replace=module.console_edge.aws_apigatewayv2_stage.default` by hand.
     The plan only plans. The CloudFront origin uses the API id, not the stage,
     so the invoke URL does not change and there is no custom domain; but the
     apply deletes and recreates the `$default` stage, so expect a short 404 or
     5xx gap on the live console while it runs. Do it when nobody is using the
     console.
  5. Apply.
  6. Record the result on this line.

  Rollback: `aws iam set-default-policy-version` back to the previous version.
  The simulation shows the policy side only. It does not show the runtime check
  of API Gateway.

- **2026-12-05 (ADR 0032 action 11):** `cerberus-admin-iam-and-governance` gains
  `servicequotas:GetAWSDefaultServiceQuota`, `ListServiceQuotas` and
  `ListRequestedServiceQuotaChangeHistoryByQuota` in `ServiceQuotas`, and a new
  statement `ServiceQuotasIamIncrease` (`RequestServiceQuotaIncrease` on IAM
  quotas only). Counted size after the change: 4,845 of 6,144 characters. The
  paste is pending; see "Service Quotas (ADR 0032 action 11): root paste". This
  line is updated when the paste is done.
