# E1 demo script (offline draft)

Customer: Kelvora Digital Bank (fictional). Engagement: E1, RTR participant readiness (src: ADR 0032 Status).

Status: offline draft, written 2026-12-17, before any live run. The live run has not happened. Every number on screen is a placeholder until the live output exists. The recording is owner work. This draft does not record.

Length: 2 to 3 minutes, through the console terminal (src: docs/plans/2026-11-27-fde-engagements.md, section 2, artifact 6; ADR 0041).

## Open questions for the owner

Answer these before the shot list is final.

1. Source of the on-screen data. Option A: committed reports and recorded data. Option B: live output captured in 18.9, before the destroy removes the live stack. The owner decides. (src: docs/engagements/e1-rtr/brief.md, Constraints: the root tears down to $0)
2. There is no always-on demo. The stack is removed after the live run, so the demo reads what Option A or Option B gives. (src: docs/engagements/e1-rtr/brief.md, Constraints)
3. The evaluation bar. ADR 0041 says the ADR 0039 D7 evaluation bar applies before any demo, screenshot or post. The owner decides whether that bar is met before recording. (src: docs/adr/0041-console-terminal-client.md)
4. Whether the terminal client shows triage findings and misses is unverified (U). Check it in the 21.15 build. (src: docs/adr/0041-console-terminal-client.md)

## Shot 1: title card (about 10 seconds)

On screen: "Kelvora Digital Bank (fictional)", the engagement name and the date.

Narration:

- This is Kelvora Digital Bank. Kelvora is fictional.
- Its payments and its incidents are synthetic.

## Shot 2: start the terminal client (about 20 seconds)

Command:

```
make tui
```

Narration:

- The terminal client runs on the local console server.
- It holds no AWS or Bedrock credentials.

## Shot 3: one detected incident (about 40 seconds)

On screen:

- Window id: [[LIVE: detected window id, an answered record under ~/.cerberus/e1-answers/<run_id>/]]
- Issuer named: [[LIVE: issuer named, the same record, issuer field]]
- Start named: [[LIVE: start named, the same record, start field]]
- Agent median start error: [[LIVE: agent median start error, make triage-report, agent row]]

Narration:

- The rules flag a window.
- The agent reads aggregates only.
- It names the issuer and the start time. Every number it states has a citation.

## Shot 4: one miss (about 30 seconds)

On screen: [[LIVE: miss row, make triage-report, first row of Every agent miss]]

Narration:

- This one is a miss. We show it.
- A miss counts against the bar. It is not run again.

## Shot 5: the residency line (about 20 seconds)

Command (owner-run, read-only; needs the three bucket variables set; no RUN_ID; src: Makefile, rtr-residency target):

```
make rtr-residency
```

On screen: [[LIVE: residency_result, make rtr-residency]]

Narration:

- The residency check reports where data at rest sits. Read the live result on screen.
- The check names any Region it skips.
- Inference runs in a Region that AWS picks. That limit is stated, not hidden.

## Shot 6: close (about 15 seconds)

Narration:

- The truth and the salt are published after both model rows are scored.
- The stack is then removed.

## Sources

| Claim | Status | Source |
| --- | --- | --- |
| Kelvora Digital Bank is fictional | V | docs/engagements/e1-rtr/brief.md, Customer |
| Length 2 to 3 minutes; demo is artifact 6 | V | docs/plans/2026-11-27-fde-engagements.md, section 2 |
| Terminal client runs with `make tui` from source | V | Makefile, tui target; docs/adr/0041-console-terminal-client.md |
| The terminal client never holds AWS or Bedrock credentials | V | docs/adr/0041-console-terminal-client.md |
| The root tears down to $0 | V | docs/engagements/e1-rtr/brief.md, Constraints |
| The ADR 0039 D7 evaluation bar applies before any demo | V | docs/adr/0041-console-terminal-client.md |
| The triage report prints every miss and every false finding | V | agents/triage/triage_report.py |
| `make rtr-residency` is owner-run and read-only | V | Makefile, rtr-residency target |
| The residency check names any Region it skips | V | transform/rtr/residency_check.py |
| The design puts data at rest in ca-central-1 (the live residency result is pending); the inference Region is picked by AWS | V (design) | docs/adr/0032 Decision 5 and Honest limits |
| The terminal client shows triage findings and misses | U | none; check in the 21.15 build |
| No always-on demo | U | owner direction, not in the repo |
</content>
