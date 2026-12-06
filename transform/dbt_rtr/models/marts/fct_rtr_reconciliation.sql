-- 18.6: the silver-to-gold level (L2) of the reconciliation, one row per run_id. Counts
-- only. It is driven from silver with left joins, so a run that has silver rows and no
-- gold rows still gets a row (gold counts coalesce to 0). A diff column is 0 when the layers
-- agree. payments_diff, participant_day_008_diff and participant_day_002_diff are fan-out
-- detectors only: all three read the same gold join. payments_without_status is the
-- pacs.008 count minus the gold payments that have a status (PR C classes it). The explained or unexplained class of
-- a break is set by reconcile.py (PR C), not here. (U) not run on Athena yet.
{{
    config(
        s3_data_dir=rtr_s3_dir('KELVORA_GOLD_BUCKET'),
    )
}}

with s as (
    select
        run_id,
        count(*) as silver_events,
        count_if(event_type = 'pacs.008') as silver_pacs008,
        count_if(event_type = 'pacs.002') as silver_pacs002,
        sum(case when event_type = 'pacs.008' then amount else 0 end) as silver_amount_008
    from {{ ref('rtr_events') }}
    group by run_id
),

g as (
    select
        run_id,
        count(*) as gold_payments,
        count(message_id_002) as gold_with_status,
        sum(amount) as gold_amount
    from {{ ref('fct_rtr_payments') }}
    group by run_id
),

d as (
    select
        run_id,
        sum(pacs008_count) as day_pacs008,
        sum(pacs002_count) as day_pacs002
    from {{ ref('fct_rtr_participant_day') }}
    group by run_id
)

select
    s.run_id,
    s.silver_events,
    s.silver_pacs008,
    s.silver_pacs002,
    coalesce(g.gold_payments, 0) as gold_payments,
    coalesce(g.gold_with_status, 0) as gold_with_status,
    coalesce(d.day_pacs008, 0) as day_pacs008,
    coalesce(d.day_pacs002, 0) as day_pacs002,
    s.silver_pacs008 - coalesce(g.gold_payments, 0) as payments_diff,
    s.silver_pacs002 - coalesce(g.gold_with_status, 0) as orphan_status_count,
    s.silver_pacs008 - coalesce(g.gold_with_status, 0) as payments_without_status,
    s.silver_pacs008 - coalesce(d.day_pacs008, 0) as participant_day_008_diff,
    s.silver_pacs002 - coalesce(d.day_pacs002, 0) as participant_day_002_diff,
    s.silver_amount_008 - coalesce(g.gold_amount, 0) as amount_diff
from s
left join g on s.run_id = g.run_id
left join d on s.run_id = d.run_id
