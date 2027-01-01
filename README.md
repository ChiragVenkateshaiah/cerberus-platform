# Cerberus

*cerberus-platform*

[![terraform plan](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/terraform-plan.yml/badge.svg)](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/terraform-plan.yml)
[![terraform apply](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/terraform-apply.yml/badge.svg)](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/terraform-apply.yml)
[![code CI](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/code-ci.yml/badge.svg)](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/code-ci.yml)
[![dbt docs](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/dbt-docs.yml/badge.svg)](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/workflows/dbt-docs.yml)

**A production-style AWS lakehouse, built and operated as code by one engineer, and a 1/8,000-scale recreation of a record game launch on top of it. Compute exists only while a run needs it.**

![Real jq output from the Run D stampede: 400 requests, 8 trips to origin](docs/img/launch/launch.gif)

*Real `jq` output from the Run D stampede: 400 requests, 8 trips to origin.*

In November 2026 I recreated a game launch (pre-load, midnight unlock, day-one patch and a stampede) on AWS with 50 simulated players and 100M simulated telemetry events, after reading [how Amazon CloudFront helped deliver Grand Theft Auto VI](https://aws.amazon.com/blogs/networking-and-content-delivery/how-amazon-cloudfront-helped-deliver-grand-theft-auto-vi-to-players/). The results are below, and the [LinkedIn write-up](articles/linkedin/2026-11-30-launch-day.md) tells the story.
<!-- TODO: link the LinkedIn article after publication -->

## What is Cerberus

Cerberus moves synthetic payments data through an S3 medallion (bronze, silver, gold), with Spark on EKS, dbt and Athena, on Apache Iceberg. Step Functions orchestrates the runs, Terraform provisions everything, and CloudWatch, Prometheus and Grafana observe it. Every non-obvious choice is an [architecture decision record](docs/adr/) (52 so far), and each phase closes with a Well-Architected review.

## Launch Day results (Phase 17, 2026-11-27 and 2026-11-28)

| Result | Figure | Source |
|---|---|---|
| Peak delivery | 15.3 Gbps, about 1/8,000 of the 122 Tbps AWS reported | [release-window.json](observability/launch/runs/s1128094243-bcd/release-window.json) (from the CloudFront logs); 122 Tbps from the AWS blog linked above |
| Pre-load | about 215 GB in about 30 min | [b-0.json](observability/launch/runs/s1128094243-bcd/results/b-0.json) (215.3 GB received; 1,786 s window in [b-0.window.json](observability/launch/runs/s1128094243-bcd/results/b-0.window.json)) |
| Unlock and day-one patch | first licence 200 at T0 + 0.8 s; patch on all clients by T0 + 37 s | [release-window.json](observability/launch/runs/s1128094243-bcd/release-window.json) |
| Edge cache | 96.7% of chunk requests served from the edge | [release-window.json](observability/launch/runs/s1128094243-bcd/release-window.json) |
| Licence checks | 1,000,001 checks, 0 failed | [c-0.json](observability/launch/runs/s1128094243-bcd/results/c-0.json) |
| Stampede (Run D) | 400 requests, 8 trips to origin, collapse factor 50, PASS | [run-d-verdict.md](observability/launch/runs/s1128094243-bcd/run-d-verdict.md) |
| Telemetry | 99,075,017 events in the 100M exercise, dbt build passed, data quality 10/10 | [run.json](observability/launch/runs/dl-100000000-20261128t115822z/run.json), [dq-rerun.json](observability/launch/runs/dl-100000000-20261128t115822z/dq-rerun.json) (`dbt_exit` 0) |
| Cost | $4.17 billed above the pre-launch baseline, against a $25 stop rule (Cost Explorer, 2026-11-25 to 2026-11-30; the ledger estimate was $6.63) | [cost.json](observability/launch/extracts/cost.json), [cost_baseline.json](launch/cost_baseline.json), [ledger.jsonl](observability/launch/ledger.jsonl) |
| Left running | 0 resources | [destroy-2026-11-28.txt](observability/launch/runs/s1128094243-bcd/destroy-2026-11-28.txt) (`launch_check ok`) |

This is a simulation: all players and telemetry are simulated, and the project is a personal one, not affiliated with Rockstar Games or AWS.

### The four scenarios

- **A, smoke and gates:** a small session that proves the byte guard, the gates and the teardown ([run s1127100843-a](observability/launch/runs/s1127100843-a/run.json)).
- **B, pre-load:** about 215 GB delivered over 30 minutes.
- **C, release at T0:** the licence check flips from "not yet" to "yes", and the day-one patch follows.
- **D, stampede:** 400 simultaneous requests for a brand-new patch, collapsed to 8 trips to origin.
- **P, probe:** one client far from the load generator measures time to first byte.

B, C and D ran together as [s1128094243-bcd](observability/launch/runs/s1128094243-bcd/run.json).

## Architecture

```mermaid
flowchart LR
    subgraph CI["Delivery"]
        GHA["GitHub Actions + OIDC"] -->|"plan on PR, apply on merge"| STAND["Terraform: dev-standing"]
        HUMAN["make exercise"] -->|"apply, run, destroy"| COMP["Terraform: dev-compute"]
        LHUMAN["make launch-session"] -->|"per session, then destroy"| LAUNCH["Terraform: dev-launch<br/>CloudFront launch edge (Phase 17)"]
    end
    subgraph RUN["AWS Step Functions run"]
        direction TB
        S1["InvokeIngestion"] --> S2["RunTransform<br/>ECS Fargate submits Spark"] --> S3["RunDbt<br/>ECS Fargate, dbt-athena"] --> S4["RunServingQuery"]
    end
    subgraph EKS["EKS, created per exercise, then destroyed"]
        GEN["Spark bulk generator"]
        SPARK["Spark job<br/>Spot executors, Cluster Autoscaler"]
        PROM["Prometheus agent"]
    end
    subgraph LAKE["S3 medallion, Glue Data Catalog"]
        BRZ[("Bronze<br/>JSON, JSON Lines")]
        SLV[("Silver<br/>Iceberg")]
        GLD[("Gold<br/>Iceberg marts")]
    end
    S1 --> LAMBDA["Ingestion Lambda"] --> BRZ
    GEN --> BRZ
    S2 --> SPARK
    BRZ -->|"new files only"| SPARK -->|"MERGE"| SLV
    S3 --> GLD
    SLV --> GLD
    S4 --> ATH{{"Athena"}}
    GLD --> ATH
    PROM --> AMP["Amazon Managed Prometheus"] --> GRAF["Local Grafana<br/>4 dashboards"]
    RUN --> CW["CloudWatch dashboard and alarms"] --> SNS["SNS"]
    RUN -. "Phase 10: run-end status series and alert rules in AMP, smoke-tested, exercise path not yet proven (ADR 0021)" .-> AMP
    SPARK & S3 -. "OpenLineage (not yet for exercises, ADR 0021)" .-> OL["Lineage collector"] -.-> PAGES["GitHub Pages"]
    GLD -. "Phase 11, planned: Glue federation, no copy" .-> DBX["Databricks SQL"]
    COMP -.-> EKS
```

A run is a Step Functions state machine with four states:

- **InvokeIngestion** calls the ingestion Lambda, which writes to bronze.
- **RunTransform** runs on ECS Fargate and submits the Spark job to EKS, which merges only the new bronze files into silver ([ADR 0019](docs/adr/0019-spark-submission-ecs-wrapper-vs-native-eks.md)).
- **RunDbt** runs `dbt build` on ECS Fargate through dbt-athena and builds the gold marts, with tests gating the build.
- **RunServingQuery** runs a demo Athena query against gold.
- The run then ends in Succeed or Fail.

Storage and incremental processing follow [ADR 0002](docs/adr/0002-medallion-layout.md) and [ADR 0017](docs/adr/0017-iceberg-incremental-processing.md). Spark runs on an On-Demand system node group and a Spot executor group ([ADR 0020](docs/adr/0020-dev-compute-node-autoscaling-and-spot.md)). Orchestration is [ADR 0009](docs/adr/0009-orchestration-step-functions-vs-airflow.md), and live observability is [ADR 0022](docs/adr/0022-live-observability-for-a-recorded-run.md).

**The launch edge.** The Launch Day edge is a per-session CloudFront distribution in front of a private S3 bucket, with signed cookies, a CloudFront Function that answers the licence check, and k6 running on one Spot instance. The whole session is destroyed after each run. See [ADR 0030](docs/adr/0030-launch-day.md).

## Tech stack

| Layer | Technology | ADR |
|---|---|---|
| Storage | S3, Apache Iceberg, Glue Data Catalog | [0002](docs/adr/0002-medallion-layout.md), [0017](docs/adr/0017-iceberg-incremental-processing.md) |
| Ingestion | Lambda, Spark bulk generator | [0005](docs/adr/0005-push-vs-pull-ingestion.md), [0018](docs/adr/0018-bulk-bronze-json-lines.md) |
| Compute | Spark on EKS, Spot, Cluster Autoscaler | [0007](docs/adr/0007-vpc-network-design.md), [0020](docs/adr/0020-dev-compute-node-autoscaling-and-spot.md) |
| Orchestration | Step Functions, ECS Fargate | [0009](docs/adr/0009-orchestration-step-functions-vs-airflow.md), [0019](docs/adr/0019-spark-submission-ecs-wrapper-vs-native-eks.md) |
| Transform and serving | dbt-athena, Athena | [0017](docs/adr/0017-iceberg-incremental-processing.md) |
| IaC and CI | Terraform (OpenTofu-swappable), GitHub Actions with OIDC | [0011](docs/adr/0011-ci-cd-github-actions-oidc.md) |
| Metrics | Prometheus agent, Amazon Managed Prometheus, Grafana | [0016](docs/adr/0016-prometheus-for-eks-spark.md), [0022](docs/adr/0022-live-observability-for-a-recorded-run.md) |
| Ops metrics | CloudWatch, SNS | [0014](docs/adr/0014-phase-6-well-architected-review.md) |
| Lineage | OpenLineage, serverless collector | [0013](docs/adr/0013-lineage-openlineage-serverless-collector.md) |
| Launch Day delivery | CloudFront per-session edge, S3, k6 load generator on Spot | [0030](docs/adr/0030-launch-day.md) (Accepted) |

## Earlier headline: 100 million events, from no compute back to no compute

On 2026-11-08 the platform processed 100 million new events in one orchestrated run: it built the compute layer, ran the pipeline and deleted the compute layer again. Sources: the [run record](observability/scale/runs/demo-100m-20261108T135119Z.json) and the [8.10 subsection of the scale metrics](docs/scale-metrics.md).

| Measure | Result |
|---|---|
| New events | 100,001,897 in 859 s, about 116k events/s |
| Data quality | 26 checks passed, 0 errors, 1 known warning |
| Reconciliation | bronze = silver = 249,121,312 events |
| Whole exercise | 65 min, then EKS 0, NAT 0, EIP 0, running instances 0 |
| Cost | $2.20 estimated (dashboard estimate) |

## Scale ladder

Each step is one orchestrated run. The records are in `observability/scale/runs/`, and [docs/scale-metrics.md](docs/scale-metrics.md) explains every number. The [8.10 results section](docs/scale-metrics.md#results-1m-10m-and-100m-810) puts the 1M, 10M and 100M (8.9) runs side by side, with charts of run time, cost per million events and transform throughput.

| Step | New events | Silver after | Run (s) | Data quality | $/M events (run) |
|---|---|---|---|---|---|
| Baseline | 39,222 | 39,222 | 363.4 | suite not built yet | 1.0699 |
| 10M | 9,005,590 | 10,081,387 | 522.8 | passed | 0.0112 |
| 100M (8.9) | 100,008,511 | 137,113,940 | 742.0 | passed | 0.0037 |
| 1M (clean, 8.10) | 1,005,920 | 138,119,860 | 581.2 | passed | 0.2928 |
| 100M take (8.10) | 100,001,897 | 249,121,312 | 859.1 | passed | 0.0052 |

The clean 1M run costs more per event than the 100M runs for two reasons. Each run pays a fixed overhead, and this run happened on top of 138M silver events. The take shared its billing day with a 1M check run, so its cost is a share of that day by cluster time ([docs/scale-metrics.md](docs/scale-metrics.md#810-the-recorded-100m-take)).

- **SLO headroom:** the 8.9 run took 742 s against the 30-minute run-latency SLO, 2.4 times headroom. The take, at 859 s, is 48% of the limit, about 2.1 times headroom (computed from the run record).
- **Spot interruption:** an AWS FIS interruption in the middle of a 9M-event run caused no failure, and silver matched bronze at 37,105,429 events (8.8).
- **Full audit:** the milestone `--full` audit re-checked every bronze key against silver: 137,113,940 = 137,113,940.

## Observability for everyone

Four Grafana dashboards tell the story of a run: Run Overview (progress, quality, cost, for anyone), Run Health, Spark and Cluster Diagnostics, and Pipeline Status (did the last run pass, in plain words). Grafana runs locally in Docker Compose against Amazon Managed Prometheus, so no standing server exists ([ADR 0022](docs/adr/0022-live-observability-for-a-recorded-run.md)). A CloudWatch dashboard and alarms feed an SNS topic, and [six SLOs](docs/slo.md) define the reliability targets. The Phase 10 status publisher and alert rules are applied to AMP, and a smoke alert arrived on 2026-11-25; the status queries and alert rules now use 30-day windows because AMP refuses windows of 32 to 95 days, and the live check is still open ([ADR 0021](docs/adr/0021-pipeline-status-and-alerting.md)). Lineage is documented in [docs/lineage.md](docs/lineage.md), with a [dbt model DAG](https://chiragvenkateshaiah.github.io/cerberus-platform/dbt/) and a [runtime lineage graph](https://chiragvenkateshaiah.github.io/cerberus-platform/lineage/) on GitHub Pages.

## Data quality and reliability

- A 26-check suite reconciles bronze, silver and gold on every exercise (`observability/scale/data_quality.py`).
- dbt tests gate `dbt build`, so bad data fails the run instead of landing silently.
- Every exercise tears down from an EXIT trap (`orchestration/exercise.sh`), so a failed run does not leave billable resources behind.

## Cost and security

- The budget is $20 a month, with alerts at $15 and $20. Phase 17 (Launch Day) is the one owner-approved exception: a $40 ceiling with a stop rule at $25 attributable spend ([ADR 0030](docs/adr/0030-launch-day.md), [docs/plan.md](docs/plan.md)).
- Between runs nothing billed by the hour exists. The standing layer is pay-per-request services plus S3 storage.
- Bronze is versioned, so old versions of overwritten generated data cost storage. Since 2026-12-03 ([#246](https://github.com/ChiragVenkateshaiah/cerberus-platform/pull/246)) old versions and orphan delete markers under the two generated prefixes expire after 7 days. The raw `payments/` prefix stays append-only ([ADR 0002](docs/adr/0002-medallion-layout.md)).
- A report-only security workflow (CodeQL and `pip-audit`, [#308](https://github.com/ChiragVenkateshaiah/cerberus-platform/pull/308), merged 2026-12-18) runs in CI; it does not block merges. The security snapshot has a bun-audit row (merged 2026-12-20, [#381](https://github.com/ChiragVenkateshaiah/cerberus-platform/pull/381)) that reports counts only; it reads `ran: false` until the owner takes the key snapshot.
- CI has no long-lived keys: GitHub Actions authenticates through OIDC ([ADR 0011](docs/adr/0011-ci-cd-github-actions-oidc.md)), and it applies only the standing layer.
- The admin user runs on least-privilege policies instead of AdministratorAccess: six built from its CloudTrail history, plus two added for the demo console, one for Launch Day and one for the temporary E1 engagement ([iam/cerberus-admin/](iam/cerberus-admin/)).
- A Well-Architected review after Phase 8 cut high-risk findings from 23 to 18, between the Phase 7 and Phase 8 milestones ([ADR 0023](docs/adr/0023-phase-8-well-architected-review.md)).
- The whole build had cost $5.74 gross through 2026-10-02, all covered by credits ([cost and security summary](docs/cost-security-summary.md); a dated figure).

## Where Databricks fits

Databricks is a complement, not a replacement. [ADR 0028](docs/adr/0028-databricks-free-edition.md) (accepted, not built yet) makes Databricks Free Edition the partner presentation workspace: sanitised run and scale data loads from git into AI/BI dashboards, with exported images on the public page and live access by invitation. Free Edition offers no anonymous dashboards or public apps, so the public page stays a static snapshot on CloudFront ([ADR 0027](docs/adr/0027-public-showcase.md)). The git-only snapshot builder for that data is merged (`make showcase-snapshot`). Separately, in Phase 11 (planned), Databricks SQL reads Cerberus's Iceberg gold tables through Unity Catalog's AWS Glue federation, with no copy, managed in Terraform. The same workload is then measured on both engines. [ADR 0034](docs/adr/0034-databricks-platform-evaluation.md) (Proposed) plans a scored Free Edition evaluation of where Databricks adds value, with every result recorded and no benchmark claims. Cerberus stays the system of record and the only writer (see "Not a migration" in [docs/plan.md](docs/plan.md)).

## Status and next

Version 0.1.0-dev Acheron (alpha)

Phase 17 (Launch Day) is complete: the runs, the results document, the Cost Explorer read and the Well-Architected pass ([ADR 0033](docs/adr/0033-phase-17-well-architected-review.md), milestone 9, counts unchanged at 18 HIGH, 18 MEDIUM, 16 NONE, 5 N/A). Phase 18 (engagement E1, a fictional bank preparing for Canada's Real-Time Rail) is in progress under [ADR 0031](docs/adr/0031-fde-engagement-program.md), which parks the other open phases until an engagement needs them. Its design, [ADR 0032](docs/adr/0032-e1-rtr-participant-readiness.md), was accepted on 2026-12-05 at the design stage (the outcome evidence closes at the end of the phase), and its amendment 2 (2026-12-07) adds a second, pre-registered model row. The E1 build is merged: the discovery brief, the `rtr` generator with sealed truth, the customer-root Terraform in `ca-central-1` and its admin policy file, the silver and gold models with data-quality, reconciliation and residency checks, the rules fraud API with its k6 latency test, and the triage agent with its eval harness. The customer root is applied in `ca-central-1`, and the silver, gold, data-quality and reconciliation steps have run on sealed synthetic data; two fixes to the residency check (#340) came out of that run. On 2026-12-19 ADR 0032 gained an amendment: Bedrock calls use `ca-central-1` first and `us-east-1` only with a recorded reason. The first live call from `ca-central-1` was refused, and its cause is not yet confirmed. The residency re-run, the fraud API latency test, the triage eval and the teardown are still open, and offline drafts of the eval report, handoff pack, demo script and engagement report wait in `docs/engagements/e1-rtr/` for those numbers. Phase 19 (Cerberus Console v2, an invite-only agent chat panel on the serverless console) is accepted as [ADR 0035](docs/adr/0035-cerberus-console-v2.md). Its first stage is live: console v0.1, a public, read-only page with no model behind it, now has a run explorer for the scale runs, Launch Day and the E1 replay data. The E1 replay player (an incident library and a step-through player over the frozen windows) is live, and a PWA manifest, offline notice and service worker are merged; the chat waits for the E1 live report. [ADR 0036](docs/adr/0036-cerberus-product-ops-packs-incident-lab.md) (accepted 2026-12-08, as a design decision) defines Cerberus as one evidence-first operations assistant with two packs, Data Ops and Platform Ops, and an Incident Replay Lab: labelled recreations of public incidents, run on synthetic data in a local cluster. Nothing of the lab is built or scored yet: its source cards and the shared gate package (20.2, `cerberus_core`, merged 2026-12-25) are in, and scenario work starts after the E1 live report. Phase 21 builds a console that runs on your own machine, on 127.0.0.1. Its first version, a React app with a read-only FastAPI server ([ADR 0037](docs/adr/0037-console-local-product-app.md)), shows the E1 replay, the run explorer and a security checks screen, and has a container image ([ADR 0038](docs/adr/0038-console-container-image.md)). The React app was retired in 21.19; the console is now the Solid web client (`console/web`). [ADR 0043](docs/adr/0043-console-feature-scope-clean-room.md) (Accepted 2026-12-23, design stage) sets its feature scope: the console grows towards the functions of open-source coding-agent consoles as our own code (ideas only, no copied code), then is scoped to the Cerberus incident investigator, and its read-only and aggregates-only rules stay, with one local exception: the owner decision marks ([ADR 0045](docs/adr/0045-console-owner-decision-marks.md)), which are off by default. [ADR 0039](docs/adr/0039-console-investigator.md) adds an incident investigator, and [ADR 0040](docs/adr/0040-console-frontend-stack.md) to [ADR 0042](docs/adr/0042-console-desktop-and-rust.md) move the front end to SolidJS, terminal client first. The investigator server, its context limits and masking, the Bun workspace and the shared client code are merged; they run against a fake model only, so no real model has answered yet. The terminal client (`make tui`) and the Solid web client (`make app-web`, with the chat, the replay, the runs and the security screens) are merged and run against the fake model; the image ships the web client. Milestone 1 (the local demo on the fake model) has all its feature steps merged and was accepted by the owner on 2026-12-26 ([milestone tracker](docs/plans/2026-12-23-console-milestones.md)). Milestone 2 is built offline: the `cerberus_core` gate with a kill switch, a spend ledger with a seal and wider masking, eval-window caps ([ADR 0048](docs/adr/0048-console-eval-window-caps.md), Accepted 2026-12-26), a Bedrock adapter tested against a stubbed client, a separate real-runtime package, the house rules file with its terminal and web views ([ADR 0046](docs/adr/0046-console-house-rules-file.md), off by default, fake model), and `/draft` with a multi-line composer. A Rust differential test oracle checks the money core's masking, ledger, seal, caps and torn-tail heal against the Python code with no differences found ([ADR 0049](docs/adr/0049-rust-differential-oracle-for-the-money-core.md), Accepted 2026-12-27; test-only, never shipped). The agent role for Bedrock is applied, but no real model call is possible yet: the account refuses the model call with a service-side error that is still being traced. On 2026-12-30 the owner judged the web client more a service website than a product, and [ADR 0050](docs/adr/0050-console-product-shell.md) (Accepted 2026-12-30) rebuilds the console as a workspace that opens on a session, in three phases with an owner review after each: the terminal client (phase A) is built and tested, with a sidebar, a status line, folded tool blocks, a start screen, a help overlay and a painted theme background, and the owner accepted it on 2026-12-31. The web workspace is paused. The console is now built command line first, one feature at a time, on three layers: a terminal client with its own settings file, a background server with its own config, and extension points that are design only. A terminal client and, later, a desktop client share one local server ([ADR 0050](docs/adr/0050-console-product-shell.md) Amendment 2, Accepted 2026-12-31, which also redefines Milestone 1 as this local command line). Merged: the two config loaders with a shared JSONC test file, a `serve` command for the server, and a strict loopback-only `--server` URL rule for the client. Also merged (2027-01-01): a settings panel in the terminal client, with an explicit Save that keeps the comments in the settings file ([ADR 0052](docs/adr/0052-cerberus-client-settings.md); the owner checked it on 2027-01-01), and the masking of a bare 12-digit run ([ADR 0024](docs/adr/0024-demo-console.md) Amendment 1). The same day added a shared background server that the terminal client finds by itself and that stops when idle, and a `--standalone` mode with a private server that ends with its client. For a local Ollama model as a test provider behind its own gate ([ADR 0051](docs/adr/0051-local-model-provider-ollama.md), with Amendment 1 accepted 2027-01-01), the scope switch and the config keys are merged; the adapter and the gate are not built, so no local model is called yet. The interactive landing page is published. Still open: the Phase 10 lineage extractor and hook, and the Phase 10 live check.

## How to read the evidence

- Run records: [observability/scale/runs/](observability/scale/runs/) and [observability/launch/runs/](observability/launch/runs/), one folder or file per run.
- Decisions: [docs/adr/](docs/adr/), with [docs/adr-status.md](docs/adr-status.md) for what each acceptance rested on.
- History: [docs/traceability.md](docs/traceability.md) links each subtask to its ADR, plan, PR and run record.
- Spend: [observability/launch/ledger.jsonl](observability/launch/ledger.jsonl) for Launch Day, and [docs/cost-security-summary.md](docs/cost-security-summary.md) for the build.

## Roadmap

| Phase | Theme | Status | Key ADRs |
|---|---|---|---|
| 0 | Foundation, built by hand | Done | [0001](docs/adr/0001-record-architecture-decisions.md) |
| 1 | MVP: end-to-end lakehouse | Done | [0002](docs/adr/0002-medallion-layout.md), [0003](docs/adr/0003-synthetic-payments-data-model.md) |
| 2 | Event-driven ingestion | Done | [0005](docs/adr/0005-push-vs-pull-ingestion.md) |
| 3 | Scalable compute | Done | [0007](docs/adr/0007-vpc-network-design.md) |
| 4 | Orchestration | Done | [0009](docs/adr/0009-orchestration-step-functions-vs-airflow.md) |
| 5 | CI/CD | Done | [0011](docs/adr/0011-ci-cd-github-actions-oidc.md) |
| 6 | Observability and data quality | Done | [0013](docs/adr/0013-lineage-openlineage-serverless-collector.md) |
| 7 | End-to-end validation | Done | [0015](docs/adr/0015-phase-7-well-architected-review.md), [0016](docs/adr/0016-prometheus-for-eks-spark.md) |
| 8 | Scale validation | Done | [0017](docs/adr/0017-iceberg-incremental-processing.md)-[0020](docs/adr/0020-dev-compute-node-autoscaling-and-spot.md), [0022](docs/adr/0022-live-observability-for-a-recorded-run.md), [0023](docs/adr/0023-phase-8-well-architected-review.md) |
| 9 | Demo console | In progress: 9.1, 9.3 and 9.5 done; 9.4 landing page merged and published (2026-12-08), its sign-in live check open; 9.2 close-out open; 9.6 and 9.7 parked (ADR 0031) | [0024](docs/adr/0024-demo-console.md), [0026](docs/adr/0026-phase-9-well-architected-review.md) |
| 10 | Pipeline status and alerting | In progress: publisher, alert rules and terminal view merged and applied; the 30-day window switch, the 31-day guard, `make slo` and `make alerts-health` (with the `aps:ListRules` grant) are done; the runner no longer points at the lineage collector (applied 2026-12-07); the lineage extractor and hook are parked pull requests; the live check and the Well-Architected pass are left | [0021](docs/adr/0021-pipeline-status-and-alerting.md) |
| 11 | Databricks interoperability | Planned: ADR 0028 accepted, showcase builder merged; ADR 0034 (Proposed) plans a scored evaluation; the rest is parked (ADR 0031) | [0028](docs/adr/0028-databricks-free-edition.md), [0034](docs/adr/0034-databricks-platform-evaluation.md) (Proposed) |
| 12 | Platform tooling in Go | Planned, parked (ADR 0031) | none yet |
| 13 | Streaming ingestion | Planned, parked (ADR 0031) | none yet |
| 14 | AI operations agents | In progress: 14.1 and 14.2 done (review core, tool registry, stdio MCP server); 14.3 evaluation harness merged (replay scorer, threshold sweep, stored-answer scoring), plus the Bedrock role module and a capped live sweep that are merged but not applied or run. ADR 0025 accepted 2026-11-08; ADR 0031 moves triage into Phase 18 | [0025](docs/adr/0025-ai-operations-agents.md), [0031](docs/adr/0031-fde-engagement-program.md) |
| 15 | Public showcase | Planned, parked (ADR 0031): ADR 0027 accepted; its 15.3 run explorer is replaced by Phase 19 stage 1 | [0027](docs/adr/0027-public-showcase.md) |
| 16 | Development traceability | In progress: 16.1 ADR and 16.2 generator done; 16.3 site view and 16.4 review parked (ADR 0031). ADR 0029 accepted | [0029](docs/adr/0029-platform-traceability.md) |
| 17 | Launch Day | Done (2026-12-02): a 1/8,000-scale game-launch recreation on CloudFront plus 100M simulated telemetry events, with results document, Cost Explorer read and Well-Architected pass | [0030](docs/adr/0030-launch-day.md) (Accepted), [0033](docs/adr/0033-phase-17-well-architected-review.md) (Accepted) |
| 18 | Engagement E1: RTR participant readiness | In progress: the E1 build is merged (generator, customer-root Terraform and admin policy file, silver and gold with checks, fraud API and k6 test, triage agent and eval harness); the customer root is applied and the silver, gold and reconciliation steps have run live; the residency re-run, k6 test, triage eval and teardown are open; ADR 0032 amendment 2 accepted: a second model row; amendment 3 (2026-12-19) accepts Bedrock calls from `ca-central-1` first, with `us-east-1` as a recorded fallback | [0031](docs/adr/0031-fde-engagement-program.md), [0032](docs/adr/0032-e1-rtr-participant-readiness.md) (Accepted, design stage; amendments 2 and 3 Accepted) |
| 19 | Cerberus Console v2 | In progress: ADR 0035 accepted 2026-12-08; stage 1 is done (run-explorer data builder, console v0.1 shell, run explorer view and E1 replay player, all live); the PWA manifest and service worker are merged, awaiting the install test; the chat is gated on the E1 live report | [0035](docs/adr/0035-cerberus-console-v2.md) |
| 20 | Incident Replay Lab (Platform Ops pack) | In progress: ADR 0036 accepted 2026-12-08 (design decision) and the scenario source cards merged; 20.2 `cerberus_core`, the shared gate package, merged 2026-12-25; no scenario is built yet; scenario work starts after the E1 live report; ADR 0049 accepted 2026-12-27: a Rust differential test oracle for the money core (std only, never shipped): masking, ledger, seal, caps and torn-tail heal are built and compared with the Python code, no differences found, and a weekly run starts 2027-01-04 | [0036](docs/adr/0036-cerberus-product-ops-packs-incident-lab.md), [0049](docs/adr/0049-rust-differential-oracle-for-the-money-core.md) |
| 21 | Cerberus Console local app | In progress: the console is the Solid web client (`console/web`), and the React app was retired in 21.19. The investigator server (fake model only), Bun workspace, client core, terminal client and the Solid web client (chat, replay, runs and security screens, with browser tests in CI) are merged, and the container image ships the web client; Milestone 1 (the local demo on the fake model) has all its feature steps merged and was accepted by the owner on 2026-12-26, see [docs/plans/2026-12-23-console-milestones.md](docs/plans/2026-12-23-console-milestones.md). Milestone 2 is built offline and no real model call is possible yet: the `cerberus_core` gate, spend ledger with a seal, wider masking, eval-window caps (21.11), the Bedrock adapter with a stubbed client, a separate real-runtime package, house rules (off by default, fake model), `/draft` with a multi-line composer, and a web leader key. The owner decision marks (21.20u, ADR 0045) are a local record. 21.20 continues under ADR 0043 (Accepted 2026-12-23, design stage); developer mode (21.16) is not built. 21.22 (ADR 0050): phase A, the terminal workspace (sidebar, status line, tool blocks, start screen, help overlay, theme background), is built, tested and accepted (2026-12-31); the web workspace (phases B and C) is paused. 21.23 (ADR 0050 Amendment 2) builds the command line first: the `cli.json(c)` and `cerberus.json(c)` loaders, `serve`, the strict `--server` rule and the settings panel with Save (ADR 0052) are merged; the shared service and `--standalone` are merged (2027-01-01); for the local Ollama test provider (ADR 0051), the scope switch and config keys are merged and the adapter and local gate are next | [0037](docs/adr/0037-console-local-product-app.md)-[0042](docs/adr/0042-console-desktop-and-rust.md), [0043](docs/adr/0043-console-feature-scope-clean-room.md) (Accepted 2026-12-23, design stage), [0045](docs/adr/0045-console-owner-decision-marks.md) (Accepted 2026-12-23, design stage), [0048](docs/adr/0048-console-eval-window-caps.md) (Accepted 2026-12-26), [0050](docs/adr/0050-console-product-shell.md) (Accepted 2026-12-30, design stage; Amendment 2 Accepted 2026-12-31), [0051](docs/adr/0051-local-model-provider-ollama.md) (Accepted 2026-12-31), [0052](docs/adr/0052-cerberus-client-settings.md) (Accepted 2026-12-31) |

Subtask-level progress is in [Phases.md](Phases.md), and the full plan is in [docs/plan.md](docs/plan.md).

## Run it yourself

Prerequisites: an AWS account, Terraform or OpenTofu, the AWS CLI with a `cerberus-admin` profile, Docker, uv, Python 3.12 and Bun 1.5.0. The local console below needs only uv, Python 3.12 and Bun. The Terraform state bucket name in `terraform/envs/*/versions.tf` is account-specific, so a fork must change it first.

`make exercise` creates billable resources (EKS, NAT, Spot nodes) and destroys them when it exits.

```bash
make help
make bootstrap-init && make bootstrap-apply
make standing-init && make standing-plan
make exercise-check
make exercise ARGS="--yes --generate 1000000"
make grafana-up
make compute-destroy   # failure path only
```

Set `TF_BIN=tofu` to use OpenTofu instead of Terraform.

Terraform providers share one cache at `~/.terraform.d/plugin-cache` (override with `TF_PLUGIN_CACHE_DIR`), so each worktree does not copy about 675 MB again. `make clean-worktree` removes this worktree's `terraform/envs/*/.terraform` folders and nothing else. A lane should run it after its PR merges.

### Run the local console

The local console runs on your machine, on 127.0.0.1. It uses the fake model and recorded data only, and it makes no AWS call. Bun 1.5.0 often sits in `$HOME/.bun/bin`, which may not be on `PATH`. tmux is optional.

```bash
export PATH="$HOME/.bun/bin:$PATH"
make console-bun-install
make app-investigator-marks   # terminal 1: the server with owner marks on, http://127.0.0.1:8765/
make tui                      # terminal 2: the terminal client
```

Open `http://127.0.0.1:8765/#/investigator` for the web client. Run `make inv-token` to get the token, and paste it into "Access token". The token changes at each server start.

`make serve ARGS='/path/to/folder --port 8765'` starts the same server with a start folder for its project config search. `make tui ARGS='--server http://127.0.0.1:8765'` attaches the terminal client to a running server (loopback addresses only). In the terminal client, `/settings` shows the client settings; only its Save row writes the settings file. `make service ARGS=start` runs one shared background server that `make tui` finds by itself (`make service ARGS='set disabled true'` stops it), and `make tui ARGS='--standalone'` runs a private server that ends with the client. The command line guide is [docs/guides/cli.md](docs/guides/cli.md).

The full steps, the expected output and the troubleshooting table are in [docs/guides/run-from-zero.md](docs/guides/run-from-zero.md).

## Repository layout

```
terraform/       bootstrap (state backend), modules, envs/dev-standing (CI-managed),
                 envs/dev-compute, dev-console and dev-launch (human-run, per session)
ingestion/       synthetic payments generator and the ingestion Lambda
launch/          Launch Day session tooling: scenarios, k6 scripts, byte guard, cost ledger, results
transform/       Spark bronze-to-silver job, bulk generator, dbt project
orchestration/   state machine definition, ECS runner image, exercise.sh
observability/   Grafana dashboards, scale harness and run records, freshness probe,
                 launch run records and cost ledger (observability/launch/)
lineage/         OpenLineage collector and the Pages graph renderer
serving/         demo Athena queries against gold
agents/          review core, tool registry and local MCP server for the AI operations agents
demo/            demo video pipeline source: one scenes file drives the voice, subtitles and recorded actions (no media is committed)
rust/            the Rust differential test oracle for the money core (std only, never shipped, ADR 0049)
console/         demo console: command set, terminal, landing and run-explorer pages, live-check harness; its server (console/cerberus_app), the investigator server (console/cerberus_investigator), the Solid web client (console/web; it replaced the React app in 21.19) and the Bun workspace for the SolidJS clients
tools/           repository tooling, including the traceability generator
data/            sample data placeholder
iam/             cerberus-admin least-privilege policies
docs/            plan, ADRs, SLOs, scale metrics, runbooks
articles/        weekly engineering write-ups
```

## Documentation

- [docs/plan.md](docs/plan.md): the build plan and phased roadmap
- [Phases.md](Phases.md): subtask-level progress
- [docs/adr/](docs/adr/): architecture decision records
- [docs/scale-metrics.md](docs/scale-metrics.md): the Phase 8 metric set, cost method and results at each scale step
- [docs/traceability.md](docs/traceability.md): generated record linking each subtask to its ADR, plan, PR and run record
- [docs/adr-status.md](docs/adr-status.md): which ADRs are open and why each newly accepted ADR was accepted
- [docs/slo.md](docs/slo.md): service level objectives and error-budget policy
- [docs/lineage.md](docs/lineage.md): data lineage at table and column granularity
- [docs/cost-security-summary.md](docs/cost-security-summary.md): what the build cost, how every caller authenticates, and the accepted residual risks
- [docs/security/console-threat-model.md](docs/security/console-threat-model.md): STRIDE threat model of the local console: each control, the test that covers it, and the open risks. Not a penetration test; no outside person has tested it.
- [docs/demo-recording.md](docs/demo-recording.md): the runbook for recording the 100M take
- [docs/launch-day-results.md](docs/launch-day-results.md): the Launch Day results, six charts and every number with its source
- [docs/console-mcp-demo.md](docs/console-mcp-demo.md): try the read-only MCP server from an agent client you already use
- [docs/console-api.md](docs/console-api.md): the console investigator's API reference, generated from its OpenAPI file (local only, fake model)
- [docs/lab/](docs/lab/): scenario cards for the Incident Replay Lab (planned, not built)
- [docs/architecture/](docs/architecture/): the console architecture as an interactive page and a GIF: front end and back end status, how they talk, the ideas taken from OpenCode, the money gate (open the HTML from a local copy)
- [docs/architecture.md](docs/architecture.md): Phase 1 MVP architecture write-up
- [articles/README.md](articles/README.md): index of the published articles

## License

[MIT](LICENSE)

Third-party packages in the console clients and image: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
