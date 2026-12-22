# Pre-registration: rtr generator pass 5, participant skew and weekend dip

Date: 2026-12-05. Written BEFORE any code change and BEFORE the pass 5 run. It follows
[the effects plan](2026-12-05-rtr-generator-effects.md) and ADR 0032 (Decisions 2, 3, 9 and
the payload Amendment). No ADR text changes. Marks: (V) verified in a file; (U) unverified.
## Decision (owner, 2026-12-05)
Pass 5 holds two changes only: (1) a moderate participant skew, largest to smallest about
3:1; (2) a weekend dip with pay-day lifts. One calibration re-run. Pass 4 and pass 5 are both
published. No tuning to chase ranges. The ADR 0032 bar (24 of 30, at most 1 false finding)
does not move. No new payload keys; envelope and key sets unchanged.

Out of pass 5, "later, only by a new owner decision": latency shape, account structure, reason
codes, duplicates, id formats and remittance variety.
## Facts (audit of the generator on origin/main, V)
- Participants p01..p08 have equal shares (about 12.5%). The debtor comes from the `cell`
  draw with equal issuer weight. The creditor is `(d + 1 + int(u("creditor") * 7)) % 8`:
  uniform, never the debtor.
- `day_counts(total)` splits N flat (7,143 or 7,142 a day at 100k). Weekends equal weekdays.
  The hour shape `HOUR_WEIGHTS` does not change.
- The window is 14 UTC days from Mon 23 Nov (day 0). Fridays: 27 Nov, 4 Dec. Month end: Mon
  30 Nov and Tue 1 Dec. The 15th is not in the window.
## Fixed decisions (before any code; all public integer constants)
1. Debtor weights, p01..p08, sum 100: 21, 16, 14, 12, 11, 10, 9, 7. Max:min = 3.0:1.
2. Creditor weights, p01..p08, sum 100, a different order: 17, 19, 10, 14, 8, 12, 7, 13.
   Max:min = 2.7:1. A separate list, so the creditor share is not a copy of the debtor share.
   The creditor is drawn from the weights of the other 7 participants (the debtor's weight is
   removed), so debtor == creditor never happens. The marginal share differs a little.
3. Weekday table, in hundredths, plausibility values (U): Mon-Thu 100, Fri 110, Sat 70, Sun 65.
   Weekdays are UTC days, the same as the window days (Toronto is 5 h off; ignored, U).
4. Pay-day lifts (multiplied on the table): +20% on Fri 27 Nov and Fri 4 Dec (two Fridays
   14 days apart fit one biweekly pay cycle, U). +15% on Mon 30 Nov and Tue 1 Dec (month end
   and month start; rent and bills, U). No lift for the 15th: it is not in the window.
5. Day weights, days 0-13 (hundredths): 100, 100, 100, 100, 132, 70, 65, 115, 115, 100, 100,
   132, 70, 65. Sum 1364. (132 = 110 x 1.20; 115 = 100 x 1.15.)
6. Per-day totals stay a function of N. `N_day = floor(N x w_day / 1364)`. The remainder
   `N - sum(floor)` goes one payment each to the days with the largest fractional part; ties go
   to the lower day. So `sum(N_day) = N` for every N, and the split is deterministic.
   At 100k: about 7,331 on a plain weekday, 9,677 on a pay Friday, 5,132 on a Saturday and
   4,765 on a Sunday (hand arithmetic, to be tested).
7. Debtor draw. In `day_table` the cell weight becomes `HOUR_WEIGHTS[h] x vol[d][day][h] x
   debtor_weight[d]` (all integers, no float). The D2 bulk multiplier is unchanged.
## What stays value-identical
- Every existing hash label and its use. Incident, decoy and noise model, `plan_layout`, the
  slot layout, grades, onsets, and the pairing seeds (`pair_incidents`, `|r<n>` redraw).
- `truth.json` for the same seed, run id and N: byte-identical (expected; to be tested). It
  holds the layout and the fraud list, and the fraud draw depends on `(base, i)` only.
- Per fixed (run, i): `message_id`, `end_to_end_id`, `uetr`, `remittance_text`. The amount
  too, where neither run flags a pattern amount (U: that flag uses the issuer-day rate).
- Key sets, envelope v1, `event_id` inputs, bronze layout, manifest.
## What changes
- The volume weights and the participant draw only. Hash labels REUSED: `cell` (now weighted by
  the debtor weight, so the minute placement of a payment moves), `creditor` (now mapped through
  the creditor weights), `ms`, `dslot`, `cslot`, `st`, `slow` and the others unchanged.
- NEW hash labels: none. The new inputs are constants, not draws. A reviewer can check this
  with a diff: no new `u(...)` or `hex_of(...)` label string.
- Because `N_day` moves, payment i can land on another day. Its day, minute, debtor,
  creditor, accounts, status, latency and settlement date can differ. Effects still apply
  by issuer and minute through `Model.rates`.
## Leak rules
- The weights are public constants and do not depend on the truth, the seed or the labels.
- The slot layout and the incident placement must not move (`truth.json` check above).
- Incidents on a low-share issuer (7% against 12.5%) or on a weekend day (0.65-0.70 of a
  weekday) will have fewer events. That is expected. It is recorded and NOT tuned.
## Pre-registered EXPECTATIONS (direction only; NOT acceptance ranges)
- B0 and B1 correct counts may fall. False findings may rise. Reason: fewer events on small
  issuers and at weekends give weaker Poisson tails and noisier CUSUM. This is an expectation
  written before the run, not a threshold. Any result is published as it is.
- Reporting. One table, pass 4 against pass 5, for dev and cal-1..3: B0 correct, B1 correct,
  false findings (B0, B1), misses by reason (no_finding, wrong_issuer, start_off) and by grade.
  Two more tables: misses by reason by issuer-share tercile (3 largest debtor weights, 2
  middle, 3 smallest) and by weekday against weekend start. They show the realism cost.
## STOP RULE
Pass 5 is final. If the generator tests or the leak tests fail, fix the code, not this plan. No
second realism pass, no weight change and no range change without a new owner decision. Pass 4
results stay published. `calibration.json` and the generator hash carry the pass 5 run. The
pass 4 numbers are kept below and in the effects plan iteration log.
## Pass 4 (final), kept as published
Correct of 30 per cal seed (dev of 10). False = clean windows with a finding (5; dev 2). (V)

| Run | B0 correct | B1 correct | B0 false | B1 false |
|---|---|---|---|---|
| dev | 4 | 5 | 1 | 2 |
| cal-1 | 7 | 18 | 2 | 4 |
| cal-2 | 13 | 20 | 2 | 4 |
| cal-3 | 13 | 20 | 2 | 1 |

B0 on high grade: 15 of 24 (62.5%). Misses as no_finding / wrong_issuer / start_off, B0 then B1:
dev 3/0/3 and 1/2/2; cal-1 12/0/11 and 2/4/6; cal-2 9/1/7 and 0/4/6; cal-3 10/2/5 and 3/2/5.
The grade and day/night split is in the effects plan "Pass 4 (final)" table.
## Build steps (executor, after the owner starts the build)
1. In `generate_rtr.py` add constants `DEBTOR_WEIGHTS`, `CREDITOR_WEIGHTS`, `DAY_WEIGHTS`.
2. Change `day_counts` to the largest-remainder split by `DAY_WEIGHTS`. Change `day_table` to
   multiply the debtor weight. Change the creditor pick to the weighted draw without the debtor.
3. Tests (in `transform/rtr/tests`): debtor and creditor shares inside a band around the lists
   (at 100k, within 1.5 points, U: set from the arithmetic, not from a run); weekday ratios
   (Sat 0.70, Sun 0.65, Fri 27 Nov and 4 Dec 1.32, 30 Nov and 1 Dec 1.15, against a plain
   weekday); `sum(N_day) = N` for small, prime and large N; no debtor == creditor on 100k
   payments; determinism (two runs, same bytes); `truth.json` sha256 equal before and after;
   fixed (run, i) fields unchanged as listed; existing leak tests green; no new hash label.
4. `make verify`. Fix code, not tests.
5. `make rtr-calibrate` ONCE. Store the result in `calibration.json` with the new generator
   hash. Set the `test_calibration.py` envelope to the pass 5 numbers.
6. Add the pass 5 row and the three tables to the effects plan; keep the pass 4 numbers. Add
   one sentence to the circularity paragraph: pass 5 changes realism, not difficulty.
## Review checks
- No new hash label; no change to `plan_layout`, `pair_incidents`, the effect model,
  `baselines.py` or `calibrate.py`.
- Weights, table and lifts equal this note. Sums are 100, 100 and 1364.
- `truth.json` hash equal; key sets equal; ADR 0032 text unchanged.
- One calibration run. No tuning. Reported tables match `calibration.json`.

## Result (pass 5)

Recorded 2026-12-05 from one `make rtr-calibrate` run on generator version 4. No tuning, no
second run, no generator change after the numbers. The numbers are in `calibration.json`
(pass 5); the frozen pass 4 record is `calibration-pass4.json`. (V)

Correct of 30 per cal seed (dev of 10). False = clean windows with a finding (5; dev 2).

| Run | B0 correct (4 / 5) | B1 correct (4 / 5) | B0 false (4 / 5) | B1 false (4 / 5) |
|---|---|---|---|---|
| dev | 4 / 3 | 5 / 7 | 1 / 1 | 2 / 2 |
| cal-1 | 7 / 6 | 18 / 18 | 2 / 2 | 4 / 3 |
| cal-2 | 13 / 14 | 20 / 19 | 2 / 2 | 4 / 2 |
| cal-3 | 13 / 13 | 20 / 17 | 2 / 2 | 1 / 2 |

B0 on high grade: 14 of 24 (58.3%) against 15 of 24 (62.5%) in pass 4.

Misses as no_finding / wrong_issuer / start_off (B0 then B1). Pass 4 is from the section
above. Grades are for pass 5 (misses by grade: high / medium / low).

| Run | Pass 4 B0 | Pass 5 B0 (grade) | Pass 4 B1 | Pass 5 B1 (grade) |
|---|---|---|---|---|
| dev | 3/0/3 | 3/1/3 (1/3/3) | 1/2/2 | 0/1/2 (1/0/2) |
| cal-1 | 12/0/11 | 11/0/13 (5/11/8) | 2/4/6 | 5/1/6 (3/6/3) |
| cal-2 | 9/1/7 | 7/1/8 (3/6/7) | 0/4/6 | 2/1/8 (2/4/5) |
| cal-3 | 10/2/5 | 14/2/1 (2/7/8) | 3/2/5 | 1/3/9 (2/5/6) |

Tercile split, cal-1..3 together (90 incidents). Terciles by debtor weight: large p01-p03
(21, 16, 14), middle p04-p05, small p06-p08 (10, 9, 7). Pass 4 has no split: the fields were
added to `calibrate.py` for pass 5 and pass 4 was not re-run. Misses are no_finding /
wrong_issuer / start_off.

| Tercile | Incidents | B0 misses | B0 miss rate | B1 misses | B1 miss rate |
|---|---|---|---|---|---|
| large | 33 | 14 (6/1/7) | 42% | 8 (3/1/4) | 24% |
| middle | 23 | 15 (10/0/5) | 65% | 8 (2/3/3) | 35% |
| small | 34 | 28 (16/2/10) | 82% | 20 (3/1/16) | 59% |

Weekday against weekend start (Sat or Sun UTC day), cal-1..3 together:

| Start | Incidents | B0 misses | B0 miss rate | B1 misses | B1 miss rate |
|---|---|---|---|---|---|
| weekday | 68 | 45 (23/3/19) | 66% | 30 (6/5/19) | 44% |
| weekend | 22 | 12 (9/0/3) | 55% | 6 (2/0/4) | 27% |

Dev (10 incidents) is in `calibration.json`; its split is too small to read.

Pre-registered flags (recorded, not tuned). Met: dev B0 3 (3-7); B0 cal-2 14 and cal-3 13
(12-21); B0 false findings 2, 2, 2 (at least 2). Missed: B0 cal-1 6 (12-21); B1 at least
24 on all three cal seeds (18, 19, 17); B1 false findings at most 1 on all three (3, 2, 2);
B0 on high at least 90% (58.3%). The ADR 0032 bar (24 of 30, at most 1 false finding) is
not met by B1; unchanged from pass 4.

### What the realism cost (plain reading)

- The totals barely moved. B0 correct on the cal seeds: 33 in pass 4, 33 in pass 5. B1:
  58 in pass 4, 54 in pass 5 (4 fewer, all on cal-2 and cal-3). B1 false findings on the cal
  seeds: 9 in pass 4, 7 in pass 5. With 30 incidents a seed, a change of 1 to 3 is inside the
  noise we have not measured (U). No claim of an effect either way.
- The expectation "false findings may rise" did not show: B0 false is 2, 2, 2 in both passes,
  and B1 false fell from 9 to 7.
- The skew shows where it was expected. Small issuers (7-10% of debtor volume) are missed far
  more than large ones: B0 82% against 42%, B1 59% against 24%. B1 misses on small issuers
  are mostly start_off (16 of 20): the CUSUM sees the issuer but dates it late.
- The weekend did not make things worse in this run: miss rates are lower for weekend
  starts (B0 55%, B1 27%) than for weekday starts (66%, 44%). Only 22 incidents started on a
  weekend, so this is a small count (U).
- Timing (U, observed in the build sandbox, not in any repo file): about 350 s to generate each
  2M set (344-361 s) and 33-36 s to score it; the whole `make rtr-calibrate` took about 27
  minutes. The pass 4 time was not recorded in the
  repo; the `calibrate.py` header says "about 4 minutes a run" (V), so generation is slower
  than that figure, but the pass 4 figure was not measured here (U).
