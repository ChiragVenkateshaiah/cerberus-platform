# The IAM role for the AI operations agents (ADR 0025, decision 6; plan
# 2026-11-29-agent-eval-sweep-and-wiring, section 4, 14.3b-2). Standing and $0:
# a role and an inline policy carry no charge, and sts:AssumeRole is free. The
# model calls it allows are billed per token and count against the $20 gross
# budget (ADR 0025, decision 7: a $2 monthly ceiling, enforced in code).
#
# Today the role has one grant: bedrock:InvokeModel (the Converse API needs
# exactly this action) on one inference profile and on the Haiku 4.5 foundation
# models in the regions that profile routes to. No streaming action, no
# bedrock:*, no Marketplace action, no wildcard in any action or resource. Read
# grants (Step Functions, AMP, logs) come with 14.4 and 14.5.
#
# `enabled` is false until the owner sets the profile id and routed regions
# (README). While false, CI's plan and apply create nothing. Trust is set at
# creation: only cerberus-admin may assume the role, for at most 1 hour. CI has
# no iam:UpdateAssumeRolePolicy, so a later trust change needs a local
# cerberus-admin apply. CI never assumes this role.

locals {
  # The inference profile id is "us." plus the foundation model id. The
  # foundation model id is not a second input, so the two cannot disagree.
  model_id = trimprefix(var.inference_profile_id, "us.")

  inference_profile_arn = "arn:aws:bedrock:${var.region}:${var.account_id}:inference-profile/${var.inference_profile_id}"
  foundation_model_arns = [for r in var.routed_regions : "arn:aws:bedrock:${r}::foundation-model/${local.model_id}"]

  # Extra profiles (for example Amazon Ergo, ADR 0032 amendment 2026-12-07).
  # Each one gets the same two statements as the first profile, with its own
  # profile ARN in the resource and in the condition. N starts at 2: the first
  # profile keeps its two Sids. With no extra profile this list is empty and
  # the policy JSON is the same as before.
  extra_profiles = [
    for i, p in var.additional_profiles : {
      n           = i + 2
      profile_arn = "arn:aws:bedrock:${var.region}:${var.account_id}:inference-profile/${p.profile_id}"
      model_arns  = [for r in p.routed_regions : "arn:aws:bedrock:${r}::foundation-model/${trimprefix(p.profile_id, "us.")}"]
    }
  ]

  extra_statements = flatten([
    for p in local.extra_profiles : [
      {
        Sid      = "InvokeProfile${p.n}"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = p.profile_arn
      },
      {
        Sid      = "InvokeFoundationModelViaProfile${p.n}"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = p.model_arns
        Condition = {
          StringEquals = { "bedrock:InferenceProfileArn" = p.profile_arn }
        }
      }
    ]
  ])

  all_profile_ids = concat([var.inference_profile_id], [for p in var.additional_profiles : p.profile_id])
}

resource "aws_iam_role" "ops_agent" {
  count = var.enabled ? 1 : 0

  name                 = "cerberus-ops-agent"
  max_session_duration = 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { AWS = var.trusted_principal_arn }
        Action    = "sts:AssumeRole"
      }
    ]
  })

  tags = {
    Project   = "cerberus-platform"
    Phase     = "14"
    Component = "ops-agent"
  }

  lifecycle {
    precondition {
      condition     = startswith(var.inference_profile_id, "us.") && length(var.routed_regions) > 0
      error_message = "enabled = true needs inference_profile_id (starting with us.) and at least one routed region."
    }

    precondition {
      condition     = length(local.all_profile_ids) == length(distinct(local.all_profile_ids))
      error_message = "additional_profiles must not repeat a profile id or the inference_profile_id."
    }
  }
}

resource "aws_iam_role_policy" "ops_agent" {
  count = var.enabled ? 1 : 0

  name = "cerberus-ops-agent-policy"
  role = aws_iam_role.ops_agent[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      {
        Sid      = "InvokeProfile"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.inference_profile_arn
      },
      {
        # A call through the profile is also checked against the foundation
        # model in the region that serves it. The condition limits this grant
        # to calls made through the one profile: no direct model calls.
        Sid      = "InvokeFoundationModelViaProfile"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.foundation_model_arns
        Condition = {
          StringEquals = { "bedrock:InferenceProfileArn" = local.inference_profile_arn }
        }
      }
    ], local.extra_statements)
  })
}
