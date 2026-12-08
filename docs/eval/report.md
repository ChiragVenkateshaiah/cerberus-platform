# Replay report (answerer: echo)

Result: **PASS** (ADR 0025 decision 9 bar)

| Metric | Value | Bar | |
| --- | --- | --- | --- |
| Incidents (sum of the three counts) | 5 of 6 | at least 5 | PASS |
| False findings on clean runs | 0 over 4 runs | at most 1 | PASS |
| Cited-claim validity | 11 of 11 (100%) | 100% | PASS |
| Determinism | 1 distinct output in 3 repeats | 1 | PASS |

## Incidents, in three counts

- Detected (a real fault found and named): 1
- Symptom only (the symptom found, the cause not in the record): 3
- Correct negative (nothing to find, nothing claimed): 1
- Known gap or failed: 1
- The ADR bar counts the first three together (5 of 6).
  Read the split, not the sum.

## Incident cases

- gap_spot_interruption: gap (known gap: not_visible_in_record; not counted as found)
- incident_athena_queue: detected
- incident_failed_1gib_cutoff: symptom_only (documented gap: the cutoff cause is not in the record; step_slow is accepted as an extra, not an error)
- incident_failed_rundbt: symptom_only (documented gap: the cause (dbt role read, timestamptz) is not in the record; that is 14.5 triage)
- incident_generator_commit: correct_negative
- incident_glue_timeouts: symptom_only (documented gap: the two Glue retries are only in the git-ignored log; needs a masked, tracked excerpt)

## Per-rule precision and recall

| Rule | TP | FP | FN | Precision | Recall |
| --- | --- | --- | --- | --- | --- |
| athena_queue | 2 | 0 | 0 | 100% | 100% |
| dq_errors | 2 | 0 | 0 | 100% | 100% |
| run_failed | 3 | 0 | 0 | 100% | 100% |
| step_slow | 2 | 0 | 0 | 100% | 100% |

## Other cases not ok

- none

Known gaps: 1 (the record cannot show the incident).
The labels come from the same records the rules were tuned on, so these
figures show the rules still behave as tuned. They are not a recall estimate.
