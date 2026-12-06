# Triage agent eval: frozen synthetic sample (8 hand-made investigations, no model call)

Windows: 6 incidents (2 high grade) and 2 clean.

Bar: not applicable to this sample (the bar is defined on 30 incidents and 5 clean).
- false_findings_le_1: yes
- primary_correct_ge_24: no
- published_numbers_all_cited: yes

## Agent, B0 and B1 on the same windows

| Method | Correct | Correct (high) | False findings | Median start error (min) | Max start error (min) |
| --- | --- | --- | --- | --- | --- |
| agent | 2 | 1 | 1 | 3.0 | 12.0 |
| B0 (detector rule) | 3 | 2 | 1 | 0.0 | 2.0 |
| B1 (CUSUM reference) | 5 | 2 | 0 | 1.5 | 8.0 |

The start error is the detector lag: minutes between the stated start and the truth start, over the answers with the right issuer.

## Agent detail

- answered: 7; stopped: 1
- uncited rate before the validator: 0.231
- numbers dropped: 1; note digit runs dropped: 2
- findings that failed the issuer or start citation (counted as misses): 1
- root-cause type correct, of the findings on incident windows: 5 (reported, no bar)

## Every agent miss

| Window | Truth issuer | Type | Grade | Reason |
| --- | --- | --- | --- | --- |
| w01 | p07 | amount_burst | medium | start_off |
| w04 | p04 | pacs002_delay | low | stopped |
| w05 | p02 | stuck_pending | low | wrong_issuer |
| w08 | p01 | reject_surge | high | citation_failure |

## Every agent false finding

| Window | Issuer named |
| --- | --- |
| w06 | p08 |

## Stopped investigations (a miss, never re-run)

- w04: input_cap

## Repeat (temperature-0 determinism)

No repeat in this report.

Circularity. One author wrote the generator, the two baselines and the agent prompt. The incident definition and the three decoy classes in the prompt are the generator's own design, and B0 and B1 were calibrated on the generator before the agent was built. A score here shows that the agent can read the planted effects that the generator makes. It does not show accuracy on real payment traffic. Do not quote it as accuracy. The truth start equals the core start (from + 60 min) in every window because the pad is fixed; an answer of from + 60 would match the start on every incident. A random asymmetric pad would remove this but also changes the B0 and B1 cores and needs a calibration re-run; this is an owner decision before the live run.

Deviation from ADR 0032 Decision 8: the Lambda log-statistics tool is not in v0. The agent has the Athena tools only (owner answer, 2026-12-05).

Unverified (U): the Bedrock prices ($1 in, $5 out per million tokens, plus a premium), the chars-per-token estimate of the input cap, Haiku tool use over Converse, and Athena ExecutionParameters, until the first live run.
