# cerberus-platform — Build Plan

_Last updated: 2026-08-03 · Status: living document_

## Purpose

`cerberus-platform` is a portfolio project that demonstrates end-to-end
competence across three overlapping roles:

- **Data Platform Engineering** — a working lakehouse: ingestion, medallion
  storage, transformation, a queryable serving layer, data quality, and lineage.
- **Platform Engineering** — everything provisioned as code, with CI/CD,
  orchestration, observability, and reliability baked in rather than bolted on.
- **Cloud Engineering** — real AWS breadth (S3, IAM, Lambda, EKS, Athena,
  networking) designed against Well-Architected principles.

The goal is not a demo that runs once. It is a repository whose commit history,
ADRs, and phased deliverables read as evidence that the author can design,
build, automate, and operate a data platform.

## Guiding principles

1. **Ship a thin end-to-end slice first.** A minimal pipeline that ingests,
   stores, transforms, and serves data is worth more than a half-built
   ingestion layer. Get to "queryable" fast, then deepen.
2. **Everything as code.** After Phase 0, no resource is created by hand. If
   it isn't in Terraform, it doesn't exist.
3. **Build by hand once, then automate.** Each foundational piece is created
   manually first (to understand it), then re-created as code (to own it).
4. **Every phase is a portfolio artifact.** Each phase ends with something
   demonstrable: a module, an ADR, a screenshot, or a short write-up.
5. **Cost discipline is a feature.** Free tier wherever possible; non-free
   resources (notably EKS) are spun up per-exercise and destroyed immediately.
   `terraform destroy` is part of the workflow, not an afterthought.
   Phase 17 is an exception to the $20/month guardrail: owner-approved
   2026-11-25 for Phase 17: ceiling $40, stop at $25 attributable; terms in
   ADR 0030 (17.1, Accepted 2026-11-28).
6. **Decisions are recorded.** Every significant choice becomes a numbered ADR
   in `docs/adr/`.
7. **The build leads, courses follow.** Building this platform is the primary
   learning path; courses concrete concepts encountered while building and
   never gate a phase. See
   [courses-map-to-phases.md](courses-map-to-phases.md).
8. **Work ships via PR-per-push, tagged at phase completion.** Superseded
   2026-08-12 — the original branch-per-phase/PR-per-phase shape (below)
   lasted one day before being dropped in favor of visible daily activity;
   the replacement pins that down properly instead of leaving it inferred
   from inconsistent practice. Each unit of work — a subtask, a fix, a
   review finding, not necessarily a whole phase — ships on its own branch
   and merges into `main` via a PR, same-day rather than batched to the end
   of a phase. Merges are regular merges, never squashed — history stays
   intact, not flattened. This is a followed **convention**, not GitHub
   branch protection: there's no CI check yet for a protection rule to gate
   on (that arrives in Phase 5's `terraform plan` on PR), so enforcing it in
   GitHub today would only police ceremony. Routine `/start-day`/`/end-day`
   checkpoint-only commits (`Phases.md`, `checkpoint.md`, no code) are
   exempt — they stay direct-to-`main`, as they always have, since there's
   no code in them to review. Every phase completion also gets an annotated
   git tag (`vN-<phase-name>`, e.g. `v1-mvp`) as a fixed,
   portfolio-referenceable milestone — Phases 0 and 1 were tagged
   retroactively (`v0-foundation`, `v1-mvp`) since they predate this
   principle and already lived as direct-to-`main` history not worth
   rewriting.

   _Superseded shape (2026-08-10 to 2026-08-11):_ phase implementation work
   happened on a branch and merged via one PR per phase by default, split
   into more only if a phase's scope genuinely warranted it. Abandoned after
   one day (2026-08-11) because batching a whole phase into a single PR
   read as less active than daily commits — but the replacement wasn't
   actually written down until now, so 2026-08-11's work shipped
   inconsistently (one phase-batched PR, one direct-to-`main` push) under a
   policy that no longer matched practice.

## The data domain — synthetic payments

From Phase 1 onward the platform models **synthetic payments data**:
transactions, merchants, customers, settlement status. Chosen because it is
richer than a telemetry feed (joins, aggregations, late-arriving records,
status transitions all fall out naturally), it is a domain reviewers
immediately understand, and it forces real thinking about PII-shaped handling
even though every record is generated.

Phase 0's weather ingestion was a placeholder to prove the ingestion mechanism
end to end. It remains in the repository as the Phase 0 artifact; the payments
generator supersedes it as the pipeline's data source from Phase 1.

## Cross-cutting tracks

These are not phases — they run through every phase.

- **IaC in Terraform.** Every resource from Phase 1 onward is provisioned as
  code against the state backend hand-built in Phase 0. There is no separate
  "convert to Terraform" phase; each phase writes its own modules.
- **Architecture.** Every phase closes with a Well-Architected pass against
  its own work and an ADR recording the reasoning — tracked as a real subtask
  in [Phases.md](../Phases.md), not left as an aspiration. Architecture is
  built by repetition across phases, not deferred to a hardening phase at the
  end. Hardening concerns land where they belong: VPC design and multi-AZ with
  EKS in Phase 3, the least-privilege IAM review in Phase 7, tagging at
  creation time throughout. Each pass has **two required parts, not one**:
  the ADR, and saving a new milestone on the `cerberus-platform` AWS
  Well-Architected Tool workload (named `phase-N-<slug>-complete`) — the
  subtask isn't done until both exist, not just the ADR. checkpoint.md's
  Reference section has the method (read the pillars as a design lens
  continuously; the Tool review only after a phase's work actually exists)
  and the workload's current tracked milestone state.
- **Cost + tagging.** Resources are tagged when created, never retrofitted.
  Cost is reviewed in each phase's Well-Architected pass rather than batched
  into a cleanup phase.
- **AWS Agent Toolkit** (`aws-core@claude-plugins-official`, installed
  2026-08-11, user scope) is in scope for the rest of the build. Two
  capabilities: its MCP doc-search/read tools, always available and the
  fallback for anything no packaged skill covers — notably Terraform, since
  no `aws-terraform` skill exists at all — and its 20 packaged skills, used
  where they map to a remaining phase: `aws-compute` (4.1, Step Functions),
  `aws-observability` (Phase 6), `aws-iam` (7.3), `aws-sdk-python-usage`
  (boto3 pattern-checking, already caught one real bug in Phase 2).
  `aws-containers` is named for ECS/Fargate/ECR, not EKS specifically, so
  its actual usefulness for Phase 3 is unconfirmed — worth checking at 3.2.

## The MVP — Milestone 1

The MVP is the **thinnest lakehouse that works end to end**:

> Synthetic payments data is ingested and lands in S3 **bronze** → a minimal
> transform promotes it through **silver** to **gold** → the gold layer is
> queryable in **Athena** — and the entire stack is provisioned by
> `terraform apply`.

**Definition of done:**
- A reviewer runs a single Athena query against the gold table and gets a result.
- `terraform apply` builds the whole thing from nothing; `terraform destroy`
  removes it cleanly.
- The pipeline runs on a schedule without manual intervention.

The MVP spans **Phases 0–1**. Everything after Phase 1 is "greater engineering"
layered on top of a platform that already works.

## Roadmap overview

| Phase | Theme | Stack introduced | Course alignment | Status |
|------:|-------|------------------|------------------|--------|
| 0 | Foundation (built by hand) | Git, AWS CLI, S3, IAM, bash, systemd | DevOps prereq, Linux | ✅ Complete |
| 1 | **MVP: end-to-end lakehouse** | Terraform, Glue Data Catalog, Athena, dbt | AWS Cloud Practitioner, S3, IAM, Terraform | ✅ Complete |
| 2 | Event-driven ingestion | Lambda, S3 events / EventBridge | AWS Lambda | ✅ Complete |
| 3 | Scalable compute | EKS, Spark Operator | AWS EKS | ✅ Complete |
| 4 | Orchestration | AWS Step Functions | _(course gap — AWS workshop)_ | ✅ Complete |
| 5 | CI/CD | GitHub Actions + OIDC (ADR 0011; CodePipeline was the first plan) | AWS CodePipeline | ✅ Complete |
| 6 | Observability & data quality | CloudWatch, dbt tests | AWS CloudWatch | ✅ Complete |
| 7 | End-to-end platform validation | synthetic payments at scale, Well-Architected review, Prometheus metrics for EKS/Spark | AWS SAA _(parallel track)_ | ✅ Complete |
| 8 | Scale validation | Apache Iceberg, incremental processing, Spark tuning, node autoscaling + Spot, AWS Budgets | _(course gap — Iceberg and Spark docs)_ | ✅ Complete |
| 9 | Demo console (UI + terminal) | A serverless browser console (S3 + CloudFront + Cognito + API Gateway + a command Lambda): landing page, a live Grafana per session, and a terminal panel limited to a read-only `cerberus` command set (ADR 0024) | _(CloudFront, Cognito and API Gateway docs)_ | 🔨 In progress |
| 10 | Pipeline status & alerting | Prometheus exporter for the batch pipeline, PromQL, Grafana dashboards as code, Alertmanager, SLO burn-rate alerts, a terminal status view | _(Prometheus and Grafana docs; Google SRE Workbook, alerting on SLOs)_ | 🔨 In progress |
| 11 | Databricks interoperability | Unity Catalog federation to AWS Glue (Cerberus's Iceberg tables, no copy), Databricks Terraform provider, serverless SQL and jobs, Lakeflow | _(Databricks Academy; Databricks docs)_ | ⬜ Planned |
| 12 | Platform tooling in Go | Go, AWS SDK for Go v2, `cerberusctl` CLI | _(Go docs, AWS SDK for Go v2 examples)_ | ⬜ Planned |
| 13 | Streaming ingestion | Apache Kafka (KRaft, one start/stop EC2 instance), Go producer and consumer | _(Kafka docs; KodeKloud Kafka if available)_ | ⬜ Planned |
| 14 | AI operations agents | Claude on Amazon Bedrock (Converse API tool use), a local MCP server over the read-only command set, an evaluation set replayed from past runs | _(Amazon Bedrock docs; MCP specification; Anthropic tool-use and evaluation docs)_ | ⬜ Planned |
| 15 | Public showcase | A sanitised metrics snapshot on the standing edge (S3 + CloudFront), an interactive run explorer, a Databricks partner column from Phase 11 | _(CloudFront docs)_ | ⬜ Planned |
| 16 | Development traceability | A generated record linking each subtask to its ADR, plan, PR and run record (`history.json`), shown on the site and as a Databricks AI/BI dashboard | _(Git documentation, merge commits; ADR 0029)_ | ⬜ Planned |
| 17 | Launch Day | A modelled game-launch download surge: CloudFront delivery per session, a second synthetic event family through bronze, silver and gold | _(CloudFront docs; ADR 0030 (Accepted))_ | ✅ Complete |
| 18 | Engagement E1: RTR participant readiness | A fictional federally regulated digital bank on Canada's Real-Time Rail: an `rtr` event family, a rules fraud API and a triage agent with a measured eval in `ca-central-1` | _(Amazon Bedrock docs; AWS Lambda and API Gateway docs)_ | 🔨 In progress |
| 19 | Cerberus Console v2 | An invite-only agent chat panel on the serverless console, installable as a PWA: a run explorer and E1 replay first, then a capped chat that keeps the evidence-or-silence rule | _(Amazon Cognito, API Gateway and DynamoDB docs; ADR 0035 (Accepted))_ | 🔨 In progress |
| 20 | Cerberus Incident Replay Lab (Platform Ops pack) | A lab that replays real public outages on a local kind cluster with a hidden truth, and a read-only agent role scored against it; a console player shows each replay | _(ADR 0036)_ | 🔨 In progress |
| 21 | Cerberus Console local app | A local React 19 + FastAPI product app on 127.0.0.1 for demos and videos: the E1 replay first, then the run explorer, optional live read-only data and a gated chat | _(ADR 0037 (Accepted))_ | 🔨 In progress |

🎯 **MVP is complete at the end of Phase 1.**

## Phases in detail

### Phase 0 — Foundation (built by hand) ✅
- **Goal:** Stand up the project skeleton and land raw data in S3 by hand.
- **Stack:** Git/GitHub, AWS CLI, S3, IAM, bash, systemd.
- **Tasks:** 0.1 repo scaffold · 0.2 AWS account hygiene + billing alarm ·
  0.3 manual S3 bronze bucket · 0.4 bash ingestion script on a systemd timer ·
  0.5 manual Terraform state backend (S3 + DynamoDB lock).
- **Done when:** raw data lands in `s3://.../bronze/` on a schedule, created
  entirely by hand.
- **Artifact:** the scaffolded public repo + a working ingestion script.
- **Live resources:** see [Existing infrastructure](#existing-infrastructure).

### Phase 1 — MVP: end-to-end lakehouse 🎯 ✅
- **Goal:** Make synthetic payments data flow end to end and become queryable —
  provisioned entirely as Terraform.
- **Stack:** Terraform (medallion S3 module, IAM module, state backend as
  code), a synthetic payments generator, a minimal transform promoting
  bronze → silver → gold, Glue Data Catalog for schema, Athena for query,
  dbt for the gold models.
- **Done when:** the MVP definition of done above is met — `terraform apply`
  builds it, `terraform destroy` removes it, and an Athena query against gold
  returns a result.
- **Artifact:** reusable Terraform modules + a working, queryable lakehouse +
  a demo query + ADRs (medallion layout, synthetic data design) + an
  architecture write-up. **This is the first thing worth putting on a resume.**

### Phase 2 — Event-driven ingestion ✅
- **Goal:** Replace the scheduled bash pull with event-driven ingestion.
- **Stack:** Lambda triggered by S3 events / EventBridge.
- **Done when:** dropping a file (or an upstream event) triggers ingestion
  automatically, no timer required; the Phase 0 systemd timer is retired.
- **Artifact:** Lambda function as code + ADR (push vs. pull ingestion).

### Phase 3 — Scalable compute
- **Goal:** Move the heavy transform onto distributed compute.
- **Stack:** Spark on EKS (via the Spark Operator), on a purpose-designed VPC.
- **Networking:** this is the one part of the platform that genuinely needs VPC
  design — subnets, AZ spread, routing — since the rest of the stack is
  serverless. Multi-AZ node groups are decided here too, not deferred.
- **Cost note:** EKS is **not** free-tier (~$0.10/hr control plane). Provision,
  run the job, `terraform destroy`. Treat as a spin-up/tear-down module.
- **Done when:** a Spark job runs on EKS against S3 and writes to silver/gold.
- **Artifact:** VPC + EKS + Spark manifests as code, an ADR on the network
  design; doubles as CKA-adjacent practice.

### Phase 4 — Orchestration
- **Goal:** Turn a sequence of jobs into a managed pipeline.
- **Stack:** AWS Step Functions — serverless, pay-per-transition, no standing
  scheduler to host or pay for.
- **Done when:** the full ingest → transform → serve flow runs as one
  orchestrated state machine with retries and visibility.
- **Artifact:** state machine definition as code + ADR (Step Functions vs.
  Airflow trade-off).

### Phase 5 — CI/CD
- **Goal:** No manual `apply`. Changes ship through a pipeline.
- **Stack:** GitHub Actions with OIDC (ADR 0011 chose it over the first plan,
  AWS CodePipeline); `terraform plan` on PR, `apply` on merge.
- **Done when:** a merged PR safely updates infrastructure and pipeline code.
- **Artifact:** pipeline config + a green build badge on the README.

### Phase 6 — Observability & data quality
- **Goal:** Make the platform operable and trustworthy — the platform-
  engineering differentiator.
- **Stack:** CloudWatch dashboards, alarms and log insights for infrastructure
  health; dbt tests (or Great Expectations) for data quality; pipeline health
  and slow-job alerting; lineage.
- **Done when:** dashboards show pipeline health and data freshness, and bad
  data fails the pipeline loudly instead of landing silently.
- **Artifact:** dashboards + data-quality suite + an SLO write-up.

### Phase 7 — End-to-end platform validation
- **Goal:** Prove the whole platform works as one system under a realistic
  synthetic payments workload — the capstone.
- **Stack:** scaled-up synthetic payments generation exercising every layer;
  the AWS Well-Architected Tool for a formal platform-wide self-review.
- **Security debt:** this is where Phase 0's deliberate shortcut is repaid —
  `cerberus-admin` still holds `AdministratorAccess`, and the least-privilege
  review scopes it (and every per-phase role) down to what is actually used.
- **Scope addition (2026-10-02): Prometheus for the EKS/Spark layer.**
  Phase 6's CloudWatch observability covers everything serverless/managed
  (Lambda, Step Functions, Fargate, Athena), because those publish to
  CloudWatch natively. The ephemeral EKS cluster and the Spark jobs on it
  (driver/executor, Spark Operator, pod/node metrics) are the one layer it
  doesn't see. Prometheus is the native tool there. The central tension is
  that Prometheus expects a standing server while `dev-compute` is torn down
  after every exercise (ADR 0007), so where metrics live and how they are
  viewed is an ADR decision (ADR 0016), not settled here. The candidates are
  in-cluster only, an in-cluster agent writing to Amazon Managed Service for
  Prometheus, and CloudWatch Container Insights. The constraint is the one
  every ADR since 0005 has held: no new idle cost. Added inside Phase 7
  rather than as a new phase so the closing demo can show it.
- **Done when:** a full run from generated payments through bronze/silver/gold
  to an Athena result completes orchestrated, monitored, and tested — and the
  platform survives a self-run Well-Architected review.
- **Artifact:** an end-to-end demo (GIF or short video) that includes the
  Prometheus/Grafana view of the run, a Well-Architected review write-up, and
  a cost/security summary.

### Phase 8 — Scale validation
- **Goal:** Prove the platform by putting real load on it. Take the same
  pipeline from today's ~40k events to 100M events in three 10x steps
  (about 1M, 10M, 100M), find the bottleneck at each step, and fix it in
  the data layer or the infrastructure, whichever it lives in.
- **Thesis:** platform engineering and data engineering are tested
  together. The data work applies the load; the platform work answers what
  the load breaks. Infrastructure is added only when a measurement shows
  it is needed.
- **Stack:** Apache Iceberg tables in the Glue Data Catalog with
  incremental `MERGE` processing (ADR 0017); a Spark-based synthetic
  generator for large volumes (the ingestion Lambda's 15-minute limit
  cannot produce 100M events); Spark tuning (partition sizing, compaction,
  AQE, skew); node autoscaling and Spot for `dev-compute` (its own ADR);
  AWS Budgets.
- **Measured at every step:** run time, events per second, bytes read and
  written per run, cost per million events, Prometheus series count, and
  the data-quality suite (bronze → silver → gold reconciliation must stay
  clean).
- **Budget:** $20/month on a pay-as-you-go account, about $30 over the
  phase. Budgets alerts at $15 and $20 are in place before the first large
  exercise; the Phase 0 `$10` billing alarm stays as an early warning. Cost
  is checked after each step before climbing to the next one.
- **Timeline:** six weeks (from 2026-10-06).
- **Known risks:** new 7.3 permission gaps for Iceberg, Spot and
  autoscaling calls (expect root-console policy updates). Checked and
  cleared in 8.2 (2026-10-06): the Spot and on-demand vCPU quotas are 32
  each, and the account is on the Paid plan (`freetier
  get-account-plan-state`: `PAID`, `ACTIVE`, run as root because
  `cerberus-admin` can't read it), so the Free-plan EC2 restriction seen
  on 2026-08-18 no longer applies. $147.55 in credits remained, more than
  the whole phase budget; the Budget measures gross cost, so its alerts
  still fire while credits apply.
- **Known need before 100M (found 2026-10-09):** the data-quality suite's
  bronze checks scan all of bronze on every run. At 10M events bronze was
  4.36 GB, five checks passed the workgroup's 1 GiB cutoff and were
  cancelled (`exercise-20261009T074853Z`), so the suite moved to its own
  workgroup with a 10 GiB cutoff. That is a stopgap: each run scans about
  22 GB (about $0.11), and at 100M (about 45 GB of bronze) the same checks
  would cost more than $1 a run and pass any sensible cutoff. Before 8.9,
  the bronze checks must get cheaper -- for example, counting bronze from
  the generator manifests and the Lambda's own files, or checking only the
  runs since the last passing suite. The same day's 10M "after" run
  (`exercise-20261009T101830Z`) showed dbt has the same problem: the
  incremental `fct_transactions` merge passed the shared workgroup's 1 GiB
  cutoff (raised to 10 GiB), because every batch has events in all of the
  last 7–8 days and the merge can skip none of them. The realistic time
  spread (Planned later work) is what lets these scans prune. Status
  before 8.9 (2026-10-12): the bronze checks became a manifest ledger
  (#85); dbt's merge scanned 3.18 GiB at 37M silver events, ~12 GiB
  projected at the ~137M the 100M step lands on, so the shared cutoff
  went to 25 GiB (decided: keep the 37M and land 100M on top, rather than
  reset or build the time spread first).
- **Out of scope:** streaming (Kafka) and Airflow, now Phase 13 (on one
  start/stop EC2 instance, about $70/month if left running, so it follows
  the `dev-compute` spin-up/tear-down pattern); Delta Lake (ADR 0017); any
  language change -- 8.6–8.11 stay in Python, Spark and SQL, so the
  Phase 8 numbers show where the real limits are before Go is introduced
  (Phases 12 and 13).
- **Done when:** a 100M-event run completes orchestrated, with the
  data-quality suite clean, and run time and cost per million events are
  recorded for the 1M, 10M and 100M steps.
- **Artifact:** a results write-up with the per-step numbers and charts, a
  demo video, ADRs for each decision, and Well-Architected milestone 8.

### Phase 9 — Demo console (UI + terminal)
_Parked under ADR 0031 (Accepted 2026-11-30): 9.6 and 9.7. 9.6 returns before any public command endpoint goes live._

_Added 2026-10-15, ahead of Phase 10 (pipeline status), which renumbered
the phases after it by one._

- **Goal:** Make the platform demonstrable to someone who will not read a
  GitHub repo: a browser console that shows the architecture, the latest
  run, the Grafana and Prometheus views, and a terminal panel where a
  visitor runs a small set of read-only commands (`cerberus status`,
  `runs`, `cost`, `dq`, `slo`) against the live platform.
- **Gap it closes:** today the platform is shown through the AWS console,
  Step Functions, a Grafana that exists only while `dev-compute` is up,
  and JSON run records. None of that works as a 10-minute walk-through for
  a stranger.
- **Why this skill set:** it joins network edge, identity and compute
  design: CloudFront and Cognito for access, least-privilege read-only
  roles for the command Lambda and a per-session Grafana instance, and a
  terminal that is safe to expose.
  The skill that sets an engineer apart here is designing the safe
  boundary, not the page.
- **Stack:** a serverless read-only terminal and landing page (S3 +
  CloudFront + Cognito + API Gateway + a command Lambda, a plain DOM
  terminal with a structured API, never a shell), standing and $0 idle
  (ADR 0024); a live Grafana on AMP built per session and destroyed
  after; the run records for data while `dev-compute` is down; a Python
  implementation of the commands now, moved to `cerberusctl` in Phase 12.
- **The central decision (its own ADR):** how a public-facing terminal
  stays safe. The command set is an allowlist with fixed arguments, the
  instance role is read-only, and the session has a time limit and an
  idle auto-stop. The ADR also decides CloudFront + Cognito versus an SSO
  tunnel, and how this console and ADR 0021's local Grafana share one
  Grafana instead of building two.
- **Out of scope:** a real shell, any write or run-control command (no
  starting or stopping an exercise from the UI), user accounts beyond the
  demo sign-in, and a rewrite in a web framework. Phase 10's pipeline
  status data shows up on the console once Phase 10 lands; until then it
  shows the Phase 7 views and the run records.
- **Done when:** from a clean browser, a signed-in visitor sees the
  architecture, the latest run and the dashboards, and runs each
  allowlisted command in the terminal panel; the escape and injection
  tests pass in CI; an attempt to run anything else is refused; and the
  stack costs $0 when stopped.
- **Artifact:** a short video of the console, the ADR, and
  Well-Architected milestone 9.

### Phase 10 — Pipeline status & alerting
_Added 2026-10-09, to follow Phase 8 directly._

- **Goal:** Make the result of every pipeline run visible at a glance --
  succeeded or failed, which step failed, how long each step took, how
  many events it processed, and whether the data-quality suite passed --
  on a Grafana dashboard and in the terminal, with an alert when a run
  fails or the data goes stale.
- **Gap it closes:** today a run's outcome is spread across the Step
  Functions console, CloudWatch, the exercise log and the JSON run record
  in `observability/scale/runs/`. The Prometheus agent and Grafana from
  7.7 (ADR 0016) see only the EKS/Spark layer, and only while
  `dev-compute` is up -- they are gone when the question "did last
  night's run pass?" is asked.
- **Why this skill set:** Prometheus, PromQL and Grafana are the
  open-source default for metrics in platform and SRE roles, and the
  skills that set an engineer apart are the layers on top: writing an
  exporter, alert rules and dashboards kept as code and tested in CI,
  and alerting on SLOs and error budgets rather than raw thresholds. This
  phase builds those on the six SLOs from 6.5, so it extends the existing
  stack instead of adding a second one.
- **Stack:** a small publisher for the batch pipeline (a hand-written
  Prometheus remote-write request (protobuf, snappy, SigV4 for `aps`) to
  AMP, per ADR 0021 and its 2026-11-20 amendment; no OpenTelemetry; reusing what `collect_run_metrics.py` already reads
  from Step Functions and the data-quality suite), following the
  Prometheus batch-job pattern -- last-run status and a last-success
  timestamp per step, not a scrape of a process that has already exited;
  Grafana with provisioned, version-controlled dashboards; Prometheus
  alerting rules with Alertmanager, unit-tested with `promtool test
  rules` in `code-ci.yml`; an error budget over runs (ADR 0021); a
  terminal view (`make status`) that runs the same PromQL queries as the
  dashboard, so both always show the same numbers.
- **The central decision (its own ADR):** where pipeline status lives
  while `dev-compute` is down, with no new idle cost -- the rule every ADR
  since 0005 has held. Candidates: a local Docker Compose stack
  (Prometheus, Grafana, Alertmanager, the exporter) that reads AWS on
  demand; the exporter's series written to the standing Amazon Managed
  Service for Prometheus workspace from 7.7 (a few hundred series, cents
  per month) with Grafana run locally or in-cluster; or Grafana Cloud's
  free tier. The ADR also decides dashboard tooling (provisioned JSON as
  in 7.7, or Grafonnet/Jsonnet) and whether the exporter uses the
  OpenTelemetry metrics SDK.
- **Known gap it also closes -- lineage on exercise runs (found
  2026-10-12):** the OpenLineage collector's route is unauthenticated only
  while `pipeline_active = true` (7.5 narrowed ADR 0013's open ingress to
  exercise windows). Since 8.3, `make exercise` starts executions by hand
  and leaves `pipeline_active = false`, so every exercise since
  2026-10-07 posted its lineage to a closed route: dbt-ol logged 348
  `403 Forbidden` responses (2026-10-07 to 10-09) and the runs finished
  normally with no lineage. Run status and lineage answer the same
  question -- what did the last run do -- so this phase decides how a
  hand-started exercise reaches the collector: opening the route for the
  exercise's own window, signing the producers' requests (SigV4, which
  dbt-ol and the Spark listener don't do out of the box), or moving
  lineage behind the same status stack.
- **Designed for Phase 14:** one named query set shared by the dashboard
  panels, the alert rules, `make status` and the agents' PromQL tool,
  with a CI check (D1); alerts that name the run through per-execution
  start and finish series (D2); and a reserved "AI review" panel on the
  run-status dashboard (D3). Alerting itself stays deterministic. See the
  [ADR 0021 amendment](adr/0021-pipeline-status-and-alerting.md#amendment-2026-11-12-designed-for-the-phase-14-agents)
  (Accepted 2026-11-12).
- **Out of scope:** log aggregation (Loki) -- the exercise already saves
  the Spark logs; a Go rewrite of the exporter or the terminal view --
  `cerberusctl status` belongs to Phase 12.
- **Done when:** after a successful run and a deliberately failed one,
  the dashboard and `make status` show each run's status, failed step,
  step timings, events and data-quality result; the failed run fires an
  alert; the failed-run alert names the execution; the AI review panel
  exists; the alert rules pass `promtool test rules` in CI; a hand-started
  exercise's lineage reaches the collector; and the stack costs $0 when
  idle.
- **Artifact:** a short video of the dashboard and terminal view across
  one passing and one failing run, the ADR, and Well-Architected
  milestone 10.

### Phase 11 — Databricks interoperability
_Parked under ADR 0031 (Accepted 2026-11-30): 11.2b onward. It returns if an engagement needs a partner engine (ADR 0028 holds)._

_Added 2026-10-09, after Phase 10 and before the Go tooling. Feature and
cost facts below were checked against the Databricks docs on that date;
re-check them in the phase's ADR. Updated 2026-11-20 (ADR 0028,
Accepted): Databricks Free Edition becomes the partner workspace and
presentation layer, in steps 11.2a-e; 11.2a-c run right after Phase 10,
ahead of 14.2-14.4. The plan is
`docs/plans/2026-11-20-databricks-free-edition-showcase.md`._

- **Goal:** Show where Databricks fits in a platform like Cerberus. Read
  Cerberus's Iceberg tables from Databricks with no copy, manage the
  Databricks side as code, and run the same workload on both engines with
  measured run time and cost per million events.
- **Why:** the target roles are platform engineering at companies that
  run Databricks, and solutions-architect or platform roles at Databricks.
  Both meet at one question -- how Databricks fits into the rest of a
  company's platform, and what it costs. Cerberus answers the first half
  from first principles; this phase answers the second half with real
  numbers instead of a feature list.
- **Free Edition scope (ADR 0028, Accepted):** the sanitised showcase JSON
  from git (the builder, moved here from step 15.2 as 11.2a) is loaded by
  the owner into Delta tables, with AI/BI dashboards and a Genie space on
  top (11.2b-c). If export or invites fail on Free Edition, record it; the
  Phase 15 gate then needs 11.2a-b only. The public sees exported images and a video on the Phase 15
  page; live access is by invitation only, because Free Edition cannot give
  an anonymous dashboard or app. No Databricks credential sits in CI or on
  a public host. 11.2d is the Lakeflow port of one pipeline step. 11.2e is
  an optional, time-boxed $0 spike: Free Edition reads Cerberus gold under
  a read-only role. It does not replace the trial, because cost per million
  events needs billing data. `comparison.json` is optional until 11.5.
- **Not a migration:** Cerberus stays the system of record and the only
  writer. Databricks is a second engine reading through the catalog --
  the same "pluggable through the Glue catalog" stance ADR 0002 takes for
  Redshift.
- **Stack:**
  - **Unity Catalog federation to AWS Glue** (GA since March 2025): the
    Glue catalog is mounted as a foreign catalog. Iceberg reads are
    supported; the foreign catalog needs its own `storage_root`.
    Databricks reaches Glue through an IAM role registered as a service
    credential, and S3 through an external location over the
    silver/gold paths.
  - **Databricks Terraform provider** for the Databricks side: the
    connection, service credential, external location, foreign catalog,
    grants and jobs. The IAM role it assumes lives in `dev-standing`.
  - **Serverless SQL warehouse and serverless jobs** only -- no classic
    compute, so no EC2 in the Cerberus account.
  - **Lakeflow Jobs / Lakeflow Declarative Pipelines** with expectations
    for the comparison port of one pipeline step, beside dbt and the
    data-quality suite.
- **Two environments, each for what it allows:**
  - **Free Edition** (no cost, no end date): serverless only, one
    workspace and one metastore, no account console or account-level
    APIs, outbound internet limited to trusted domains, at most 5
    concurrent job tasks, one 2X-Small SQL warehouse, compute shut down
    for the day when the quota is exceeded, non-commercial use only. Use
    it to build and rehearse the port at no cost.
  - **14-day free trial**: usage credits valid for 14 days (the AWS
    Marketplace listing caps them at $400); personal-email trials are
    capped (one SQL warehouse at 50 DBU/h, limited external network
    access). Needed for what Free Edition can't show: federation with
    Cerberus's own IAM role and S3, and account-level configuration.
    **Cost guardrail:** a Marketplace signup or a saved card switches the
    account to pay-as-you-go when the trial ends, so sign up without a
    payment method, keep the cancellation steps (terminate compute,
    remove the card, cancel the plan) in the runbook, and start the
    14-day clock only when the Terraform and the runbook are ready.
- **Measured:** the same input on both engines (the Phase 8 data), run
  time and cost per million events (Cerberus from its run records,
  Databricks from its billing data), plus the code, configuration and
  operational steps each one needs.
- **Open questions for the ADR:** the Glue federation docs require the
  service credential's AWS Lake Formation permissions to stay available,
  while Cerberus grants Glue access through IAM only -- check what that
  means here; whether Free Edition can reach Cerberus's S3 at all, given
  its restricted outbound access; and which provider resources work on a
  Free Edition workspace with no account-level API.
- **Out of scope:** migrating Cerberus to Databricks; Delta Lake as the
  storage format (ADR 0017); writes from Databricks into Cerberus's
  tables; classic compute in the Cerberus VPC; ML and AI features.
- **Done when:** the Free Edition dashboards are built from the showcase
  JSON and their images are committed through the image gate (11.2c); a
  Databricks SQL query reads Cerberus gold through the federated Glue
  catalog with no copy, under Unity Catalog grants defined in Terraform;
  one pipeline step runs on Databricks with its run time and cost recorded
  beside Cerberus's numbers; and the trial is cancelled with $0 of
  Databricks charges after it.
- **Artifact:** the Free Edition AI/BI dashboards and images, a
  comparison page (each Cerberus component beside its Databricks
  counterpart, with the measured numbers and what each gives up), the ADR,
  a short demo, and Well-Architected milestone 11.

### Phase 12 — Platform tooling in Go
_Parked under ADR 0031 (Accepted 2026-11-30): the phase._

- **Goal:** Replace the platform's operational scripts with one Go
  command-line tool, `cerberusctl`, that runs an exercise, collects its
  metrics and runs the data-quality suite -- with real concurrency and
  stronger failure handling than Bash.
- **Why Go here:** the work is many independent AWS calls (Athena queries,
  S3 listings, Step Functions and EKS polling, Cost Explorer), which
  goroutines run in parallel; one static binary has no Python environment
  to set up (the workstation's `.venv` drift and `uv` workarounds go away);
  and signal handling (Ctrl-C, SIGTERM, a dead pipe) is explicit code, not
  Bash traps -- the 2026-10-07 SIGPIPE bug that could skip the destroy is
  exactly what Bash makes easy to get wrong.
- **Why after Phase 8:** Phase 8's tools (`exercise.sh`,
  `collect_run_metrics.py`, `data_quality.py`) define the behaviour to
  match, and their run records are the regression test: `cerberusctl`
  must produce the same record for the same run.
- **Stack:** Go (current stable), AWS SDK for Go v2, a small CLI framework
  (standard library `flag`, or Cobra if subcommands warrant it), the
  existing Terraform via `os/exec` for plan/apply/destroy.
- **Scope:** `cerberusctl exercise` (preflight, apply, optional generator,
  execution, collect, guaranteed teardown, account check), `cerberusctl
  collect` (the metric record, `--cost-only`, `--dq-only`), `cerberusctl
  dq` (the 17 checks, all queries in flight at once, fail-closed),
  `cerberusctl status` (Phase 10's terminal view, same PromQL). The SQL
  of the checks stays in one place that both tools read until the Python
  versions are retired.
- **Engineering bar:** unit tests with fakes for the AWS clients, a
  `golangci-lint` + `go test` job in `code-ci.yml`, release binaries built
  in CI, and an ADR for the language and layout decision.
- **Done when:** a full exercise runs through `cerberusctl` with the same
  record and data-quality result as the Python tools, Ctrl-C at any stage
  still ends in the account check, and the Python and Bash versions are
  retired.

### Phase 13 — Streaming ingestion
_Parked under ADR 0031 (Accepted 2026-11-30): the phase._

- **Goal:** Add a streaming path next to the batch one: payment events
  flow through Apache Kafka into bronze continuously, and the Phase 8
  incremental silver job picks them up on its next run.
- **Why Go here:** a high-throughput producer and consumer is where Go's
  goroutines and channels pay off -- many partitions in flight, batching
  and back-pressure as plain code, a small memory footprint, and one
  binary per service in a container. Both are new components written in Go
  from day one, not rewrites.
- **Stack:** Apache Kafka (KRaft mode, one broker) on one start/stop EC2
  instance, following the `dev-compute` spin-up/tear-down pattern; a Go
  producer (synthetic payment events, same schema as ADR 0003) and a Go
  consumer that writes JSON Lines into bronze (a new prefix, decided by
  ADR, next to `payments/` and `payments_bulk/`); Airflow as planned
  earlier, if the phase's ADR still finds a job for it.
- **Measured:** events per second end to end, consumer lag, producer and
  consumer memory and CPU, delivery guarantees (at-least-once, with the
  silver job's insert-only merge on `(transaction_id, event_type)` as the
  deduplication), and cost per hour of the streaming stack.
- **Done when:** a sustained stream lands in bronze, the silver job
  ingests it incrementally with the data-quality suite clean (bronze →
  silver reconciles the new prefix too), and the stack tears down to $0.

### Phase 14 — AI operations agents
_Added 2026-11-08, after Phase 10 (the signals these agents read) and
numbered 14 so Phases 11–13 keep the numbers cited in ADR 0019, the README
and the checkpoint. ADR 0025 (Accepted 2026-11-08). 14.2–14.4 run directly
after Phase 10 (ADR 0021 amendment, Accepted 2026-11-12); 14.5–14.8 follow
after Phase 13.
Amended by ADR 0031 (Accepted 2026-11-30): 14.5 and the triage half of 14.7
are delivered by Phase 18; 14.4, 14.6, the review half of 14.7 and 14.8 are
deferred; revisit per ADR 0031._

- **Goal:** Review every run and explain every failure with evidence:
  GenAI agents read the run record, the Spark logs, the metrics and the
  Step Functions history, say what happened and why, cite the lines and
  values behind each claim, and propose a fix. A person approves anything
  that leaves the laptop.
- **Gap it closes:** the evidence for one run lives in six places (the run
  record in git, local git-ignored logs of up to about 245 KB per run, plus Spark logs, AMP, CloudWatch,
  the Step Functions history, data-quality results). Phase 10 alerts say
  that something is wrong. Nothing explains why across layers, and the
  owner reads the logs by hand. Headroom (the Athena scan against its
  cutoff) is also checked by hand before a larger run.
- **Why this skill set:** applied GenAI in operations is now a platform
  skill, and the hard parts are engineering, not prompting: tool design on
  a read-only boundary, injection and leak defences for attacker-shaped
  log text, cost caps enforced in code, and a measured evaluation rather
  than a demo claim. It is built on Cerberus's own rules and evidence, so
  it complements Databricks instead of competing with it.
- **Stack:** Claude on Amazon Bedrock through the Converse API with tool
  use; one tool registry built on the 9.3 command set, exposed in-process
  and as a local stdio MCP server; a read-only IAM role,
  `cerberus-ops-agent`; a deterministic core (per-step deltas against
  same-scale baselines, a linear headroom projection) that computes the
  evidence before any model runs; an evaluation set replayed from the
  labelled past incidents.
- **The central decision (ADR 0025):** how to add GenAI agents without
  breaking $0 idle, the read-only and human-approval rules, or ADR 0021's
  alerting design. Rules detect, the model explains and proposes, a human
  approves. The trigger is local and fail-open, the review goes in its own
  file, no AI action changes AWS, and monthly AI spend is capped at $2 in
  code.
- **Out of scope:** autonomous AWS changes, an always-on agent,
  fine-tuning, and a visitor-facing agent on the console.
- **Done when:** the live check (14.7) passes, the evaluation bar in ADR
  0025 is met, and the stack is $0 idle.
- **Artifact:** a short video of a failed run triaged with citations, the
  ADR, and Well-Architected milestone 14.

### Phase 15 — Public showcase
_Parked under ADR 0031 (Accepted 2026-11-30): the phase._

_Added 2026-11-20, numbered 15 so Phases 11–14 keep their numbers. It runs
after Phase 11 and before Phases 12 and 13. ADR 0027 (Accepted). It starts
when the 9.4 interactive page has shipped, 10.3 and 10.6 are checked,
11.2a-b are checked and 11.2c is checked or its failure is recorded (the
showcase builder and the Databricks Free Edition images), and 11.5 has a
recorded measured comparison. The plan is
`docs/plans/2026-11-20-public-showcase.md`._

- **Goal:** Let anyone from GitHub or LinkedIn see Cerberus's metrics and
  performance on a public page that is up all the time, with Databricks
  shown as a partner engine in its own column.
- **Gap it closes:** the dashboards and the terminal are invite-only, and
  the landing page shows no measured numbers. A viewer who is not invited
  cannot see how Cerberus performs, or how it sits beside Databricks.
- **Why this skill set:** publishing operational data safely is a platform
  skill. The hard parts are a data contract built from git only, a
  fail-closed redaction gate, abuse controls at the edge without breaking
  $0 idle, and honest positioning. Databricks is shown with its scope and
  source, never ranked.
- **Stack:** the existing standing edge (S3 and CloudFront), a snapshot
  builder (built in step 11.2a) over the run records and the 11.5
  comparison record, same-origin JavaScript on the 9.4 page, a CloudFront
  requests alarm, and a spike of the CloudFront Free flat-rate plan.
- **The central decision (ADR 0027):** how to show metrics to anonymous
  visitors without exposing the owner's machine or weakening ADR 0024. A
  sanitised static snapshot on the standing edge, refreshed on each merged
  run record. The terminal and the live Grafana stay invite-only.
- **Out of scope:** a laptop-hosted public stack, a port-forward or tunnel,
  anonymous Grafana, a live Databricks connection, and a ranked
  comparison.
- **Done when:** the live check (15.6) passes from a clean browser and a
  phone, no account ID, ARN or S3 URI is in the published files, the
  15.4 spike is closed before any public link, and the stack is $0 idle.
- **Artifact:** the public page, the ADR, and Well-Architected milestone 15.

### Phase 16 — Development traceability
_Parked under ADR 0031 (Accepted 2026-11-30): 16.3 and 16.4._

_Added 2026-11-20, numbered 16 so Phases 11–15 keep their numbers. It runs
after Phase 10 (10.7), before 14.2. ADR 0029 (Accepted). The plan is
`docs/plans/2026-11-20-databricks-free-edition-showcase.md`._

- **Goal:** Show how the platform was built and why. A generated record
  links each subtask to its ADR, plan, PR, merge commit, run record and
  dashboard panel.
- **Gap it closes:** the evidence is spread across Phases.md, the ADRs, the
  plans, the PRs and the run records, and the links are kept by hand.
- **Why this skill set:** keeping a delivery record as code, with a CI check
  that fails on dangling links, is a platform and audit skill.
- **Stack:** a Python generator with no AWS access, the read-only
  `GITHUB_TOKEN` in CI, `history.json` in the showcase data contract, and a
  Databricks AI/BI dashboard, "how it was built".
- **The central decision (ADR 0029):** what traceability means here: a
  generated record, not a second decision log.
- **Out of scope:** author emails or any private metadata, and a second ADR
  list.
- **Done when:** the generator is deterministic, a planted dangling link
  fails the CI check, the output has no emails, and the record shows on the
  site and in Databricks.
- **Artifact:** `docs/traceability.md`, the ADR, and Well-Architected
  milestone 16.

### Phase 17 — Launch Day
_Added 2026-11-25, numbered 17 so Phases 10–16 keep their numbers. It
supersedes the 2026-11-08 sequencing for this week only (through Sun
2026-11-29); Phase 9 items resume Mon 2026-11-30. The plan is
`docs/plans/2026-11-25-launch-day.md`._

- **Goal:** Model a record-breaking game launch end to end, honestly and in
  one weekend: a delivery plane (CloudFront with a pre-load window, a release
  unlock and a day-one patch) and a telemetry plane (synthetic console
  clients through bronze, silver and gold).
- **Stack:** CloudFront (pay-as-you-go, Origin Shield, signed cookies, a
  CloudFront Function and KeyValueStore), a per-session `dev-launch` root, k6
  on one Spot instance, a deterministic Spark generator, an Iceberg silver
  job, dbt on Athena and a data-quality suite.
- **Honesty rule:** it models the launch and does not replicate it. Every
  result states the scale ratio to the public peak figure, and all telemetry
  is synthetic.
- **Budget:** owner-approved ceiling $40, stop at $25 attributable spend.
- **Status (2026-11-29):** ADR 0030 is Accepted. The runs are done (Run A
  2026-11-27; B, C, D and P 2026-11-28; 1M and 100M telemetry exercises) and
  `launch_check` shows 0 resources. Open: 17.7 results document, 17.9 Cost
  Explorer read, 17.10 Well-Architected pass (ADR 0033).
- **Done when:** the runs are recorded, `launch-check` shows 0 resources, every
  published number traces to a run record or gold query, and the article is
  published.
- **Artifact:** `docs/launch-day-results.md`, ADR 0030 and the article.

### Phase 18 — Engagement E1: RTR participant readiness
_Added 2026-11-29. The plan is `docs/plans/2026-11-27-fde-engagements.md`._

- **Goal:** Deliver the first FDE-style engagement for a fictional federally
  regulated digital bank: `rtr` payment data through bronze, silver and gold,
  a rules fraud API and an incident-triage agent, each with a measured result.
- **Budget:** E1-Core has a $20 ceiling. With the standing forecast of about $17 a month this does not fit inside a $20 month, so a month that goes above the guardrail needs the owner's explicit OK, as Phase 17 did; ADR 0031 records that policy. The Phase 17 exception is not extended automatically.
- **Order change:** ADR 0031 (Accepted 2026-11-30) amends ADR 0025 decision 2 and the ADR 0021
  amendment of 2026-11-12, by name, because 14.5 ships while 14.4 is deferred.
- **Status (2026-11-29):** Planned. ADR 0031 is Accepted (2026-11-30); ADR 0032 is to come. E1-Core
  starts about 2026-12-07, target 2026-12-20.

### Phase 19 — Cerberus Console v2
_Added 2026-12-08. ADR 0035 Accepted 2026-12-08. The plan is `docs/plans/2026-12-08-console-v2.md`._

- **Goal:** Add an invite-only agent chat panel to the existing serverless
  console, installable as a PWA, without a new standing cost. Stage 1 is a
  run explorer and an E1 replay (no model cost; it replaces parked 15.3).
  Stage 2 is the chat, gated on a merged E1 live report.
- **Stack:** the existing CloudFront, S3, Cognito and HTTP API with the JWT
  authorizer; one `POST /api/chat` per model turn (no token streaming); a
  server-side ledger in one DynamoDB table; a new package
  `console/cerberus_chat` that imports no frozen E1 file (a CI test checks
  this, transitively). Caps: $0.10 per session, $0.20 per user a day, $0.30
  global a day and $1.00 a month, with two kill switches.
- **Stages:** S0 the ADR; S1 the run explorer and E1 replay; S2 the chat; S3
  PWA polish; S4 an optional native wrapper, which needs its own amendment.
- **Budget:** the chat spends $0 until stage 2 is enabled. Enabling stage 2 in
  a month where the caps sum passes the $20 guardrail needs a dated owner OK.
- **Status (2026-12-09):** ADR 0035 is Accepted. Stage 1 is complete and live: the
  run-explorer data builder (19.1a), the console v0.1 shell, the run explorer view
  and the E1 replay player (19.1b PR1 to PR3). The PWA manifest and service worker
  (19.3, #290) are merged and wait for the owner's install test.
- **Done when:** stage 1: the explorer from a clean browser lists the run
  records and replays the published E1 trace, with the "(fictional)" and
  "synthetic" labels on screen. Stage 2: the chat passes 20 scripted sessions,
  the injection suite and every cap test, with logs that hold no text.

### Phase 20 — Cerberus Incident Replay Lab (Platform Ops pack)
_Added 2026-12-08. Decision: ADR 0036. The plan is `docs/plans/2026-12-08-cerberus-product.md`._

- **Goal:** Replay real public outages as scenarios on a laptop kind cluster, let a
  read-only agent role diagnose each one, and score it against a hidden truth.
  A console player (L1, then L2 side by side) shows each replay.
- **Steps:** 20.0 to 20.10, about 73 h. The Rogers-inspired candidate follows 20.5
  only if its source holds up; its hours are outside the 73 h.
- **Gate:** scenario work starts only after the E1 live report is merged.
- **Status (2026-12-09):** In progress. ADR 0036 is Accepted (2026-12-08) and the source
  cards are merged (`docs/lab/`); nothing of the lab is built. The checkboxes in
  `Phases.md` are the record of progress.
- **Done when:** the live run is scored against the pre-registered bar and the
  report states the miss; the console L1 plays all scenarios from a clean browser.

### Phase 21 — Cerberus Console local app
_Added 2026-12-10. Decision: ADR 0037 (Accepted 2026-12-10). The plan is `docs/plans/2026-12-10-console-local-app.md`._

- **Goal:** A polished local product app that the owner starts on the laptop before
  a demo or a video. The public serverless edge stays a viewer.
- **Stack:** SolidJS, Kobalte, Vite, TypeScript, Bun and Playwright in `console/web/`
  (ADR 0040; the React app in `console/app/` was retired in 21.19); a FastAPI server in
  `console/cerberus_app/` on 127.0.0.1 only. No AWS resource, no Terraform.
- **Steps:** 21.0 to 21.8, and 21.9 (security evidence, about 15 h, Proposed 2026-12-11). About 43 h for 21.0 to 21.6, and about 25 h for a
  demo-ready first cut (21.0 to 21.3). The 20.8 and 20.9 console stages are built
  here and keep their Phase 20 hours.
- **Gate:** ADR 0037 is Accepted (2026-12-10); code starts at 21.1. Step 21.7 (the SSE chat) also
  needs the 19.2 gate (the E1 report on `main` plus a dated money OK) and 20.2
  `cerberus_core`.
- **Status (2026-12-11):** In progress: ADR 0037 Accepted 2026-12-10; 21.1 to 21.5
  merged (#295, #298, #301 to #304). The `--live` mode (21.6, #305) is merged and waits for the owner's first real run; the chat (21.7) is gated. The checkboxes in `Phases.md` are the record of progress.
- **Done when:** from `make app`, a clean browser plays the E1 replay and the run
  explorer with zero serious or critical axe findings and zero CSP violations; the
  hostile corpus renders as inert text.

## Planned later work (no phase number yet)

_Agreed in discussion and kept here until each one is scheduled -- either
folded into a phase or given its own. Nothing here is built yet._

### Realistic time spread for the synthetic data

_Proposed 2026-10-08, from 8.6's first measurements._

- **Problem:** both producers put every event in the last 7–8 days (the
  ingestion Lambda's 7-day creation window; the bulk generator's same
  window). So every new batch touches the same few days that hold almost
  all of silver, and day pruning -- correct and in place since 8.6 --
  saves almost nothing (13.33 → 12.61 MB read in the local test). Real
  payment data spans months and years, with a busy recent edge and a long,
  quieter history.
- **Plan:** give the bulk generator a configurable history -- events spread
  across days, weeks, months and years, with realistic shapes (weekday and
  hour-of-day patterns, month-end peaks, growth over time) -- and keep each
  new batch landing mostly in the recent days, as real ingestion does. Same
  schema, lifecycle rules and determinism as ADR 0018.
- **What it unlocks:** measurements that mean what they would in
  production -- partition pruning (a batch touches a few of hundreds of day
  partitions), broadcast and hash-join choices (a small batch against a
  large, spread-out history), the size of the anti-join shuffle against a
  realistic silver, file counts and compaction per partition, and
  Athena's pruning on time-filtered gold queries. It also makes the 10M and
  100M steps a realistic larger load, not a denser copy of one week.
- **Where it fits:** best before the 10M step of Phase 8, so 8.6's
  before/after numbers are taken on the realistic shape; otherwise as the
  first item of whichever phase picks it up.

### Spark 4 and Java 17 for the Spark jobs

_Proposed 2026-10-08, from 8.6's bucketing test._

- **Why:** two limits found on `apache/spark:3.5.9` (Java 11). Iceberg
  1.11+ is built for Java 17, so the platform is pinned to Iceberg 1.10.2.
  And Spark 3.5 has no one-side storage-partitioned join
  (`spark.sql.sources.v2.bucketing.shuffle.enabled` arrived in Spark 4.0):
  a bucketed silver can avoid shuffling its keys only when both join sides
  are bucketed tables, so an incoming batch can't use it.
- **Scope:** move the transform and generator to Spark 4 on Java 17; with
  it, Scala 2.13 artifacts, a matching `hadoop-aws`, the OpenLineage
  listener, the Iceberg runtime (1.12+), and the Spark Operator's support
  for Spark 4. Then re-test bucketed silver with one-side SPJ against the
  8.6 baseline.
- **Done when:** the orchestrated run, the generator and the data-quality
  suite pass on the new stack, and the silver anti-join's shuffle is
  measured with and without one-side SPJ.
- **Its own unit of work:** every Spark dependency changes at once, so it
  is planned and tested on its own, not mixed into a scale step.

### Value-level reconciliation (a row checksum) for the data-quality suite

_Proposed 2026-10-09, from 8.6's ledger design. A follow-up after Phase 8._

- **The gap:** the suite reconciles bronze and silver by **keys** --
  counts, key presence, uniqueness. A silver row whose `amount`,
  timestamp, currency or party fields changed, but whose
  `(transaction_id, event_type)` key stayed the same, passes every check.
  This is not new with 8.6's ledger: the whole-bronze checks before it
  never compared values either. `amount_range_and_stability` covers only
  part of it.
- **Plan:** a checksum per row, computed the same way on both sides --
  for example `xxhash64` over the canonical value columns (amount as a
  fixed-scale decimal, timestamps in UTC milliseconds, nested parties
  flattened in a fixed order) -- then compared per key, or summed per
  `(run_id, dt)` and per day of silver so a mismatch is found cheaply and
  then narrowed down. In the suite's `--full` audit, since it reads all of
  bronze; possibly also in the one-time check of each new generator run,
  which already reads that run.
- **Questions for its design:** a canonical form both Spark-written JSON
  and the Lambda's JSON produce identically; whether the generator should
  write per-dt checksums into `_manifest.json` so new runs need no extra
  scan; how a mismatch is reported (count plus a few example keys).
- **Fits with:** Phase 10, where data-quality results become dashboard
  metrics and alerts.

### A milestone audit that does not re-read all of bronze

_Proposed 2026-10-15, from the milestone-8 `--full` audit. A follow-up
after Phase 8._

- **Problem:** `data_quality.py` says to run `--full` before each
  milestone, to catch the gap the ledger leaves (a silver change that keeps
  the count and key uniqueness). `--full` re-reads all of bronze in each of
  its two whole-bronze queries: 59.3 GB at 137M events, past the
  data-quality workgroup's 10 GiB cutoff. Milestone 8 needed the cutoff
  raised for one run. Bronze only grows, so each milestone's audit costs
  more than the last.
- **Plan:** a key fingerprint per generator run, written once -- for
  example an order-independent sum of `xxhash64(transaction_id,
  event_type)` per dt, stored in `_manifest.json` by the generator (or by
  the one-time new-run check, which already reads that run) -- then
  compared with the same aggregate over silver's keys: in total, or per
  group if silver keeps a column that maps to the bronze run and dt (a
  design question). Silver's key columns are a small Parquet read, so the audit costs a
  fraction of today's and stays under the 10 GiB cutoff. A mismatch is
  narrowed to one run and dt, then to keys, by a targeted scan.
- **Then:** change the docstring rule from "run `--full` before each
  milestone" to the fingerprint check, and keep `--full` for narrowing a
  mismatch only.
- **Fits with:** the value-level checksum above -- the same per-dt
  manifest field could carry both, so the two are best designed together.

## Existing infrastructure

Live AWS resources, all created by hand during Phase 0 and reused from Phase 1
onward rather than rebuilt:

| Resource | Identifier | Purpose |
|---|---|---|
| S3 bucket | `cerberus-platform-bronze-131715059025` | Bronze (raw) layer |
| S3 bucket | `cerberus-platform-tfstate-131715059025` | Terraform remote state |
| DynamoDB table | `cerberus-platform-tfstate-lock` | Terraform state locking |
| CloudWatch alarm | `cerberus-billing-alarm-10usd` | Billing guard ($10/mo) |
| SNS topic | `cerberus-billing-alerts` | Billing alarm delivery |
| AWS Budget | `My Monthly Cost Budget` | Gross monthly cost (credits and refunds excluded), whole account. Raised from $10 to $20 for Phase 8 (8.2, 2026-10-06), with email alerts at 75% actual ($15), 100% actual ($20) and 100% forecast. Kept out of Terraform on purpose, like the billing alarm: a CI-applied role should not be able to raise the account's own spending cap. |
| IAM user | `cerberus-admin` | Working (non-root) identity |

All in `us-east-1`. Silver and gold buckets do not exist yet — they arrive in
Phase 1 as Terraform.

## North-star architecture

```
                        ┌─────────────────────────────────────────────┐
                        │                Orchestration                 │  (Phase 4)
                        │             AWS Step Functions               │
                        └───────────────────┬─────────────────────────┘
                                            │ triggers
  source            ingestion              ▼           transform            serving
 ┌────────┐      ┌────────────┐      ┌────────────┐   ┌────────────┐     ┌──────────────┐
 │synthetic│────▶│ bash→Lambda│─────▶│  S3 bronze │──▶│ Spark/dbt  │────▶│ S3 silver/   │
 │payments │     │  (P0 / P2) │      │   (raw)    │   │ (P1 / P3)  │     │  gold        │
 └────────┘      └────────────┘      └────────────┘   └────────────┘     └──────┬───────┘
                                                                                 │
                                                        Glue Catalog ◀───────────┤
                                                                                 ▼
                                                                          ┌──────────────┐
                                                                          │   Athena     │  (query)
                                                                          │  + dbt (gold)│
                                                                          └──────────────┘

 Cross-cutting: Terraform (all infra) · IAM (least privilege) · CI/CD: GitHub Actions (P5)
                Observability + data quality (P6) · Well-Architected (every phase, P7 capstone)
```

## How this maps to the three roles

- **Data Platform Engineering:** Phases 1, 3, 4, 6 (lakehouse, distributed
  transform, orchestration, data quality/lineage).
- **Platform Engineering:** Phases 1, 5, 6 (IaC, CI/CD, observability,
  reliability).
- **Cloud Engineering:** Phases 0, 2, 3, 7 (AWS breadth, serverless,
  Kubernetes, Well-Architected).

A reviewer can enter from any of the three angles and find evidence.

## Portfolio multipliers (optional but high-leverage)

- One short write-up per milestone (README section or blog post): _what_ you
  built, _why_ that design, _what_ you'd do differently.
- An ADR for every non-obvious decision — the ADR log becomes the project's
  narrative.
- A short demo (GIF or 2-minute video) once the MVP is live.
