variable "account_id" {
  description = "AWS account ID, used to build the cerberus-platform-<layer>-<account-id> bucket names."
  type        = string
}

variable "bronze_ia_transition_days" {
  description = "Days before bronze objects transition to S3 Standard-IA (ADR 0002)."
  type        = number
  default     = 30
}

variable "bronze_generated_prefixes" {
  description = "Bronze prefixes of rebuildable generated data. Old versions and orphan delete markers under these expire (ADR 0018, ADR 0030 Decision 10). Never the raw payments/ prefix (ADR 0002) or downloads_cdn/."
  type        = list(string)
  default     = ["payments_bulk/", "downloads_bulk/"]

  validation {
    condition     = alltrue([for p in var.bronze_generated_prefixes : length(p) > 1 && endswith(p, "/")])
    error_message = "Each prefix must be non-empty and end with a slash."
  }

  # Allowlist, not a blocklist, so a sub-prefix of a raw prefix (for example
  # payments/2026/) can never pass. To expire another generated prefix, extend
  # the startswith list here: this is the one place to do it.
  validation {
    condition = alltrue([
      for p in var.bronze_generated_prefixes :
      startswith(p, "payments_bulk/") || startswith(p, "downloads_bulk/")
    ])
    error_message = "Only payments_bulk/ and downloads_bulk/ (and their sub-prefixes) may be listed. payments/ (append-only, ADR 0002) and downloads_cdn/ (real edge logs) must never be listed."
  }
}

variable "bronze_noncurrent_expiry_days" {
  description = "Days a non-current version under a generated bronze prefix is kept before it expires."
  type        = number
  default     = 7

  validation {
    condition     = var.bronze_noncurrent_expiry_days >= 1
    error_message = "Must be at least 1 day."
  }
}
