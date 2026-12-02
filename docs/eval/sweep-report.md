# Threshold sweep

Offline replay of 17 cases with the echo answerer. One constant moves at
a time; the others keep the committed value. `baselines.py` is never changed.

Committed defaults: ATHENA_QUEUE_LIMIT_SECONDS = 60.0, COST_OUTLIER_FACTOR = 2.0, STEP_SLOW_FACTOR = 1.5.

Result at the defaults: detected 1, symptom only 3, correct negative 1, false findings 0, failed cases none.

| Constant | Value | Default | Detected | Symptom only | Correct negative | False findings | Failed cases | Same split as defaults |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ATHENA_QUEUE_LIMIT_SECONDS | 30.0 | no | 1 | 3 | 1 | 0 | syn_queue_59, syn_queue_60 | NO |
| ATHENA_QUEUE_LIMIT_SECONDS | 60.0 | yes | 1 | 3 | 1 | 0 | none | yes |
| ATHENA_QUEUE_LIMIT_SECONDS | 120.0 | no | 1 | 3 | 1 | 0 | syn_queue_61 | NO |
| ATHENA_QUEUE_LIMIT_SECONDS | 200.0 | no | 1 | 3 | 1 | 0 | syn_queue_61 | NO |
| COST_OUTLIER_FACTOR | 1.5 | no | 1 | 3 | 1 | 0 | none | yes |
| COST_OUTLIER_FACTOR | 2.0 | yes | 1 | 3 | 1 | 0 | none | yes |
| COST_OUTLIER_FACTOR | 3.0 | no | 1 | 3 | 1 | 0 | none | yes |
| STEP_SLOW_FACTOR | 1.25 | no | 1 | 3 | 1 | 1 | clean_exercise_20261007, syn_rundbt_169s | NO |
| STEP_SLOW_FACTOR | 1.5 | yes | 1 | 3 | 1 | 0 | none | yes |
| STEP_SLOW_FACTOR | 2.0 | no | 1 | 3 | 1 | 0 | syn_rundbt_170s | NO |
| STEP_SLOW_FACTOR | 3.0 | no | 1 | 3 | 1 | 0 | syn_rundbt_170s | NO |

## Drift against the committed defaults (warning only)

- ATHENA_QUEUE_LIMIT_SECONDS=30.0 differs from the committed defaults
- ATHENA_QUEUE_LIMIT_SECONDS=120.0 differs from the committed defaults
- ATHENA_QUEUE_LIMIT_SECONDS=200.0 differs from the committed defaults
- STEP_SLOW_FACTOR=1.25 differs from the committed defaults
- STEP_SLOW_FACTOR=2.0 differs from the committed defaults
- STEP_SLOW_FACTOR=3.0 differs from the committed defaults

Failed cases are the synthetic edge cases, plus any real case a looser threshold flags
(see false findings).

n = 17 cases, with 1 real queue point (230.5 s), so no value is tuned here.

COST_OUTLIER_FACTOR: the replay cases do not exercise it (the same split at 1.5, 2 and
3), so it is not evidence of robustness.

Circularity: the labels come from the incidents the thresholds were tuned on. A
setting that matches the defaults here shows only that the defaults still fit those
incidents. It is not evidence that another value is worse on future runs.
