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
  description = "Region the agent calls Bedrock from, and where the inference profile ARN lives: ca-central-1 when the account can use Bedrock there, otherwise a US Region with the us. profile routed in US Regions (owner decision 2026-12-19; see README.md). No default on purpose."
  type        = string

  validation {
    condition     = can(regex("^(ca-central-1|us-(east|west)-[0-9])$", var.bedrock_source_region))
    error_message = "bedrock_source_region must be ca-central-1, or a US Region such as us-west-2. No wildcard, no empty value, no other geography."
  }
}

variable "routed_regions" {
  description = "Regions the inference profile routes to, as the Bedrock console lists them. UNVERIFIED. No default on purpose. The US fallback sets US Regions here (README.md, Inference Region fallback)."
  type        = list(string)

  validation {
    condition     = length(var.routed_regions) > 0 && alltrue([for r in var.routed_regions : can(regex("^(us|ca)-[a-z]+-[0-9]$", r))])
    error_message = "routed_regions needs at least one Region, and each entry must be a us- or ca- Region name such as ca-central-1. No wildcard, no empty value, no other geography."
  }
}

# Amazon Ergo, the pre-registered second eval row (ADR 0032 amendment 2). All three
# are OFF by default: with every value empty, no Ergo grant exists. All three must be
# set together (a precondition in agent.tf checks it). The values are from the AWS model
# card (V, read 2026-12-14). The routed list is a snapshot; the smoke run confirms it.
variable "ergo_inference_profile_id" {
  description = "Exact id of the us. Amazon Ergo inference profile, or empty for no Ergo grant. us.amazon.ergo-1.0 per the AWS model card (V, read 2026-12-14). A global. profile is refused."
  type        = string
  default     = ""

  validation {
    condition     = var.ergo_inference_profile_id == "" || can(regex("^us\\.[a-z0-9][a-z0-9.:-]*$", var.ergo_inference_profile_id))
    error_message = "ergo_inference_profile_id must be empty, or us. followed by an id (letters, digits, dot, colon, hyphen). No wildcard, no global. profile."
  }
}

variable "ergo_source_region" {
  description = "Region the agent calls Ergo from, and where the Ergo profile ARN lives, or empty. A US Region per the AWS model card (V, read 2026-12-14; the value is in README.md); ca-central-1 is not a valid Ergo source."
  type        = string
  default     = ""

  validation {
    condition     = var.ergo_source_region == "" || can(regex("^(us|ca)-[a-z]+-[0-9]$", var.ergo_source_region))
    error_message = "ergo_source_region must be empty, or a us- or ca- Region name such as us-west-2. No wildcard, no other geography."
  }
}

variable "ergo_routed_regions" {
  description = "Regions the Ergo profile routes to, or empty. Snapshot from the AWS model card (V, read 2026-12-14; the list is in README.md); the smoke run confirms it. It must hold every destination. Only us- and ca- Regions are accepted."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for r in var.ergo_routed_regions : can(regex("^(us|ca)-[a-z]+-[0-9]$", r))])
    error_message = "Each ergo_routed_regions entry must be a us- or ca- Region name such as us-west-2. No wildcard, no other geography."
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
