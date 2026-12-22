# ops_agent_role

The IAM role `cerberus-ops-agent` for the AI operations agents (ADR 0025,
decisions 6 and 7; plan 2026-11-29-agent-eval-sweep-and-wiring, section 4).

- One role and one inline policy. The role costs $0. The model calls it allows
  are billed per token and count against the $20 gross budget (ADR 0025 keeps
  a $2 monthly ceiling, enforced in code).
- One action: `bedrock:InvokeModel` (the Converse API needs it). It applies to
  (a) the one inference profile in us-east-1 and (b) the Haiku 4.5 foundation
  models in the regions the profile routes to, with the condition
  `bedrock:InferenceProfileArn` equal to the profile ARN. No streaming action,
  no `bedrock:*`, no Marketplace action, no wildcard.
- Trust: only the `cerberus-admin` IAM user may assume the role. Sessions last
  at most 1 hour. The existing console roles use no MFA condition, so this role
  uses none. CI never assumes this role.
- `enabled` defaults to false. The inputs `inference_profile_id` and
  `routed_regions` have no defaults. While `enabled = false`, CI's plan and
  apply of `dev-standing` create nothing.
- CI may manage exactly this role name (`github_oidc`, Sid
  `ManageConsoleIamRoles`). CI cannot call `iam:UpdateAssumeRolePolicy`, but it
  could delete and recreate the role with a trust of its choosing.
  Offline checks: `console/tests/test_ops_agent_role.py`.
- Residual risk: CI can create and delete this role and attach policies to it
  (same exposure as the two console roles, ADR 0025 decision 6). The trust
  policy names only `cerberus-admin`.
- The sweep (14.3b-3) takes the profile id as input. It needs no
  `bedrock:GetInferenceProfile` and no `bedrock:ListFoundationModels`.

## UNVERIFIED (read these yourself before you apply)

- The inference profile id suffix (the date and version part).
- The regions the profile routes to. AWS documents that the foundation-model
  statement must cover the requesting Region and all destination Regions in the
  profile (https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html).
  So `routed_regions` must include `us-east-1` (the requesting Region) plus
  every destination Region the console shows for the chosen profile. One call
  was once served from us-east-2, so the list is probably more than one region.
- The token price and whether any credit covers Bedrock.

## Owner runbook

1. Read the values in the Bedrock console (region us-east-1). Open
   Cross-region inference, then the `us.` Claude Haiku 4.5 profile. Copy the
   profile id (it starts with `us.anthropic.claude-haiku-4-5`) and the list of
   regions the profile routes to.
2. Set them in `terraform/envs/dev-standing/main.tf`, module `ops_agent_role`:
   `inference_profile_id = "<PROFILE_ID>"`, `routed_regions = ["<REGION>", ...]`
   and `enabled = true`. The module checks that the id starts with `us.` and
   that the region list is not empty.
3. Run `make standing-plan`. Read the plan. It must show exactly two additions:
   one `aws_iam_role.ops_agent[0]` and one `aws_iam_role_policy.ops_agent[0]`.
   Check the two policy statements and the trust principal. Stop if anything
   else changes.
4. Run `make standing-apply` locally as `cerberus-admin`. (`cerberus-admin`
   already allows IAM on `role/cerberus-*`.) After the PR merges, CI keeps the
   role in line.
5. Confirm the role can Converse on that profile and nothing else:

   ```
   aws sts assume-role --role-arn arn:aws:iam::<ACCOUNT_ID>:role/cerberus-ops-agent \
     --role-session-name ops-check --duration-seconds 3600
   ```

   Export the three returned values as `AWS_ACCESS_KEY_ID`,
   `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`. Then run one allowed call:

   ```
   aws bedrock-runtime converse --region us-east-1 \
     --model-id <PROFILE_ID> \
     --messages '[{"role":"user","content":[{"text":"Say ok."}]}]' \
     --inference-config '{"maxTokens":20,"temperature":0}'
   ```

   Then run one call that must be denied (a direct model call, outside the
   profile):

   ```
   aws bedrock-runtime converse --region us-east-1 \
     --model-id <PROFILE_ID without the us. prefix> \
     --messages '[{"role":"user","content":[{"text":"Say ok."}]}]' \
     --inference-config '{"maxTokens":20}'
   ```

   Expect `AccessDeniedException` on the second call. Each call costs a
   fraction of a cent; both count against the $20 gross budget.
6. Unset the three variables when done. The session ends after 1 hour.
