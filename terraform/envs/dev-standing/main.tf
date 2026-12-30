# ADR 0011 (5.1): the CI-managed half of what used to be one envs/dev root.
# Holds every resource that costs nothing (or a fixed, always-on amount)
# sitting idle: S3, IAM (minus cerberus-spark), Glue, Athena, the ingestion
# Lambda, the orchestration layer (ECR/ECS task defs/Step Functions), and
# the VPC's free core (subnets/IGW/routing, no NAT). GitHub Actions plans
# every PR against this root and applies it on merge to main.
#
# The spin-up/destroy compute layer (VPC's NAT Gateway, EKS, Spark
# Operator, the Spark job's service account, cerberus-spark) lives in the
# sibling envs/dev-compute root instead, with its own state, applied only
# by a human per exercise -- never by CI. See envs/dev-compute/main.tf's
# header and docs/adr/0011-ci-cd-github-actions-oidc.md for the full
# reasoning behind the split.

locals {
  eks_cluster_name = "cerberus-platform-eks"
}

module "s3_medallion" {
  source = "../../modules/s3_medallion"

  account_id = data.aws_caller_identity.current.account_id
}

module "glue_catalog" {
  source = "../../modules/glue_catalog"

  bronze_bucket_name = module.s3_medallion.bucket_names["bronze"]
  gold_bucket_name   = module.s3_medallion.bucket_names["gold"]
}

module "athena" {
  source = "../../modules/athena"

  account_id = data.aws_caller_identity.current.account_id
}

module "vpc" {
  source = "../../modules/vpc"
}

module "iam" {
  source = "../../modules/iam"

  bucket_arns           = module.s3_medallion.bucket_arns
  trusted_principal_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:user/cerberus-admin"

  account_id                = data.aws_caller_identity.current.account_id
  glue_database_name        = module.glue_catalog.database_name
  glue_table_names          = values(module.glue_catalog.table_names)
  glue_partition_table_name = module.glue_catalog.table_names["payments_events"]
  glue_bronze_table_names   = values(module.glue_catalog.bronze_table_names)

  glue_downloads_silver_table_name = module.glue_catalog.download_events_table_name
  glue_downloads_cdn_table_name    = module.glue_catalog.bronze_table_names["bronze_downloads_cdn"]

  athena_workgroup_name     = module.athena.workgroup_name
  athena_dq_workgroup_name  = module.athena.dq_workgroup_name
  athena_results_bucket_arn = module.athena.results_bucket_arn

  eks_cluster_name = local.eks_cluster_name
}

module "lambda_ingestion" {
  source = "../../modules/lambda_ingestion"

  bronze_bucket_name = module.s3_medallion.bucket_names["bronze"]
  execution_role_arn = module.iam.ingestion_lambda_role_arn
}

module "orchestration_runner" {
  source = "../../modules/orchestration_runner"

  account_id         = data.aws_caller_identity.current.account_id
  vpc_id             = module.vpc.vpc_id
  private_subnet_ids = module.vpc.private_subnet_ids

  transform_task_role_arn = module.iam.orchestration_transform_role_arn
  dbt_task_role_arn       = module.iam.orchestration_dbt_role_arn
  task_execution_role_arn = module.iam.orchestration_ecs_execution_role_arn

  silver_bucket_name = module.s3_medallion.bucket_names["silver"]
  cluster_name       = local.eks_cluster_name
}

module "step_functions" {
  source = "../../modules/step_functions"

  account_id = data.aws_caller_identity.current.account_id

  state_machine_role_arn  = module.iam.orchestration_state_machine_role_arn
  state_machine_role_name = module.iam.orchestration_state_machine_role_name

  ingestion_lambda_arn          = module.lambda_ingestion.function_arn
  ecs_cluster_arn               = module.orchestration_runner.cluster_arn
  transform_task_definition_arn = module.orchestration_runner.transform_task_definition_arn
  dbt_task_definition_arn       = module.orchestration_runner.dbt_task_definition_arn
  transform_task_role_arn       = module.iam.orchestration_transform_role_arn
  dbt_task_role_arn             = module.iam.orchestration_dbt_role_arn
  task_execution_role_arn       = module.iam.orchestration_ecs_execution_role_arn

  private_subnet_ids = module.vpc.private_subnet_ids
  security_group_id  = module.orchestration_runner.security_group_id

  athena_workgroup_name     = module.athena.workgroup_name
  athena_database_name      = module.glue_catalog.database_name
  athena_results_bucket_arn = module.athena.results_bucket_arn
  gold_bucket_arn           = module.s3_medallion.bucket_arns["gold"]

  # ADR 0011 (amended 2026-09-01): DISABLED unless a compute exercise is
  # active -- see variables.tf.
  pipeline_active = var.pipeline_active
}

module "observability" {
  source = "../../modules/observability"

  state_machine_arn     = module.step_functions.state_machine_arn
  ingestion_lambda_name = module.lambda_ingestion.function_name
  athena_workgroup_name = module.athena.workgroup_name

  bronze_bucket_name = module.s3_medallion.bucket_names["bronze"]
  bronze_bucket_arn  = module.s3_medallion.bucket_arns["bronze"]
  gold_bucket_name   = module.s3_medallion.bucket_names["gold"]
  gold_bucket_arn    = module.s3_medallion.bucket_arns["gold"]

  # 6.2: alarm delivery, plus the same pipeline-activity gate the schedule
  # uses (ADR 0011 amended 2026-09-01) -- the pipeline-health / freshness
  # alarms are created only while an exercise is active.
  alert_email     = var.alert_email
  pipeline_active = var.pipeline_active

  # 10.4b: the topic policy lets this workspace's Alertmanager publish.
  amp_workspace_arn = module.prometheus_workspace.workspace_arn
}

module "lineage" {
  source = "../../modules/lineage"

  account_id = data.aws_caller_identity.current.account_id

  # 7.5: the collector route is unauthenticated only while an exercise is
  # active (ADR 0013's ingress, narrowed) -- the same switch again.
  pipeline_active = var.pipeline_active
}

module "prometheus_workspace" {
  source = "../../modules/prometheus_workspace"

  # 7.7 (ADR 0016): the AMP workspace the EKS/Spark layer's metrics land
  # in. Standing, zero idle cost -- dev-compute's Prometheus agent and
  # Grafana read its endpoints via terraform_remote_state.
}

module "pipeline_alerts" {
  source = "../../modules/pipeline_alerts"

  # 10.4b (ADR 0021): the pipeline-status alert rules and the Alertmanager
  # definition, loaded into the AMP workspace from observability/alerts/.
  # Standing; AMP bills rule evaluation by samples, no idle fee.
  workspace_id     = module.prometheus_workspace.workspace_id
  alerts_topic_arn = module.observability.alerts_topic_arn

  # The topic policy (module.observability) must exist before AMP checks the
  # SNS receiver.
  depends_on = [module.observability]
}

module "github_oidc" {
  source = "../../modules/github_oidc"

  account_id = data.aws_caller_identity.current.account_id

  tfstate_bucket_arn        = "arn:aws:s3:::cerberus-platform-tfstate-131715059025"
  tfstate_lock_table_arn    = "arn:aws:dynamodb:us-east-1:${data.aws_caller_identity.current.account_id}:table/cerberus-platform-tfstate-lock"
  bucket_arns               = module.s3_medallion.bucket_arns
  athena_results_bucket_arn = module.athena.results_bucket_arn
  lineage_bucket_arn        = module.lineage.bucket_arn
}

module "console_roles" {
  source = "../../modules/console_roles"

  # 9.2 (ADR 0024): the read-only roles for the demo console and the local
  # Grafana. Standing, zero idle cost.
  account_id            = data.aws_caller_identity.current.account_id
  trusted_principal_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:user/cerberus-admin"

  amp_workspace_arn  = module.prometheus_workspace.workspace_arn
  state_machine_arn  = module.step_functions.state_machine_arn
  state_machine_name = module.step_functions.state_machine_name

  # 9.3: the console workgroup, its result prefix and the gold metadata read.
  athena_workgroup_name     = module.athena.console_workgroup_name
  athena_results_bucket_arn = module.athena.results_bucket_arn
  athena_results_prefix     = module.athena.console_results_prefix
  gold_bucket_arn           = module.s3_medallion.bucket_arns["gold"]
  glue_database_name        = module.glue_catalog.database_name
}

module "ops_agent_role" {
  source = "../../modules/ops_agent_role"

  # 14.3b-2 (ADR 0025, decision 6): the Bedrock-only role for the AI
  # operations agents. On: the owner set the profile id and the routed
  # Regions by PR (ADR 0041 D6, option B). Standing, $0 idle. Rollback:
  # `enabled = false` (terraform/modules/ops_agent_role/README.md).
  enabled = true

  account_id            = data.aws_caller_identity.current.account_id
  trusted_principal_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:user/cerberus-admin"

  inference_profile_id = "us.anthropic.claude-haiku-4-5-20251001-v1:0"
  routed_regions       = ["us-east-1", "us-east-2", "us-west-2"]

  # additional_profiles: add the Ergo profile (ADR 0032 amendment 2026-12-07)
  # when the owner has read its id and routed Regions in the Bedrock console.
  # Left unset (default empty): the Haiku-only plan stays unchanged.
}

module "console_edge" {
  source = "../../modules/console_edge"

  # 9.2 (ADR 0024, amended 2026-11-02): the standing edge -- site bucket,
  # CloudFront, Cognito, the HTTP API and the command Lambda. Standing,
  # zero idle cost. Runs as cerberus-console-cli from console_roles.
  account_id = data.aws_caller_identity.current.account_id

  console_cli_role_arn  = module.console_roles.console_cli_role_arn
  console_cli_role_name = module.console_roles.console_cli_role_name
  state_machine_arn     = module.step_functions.state_machine_arn

  # 10.5c: the status view's AMP base URL, from the workspace resource itself.
  amp_query_url = module.prometheus_workspace.prometheus_endpoint

  # 9.7 (ADR 0026): the two console alarms notify the shared alerts topic.
  alarm_topic_arn = module.observability.alerts_topic_arn
}
