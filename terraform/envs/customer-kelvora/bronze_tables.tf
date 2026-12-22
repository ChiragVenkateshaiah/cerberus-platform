# 18.6 PR B (ADR 0032 Decisions 2 and 4): the rtr bronze JSON Lines as an external
# Glue table, read by the dbt silver model (transform/dbt_rtr). Partitions run_id and
# dt use partition projection: run_id is injected (the query must name it with an
# equality or in-list), dt is a date range. remittance_text is left out of the struct
# on purpose (owner answer 2026-12-05): no consumer needs it, so Athena never reads it.
# The columns are the contract in transform/dbt_rtr/models/sources.yml.
resource "aws_glue_catalog_table" "bronze_rtr_events" {
  name          = "bronze_rtr_events"
  database_name = aws_glue_catalog_database.kelvora.name
  table_type    = "EXTERNAL_TABLE"

  parameters = {
    classification           = "json"
    "projection.enabled"     = "true"
    "projection.run_id.type" = "injected"
    "projection.dt.type"     = "date"
    "projection.dt.format"   = "yyyy-MM-dd"
    # dt window: the generator's event dates (2026-12 run dates plus weekend shifts) with
    # margin. A part file dated outside it is invisible to Athena; the S3-only load gate
    # cannot see that, so PR C reconciliation must compare row counts to the manifest.
    "projection.dt.range"         = "2026-11-01,2027-01-31"
    "projection.dt.interval"      = "1"
    "projection.dt.interval.unit" = "DAYS"
    "storage.location.template"   = "s3://${aws_s3_bucket.this["bronze"].bucket}/rtr_bulk/run_id=$${run_id}/dt=$${dt}/"
  }

  partition_keys {
    name = "run_id"
    type = "string"
  }
  partition_keys {
    name = "dt"
    type = "string"
  }

  storage_descriptor {
    location      = "s3://${aws_s3_bucket.this["bronze"].bucket}/rtr_bulk/"
    input_format  = "org.apache.hadoop.mapred.TextInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat"

    ser_de_info {
      serialization_library = "org.openx.data.jsonserde.JsonSerDe"
      parameters = {
        "ignore.malformed.json" = "false"
      }
    }

    columns {
      name = "event_id"
      type = "string"
    }
    columns {
      name = "event_family"
      type = "string"
    }
    columns {
      name = "event_type"
      type = "string"
    }
    columns {
      name = "occurred_at"
      type = "string"
    }
    columns {
      name = "ingested_at"
      type = "string"
    }
    columns {
      name = "schema_version"
      type = "int"
    }
    columns {
      name = "payload"
      type = "struct<message_id:string,end_to_end_id:string,amount:string,currency:string,debtor_agent:string,creditor_agent:string,debtor_account:string,creditor_account:string,uetr:string,interbank_settlement_date:string,purpose_code:string,status:string,reason_code:string>"
    }
  }
}
