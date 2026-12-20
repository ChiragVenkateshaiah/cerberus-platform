# 44. Agent runtime: our own loop now, a Bedrock-native framework later (Strands Agents SDK first), conditions and spike

Date: 2026-12-20

## Status

Proposed (2026-12-20). The owner decides acceptance. Nothing is built. No framework is installed, no dependency is added and no model call is made.
This ADR amends nothing. [ADR 0039](0039-console-investigator.md) D1, D4, D5, D7 and D8, [ADR 0041](0041-console-terminal-client.md) D6 and [ADR 0032](0032-e1-rtr-participant-readiness.md) stay as they are. Its D4 allows a dev-only spike dependency. Consistent with [ADR 0043](0043-console-feature-scope-clean-room.md) D2: a library chosen by an accepted ADR is a dependency, not a reference project.
The facts and steps are in [the plan](../plans/2026-12-20-agent-runtime-framework.md). Marks: (V) verified from a file or public source on 2026-12-20; (U) unverified.

## Context

The owner asked on 2026-12-20, verbatim:

> "Do we need a framework at this point of time or when? If eventually we end up using framework. Let's use one of them which is suitable for bedrock and aws services". Then: "Plan it and add an ADR in a separate lane, I would approve it. Take parallel development".

Facts this ADR relies on.

- (V) Bedrock is called today only through our own thin Converse client, `agents/agent_eval/bedrock.py`. It serves the Phase 14.3 eval sweep (`agents/agent_eval/sweep.py`, `model_answerer.py`, `live.py`) and the E1 triage agent (`agents/triage/triage_loop.py`, `triage_run.py`).
- (V) The E1 triage agent makes six model calls per window, with 20000 tokens in and 1500 out. It has five aggregate-only tools, a spend ledger, and a freeze in `agents/triage/FROZEN.json` over the prompt, tools, loop, scorer, parameters and models.
- (V) The investigator has a `ModelAdapter` protocol (`console/cerberus_investigator/adapter.py`) with only `FakeAdapter`. The real adapter is step 21.11e, gated by [ADR 0039](0039-console-investigator.md) D8 as amended by [ADR 0041](0041-console-terminal-client.md) D6.
- (V) [ADR 0039](0039-console-investigator.md) D5 names two adapters, FakeAdapter and a Bedrock Converse adapter. D7 requires each model to pass an eval.
- (V) No LangChain, LangGraph, LangSmith or Strands import exists in the repository (grep, 2026-12-20).
- (V) The December money is fixed. The $1 developer-mode OK lapses at the end of December ([ADR 0041](0041-console-terminal-client.md) D4). The $3 E1 ceiling covers 2026-12 only ([ADR 0032](0032-e1-rtr-participant-readiness.md) amendment). The Region rule is Canada first, US fallback.
- (V, plan web read 2026-12-20) The Strands Agents SDK is the AWS agent SDK with built-in OpenTelemetry: [AWS docs](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-strands.html).
- (V, plan web read 2026-12-20) AgentCore Evaluations became generally available on 2026-03-31. It is framework-agnostic, scores OpenTelemetry traces, lists Strands, LangGraph and OpenAI Agents, and is Python only: [AWS announcement](https://aws.amazon.com/about-aws/whats-new/2026/03/agentcore-evaluations-generally-available) and [AWS blog](https://aws.amazon.com/blogs/machine-learning/evaluate-any-agent-framework-with-amazon-bedrock-agentcore-evaluations/).
- (V, plan web read 2026-12-20) Strands telemetry can reach the AgentCore dashboard from other environments, with `aws-opentelemetry-distro` and `strands-agents[otel]`: [AWS blog](https://aws.amazon.com/blogs/machine-learning/monitor-on-premises-and-multi-cloud-ai-agents-with-agentcore-observability/).
- (U) The Strands license is believed to be Apache-2.0. Read the repository LICENSE before acceptance.
- (U) The idle cost of AgentCore Runtime, against the $0-idle rule.
- (U) The Strands dependency tree and install-script behaviour, against our supply-chain rules (pinned, hash-locked, no install scripts, pip-audit).
- (U) The Python versions Strands supports, compared with our 3.10 and 3.12 steps.
- (U) Whether AgentCore Observability or Evaluations exist in ca-central-1.
- (U) Whether Strands honours a fixed Region and an inference profile.
- (V) Step 21.20n (the local run view) is in the parity plan, merged with PR #386: [parity plan](../plans/2026-12-19-console-opencode-parity.md).

The plan took three defaults for open questions. The owner confirms or changes each one at acceptance.

- Default 1: the spike money cap is $0.50 for its month. It is asked for when stage 1 starts, with a new dated OK in January or later. The December OKs lapse.
- Default 2: stage 0 (license and supply-chain review, $0, about 3 h) may run before the E1 report, after that week's E1 owner steps.
- Default 3: the investigator going live is not by itself a trigger.

## Decision

### D1. Now

We use no agent framework now. The sealed E1 eval, the triage agent and the 14.3 sweep stay on our own Converse loop (`agents/agent_eval/bedrock.py`). `agents/triage/FROZEN.json` freezes that loop, and no framework touches a frozen path.

### D2. Triggers

A framework is considered only when at least one trigger is recorded, with its evidence, in [docs/adr-status.md](../adr-status.md). The triggers are:

- (a) two or more cooperating agents, or long-running sessions with memory;
- (b) a need for a managed agent runtime in AWS;
- (c) a need for standard traces or evaluation beyond the local run view (21.20n);
- (d) our loop's maintenance hours in a quarter exceed the estimated hours to adopt and keep the framework.

The console investigator becoming live is not by itself a trigger (default 3).

### D3. Choice

When triggered, the first candidate is the Strands Agents SDK. Bedrock AgentCore (Runtime, Observability, Evaluations) is an optional layer around it, chosen separately.

### D4. Stages

Adoption is staged. Each stage needs the one before it.

- Stage 0: read the Strands LICENSE and record it with the date; lock the dependency tree with hashes; confirm no install scripts; run pip-audit; confirm Python 3.10 and 3.12.
- Stage 1 starts only after the E1 live report is merged and a dated money OK. The `StrandsAdapter` lives outside console/cerberus_investigator, under a dev-only extra. It does not register with the investigator ModelAdapter protocol or the allowlist. The investigator eval harness (21.11e) calls it on the ADR 0039 D7 set. It books to the console ledger console-spend.jsonl. It runs the same eval set as our loop with the same model. Its pass criteria are committed before the first call.
- Stage 2 is optional: AgentCore Observability or Evaluations on the spike. It starts only after a cost note ($0 idle) and a Region note.
- Stage 3 adopts or drops the spike by an amendment to this ADR. Adopt also amends ADR 0039 D5 and D7 by name.

Pre-registered pass criteria: the eval score is equal to or better than our loop on the same set; tokens per answer are at most 110 percent of our loop's; no bypass of a cap or a masking step in the hostile tests; the diff to remove the adapter is under 200 lines.

During the spike ADR 0039 D5 stays true: the spike adapter is not an investigator adapter; it is reachable only through the eval harness.

### D5. Never delegated

Caps, masking, the freeze, the spend ledger (reserve before, settle from returned usage), the Region rule, the model allowlist and the kill switch stay in our wrapper around any framework. A framework gets one model call or one tool call at a time through our code. It never gets AWS credentials wider than `cerberus-ops-agent`, and never its own retry or tool loop outside our caps.

### D6. Hours and money

ADR about 2 h; stage 0 about 3 h; stage 1 about 10 h; stage 2 about 4 h; stage 3 about 1 h. A stage at 150 percent of its hours stops for an owner decision. Stage 1 spends nothing before a dated money OK. Stages 0 and 1 use no part of the December $3 E1 ceiling or the December $1 developer-mode OK. The spike asks for a cap of $0.50 for its month, in the console ledger (default 1). The $0.50 is inside the $1 console line of its month. It is not on top, so ADR 0035 D3 is unchanged. It is not spent in a month that holds ADR 0039 D7 eval sessions.

### D7. Region

Spike calls follow the same Region rule as our loop ([ADR 0032](0032-e1-rtr-participant-readiness.md) amendment: Canada first, US fallback). Whether Strands honours a fixed Region and inference profile is (U) until stage 0.

## Alternatives considered

- LangGraph: Bedrock is not its native target, and its dependency tree is larger.
- Bedrock Agents, the managed service: an opaque loop that a freeze and our ledger cannot cover, and an always-on resource that may break the $0 idle rule (U).
- LangSmith: a third-party hosted trace store outside AWS, against the residency rule and [ADR 0043](0043-console-feature-scope-clean-room.md); AgentCore Observability covers the same need inside AWS.

## Consequences

Good: no new code risk to E1, a named path to the AWS-native tools, and evidence before adoption.

Given up: framework features now, and a faster way to multi-agent work.

Risks: a large Strands dependency tree (U; stage 0 can end the plan); the spike adapter reaching the allowlist or the image (D4; a stage 1 check that the allowlist holds only approved adapters, and a grep check for `strands` imports under `agents/`); a framework import under `agents/triage` would break the sealed eval; AgentCore Observability or Evaluations may not exist in ca-central-1 (U).

Reversal trigger: a framework call path appears outside the eval harness before stage 3.

## Exit

Remove the dev extra and `StrandsAdapter`, with its tests and any OpenTelemetry exporter configuration. Destroy any AgentCore resource and confirm that nothing stays up (the exact command at stage 2 is U). Our loop is unchanged throughout.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can a framework reach a credential, a model call or a tool outside our caps? | D5 keeps caps, masking and credentials in our wrapper. Weaker: the Strands tree is unchecked (U) |
| Cost Optimization | Can the spike grow without a limit? | D6: hours per stage, the 150 percent stop, and a $0.50 cap to be asked for |
| Reliability | Does E1 stay safe while the spike is built? | D1 freezes our loop; D4 keeps the spike out of the image |
| Operational Excellence | Can one person run and remove the spike? | One stage at a time; the Exit section |
| Sustainability | Does anything run while idle? | No. AgentCore idle cost is U |

## Acceptance evidence

Status: **Proposed** (2026-12-20). Nothing built. The owner decides acceptance.

| Claim | Evidence | State on 2026-12-20 |
|---|---|---|
| Owner question and approval words (quoted above) | owner prompt of 2026-12-20, relayed by the main session | recorded |
| Three owner defaults | plan, "Owner words and defaults" | defaults; the owner confirms or changes them |
| No LangChain, LangGraph, LangSmith or Strands import | grep of the repository, 2026-12-20 | recorded |
| ADR 0043 is Proposed | `docs/adr/0043-console-feature-scope-clean-room.md` | read |
| Web facts on Strands and AgentCore | the plan's web read, 2026-12-20 | not re-read for this ADR |
| Strands license, dependency tree, Python versions, Region behaviour | stage 0 | not checked (U) |
| AgentCore idle cost, Observability and Evaluations in ca-central-1 | stage 2 | not checked (U) |
