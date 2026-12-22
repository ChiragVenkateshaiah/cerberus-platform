-- 18.6: one row per payment (run_id, end_to_end_id): the pacs.008 joined to its pacs.002.
-- A pacs.008 with no pacs.002 keeps its row with a null status (a payment still unanswered
-- in the data). A pacs.002 with no pacs.008 does not appear here; fct_rtr_reconciliation
-- counts it as an orphan. (U) not run on Athena yet.
{{
    config(
        s3_data_dir=rtr_s3_dir('KELVORA_GOLD_BUCKET'),
    )
}}

with p8 as (
    select * from {{ ref('rtr_events') }} where event_type = 'pacs.008'
),

p2 as (
    select * from {{ ref('rtr_events') }} where event_type = 'pacs.002'
)

select
    p8.run_id,
    p8.end_to_end_id,
    p8.uetr,
    p8.message_id as message_id_008,
    p2.message_id as message_id_002,
    p8.interbank_settlement_date,
    p8.debtor_agent,
    p8.creditor_agent,
    p8.debtor_account,
    p8.creditor_account,
    p8.amount,
    p8.currency,
    p8.purpose_code,
    p8.occurred_at as submitted_at,
    p2.occurred_at as status_at,
    p2.status,
    p2.reason_code,
    date_diff('millisecond', p8.occurred_at, p2.occurred_at) as status_latency_ms
from p8
left join p2
    on p8.run_id = p2.run_id and p8.end_to_end_id = p2.end_to_end_id
