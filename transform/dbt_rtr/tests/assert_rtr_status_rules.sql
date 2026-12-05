-- 18.6: a pacs.002 always has a status, and a status never arrives before its payment.
-- Returns the violating rows; zero rows passes.
select
    event_id as row_id,
    'pacs002_status_null' as rule
from {{ ref('rtr_events') }}
where event_type = 'pacs.002' and status is null

union all

select
    end_to_end_id as row_id,
    'negative_status_latency' as rule
from {{ ref('fct_rtr_payments') }}
where status_latency_ms < 0
