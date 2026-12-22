# Plan: 18.6 silver, gold, reconciliation, data quality and residency check (E1)

Date: 2026-12-05. Status: owner answers in; PR A built, PR B and PR C open.
Mode: tier C. Planner card condensed from the planner output of 2026-12-05.
Governing text: ADR 0032 Decisions 2, 4 and 6 and the payload Amendment
(`2026-12-05-rtr-payload-amendment.md`).

## 1. Design

- A separate dbt project `transform/dbt_rtr/` (profile `kelvora_rtr`, Athena,
  `ca-central-1`, workgroup `cerberus_kelvora`, schema `kelvora`). Bucket names come
  from environment variables only. The scheduled platform `dbt-ol build` never sees
  these models. Pins: dbt-core 1.12.0 and dbt-athena 1.11.0 (the same as `transform/dbt`).
- Bronze external table `bronze_rtr_events` is Terraform in
  `terraform/envs/customer-kelvora/bronze_tables.tf` (JSON SerDe, partition projection
  on `run_id` and `dt`). The manifest is multi-line JSON, so SQL cannot read it. A loader
  (`rtr_load.py`) lists the manifests, compares file count and bytes with S3, and passes
  the `run_id` values to dbt as a var. The load is the gate.
- Silver `rtr_events`: incremental, `merge`, `unique_key` `event_id`, Iceberg, model-level
  `s3_data_dir` = the silver bucket (U). It filters `run_id in var('rtr_run_ids')` and not
  already in `this`, and fails when the var is empty. The Iceberg MERGE on Athena is the
  ADR Action 6 (U): the proof is to run silver twice (the second run merges 0 rows).
  `remittance_text` is not carried into silver (ADR 0032 Decision 8).
- Gold: `fct_rtr_payments` (one row per payment, pacs.008 joined to pacs.002),
  `fct_rtr_participant_day`, `fct_rtr_reconciliation`, `fct_rtr_debtor_profile` (count,
  mean and max amount, distinct creditors, reject rate per debtor account, for 18.7).
- Reconciliation: L0 manifest against bronze, L1 bronze against silver, L2 silver against
  gold. Breaks are classed explained or unexplained; any unexplained break fails. The
  report is `docs/engagements/e1-rtr/reconciliation-<run_id>.json`, counts only.
- Data quality: dbt tests plus `rtr_data_quality.py` (fails closed, exit 3). Rules:
  `event_id` not null and unique; unique `(uetr, event_type)`; `purpose_code` accepted
  values; settlement date 2026-11-22 to 2026-12-06; `uetr` regex; same `uetr` for the
  pacs.008 and pacs.002 of one `end_to_end_id`; manifest equals bronze counts; no payload
  key outside the ADR list.
- `transform/rtr/residency_check.py`: bucket locations, Glue table locations (Iceberg
  metadata too), workgroup output, Lambda and API Regions, a tagging sweep for
  `engagement=e1`, no customer data in `us-east-1` platform buckets. It fails closed and
  prints no ARN or account ID.
- Tests use counts and invariants, never golden values: the generator bytes change in
  pass 5.
- Cost under $0.10 a run (U). Owner steps come after the E1 policy paste and
  `make customer-apply`.

## 2. Owner answers (2026-12-05)

All five recommendations accepted:

1. Silver lives in the silver bucket through model-level `s3_data_dir`.
2. A separate dbt project `transform/dbt_rtr/`.
3. `fct_rtr_debtor_profile` is in 18.6.
4. The counts-only reconciliation report is committed.
5. Widen the E1 policy now for `glue:GetDatabases`, `glue:GetTableVersions`,
   `glue:DeleteTableVersion`, `athena:ListWorkGroups` (done in PR #257; a policy split may
   use the 11th managed-policy slot, so it needs the Service Quotas raise of PR #254).
   Check `s3:ListAllMyBuckets` for the residency check (U).

## 3. Three PRs

- **A (this PR): offline models and tests.** `transform/dbt_rtr/` (project, profiles, CI
  profile, macros, source, silver, four marts, `schema.yml`, two singular tests,
  `check_parse.sh`), `transform/rtr/tests/test_dbt_rtr.py` with a pure-Python reference,
  make targets `rtr-dbt-parse` and `rtr-dbt-test`, both in `orchestration/verify.sh`.
- **B: Glue table and loader.** `bronze_tables.tf`, `rtr_load.py`, make targets
  `rtr-load`, `rtr-silver`, `rtr-gold` (owner-run, AWS).
- **C: data quality, reconciliation, residency.** `rtr_data_quality.py`, `reconcile.py`,
  `residency_check.py`, make targets `rtr-dq`, `rtr-residency`.

## 4. Unverified (U)

- The Iceberg MERGE on Athena and the table landing in the silver bucket through the
  model-level `s3_data_dir`. Only the owner's double run proves them.
- Every Athena function in the models (`date_parse` with `%f`, `count_if`, `date_diff`,
  struct dot access on the JSON SerDe table). sqlglot proves the syntax, not the result.
- The bronze table's column names and types. PR B must meet this contract (also in
  `models/sources.yml`):
  - `event_id`, `event_family`, `event_type`, `run_id`, `dt` are strings. `dt` is
    YYYY-MM-DD. `schema_version` is an integer.
  - `occurred_at` and `ingested_at` are strings: ISO with Z and 3 fractional digits.
  - `payload` is a struct, read with dot access. `payload.amount` is a string such as
    '12.34'; silver casts it to decimal.
  - `status` and `reason_code` exist and are null on a pacs.008. The Glue JSON SerDe
    must tolerate missing struct keys.
  - The `run_id` and `dt` partition projection is satisfied by an in-list of literals.
  - Engine: Athena v3.
- The silver filter `event_family = 'rtr'` drops other rows silently. PR C must report
  that count (bronze rows read minus silver rows) in the reconciliation.
- The cost per run, and `s3:ListAllMyBuckets` for the residency check.
