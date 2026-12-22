# Scale metrics (Phase 8)

_The metric set every step of the Phase 8 scale ladder records, where each
number comes from, and the baseline at today's volume. Defined in 8.3;
the collector is
[`observability/scale/collect_run_metrics.py`](../observability/scale/collect_run_metrics.py),
and its output for each run lands in
[`observability/scale/runs/`](../observability/scale/runs/)._

[plan.md](plan.md#phase-8--scale-validation) names six numbers to measure
at every step: run time, events per second, bytes read and written, cost
per million events, Prometheus series count, and the data-quality result.
This page pins each one to a source that already exists, so a step's
numbers come from one command after the run, not from memory or
screenshots.

## Results: 1M, 10M and 100M (8.10)

The clean run at each step of the ladder. The sections further down hold
each step's detail; this one puts the three side by side. The charts are
rendered from the run records by
[`observability/scale/charts.py`](../observability/scale/charts.py); the
tables below carry the same numbers.

The 100M column is the 8.9 run of 2026-10-13, the clean run at that step
with a billed cost. The recorded 100M take of 2026-11-08 has its own
subsection, [8.10: the recorded 100M take](#810-the-recorded-100m-take).
Its billed run cost is $0.5176, or $0.0052 per million events (collected
2026-11-12). It is not in this table or the charts yet; the next chart
update adds it.

| | 1M | 10M | 100M (8.9) |
|---|---|---|---|
| Run | `exercise-20261015T145812Z` | `exercise-20261009T074853Z` | `exercise-20261013T055859Z` |
| New events promoted | 1,005,920 | 9,005,590 | 100,008,511 |
| Silver before the run | 137.1M | 1.1M | 37.1M |
| Run time | 581.2 s | 522.8 s | 742.0 s |
| InvokeIngestion | 3.8 s | 4.3 s | 4.2 s |
| RunTransform | 234.3 s | 323.3 s | 511.6 s |
| RunDbt (Athena queue time, summed over queries) | 286.7 s (230.5 s) | 132.8 s (2.5 s) | 167.9 s (2.7 s) |
| RunServingQuery (Athena engine) | 56.3 s (5.0 s) | 62.3 s (3.1 s) | 58.3 s (3.2 s) |
| Silver job executors | up to 16 (dynamic) | 1 × 1 GB | up to 16 (dynamic) |
| Run cost | $0.29 | $0.10 | $0.37 |
| **Cost per million events** | **$0.2928** | **$0.0112** | **$0.0037** |
| Data quality | passed (ledger) | passed (ledger) | passed (ledger); `--full` audit passed 2026-10-15 |
| Prometheus peak series | 9,053 | 4,510 | 10,370 |

The ladder did not run in order: 10M first (2026-10-09), then 100M
(2026-10-13), then the clean 1M on top of everything (2026-10-15; the
earlier "1M" runs were either a 45k-event baseline or failed in RunDbt).
So each run started on a different silver table, and the 1M run on the
largest. The 10M column is 8.6's "before" run (one 1 GB executor); its
"after" run had a failed RunDbt, so it is not the clean one.

![Run time per state for the 1M, 10M and 100M (8.9) runs](img/scale/run-time-per-state.svg)

![Cost per million events for the 1M, 10M and 100M (8.9) runs, log scale](img/scale/cost-per-million-events.svg)

![RunTransform input throughput against the silver job's executors](img/scale/transform-throughput.svg)

| Run (RunTransform) | Executors registered | Spark input | Seconds | Input MB/s |
|---|---|---|---|---|
| 10M, 1 × 1 GB (`…20261009T074853Z`) | 1 | 3.92 GB | 323.3 | 12 |
| 10M, 2 × 2 GB (`…20261009T101830Z`) | 2 | 4.20 GB | 241.6 | 17 |
| 9M load test (`…20261012T111304Z`) | 8 | 5.56 GB | 295.7 | 19 |
| 9M Spot interruption (`…20261012T133620Z`) | 12 | 4.96 GB | 314.1 | 16 |
| 100M, 8.9 (`…20261013T055859Z`) | 16 | 52.62 GB | 511.6 | 103 |
| 1M on 137M silver (`…20261015T145812Z`) | 16 | 4.13 GB | 234.3 | 18 |

Executors are counted from each driver log's registrations, so the Spot
test's 12 includes replacements; the dynamic runs' peak at any one time is
at most that number.

### What the ladder shows

- **The run's cost hardly moves; the cost per event does.** The run cost
  $0.10–0.37 at every step, because almost all of it is cluster time and
  the run time stayed between 523 and 742 s. A hundred times the events
  cost 1.3 times as much, so the cost per million events fell about 80
  times from 1M to 100M.
- **Run time is set by fixed work and by silver, not by the new events.**
  The 1M run took 78% of the 8.9 100M run's time. About 50 s of each
  RunTransform is the ECS wrapper (ADR 0019), RunServingQuery is a ~55 s
  polling floor, and the rest grows with what the step reads: the silver
  job's anti-join reads the silver days a batch touches, so 1M new events
  on 137M silver read 4.13 GB, about as much as 9M on 1.1M (3.92 GB).
- **RunTransform throughput follows the input size, not the executors.**
  From 1 to 16 executors, every run that read 4–6 GB moved 12–19 MB/s; the
  8.9 100M run, reading 52.6 GB, moved 103 MB/s with the same 16. At a few
  GB the step is bound by its fixed parts (start-up, the watermark read,
  compaction), so more executors add little; they pay off once there is
  enough data to spread. Dynamic allocation asked for 16 even at 1M, which
  cost Spot node time for little gain.
- **RunDbt's engine work is flat; its time was not.** Athena engine time
  was 57.6 s at 10M and 57.9 s at 1M (92.1 s at 100M, the larger gold
  merge). The 1M run's `RunDbt` step took 286.7 s. Its queries also
  spent 230.5 s in the Athena queue, a sum over the queries (they overlap), not
  a part of the 286.7 s. Almost all of it was on two small dbt source tests that gate the gold models (63.7 s and
  132.6 s waiting, under 1.5 s running). dbt runs two threads and the
  data-quality workgroup was idle, so this was Athena capacity in
  us-east-1, not our load. Every other run queued 1.9–5.4 s. The record has no per-query
  timing, so it cannot say how much shorter RunDbt would have been without these
  waits.
- **SLOs held at every step.** Run latency 523–742 s against 30 min;
  serving-query engine time 3.1–5.0 s against 30 s; data quality passed
  everywhere.

### What was not isolated

- **Executors against silver size.** Every step changed both, so the ladder
  shows that throughput follows the input, not how much of the 8.9 run's
  speed-up is the 16 executors. Isolating it needs two runs at one input
  size with a fixed executor count.
- **The cost rate is a day average.** Each run's cost is the day's
  non-Athena cost per EKS cluster-hour times its run time. On 10-08, 10-09
  and 10-12 more than one exercise shared a day, and every day includes
  apply, generator, waits and destroy (in the 8.9 100M exercise, 1,706 s of
  the 3,773 s of cluster time were neither the generator nor the run:
  apply, waits and destroy, not attributed to any step).
- **EKS cluster-hours read low.** Cost Explorer showed 0.875 h for the 8.9
  100M day against 1.05 h up, and 0.489 h for the 1M day against 0.69 h up.
  If the observed hours are right, the true rates are 17–29% lower than
  those used here; the posted day totals are unaffected.
- **Athena billing units.** The collector prices bytes at $5 per 10^12;
  the 8.9 100M day's computed Athena ($0.61) is 7% above the posted $0.574,
  close to the TB/TiB ratio. Not verified.
- **Bytes written.** Spark's output bytes are not in the record; only
  input and shuffle are.
- **One run per step.** The 1M run's Athena queue shows how much a single
  run can vary for reasons outside the platform.

### Demo video (8.10)

The demo video records the live 100M take (ADR 0022). The runbook is
[docs/demo-recording.md](demo-recording.md), and the take's numbers are
in [8.10: the recorded 100M take](#810-the-recorded-100m-take).

## The metric set

| Metric | Definition | Source | Read as |
|---|---|---|---|
| **Run time** | Wall clock from execution start to stop, and per state (`InvokeIngestion`, `RunTransform`, `RunDbt`, `RunServingQuery`) | Step Functions execution history: `TaskStateEntered` → `TaskStateExited` timestamps | `cerberus-admin` |
| **Events processed** | Events the run had to process. The old full rebuild processed every silver event; since 8.5 (incremental) it is the events the run added | Since 8.5: the sum of `added-records` over silver's Iceberg append snapshots committed during the run (`"payments_events$snapshots"`). Before: `count(*)` on `payments_events`. `--events-processed` overrides both | `cerberus-transform` (`cerberus-admin` can't start queries, 7.3) |
| **Events per second** | Events processed ÷ seconds, for the whole run and for each state | Derived | — |
| **Spark bytes read** | Sum over executors of each executor's peak `metrics_executor_totalInputBytes_bytes_total` inside the run window, per `spark_app` | AMP (Prometheus), SigV4 query API | `cerberus-admin` (`aps:QueryMetrics`) |
| **Spark shuffle bytes** | Same method with `metrics_executor_totalShuffleWrite_bytes_total` | AMP | `cerberus-admin` |
| **Bytes stored** | Object count and bytes under bronze `payments/`, bronze `payments_bulk/` (and one generator `run_id`), silver `payments/`, and gold | S3 `ListObjectsV2`, a snapshot at collection time | `cerberus-admin` |
| **Athena bytes and time** | Per state: query count, bytes scanned, bytes billed (each query billed at least 10 MB, rounded up to the MB), and the summed engine time and queue time (`engine_seconds`, `queue_seconds`; since 2026-10-15, back-filled into every record). Queue time is Athena waiting for capacity before a query starts, and it is summed over queries that can overlap, so it is not a part of the state's seconds and can be larger than them | `GetQueryExecution` for each query in the `cerberus_platform` workgroup submitted inside the state's window | `cerberus-admin` |
| **Peak active series** | The highest count of series with a sample at any 15 s step during the run | AMP: `max_over_time(count({__name__=~".+"})[<run>:15s])` | `cerberus-admin` |
| **Cost per million events** | Run cost ÷ (events processed ÷ 1M), where run cost = the day's non-Athena platform cost per EKS cluster-hour × run hours + the run's Athena billed cost | Cost Explorer, one request (see the cost method below) | `cerberus-admin` |
| **Data quality** | Pass/fail per check across bronze → silver → gold, including the bronze → silver reconciliation ADR 0017 requires (see [Data-quality suite](#data-quality-suite)) | [`data_quality.py`](../observability/scale/data_quality.py): one Athena query per check, run by the collector | `cerberus-transform` |

The generator (`transform/spark/generate_bulk.sh`) is measured separately,
because it runs outside the state machine. Its driver prints a manifest of
`[generate]` lines (events per `dt`, total, write seconds, events per
second). `--generator-run-id` adds the size of that run's bronze prefix to
the record.

## Cost method

Cost Explorer has the only real numbers, and they have two limits: they
post about a day later, and they are daily. The method works with both.

- **Scope: the region, not the tag.** On 2026-10-06, usage tagged
  `Project=cerberus-platform` was $0.46, and untagged usage in us-east-1
  was $0.41. The largest untagged line was **EC2 compute ($0.33): the EKS
  node instances carry no `Project` tag**, because a managed node group
  does not pass the provider's `default_tags` to the instances it
  launches. The platform is the only workload in us-east-1, so the
  collector counts all us-east-1 and global usage (credits excluded,
  `RECORD_TYPE = Usage`) and leaves the tag out. The account's other
  regions are not the platform.
- **Cost Explorer's own charge is excluded.** Each API request costs
  $0.01, and that charge shows up as an `AWS Cost Explorer` service line.
  The collector makes exactly one request, and only with `--cost`.
- **Day → run.** The day's cost **minus Athena**, divided by that day's
  EKS cluster-hours (usage type `AmazonEKS-Hours:perCluster`), gives a
  platform cost per cluster-hour, which covers nodes, NAT, the EKS control
  plane, AMP and the rest together. Run cost is that rate × the run's
  hours, plus the run's Athena billed bytes at $5/TB. The day's total is
  recorded too, as the "all-in" exercise cost.
- **Corrected 2026-10-15.** Until then the rate used the whole day total,
  Athena included, and the run's own Athena was then added again: Athena
  was counted twice, and the day's data-quality scans were spread over
  every cluster-hour. `price_run` in the collector now takes Athena out of
  the rate, rounds cost per million events to 4 decimals (2 decimals
  showed every 10M run as $0.02), and every record in `runs/` was
  re-priced from its stored Cost Explorer day, with no new request. The
  figures in this document are the corrected ones.
- **One exercise per UTC day** keeps the attribution clean. Two different
  ladder steps on one day would share one rate. This rule was not kept on
  2026-10-08, 2026-10-09 and 2026-10-12 (three exercises each), so those
  runs' rates are day averages.
- **Collect `--cost-only` the day after** for the posted number. The
  record keeps Cost Explorer's `Estimated` flag either way, but that flag
  stays `true` until the month closes, so it can't show a partly posted
  day. The record's `complete` field does: a day with EKS hours but no EC2
  compute hasn't fully posted (on 2026-10-08, the day-old 2026-10-07
  exercise showed 0.26 of about 1.2 cluster-hours). Don't commit an
  incomplete cost; re-run `--cost-only` later.

## Baseline at today's volume

The current pipeline (full rebuild, Hive Parquet) at about 39k events.
The five successful orchestrated runs at this volume are all still in
Step Functions history. All five ran before #50 merged (2026-10-06
11:26 UTC; the last run ended 08:00 UTC). #50 changed two things the
pipeline runs, and both sit in the two shortest states:

- **`InvokeIngestion`:** the Lambda's `payments_lib` now builds tokens
  from 16 letters (`secrets`) instead of 16 hex characters. Same event
  count and size; the state takes about 3 s.
- **`RunServingQuery`:** the demo query now groups by currency as well
  (45 rows, not 15). It reads one more small column. At this volume it
  still scans well under 10 MB, so Athena bills the same 10 MB minimum.

`RunTransform` and `RunDbt`, about 84% of the run time and all of the
Spark and dbt bytes, ran exactly the code on `main` today. So these runs
stand as the baseline without a new exercise.

**Run time, seconds:**

| Execution | Total | InvokeIngestion | RunTransform | RunDbt | RunServingQuery |
|---|---|---|---|---|---|
| `demo-7-8-take1-20261006T075445` | 363 | 3.1 | 205.6 | 100.3 | 54.3 |
| `rehearsal-7-7-20261006T063937` | 400 | 3.4 | 233.1 | 106.3 | 57.3 |
| `phase7-exercise-run-3-20260929T050716Z` | 357 | 3.5 | 194.4 | 104.0 | 55.3 |
| `phase7-exercise-run-2-20260929T050053Z` | 355 | 3.4 | 191.3 | 102.1 | 58.3 |
| `phase7-exercise-run-1-20260929T045257Z` | 384 | 3.2 | 220.7 | 102.6 | 57.3 |
| **Median** | **363** | **3.4** | **205.6** | **102.6** | **57.3** |

**Full record for the latest run** (`demo-7-8-take1-20261006T075445`,
[JSON](../observability/scale/runs/demo-7-8-take1-20261006T075445.json)):

| Metric | Value |
|---|---|
| Events processed (full rebuild) | 39,222 events, 12,862 transactions |
| Events per second, whole run | 108 |
| Events per second, `RunTransform` | 191 |
| Spark bytes read | 54.6 MB (bronze `payments/` holds 18.2 MB) |
| Spark shuffle write | 6.2 KB |
| Silver / gold stored | 2.6 MB in 80 objects / 0.7 MB in 4 objects |
| Athena | 33 queries, 2.74 MB scanned, about 330 MB billed |
| Peak active series | 4,307 |
| Day cost, 2026-10-06 (estimated) | $0.84 for 2.10 cluster-hours = $0.40 per cluster-hour |
| Run cost | $0.042 |
| **Cost per million events** | **$1.07** |
| Data quality | The 14 manual checks on 2026-10-06 were clean after the #50 fixes. Since 8.4 the suite is code and runs with every collection |

## What the baseline already shows

- **The silver job reads bronze three times.**
  `promote_payments_spark.py` runs three Spark actions on the uncached
  bronze DataFrame: `count()`, `distinct().collect()` for the day list,
  and the write. Spark read 54.6 MB for 18.2 MB of bronze, exactly 3×.
  At 100M events (about 45 GB of bronze) that is about 135 GB read per
  run. 8.5 replaces this job; the replacement must read bronze once.
- **Fixed overhead dominates at this volume.** `RunTransform` takes about
  200 s for about 2 MB of Parquet output, so most of it is ECS task start,
  operator submission and pod scheduling, not data work. The ladder will
  show where data work overtakes that overhead.
- **Most of an exercise day's cost is the cluster waiting, not the
  runs.** On 2026-10-06 the cluster was up 2.10 hours ($0.84), and the
  two orchestrated runs used about 13 minutes of that ($0.084, 10%). The
  rest was bring-up, checks, the screen recording and teardown. At about
  $0.40 per cluster-hour, every idle 15 minutes costs about $0.10, more
  than two whole runs. The cheapest cost optimization at this volume is a
  shorter bracket (apply, run, collect, destroy without pauses), not a
  faster pipeline. This changes at 10M+ events, where the runs
  themselves get long.
- **`RunServingQuery` measures polling, not Athena.** The demo query
  executes in under 1 s, but the state takes 54–58 s in every run.
  Step Functions checks the `.sync` Athena integration's status on an
  interval it chooses, so this state has a floor of about a minute. Read
  Athena's own `TotalExecutionTimeInMillis` for query speed. A
  start-then-poll loop with a short `Wait` state would remove about 50 s
  per run. That is worth about $0.006 per run at $0.40 per cluster-hour,
  so it is a latency fix (SLO 3), not a cost fix.
- **Athena's 10 MB minimum dominates its bill at this volume.** 2.74 MB
  scanned is billed as about 330 MB. The ratio flips as the data grows.
- **Cost attribution needs node tags.** Until the node group tags its
  instances, the tag-filtered view misses about 40% of an exercise day.
  The region scope above works around it. The real fix (a launch template
  with `tag_specifications`) belongs with the node group changes in
  8.7/8.8.

## 8.6 at 10M: what the measurements show

Four timed exercises on 2026-10-08 and 2026-10-09, each changing one thing.
Driver logs, Spark stage timings and Iceberg metadata, not estimates.

### Fixed overhead first

| Change | Run | RunTransform | Effect |
|---|---|---|---|
| none (baseline, 1M silver, 6k new events) | `exercise-20261008T160759Z` | 178.3 s | -- |
| Spark image pre-pulled by a DaemonSet (#76) | `exercise-20261009T062108Z` | 159.0 s | **-19.3 s**; driver and executor log "already present on machine" |

The ECS Fargate wrapper around the job costs a fixed ~50 s per run (25 s to
start, 25 s to stop) in every run measured; ADR 0019 keeps it, with stated
triggers to replace it.

### The 10M pair: executor sizing

| | Before (`exercise-20261009T074853Z`) | After (`exercise-20261009T101830Z`) |
|---|---|---|
| Executors | 1 x 1 core x 1 GB | 2 x 1 core x 2 GB (#77) |
| New events | 9,005,590 | 9,005,875 |
| Silver read by the anti-join | ~1.1M rows | ~10.1M rows |
| **RunTransform** | 323.3 s | **241.6 s (-25%)** |
| Run cost | $0.101 | $0.133 |
| Cost per million events | $0.0112 | $0.0147 |

The "after" run was faster while its anti-join read a silver table twice as
large. Its RunDbt failed for an unrelated reason (below), so it has no clean
RunDbt number, and its run cost includes three failed RunDbt attempts. Both
runs share 2026-10-09's rate ($0.65 per cluster-hour, a day average of
three exercises). The clean 10M run, end to end, is the "before" run.

### Where the 10M "after" run's Spark time went

About 2 minutes of data work inside the 242 s step:

| Stage | Tasks | Wall time | Work |
|---|---|---|---|
| 2 | 34 | 58.7 s | read 4.4 GB of bronze JSON, flatten, de-duplicate (map side) |
| 3 | 20 | 71.9 s (in parallel with 2) | read silver's keys for the anti-join |
| 6 | 30 | 25.7 s | the shuffle: de-duplication and the anti-join |
| 10 | 8 | 14.8 s | the Iceberg write, one task per event day |

What that says about the four 8.6 levers:

- **Partition sizing:** the read splits 4.4 GB into 34 tasks (128 MB
  input splits) for 2 task slots, so slots, not splits, are the limit.
  Stage 2 is 117 s of task time on 2 cores: JSON parsing is CPU-bound.
- **AQE:** already on (Spark 3.5's default). The shuffle ran 30 tasks
  instead of the default 200 -- AQE coalescing small partitions. Nothing
  to switch on.
- **Skew:** mild, and from the data's shape rather than hot keys. Task
  times vary about 2x (event days hold 0.5M to 1.3M events); no task waits
  on a straggler, and the anti-join is not skew-bound.
- **Compaction:** not needed yet. Silver holds 19,087,262 rows in 54 files
  (1.23 GB) over 35 days; the busy days have 3 files of 50-60 MB, and the
  maintenance step correctly compacted nothing (`min-input-files` 5).

So 8.6 found no setting worth changing at 10M: the job is CPU-bound on two
cores. The next lever is more cores -- the autoscaler, Spot and dynamic
allocation in 8.7/8.8 -- not configuration. Day pruning for the anti-join
(written on 2026-10-08) ships with the next runner-image rebuild; with
every batch spanning the same 7-8 days it saves little until the
realistic time spread (Planned later work, docs/plan.md).

### What 10M broke outside Spark

- **Athena's 1 GiB per-query cutoff**, set as a guardrail in Phase 1,
  stopped two things in turn: five data-quality checks
  (`CANCELLED: Bytes scanned limit was exceeded`, run 1) and dbt's
  incremental `fct_transactions` merge (run 2, all three attempts; gold
  2,955,241 transactions behind until a manual `dbt build` caught it up
  exactly). The suite moved to its own workgroup (#81) and the shared
  cutoff went to 10 GiB (#83).
- **The data-quality suite's cost:** re-reading all of bronze cost 49 GB
  per run at 19M events. It now checks bronze as a manifest ledger (#85,
  ADR 0018 amendment): 8.1 GB per run, 12.5 GB with a new 10M run, with a
  `--full` audit (25.1 GB) before milestones.
- **A stale log line:** both 10M runs' "appended ... (silver now ...)" line
  printed the snapshot from before their own append (the Glue catalog's
  cached table); the data and the run records were right. A
  `REFRESH TABLE` before the read is the fix, confirmed on 2026-10-12
  (`exercise-20261012T111304Z` logged `silver now 28099699`, the record's
  exact count, and its watermark moved forward).

## 8.8 under load: autoscaler, Spot and dynamic allocation

Two exercises on 2026-10-12 on ADR 0020's node layout: an On-Demand system
node for the driver and the add-ons, and a tainted Spot executor group under
Cluster Autoscaler, sized at 1 node before each run (`--executor-nodes 1`).

| | First run (`exercise-20261012T075045Z`, #92) | Load test (`exercise-20261012T111304Z`, #94) |
|---|---|---|
| Executors | 2 fixed (1 core, 2 GB) | dynamic: 2 at start, 1-8 |
| New events | -- (no generator) | 9,006,333 |
| Silver before the run | -- | ~19.1M rows |
| RunTransform | 182 s | 295.7 s |
| RunDbt | 538.5 s (2 Glue `OperationTimeoutException` retries) | 143.5 s |
| Data quality | passed | passed (ledger, 16.4 GB, 25.9 s) |

The first run proved the layout: the driver on On-Demand, executors on Spot
(m7i.xlarge), the pre-pull DaemonSet on both node groups, the instances
tagged, and a clean teardown.

### The load test, from a 5-second watcher and the driver log

| Time (UTC) | Event |
|---|---|
| 11:34:14 | driver starts; 2 executors on the one Spot node |
| 11:34:55 | backlogged tasks: dynamic allocation asks for 3, then 4, 6, 8 executors |
| 11:35:01 | 4 executors Running, 4 Pending (the node holds four 1-core executors) |
| ~11:35:01 | Cluster Autoscaler: `triggered scale-up: executors 1->2 (max: 4)` |
| 11:35:46 | the new node Ready, the 4 executors creating |
| 11:36:01 | **8 executors Running** -- ~60 s after the scale-up |
| 11:37:23 | silver append committed |
| 11:37:35-52 | idle executors removed after 30 s, each `gracefully decommissioned` (0 unexpectedly exited) |
| 11:37:58 | driver ends |
| 11:40-11:41 | the idle second node drained and removed; the planned minimum of 1 kept |

The executor pods carry the `preStop` hook `/opt/decom.sh`, so a Spot node
that is reclaimed asks its executors to decommission before they stop.

### Why RunTransform was slower than the 10M "after" run

295.7 s against 241.6 s is not a regression; the job did more:

| | 10M "after" (2026-10-09) | Load test |
|---|---|---|
| Silver keys read by the anti-join | ~10.1M rows | ~19.1M rows |
| Watermark to append | 121 s | 150 s |
| Compaction (`min-input-files` 5) | 0 files | 25 files into 5, ~35 s |
| Spark time (driver start to end) | 167 s | 224 s |

And for ~60 s of the 150 s main stage only 4 executors ran, waiting on the
new node. So this run proves the scaling works (scale-up, scale-down,
graceful decommissioning); it does not measure a speed-up. A same-input
comparison belongs to 8.9 at 100M, where the extra executors matter most.

### Notes from the load test

- **Data-quality cost grows with silver:** 16.4 GB scanned against 12.5 GB
  on 2026-10-10. The silver checks read the whole table; 8.9 must allow
  for it.
- **A node swap before the job:** at 11:33, after the generator finished, a
  second Spot node came up and the first one drained, with no job running.
  Most likely an EKS managed node group Spot capacity rebalance; not
  confirmed.
- **Glue timeouts in RunDbt** did not recur (watch item from the first
  run).

### Spot interruption test (`exercise-20261012T133620Z`, #96)

`exercise.sh --interrupt-spot` started the AWS FIS experiment
`EXPqsCtFGsYV5mbxKc` (`aws:ec2:send-spot-instance-interruptions`, PT2M)
once the silver job had 2 executors running. It hit the planned Spot node,
`i-0b29379f1257004c9` (ip-10-0-18-248), which by then held 4 of the job's
executors.

| Time (UTC) | Event |
|---|---|
| 13:55:04 | silver job driver starts (On-Demand system node) |
| 13:55:36 | FIS experiment starts: rebalance recommendation + 2-minute notice |
| 13:56:01 | EKS cordons the node; the drain evicts executors 2, 4, 6, 8, each running `/opt/decom.sh` |
| 13:56:31 | all 4 `gracefully decommissioned` (after 13.5-29.9 s); 2 shuffle map tasks resubmitted |
| 13:56:42 | dynamic allocation re-requests executors; Cluster Autoscaler `executors 1->2 (max: 4)` |
| 13:57:18-23 | two new Spot nodes Ready (the Auto Scaling group's replacement and the scale-up) |
| 13:57:38 | the interrupted node removed |
| 13:58:51 | silver append committed: 9,005,730 events, `silver now 37105429` |
| 13:59:34-14:01:04 | Cluster Autoscaler removes the two empty extra nodes; 1 Spot node left |

Result: **the execution SUCCEEDED and data quality PASSED** -- silver
37,105,429 = bronze 37,105,429, every new-run key in silver, no duplicate
keys, gold matches silver. The driver's executor-removal statistics:
`gracefully decommissioned: 4, decommision unfinished: 0, driver killed: 0,
unexpectedly exited: 0`.

| | Load test (no interruption) | Interruption test |
|---|---|---|
| Silver before the run | ~19.1M rows | ~28.1M rows |
| Watermark to append | 150 s | 188 s |
| Compaction | 25 files into 5, ~35 s | 0 files |
| Spark time (driver start to end) | 224 s | 238 s |
| RunTransform | 295.7 s | 314.1 s |

The interruption cost the job tens of seconds, not a failure or a retry:
two map tasks re-ran, and the 4 lost executors were back in about a minute.
The two runs differ in silver size and compaction, so the exact cost is not
isolated.

What it shows for ADR 0020: executors on Spot are safe for this job. The
driver stays on On-Demand, EKS drains on the rebalance signal well inside
the 2-minute notice, Spark's decommissioning finishes before the 90 s
force-kill timeout, and the data comes out exact.

- **Data-quality scan keeps growing:** 20.5 GB this run (12.5 -> 16.4 ->
  20.5 GB as silver grew 19M -> 28M -> 37M rows). The silver checks read
  the whole table; at 100M rows a single check may pass the 10 GiB cutoff.
  8.9 must make the silver checks incremental or size the cutoff first.
- The one data-quality warning is the known `token_digit_runs` (97 legacy
  hex tokens from before #50).

## 8.9 at 100M: the full orchestrated run

One exercise on 2026-10-13 (`exercise-20261013T055859Z`, run record in
`observability/scale/runs/`), started with
`make exercise ARGS="--yes --generate 100000000 --generator-executors 8 --executor-nodes 2"`
on the limits raised in #97. The generator landed 100,002,421 events in
bronze; the orchestrated run then promoted 100,008,511 new events (the
Lambda's few thousand included) on top of 37.1M, taking silver to
137,113,940 events and 44,991,746 transactions. Status SUCCEEDED, 742 s;
data quality passed. Teardown left EKS 0, NAT 0, EIP 0, running instances 0.
Cluster time was 3,773 s in total (63 min).

| Step | Seconds | Notes |
|---|---|---|
| Generator (outside the state machine) | 1,325 wall, 1,253 write | 8 executors, 79,810 events/s |
| InvokeIngestion | 4.2 | |
| RunTransform | 511.6 | 100M events, about 195k events/s |
| RunDbt | 167.9 | Athena $0.081 |
| RunServingQuery | 58.3 | |
| Data-quality suite | 28.8 | 26 checks, 105.9 GB scanned |

### Against the 10M step

| | 10M "after" (2026-10-09) | 100M |
|---|---|---|
| New events | ~9.0M | 100.0M |
| Silver before | ~10M | 37.1M |
| RunTransform | 241.6 s | 511.6 s |
| Events per second in RunTransform | ~37k | ~195k |

Eleven times the events took 2.1 times as long, so the per-event time fell
by more than five times. The executor count changed with it (two 2 GB
executors at 10M, up to 16 here), but so did the silver size, so this run
does not show how much of the gain is the executors (see below). The 10M
column is the "after" run, whose RunDbt failed; its RunTransform is clean.

### Autoscaler and Spark at 100M

- Spark asked for 16 executors within seconds of the stage starting
  (`maxExecutors` 16, #97). The planned two Spot nodes held about 8; the
  autoscaler set the group to 4 nodes, its maximum, which is 16 vCPU of the
  32 vCPU Spot quota. Later stages asked again ("Requesting 15 new
  executors") as idle executors were released and work came back.
- Watermark to append: about 305 s (06:36:26 to 06:41:31). Compaction then
  merged 80 files into 22 (about 96 s) before the driver ended.
- Idle nodes were removed by `ScaleDown` after the job; two Spot nodes and
  the system node were left at the last snapshot.
- The speed-up from extra executors is not isolated here: silver was 3.7
  times larger and the executor count changed together, so this run shows
  the platform absorbing 100M, not the gain from any one setting.

### What to note

- **Generator slower than planned.** #97 expected about 8-10 min with 8
  executors; it took 22 min (1,325 s). The generator, not the pipeline, is
  now the longest step. The cause is not measured.
- **Data-quality scan grew faster than projected.** 105.9 GB against 20.5 GB
  at 37M rows, about 5.2 times for 3.7 times the silver rows; the
  projection was about 76 GB. At $5 per TB that is about $0.53 a run. Every
  check passed under the 10 GiB cutoff; per-check bytes are not recorded
  (the Athena records for that workgroup are readable only by
  `cerberus-transform`), so the largest check is unknown.
- **Prometheus peak:** 10,370 active series, just over ADR 0016's ~10k
  estimate.
- **No Glue timeouts** in RunDbt, and no retries.
- The one data-quality warning is the known `token_digit_runs`.

### Milestone audit (`--full`)

The 100M run's suite ran in ledger mode, the per-run default. Before
milestone 8, `data_quality.py --full` re-checked every bronze key against
silver on 2026-10-15, with no new data since the 100M run
([record](../observability/scale/audits/dq-full-20261015.json)).

- **Result: passed**, 20 checks, 0 errors, the one known warning
  (`token_digit_runs`). `bronze_to_silver_keys`: 0 keys only in bronze,
  0 only in silver. `bulk_duplicate_keys`: 0 duplicated keys across all six
  generator runs. Bronze 137,113,940 events = silver 137,113,940.
- **Cost:** 181.5 GB scanned in 22.9 s, about $0.91 at $5 per TB. Bronze
  is 59.3 GB (S3 listing, 2026-10-15), and each of the two whole-bronze
  queries reads all of it.
- **The cutoff:** those queries pass the data-quality workgroup's 10 GiB
  cutoff, so it was raised to 80 GiB for this one audit (#103) and put
  back to 10 GiB with this record. Each milestone's audit will cost more
  than the last; docs/plan.md's Planned later work has the replacement (a
  per-run key fingerprint, "A milestone audit that does not re-read all of
  bronze").
- **Not covered:** values under correct keys, as in both modes (the
  value-level checksum, also in Planned later work).

### Cost per million events

Cost Explorer posted 2026-10-13 on 2026-10-15 (`--cost-only`; the day is
`complete`, flagged `Estimated` until the month closes). The day cost
$1.78, all of it this exercise (EC2 other $0.74, Athena $0.57, EC2 compute
$0.24, S3 $0.13, EKS $0.09). Without Athena that is $1.21 over 0.875
cluster-hours, $1.3801 per cluster-hour. Each step's cost is its seconds ×
that rate, plus its Athena bytes at $5/TB. Events are the 100,008,511 the
run promoted.

| Step | Seconds | Cluster $ | Athena $ | Total $ | $ per M events |
|---|---|---|---|---|---|
| InvokeIngestion | 4.2 | 0.0016 | 0 | 0.0016 | 0.00002 |
| RunTransform | 511.6 | 0.1961 | 0 | 0.1961 | 0.0020 |
| RunDbt | 167.9 | 0.0644 | 0.0806 | 0.1449 | 0.0014 |
| RunServingQuery | 58.3 | 0.0224 | 0.0007 | 0.0231 | 0.0002 |
| **State machine** | 742 | 0.2845 | 0.0813 | **0.3657** | **0.0037** |
| Data-quality suite (outside the run) | 28.8 | 0.0110 | 0.4927 | 0.5037 | 0.0050 |
| Generator (outside the run) | 1,325 | 0.5080 | 0 | 0.5080 | 0.0051 |
| **Whole exercise (day total)** | 3,773 cluster | | | **1.78** | **0.0178** |

- The orchestrated run costs 0.37 cents per million events. The whole
  exercise costs 1.8 cents, because the generator (22 min of cluster time)
  and the data-quality scan each cost more than the run itself. Neither is
  pipeline cost in production; both are cost of the test harness. The rest
  of the day (about $0.40) is cluster time for apply, waits and destroy.
- The clean 10M run cost $0.0112 per million events for the whole run
  (`exercise-20261009T074853Z`). The 100M run is three times cheaper per
  event: the cluster-hour cost is close to fixed and the events per hour
  grew more than five times.
- RunTransform is 54% of the run's cost and RunDbt 40%; Athena bytes
  (15.8 GB scanned, 33 queries) are 56% of RunDbt.
- **Data-quality Athena is the posted remainder:** the day's Athena
  ($0.574) minus the run's own queries ($0.081). Computed from scanned
  bytes at $5 per 10^12 bytes it would be $0.53, about 7% higher. That gap
  is close to the TB/TiB ratio (10%), so Athena may bill per 2^40 bytes;
  not verified. The collector's per-state Athena figures use 10^12.
- **Unexplained:** Cost Explorer shows 0.875 EKS cluster-hours, but the
  cluster was up 3,773 s (1.05 h). If 1.05 h is the right count, the true
  rate is about 17% lower. The day total is the posted number and does not
  change.
- The three 2026-10-12 exercises, re-priced: $0.21 (the first Spot-layout
  run, almost no events), $0.13 (9M load test) and $0.14 (Spot
  interruption test), at a day-average rate.

### SLOs under load

[docs/slo.md](slo.md) targets against this run (a single run, so a
spot-check, not a budget statement):

| # | Objective | Result at 100M |
|---|---|---|
| 1 | Pipeline success | SUCCEEDED, no retries, no failed states |
| 2 | Gold freshness (< 24 h) | Met: gold was written by RunDbt during the run |
| 3 | Run latency (< 30 min) | **Met: 742 s (12.4 min), 41% of the limit.** The 45 min alarm would fire at 3.6 times this |
| 4 | Serving query (< 30 s) | **Met: 3.2 s of Athena engine time** (0.1 s queued; back-filled 2026-10-15). The state took 58.3 s, almost all of it the ~55 s polling floor |
| 5 | Data quality (hard gate) | dbt build passed; the 26-check suite passed with one known warning |
| 6 | Observer freshness | Not load-related; not measured here |

Latency at 100M has headroom of 2.4 times. Objective 4 is judged on the
query's own engine time, which the collector records since 2026-10-15
(`engine_seconds`, back-filled into every record): 0.7–5.0 s in every
run from 40k to 138M silver events, so the serving query has not grown
near its limit.

### 8.10: the recorded 100M take

The live 100M take for the demo video ran on 2026-11-08 as execution
`demo-100m-20261108T135119Z` (run record:
`observability/scale/runs/demo-100m-20261108T135119Z.json`). Command, from
[docs/demo-recording.md](demo-recording.md): `make exercise ARGS="--yes
--generate 100000000 --generator-executors 8 --executor-nodes 2 --name
demo-100m"`.

From the run record:

| Measure | Value |
|---|---|
| Result | SUCCEEDED, 859.1 s in Step Functions |
| New events | 100,001,897 (116,409 events/s over the run) |
| States | InvokeIngestion 1.1 s, RunTransform 618.3 s, RunDbt 178.3 s, RunServingQuery 61.3 s |
| Silver after | 249,121,312 events, 81,745,183 transactions |
| Data quality | Passed: 26 checks, 0 errors, 1 warning (`token_digit_runs`, legacy hex tokens) |
| Bronze to silver | 249,121,312 = 249,121,312 |
| Suite scan | 153.1 GB in 34.0 s |
| Generator | 8 partitions, 1,180.8 s write, 84,687 events/s |
| Prometheus peak | 9,424 active series |

Whole-exercise timings come from the exercise log. That log is not
committed, so these figures have no committed source other than this page:

| Step | Time |
|---|---|
| Start | 13:51:19Z |
| `terraform apply` | 790 s |
| Generator | 1,264 s |
| Execution (harness clock) | 870 s, against 859.1 s in Step Functions |
| `terraform destroy` | 807 s |
| Cluster up in total | 3,906 s |
| End | 14:56:46Z, 65 min after the start |

After the destroy the account held EKS 0, NAT 0, EIP 0 and running
instances 0.

Dashboard readings (estimates, read from dashboards 1 and 2, replayed from
the run's recorded metrics on 2026-11-09):

- Dashboard 1 · Run Overview at Finished: cost estimate $2.20 (servers $1.25
  plus Athena $0.95), 65 min since start, 26 checks passed with 0 errors and
  1 warning, 50.9 GB read.
- Dashboard 2 · Run Health: Spot executor nodes scaled from 2 to 4 during
  RunTransform (16 executors).

The $2.20 is the dashboard's estimate, not a billed figure. The billed
figure, from `collect_run_metrics.py --execution
demo-100m-20261108T135119Z --cost-only` on 2026-11-12:

- Day 2026-11-08: $3.35 in us-east-1 (Cost Explorer, still marked
  estimated until the month closes), 1.341 EKS cluster-hours, $1.5666 per
  cluster-hour without Athena.
- Run cost $0.5176, or **$0.0052 per million events**. The 8.9 run was
  $0.0037 per million events.
- The day also holds the 1M check run (`rehearsal-1m-20261108T060517Z`,
  $0.2562), so each run gets a share of the day's rate by its own cluster
  time.
- The 1.341 cluster-hours did not change between 2026-11-09 and
  2026-11-12, so the figure is final. It is about 21% below the
  observed up time, which matches the known EKS under-read (17-29%,
  "What was not isolated" in the 8.10 results).
- The 10M rehearsal (`rehearsal-20261107T081206Z`, 2026-11-07) cost
  $0.2669, or $0.0267 per million events.

## Data-quality suite

Added in 8.4. [`observability/scale/data_quality.py`](../observability/scale/data_quality.py)
runs one Athena query per check, all at once, as `cerberus-transform`. Each
returns a violation count (0 = pass). `error` checks fail the suite and
`warn` checks are reported but accepted. A check that can't run (a missing
table, a permission gap) counts as a failure, never as a pass. The
collector runs the suite on every run and stores the result in the
record's `data_quality` field; it exits with code 3 when the suite fails,
and `make exercise` reports that separately from a collector error.

It complements the dbt tests in `transform/dbt/models/marts/schema.yml`,
which already test gold itself (unique, not null, accepted values, foreign
keys). The suite covers what no single dbt model can see:

| Group | Checks |
|---|---|
| Bronze → silver | `bronze_to_silver_count`, `bronze_to_silver_keys` (full outer join on `(transaction_id, event_type)`) |
| Silver → gold | `silver_to_gold_transactions`, `gold_status_matches_lifecycle` |
| Silver rules (ADR 0003) | `silver_duplicate_keys`, `lifecycle_created_authorized`, `lifecycle_one_terminal`, `lifecycle_refunds`, `lifecycle_order`, `silver_key_nulls`, `amount_range_and_stability`, `roster`, `masking`, `token_format` |
| Incremental silver (8.5) | `silver_caught_up`: no bronze object (`"$file_modified_time"`) is newer than the watermark in silver's Iceberg snapshots. It replaced `silver_partition_placement`, which checked the `dt` column that hidden partitioning removed |
| Accepted risk (`warn`) | `token_digit_runs`: 97 legacy hex tokens from before #50 hold a 13+ digit run. Bronze is append-only, so they stay |
| `payments_bulk/` (ADR 0018) | `bulk_duplicate_keys`; `bulk_run_counts` compares one generator run's per-`dt` counts in bronze with its own `[generate]` manifest (`--generator-log`) |

Bronze is read through two Glue tables added in 8.4, both unpartitioned:
Athena reads every object under the location, and the checks take `dt`
and `run_id` from `"$path"`, so nothing has to be registered after a run.
`bronze_payments_raw` reads each Lambda file as one text line (each is a
single-line JSON array) and the checks unpack it with `json_parse`;
`bronze_payments_bulk` reads the generator's JSON Lines. Neither is in
`cerberus-serving`'s catalog grant.

**Scope since 8.5:** silver is an incremental Iceberg table built from both
bronze prefixes, so the bronze → silver checks reconcile `payments/` and
`payments_bulk/` together (`SILVER_SOURCES`). Before the first Iceberg run,
the checks that read silver's snapshots fail, as a missing table should.

**Cost:** about 14 MB scanned for the silver and gold checks at today's
volume. The two bulk checks each scan the whole bulk JSON (433 MB at 1M
events; about 45 GB at 100M, so about $0.45 per suite run at $5/TB). That
is the one part of the suite whose cost grows with the ladder; a Parquet
copy or an Iceberg table (8.5) is the fix if it starts to matter.

**Tested on 2026-10-07:** all 14 silver/gold checks passed on live data
with the one expected warning, and a duplicated event injected into the
queries' input was caught by `silver_duplicate_keys` and
`lifecycle_created_authorized`, as it should be.

## Running the collector

Collect every run, pass or fail. The SLO 1 figures come from these records
(see [slo.md](slo.md)), so a missing failed run hides a failure.

After a run, before the next one (the S3 sizes and the silver count are a
snapshot):

```bash
uv run --no-project --with boto3 python observability/scale/collect_run_metrics.py \
    --execution <execution-name> [--generator-run-id <run_id>] [--events-processed N]
```

The next day, once Cost Explorer has posted, add the cost to the same
record. `--cost-only` touches only the `cost` section, so the run-time
snapshot stays as collected (one Cost Explorer request, $0.01):

```bash
uv run --no-project --with boto3 python observability/scale/collect_run_metrics.py \
    --execution <execution-name> --cost-only
```
