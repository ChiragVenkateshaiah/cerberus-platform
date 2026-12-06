variable "alert_email" {
  description = "Address for the two budget alerts. Pass it as TF_VAR_alert_email. Never commit it."
  type        = string
  sensitive   = true
}

variable "athena_bytes_scanned_cutoff" {
  description = "Per-query bytes-scanned cutoff of the cerberus_kelvora workgroup. Default is 5 GiB (unverified sizing: it is a guard, not a measurement). The provider minimum is 10 MiB."
  type        = number
  default     = 5368709120

  validation {
    condition     = var.athena_bytes_scanned_cutoff >= 10485760
    error_message = "The Athena cutoff must be at least 10485760 bytes (10 MiB)."
  }
}

variable "inference_profile_id" {
  description = "Exact id of the us. Claude Haiku 4.5 inference profile, as the Bedrock console shows it. UNVERIFIED (O1, the day-1 GetInferenceProfile check, is not done). No default on purpose."
  type        = string

  validation {
    condition     = can(regex("^us\\.[a-z0-9][a-z0-9.:-]*$", var.inference_profile_id))
    error_message = "inference_profile_id must be us. followed by an id (letters, digits, dot, colon, hyphen). No wildcard."
  }
}

variable "bedrock_source_region" {
  description = "Region the agent calls Bedrock from, and where the inference profile ARN lives: ca-central-1 if the O1 check passes, otherwise the Region of the existing Bedrock use. UNVERIFIED. No default on purpose."
  type        = string

  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", var.bedrock_source_region))
    error_message = "bedrock_source_region must be a Region name such as ca-central-1. No wildcard, no empty value."
  }
}

variable "routed_regions" {
  description = "Regions the inference profile routes to, as the Bedrock console lists them. UNVERIFIED. No default on purpose."
  type        = list(string)

  validation {
    condition     = length(var.routed_regions) > 0 && alltrue([for r in var.routed_regions : can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", r))])
    error_message = "routed_regions needs at least one Region, and each must be a Region name such as ca-central-1. No wildcard, no empty value."
  }
}

variable "cold_nonce" {
  description = "Value of the COLD_NONCE environment variable of the fraud function. No code reads it. The k6 cold run changes it outside Terraform (lifecycle ignore_changes) to force a cold start."
  type        = string
  default     = "0"

  validation {
    condition     = can(regex("^[A-Za-z0-9_-]{1,32}$", var.cold_nonce))
    error_message = "cold_nonce must be 1 to 32 letters, digits, underscore or hyphen."
  }
}
