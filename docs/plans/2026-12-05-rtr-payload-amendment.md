# Plan: amend ADR 0032 Decision 2, extra pacs fields in the `rtr` payload

Date: 2026-12-05. Status: plan for an amendment in ADR 0032 (Proposed).
Mode: plan by the Opus decision agent, saved by the main session.

## 1. Question

Which extra ISO 20022 keys should the `rtr` bronze payload carry, so the
generated data looks like a production feed? It is needed now because 18.6
(silver, data quality) builds its columns from this contract, and the 18.9
sealed run freezes it. Owner's words (2026-12-05): "We should have a quality
data generated to make the event look production level."

## 2. Facts

1. The payload keys are `message_id, end_to_end_id, amount, currency,
   debtor_agent, creditor_agent, debtor_account, creditor_account,
   remittance_text`. pacs.002 adds `status, reason_code`
   (`transform/rtr/generate_rtr.py` `_PACS_KEYS`). Both message types carry the
   full subset. (V)
2. The bronze key test compares rows against `g.ALLOWED_PAYLOAD_KEYS`, the
   generator's own set. A code change alone widens the contract and the test
   still passes. The test also pins `ingested_at` to one constant. (V)
3. All per-payment values come from hash draws (`u(base, i, "<label>")`,
   `hex_of(...)`). A new label does not change any existing value. (V)
4. The baselines read only `event_type, occurred_at, end_to_end_id,
   debtor_agent, creditor_account, amount, status`. They pair messages with
   `pending.pop(e2e)` (`transform/rtr/baselines.py`). A duplicate pacs.002
   would raise `KeyError`. (V)
5. The calibration stop rule fired (PR #251, plan note
   `2026-12-05-rtr-generator-effects.md`, "Outcome"). `calibration.json` stores
   the generator SHA-256 and a test holds the scores to the observed envelope.
   (V)
6. ADR 0025 Decision 7 masks account IDs and ARNs only. It has no rule for
   person names. (V)
7. ADR 0032 Decision 8: agent tools return aggregates only and remittance text
   is never selected. (V)
8. ISO 20022 types: UETR is `UUIDv4Identifier` (36 characters), purpose is
   `ExternalPurpose1Code` (4 characters), `IntrBkSttlmDt` is `ISODate`.
   (U: from standard knowledge, not checked against the Payments Canada RTR
   usage guide. Whether RTR makes UETR mandatory, and how RTR sets the
   settlement date and cutoff, are also unverified.)
9. Canada ended daylight saving on 2026-11-01, so the whole window
   (2026-11-23 to 2026-12-06) is at UTC-05:00 in Toronto. (U: calendar rule.)

## 3. Constraints

- Envelope v1 keeps its 7 keys. `event_id` inputs stay as Decision 2 lists
  them.
- Decision 3 (sealed truth): no new field may depend on `fraud`, on the
  incident model, or on any value they change. A new field uses a fresh hash
  label and values that are independent of the labels.
- ADR 0025 Decision 7 stays unchanged. A new field needs no new masking rule.
- The Decision 11 cost envelope stays unchanged. The generator stays local and
  stdlib only.
- Field lengths: Max35Text for text ids; ISO formats for codes and dates.

## 4. Options

- **A. Do not amend.** Cost $0. Gives up a settlement date for 18.6
  reconciliation and the tracking id a bank analyst expects.
- **B. Minimal amendment, three keys in both message types (recommended).**
  Add `uetr`, `interbank_settlement_date`, `purpose_code`. About +100 bytes a
  row, about +0.4 GB uncompressed per 4M-row run (U): cents of S3, $0 idle.
  Gives up instruction id, charge bearer and names.
- **C. Broad amendment.** B plus `instruction_id`, `charge_bearer`,
  `debtor_name`, `creditor_name`. `charge_bearer` is a constant (`SLEV`) on a
  domestic rail. `instruction_id` has no consumer in 18.6-18.8. Names need a
  new masking rule (an ADR 0025 Decision 7 amendment) and carry a real-person
  risk; no tool may select them (Decision 8).
- **D. B plus `acceptance_datetime` on pacs.002.** It equals the pacs.002
  `occurred_at` and tempts a later delay effect in a second column. Rejected.

## 5. Recommendation: Option B

- `interbank_settlement_date`: a real reconciliation key for 18.6 (totals by
  settlement date per participant), with Toronto business-date logic.
- `uetr`: the tracking id that real feeds carry, separate from the
  customer-set `end_to_end_id`; a strong uniqueness check in data quality.
- `purpose_code`: realistic variety. It comes from the amount bucket of the
  final visible amount, so it adds no information beyond the amount.
- Names are rejected: no consumer, an ADR 0025 change, a real-person risk.
- All three keys use fresh hash labels, so every existing value stays
  byte-identical and the baseline scores do not move. Only the generator hash
  changes.

| Key | Format | Rule | Leak safety |
|---|---|---|---|
| `uetr` | lowercase UUIDv4, 36 chars, `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$` | `hex_of(base, i, "uetr", 32)` with version and variant bits set | Depends on the run seed and `i` only. Unique per payment (test). Not an `event_id` input. |
| `interbank_settlement_date` | ISODate `YYYY-MM-DD` | Toronto calendar date of the pacs.008 `occurred_at`, fixed offset -05:00 (V: Python zoneinfo America/Toronto, checked 2026-12-05, gives -04:00 at 2026-11-01T05:59Z and -05:00 at 06:01Z; the window 2026-11-23T00:00Z to 2026-12-07T00:00Z is 2026-11-22 19:00 to 2026-12-06 19:00 Toronto time, so settlement dates run 2026-11-22 to 2026-12-06). No rollover cutoff (the RTR cutoff is unverified). | A pure function of a visible field. |
| `purpose_code` | 4 uppercase letters from a fixed list, for example `SUPP, GDDS, SALA, RENT, BEXP, TRAD, OTHR` (weights per amount bucket) | Pick the code by the amount bucket that holds the final visible amount (amounts above the top bucket, up to 60,000, go in the top bucket), with a fresh `u(base, i, "purpose")` draw. | The code adds no information beyond the visible amount. A code tied to the pre-override bucket would leak the label, because fraud and pattern overrides replace the amount after the bucket draw. Chi-square test inside each final-amount bucket. |

Both message types carry all three keys; pacs.002 copies the pacs.008 values,
as the existing keys do.

## 6. ADR outline (amendment in place, no new number)

- File: `docs/adr/0032-e1-rtr-participant-readiness.md`.
- Add a Status line below the current status: amended on the date of
  acceptance, three payload keys in Decision 2, see the Amendment section
  (style of ADR 0024 and ADR 0018).
- New `## Amendment (date): three ISO 20022 payload keys`, before
  Consequences, with Context, Decision and Consequences:
  - Context: the owner's words, Facts 1, 2, 4, 5.
  - Decision: add the three keys to both message types with the formats and
    rules above. Envelope v1 and the `event_id` inputs stay unchanged.
    Decision 3 reads "envelope v1 plus the amended pacs subset". Instruction
    id, charge bearer, names and acceptance time are rejected, one line each.
    The bronze key test pins a literal key list copied from the ADR, not the
    generator's own set.
  - Consequences: 18.6 gets three more silver columns and three more data
    quality checks. 18.7 and 18.8 inputs are unchanged. Baseline scores stay
    identical and `calibration.json` gets a new generator hash. Cost: cents.
    ADR 0025 is unchanged.
- Also change `docs/adr-status.md` (the 0032 row: amended, a design-decision
  line saying what it gave up, an evidence row "Amended keys: no label
  signal", tested offline by a chi-square test) and add one line to
  `docs/plans/2026-12-02-e1-rtr-design-adr.md` pointing to this plan.

## 7. Build steps

1. Docs PR: the amendment (this plan, ADR section, status, adr-status.md).
2. Generator PR (on top of PR #251, after it merges): the three keys, with
   tests: literal key set from the ADR, format regexes, `uetr` unique,
   settlement date equals the Toronto date, chi-square of `purpose_code`
   inside each final-amount bucket (fraud against non-fraud, inside against
   outside incident windows), not rejecting at p = 0.01. Re-run `calibrate.py` for the keys alone: scores and
   flags must be byte-identical, only the generator hash changes.
3. 18.6: silver columns; data quality `not_null` on all three, `unique` on
   `uetr` per `event_type`, `accepted_values` on `purpose_code`, settlement
   date between 2026-11-22 and 2026-12-06; reconciliation by settlement date
   and participant. The residency check is unchanged.
4. 18.7 and 18.8: no change. The rules do not use `purpose_code`. The agent
   tools stay aggregate-only and never return `uetr`.

## 8. Owner answers (2026-12-05)

1. **Distribution realism and calibration.** The owner asked for production
   quality data and approved a moderate participant skew (about 3:1), a
   weekend dip with pay-day lifts, and baseline order-handling fixes if
   needed (no threshold changes). These fixes change the values the baselines
   read. They are therefore a separate **pass 5**, to be pre-registered in its own plan note before any
   change, with one calibration re-run, and both pass 4 and pass 5 results
   published. They are not part of this amendment. The three keys here are
   value-neutral and are built first.
2. **Names.** Not added (assumed from the recommendation; the owner did not
   object).
