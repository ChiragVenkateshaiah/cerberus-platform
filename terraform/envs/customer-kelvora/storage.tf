# ADR 0032 Decision 5: the customer root has its own buckets. The s3_medallion
# module is not used, so dev-standing shows no diff. Every bucket is versioned,
# but a destroy must leave nothing: force_destroy, and non-current versions
# expire after 1 day. Bucket names hold the account ID, read from the caller
# identity, never typed.

data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id

  buckets = {
    bronze         = "cerberus-kelvora-bronze-${local.account_id}"
    silver         = "cerberus-kelvora-silver-${local.account_id}"
    gold           = "cerberus-kelvora-gold-${local.account_id}"
    athena_results = "cerberus-kelvora-athena-results-${local.account_id}"
  }
}

resource "aws_s3_bucket" "this" {
  for_each = local.buckets

  bucket        = each.value
  force_destroy = true

  tags = {
    Layer = each.key
  }
}

resource "aws_s3_bucket_versioning" "this" {
  for_each = local.buckets

  bucket = aws_s3_bucket.this[each.key].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = local.buckets

  bucket = aws_s3_bucket.this[each.key].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each = local.buckets

  bucket = aws_s3_bucket.this[each.key].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  for_each = local.buckets

  bucket = aws_s3_bucket.this[each.key].id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# One cleanup rule per bucket: non-current versions go after 1 day, a delete
# marker with no versions left goes, and half-finished uploads go after 1 day.
# The results bucket has a second rule that also expires current objects after
# 7 days (query results are re-derivable output). An expiration block cannot
# hold both `days` and `expired_object_delete_marker`, so they are two rules.
resource "aws_s3_bucket_lifecycle_configuration" "this" {
  for_each = local.buckets

  bucket = aws_s3_bucket.this[each.key].id

  # Versioning must be on before the rules (non-current rules need it).
  depends_on = [aws_s3_bucket_versioning.this]

  rule {
    id     = "cleanup-noncurrent"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 1
    }

    expiration {
      expired_object_delete_marker = true
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  dynamic "rule" {
    for_each = each.key == "athena_results" ? [1] : []

    content {
      id     = "expire-query-results"
      status = "Enabled"

      filter {}

      expiration {
        days = 7
      }
    }
  }
}
