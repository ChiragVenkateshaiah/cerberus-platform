# Plan: eval-window caps for the first live eval (ADR 0048)

Date: 2026-12-26. Status: built in PR #497 on the fake model. No live call has been made.
Marks: (V) read in a file on 2026-12-26; (U) not checked.

## Question

The first live eval of a model is 20 scripted sessions (ADR 0039 D7). Do the console spend caps let it run?

## Facts

- (V) Console caps (`agents/cerberus_core/ledger.py`): session $0.10, turn $0.06, day $0.30, month `{"2026-12": 1.00}`, every other month closed.
- (V) ADR 0039 D7 estimates the eval at $2.00 at the session cap and about $1.40 at the ADR 0035 estimate of $0.07 (U).
- (V) The December AI lines are $3 for the E1 eval and $1 for the console, $4 in all, inside the ADR 0037 budget of $20 a month.
- (V) The day cap holds about four sessions and the month cap $1.00, so one run does not fit. A capped run stops and still writes its run record. One record exists for each UTC day.
- (V) The December money exception ends 2026-12-31 (`docs/adr-status.md`).

## Options

- **A. An eval window with its own caps (chosen).** The eval route gets a day cap of $2.00 and a December month cap of $2.00. Console use keeps its caps. One ledger.
- **B. Daily chunks.** Keep the caps and make the eval tool resume across days. The December month cap still cannot cover the run, so it needs January and a new money OK.
- **C. Decide later.** No eval can run.

## Owner answer

2026-12-26: "Raise caps for one eval window" (option A).

## Build (PR #497)

- A `Caps` set in the core ledger and gate: `CONSOLE_CAPS` and `EVAL_CAPS` (committed, dated). Only `eval_inv --live` passes `EVAL_CAPS`; a closure test keeps the console server files from naming it.
- Hardening found in review: a non-blocking open of the eval lock file, refusal of duplicate keys in ledger rows, a reset that publishes the seal only after the ledger link succeeds, and a first-start race fix in the seal check.
- Tests, a Sonnet security review, and the ADR 0048 record.

## Real numbers

- Day sums count both routes. A day and December each cannot pass $2.00 in total. The day cap no longer limits an eval day below the month cap, so the real maximum is the month cap plus about $0.02 of settle overshoot (U on prices).
- Twenty sessions at $1.40 to $2.00 fit one UTC day at a $2.00 day cap. The eval tool runs in one pass and cannot resume across days, so the run needs one UTC day. It must start by 2026-12-30 to finish inside the December exception, or the owner gives a new dated OK. Owner answer 2026-12-26: "One-day eval: day cap $2.00".
- At the assumed prices a worst-case call is about $0.0188 and about 14 typical settled calls fit under the $0.10 session cap (U).

## Not decided here

The eval session cap (open point in ADR 0048 D7); the dated money OK; prices and the profile id.
