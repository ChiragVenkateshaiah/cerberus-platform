-- 18.6: the pacs.008 and the pacs.002 of one end_to_end_id carry the same uetr (ADR 0032
-- Amendment: the pacs.002 copies the pacs.008 values). Returns the end_to_end_id values
-- that break the rule; zero rows passes.
select
    run_id,
    end_to_end_id,
    count(distinct uetr) as uetr_count
from {{ ref('rtr_events') }}
group by run_id, end_to_end_id
having count(distinct uetr) > 1
