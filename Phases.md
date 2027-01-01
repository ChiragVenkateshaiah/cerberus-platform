# Phases

_Tracks phase and subtask completion status against
[docs/plan.md](docs/plan.md)'s roadmap. Phase goals, stack choices, and
"done when" criteria are defined there — this file only checks off progress
against that plan; it does not redefine it. Subtask breakdowns for phases
that haven't started yet are a reasonable first pass, not a fixed spec —
refine them once the phase actually starts. Session-to-session narrative and
the specific "what's next" live in [checkpoint.md](checkpoint.md)._

## Status legend

⬜ Planned · 🔨 In progress · ✅ Complete

## Cross-cutting (not phases)

- **IaC in Terraform** — every resource from Phase 1 onward is provisioned as
  code; each phase writes its own modules. No separate conversion phase.
- **Architecture** — every phase closes with a Well-Architected pass over its
  own work plus an ADR. This is a real checkbox in each phase below, not an
  aspiration: architecture is built by repetition, so it is tracked like any
  other deliverable. Two parts are required to check a "Well-Architected pass
  + ADR" subtask off (3.8, 4.5, 5.5, 6.6, 7.4, 8.11, 9.7, 10.7, 11.7, 12.7, 13.7, 14.8, 15.7, 16.4, 17.10, 18.11, 19.5, 20.10), not just the ADR: also save a
  new milestone on the `cerberus-platform` AWS Well-Architected Tool workload
  (`phase-N-<slug>-complete`). See [docs/plan.md](docs/plan.md)'s
  Architecture guiding principle and [checkpoint.md](checkpoint.md)'s
  Reference section / Notes for the method and current milestone state.
- **Cost + tagging** — resources are tagged when created, not retrofitted.
  Cost is reviewed as part of each phase's Well-Architected pass rather than
  batched into a cleanup phase.

## Phase 0 — Foundation (built by hand) ✅

- [x] 0.1 Repo scaffold
- [x] 0.2 AWS account hygiene + billing alarm
- [x] 0.3 Manual S3 bronze bucket
- [x] 0.4 Bash ingestion script on a systemd timer
- [x] 0.5 Manual Terraform state backend (S3 + DynamoDB lock)

_Predates the per-phase Well-Architected pass. Its deliberate shortcut —
`cerberus-admin` holding `AdministratorAccess` — is repaid by 7.3._

## Phase 1 — MVP: end-to-end lakehouse 🎯 ✅

- [x] 1.1 ADR: medallion layout (bronze/silver/gold conventions, partitioning)
- [x] 1.2 ADR: synthetic payments data model
- [x] 1.3 Synthetic payments generator landing raw records in bronze
- [x] 1.4 Terraform: S3 medallion module (bronze/silver/gold)
- [x] 1.5 Terraform: adopt the hand-built state backend as code
- [x] 1.6 Terraform: IAM module (least-privilege roles for the above)
- [x] 1.7 Minimal transform promoting bronze → silver → gold
- [x] 1.8 Glue Data Catalog schema registration
- [x] 1.9 dbt project + gold models
- [x] 1.10 Athena demo query against gold
- [x] 1.11 Verify `terraform apply` builds and `terraform destroy` tears down cleanly
- [x] 1.12 MVP architecture write-up (definition-of-done artifact)
- [x] 1.13 Well-Architected pass + ADR

## Phase 2 — Event-driven ingestion ✅

- [x] 2.1 Lambda ingestion function
- [x] 2.2 S3 event / EventBridge trigger
- [x] 2.3 IAM role for the Lambda
- [x] 2.4 ADR: push vs. pull ingestion
- [x] 2.5 Retire the Phase 0 systemd timer
- [x] 2.6 Well-Architected pass + ADR

## Phase 3 — Scalable compute ✅

- [x] 3.1 VPC design for the cluster (subnets, AZs, routing) + ADR
- [x] 3.2 EKS cluster module (spin-up/destroy pattern, not standing infra)
- [x] 3.3 Multi-AZ node group decision
- [x] 3.4 Spark Operator install
- [x] 3.5 Spark job manifest against S3
- [x] 3.6 Verify writes to silver/gold
- [x] 3.7 `terraform destroy` after each run (cost discipline)
- [x] 3.8 Well-Architected pass + ADR

## Phase 4 — Orchestration ✅

- [x] 4.1 ADR: Step Functions vs. Airflow
- [x] 4.2 State machine definition as code
- [x] 4.3 Retries + visibility
- [x] 4.4 Full ingest → transform → serve flow as one orchestrated run
- [x] 4.5 Well-Architected pass + ADR

## Phase 5 — CI/CD ✅

- [x] 5.1 `terraform plan` on PR
- [x] 5.2 `terraform apply` on merge
- [x] 5.3 Pipeline code CI (lint/test)
- [x] 5.4 Green build badge on README
- [x] 5.5 Well-Architected pass + ADR

## Phase 6 — Observability & data quality ✅

- [x] 6.1 CloudWatch dashboards (pipeline health, data freshness)
- [x] 6.2 CloudWatch alarms + slow-job alerting
- [x] 6.3 dbt tests or Great Expectations suite
- [x] 6.4 Lineage
- [x] 6.5 SLO write-up
- [x] 6.6 Well-Architected pass + ADR

## Phase 7 — End-to-end platform validation ✅

- [x] 7.1 Scaled-up synthetic payments workload
- [x] 7.2 Full orchestrated run exercising every layer
- [x] 7.3 Least-privilege IAM review (repay Phase 0's `AdministratorAccess`)
- [x] 7.4 Self-run Well-Architected review across the whole platform
      (AWS Well-Architected Tool)
- [x] 7.5 Cost + security summary
- [x] 7.6 ADR: Prometheus for the EKS/Spark layer (where metrics live, how
      they're viewed, no new idle cost)
- [x] 7.7 Prometheus metrics + Grafana dashboard for Spark-on-EKS, verified
      live during a `dev-compute` exercise
- [x] 7.8 End-to-end demo (GIF or short video), including the observability
      view

## Phase 8 — Scale validation ✅

- [x] 8.1 ADR 0017: Apache Iceberg tables + incremental processing
- [x] 8.2 Cost guardrails: AWS Budgets alerts ($15 / $20), Spot vCPU quota
      and EC2 restriction checks
- [x] 8.3 Scale harness: Spark-based synthetic generator (1M–100M events),
      the per-step metric set, and a baseline run at today's volume
- [x] 8.4 Data-quality suite as code (bronze → silver → gold
      reconciliation), run on every exercise
- [x] 8.5 1M events: Iceberg silver/gold, incremental `MERGE`, dbt
      incremental models
- [x] 8.6 10M events: Spark tuning (partition sizing, compaction, AQE,
      skew) with before/after measurements
- [x] 8.7 ADR: node autoscaling + Spot for `dev-compute`
- [x] 8.8 Platform under load: autoscaler, Spot node pool, Spark dynamic
      allocation, a Spot-interruption test
- [x] 8.9 100M events: full orchestrated run, SLOs under load, cost per
      million events at each step. First: cheaper bronze data-quality
      checks (today's full-bronze scans would cost over $1 a run at 100M)
      -- done 2026-10-10 as the suite's manifest ledger (#85). 100M run done
      2026-10-13 (742 s, data quality passed, $0.0037 per million events for
      the run as re-priced 2026-10-15 (#102), $0.0178 for the whole
      exercise; #98). Milestone `--full` data-quality audit passed
      2026-10-15 (#103, #104)
- [x] 8.10 Results write-up (per-step numbers and charts) + demo video.
      ADR 0022 (live observability: local Grafana, native Prometheus/Spark
      UIs); DQ cutoff 20 GiB; dress rehearsal at 10M (ADR 0022 amendment
      2026-11-07); live 100M run
      recorded; story dashboard, Spark progress exporter and run annotations
      (ADR 0022 amendment); recording runbook (`docs/demo-recording.md`).
      Clean 1M run done 2026-10-15 (#105, $0.2928 per million events);
      write-up and charts merged in #107 (2026-11-09). The 100M take was
      recorded 2026-11-08 (`demo-100m-20261108T135119Z`, 100,001,897
      events, 859 s, data quality passed; #136). The video is published as
      a [LinkedIn post](https://www.linkedin.com/feed/update/urn:li:activity:7526124419497222145/)
- [x] 8.11 Well-Architected pass + ADR
      ADR 0023 Accepted 2026-10-27 (answers updated, 23 → 18 HIGH); milestone 8
      `phase-8-scale-validation-complete` saved 2026-11-12 (18/18/16/5)

## Phase 9 — Demo console (UI + terminal) 🔨

- [x] 9.1 ADR: the demo console (one start/stop EC2 instance vs. other
      hosts; web terminal tool; CloudFront + Cognito vs. an SSO tunnel;
      the read-only command set and why it is not a shell; where Grafana
      and Prometheus data come from while `dev-compute` is down; idle cost
      $0; how this relates to ADR 0021's local Grafana)
      ADR 0024 Accepted 2026-10-27 (serverless read-only terminal and
      landing page, live Grafana per session); amendment 2026-11-02 in #129
- [ ] 9.2 Terraform: the standing edge (S3 + CloudFront + Cognito + API
      Gateway + the command Lambda, read-only roles) and the per-session
      Grafana root (`envs/dev-console`, `make console-session`); remove the
      in-cluster Grafana after 8.10; the Grafana session self-terminates
      and is destroyed at its limit
      IAM prerequisites done 2026-10-27 (#123); VPC-origin spike done
      2026-10-27 (#124): wake 12–15 min, destroy about 11 min; standing
      edge applied locally 2026-11-09 (#130; three `cerberus-admin` root
      pastes for API Gateway tags and log delivery); read-only roles, console subnet and AMP
      retention 400 days done 2026-10-29 (#125); local Grafana on
      short-lived credentials (#126), merged after the 8.10 take (#136);
      in-cluster Grafana and the `cerberus-grafana` role removed
      2026-11-12 (#148, ADR 0024 step 11)
- [x] 9.3 The read-only command set: `cerberus status`, `runs`, `run <id>`,
      `cost`, `dq`, `slo`; an allowlist, no shell, no write, fail-closed;
      reads run records, Step Functions and Athena (AMP once
      Phase 10's status series exist)
      Done 2026-11-09: console workgroup and read grants (#127), the
      command set (#128); live `make cerberus` check of all five commands,
      then through CloudFront and the JWT API with a refused injection
      (A3, #130)
- [ ] 9.4 The UI outline: a landing page (architecture, phase status, the
      latest run), Grafana and Prometheus panels, a terminal panel
      Builder (#131) and CI publish (#142) live 2026-11-12; the page
      design was rejected 2026-11-12 (text, not interactive) and is being
      rebuilt as an interactive showcase in a separate session
      9.4b (journey data for the three featured runs) merged 2026-12-02
      (#218). 9.4c (the interactive page, #219) and its finish (#238) merged
      2026-12-08 and the interactive page is published (the console site
      publish succeeded). Public check passed: the 6 security headers match,
      the API returns 401 without a token, 0 CSP violations on the landing
      page and the terminal; the L1 `live.json` 403 is the expected idle state.
      The sign-in checks were skipped (no password in the session). A
      Playwright preview on 2026-12-05 (1440 and 390 pixels, all four
      stations) had found no blockers. Not ticked: 9.4d ticks after the
      sign-in live check
- [x] 9.5 The terminal panel wired to the command set in the browser,
      with a session time limit (a 60-minute token and a 15-minute idle
      drop)
      Plan and ADR 0024 amendment accepted 2026-11-12 (#149; option B, a
      plain DOM terminal); logout URL (#151); the page (#152, build
      `ea12d556b128`); live check passed 2026-11-12, including the idle
      drop and a password prompt after `/logout`
_Parked under ADR 0031 (Accepted 2026-11-30): 9.6 and 9.7. 9.6 returns before any public command endpoint goes live._
- [ ] 9.6 Safety and live check: escape and injection tests for the
      command set in CI; a demo from a clean browser; torn down to $0
- [ ] 9.7 Well-Architected pass + ADR
      ADR 0026 Proposed 2026-11-14, Accepted 2026-11-20 (plan:
      `docs/plans/2026-11-13-phase-9-well-architected-review.md`); the Tool
      answers and milestone 9 are not written yet
      PR 2 merged 2026-11-20 (#163): the two console alarms and the
      `cerberus-admin` `DescribeAlarms` paste text; the paste is not done
      PR 3 built 2026-11-20: console runbook (emergency levers, invite
      lifecycle), `enabled_users` in `make console-check`, `/start-day` step 5
      `DescribeAlarms` moved into the orchestration policy (#187, 2026-11-27)
      and is live for `cerberus-admin` (simulate check passed 2026-11-25)

## Phase 10 — Pipeline status & alerting 🔨

- [x] 10.1 ADR: where pipeline status lives while `dev-compute` is down
      (local stack, AMP, or Grafana Cloud free tier), dashboard tooling,
      no new idle cost, and how hand-started exercises' lineage reaches the
      collector (closed to them since 2026-10-07)
- [ ] 10.2 Pipeline status exporter: per-run status, failed step, step
      durations, events, data-quality result, last-success timestamps;
      per-execution start/finish series for the alert link; the named
      query set and its CI check
      - Plan: `docs/plans/2026-11-20-pipeline-status-exporter.md`. ADR 0021
        amendment (transport, series names, JSON query set) Proposed and
        Accepted
        2026-11-20. Owner answers 2026-11-20: T3 (hand-written remote write,
        no OpenTelemetry), JSON at `observability/queries/status.json`, no
        backfill, owner smoke write before 10.6.
      - Progress: PR A (10.2a, named query set and CI check) built
        2026-11-20. PR B (10.2b, publisher core, dry run only) built
        2026-11-20. PR C (10.2c, local end-to-end against a throwaway
        Prometheus) built 2026-11-20. PR D built 2026-11-20 (the first real
        write is the owner smoke after the aps:RemoteWrite paste). PR E
        built 2026-11-20 (the console names the failed task, not the Fail
        state).
      - Lineage (ADR 0021 Q3) stays under 10.2: tick it after PRs A-E, the
        smoke and L1; the live lineage check moves to 10.6.
      - Owner smoke write succeeded 2026-11-25 (after the AMP URL fix, #189).
        The exercise preflight now simulates `aps:RemoteWrite` on a
        workspace ARN (#211, 2026-11-27). L1 is still open.
      - L1 (the offline extractor, #237) and L2a (the offline hook,
        `orchestration/lineage_collect.sh`, #239) are merged (2026-12-22, owner
        decision). L2b (`OPENLINEAGE_URL` out of the task definitions) is done:
        #260 merged and was applied locally on 2026-12-07 (dbt task definition
        revision 3, transform revision 4; verified read-only). The CI apply role
        got `ecs:DeregisterTaskDefinition` in #275, so a CI apply now works for
        task definition changes. The live lineage check (10.6) is not run: the
        next real `make exercise` is the check (`--no-lineage` skips the hook).
- [ ] 10.3 Grafana pipeline-status dashboard, provisioned as code, with a
      reserved "AI review" panel (tag `cerberus-ai`)
      - 10.3a built 2026-11-20 (dashboard JSON and static checks).
      - 10.3b built 2026-11-20 (render check in CI, `make status-render`).
- [ ] 10.4 Alerting as code: failed run, DQ errors, never reported, error
      budget over runs (ADR 0021); alerts carry `execution`;
      `promtool test rules` in CI
      - 10.4a built 2026-11-20 (rules, promtool tests, template).
      - 10.4b built 2026-11-21 (Terraform module, topic policy, CI and admin
        IAM, tests). Owner steps pending: root paste, local apply, then the
        10.4c check (runbook in `observability/alerts/README.md`).
      - #176 merged 2026-11-25 and the rule group is applied to AMP. The
        10.4c alert-path check is done: the owner confirmed the smoke alert
        emails arrived on 2026-11-25. AMP refuses PromQL windows of 32 to 95 days
        (HTTP 422, measured 2026-11-28), so the error-budget rule most
        likely never evaluates. ADR 0021 amendment (30-day windows, SLO 1 from run records) Accepted
        2026-11-28 and merged (#214). Build steps merged 2026-11-29: the
        30-day switch and a 31-day cap guard (#226), `make slo` with SLO 1
        from the run records (#228), `make alerts-health` and the
        `aps:ListRules` grant (#229). The rules and the query set no longer
        use a 90-day window. Owner steps left: the root paste for the new AMP
        actions, then `make alerts-health` and `make status`.
- [ ] 10.5 Terminal status view (`make status`) from the named query set
      (same code as `cerberus status`)
      - 10.5a and 10.5b built 2026-11-21.
      - 10.5c merged 2026-11-25 (#191, security tier): `cerberus-console-cli`
        gets only `aps:QueryMetrics` on the one workspace ARN; Opus security
        review approved with conditions, all built. The AMP status queries
        run in parallel (#213, 2026-11-28; `status` was Unavailable). The
        pipeline section of `make status` was unavailable because AMP refuses
        the 90-day queries; the 30-day switch (#226, 2026-11-29) removes that
        cause. It is not yet checked live against AMP.
- [ ] 10.6 Live check: one passing and one deliberately failed exercise,
      shown correctly on the dashboard, in the terminal and as an alert
      - Also: live lineage check (dbt-ol and Spark console output reach the
        lineage bucket), moved from 10.2
      - Plan merged 2026-11-27 (#193, `docs/plans/2026-11-25-10-6-live-check.md`).
        The owner runs the failed exercise first, then the passing one; the
        live runs are pending. Lineage L1 (extractor, #237) and L2a (hook,
        #239) are open PRs; L2b is not built.
- [ ] 10.7 Well-Architected pass + ADR

## Phase 11 — Databricks interoperability ⬜

_Parked under ADR 0031 (Accepted 2026-11-30): 11.2b onward. It returns if an engagement needs a partner engine (ADR 0028 holds)._

_ADR 0034 (filed Proposed 2026-12-04, #243; plan: docs/plans/2026-12-02-databricks-platform-evaluation.md) would return 11.2b to 11.2d and a new 11.2f after E1-Core is published; they stay parked until it is Accepted._

_Steps 11.2a-c (Free Edition: the showcase builder, the workspace as code,
the AI/BI dashboards) run right after Phase 10 (10.7), before 14.2 (owner
answer 2026-11-20, ADR 0028). 11.2d-11.7 keep their place after 14.2-14.4. 11.2 is ticked when 11.2a-d
are done; 11.2e is optional._

- [x] 11.1 ADR: Databricks Free Edition as the partner workspace and
      presentation layer; trial and Glue federation re-verified by an
      amendment before 11.3. ADR 0028
      ADR 0028 Accepted 2026-11-20 (#170)
- [ ] 11.2 Free Edition
      - 11.2a Showcase builder (git only): `observability/showcase/*.json`,
        fail-closed redaction, parity with the named query set (moved from
        15.2). `comparison.json` is optional until 11.5: the builder omits
        it and the page shows no Databricks column until the record exists
        - 11.2a built 2026-11-21 (`make showcase-snapshot`, `make showcase-check`;
          parity in the `status-e2e` job; the two ADR 0026 sanitiser xfails now pass).
      - 11.2b Workspace as code: schema, volume, load notebook or job,
        dashboards and the Genie instructions in `databricks/showcase/`;
        owner-run deploy (bundle if it works on Free Edition, else UI import)
      - 11.2c AI/BI dashboards (run story for everyone, scale story, how it
        was built) and a Genie space; exported PNGs with the checklist. If export or invites fail on Free
        Edition, record it; the Phase 15 gate then needs 11.2a-b only
      - 11.2d Port one pipeline step as a Lakeflow job or pipeline with
        expectations
      - 11.2e Optional $0 spike: Free Edition reads Cerberus gold (external
        location or Glue federation) with a read-only role; record yes or no
      - 11.2f Evaluation record: databricks/evaluation/rows.json and
        docs/databricks-evaluation.md (ADR 0034, Proposed)
- [ ] 11.3 Trial preparation: IAM role in `dev-standing`; Terraform for the
      service credential, connection, external location, foreign catalog
      and grants; runbook with the cancellation steps
- [ ] 11.4 Trial: Glue federation live; Databricks SQL reads Cerberus's
      Iceberg gold with no copy
- [ ] 11.5 Measured comparison: same input on both engines, run time and
      cost per million events. Write the result as a record with the
      `comparison.json` fields in ADR 0027: step, input run ID and events,
      date and trial flag; per engine, run time, cost, cost per million
      events, cost source and an estimated flag. The input file is
      `observability/showcase/comparison-input.json`, laid out as
      `engines.{cerberus,databricks}` (see `observability/showcase/README.md`).
- [ ] 11.6 Comparison write-up + demo; trial cancelled, $0 confirmed
- [ ] 11.7 Well-Architected pass + ADR

## Phase 12 — Platform tooling in Go ⬜

_Parked under ADR 0031 (Accepted 2026-11-30). A Well-Architected pass lists it and returns it if it passes the selection rule._

- [ ] 12.1 ADR: Go for platform tooling (module layout, CLI framework, testing)
- [ ] 12.2 Go module, `golangci-lint` + `go test` in CI, release builds
- [ ] 12.3 `cerberusctl dq`: the data-quality suite, all checks concurrent, fail-closed
- [ ] 12.4 `cerberusctl collect`: the metric record, `--cost-only`, `--dq-only`
- [ ] 12.5 `cerberusctl exercise`: preflight → apply → run → collect →
      guaranteed teardown → account check
- [ ] 12.6 Parity run: same record as the Python tools on one exercise; retire
      `exercise.sh`, `collect_run_metrics.py`, `data_quality.py`
- [ ] 12.7 Well-Architected pass + ADR

## Phase 13 — Streaming ingestion ⬜

_Parked under ADR 0031 (Accepted 2026-11-30). A Well-Architected pass lists it and returns it if it passes the selection rule._

- [ ] 13.1 ADR: streaming design (Kafka on start/stop EC2, bronze prefix,
      delivery guarantees, Airflow or not)
      Note (ADR 0033): the Launch Day envelope and the silver-job question go
      to ADR 0032 first, then to 13.1
- [ ] 13.2 Terraform: start/stop Kafka (KRaft) instance, tagged, torn down to $0
- [ ] 13.3 Go producer: synthetic payment events at a configurable rate
- [ ] 13.4 Go consumer: batched JSON Lines into bronze, at-least-once
- [ ] 13.5 Silver job and data-quality suite: one silver job across payments,
      downloads and streaming; `rtr` excluded, SQL silver in the customer root
      (ADR 0032)
- [ ] 13.6 Sustained-load test: throughput, consumer lag, cost per hour
- [ ] 13.7 Well-Architected pass + ADR

## Phase 14 — AI operations agents ⬜

_Added 2026-11-08. Starts after Phase 10; numbered 14 so Phases 11–13 keep
their numbers. ADR 0025. 14.2–14.4 run directly after Phase 10 (ADR 0021
amendment, Accepted 2026-11-12); 14.5–14.8 follow after Phase 13.
Amended by ADR 0031 (Accepted 2026-11-30): 14.5 and the triage half of 14.7
are delivered by Phase 18; 14.4, 14.6, the review half of 14.7 and 14.8 are
deferred; revisit per ADR 0031._

- [x] 14.1 ADR: AI operations agents (rules detect, Claude on Bedrock
      explains, a human approves; local trigger; read-only role; $0 idle).
      ADR 0025 Accepted 2026-11-08
- [x] 14.2 Deterministic review core and the agent tool registry on the 9.3
      command set: masking, size caps, a local stdio MCP server
      _Done 2026-11-22 (#181 review core with 17 golden reviews, #182 tool
      registry with 9 tools, offline, #183 stdio MCP server, `make mcp`)._
- [ ] 14.3 Evaluation: labelled replay set from past runs (failed runs,
      Glue timeouts, Spot interruption, Athena queue time, clean runs) and a
      scored harness
      _Progress: 14.3a built 2026-11-21 (replay cases, loader, scorer,
      answerers, `python -m agents.agent_eval`); review fixes merged
      2026-11-29 (#227: fail-closed scorer, three-way split, circularity
      note); 14.3b-1 (offline threshold sweep, #230) and 14.3c (stored-answer
      scoring, `make agent-eval`, verify and CI check, #231) merged
      2026-11-29. 14.3b-2 (the `cerberus-ops-agent` role, #234) and 14.3b-3
      (the capped live Bedrock sweep, #235) merged 2026-12-05; neither is applied
      or run live._ Bedrock access
      confirmed 2026-11-28: Claude Haiku 4.5 Marketplace agreement Active,
      one console call in us-east-1 through the `us.` profile succeeded
      (CloudTrail). The `cerberus-ops-agent` role is not applied yet
      - 14.3b-2 (2026-11-30): Terraform module for `cerberus-ops-agent`
        (Bedrock only, disabled until the owner sets the profile id and routed
        regions) built 2026-11-30; the owner applies it; no tick.
- [ ] 14.4 Run reviewer (first agent, report only): review file, Grafana
      annotation and an "AI review" panel on the Phase 10 run-status dashboard
- [ ] 14.5 Failure triage: root cause with cited log lines and metric
      values; a draft issue or PR for human approval
      Delivered by 18.8 (Phase 18, E1)
- [ ] 14.6 Pre-flight rules (Athena headroom, budget, Spot quota, CloudWatch
      SEARCH index), cost guardian and data-quality analyst
- [ ] 14.7 Live check: one passing and one deliberately failed exercise,
      reviewed and triaged correctly; AI cost recorded
      Delivered by 18.9 (Phase 18, E1)
- [ ] 14.8 Well-Architected pass + ADR

## Phase 15 — Public showcase ⬜

_Parked under ADR 0031 (Accepted 2026-11-30). A Well-Architected pass lists it and returns it if it passes the selection rule._

_Added 2026-11-20. Numbered 15 so Phases 11–14 keep their numbers. It
runs after Phase 11 and before Phases 12 and 13. Starts when 9.4's
interactive page has shipped, 10.3 and 10.6 are checked (status series and
dashboard proven live), 11.2a-b are checked and 11.2c is checked or its failure is
recorded (the showcase builder and the Databricks Free Edition images), and 11.5
has a recorded measured
comparison (same input, run time and cost per million events on both
engines), so the page can show Cerberus metrics and performance with
Databricks as a partner column. ADR 0027._

- [x] 15.1 ADR: the public showcase (a sanitised static snapshot on the
      standing edge vs. a laptop-hosted stack; anonymous scope; data
      contract and redaction; refresh on each merged run record; edge abuse
      controls; the Databricks partner column)
      ADR 0027 Accepted 2026-11-20 (#169)
- [ ] 15.2 Showcase publish: use the 11.2a builder; add the Databricks
      images (11.2c); published by `console-site.yml`
- [ ] 15.3 _Replaced by 19.1 (ADR 0035, Accepted 2026-12-08); stays parked and unticked._
      The showcase view on the 9.4 page: run explorer, scale story and
      the Cerberus | Databricks (partner engine) columns with scope and
      source on screen, plus a "Built in Databricks" section (exported
      AI/BI images and a short video, labelled "Built in Databricks AI/BI
      (Free Edition)" and "learning tier, not a production SLA"); same-origin
      JS, CSP unchanged, mobile and a11y tests
- [ ] 15.4 Public-edge protection, before any public link: the $0 CloudFront
      Free flat-rate plan spike (ADR 0026 gap 1), adopt or not; a CloudFront
      requests alarm; the account-ID check before upload
- [ ] 15.5 Links: README and the LinkedIn post point at the page; the live
      Grafana link shows only while `live.json` `ends` is in the future
- [ ] 15.6 Live check: from a clean browser and a phone through the GitHub
      and LinkedIn links; headers by curl; no account ID, ARN or S3 URI in
      the published files; Cost Explorer read after one month
- [ ] 15.7 Well-Architected pass + ADR

## Phase 16 — Development traceability ⬜

_Added 2026-11-20. Numbered 16 so Phases 11–15 keep their numbers. It is git
only, $0 and has no dependency. It runs after Phase 10 (10.7), before 14.2
(owner answer 2026-11-20). ADR 0029._

- [x] 16.1 ADR: platform-development traceability. ADR 0029
      ADR 0029 Accepted 2026-11-20 (#170)
- [x] 16.2 Generator: `history.json` and `docs/traceability.md` from git,
      Phases.md, ADRs, plans, run records and merged PRs; CI dangling-link
      check
      Done 2026-11-21 (#178): `tools/traceability/`, `make traceability`, the
      `traceability` CI job, and a baseline of the items done at the ADR 0029
      cut-off
_Parked under ADR 0031 (Accepted 2026-11-30): 16.3 and 16.4._
- [ ] 16.3 Shown on the site and as the Databricks "how it was built"
      dashboard (with 11.2c and 15.3)
      Dangling-link check applies only to items on or after the ADR 0029
      acceptance date
- [ ] 16.4 Well-Architected pass + ADR

## Phase 17 — Launch Day ✅

_Added 2026-11-25, numbered 17 so 10–16 keep their numbers; runs ahead of
9.4/9.6/9.7 by owner decision. Phase 9's open items (9.2 close-out, 9.4, 9.6,
9.7) pause until Mon 2026-11-30. Budget: owner-approved ceiling $40, stop at
$25 attributable spend. The plan is
[docs/plans/2026-11-25-launch-day.md](docs/plans/2026-11-25-launch-day.md).
Complete 2026-12-02._

- [x] 17.0 Phases.md, docs/plan.md and README get Phase 17; the plan is saved
      in `docs/plans/` (done 2026-11-25, #188)
- [x] 17.1 ADR 0030: launch day, a second event family and a per-session
      delivery edge (via `/decision`)
      Amended 2026-11-26 (Decision 15): Run D gets a second meter, S3 request
      metrics on `patch/` ([plan](docs/plans/2026-11-26-origin-count.md))
      Accepted 2026-11-28 (#222)
- [x] 17.2 Generator `generate_bulk_downloads.py`: deterministic, two-pass
      congestion, unit tests, 10k-event sample (built 2026-11-25, #194)
- [x] 17.3 Terraform: `modules/launch_edge` and `envs/dev-launch` (buckets,
      distribution, key group, release function, logging, load generator)
      (built 2026-11-25, #192, #195, #196; applied and destroyed per session in 17.6)
- [x] 17.4 Session tooling: scenarios, k6 scripts, byte guard, `launch-*`
      Make targets (built 2026-11-25, #199; proven live only in 17.6)
- [x] 17.5 Silver job `promote_downloads_spark.py`, `launch-exercise`, dbt
      `marts/downloads/` and the data-quality suite (built 2026-11-25, #197
      and #198; proven live only in 17.6)
- [x] 17.6 Live runs (owner): smoke, then pre-load, release, probe and the
      100M-event telemetry; `launch-check` shows 0 resources (Run A
      2026-11-27; B, C, D and P 2026-11-28; 1M and 100M exercises;
      `launch_check ok`; #221)
- [x] 17.7 Results document and charts, every number traced to a run record
      (#242; the document, six charts and the real extracts are merged)
- [x] 17.8 LinkedIn article, owner publishes by Sun 2026-11-29
      (draft #205; article scheduled 2026-11-30 08:30 IST)
- [x] 17.9 Teardown proof and Cost Explorer read (Tue 2026-12-01; Cost Explorer
      lags about a day. Teardown proof is in
      `observability/launch/runs/s1128094243-bcd/destroy-2026-11-28.txt`)
      Cost Explorer read 2026-12-02 (#240; `make launch-pull-cost`, Usage, credits
      excluded; `observability/launch/extracts/cost.json`): November total
      $15.38; $4.17 above the pre-launch baseline of $11.21 (through
      2026-11-24, `launch/cost_baseline.json`), against the $25 stop rule and
      the $40 ceiling. Run days: 2026-11-27 $0.74, 2026-11-28 $1.86; the other
      days of 2026-11-25 to 2026-11-30 cost $0.33 to $0.44 (standing costs).
      The ledger estimate was $6.63, so the billed figure is lower. The AWS
      Budgets limit (`My Monthly Cost Budget`) was set back from $40 to $20 on
      2026-12-02; its three alerts (75% and 100% actual, 100% forecast) are
      unchanged
- [x] 17.10 Well-Architected pass + ADR 0033
      ADR 0033 filed Proposed in #241 (plan:
      docs/plans/2026-12-02-adr-0033-phase-17-well-architected.md) and
      Accepted 2026-12-02 in the Phase 17 close-out PR; milestone 9
      `phase-17-launch-day-complete` saved 2026-12-02, counts 18 / 18 / 16 / 5
      unchanged

## Phase 18 — Engagement E1: RTR participant readiness 🔨

_Added 2026-11-29. A fictional federally regulated digital bank joins
Canada's Real-Time Rail: an `rtr` event family, a rules fraud API and an
incident-triage agent with a measured eval, in `ca-central-1`. E1-Core
budget: E1-Core has a $20 ceiling. With the standing forecast of about $17 a month this does not fit inside a $20 month, so a month that goes above the guardrail needs the owner's explicit OK, as Phase 17 did; ADR 0031 records that policy. The Phase 17 exception is not extended automatically. Gate 0: Phase 17 and the
14.3a fixes closed; E1-Core starts about 2026-12-07, target 2026-12-20. The
plan is
[docs/plans/2026-11-27-fde-engagements.md](docs/plans/2026-11-27-fde-engagements.md)._

- [x] 18.0 Plan saved; Phases.md, docs/plan.md and README get Phase 18
      Done 2026-11-29 (#232).
- [x] 18.1 ADR 0031: the engagement program; amends ADR 0025 (via `/decision`)
      ADR 0031 Accepted 2026-11-30 (#233).
- [x] 18.2 ADR 0032: E1 design (via `/decision`)
      Design accepted 2026-12-05 (outcome evidence closes at 18.11).
      Amendment 2 Accepted 2026-12-07 (#274): Amazon Ergo is a pre-registered
      second model row, and the AI ceiling is $3 for 2026-12 only. It amends
      ADR 0025 decision 7 and user decision 2, ADR 0031 Decision 5 and ADR 0032
      Decisions 10 and 11.
      Note (ADR 0033): decides the Launch Day envelope and the silver job
      (a third separate job, or one shared job) first; then 13.1
      ADR 0032 filed Proposed 2026-12-04 (#245; plan:
      docs/plans/2026-12-02-e1-rtr-design-adr.md). The IAM escalation was
      answered 2026-12-03 (roles under the `cerberus-` prefix, a dedicated
      detachable policy `cerberus-admin-e1`, one Opus security pass at 18.5).
      Its precondition, the bronze non-current expiry rule, is merged and
      applied (#246, 2026-12-03). The December exception is recorded in
      `docs/adr-status.md`; the owner raises the Budgets alert to $40 by hand
      (still open on 2026-12-08). The Service Quotas raise (10 to 20 managed policies) is
      not requested yet and is needed before 18.5.
- [x] 18.3 Discovery brief `docs/engagements/e1-rtr/brief.md`. Brief written 2026-12-05 (#250)
- [x] 18.4 `rtr` generator with injected fraud and incidents, sealed truth
      Built 2026-12-05 (#251; plan: docs/plans/2026-12-05-rtr-generator-effects.md).
      The pre-registered calibration ranges were not met after 4 passes; the owner
      chose to record that and keep the ADR 0032 bar
      Payload amendment accepted 2026-12-05 (#252); generator v3 (three keys,
      crash-safe truth write, `ingested_at` lag) merged (#253). Pass 5 (participant
      skew and weekend dip) is pre-registered (#255; plan:
      docs/plans/2026-12-05-rtr-pass5-skew-weekend.md) and built; generator v4 merged as #261 (pass 5: one run,
      ranges missed again, the ADR bar unchanged)
- [ ] 18.5 Customer root `envs/customer-kelvora` in `ca-central-1`
      PR1 merged 2026-12-05 (#256, Terraform only, nothing applied). PR2, the
      `cerberus-admin-e1` policy file, merged as #257 (Opus security pass applied,
      6,140 of 6,144 characters); the owner's root paste and the first apply (O2) are done: the
      customer root was applied in `ca-central-1` (42 resources) in the live run of 2026-12-14 to 2026-12-15. The post-apply residency
      check failed twice and was fixed (#340); its re-run is pending. #254 (Service Quotas grant, only
      needed if the policy must be split) merged. CI path filters and a `customer-root`
      job for the root (#259) and the E1 policy test (#266) merged
- [ ] 18.6 Silver, gold, reconciliation, data quality and residency check
      Plan card and owner answers 2026-12-05 (plan card in `docs/plans`).
      PR A (the offline `transform/dbt_rtr/` project and tests, #264), PR B (bronze
      Glue table, the manifest-gated loader `rtr_load.py`, and the owner-run
      `rtr-upload`, `rtr-load`, `rtr-silver` and `rtr-gold` targets, #267) and PR C
      (live data quality, reconciliation classes, residency check, injection-safe
      `rtr` targets, #269) are merged. The live run (owner) has started: upload, load, silver, gold, data quality and reconciliation have run (fixes #339, #340); the residency re-run is open.
      PR C also adds `rtr-reconcile` and `rtr-checks-test`, beyond the plan's list of
      make targets
- [ ] 18.7 Rules fraud API and k6 latency test
      Plan card and owner answers 2026-12-05 (plan card in `docs/plans`).
      PR1 (rules API, snapshot builder, counts-only eval, #262) and PR2 (k6 latency
      test with its own SigV4, `source_dir` packaging, `COLD_NONCE`, O3 runbook,
      #268) are merged. Not run live; the owner's O3 run (warm and cold) is pending
- [ ] 18.8 Triage agent v0 and eval harness
      Plan card and owner answers 2026-12-05 (plan card in `docs/plans`).
      PR A (the offline core, no Bedrock call possible, #263), PR B (five
      aggregate-only triage tools, the Athena reader and the `triage-tools-check`
      smoke, #271), PR C1 (`FROZEN.json` draft, the freeze gate, the dev run tools
      and the CI tag check, #276) and PR C step E (the second model row `--row`,
      the December $3 ceiling through `live.ceiling_for`, prices and cap from the
      `FROZEN.json` row, a two-row report, #277) are merged. PR C2 (Haiku and Ergo
      fields, the freeze and the tag) waits for the owner's dev run and profile
      check. The Ergo IAM change is still to do as its own Terraform PR with an
      Opus security pass, after the profile check. Related hardening merged: #270,
      #272 and #273 (the agent policy gets `s3:GetBucketLocation` and the multipart
      cleanup actions; unproven until `make triage-tools-check` runs live; not applied)
- [ ] 18.9 Live run (owner): traffic, live eval on 30 incidents, teardown
- [ ] 18.10 Eval report, handoff pack, demo, engagement report
- [ ] 18.11 Well-Architected pass + ADR

Disposition under the engagement selection rule (ADR 0031, Accepted 2026-11-30):
- 14.5 and the triage half of 14.7 are delivered by 18.x; 14.4, 14.6, the
  review half of 14.7 and 14.8 are deferred. ADR 0031
  amends ADR 0025 decision 2 and the ADR 0021 amendment of 2026-11-12, by
  name, because 14.5 ships while 14.4 is deferred.
- Parked: 9.6, 9.7, 11.2b onward, 12, 13, 15, 16.3 and 16.4. Phase 15 still lists
  10.6 as a gate.
- The E2 multi-account ADR takes the next free number when written.
- 9.4 continues (PRs #218 and #219); it is the public face.
- Phase 19 stage 1 replaces parked 15.3 (ADR 0035).

## Phase 19 — Cerberus Console v2 🔨

_Added 2026-12-08. Numbered 19 so Phases 10 to 18 keep their numbers. ADR 0035
Accepted 2026-12-08. The plan is
[docs/plans/2026-12-08-console-v2.md](docs/plans/2026-12-08-console-v2.md).
Code starts with stage 1 (the run explorer and E1 replay). Stage 2 (the chat)
stays gated on a merged E1 live report. Budget: 6 to 8 owner hours a week._

- [x] 19.0 ADR 0035 and plan (#278)
- [x] 19.1 Stage 1: run explorer and E1 replay (no model cost, no new AWS
      resource; replaces parked 15.3)
      - 19.1a Run-explorer data builder (offline)
      - 19.1b Explorer and replay page
      - Progress: 19.1a merged (#280). 19.1b PR1, the console v0.1 shell (#281),
        and PR2, the run explorer view (#283), are merged and live at
        `/console/index.html`. PR3, the E1 replay player (#288), merged 2026-12-09 and
        the console site publish succeeded: "Open replay" is enabled, with an incident
        library of the 8 frozen windows and a player (Play, Pause, Step, Restart, Show all).
- [ ] 19.2 Stage 2: the agent chat, gated on a merged E1 live report
      - 19.2a Chat core, offline, with the freeze-isolation test (Opus security pass)
      - 19.2b IAM: the chat role and the CI apply statements (Opus pass)
      - 19.2c Terraform in `console_edge`: table, function, route, group, alarms,
        `chat_enabled = false`
      - 19.2d Chat panel UI and the gate flip after the E1 live report
- [ ] 19.3 PWA manifest, service worker, icons
      - Built and merged 2026-12-09 (#290; plan `docs/plans/2026-12-09-console-pwa.md`):
        three generated icons, a hashed manifest, and a service worker that caches
        only 5 static files and never API, auth or token routes; the CSP is unchanged.
        Not ticked: it ticks after the owner's install test on a desktop browser and a
        phone, the offline check and the header check by curl.
- [ ] 19.4 Optional native wrapper (needs its own amendment; not planned)
- [ ] 19.5 Well-Architected pass + ADR

---

## Phase 20 — Cerberus Incident Replay Lab (Platform Ops pack) 🔨

_Added 2026-12-08. ADR 0036 makes Cerberus one product with two packs
and adds an Incident Replay Lab with a console player. Numbered 20 because
Phases 10 to 19 keep their numbers. The plan is
[docs/plans/2026-12-08-cerberus-product.md](docs/plans/2026-12-08-cerberus-product.md).
Gate: scenario work starts only after the E1 live report is merged. About 73
hours at 6 to 8 owner hours a week. The Rogers-inspired candidate follows 20.5
only if its source holds up; its hours sit outside the 73 h and have their own
estimate at 20.1._

- [x] 20.0 ADR 0036 and plan (3 h; ADR 0036 Accepted 2026-12-08, #282 and #284)
- [ ] 20.1 Source pass and scenario cards (3 h)
      - Progress: the source pass and the cards are merged (#286, `docs/lab/`).
        Done: the ADR 0031 D3 employment-agreement check is recorded as done
        2026-12-25 (#472, `docs/lab/README.md`).
- [x] 20.2 `cerberus_core` with parity and closure tests (6 h; Opus security
      pass on masking and validator)
      - Done 2026-12-25: 20.2a, the package (#473); 20.2b, the wiring into the investigator (#474); prompt v2 (#477).
        The owner chose two Sonnet security passes in place of the Opus pass. No real call is possible: no runtime exists yet.
- [ ] 20.3 Connectors and RBAC YAML (8 h; Opus pass; local `kubectl auth can-i`
      matrix)
- [ ] 20.4 Lab harness and scenario 1, drift (8 h; truth hash)
- [ ] 20.5 Scenarios 2 and 3 (10 h)
- [ ] 20.6 Role 6 loop offline and injection suite (8 h; Opus pass)
- [ ] 20.7 Pre-registration, freeze, owner live run, report with the miss (4 h)
- [ ] 20.8 Console L1: hero "Replay a real outage", incident library, one-mode
      player (12 h)
- [ ] 20.9 Console L2: side by side, after the L1 exit (8 h)
- [ ] 20.10 Well-Architected pass + ADR (3 h)
- [ ] 20.11 Rust differential oracle for the money core (21 h; ADR 0049, Accepted 2026-12-27; std only, never shipped; does not gate any console milestone)
      - 20.11a ADR 0049 and the ADR 0042 D2 amendment (2 h): done 2026-12-27 (#516)
      - 20.11b skeleton: workspace, toolchain pin, JSON-lines framing, dependency and grep checks, the `rust-oracle` CI job, the verify step (4 h): done 2026-12-27 (#517)
      - 20.11c masking oracle and harness (6 h): done 2026-12-27 (#521)
      - 20.11d money and row rules (6 h): done 2026-12-27 (#522); finding F1, a Python looseness (ledger header with schema 3.0), fixed in #525; stage 1 done 2026-12-30
      - 20.11e hostile generators and threat-model rows (3 h): done 2026-12-27 (#523); F1 fixed (#525); stage 1 done 2026-12-30; case target reached (6,221,672 requests; echo 3,113,000, mask 144,400 texts x 3 ops, money 2,670,000, hostile 5,472; about 3.1 million without echo); run record `observability/runs/rust-oracle-2026-12-27.json`

---

## Phase 21 — Cerberus Console local app 🔨

_Added 2026-12-10. In progress since 2026-12-11 (21.1 to 21.6 merged). ADR 0037 Accepted 2026-12-10 (owner answer "Accept"). Numbered 21 because Phases 10 to 20 keep their
numbers. The plan is
[docs/plans/2026-12-10-console-local-app.md](docs/plans/2026-12-10-console-local-app.md).
A local React 19 and FastAPI app on 127.0.0.1 for demos and videos; the public
serverless edge stays a viewer. No AWS resource and no Terraform. Code starts
at 21.1, with the E1 owner steps first in any week. Gate on
21.7: the 19.2 gate (the E1 report on `main` plus a dated money OK) and 20.2
`cerberus_core`. About 43 h for 21.0 to 21.6 at 6 to 8 owner hours a week; the
20.8 and 20.9 console stages are built in this app and keep their Phase 20
hours._

- [x] 21.0 ADR 0037 and plan, Phase 21 entries, "Amended by" lines in ADR 0024,
      0035 and 0036, adr-status record (3 h; ADR 0037 Accepted 2026-12-10, #293
      and the acceptance PR)
- [x] 21.1 Scaffold `console/app`: lockfile, `.npmrc`, `.nvmrc`, ESLint
      `no-danger`, source scan, Vitest, CI job, `.github/dependabot.yml` (6 h;
      done 2026-12-10, #295: React 19.3.1, Vite 8.4.2, TypeScript 6.0.3, ESLint
      9.39.5 (deprecated), Tailwind 4.3.5; setup-node pinned by SHA, Dependabot with
      a 7-day cooldown, lockfile registry check, 300 KB gzip budget)
- [x] 21.2 `console/cerberus_app` FastAPI: serves `dist/`, recorded endpoints, CSP,
      Host and Origin checks, hostile corpus, `make app` (6 h; Opus security pass
      ran: APPROVE with 7 minor findings, all applied; done 2026-12-10, #298:
      per-response CSP nonce, hash-pinned deps, closure test, `make app-server-test`,
      CI job `console-app-tests`)
- [x] 21.3 App shell and the E1 replay screen; Playwright, axe, CSP-violation
      listener (10 h; done 2026-12-10, #301: 22 Playwright tests; #302 21.3b adopted
      Trusted Types, `require-trusted-types-for 'script'`, ScrollArea replaced by a
      native scroll container; 8 runtime deps)
- [x] 21.4 Run explorer screen (6 h; done 2026-12-11, #303: Replay and Runs nav, hash
      routes, hand-built SVG scale chart, 38 Playwright tests passed on main, bundle
      112.9 KB gzip, `make app-e2e` is local only and not in CI)
- [x] 21.5 Design pass: dark and light themes, empty and error states, video-ready
      layout (6 h)
      Merged 2026-12-11 (#304): tokens for both themes, a Light, Dark, System toggle with
      no flash and no inline script (`public/theme-boot.js`), self-hosted Inter (SIL OFL),
      skeleton, empty and error states, layout to 1920 px; 54 contrast checks, axe clean in
      both themes at 1280 and 390 px, bundle 115 KB gzip; no new dependency
- [ ] 21.6 `--live` read-only mode through `dispatch`, `ASIA`-only check,
      `make app-live` (6 h; Opus security pass)
      Merged 2026-12-11 (#305): the opt-in `--live` mode (`make app-live`; refuses unless
      the keys are `ASIA` session keys with a token and the caller is not root; reads only
      `status` and `run <recorded id>` through `dispatch` as the console read role; a
      gate on every result; a 30 s cache; the assumed-role session is refreshed before
      it expires), plus `generated_from` in `/api/runs` so the run explorer shows a
      source path only if it is listed. Opus security pass: APPROVE, one functional
      finding (the 15-minute session) and three minor ones applied. Not ticked: the
      first real `make app-live` run with session credentials is the owner's; it also
      closes the live Athena cost (U) item
- [ ] 21.7 Chat panel with SSE (10 h; **gated**: the 19.2 gate plus 20.2
      `cerberus_core`; Opus security pass)
      Replaced by step 21.11 (ADR 0039 Accepted 2026-12-13).
- [ ] 21.8 Well-Architected pass + ADR (2 h)
- [ ] 21.9 Security evidence and a Security checks screen (about 15 h; **Accepted** as a design 2026-12-11)
      About 15 h with the 50% stop. The ADR 0037 amendment was Accepted on 2026-12-11 as a design decision (owner answer: Accept); no sub-step is built.
      Sub-step 21.9a: Pin Actions by SHA in the CI workflows (code-ci, terraform-plan, console-terminal, dbt-docs) (**approved by the owner 2026-12-20; built in the SHA-pin PR**)
      Sub-step 21.9b: Playwright in CI
      Sub-step 21.9c: `security.yml`: CodeQL workflow plus `pip-audit`, report-only (merged 2026-12-18, #308)
      Sub-step 21.9d: Pin Actions by SHA in the two workflows that touch AWS or deploy (terraform-apply, console-site) (**approved by the owner 2026-12-20; built in the SHA-pin PR**)
      Sub-step 21.9e: The ADR 0037 amendment (Accepted 2026-12-11 as a design)
      Sub-step 21.9f: Snapshot generator, `security.gate`, `/api/security`, header test (Opus security pass)
      Sub-step 21.9g: Security screen and the script summariser
      Sub-step 21.9h: STRIDE threat model, plain summary for hiring managers, README line (rewritten 2026-12-18 from the current code after #312 went stale: `docs/security/console-threat-model.md`, with a guard `make threat-model-check`; evidence only, no tick of 21.9)
- [ ] 21.10 Console container image: local, recorded data only (about 13 h; ADR 0038 Accepted 2026-12-12 as a design)
      About 13 h with the 50% stop. ADR 0038 was Accepted on 2026-12-12 as a design decision (owner answer: Accept); nothing is built. Agents may build 21.10a to
      21.10d in the owner's E1 week; 21.10e waits until after E1-Core. Merge #308 first (#310 merged 2026-12-11).
      Sub-step 21.10a: `--container` flag, live and `AWS_*` refusals, banner (Opus security pass)
      Sub-step 21.10b: Dockerfile, `.dockerignore`, `make app-docker`
      Sub-step 21.10c: `console-image` CI job, build and smoke, no push
      Sub-step 21.10d: Dependabot docker entry and the report-only image scan
      Sub-step 21.10e: GHCR release workflow, SBOM, attestations (after E1-Core; Opus security pass on permissions)
      Sub-step 21.10f: README "Run in Docker" with the honest limits, acceptance rows
- [ ] 21.11 Console Investigator: local server, CLI and web clients (about 39 h plus 20.2; ADR 0039 Accepted 2026-12-13 as a design)
      ADR 0039 was Accepted on 2026-12-13 as a design decision (owner answer: Accept, with both points noted);
      Replaces 21.7. 21.11a (#329) and 21.11b (#331) are merged, on a fake model only; 21.11e is built
      offline (#479) and 21.11f is not built. Gates (ADR 0039 D8, amended by ADR 0041 D6): no code, offline or not, before the E1 live
      report is merged, except fake-adapter work, 20.2, the role PR and developer mode (ADR 0041 D6); the employment-agreement check recorded before 20.2; 20.2 `cerberus_core` merged before any real model call (21.11a and the terminal client may merge on the fake adapter before 20.2 and the check, owner 2026-12-13);
      21.11f also needs a dated money OK. The 50% stop applies.
      Progress 2026-12-26: ledger seal (#495, owner decision A): a missing or rolled-back spend ledger refuses with
      `ledger_missing` and no longer reopens the month cap; the owner runs the reset. The seal design (hash chain) is open.
      ADR 0048 (Accepted 2026-12-26, #497) sets the eval-window caps for the eval route only, with a December month cap of $2.00.
      The owner chose a one-day eval with a $2.00 day cap (2026-12-26). The ADR 0048 text and the runbook need that update (open fix lane).
      Sub-step 21.11a: Server core, fake model adapter, sessions, SSE events, token, POST rules (Opus security pass)
      Sub-step 21.11b: Context manager and masking; must also bound the current turn's tool outputs (two full 16 KiB results, about 13,100 tokens, exceed the 12,000-token cap; compaction drops only older outputs)
      Sub-step 21.11c: CLI client (`make inv`)
      Sub-step 21.11d: Web panel with the model switch
      Sub-step 21.11e: Bedrock adapter, allowlist, ledger rows and cap trips, eval and injection harness (Opus security pass)
      Progress 2026-12-26: built offline in #479 against a stubbed client, with a Sonnet review and the owner-chosen Opus pass.
      The real runtime package is merged offline in #489 (botocore stubber tests, no real call). Not ticked: no live call path is proven.
      Sub-step 21.11f: Live enable and published eval rows (gated: dated money OK); before the first paid call set the session budget or the injection suite's real-call count (20 sessions near $0.10 use the whole $2 of two months)
      Progress 2026-12-26: not done. The role PR is not started, and no dated money OK is given.
      ADR 0040 and 0041 (both Accepted 2026-12-13 as designs) change this step:
      21.11c is replaced by 21.15 (kept as the fallback), 21.11d moves into the Solid web (21.17), and
      21.11a may start on the fake model before the E1 report and before 20.2; 20.2 and 21.11b are then
      merged before any real model call. Developer mode (21.16) does not wait for the E1 report
      (owner, 2026-12-13). The other gates above hold.
- [x] 21.12 ADR 0040 to 0042: SolidJS front end, terminal client first, desktop and Rust later (3 h; Accepted 2026-12-13 as designs)
      Plan: [docs/plans/2026-12-13-frontend-solid-tui.md](docs/plans/2026-12-13-frontend-solid-tui.md).
      Done 2026-12-13 (#328). Hours are estimates; the 50% stop applies.
      Order: 21.11a, 21.13, 21.14, 21.15, 20.2, 21.11b, 21.16, 21.17, 21.18, 21.19.
      Actual order so far: 21.11a, 21.13, 21.11b, 21.14 (21.11b ran before 20.2). Next: 21.15.
      Once 21.19 lands, the React screens of 21.1 to 21.6 and 21.9g are superseded (their ticks stay).
- [x] 21.13 Bun workspace and supply-chain CI: frozen lockfile, no install scripts, registry check, audit (3 h; ADR 0040)
      Done 2026-12-14 (#330). Dependabot has not yet run its `bun` entry.
- [x] 21.14 `client-core`: types from the OpenAPI file, SSE event reducer, Solid stores (4 h; ADR 0040)
      Done 2026-12-14 (#333), with the server's cancel, session list, history, delete and context-estimate
      routes that the terminal client needs (dated note in ADR 0039).
- [x] 21.15 Terminal client `make tui`: timeline, input, status, AWS view, hostile-data tests (12 h; ADR 0041)
      Done only with keyboard tests for each dialog, menu and list (ADR 0041 D5).
      Done 2026-12-15 (#335, #336, #337), on the fake model only. The owner accepted the look on
      2026-12-15 and wants fine-tuning towards OpenCode's functionality; planned as 21.20 (ADR 0043, Accepted 2026-12-23; plan in docs/plans/2026-12-19-console-opencode-parity.md).
- [ ] 21.16 Developer mode: role-enable PR (owner applies; Sonnet security review) and adapter (2 + 5 h; ADR 0041)
      Gated: the employment-agreement check, 20.2, 21.11b and the money OK; not the E1 report (owner, 2026-12-13). The December OK lapses 2026-12-31; a later month needs a new dated OK.
      Progress 2026-12-31: not built. Its gates 20.2 and 21.11b are merged and the employment-agreement check is recorded.
      The ops agent role is merged and applied by the owner (#529; a second optional profile in #530). A live call is still impossible: in the Bedrock playground both Claude Haiku 4.5 and Amazon Ergo 1.0 answer `ValidationException: Operation not allowed` (an account-level cause; an AWS Support case text is prepared). No dated money OK is given, and the December exception ended 2026-12-31.
- [ ] 21.17 Solid web: our own timeline and components (25 h; ADR 0040)
      Kobalte for dialogs, menus and lists; each is done only with its keyboard tests (ADR 0040 D2).
      Built and merged; waiting for the owner's look at make app-web before the tick. A review pack was delivered 2026-12-20. The owner judged the web a "service website, not a product" on 2026-12-30; the workspace redesign is step 21.22 (Review 2 and Review 3 decide these ticks).
- [ ] 21.18 Solid web: rebuild the replay, runs and security screens with their tests (12 h; ADR 0040)
      Built and merged; waiting for the owner's look at make app-web before the tick. A review pack was delivered 2026-12-20.
- [x] 21.19 Retire the React app after parity and switch the image to the Solid build (3 h; ADR 0040)
      Done 2026-12-17: PRs #351 and #352, and PR C (`console/app` deleted; the image builds `console/web`).
      The owner accepted the 211.7 MB image (#356). Leftovers, with reasons, are in `console/web/README.md`:
      the npm-audit row of the security snapshot, the PR #312 threat-model paths, and the LinkedIn article paths.

- [ ] 21.20 Console parity with open-source coding-agent consoles, as our own code (ADR 0043, Accepted 2026-12-23; plan in docs/plans/2026-12-19-console-opencode-parity.md)
      Added 2026-12-20. Ideas only, no copied code, text or names (ADR 0043 D2); each PR records its idea source. Fake model only; no real-model call.
      The step stays open until every sub-step is done. The owner's answers of 2026-12-19 are in the plan.
      Progress 2026-12-31: still open are 21.20l and slice B of 21.20t. The 21.20m views are merged (#511).
      - 21.20a Session list: filter, search, title, `--last`, model in the status line (done 2026-12-20, #385)
      - 21.20b Command palette on web (Ctrl+K), argument hints, `/export` stub (done 2026-12-20, #387)
      - 21.20c Local masked `/export` (text, no network) and retry the last turn (done 2026-12-20, #393; the TUI export file write is its own commit e025f7e)
      - 21.20d Collapsible tool blocks with arguments and run time (done 2026-12-20, #392)
      - 21.20e Config file `~/.cerberus/console.json` and two themes, TUI and web (done 2026-12-20, #398)
      - 21.20f Evidence refs `@run:<id>`, resolved to one recorded aggregate row (done 2026-12-21, #424, #428 to #430; Opus security pass before #424)
      - 21.20g Generic ask-first for any live read, default No (done 2026-12-22, #444, #445)
      - 21.20h API doc and example client from `openapi.json` (done 2026-12-20, #402)
      - 21.20i Keymap file (done 2026-12-20, #404)
      - 21.20j Run compare view, a diff of two recorded runs (done 2026-12-21, #407, #412, #416)
      - 21.20k Tabs for several sessions (done 2026-12-21, #411, #415, #422)
      - 21.20l Prompt modes "triage" and "explain", and `/btw` (not started; gated: needs an eval per mode)
      - 21.20m House rules file (ADR 0046 is Accepted 2026-12-26, #488. The server loader (#492) and the route `GET /api/inv/rules` (#493) are merged on the fake model, off by default. The `api.ts` `getRules` edit was approved by the owner and merged (#504), and the S3 and S4 views (the `/rules` views in the terminal and the web) are merged (#511).)
      - 21.20n Local run view: a read-only timeline of one recorded run or session, with per-call latency (slice 1 done 2026-12-20, #400: read-only route `GET /api/inv/sessions/{id}/run`, aggregates only; slice 2, the web and TUI views, merged as #401 on 2026-12-20; per-call latency for sessions is not recorded yet; 21.20n-b, the triage latency sidecar, merged in #389)
      - 21.20o Cost and context meters in the status line (done 2026-12-21, #423)
      - 21.20p Saved prompt templates, terminal and web (done 2026-12-22, #434 to #437)
      - 21.20q Headless `cerberus run` with `--json` and signals (done 2026-12-22, #438, #439)
      - 21.20r Session import, read only: terminal `/import` (#457, 2026-12-23), web (#481, 2026-12-25), import polish (#484, 2026-12-26)
      - 21.20s Read-only `/policy` view: route (#452) and terminal and web screens (#453), 2026-12-23
      - 21.20t Leader key, long drafts and their UI. Slice A, the leader key and which-key hint: terminal #454 (2026-12-23) and web #485 (2026-12-26). Slice C, the multi-line composer (#491) and `/draft` (#494), built under ADR 0047 (Accepted 2026-12-26, #490), 2026-12-26. Slice B, the external editor, is deferred and gated.
      - 21.20u Owner decision marks (ADR 0045; gated; 18.5 h in 4 slices S1 server, S2 client-core, S3 terminal, S4 web; the scope switch is part of S1) (ACCEPTED; done: S1 #447, S2 #448, S3 #449, S4 #450, all merged by 2026-12-23)
      - 21.20v Findings and reviews list, read only: server route, terminal and web screens (done, #440, #441, #443)
- [ ] 21.21 Versioning and releases (VERSION, names table, CHANGELOG, display, release procedure; 3 slices: S1 core, S2 display, S3 docs and CHANGELOG backfill) (S1 done, #458; S2 done: OpenAPI release key, footer and --version in the terminal and run client, README status line; web footer #461 and the README status line are done. S3: the 0.1.0 changelog draft is merged (#459); release PR #464 is a draft and waits for the owner to accept Milestone 1 and set the date and tag; Milestone 1 now redefined: local CLI, see 21.23 (M1))
- [ ] 21.22 Console product shell: workspace first, one design language for the terminal and the web (ADR 0050, Accepted 2026-12-30; about 39.5 h (U) of slices, up to 3 lanes, three owner reviews (ADR 0050 Amendment 1 of 2026-12-30); Phase A (terminal) built and tested, Review 1 accepted by the owner on 2026-12-31; Phases B and C paused; Phase A done; PAUSED: web, ADR 0050 Amendment 2 D7)
      - 21.22a ADR 0050 and its plan (2 h): done 2026-12-30 (#531)
      - Phase A, terminal: build, test, Review 1, fix buffer
      - 21.22b T1 design tokens in client-core, terminal colours read them, token-contrast test (2 h): done (#532)
      - 21.22c T2 terminal layout: sidebar, status line (3 h): done (#535)
      - 21.22d T3 terminal tool blocks: glyphs, durations, fold keys (3 h): done (#534)
      - 21.22e T4 start screen and help overlay (2.5 h): done (#540)
      - 21.22f T5 theme roles polish, with a lighter dark-muted colour that passes AA 4.5:1 (1.5 h): done (#539)
      - Test phase A: hostile and failure cases; real tmux captures at 80, 120 and 140 columns; full cloud `make verify` (2 h): done (#541, #544); the cloud `make verify` is not run yet
      - Review 1 (owner): `make tui`; checklist items 1, 3, 4, 5, 6, 8, 9: accepted by the owner on 2026-12-31
      - Fix buffer A (3 h): not used (closed by the acceptance of Review 1)
      - Side fixes: torn-read server fix (#537), build and test rules (#538), dev-session commands (#543)
      - Phase B, web workspace: build, test, Review 2, fix buffer. PAUSED (web, ADR 0050 Amendment 2 D7)
      - 21.22g W0 showcase screens as lazy chunks, entry and total bundle budgets (3 h): done (#533)
      - 21.22h W1 routes: `#/` workspace, old hash routes kept as aliases (2 h). PAUSED (web, ADR 0050 Amendment 2 D7; resumes under a later web milestone)
      - 21.22i W2 workspace layout: sidebar, transcript, composer, status bar, no page scroll (6 h). PAUSED (web, ADR 0050 Amendment 2 D7; resumes under a later web milestone)
      - 21.22j W3 centred connect prompt (1.5 h). PAUSED (web, ADR 0050 Amendment 2 D7; resumes under a later web milestone)
      - Test phase B: browser tests; axe in both themes; screenshots S1 and S2 made on CI (2 h). PAUSED (web, ADR 0050 Amendment 2 D7)
      - Review 2 (owner): `make app-web`; checklist items 1, 2, 3, 4, 8, 9. PAUSED (web, ADR 0050 Amendment 2 D7)
      - Fix buffer B (3 h). PAUSED (web, ADR 0050 Amendment 2 D7)
      - Phase C, web complete: build, test, Review 3, fix buffer. PAUSED (web, ADR 0050 Amendment 2 D7)
      - 21.22k W4 web tool blocks, empty and error states (4 h). PAUSED (web, ADR 0050 Amendment 2 D7; resumes under a later web milestone)
      - 21.22l W5 key parity and help overlay (3 h). PAUSED (web, ADR 0050 Amendment 2 D7; resumes under a later web milestone)
      - 21.22m W7 Recorded data section, showcase in the main pane (2 h). PAUSED (web, ADR 0050 Amendment 2 D7; resumes under a later web milestone)
      - 21.22n W6 and W8 screenshot baselines, README, demo script, architecture page (4 h). PAUSED (web, ADR 0050 Amendment 2 D7; resumes under a later web milestone)
      - Test phase C: full browser suite; bundle check; demo-script walk; cloud `make verify` (2.5 h). PAUSED (web, ADR 0050 Amendment 2 D7)
      - Review 3 (owner, final): all 9 checklist items; items 5, 6, 7 new; screenshot S3; ~~Milestone 1 sign-off~~ (Milestone 1 now closes on 21.23 M1). PAUSED (web, ADR 0050 Amendment 2 D7)
      - Fix buffer C (3 h). PAUSED (web, ADR 0050 Amendment 2 D7)
- [ ] 21.23 Console CLI, three layers and slices (ADR 0050 Amendment 2, Accepted 2026-12-31; Milestone 1 = local CLI; plan [docs/plans/2026-12-31-console-three-layers-cli.md](docs/plans/2026-12-31-console-three-layers-cli.md), section 7; about 56.5 h (U) of slices (35.5 h plus the 21 h settings panel of ADR 0052; S8+ not counted), one PR per step; Ollama under ADR 0051 (Accepted 2026-12-31); client settings under ADR 0052 (Accepted 2026-12-31))
      - Milestone 1 now closes on the local CLI (the settings panel 21.23p to 21.23v and S4 to S6b), not on web Review 3 (ADR 0052 amends D15 of Amendment 2).
      - The owner added the settings panel to 21.23. Its estimate is now 56.5 h (U). The 150 percent rule (ADR 0039 D9) applies to each slice and to this new total.
      - Order of work: 21.23p to 21.23v (settings), then 21.23f, 21.23g, 21.23j, 21.23i, 21.23k, 21.23l, 21.23m, 21.23n and 21.23o. F9 (21.23j) merges before the first Ollama call.
      - 21.23a S0 record and plan state (2 h): done (#549)
      - 21.23b S1 CLI intro page `docs/guides/cli.md` (1.5 h): done (#549)
      - 21.23c S2 `cli.json(c)` loader in client-core (2.5 h): done (#553)
      - 21.23d S3 `cerberus.json(c)` loader in the server (4 h): done (#552)
      - 21.23e S4 `serve` and `--server` (attach), two clients on one server (3 h): PR A done (#554, `serve [directory]`, the busy rule proven by a 20-round stress test); PR B done (#555: the strict `--server` URL rule with `[::1]`, URL checked before the token is read, `parseTuiArgs`, the `<directory>` notice, a capture of two TUIs)
        S4 also adds the `<directory>` argument. It sets the start folder for the project-file search (D11.2). The default is the current folder. The path is resolved with realpath and must exist. It only sets where the search starts, and the search still stops at the git root. Open for the S4 card: with one shared service and many clients, which start folder applies per session (the client sends its own start folder; the card decides).
      - 21.23f S4b shared service: `service start`, `service set disabled`, lock file, loopback `--server` (3 h): built 2027-01-01 (PR #571)
      - 21.23g S4c `--standalone` private server (1 h): built 2027-01-01 (PR #575; `console/scripts/tui.sh`, `console/cerberus_app/standalone.py`; also the default while the shared service is disabled)
      - 21.23h S5a ADR 0051 Ollama, Opus plan through `/decision` (2 h): done: ADR 0051 accepted 2026-12-31 (PR #550)
      - 21.23i S5b1 Ollama scope switch and config keys (2.5 h): built 2027-01-01 (PR #577; ADR 0051 D1, D2, D10; own Sonnet security review). The shared service and `--standalone` start in the cerberus scope and ignore an enabled Ollama: ADR 0051 Amendment 1 (Accepted 2027-01-01)
      - 21.23j F9 mask a bare 12-digit run (ADR 0024 Amendment 1; 2 h (U)): done 2026-12-31 (PR #560); the amendment is Accepted (owner, 2026-12-31; text as written: a bare 12-digit run only; the dashed 4-4-4 form stays an open add-on); merge before the first Ollama call against a model (S5b2 owner run)
      - 21.23k S5b2 Ollama adapter, local gate, "local test model" label (4 h): not started; ADR 0051 accepted 2026-12-31 (PR #550); needs 21.23j merged; ADR 0051 Amendment 1 accepted 2027-01-01 (PR #578); own PR and own Sonnet security review
      - 21.23l S6 `run` on the fake model and on Ollama (2 h): not started
      - 21.23m S6b `mini`, a second interface, with its own owner review (3 h): not started
      - 21.23n S7 `debug paths` (1 h): not started
      - 21.23o M1 Milestone 1 review (local CLI; F-9 is its own step 21.23j and merges before it) (2 h): not started
      - 21.23p ST0 acceptance and record edits (ADR 0052), with two owner-approved additions (2026-12-31): the status lines in ADR 0039, 0045 and 0050, `docs/adr-status.md`, `Phases.md`, the `CLAUDE.md` wording, threat-model row 29; (a) a `make` target that runs the whole file list of each CI test job exactly as CI does, with `PYTHONPATH` unset (lanes use it before they report); (b) one standing-merge-word line in `CLAUDE.md`, Safety, for green PRs that are not IAM, Terraform, ADR or release PRs, with the existing dates (given 2026-12-26, expires 2027-01-04) unless the owner extends it (about 2 h (U) in total): done 2026-12-31 (PR #558); ADR 0052 Accepted 2026-12-31 (#556). This is an ADR PR: it needs the owner's explicit `merge #N`. Read the `CLAUDE.md` diff first (it must stay under 60 lines and ASCII: `make claude-md-check`)
      - 21.23q ST1 typed settings catalogue and the two layout keys `startSidebar` and `startToolBlocks` (2.5 h): done 2026-12-31 (PR #559)
      - 21.23r ST2 settings panel for Look and Layout, run-only, live theme (4 h): done 2026-12-31 (PR #562); the theme row is not live yet
      - 21.23s ST3a the pure comment-preserving edit, its fuzz tests and its own Sonnet review (5 h): done 2026-12-31 (PR #561)
      - 21.23t ST3b the writer, Save, carry-over from `console.json`, Reload from file, its own Sonnet security review, a new threat-model row and an update of row 29 (4.5 h): done 2026-12-31 (PR #564)
      - 21.23u ST4 key rows with capture, and the fix for the fixed leader heading in help (2.5 h): done 2026-12-31 (PR #565). ST4 owns the D2 "Undo changes" row and the D3 "(set in file)" mark, which ST3b does not build.
      - 21.23v ST5 docs, a capture and the owner's look (1.5 h): docs, captures and the guide [docs/guides/settings-look.md](docs/guides/settings-look.md) merged 2027-01-01 (PR #566, owner: "merge #566"); owner's look done 2027-01-01, all steps pass
      - S8+ later pages of the OpenCode docs, not started

---

When every subtask in a phase is checked: mark that phase ✅ Complete here,
flip its status cell in [docs/plan.md](docs/plan.md)'s roadmap table,
record the completion in [checkpoint.md](checkpoint.md), and update
[README.md](README.md)'s Roadmap table —
`/end-day` keeps all four in sync together.
