-- 18.6: format rules of the ADR 0032 Amendment. Returns the violating rows; zero rows
-- passes. uetr is a lowercase UUIDv4; interbank_settlement_date is in the window
-- 2026-11-22 to 2026-12-06 (Toronto dates of the 2026-11-23 to 2026-12-07 UTC window,
-- fixed offset -05:00); purpose_code is 4 uppercase letters.
select
    event_id,
    uetr,
    interbank_settlement_date,
    purpose_code
from {{ ref('rtr_events') }}
where
    not regexp_like(uetr, '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
    or interbank_settlement_date is null
    or interbank_settlement_date not between date '2026-11-22' and date '2026-12-06'
    or not regexp_like(purpose_code, '^[A-Z]{4}$')
