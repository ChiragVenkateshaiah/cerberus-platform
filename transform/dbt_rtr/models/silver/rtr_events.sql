-- 18.6 (ADR 0032 Decision 4): the rtr silver, one row per bronze event, flattened.
-- Incremental Iceberg merge on event_id. The model reads only the run_id values in
-- the var rtr_run_ids (rtr_load.py fills it after the manifest gate) and, on an
-- incremental run, only those not already in this table, so a second run of the same
-- run_id merges 0 rows. Without a run_id the build fails (macros/rtr_run_id_list.sql).
-- (U) The Iceberg MERGE on Athena and the table landing in the silver bucket through
-- the model-level s3_data_dir are not proved: the owner's double run (ADR 0032
-- Action 6) is the proof. remittance_text is left out on purpose: no consumer needs it
-- and ADR 0032 Decision 8 says no tool selects it.
{{
    config(
        materialized='incremental',
        incremental_strategy='merge',
        unique_key='event_id',
        table_type='iceberg',
        s3_data_dir=rtr_s3_dir('KELVORA_SILVER_BUCKET'),
        s3_data_naming='schema_table_unique',
    )
}}

select
    b.event_id,
    b.run_id,
    cast(b.dt as date) as event_date,
    b.event_type,
    cast(date_parse(replace(b.occurred_at, 'Z', ''), '%Y-%m-%dT%H:%i:%s.%f') as timestamp(6)) as occurred_at,
    cast(date_parse(replace(b.ingested_at, 'Z', ''), '%Y-%m-%dT%H:%i:%s.%f') as timestamp(6)) as ingested_at,
    b.payload.message_id as message_id,
    b.payload.end_to_end_id as end_to_end_id,
    b.payload.uetr as uetr,
    cast(b.payload.amount as decimal(18, 2)) as amount,
    b.payload.currency as currency,
    b.payload.debtor_agent as debtor_agent,
    b.payload.creditor_agent as creditor_agent,
    b.payload.debtor_account as debtor_account,
    b.payload.creditor_account as creditor_account,
    cast(b.payload.interbank_settlement_date as date) as interbank_settlement_date,
    b.payload.purpose_code as purpose_code,
    b.payload.status as status,
    b.payload.reason_code as reason_code
from {{ source('kelvora', 'bronze_rtr_events') }} as b
where
    b.event_family = 'rtr'
    and b.run_id in ({{ rtr_run_id_list() }})
    {% if is_incremental() %}
        and b.run_id not in (select distinct t.run_id from {{ this }} as t)
    {% endif %}
