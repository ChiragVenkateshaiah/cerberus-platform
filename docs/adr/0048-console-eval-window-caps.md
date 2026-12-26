# 48. Console: eval-window spend caps for the first live eval

Date: 2026-12-26

## Status

Accepted (2026-12-26). The owner chose this on 2026-12-26 from the options below: "Raise caps for one
eval window". Design and build are in PR #497. Nothing is called live yet: prices, the profile id and the
dated money OK are still missing. Amended 2026-12-26 after a review found that the eval tool runs in one pass and
cannot resume across days: the owner answered "One-day eval: day cap $2.00", so the day cap is $2.00 (D1, D3, D4, D6).

The facts and steps are in [the plan](../plans/2026-12-26-console-eval-window-caps.md). Marks: (V) verified from a file on 2026-12-26; (U) unverified.

This ADR amends [ADR 0039](0039-console-investigator.md) D6 and D7 by name, for the eval route only.
It does not change the ADR 0035 D3 amounts for console use. ADR 0039 D7 says: "A higher line for the eval
needs an amendment and a dated owner OK; this ADR grants none." This record is that amendment, and the owner
decision above is the dated OK. The money OK window for the first live call is still a separate step.

## Context

- (V) ADR 0039 D6 fixes the console caps: session $0.10, turn $0.06, day $0.30, and a month table
  `{"2026-12": 1.00}` with every other month closed (`agents/cerberus_core/ledger.py`).
- (V) ADR 0039 D7 requires 20 scripted live sessions per model, and estimates them at $2.00 at the session
  cap and about $1.40 at the ADR 0035 estimate of $0.07 (U).
- (V) The December AI lines are $3 for the E1 eval and $1 for the console, $4 in all, inside the ADR 0037 budget
  of $20 a month.
- (V) One run cannot fit the console caps: the day cap holds about four sessions and the month cap $1.00.
  A run that reaches a cap stops, and one run record exists for each UTC day.
- The December money exception ends 2026-12-31 (adr-status), so the eval needs a window that ends in December.

## Decision

1. **D1. Two cap sets, one ledger.** The core gate and ledger take a cap set. `CONSOLE_CAPS` keeps the ADR 0039
   D6 values. `EVAL_CAPS` is used only by the eval route (`eval_inv --live`): day **$2.00** and a December month
   of **$2.00**. (Amended 2026-12-26: the day cap was $0.60; see the Status.) The session cap ($0.10) and the turn cap ($0.06) do not change. Any month not in the table
   stays closed.
2. **D2. Code only, never configurable.** Both sets are committed constants. The owner file may only lower
   limits. No request, session, model id or environment variable selects the eval caps. Only
   `console/eval_inv/__main__.py` passes `EVAL_CAPS`, and a test keeps every console server file from naming it.
3. **D3. The ledger stays one file.** Console and eval rows count together against the caps of the caller. After
   eval spend, the console has less or no month room. This is the safe direction. The caps are sums over both routes:
   a day with eval rows cannot exceed $2.00 in total, and December cannot exceed $2.00 in total.
4. **D4. The ceiling.** The settle can book up to twice the worst case, so each cap can be passed by about one
   call (about $0.02 at the ADR 0039 assumed prices, U). The day cap no longer limits an eval day below the month
   cap: the month cap of $2.00 plus about $0.02 overshoot is the real ceiling. That is inside the $3 AI line and
   the $4 December total. A torn settle row after a SIGKILL is cut by the seal-proved heal; its delta is lost, so one call can be under-booked by at most the same bound. The bound holds per call in flight only. It relies on the server's one-turn slot
   (`console/cerberus_investigator/app.py` S4) and on the eval lock. Two server processes, or a turn in flight
   when an eval starts, add overshoots.
5. **D5. The gates do not change.** The eval route still needs the dated money OK window, committed prices, a valid
   owner file, the AI-home guard and the core gate. The kill switch and the eval lock still apply. No model is
   offered until a passing eval row is committed by a pull request.
6. **D6. One-day eval.** 20 sessions at $1.40 to $2.00 fit one UTC day at a day cap of $2.00, and they fit one
   December month at $2.00. The eval tool runs in one pass and cannot resume across days, so the run needs one UTC
   day. It must start by 2026-12-30 to finish inside the December exception, or the owner gives a new dated OK.
7. **D7. Open point.** Whether one eval session finishes under the $0.10 session cap is unverified, because prices are
   null. At the assumed prices a worst-case call is about $0.0188 and 14 typical settled calls fit under $0.10. If a
   session stops with `cap_session`, the owner raises the eval session cap by a new dated decision.

## Options considered

- **Raise caps for one eval window (chosen).** A small committed change and a separate cap set for one route.
- **Run the eval in daily chunks.** Keep the caps and make the tool resume across days. The December month cap
  ($1.00) still cannot cover $1.40 to $2.00, so it needs January, a new money OK and a month-table entry anyway.
- **Decide later.** No eval can run until the decision is made.

## Consequences

- Good: the pre-registered 20-session bar of ADR 0039 D7 stays as it is, and the eval can finish in December.
- Given up: December console use after the eval, because eval rows use the shared month room.
- Risk: a second cap set is a second place for a mistake. The tests prove that the console route cannot use the eval
  caps and that the owner file cannot raise either set.

## Exit

Remove `EVAL_CAPS` and the `caps` arguments. The default is `CONSOLE_CAPS`, so console behaviour does not change.

## Acceptance evidence

| Claim | Evidence | State |
|---|---|---|
| The owner chose the eval window | The owner's answer of 2026-12-26: "Raise caps for one eval window" | recorded |
| Only the eval route uses `EVAL_CAPS` | `test_no_console_server_file_names_the_eval_caps`, `test_the_eval_cli_passes_the_eval_caps_and_a_factory_defaults_to_the_console_caps` | in PR #497 |
| Sums across both routes | a Sonnet security review probe (day, month and January) | reviewed 2026-12-26 |
| Real maximum | about $2.02 in December (D4) | computed (U on prices) |
| One-day eval (day cap $2.00) | amended 2026-12-26 after a review found that the eval tool runs in one pass and cannot resume across days; `EVAL_DAY_CAP` and `test_the_eval_day_line_is_2_00_and_the_console_day_line_is_0_30` | amended 2026-12-26 |
| First live call | prices, profile id, dated money OK | pending, owner |
