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

  validation {
    condition     = var.inference_profile_id == "" || can(regex("^us\\.[a-z0-9][a-z0-9._:-]*$", var.inference_profile_id))
    error_message = "inference_profile_id must be empty (module disabled) or a us. profile id: lower-case letters, digits, dot, colon, underscore and hyphen only."
  }
}

variable "routed_regions" {
  description = "Regions the inference profile routes to, as the Bedrock console lists them. UNVERIFIED. Empty while enabled is false."
  type        = list(string)

  validation {
    condition     = alltrue([for r in var.routed_regions : can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]+$", r))])
    error_message = "Each routed region must look like us-east-1 (no wildcard, no slash)."
  }
}

variable "additional_profiles" {
  description = "More inference profiles the role may invoke (for example Amazon Ergo, ADR 0032 amendment 2026-12-07). Each one gets two statements of bedrock:InvokeModel. Empty by default. UNVERIFIED: the ids and routed Regions until the owner reads them in the Bedrock console."
  type = list(object({
    profile_id     = string
    routed_regions = list(string)
  }))
  default = []

  validation {
    condition     = alltrue([for p in var.additional_profiles : can(regex("^us\\.[a-z0-9][a-z0-9._:-]*$", p.profile_id))])
    error_message = "Each additional profile_id must be a us. profile id: lower-case letters, digits, dot, colon, underscore and hyphen only. global. profiles are refused."
  }

  validation {
    condition     = alltrue([for p in var.additional_profiles : alltrue([for r in p.routed_regions : can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]+$", r))])])
    error_message = "Each additional routed region must look like us-east-1 (no wildcard, no slash)."
  }

  validation {
    condition     = alltrue([for p in var.additional_profiles : length(p.routed_regions) > 0 && contains(p.routed_regions, "us-east-1")])
    error_message = "Each additional profile needs at least one routed region and must include us-east-1, the requesting Region."
  }
}
