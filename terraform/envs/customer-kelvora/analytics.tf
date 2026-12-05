# The Glue database and the Athena workgroup of the customer root (ADR 0032
# Decision 5). Both are destroyed with the root: force_destroy removes the
# workgroup's query history.

resource "aws_glue_catalog_database" "kelvora" {
  name        = "kelvora"
  description = "Kelvora Digital Bank (fictional) E1 tables, ADR 0032."
}

# enforce_workgroup_configuration is false for the same reason as the
# cerberus_platform workgroup (modules/athena/main.tf): dbt-athena skips the
# external_location of a table when the workgroup enforces its own output.
# Callers still get this output location and cutoff as defaults.
resource "aws_athena_workgroup" "kelvora" {
  name          = "cerberus_kelvora"
  force_destroy = true

  configuration {
    enforce_workgroup_configuration    = false
    bytes_scanned_cutoff_per_query     = var.athena_bytes_scanned_cutoff
    publish_cloudwatch_metrics_enabled = true

    result_configuration {
      output_location = "s3://${aws_s3_bucket.this["athena_results"].bucket}/"
    }
  }
}
