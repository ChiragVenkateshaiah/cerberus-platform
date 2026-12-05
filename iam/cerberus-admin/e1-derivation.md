# cerberus-admin-e1: how the action list was derived

Task 18.5 PR2, [ADR 0032](../../docs/adr/0032-e1-rtr-participant-readiness.md)
(Decision 5, "IAM answers (2026-12-03)", Actions 10 and 11). This file is the audit
trail for `policies/cerberus-admin-e1.json`. It is temporary: remove it with the
policy at teardown (Action 10). Account IDs are `<ACCOUNT_ID>` everywhere.

## Method

1. Plan. A copy of `terraform/envs/customer-kelvora` with the empty `backend "s3" {}`
   block removed (so no S3 state and no DynamoDB lock is touched) was initialised
   with `terraform init -backend=false` and planned against local empty state with
   `-lock=false -refresh=false`. The four variables took placeholders that satisfy
   the validations: profile `us.anthropic.claude-haiku-4-5-20251001-v1:0`, source
   `ca-central-1`, routed `us-east-1 us-east-2 us-west-2 ca-central-1`, and an
   address in the reserved `example.com` domain. The data sources need only
   `sts:GetCallerIdentity`, which has no IAM action to grant. Provider: `aws`
   5.100.0 (lock file). The repository copy of the root was not changed.
2. Resource types, from `terraform show -json` and `jq`: 19 types, 41 resources, all
   `create`. Counts are in the table below.
3. Mapping. Every IAM action name in the policy was checked to exist in the Service
   Authorization Reference JSON (`servicereference.us-east-1.amazonaws.com`, fetched
   2026-12-05). Every resource ARN was checked against the ARN formats of that
   reference for the action's resource types. Result: 0 unknown action names. A
   statement lists several resource types, so a few action and ARN pairs do not
   match (for example `athena:GetDatabase` on a workgroup ARN). IAM ignores those
   pairs; they are not errors.
4. Which provider call each resource makes. The Go source of provider 5.100.0 was
   not read here. The S3 list copies the 17.3a launch policy, which was proven
   against real `terraform plan` runs. The other rows come from the documented API
   behaviour of each resource and are marked (U) in the last column: the first
   `make customer-apply` is the real test.

## Resource types and actions

Each row: what Terraform does, the IAM actions, the ARN shape in the policy.

| Terraform type (count) | API calls (create, read, update, delete) | IAM actions (Sid) | Resource shape | Basis |
|---|---|---|---|---|
| `aws_s3_bucket` (4) | CreateBucket, HeadBucket, then these reads (GetBucketAcl, CORS, Website, Versioning, Accelerate, RequestPayment, Logging, Lifecycle, Replication, Encryption, ObjectLock, Tagging, Policy, Location), PutBucketTagging, DeleteBucket; `force_destroy`: ListBucketVersions, DeleteObject, DeleteObjectVersion | `s3:CreateBucket` (E1S3CreateBucket); `s3:ListBucket`, `GetBucket*`, `GetLifecycleConfiguration`, `GetEncryptionConfiguration`, `GetAccelerateConfiguration`, `GetReplicationConfiguration`, `PutBucketTagging`, `DeleteBucket`, `ListBucketVersions` (E1S3Buckets) | `arn:aws:s3:::cerberus-kelvora-*-<ACCOUNT_ID>`; objects `/*` | launch policy precedent; `force_destroy` calls (U) |
| `aws_s3_bucket_versioning` (4) | PutBucketVersioning, GetBucketVersioning | `s3:PutBucketVersioning`, `s3:GetBucketVersioning` | bucket | precedent |
| `aws_s3_bucket_server_side_encryption_configuration` (4) | PutEncryptionConfiguration, GetEncryptionConfiguration; delete also uses the Put action | `s3:PutEncryptionConfiguration`, `s3:GetEncryptionConfiguration` | bucket | precedent |
| `aws_s3_bucket_public_access_block` (4) | PutPublicAccessBlock, GetPublicAccessBlock; delete uses the Put action | `s3:PutBucketPublicAccessBlock`, `s3:GetBucketPublicAccessBlock` | bucket | precedent |
| `aws_s3_bucket_ownership_controls` (4) | PutBucketOwnershipControls, GetBucketOwnershipControls; delete uses the Put action | `s3:PutBucketOwnershipControls`, `s3:GetBucketOwnershipControls` | bucket | precedent |
| `aws_s3_bucket_lifecycle_configuration` (4) | PutLifecycleConfiguration, GetLifecycleConfiguration; delete uses the Put action | `s3:PutLifecycleConfiguration`, `s3:GetLifecycleConfiguration` | bucket | precedent |
| data plane (18.6 to 18.9) | object put and get, Athena result writes, dbt table files | `s3:GetObject`, `GetObjectVersion`, `PutObject`, `DeleteObject`, `DeleteObjectVersion`, `AbortMultipartUpload`, `ListMultipartUploadParts`, `ListBucketMultipartUploads` | `arn:aws:s3:::cerberus-kelvora-*-<ACCOUNT_ID>/*` | S3 API docs (U) |
| `aws_glue_catalog_database` (1) | CreateDatabase (with tags), GetDatabase, GetTags, UpdateDatabase, DeleteDatabase | `glue:CreateDatabase`, `GetDatabase`, `GetTags`, `TagResource`, `UntagResource`, `UpdateDatabase`, `DeleteDatabase` (E1Glue) | `catalog`, `database/kelvora`, `table/kelvora/*`, `userDefinedFunction/kelvora/*` | (U) |
| Glue DML for dbt (18.6 to 18.9) | Athena DDL and dbt call table and partition APIs with the caller's credentials | `glue:CreateTable`, `GetTable`, `GetTables`, `UpdateTable`, `DeleteTable`, `BatchDeleteTable`, `GetPartition(s)`, `GetPartitionIndexes`, `BatchUpdatePartition`, `GetDatabases`, `GetTableVersions`, `DeleteTableVersion` (added 2026-12-05: dbt-athena may list schemas and Iceberg MERGE uses table versions; all three support the catalog and database ARNs of the reference, so no `*`), `BatchGetPartition`, `CreatePartition`, `BatchCreatePartition`, `UpdatePartition`, `DeletePartition`, `BatchDeletePartition`, `GetUserDefinedFunctions` | as above | (U) |
| `aws_athena_workgroup` (1) | CreateWorkGroup (with tags), GetWorkGroup, ListTagsForResource, UpdateWorkGroup, DeleteWorkGroup (`force_destroy` sets RecursiveDeleteOption) | `athena:CreateWorkGroup`, `GetWorkGroup`, `UpdateWorkGroup`, `DeleteWorkGroup`, `TagResource`, `UntagResource`, `ListTagsForResource` (E1Athena) | `workgroup/cerberus_kelvora` | (U) whether a recursive delete needs more than `DeleteWorkGroup` |
| Athena DML (18.6 to 18.9) | StartQueryExecution, GetQueryExecution, GetQueryResults, StopQueryExecution, ListQueryExecutions, BatchGetQueryExecution, catalog reads | `athena:StartQueryExecution` ... `athena:GetDataCatalog` | `workgroup/cerberus_kelvora`, `datacatalog/AwsDataCatalog` | (U) which catalog reads dbt-athena makes. `GetQueryResultsStream` was dropped for size (owner decision 2026-12-05) (U): dbt-athena is assumed to read results with `GetQueryResults`. If the first run shows AccessDenied, the fix is a reviewed re-paste. |
| `aws_lambda_function` (1) | CreateFunction, GetFunction, GetFunctionCodeSigningConfig, ListVersionsByFunction, GetRuntimeManagementConfig, ListTags, UpdateFunctionConfiguration, UpdateFunctionCode, TagResource, UntagResource, DeleteFunction | `lambda:CreateFunction` (E1LambdaCreate); the others in E1Lambda; `lambda:GetFunctionConfiguration`, `lambda:GetPolicy`, `lambda:InvokeFunction` for 18.6 to 18.9 | `function:cerberus-kelvora-*` | (U) which of the read calls 5.100.0 makes |
| `aws_lambda_permission` (1) | AddPermission, GetPolicy, RemovePermission | `lambda:AddPermission` (E1LambdaPermissionApiGateway, pinned to the principal); `lambda:RemovePermission` (in E1Lambda: a remove request has no principal) | same function ARN | (U) |
| `aws_iam_role` (2), `aws_iam_role_policy` (2) | CreateRole, GetRole, PutRolePolicy, GetRolePolicy, ListRolePolicies, ListAttachedRolePolicies, ListInstanceProfilesForRole, DeleteRolePolicy, DeleteRole; TagRole; PassRole to Lambda at CreateFunction | `IamRoleMgmt`, `IamPassRole` and `Sts` already cover `role/cerberus-*`. New (owner answer 2026-12-05, E1RoleTags): `iam:UntagRole`, `iam:ListRoleTags` on `role/cerberus-kelvora-*` (the reference lists both, resource type `role`) | `arn:aws:iam::<ACCOUNT_ID>:role/cerberus-kelvora-*` (global, no Region) | read from `iam-and-governance.json` |
| `aws_apigatewayv2_api` (1), `_integration` (1), `_route` (1), `_stage` (1) | POST `/apis`, GET `/apis/{id}`, PATCH, DELETE; POST/GET/PATCH/DELETE for `integrations`, `routes`, `stages` under `/apis/{id}`; tags through `/tags/{arn}` | `apigateway:GET`, `POST`, `PATCH`, `DELETE` (E1ApiGatewayHttpApis); `apigateway:TagResource`, `apigateway:UntagResource` on `/apis/*` (E1ApiGatewayTags). `PUT` is not granted: HTTP API tags use `POST /tags/{arn}` and `PUT /apis/{id}` is ReimportApi | `arn:aws:apigateway:ca-central-1::/apis`, `/apis/*`, `/tags/*` | ARN formats verified. `TagResource` and `UntagResource` are NOT in the reference (legacy names, 9.2 record: the first standing-edge apply failed on CreateStage without them) (U); the root console editor once refused them |
| stage access log delivery | CreateLogDelivery, GetLogDelivery, UpdateLogDelivery, DeleteLogDelivery, ListLogDeliveries | NOT in this policy: the standing `HttpApiLogDelivery` (console-edge) grants all five on `*`; `PutResourcePolicy` and `DescribeResourcePolicies` are in `LogsAccount` | n/a | live simulation 2026-12-05: 5 of 5 `allowed` for the user (U: the full set an HTTP API needs) |
| `aws_cloudwatch_log_group` (2) | CreateLogGroup (with tags), DescribeLogGroups, ListTagsForResource (or ListTagsLogGroup), PutRetentionPolicy, TagResource, DeleteLogGroup | `logs:CreateLogGroup`, `DeleteLogGroup`, `PutRetentionPolicy`, `DeleteRetentionPolicy`, `TagResource`, `UntagResource`, `ListTagsForResource`, `TagLogGroup`, `ListTagsLogGroup` (E1LogGroups); `logs:DescribeLogGroups` is already in `LogsAccount` | `log-group:/aws/lambda/cerberus-kelvora-*` and `:*` | (U) which tag-list call 5.100.0 uses, so both are listed |
| log reads (18.9) | `FilterLogEvents`, `GetLogEvents`, `DescribeLogStreams` | in E1LogGroups | same | reference |
| `aws_cloudwatch_metric_alarm` (2) | PutMetricAlarm (with tags), DescribeAlarms, ListTagsForResource, TagResource, DeleteAlarms | `cloudwatch:PutMetricAlarm`, `DeleteAlarms`, `TagResource`, `UntagResource`, `ListTagsForResource` (E1Alarms); `DescribeAlarms` and the metric reads are already in `CloudwatchAccount` and `CloudwatchMetricsRead` | `alarm:cerberus-kelvora-*` | (U) |
| `aws_budgets_budget` (1) | CreateBudget (with tags), DescribeBudget, DescribeNotificationsForBudget, DescribeSubscribersForNotification, ListTagsForResource, DeleteBudget | `ViewBudget`, `ModifyBudget` and `ListTagsForResource` already exist in `Budgets` on `budget/*`. New here: `budgets:TagResource`, `budgets:UntagResource` (E1BudgetTags) | `arn:aws:budgets::<ACCOUNT_ID>:budget/cerberus-kelvora-e1` (global service, no Region) | (U) whether CreateBudget with tags needs `TagResource` |
| `/score` call (18.8) | SigV4 request to the HTTP API | `execute-api:Invoke` (E1ExecuteApiScore) | `arn:aws:execute-api:ca-central-1:<ACCOUNT_ID>:*/*/POST/score` | reference ARN format |

Resource counts from the plan (41): 4 buckets and 4 each of versioning, encryption,
public access block, ownership controls and lifecycle (24); 2 log groups; 2 alarms;
2 roles; 2 role policies; 1 each of Glue database, Athena workgroup, Lambda
function, Lambda permission, API, integration, route, stage and budget (9).
Tagging read (`tag:GetResources`) is already in `TagCoverageRead`.

## Conditions

| Condition | Where | Why |
|---|---|---|
| `aws:RequestedRegion` = `ca-central-1` | every statement except E1ExecuteApiScore, E1BudgetTags and E1RoleTags (global services, or an ARN with the Region) | Owner answer. S3 needs it most: its ARNs hold no Region. |
| `s3:LocationConstraint` = `ca-central-1` | E1S3CreateBucket only | Owner answer. The reference lists the key (`s3:locationconstraint`) for CreateBucket. |
| `aws:RequestTag/engagement` = `e1` | E1LambdaCreate only | The reference supports it for CreateFunction, and `default_tags` send the tag on the create call (U). It is the one create that starts code, so it got the tag condition. It is a create-time guard, not an invariant: `lambda:UntagResource` is not conditioned, so the tag can be removed later. |
| `aws:ResourceAccount` = `<ACCOUNT_ID>` | E1S3Buckets | Opus security pass 2026-12-05. Closes bucket-name squatting at the IAM layer: a bucket with an E1 name that another account owns is not reachable. |
| `lambda:Principal` = `apigateway.amazonaws.com` | E1LambdaPermissionApiGateway (`AddPermission` only) | Limits `AddPermission` to the one principal the Terraform needs. `RemovePermission` has no principal in its request, so it sits in E1Lambda. |

Where tag conditions are NOT used, and why. Resource tags (`aws:ResourceTag/...`) are
not listed by the reference for S3, Glue, Athena, Lambda, Logs, CloudWatch alarms or
the API Gateway verbs used here, so name scoping is the only fence. Request tags are
listed for the creates of buckets, Glue databases, Athena workgroups and log groups
but they are not used: S3 `CreateBucket` in provider 5.100.0 sends no tags (tags go in
a second `PutBucketTagging`) (U), and the policy had to fit 6,144 counted characters.
Dropping the Glue, Athena and log-group tag statements saved about 800. Name scoping
still pins those three to E1 names. `PutMetricAlarm` is both create and update, and an
update sends no tags, so a tag condition would block updates.

## Dependencies on standing policies (policies in the union)

`LogsAccount` (`PutResourcePolicy`, `DescribeResourcePolicies`, `DescribeLogGroups`,
`GetLogEvents` on `*`), `S3Account` (`ListAllMyBuckets`), `GlueAccount`
(`GetDatabases`), `AthenaAccount` (`ListWorkGroups`), `CloudwatchAccount`
(`DescribeAlarms`), `CloudwatchMetricsRead`, `Budgets`, `TagCoverageRead`,
`IamRoleMgmt`, `IamPassRole`, `Sts`. E1 DEPENDS on `HttpApiLogDelivery` in the standing
console-edge policy: it grants the five `logs:*LogDelivery` actions on `*` (they have
no resource type), and the E1 policy no longer holds them (cut in the security
review). If console-edge is detached or edited, the stage create fails.

Also, the Terraform state backend (`us-east-1` state bucket and lock table) is already
covered by the storage policy (`cerberus-platform-tfstate-*`, lock table).

## Unverified (U)

- Which exact S3 reads and `force_destroy` calls provider 5.100.0 makes for a bucket
  (for example a newer read such as `GetBucketAbac`, or `s3:GetBucketNotification`).
- Whether `/tags/*` (POST) is enough for tags at API creation, and whether the five
  `logs:*LogDelivery` actions (standing policy) are the full set for an HTTP API
  access log.
- `apigateway:TagResource` and `UntagResource` are not in the Service Authorization
  Reference, and the root console editor refused them once ("legacy parsing",
  2026-11-25). The README has a pre-paste check; fallback is a Terraform change so
  the stage carries no tags, decided before the paste.
- Whether `athena:DeleteWorkGroup` alone is enough for a recursive delete.
- `s3:LocationConstraint` and the other condition key names are lower-case in the
  reference; IAM matches keys without case.
- `execute-api:Invoke` and `aws:RequestedRegion`: no Region condition is set on it.
- Whether `CreateBudget` with tags needs `budgets:TagResource`.

How the owner finds out: the first `make customer-apply` that fails prints
`AccessDenied` with the action name (it is a plan-and-apply run, so a failure leaves
a partly built state; run `make customer-plan` again after a fix). CloudTrail
(`cloudtrail:LookupEvents` is already granted) shows the denied event name for any
call whose error message omits it. Report the action, and add it to the policy in a
reviewed change; never widen to a wildcard.

## Read-only simulation

Date 2026-12-05 (re-run after the security review), profile `cerberus-admin`, before
the paste. Account IDs replaced.

### Before: `simulate-principal-policy` on the user

```
## E1 battery (expected after: allowed)
s3 create bucket	implicitDeny=1
    implicitDeny: CreateBucket
s3 bucket level	implicitDeny=12
s3 objects	implicitDeny=5
    implicitDeny: GetObject, PutObject, DeleteObject, DeleteObjectVersion, AbortMultipartUpload
glue db level	implicitDeny=5
    implicitDeny: CreateDatabase@${ResourceType}/${ResourcePath}, GetDatabase@${ResourceType}/${ResourcePath}, DeleteDatabase@${ResourceType}/${ResourcePath}, TagResource@${ResourceType}/${ResourcePath}, GetTags@${ResourceType}/${ResourcePath}
glue table	implicitDeny=5
    implicitDeny: CreateTable, GetTable, UpdateTable, DeleteTable, BatchCreatePartition
athena workgroup	implicitDeny=7
athena catalog	implicitDeny=3
    implicitDeny: GetDatabase, GetTableMetadata, ListTableMetadata
lambda create (tag)	implicitDeny=1
    implicitDeny: CreateFunction
lambda fn	implicitDeny=8
lambda permission apigw	implicitDeny=1
    implicitDeny: AddPermission
apigw tags	implicitDeny=2
    implicitDeny: TagResource, UntagResource
iam role tags	implicitDeny=2
    implicitDeny: UntagRole, ListRoleTags
apigw	implicitDeny=4
    implicitDeny: GET@${ApiGatewayResourcePath}, POST@${ApiGatewayResourcePath}, PATCH@${ApiGatewayResourcePath}, DELETE@${ApiGatewayResourcePath}
execute-api	implicitDeny=1
    implicitDeny: Invoke
logs group	implicitDeny=6
    implicitDeny: CreateLogGroup@.+, DeleteLogGroup@.+, PutRetentionPolicy@.+, TagResource@.+, ListTagsForResource@.+, FilterLogEvents@.+
logs delivery	allowed=5
alarm	implicitDeny=3
    implicitDeny: PutMetricAlarm, DeleteAlarms, TagResource
budget tags	implicitDeny=2
    implicitDeny: TagResource, UntagResource
## deny battery (expected after: implicitDeny)
iam role tags other role	implicitDeny=2
    implicitDeny: UntagRole, ListRoleTags
s3 action, us-east-1 region	implicitDeny=1
    implicitDeny: PutObject
s3 other bucket	implicitDeny=2
    implicitDeny: CreateBucket@${BucketName}/${KeyName}, PutObject@${BucketName}/${KeyName}
s3 e1 name, no account suffix	implicitDeny=2
    implicitDeny: PutObject@${BucketName}/${KeyName}, DeleteBucket@${BucketName}/${KeyName}
s3 create bucket, wrong location	implicitDeny=1
    implicitDeny: CreateBucket
s3 put bucket policy	implicitDeny=1
    implicitDeny: PutBucketPolicy
us-east-1 glue	implicitDeny=2
    implicitDeny: CreateTable@${ResourceType}/${ResourcePath}, DeleteDatabase@${ResourceType}/${ResourcePath}
us-east-1 lambda	allowed=1; implicitDeny=1
    implicitDeny: InvokeFunction
us-east-1 apigw	allowed=1
us-east-1 logs delivery	allowed=1
us-east-1 athena	implicitDeny=1
    implicitDeny: StartQueryExecution
lambda create without tag	implicitDeny=1
    implicitDeny: CreateFunction
lambda other name	implicitDeny=1
    implicitDeny: UpdateFunctionCode
lambda permission other principal	implicitDeny=1
    implicitDeny: AddPermission
athena other workgroup	implicitDeny=1
    implicitDeny: StartQueryExecution
glue other db	implicitDeny=1
    implicitDeny: CreateTable
iam any	implicitDeny=3
    implicitDeny: CreateUser, CreateAccessKey, PutUserPolicy
iam attach user policy on self	implicitDeny=1
    implicitDeny: AttachUserPolicy
iam change e1 policy	implicitDeny=3
    implicitDeny: CreatePolicyVersion, SetDefaultPolicyVersion, DeletePolicy
bedrock	implicitDeny=2
    implicitDeny: InvokeModel, GetInferenceProfile
logs other group	implicitDeny=1
    implicitDeny: CreateLogGroup
alarm other name	implicitDeny=1
    implicitDeny: PutMetricAlarm
budget other	implicitDeny=1
    implicitDeny: TagResource
```

Reading: every E1 item is `implicitDeny` before the paste. In the deny battery,
`lambda:CreateFunction` on a `us-east-1` function and `apigateway:POST` on
`us-east-1` `/apis` are `allowed` today (the first with a us-east-1 name that the
standing `cerberus-*` Lambda grant covers): standing grants, not E1 grants.

### Per statement: `simulate-custom-policy` on the rendered JSON

One statement per call (limit 2,000 characters; the largest is 1,158 rendered). Each
statement allows only its own part of the battery, and every deny case is
`implicitDeny`.

```
E1S3CreateBucket	chars=290
  [ALLOW] s3 create bucket	allowed=1
  [ALLOW] s3 bucket level	implicitDeny=12
  [ALLOW] s3 objects	implicitDeny=5
  [DENY ] s3 action, us-east-1 region	implicitDeny=1
  [DENY ] s3 other bucket	implicitDeny=2
  [DENY ] s3 e1 name, no account suffix	implicitDeny=2
  [DENY ] s3 create bucket, wrong location	implicitDeny=1
  [DENY ] s3 put bucket policy	implicitDeny=1
E1S3Buckets	chars=1158
  [ALLOW] s3 create bucket	implicitDeny=1
  [ALLOW] s3 bucket level	allowed=12
  [ALLOW] s3 objects	allowed=5
  [DENY ] s3 action, us-east-1 region	implicitDeny=1
  [DENY ] s3 other bucket	implicitDeny=2
  [DENY ] s3 e1 name, no account suffix	implicitDeny=2
  [DENY ] s3 create bucket, wrong location	implicitDeny=1
  [DENY ] s3 put bucket policy	implicitDeny=1
E1Glue	chars=970
  [ALLOW] glue db level	allowed=5
  [ALLOW] glue table	allowed=5
  [DENY ] us-east-1 glue	implicitDeny=2
  [DENY ] glue other db	implicitDeny=1
E1Athena	chars=831
  [ALLOW] athena workgroup	allowed=7
  [ALLOW] athena catalog	allowed=3
  [DENY ] us-east-1 athena	implicitDeny=1
  [DENY ] athena other workgroup	implicitDeny=1
E1LambdaCreate	chars=312
  [ALLOW] lambda create (tag)	allowed=1
  [ALLOW] lambda fn	implicitDeny=8
  [ALLOW] lambda permission apigw	implicitDeny=1
  [DENY ] us-east-1 lambda	implicitDeny=2
  [DENY ] lambda create without tag	implicitDeny=1
  [DENY ] lambda other name	implicitDeny=1
  [DENY ] lambda permission other principal	implicitDeny=1
E1Lambda	chars=643
  [ALLOW] lambda create (tag)	implicitDeny=1
  [ALLOW] lambda fn	allowed=8
  [ALLOW] lambda permission apigw	implicitDeny=1
  [DENY ] us-east-1 lambda	implicitDeny=2
  [DENY ] lambda create without tag	implicitDeny=1
  [DENY ] lambda other name	implicitDeny=1
  [DENY ] lambda permission other principal	implicitDeny=1
E1LambdaPermissionApiGateway	chars=338
  [ALLOW] lambda create (tag)	implicitDeny=1
  [ALLOW] lambda fn	implicitDeny=8
  [ALLOW] lambda permission apigw	allowed=1
  [DENY ] us-east-1 lambda	implicitDeny=2
  [DENY ] lambda create without tag	implicitDeny=1
  [DENY ] lambda other name	implicitDeny=1
  [DENY ] lambda permission other principal	implicitDeny=1
E1ApiGatewayHttpApis	chars=398
  [ALLOW] apigw tags	implicitDeny=2
  [ALLOW] apigw	allowed=4
  [DENY ] us-east-1 apigw	implicitDeny=1
E1ApiGatewayTags	chars=282
  [ALLOW] apigw tags	allowed=2
  [ALLOW] apigw	implicitDeny=4
  [DENY ] us-east-1 apigw	implicitDeny=1
E1ExecuteApiScore	chars=197
  [ALLOW] execute-api	allowed=1
E1LogGroups	chars=639
  [ALLOW] logs group	allowed=6
  [ALLOW] logs delivery	implicitDeny=5
  [DENY ] us-east-1 logs delivery	implicitDeny=1
  [DENY ] logs other group	implicitDeny=1
E1RoleTags	chars=196
  [ALLOW] iam role tags	allowed=2
  [DENY ] iam role tags other role	implicitDeny=2
  [DENY ] iam any	implicitDeny=3
  [DENY ] iam attach user policy on self	implicitDeny=1
  [DENY ] iam change e1 policy	implicitDeny=3
E1Alarms	chars=393
  [ALLOW] alarm	allowed=3
  [DENY ] alarm other name	implicitDeny=1
E1BudgetTags	chars=216
  [ALLOW] budget tags	allowed=2
  [DENY ] budget other	implicitDeny=1
```

### After

The after run is the owner's, once the policy is pasted and attached. The commands
and expected results are in `README.md` ("E1 policy").

## Security review (Sonnet) and the Opus questions

Size after the review: 6,064 of 6,144 counted characters (80 spare). After the Opus pass (`aws:ResourceAccount` on E1S3Buckets): 6,140 (4 spare) after adding three Glue actions and dropping `athena:GetQueryResultsStream`. `athena:ListWorkGroups` was not added: the standing `AthenaAccount` grant covers it (it has no resource type, so it would need `*`).

Settled by the Sonnet review:

- Q1 (Lambda runs as a stronger role). E1 adds nothing: `IamRoleMgmt`, `Sts` and
  `IamPassRole` on `role/cerberus-*` already exist, and the `engagement` tag is not a
  control. E1 adds only `iam:UntagRole` and `iam:ListRoleTags` on
  `role/cerberus-kelvora-*` (owner answer).
- Q3 (roles). Same answer: E1 reuses the existing role grants.
- Q4 (Athena and Glue cross-write). The admin already holds grants on the platform
  buckets (storage policy), so E1 opens no new path.
- Q6 (log delivery). The five actions are not in this policy. `PutResourcePolicy`
  on `*` is an existing grant (`LogsAccount`); E1 does not change it.
- Q7 (public access block and ownership controls). Only on E1 buckets, no
  `PutBucketPolicy`; accepted.
- Q8 (agent no-bronze rule). The rule applies to the agent's own sessions only: the
  admin can read bronze. State this in the ADR 0032 evidence.

Accepted by the owner on 2026-12-05 as residual risks:

- Q2 `lambda:AddPermission` cannot force a `SourceArn`.
- Q5 `apigateway` POST and PATCH on `/apis/*` could create an open route.
  Reason for both: only the admin can act, the Lambda is a stub, only
  `cerberus-kelvora-*` functions in `ca-central-1` are reachable, the Terraform sets
  `AWS_IAM`, and a check of the route's authorisation type can verify it.

Questions that remain for the Opus pass:

1. Is the dependency on the standing console-edge `HttpApiLogDelivery` and on
   `LogsAccount` (`PutResourcePolicy` on `*`) acceptable for a policy that is meant to
   be self-contained and removed at teardown?
2. `apigateway:TagResource` and `UntagResource` on `/apis/*` are not in the
   reference. Is the pre-paste check and the Terraform fallback enough, or should the
   stage carry no tags from the start?
3. With `s3:PutBucketPublicAccessBlock` and `PutBucketOwnershipControls` on a
   pattern (`cerberus-kelvora-*-<ACCOUNT_ID>`), can a bucket of that pattern be
   created by anyone else and then managed by the admin? (Only the admin has the
   `CreateBucket` grant here, so it should not.)
4. Is the `CreateFunction` tag condition worth keeping, given that the tag is not a
   control and a wrong tag blocks a create (U)?

## Opus security pass (2026-12-05): conclusions

Result: CHANGES, no BLOCK.

- No new escalation path. The admin ceiling is already account-admin through
  `IamRoleMgmt` plus `Sts`; E1 adds nothing to it.
- Keep the `apigateway:TagResource` and `UntagResource` names (E1ApiGatewayTags).
  console-edge carries the same names and is live. See the README pre-paste step.
- No Terraform change for the policy.
- The four Regions (`us-east-1`, `us-east-2`, `us-west-2`, `ca-central-1`) are
  granted to the agent as one set: the inference Region cannot be pinned.
- Applied from the pass: `aws:ResourceAccount` on E1S3Buckets; the standing Sids
  listed in "Dependencies on standing policies" are frozen by a test
  (`test_standing_sids_that_e1_depends_on_are_still_present`).
