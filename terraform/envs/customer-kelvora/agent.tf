# The triage agent role of ADR 0032 Decision 8 (option C2). It copies the
# pattern of modules/ops_agent_role (ADR 0025 Decision 6) but is its own role,
# destroyed with this root, so a teardown leaves no Canada grant behind.
#
# Read-only, with one stated write: PutObject on the Athena results bucket.
# No `*` in any action. NO read on bronze: the agent sees silver, gold and
# aggregates only. Trust: cerberus-admin only, at most 1 hour, no CI trust.
# bedrock:InvokeModel goes to this role and never to the admin user.
#
# Amazon Ergo (ADR 0032 amendment 2) is a second, OFF-by-default model grant on this
# same role. It is added only when var.ergo_inference_profile_id is non-empty, with
# two statements of the Haiku shape (one profile ARN, one foundation-model set tied
# to that profile by a condition). The Haiku statements are not changed. Converse
# maps to the bedrock:InvokeModel IAM action, so no streaming action is granted.

locals {
  # The cerberus-admin user ARN is built from the caller identity, so no
  # account ID is typed in a file. The Terraform here is applied by that user.
  trusted_principal_arn = "arn:${data.aws_partition.current.partition}:iam::${local.account_id}:user/cerberus-admin"

  partition = data.aws_partition.current.partition

  # The profile id is "us." plus the foundation model id, so the two cannot
  # disagree (same rule as ops_agent_role).
  model_id              = trimprefix(var.inference_profile_id, "us.")
  inference_profile_arn = "arn:${local.partition}:bedrock:${var.bedrock_source_region}:${local.account_id}:inference-profile/${var.inference_profile_id}"
  foundation_model_arns = [for r in var.routed_regions : "arn:${local.partition}:bedrock:${r}::foundation-model/${local.model_id}"]

  # Ergo (OFF unless the profile id is set). The profile id us.amazon.ergo-1.0 and
  # the model id amazon.ergo-1.0 are on the AWS model card (V, read 2026-12-14). The
  # foundation-model ARN form copies the Haiku form and is not on that card (U). The
  # routed Regions are a snapshot from the card; the smoke run confirms them, because
  # the owner cannot run get-inference-profile (cerberus-admin has no bedrock permission).
  ergo_enabled               = var.ergo_inference_profile_id != ""
  ergo_model_id              = trimprefix(var.ergo_inference_profile_id, "us.")
  ergo_profile_arn           = "arn:${local.partition}:bedrock:${var.ergo_source_region}:${local.account_id}:inference-profile/${var.ergo_inference_profile_id}"
  ergo_foundation_model_arns = [for r in var.ergo_routed_regions : "arn:${local.partition}:bedrock:${r}::foundation-model/${local.ergo_model_id}"]

  # Region comes from the provider, which is the one literal ca-central-1.
  region = data.aws_region.current.name

  glue_arn_prefix = "arn:${local.partition}:glue:${local.region}:${local.account_id}"
}

data "aws_region" "current" {}

resource "aws_iam_role" "triage_agent" {
  name                 = "cerberus-kelvora-triage-agent"
  max_session_duration = 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { AWS = local.trusted_principal_arn }
        Action    = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy" "triage_agent" {
  name = "cerberus-kelvora-triage-agent-policy"
  role = aws_iam_role.triage_agent.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      {
        Sid    = "AthenaQueryOnKelvoraWorkgroup"
        Effect = "Allow"
        Action = [
          "athena:StartQueryExecution",
          "athena:GetQueryExecution",
          "athena:GetQueryResults",
          "athena:StopQueryExecution",
          "athena:GetWorkGroup",
        ]
        Resource = aws_athena_workgroup.kelvora.arn
      },
      {
        Sid    = "GlueReadKelvora"
        Effect = "Allow"
        Action = [
          "glue:GetDatabase",
          "glue:GetTable",
          "glue:GetTables",
          "glue:GetPartition",
          "glue:GetPartitions",
        ]
        Resource = [
          "${local.glue_arn_prefix}:catalog",
          "${local.glue_arn_prefix}:database/${aws_glue_catalog_database.kelvora.name}",
          "${local.glue_arn_prefix}:table/${aws_glue_catalog_database.kelvora.name}/*",
        ]
      },
      {
        Sid    = "S3ListSilverGoldResults"
        Effect = "Allow"
        Action = ["s3:GetBucketLocation", "s3:ListBucket"]
        Resource = [
          aws_s3_bucket.this["silver"].arn,
          aws_s3_bucket.this["gold"].arn,
        ]
      },
      {
        # The results bucket is listed only under agent/ (Opus security pass
        # 2026-12-05). The agent client sets OutputLocation to s3://<results>/agent/.
        Sid      = "S3ListResultsAgentPrefix"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = [aws_s3_bucket.this["athena_results"].arn]
        Condition = {
          StringLike = { "s3:prefix" = ["agent/*"] }
        }
      },
      {
        # Athena checks the output bucket Region with the caller's credentials. Bucket-level,
        # so no prefix condition. ListBucketMultipartUploads is left out on purpose: it would
        # list in-progress upload keys under all prefixes (dbt and admin results at the root).
        # Add it only if `make triage-tools-check` shows AccessDenied for it.
        Sid      = "S3ResultsBucketMeta"
        Effect   = "Allow"
        Action   = ["s3:GetBucketLocation"]
        Resource = [aws_s3_bucket.this["athena_results"].arn]
      },
      {
        Sid    = "S3ReadSilverGold"
        Effect = "Allow"
        Action = ["s3:GetObject"]
        Resource = [
          "${aws_s3_bucket.this["silver"].arn}/*",
          "${aws_s3_bucket.this["gold"].arn}/*",
        ]
      },
      {
        # The one write: Athena writes its query results here, under agent/ only.
        # Abort/ListParts: multipart upload of large results (from AmazonAthenaFullAccess,
        # 2026-12-07; not marked required; unproven until the live smoke).
        Sid    = "S3ResultsReadWrite"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:AbortMultipartUpload",
          "s3:ListMultipartUploadParts",
        ]
        Resource = [
          "${aws_s3_bucket.this["athena_results"].arn}/agent/*",
        ]
      },
      {
        Sid    = "LogsReadFraudApi"
        Effect = "Allow"
        Action = ["logs:FilterLogEvents", "logs:GetLogEvents", "logs:DescribeLogStreams"]
        Resource = [
          aws_cloudwatch_log_group.fraud_api.arn,
          "${aws_cloudwatch_log_group.fraud_api.arn}:*",
        ]
      },
      {
        Sid      = "InvokeProfile"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.inference_profile_arn
      },
      {
        # A call through the profile is also checked against the foundation
        # model in the Region that serves it. The condition limits this grant
        # to calls made through the one profile: no direct model calls.
        Sid      = "InvokeFoundationModelViaProfile"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.foundation_model_arns
        Condition = {
          StringEquals = { "bedrock:InferenceProfileArn" = local.inference_profile_arn }
        }
      }
      ],
      [for s in [
        {
          Sid      = "InvokeErgoProfile"
          Effect   = "Allow"
          Action   = ["bedrock:InvokeModel"]
          Resource = local.ergo_profile_arn
        },
        {
          # ARN form not on the model card (U, see locals). Only calls via the Ergo profile.
          Sid      = "InvokeErgoFoundationModelViaProfile"
          Effect   = "Allow"
          Action   = ["bedrock:InvokeModel"]
          Resource = local.ergo_foundation_model_arns
          Condition = {
            StringEquals = { "bedrock:InferenceProfileArn" = local.ergo_profile_arn }
          }
        }
      ] : s if local.ergo_enabled]
    )
  })

  lifecycle {
    precondition {
      condition     = !local.ergo_enabled || (var.ergo_source_region != "" && length(var.ergo_routed_regions) > 0)
      error_message = "ergo_inference_profile_id is set, so ergo_source_region and ergo_routed_regions must be set too."
    }
  }
}
