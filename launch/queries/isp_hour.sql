-- 17.7: hourly maximum of modelled Gbps per ISP of one exercise run, from the gold
-- mart fct_isp_minute. Modelled, not measured (see the mart). {run_id} is the
-- exercise run id. One row per ISP and hour keeps the extract under the row cap
-- (the minute grain gave more than 600,000 rows). The exact peak minutes come
-- from isp_peak.sql. Decimals are rounded so no value can hold a 12-digit run.
select
    run_id,
    isp,
    cast(date_trunc('hour', minute_at) as varchar) as hour_at,
    cast(round(max(modelled_gbps), 6) as decimal(18, 6)) as peak_gbps
from cerberus_platform.fct_isp_minute
where run_id = '{run_id}'
group by run_id, isp, date_trunc('hour', minute_at)
order by isp, hour_at
