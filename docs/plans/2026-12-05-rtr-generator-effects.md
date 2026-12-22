# Plan: the rtr generator effect model and its baselines (Phase 18.4)

Date: 2026-12-05. Source: the decision agent's effect design for the E1 generator,
built in `transform/rtr/generate_rtr.py` (pass A) and `transform/rtr/baselines.py` with
`transform/rtr/calibrate.py` (pass B and pass 4). It refines ADR 0032 Decision 3 (sealed
truth) and does not change the ADR; the ADR 0032 bar (24 of 30, at most 1 false finding)
is untouched. Bronze keys, the manifest and the ALLOWED sets are unchanged. Truth rows are
not in bronze.

## Incident definition

An incident is a sustained effect of 60 minutes or more on one issuer's own outgoing
payments. Network-wide effects, many-payee batches and blips under 15 minutes are not
incidents. They are decoys.

## Effect model (as built for pass 4)

- Base rates (one constant each): reject 1%, PDNG 0.3%, slow pacs.002 0.2%, pattern
  amounts 0.4%. An incident multiplies the issuer's own outgoing base rate by the grade
  multiplier stored in the truth row. Grades are named low, medium and high:
  low x4-6, medium x8-14, high x20-50 (the design numbers were x1.5-2.5, x3-6 and
  x15-40; they were raised in calibration pass 2). Sealed 30 = 8 low, 14 medium, 4+4 high.
- Layout. Windows never overlap. Day slots are the
  half-days 07:00-13:00 and 13:00-19:00 (28 in 14 days). A core starts at the slot start
  plus U(0, 5 h - duration), so two cores are at least 60 minutes apart and a padded
  window (+-60 minutes) never reaches another core. Night slots are 19:00-07:00 (14 in 14
  days; the first is 00:00-07:00); a night core stays 60 minutes inside its slot. The last
  hour of the window stays free.
  - Sealed: day 26 incidents (8 low, 14 medium, 4 high) and 2 clean windows; night 4 high
    incidents and 3 clean windows. 3 of the 5 clean windows hold a decoy (1 day, 2 night).
  - Dev: day 9 incidents (3 low, 4 medium, 2 high) and 1 clean window; night 1 high
    incident and 1 night clean window, which holds a decoy.
- Realism. RTR runs 24/7, but most operational faults follow load and change windows,
  which are business hours. A business-hours-heavy mix is therefore plausible. A few night
  incidents stop the clock being a signal.
- Onset: 24 of 30 sealed incidents are steps; 6 are linear ramps over 6-10 minutes (the
  truth start is the first minute of the ramp). Dev: 2 of 10 ramps.
- `pacs002_delay`: low and medium latency 8-60 s (overlaps the baseline tail of 4-20 s);
  only high keeps 30-600 s. `amount_burst`: about 70% of the pattern-amount payments go to
  5-20 creditor accounts.
- Noise in and out of windows: a lognormal factor (sigma 0.25, clipped 0.6-1.6) per
  issuer, day and metric; reject rate x1.3 from 00:00 to 05:00; an hourly volume factor
  0.8-1.2 per issuer. Per-day totals still equal the N split.
- Pairing (unchanged, seeded and independent): types 8/8/7/7 (dev 3/3/2/2); issuers by an
  independent permutation (six issuers with 4 incidents, two with 3); grades by a third
  permutation, per type; at most 2 incidents per (issuer, type). The issuer permutation is
  redrawn with seed suffix `|r<n>` until Cramer's V of issuer vs type is below 0.3. The
  night incidents are a seeded pick among the high-grade incidents.
- Decoys (truth rows with `kind: decoy`; no label in bronze). Sealed 14, dev 5.
  D1 network latency blip: all 8 issuers, slow rate x20, latency 8-40 s, 10-25 min.
  D2 scheduled bulk file: one issuer, volume x6 (design x4), 01:00-04:00, 40-60 min
  (design 20-40), 10% pattern amounts, wide creditor spread, all ACSC at normal latency;
  D2 stays in night slots. D3 transient blip: one issuer, reject or PDNG x10 for 5-12
  minutes. Sealed placement: 3 inside clean windows (1 day, 2 night), 8 overlapping
  incident windows (D1 or D3, D3 on a different issuer), 3 outside. Dev: 1 (night), 3, 1.

## Baseline definitions (B0 and B1)

Both read bronze parts only. A payment is joined from its pacs.008 and pacs.002 by
end_to_end_id and is placed in the minute of its pacs.008. Four metrics per debtor
issuer: reject rate, PDNG rate, pacs.002 latency over 20 s, amount in PATTERN_AMOUNTS.

- B0, the shipped detector rule. Per issuer, per 5-minute bucket and metric, the
  expected count is the issuer's 14-day rate for that metric times the bucket volume. A
  bucket is flagged when the Poisson upper-tail p is below 0.001 and the count is at
  least 3 (exact sums, no scipy). A finding is at least 3 flagged buckets of one
  (issuer, metric) within 30 minutes; overlapping spans merge. For an investigation
  window (the window padded by 60 minutes each side) the answer is the finding with the
  lowest summed log p. Issuer = its issuer; start = the start of its first flagged
  bucket. In a clean window any finding is a false finding.
- B1, a reachability reference. A 1-minute CUSUM per (issuer, metric), h = 5 sd, k = 0.5
  times the effect of a doubled rate. Three decoy exclusions: 6 or more issuers firing
  at once = network; at least 300 distinct creditors in the window = batch; under 15
  minutes = blip.
- Implementation choices the design left open (all in `baselines.py`): the CUSUM runs on
  Anscombe-transformed counts, z = 2(sqrt(c + 3/8) - sqrt(mu + 3/8)), k = half the same
  transform's shift for 2 mu. An excursion is a run of CUSUM > 0 that reaches h.
  "At once" = excursions of any metric that overlap within 10 minutes. "Batch" = at least
  300 distinct creditors over onset to peak, and a volume of at least 2.5 times the
  issuer's usual volume over the same hours (without the volume test every 30-minute
  window of a daytime issuer has 300 creditors). Answer for B1 = the surviving excursion
  with the highest peak in the padded window.
- Change to the reference method (pass 4). The B1 start is now the Page estimate: the
  minute after the last zero of the CUSUM before its first crossing of h. The same onset
  feeds the blip test (peak minus onset under 15 minutes). Passes 2 and 3 used a start
  back-extrapolated from the crossing and the peak.
- Scoring (`calibrate.py`, reads the truth from a path): an incident is correct when the
  issuer matches and the start is within 5 minutes of the truth start. A miss has one
  reason: no_finding, wrong_issuer or start_off. A false finding is a clean window with
  any finding.

## Calibration

`make rtr-calibrate` runs dev and three throwaway sealed-shaped sets (cal-1..cal-3) at
2M payments, scores B0 and B1, and writes `docs/engagements/e1-rtr/calibration.json`
(scores, miss counts by reason, grade and day/night start, median start errors, and two
file hashes; no seed, salt or truth detail). A fast test recomputes the pre-registered pass/fail flags from the scores and compares them
with the stored flags, holds the scores to the recorded envelope, and checks the current
file hashes. The ranges were not met (see Outcome).

### Pass 4 pre-registration (written before pass 4 ran)

- The one allowed range change: the B1 floor goes from 26 to 24 of 30 per cal seed (the
  ADR 0032 bar). Unchanged: B1 false findings at most 1; B0 12-21 of 30 with at least 2
  false findings per cal seed; dev B0 3-7 of 10; B0 on high grade at least 90%.
- STOP RULE. Pass 4 is final. If B1 is below 24 on any cal seed, stop, do not tune, and
  report the miss-reason table. If B0 is above 21 on 2 or more seeds, stop and report. If
  every range passes, remove the strict xfail in `test_calibration.py` and freeze the
  generator and `baselines.py` hashes in `calibration.json`.

### Iteration log

Scores per pass (B0 / B1 correct of 30 per cal seed; false findings = clean windows of 5
with a finding; dev is of 10 incidents and 2 clean windows). Passes 1-3 used G1-G3 grade
names, now low, medium and high.

| Pass | What changed | dev B0 / B1 | cal-1 B0 / B1 | cal-2 B0 / B1 | cal-3 B0 / B1 | B0 false (cal) | B1 false (cal) | B0 on high |
|---|---|---|---|---|---|---|---|---|
| 1 | design numbers | not run | 5 / 11 | 8 / 12 | 4 / 9 | 3, 2, 3 | 2, 2, 4 | 16 of 24 (67%) |
| 2 | grades x4-6, x8-14, x20-50; B1 batch window = onset to peak | 3 / 8 | 8 / 16 | 10 / 16 | 6 / 20 | 3, 2, 3 | 1, 1, 4 | 15 of 24 (63%) |
| 3 | high also starts in the day; D2 volume x6; B1 onset back-extrapolated | 3 / 4 | 9 / 15 | 12 / 18 | 10 / 17 | 3, 2, 3 | 2, 2, 1 | 22 of 24 (92%) |
| 4 | layout (28 day + 14 night slots, 4 high at night); Page onset; B1 floor 24 | 4 / 5 | 7 / 18 | 13 / 20 | 13 / 20 | 2, 2, 2 | 4, 4, 1 | 15 of 24 (62.5%) |
| 5 | participant skew 21..7 (debtor), creditor weights, weekend dip with pay-day lifts (realism only; [pass 5 note](2026-12-05-rtr-pass5-skew-weekend.md)) | 3 / 7 | 6 / 18 | 14 / 19 | 13 / 17 | 2, 2, 2 | 3, 2, 2 | 14 of 24 (58.3%) |

Pass 4 against the ranges: dev B0 4 (3-7, met). B0 7, 13, 13 (12-21: cal-1 misses). B0
false findings 2, 2, 2 (at least 2, met). B1 18, 20, 20 (floor 24: all three miss). B1
false findings 4, 4, 1 (at most 1: two miss). B0 on high 62.5% (at least 90%: miss). B0 is
above 21 on no seed. STOP RULE: B1 is below 24 on every cal seed, so pass 4 stops here. No
tuning was done after it. The hashes in `calibration.json` are those of the final files (pass 4).

Miss reasons (count of incidents; "grade" and "period" each add up to the reason total;
period = day or night start; median start error in minutes over answers with the right
issuer).

Pass 3 diagnosis (the generator and baselines of pass 3, run before pass 4 changed them;
G1, G2, G3 = low, medium, high):

| Run | Baseline | no_finding | wrong_issuer | start_off | median err |
|---|---|---|---|---|---|
| dev | B0 | 3 (G1 1, G2 2; day 1, night 2) | 1 (G1; day) | 3 (G1 1, G2 2; day 1, night 2) | 38.5 |
| dev | B1 | 0 | 1 (G3; day) | 5 (G1 1, G2 4; day 1, night 4) | 7.0 |
| cal-1 | B0 | 12 (G1 6, G2 6; day 6, night 6) | 0 | 9 (G1 1, G2 6, G3 2; day 4, night 5) | 4.5 |
| cal-1 | B1 | 3 (G1 1, G2 1, G3 1; day 2, night 1) | 2 (G1 1, G2 1; day 1, night 1) | 10 (G1 2, G2 7, G3 1; day 4, night 6) | 5.0 |
| cal-2 | B0 | 10 (G1 5, G2 5; day 6, night 4) | 0 | 8 (G1 3, G2 5; day 4, night 4) | 2.5 |
| cal-2 | B1 | 2 (G1 1, G2 1; day 1, night 1) | 2 (G1 1, G2 1; day 2) | 8 (G1 3, G2 5; day 3, night 5) | 3.0 |
| cal-3 | B0 | 11 (G1 4, G2 7; day 6, night 5) | 3 (G1 2, G2 1; day 2, night 1) | 6 (G1 1, G2 5; day 3, night 3) | 3.0 |
| cal-3 | B1 | 5 (G1 3, G2 2; day 3, night 2) | 1 (G2; night) | 7 (G1 1, G2 6; day 2, night 5) | 2.0 |

Pass 4 (final):

| Run | Baseline | no_finding | wrong_issuer | start_off | median err |
|---|---|---|---|---|---|
| dev | B0 | 3 (low 2, medium 1; day 3) | 0 | 3 (medium 2, high 1; day 2, night 1) | 4.0 |
| dev | B1 | 1 (medium; day) | 2 (low; day) | 2 (low 1, medium 1; day 2) | 3.0 |
| cal-1 | B0 | 12 (low 8, medium 4; day 12) | 0 | 11 (medium 6, high 5; day 7, night 4) | 13.0 |
| cal-1 | B1 | 2 (low 1, high 1; day 1, night 1) | 4 (medium 3, high 1; day 4) | 6 (low 4, medium 2; day 6) | 2.0 |
| cal-2 | B0 | 9 (low 5, medium 3, high 1; day 8, night 1) | 1 (low; day) | 7 (low 1, medium 5, high 1; day 6, night 1) | 3.0 |
| cal-2 | B1 | 0 | 4 (low 2, medium 2; day 4) | 6 (low 2, medium 2, high 2; day 4, night 2) | 2.0 |
| cal-3 | B0 | 10 (low 6, medium 3, high 1; day 9, night 1) | 2 (low 1, high 1; day 1, night 1) | 5 (low 1, medium 4; day 5) | 2.0 |
| cal-3 | B1 | 3 (low; day) | 2 (low 1, high 1; day 1, night 1) | 5 (low 2, medium 2, high 1; day 4, night 1) | 3.0 |

Reading the pass 4 table. Most B1 misses are start_off and wrong_issuer, not no_finding:
the CUSUM sees most incidents but dates them late or credits a neighbour's excursion. B0
misses are mostly no_finding for low grade (too few events in 5-minute buckets) and
start_off for medium and high (the first flagged bucket comes late). Most misses are now
day misses because 26 of 30 incidents start in the day.

### Circularity disclosure

The generator was calibrated in 4 passes on throwaway seeds (cal-1..3 and dev). None used
the sealed salt, the agent or its prompt. Passes 1-3 raised effect sizes after we saw the
B0 and B1 scores. Pass 4 moved incident starts mainly into business hours, changed the B1
onset method, and lowered the B1 reachability floor from 26 to 24 (the ADR bar). This was
decided and written down before pass 4 ran. The difficulty is therefore chosen, not
natural. Even so, pass 4 did not reach the ADR bar: B1 scored 18, 20 and 20 of 30 on the
three cal seeds, and B1 gave 4, 4 and 1 false findings. The set is therefore not shown to
be solvable at the ADR bar by a tuned statistical method, and that question stays open
for the owner and the design agent. It does not show that an LLM beats well-built rules,
or how either performs on real traffic.

Pass 5 changes realism, not difficulty: it added a participant skew and a weekend dip with
pay-day lifts and nothing else, and it was run once with no tuning (see the pass 5 note).
The pass 4 numbers stay published in `calibration-pass4.json`.


## Outcome (2026-12-05)

The pre-registered ranges were NOT met on pass 4. Every miss:
- B1 correct: 18, 20 and 20 of 30 against a floor of 24 (all three cal seeds).
- B1 false findings: 4, 4 and 1 against at most 1 (cal-1 and cal-2 miss).
- B0 on cal-1: 7 of 30 against 12-21.
- B0 on high grade: 15 of 24 = 62.5% against at least 90%.
Met: dev B0 4 (3-7); B0 cal-2 13 and cal-3 13 (12-21); B0 false findings 2, 2, 2 (at
least 2); B1 false findings on cal-3 (1). The stop rule fired. The owner decided on
2026-12-05: record the outcome, keep the ADR 0032 bar, tune no more, change no generator
code (pass 4).

- The ADR bar, 24 of 30 and at most 1 false finding, is unchanged. The agent may also miss
  it.
- The measured numbers are RECORDED RESULTS, not acceptance ranges. Nothing was re-tuned
  after seeing them.
- The E1 claim is: "No rule we built reaches the bar; the eval tests whether the agent
  beats our best rule (B1 18-20 of 30) and the shipped detector (B0). A published miss is
  allowed (ADR 0032 Consequences 7)."
- `calibration.json` stores `preregistered_met` flags (false for each miss above). A test
  recomputes them from the scores and compares, and another test holds the scores to the
  observed envelope. This is the PASS 4 envelope: B0 cal 7-13, B1 cal 18-20, dev B0 4,
  dev B1 5. The pass 5 envelope (B0 cal 6-14, B1 cal 17-19, dev B0 3, dev B1 7) is in the
  [pass 5 note](2026-12-05-rtr-pass5-skew-weekend.md). A regenerated file
  with other numbers fails and must be explained here.

Generator changed 2026-12-05 for the three payload keys, the crash-safe truth write and the ingested_at lag only; scores re-run and identical; only the generator hash changed.

## Open items

- For 18.6: the agent needs named tools for an all-issuer comparison, distinct creditor
  accounts and a 1-minute series, before the prompt freeze. Without them the decoys D1 and
  D2 cannot be told apart from incidents.
- For the 18.8 report: publish B0, B1 and the agent on the same 35 investigations (30
  incidents and 5 clean windows); publish `calibration.json`; include the circularity
  paragraph above.
