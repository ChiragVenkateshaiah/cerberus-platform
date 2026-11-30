output "role_arn" {
  description = "cerberus-ops-agent IAM role ARN, or null while enabled is false."
  value       = one(aws_iam_role.ops_agent[*].arn)
}

output "role_name" {
  description = "cerberus-ops-agent IAM role name, or null while enabled is false."
  value       = one(aws_iam_role.ops_agent[*].name)
}
