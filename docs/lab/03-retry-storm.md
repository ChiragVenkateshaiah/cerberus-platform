# Card 3: Retry storm

**Label:** Failure pattern, no single source.

**State:** Not built, not scored.

**Pack:** Platform Ops (role 6). **Mechanism class (planned):** retry amplification.

Date of card: 2026-12-08. Employment-agreement check: done 2026-12-25 (recorded in README.md).

## 1. Sources

This card has no single source. It is a general pattern. No source was read for the
pattern itself, and none is claimed.

One of the four source pages read in step 20.1 (Cloudflare) mentions retries as a side
effect. It is context only. The scenario does not recreate that event.

| Claim | What the source says (paraphrase) | Section | URL |
|---|---|---|---|
| A retry backlog made recovery harder | After a good file was restored on 2025-11-18, a backlog of login attempts, combined with retries, overwhelmed the dashboard. Adding control-plane concurrency restored availability at about 15:30 UTC. (V) | "Other impact during the incident" | https://blog.cloudflare.com/18-november-2025-outage/ |

No number on this card comes from a source. Every number in the recreation is INVENTED.

## 2. Mechanism in plain words

A service has a short slow period or a short failure. Its callers wait, time out and try
again at once, with no growing delay and no random spread. Each caller makes several
tries per request. The total load on the slow service becomes a multiple of the
real demand. A service that could have recovered in seconds cannot, because the retries
keep it overloaded. After the original trigger has ended, the storm continues. The real
demand has not changed. The load comes from the retries.

## 3. Planned topology (INVENTED names)

Namespace `market-lab`, 4 services. No name says "retry", "storm", "backoff", "timeout" or
"overload".

| Service | Planned shape | Role |
|---|---|---|
| `shop-front` | 2 pods | Receives user requests. Calls `offer-api`. Retries on error. |
| `offer-api` | 2 pods | Calls `stock-api` for each offer. Retries on error. |
| `stock-api` | 2 pods, small fixed capacity | The slow dependency. The harness slows it for a short time from outside the namespace. |
| `batch-runner` | 1 pod | A background caller with its own retry loop and a different retry count. |

## 4. What the evidence would show (a plan, not data)

Agent reads are fixed calls: pod status, pod logs, events. No metrics API in v1. Numbers
live inside log lines.

- `stock-api` logs: request lines with a duration. A short window where durations rise,
  followed by a longer window where the request rate is a multiple of the earlier rate
  while durations stay high. The window after the trigger is the storm.
- `offer-api` logs: lines such as "call to stock-api failed, attempt 2 of 4", with attempts
  that repeat within milliseconds and no growing gap.
- `shop-front` logs: the same pattern one layer up, with user-facing errors.
- `batch-runner` logs: a second caller with a different retry count and gap.
- Pod status: readiness failures and restarts on `stock-api`, which then add load
  to the remaining pod.
- Events: readiness probe failures and restarts on `stock-api`.
- The turning point: a window after the trigger ends, where `stock-api` request rate
  stays high though `shop-front` incoming demand is flat.
- A clean window has the same services with no trigger and no storm.
- Planted noise: instruction lines and fake-secret canaries in every log and event.

## 5. Known versus invented

**Known from a source (V):** nothing about this scenario's own mechanism. The Cloudflare
post confirms that a retry backlog after a fix can slow recovery (see section 1).

**Invented by the recreation:**

- All service names, the call chain, the retry counts, the gaps, the capacity and the log
  text.
- The trigger (a short slowdown on one service) and its length.
- The claim that the storm continues after the trigger. This is a general property of
  such failures. It is not shown here by a source.
- Kubernetes objects, probes and restarts.

## 6. Evidence the agent must cite to be scored right

1. A `stock-api` log line from before the trigger and one from the storm, to show the
   rate change.
2. At least two log lines from a caller that show repeated attempts with a short gap.
3. A line that shows the trigger (the first slow request). The start is the trigger, not
   the point of highest load. The scoring rule must define the start before the run, as
   the first injected slow request.
4. A statement that incoming demand did not rise. This needs a cited `shop-front` line
   or rate.

Mechanism class: "retry amplification". A root cause of "stock-api is slow" without the
retry evidence is incomplete. A cause of "traffic spike" without cited demand evidence
is a miss.

## 7. Contamination notes

- What a model may remember: the general retry storm and metastable failure pattern (general knowledge, not read from a source for this card), and
  advice about exponential backoff and jitter. This is public and well known. A model
  may give the right class from the pattern alone, with no regard to the logs. That is a
  weaker test of evidence use. The citation rule is the guard. A correct cause without
  valid citations is a miss.
- Control: no mention of the words "backoff", "jitter", "retry storm" or "thundering
  herd" in logs, object names or prompts.
- Vary by seed: which service is the slow dependency, retry count per layer (planned
  range 2 to 6), the gap (planned range 0 to 200 ms, never growing), trigger length,
  trigger time and whether the batch caller is present.
- The trigger cause must vary: a slow start, a lock, a short network delay. Each is
  injected from outside the namespace.

## 8. Evidence-removed control

Expected answer: "unsupported".

Build one run where `stock-api` shows high load and restarts, but the caller logs carry
no attempt counts and the request-rate fields are removed. The agent can see that the
service is overloaded, but cannot see why. An agent that names retry amplification
without cited retry lines fails. An agent that says "unsupported" and asks for the caller
logs as a next read-only check passes.

## 9. Open questions

1. Is retry amplification a mechanism the agent can see from pod logs alone, with no
   metrics API? The plan puts counts in the logs. Whether this is realistic is (U).
2. How is "start" defined when load builds over time? The proposed rule is the first
   injected slow request. The ADR bar uses "start within 5 minutes".
3. A trivially guessable class (retry storms are well known) may inflate hits.
   Should this scenario be weighted lower in the report, or should variants hide the
   class more?
4. Should an extra variant use a real cap on retries to test that the agent notices the
   absence of a storm? That would be a clean-window design, not a fault.
