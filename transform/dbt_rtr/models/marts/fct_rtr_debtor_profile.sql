-- 18.6 (owner answer 2026-12-05): a profile per debtor account for 18.7's scoring
-- features: payment count, mean and max amount, distinct creditor accounts, reject rate.
-- It uses no label and no truth. 18.7 decides which days feed it (history or score).
-- (U) not run on Athena yet.
{{
    config(
        s3_data_dir=rtr_s3_dir('KELVORA_GOLD_BUCKET'),
    )
}}

select
    run_id,
    debtor_account,
    count(*) as payment_count,
    avg(amount) as mean_amount,
    max(amount) as max_amount,
    count(distinct creditor_account) as distinct_creditors,
    count_if(status = 'RJCT') as rejected_count,
    cast(count_if(status = 'RJCT') as double) / count(*) as reject_rate
from {{ ref('fct_rtr_payments') }}
group by run_id, debtor_account
