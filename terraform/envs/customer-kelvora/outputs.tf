# No secrets here. The bucket names hold the account ID, so a README or a log
# must not paste them.

output "bucket_names" {
  description = "Bucket names by layer (bronze, silver, gold, athena_results)."
  value       = { for k, b in aws_s3_bucket.this : k => b.bucket }
}

output "glue_database" {
  description = "The Glue database name."
  value       = aws_glue_catalog_database.kelvora.name
}

output "athena_workgroup" {
  description = "The Athena workgroup name."
  value       = aws_athena_workgroup.kelvora.name
}

output "fraud_api_endpoint" {
  description = "Invoke URL of the HTTP API (POST /score, SigV4)."
  value       = aws_apigatewayv2_api.fraud.api_endpoint
}

output "fraud_api_function_name" {
  description = "The Lambda function name."
  value       = aws_lambda_function.fraud_api.function_name
}

output "triage_agent_role_arn" {
  description = "ARN of the triage agent role (assumed by cerberus-admin only)."
  value       = aws_iam_role.triage_agent.arn
}
