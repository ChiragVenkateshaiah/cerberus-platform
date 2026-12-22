variable "enabled" {
  description = "Create the role and its policy. False until the owner sets inference_profile_id and routed_regions (see the README)."
  type        = bool
  default     = false
}

variable "account_id" {
  description = "AWS account ID, used to build the inference profile ARN."
  type        = string
}

variable "region" {
  description = "Region of the inference profile and of the Bedrock endpoint."
  type        = string
  default     = "us-east-1"
}

variable "trusted_principal_arn" {
  description = "The one IAM principal (cerberus-admin) allowed to assume the role, as in console_roles."
  type        = string
}

variable "inference_profile_id" {
  description = "Exact id of the us. Claude Haiku 4.5 inference profile, as the Bedrock console shows it. UNVERIFIED: the version suffix. Empty while enabled is false."
  type        = string
}

variable "routed_regions" {
  description = "Regions the inference profile routes to, as the Bedrock console lists them. UNVERIFIED. Empty while enabled is false."
  type        = list(string)
}
