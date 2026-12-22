# Medallion bucket topology per ADR 0002: three buckets, one per layer,
# same cerberus-platform-<layer>-<account-id> naming pattern. Bronze already
# exists (hand-created in Phase 0) and is adopted here via `terraform import`
# rather than recreated; silver and gold are new.

locals {
  layers = {
    bronze = {
      bucket_name      = "cerberus-platform-bronze-${var.account_id}"
      phase            = "0"
      enable_lifecycle = true
    }
    silver = {
      bucket_name      = "cerberus-platform-silver-${var.account_id}"
      phase            = "1"
      enable_lifecycle = false
    }
    gold = {
      bucket_name      = "cerberus-platform-gold-${var.account_id}"
      phase            = "1"
      enable_lifecycle = false
    }
  }
}

resource "aws_s3_bucket" "this" {
  for_each = local.layers

  bucket = each.value.bucket_name

  tags = {
    Layer = each.key
    Phase = each.value.phase
  }
}

resource "aws_s3_bucket_versioning" "this" {
  for_each = local.layers

  bucket = aws_s3_bucket.this[each.key].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = local.layers

  bucket = aws_s3_bucket.this[each.key].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each = local.layers

  bucket = aws_s3_bucket.this[each.key].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  for_each = local.layers

  bucket = aws_s3_bucket.this[each.key].id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# Bronze only. Two kinds of rule:
#  - transition-to-ia ages the storage class down for ALL of bronze
#    (30 days by default). It never deletes anything.
#  - expire-noncurrent-<prefix> expires NON-CURRENT versions and orphan
#    delete markers ONLY under the generated prefixes (payments_bulk/,
#    downloads_bulk/). Those are rebuildable from deterministic generators,
#    and ADR 0018 and ADR 0030 Decision 10 already allow deletes on them.
# The raw payments/ prefix stays append-only (ADR 0002) and downloads_cdn/
# holds real edge logs; neither is listed. Current objects are never
# expired by these rules: only old versions and delete markers with no
# remaining versions.
resource "aws_s3_bucket_lifecycle_configuration" "bronze" {
  for_each = { for k, v in local.layers : k => v if v.enable_lifecycle }

  bucket = aws_s3_bucket.this[each.key].id

  rule {
    id     = "transition-to-ia"
    status = "Enabled"

    filter {}

    transition {
      days          = var.bronze_ia_transition_days
      storage_class = "STANDARD_IA"
    }
  }

  dynamic "rule" {
    for_each = toset(var.bronze_generated_prefixes)

    content {
      id     = "expire-noncurrent-${replace(trimsuffix(rule.value, "/"), "_", "-")}"
      status = "Enabled"

      filter {
        prefix = rule.value
      }

      noncurrent_version_expiration {
        noncurrent_days = var.bronze_noncurrent_expiry_days
      }

      expiration {
        expired_object_delete_marker = true
      }
    }
  }

  depends_on = [aws_s3_bucket_versioning.this]
}
