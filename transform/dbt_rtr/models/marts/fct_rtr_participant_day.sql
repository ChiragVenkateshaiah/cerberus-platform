-- 18.6: per issuing participant (debtor_agent) and settlement date: how many payments,
-- how they ended, and the amount sent. The reconciliation key of ADR 0032 (Amendment):
-- pacs.008 against pacs.002 per participant per day. status ACSC = accepted,
-- RJCT = rejected, PDNG = still pending; no_status = a pacs.008 with no pacs.002.
-- (U) not run on Athena yet.
{{
    config(
        s3_data_dir=rtr_s3_dir('KELVORA_GOLD_BUCKET'),
    )
}}

select
    run_id,
    debtor_agent as participant,
    interbank_settlement_date,
    count(*) as pacs008_count,
    count(message_id_002) as pacs002_count,
    count_if(status = 'ACSC') as accepted_count,
    count_if(status = 'RJCT') as rejected_count,
    count_if(status = 'PDNG') as pending_count,
    count_if(message_id_002 is null) as no_status_count,
    sum(amount) as amount_sent,
    cast(count_if(status = 'RJCT') as double) / count(*) as reject_rate
from {{ ref('fct_rtr_payments') }}
group by run_id, debtor_agent, interbank_settlement_date
