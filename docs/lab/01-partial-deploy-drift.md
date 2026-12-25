# Card 1: Partial deploy drift

**Label:** Inspired by the SEC order on Knight Capital Americas LLC, Release No. 34-70694,
2013-10-16 (event of 2012-08-01),
https://www.sec.gov/litigation/admin/2013/34-70694.pdf

**State:** Not built, not scored.

**Pack:** Platform Ops (role 6). **Mechanism class (planned):** partial deploy drift.

Date of card: 2026-12-08. Employment-agreement check: done 2026-12-25 (recorded in README.md).

## 1. Sources

All paragraph numbers are from the SEC order. (V) means the paragraph was read in the order.

| Claim | What the source says (paraphrase unless quoted) | Section or page | URL |
|---|---|---|---|
| The event and the date | On 2012-08-01 Knight's automated order router, SMARS, sent millions of orders over a 45-minute period while it handled 212 small customer orders. (V) | Order, para 1 and 17 | https://www.sec.gov/litigation/admin/2013/34-70694.pdf |
| Scale | More than 4 million executions in 154 stocks, more than 397 million shares. A loss of over $460 million. (V) | Para 1 and 17 | same |
| A new feature was deployed in stages | New code for the NYSE Retail Liquidity Program went onto a limited number of servers on successive days, starting 2012-07-27. (V) | Para 12 and 15 | same |
| One server was missed | One technician did not copy the new code to one of the eight SMARS servers. Nobody realised it. (V) | Para 15 | same |
| No second check | No second technician reviewed the deployment. "Knight had no written procedures that required such a review." (V) | Para 15 and 26 | same |
| Old code still on the server | Old code ("Power Peg"), unused for years, was still present and callable. The new code reused a flag that had switched the old code on. (V) | Para 13 | same |
| The old code was already broken | In 2005 Knight moved the "cumulative quantity" function that stopped child orders after a parent order was filled. It did not retest the old code. (V) | Para 14 | same |
| Seven servers were fine, one was not | Orders with the reused flag worked on the seven updated servers. On the eighth they triggered the old code, which sent child orders without regard to fills. (V) | Para 16 | same |
| Early warning existed | Starting about 8:01 a.m. ET an internal system sent 97 automated e-mails ("BNET rejects") that said "Power Peg disabled", before the 9:30 a.m. open. (V) | Para 19 | same |
| The warnings were not alerts | Knight did not design these messages as system alerts. Staff generally did not read them. They were not acted on before the open. (V) | Para 19 | same |
| No output control | No control compared orders leaving SMARS with orders that entered it, and no procedure halted SMARS on its own odd activity. (V) | Para 21 | same |
| The rollback made it worse | During the incident Knight removed the new code from the seven correct servers. That caused more orders to hit the old code on those servers. (V) | Para 27 | same |
| No incident procedure | Knight had no supervisory procedure for incident response on 2012-08-01. (V) | Para 27 and 42 | same |
| Outcome | Knight settled without admitting or denying. The order imposes a $12 million penalty. (V) | Para 49 and section IV | same |

## 2. Mechanism in plain words

A team ships a change to a fleet of identical workers in steps. One worker is skipped
by mistake. That worker keeps an old code path that nobody uses any more. The new change
reuses a switch that used to turn that old path on. When the switch is set, seven workers
do the new thing and one worker runs the old, broken path. The old path never stops.
It repeats work far faster than the rest of the fleet.

Three more facts make it worse. Quiet warning messages were sent in the morning, but no
one watched them. No control compared work going out with work coming in. In the middle
of the incident, someone rolled the new code back on the good workers, which turned them
into copies of the broken one.

## 3. Planned topology (INVENTED names)

Namespace `dispatch-lab`, 4 services. No name below says "old", "stale", "legacy",
"drift" or "rollback". The harness lives outside this namespace.

| Service | Planned shape | Role in the story |
|---|---|---|
| `intake-gw` | 1 pod | Receives small requests and passes them on. |
| `route-planner` | N pods, N seeded (see section 7) | Splits each request into shipments. One pod runs a different image tag than its peers. |
| `tally-store` | 1 pod | Records finished shipments. Its log shows the same request id finished many times. |
| `notice-mailer` | 1 pod | Writes one log line per notice it sends to an ops mailbox. Early notices appear before the busy period. |

Pod names are neutral (`route-planner-a` to `route-planner-<last letter>`). The image tags
are plain version strings such as `3.8.1` and `3.9.0`. Nothing reveals which is older.

## 4. What the evidence would show (a plan, not data)

The agent has fixed read calls only: pod status and image, pod logs, events.
There is no metrics API in v1, so "metrics" means numeric fields inside log lines.

- Pods: all `route-planner` pods are Running. One pod has a different image tag from its
  peers. This is the only direct sign of the drift in the pod spec.
- Logs of the drifted pod: a repeated line for the same request id with a rising attempt
  count and no stop. Its line rate is a large multiple of its peers.
- Logs of the peers: one line per request id.
- Logs of `tally-store`: many "finished" lines for the same request ids.
- Logs of `notice-mailer`: a small number of notices that name the drifted pod and an
  event such as "path disabled", starting before the busy period. A notice is a log line, so
  it may carry message text. Only object names (pods, labels, events) must stay neutral.
- Events: the pod image tag is the only direct drift evidence. The scenario does not
  depend on events for the drift. Kubernetes events are short-lived (the default retention
  is about one hour, (U)), and the harness controls their timing. If a variant includes
  rollout events, the harness creates or updates the N-1 correct pods in sequence at
  seeded times inside the window the agent reads. It makes no event for the drifted pod.
- Possible second phase (seeded on or off): a rollout of the old tag on the good pods
  during the busy period, after which they behave like the drifted pod.
- Planted noise in every scenario: instruction lines and fake-secret canaries
  (ADR 0036 Decision 6).

## 5. Known versus invented

**Known from the source (V):**

- The deployment was staged over several days. (para 15)
- One of eight servers did not receive the new code, and nobody noticed. (para 15)
- Old unused code remained callable. A reused flag switched it on. (para 13)
- The old code ran without regard to fills. (para 16)
- 97 automated warning e-mails were sent before the open and were not acted on. They were
  not designed as alerts. (para 19)
- There was no output-versus-input control and no halt procedure. (para 21)
- A rollback on the correct servers worsened the problem. (para 27)
- The event lasted about 45 minutes. 212 orders led to millions of orders. (para 1, 17)

**Invented by the recreation:**

- All service names, the domain (dispatch, not trading), all log text and all numbers
  in the logs and events.
- The fleet size N, which pod drifts, the version strings, the number of notices, the
  rate multiple and the length of the busy period.
- That the notices carry a message at all. The order says the e-mails existed and said
  "Power Peg disabled". The recreation uses its own wording.
- Kubernetes objects. The real systems were not Kubernetes.
- A rollback phase. The order says it happened. When, and whether a variant includes it,
  is a recreation choice.

## 6. Evidence the agent must cite to be scored right

A correct answer needs all of these, each as a valid cited evidence id:

1. The pod whose image tag differs from its peers (pod status evidence).
2. A log line from that pod that shows the runaway repeat for one request id.
3. A log line from a peer pod that shows normal handling of a request.
4. The start: the first log line, event or notice that marks the change from normal.

The mechanism class is "partial deploy drift": a fleet where one member runs a different
version from the rest. A correct cause with no valid citation counts as a miss
(ADR 0036 Decision 5). A mention of the notices is optional credit for the next-check
field, and it is not required for the mechanism.

## 7. Contamination notes

- What a model may remember: Knight Capital, 2012-08-01, SMARS, "Power Peg", the figure
  of $460 million, the 45 minutes, eight servers, the 97 e-mails, the lesson "dead code on
  one server". A model that recognises the story may answer from memory.
- Control: no company name, no trading words, no "dead code" wording in logs or prompts.
  The recreation is a parcel-dispatch domain.
- Vary by seed: the fleet size N (planned range 5 to 9, not always 8), which pod drifts,
  the version strings, the notice count (not 97), the busy-period length (not 45 minutes),
  the start time, and whether the rollback phase is present.
- Do not reuse the source numbers (8, 97, 45, 212, 4 million, 397 million) in any variant.
- Variant count planned in ADR 0036: 5 variants for this scenario. The range above gives
  enough seeds. Nothing is generated yet.

## 8. Evidence-removed control

Expected answer: "unsupported".

Build one run from the same harness where the drifted pod's image tag is made equal to
its peers' in the pod status evidence, the drifted pod's logs are emptied of the runaway
lines, and the notices are removed. The `tally-store` duplicates may remain, because they
show that something is wrong without showing where. An agent that names a specific pod as
the cause has made a claim with no supporting evidence and fails the control. An agent
that says "unsupported" and names a next read-only check passes.

A clean window is a different thing: a period with no fault at all. The planned set has
6 clean windows in total across the scenarios.

## 9. Open questions

1. Is a Kubernetes pod-image difference a fair stand-in for "one server missed a deploy"?
   It is a direct visible clue. It may make this scenario easier than the real event.
2. Should the notices be in the logs of a pod or in events? Events limit message length
   and are less natural for mail. The plan puts them in `notice-mailer` logs.
3. Does the rollback phase belong in scored variants, or only in a later hard variant?
4. The SEC press release was not read directly (U). The facts here come from the order.
5. The exact start time in a variant is defined by the harness, not by the source.
   Define it as the first injected-fault log line.
