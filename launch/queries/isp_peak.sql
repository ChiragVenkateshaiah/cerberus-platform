-- 17.7: the exact modelled peaks of one exercise run, one row, from the gold mart
-- fct_isp_minute. Modelled, not measured (see the mart). {run_id} is the exercise
-- run id. top_*: the busiest ISP minute. total_*: the busiest minute of all ISPs
-- together. The order by terms keep the old tie-breaks: the biggest value, then
-- the first ISP name, then the earliest minute. The old render summed per-cell
-- values rounded to 6 decimals; this sums the raw values and rounds once. They can
-- differ only far below the 2 decimals that are printed.
select
    '{run_id}' as run_id,
    t.isp as top_isp,
    t.minute_at as top_minute_at,
    t.gbps as top_gbps,
    a.minute_at as total_minute_at,
    a.gbps as total_gbps
from (
    select
        isp,
        cast(minute_at as varchar) as minute_at,
        cast(round(modelled_gbps, 6) as decimal(18, 6)) as gbps
    from cerberus_platform.fct_isp_minute
    where run_id = '{run_id}'
    order by modelled_gbps desc, isp, minute_at
    limit 1
) as t
cross join (
    select
        cast(minute_at as varchar) as minute_at,
        cast(round(sum(modelled_gbps), 6) as decimal(18, 6)) as gbps
    from cerberus_platform.fct_isp_minute
    where run_id = '{run_id}'
    group by minute_at
    order by sum(modelled_gbps) desc, minute_at
    limit 1
) as a
