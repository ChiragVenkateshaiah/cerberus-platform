# Plan: ADR 0034, a scored Databricks Free Edition evaluation

Date: 2026-12-02. Planner: `/decision`. Result:
[ADR 0034](../adr/0034-databricks-platform-evaluation.md) (Proposed). Parent
plans: [Databricks Free Edition showcase](2026-11-20-databricks-free-edition-showcase.md)
and [FDE engagements](2026-11-27-fde-engagements.md).

## Question

Which Databricks Free Edition capabilities should be tested next to Cerberus,
with what evidence? Which parked Phase 11 steps come back, and when?

The owner asked on 2026-12-02. [ADR 0031](../adr/0031-fde-engagement-program.md)
Decision 4 parks 11.2b onward. Decision 6 says that un-parking that changes an
Accepted ADR goes through `/decision`. ADR number 0034 is the next free number:
0032 is reserved for E1 (no file yet), and ADR 0033 (Proposed, PR #241) is not
on main.

## Facts

Marks: V is verified, U is unverified.

- (V) [ADR 0028](../adr/0028-databricks-free-edition.md) Decision 8 splits 11.2
  into 11.2a to 11.2e. 11.2a is built (`make showcase-snapshot`). Free Edition
  holds only sanitised showcase JSON. Decisions 2 to 5 set the labels, the
  credential rule, owner-run deploys and rebuild from git.
- (V) ADR 0031 Decision 4 parks "11.2b onward" and Phase 15. Phase 11 returns
  "if an engagement needs a partner engine". Decision 2: new work must be
  FDE-relevant and Canada-relevant and show AI or cloud skill.
- (V) E1-Core starts about 2026-12-07 and targets 2026-12-20. It needs at least
  7 owner-only sessions (`docs/plans/2026-11-27-fde-engagements.md`, section 7).
  The E1 plan does not use Databricks.
- (V) `agents/agent_eval` is a replay-review harness. Its cases are run records
  with rule labels (`cases.py`). It is not a question-and-answer harness. The
  "ask" panel does not exist: there is no match in `docs/plan.md`, `Phases.md`
  or `docs/adr`.
- (V) `observability/scale/data_quality.py` runs SQL on Athena. It has 13
  `CHECKS` and 2 `FULL_CHECKS` as static lists. The ledger and new-run checks are
  built at run time. The ledger checks are S3-specific. The total of 26 is U,
  because the run-time checks were not counted.
- (V) [docs/lineage.md](../lineage.md): OpenLineage gives dataset and column
  lineage for the Spark and dbt steps. A dbt docs site covers
  `payments_events` to `fct_transactions`.
- (V) The [Free Edition limitations
  page](https://docs.databricks.com/aws/en/getting-started/free-edition-limitations)
  (read 2026-12-02): serverless only; one SQL warehouse at 2X-Small; Lakeflow
  Declarative Pipelines "one active pipeline per pipeline type"; at most 5
  concurrent job tasks; one workspace and one metastore; custom compute and
  custom storage locations not supported; inactive accounts may be deleted.
- (U) Not on that page: Genie, AI/BI export, expectations as such, the Unity
  Catalog lineage tab and `system.access.*` lineage tables, Photon, the CLI,
  bundles and the Terraform provider. A community post lists Genie on Free
  Edition (not official). [UC
  lineage](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage.html)
  needs system tables enabled. Free Edition support is U.

## Constraints

- $20 a month, forecast about $17 (a stated forecast, ADR 0031), so about $3 of
  headroom. Free Edition is $0.
- No new AWS resource stays up idle. Nothing touches dev-compute. CI applies
  only dev-standing, and this plan changes no Terraform.
- Fixed rules, not reopened: only 11.5 is a measured comparison (ADR 0028
  Decision 2, ADR 0027 Decision 7); Free Edition run times are never
  benchmarks; every row records a verdict; Databricks writes nothing back; no
  Databricks credential in CI or on a public host (ADR 0028 Decision 3); the
  owner runs all uploads and deploys (Decision 4); everything is rebuildable
  from git (Decision 5); Free Edition is non-commercial with no SLA.
- Positioning: complement, never compete. No "beats" wording.

## Options

- **A. A scored evaluation on Free Edition data from git** (11.2b to 11.2d plus
  an evaluation record). Five rows, each with a fixed verdict. Input is the
  showcase JSON plus one committed faulted fixture. $0 idle and $0 per use.
  About 7 small PRs and about 4 owner sessions. It gives up any number about
  Databricks at scale or cost.
- **B. A plus 11.2e** (Free Edition reads Cerberus gold). Rows 3 and 4 could use
  real gold. It needs a new IAM role trusted by a Databricks-owned account (S
  tier, Opus security review, first apply an owner session). The gain only
  shows that it connects. Rejected for now.
- **C. Showcase only** (11.2b and 11.2c dashboards, no scored rows). Cheapest.
  It fails the owner's ask, because no result is recorded per claim.
- **D. Un-park 11.3 to 11.5 (the trial) now.** It is the only cost evidence. It
  competes with E1 for the $3 headroom (trial cost U) and for owner sessions,
  and it starts a 14-day clock during E1. Rejected for now.

## Recommendation

Option A, started after E1-Core is published. The $0 owner spike runs earlier,
in a gap between E1 sessions.

- Why A: a recorded verdict for each capability, at $0, with no new credential.
- Selection rule (ADR 0031 Decision 2): A passes FDE (a partner platform at a
  customer, with handoff to their workspace) and AI (a scored Genie eval). The
  Canada test is met only indirectly. ADR 0034 records the owner's direction of
  2026-12-02 as an owner exception and claims no more.
- Cadence: A starts no E1-blocking work and spends no AWS money, so the $3
  headroom stays with E1.

## Rows, in build order, with gates

Gates S1 to S9 are the spike checks in Build step 1.

1. **Business reader view.** Cerberus: the Grafana run and status dashboards.
   Databricks: AI/BI dashboards on the showcase tables. Evidence: a fixed
   8-task reader sheet (for example "which run failed and why", "cost per
   million events", "SLO budget used"). Owner walkthrough, n=1, each task
   answered yes or no with a click count. PNGs go under the ADR 0028 Decision 6
   gate. Label: "Owner walkthrough, not user research." Gate: S1, S3, S4.
2. **Plain-language questions.** Cerberus: the ask panel, NOT BUILT. It is
   recorded as `not compared` (reason: "Cerberus side not built; Genie scored alone") until it exists. Then the same set and the same scorer run, and the verdict becomes `adds`, `equal` or `no better`. Databricks: a Genie space. Evidence: about 20 labelled
   questions. The truth is computed from the showcase JSON by a git-only script.
   The owner pastes the Genie answers and SQL into a committed transcript. An
   offline scorer in CI reports correct %, wrong % and refused %. Workspace or
   warehouse IDs in the transcript become placeholders (ADR 0028 Decision 5).
   The bar is written in `rows.json` before the Genie run, and a miss is
   published (ADR 0031 Decision 7 eval line). Label: "Free
   Edition, one author's question set." Gate: S5. Note: `agents/agent_eval` is
   not a Q&A harness, so row 2 needs a small new scorer, and today it scores
   Genie only.
3. **Data-quality detection.** Cerberus: the check SQL for the silver-to-gold
   pair, run on DuckDB over the fixture in CI ($0), labelled "check logic", not Athena. (U) The Athena check SQL (Trino
   dialect) runs on DuckDB unchanged; any rewritten check is listed in the row. Databricks: Lakeflow expectations in the 11.2d port. Evidence: for
   each injected fault in a truth file, detected yes or no on each side. Checks
   with no equivalent (ledger, S3) are listed "out of scope". Label: "Same
   fixture; detection logic, not engine speed." Gate: S6, PR 6.
4. **Lineage.** Cerberus: the OpenLineage graph for `fct_transactions`.
   Databricks: UC lineage of the same model in the 11.2d port. Evidence: an edge
   table of the datasets and columns each side captures, plus a screenshot or a
   `system.access.column_lineage` export. The screenshot follows the ADR 0028
   Decision 6 image gate. Gate: S7, PR 7.
5. **SQL engine.** Athena against Photon or serverless SQL. Verdict: `could not test on Free Edition`; reason: "no billing data, 2X-Small, run times are not benchmarks; see 11.5 (parked)". No gate.

## Verdicts and evidence

- Verdict set (five words): `adds`, `equal`, `no better`, `not compared` (the
  Cerberus side does not exist yet, so the row records Genie scored alone) and
  `could not test on Free Edition`. Only these words are allowed as a verdict.
  A verdict is never set before its test runs. CI rejects "beats", "faster than",
  "outperforms", "more powerful" and "better than" in the record. `no better`
  stays allowed. The owner's phrase that the platform is more capable is a
  hypothesis the evaluation tests, never a claim of the ADR.
- Review deviation: `not compared` instead of `adds`, to avoid pre-judging.
- `databricks/evaluation/rows.json` is the source of truth: row, question, both results, a `verdict` field, a separate `reason` field, evidence paths,
  date and label. The validator accepts only the five verdict words.
- `databricks/evaluation/<row>/` holds the evidence files.
- `docs/databricks-evaluation.md` is the public table, with a sources column.
- Public pages show only this record. Phase 15 stays parked.

## ADR outline

ADR 0034, "Where the Databricks platform earns its place: a scored Free Edition
evaluation", Proposed.

Amends, applied at acceptance:

- ADR 0028 Decision 1: Free Edition also holds one committed synthetic fault
  fixture and one Lakeflow pipeline.
- ADR 0028 Decision 2: adds the verdict set and its labels.
- ADR 0028 Decision 8: 11.2c adds a Genie score, 11.2d adds rows 3 and 4, and a
  new 11.2f adds the evaluation record.
- ADR 0031 Decision 4: 11.2b, 11.2c, 11.2d and 11.2f move from Parked to
  Continue, after E1-Core is published.

Each amended ADR gets an "Amended by ADR 0034" line.

Decision sections: 1 the five rows and gates; 2 the verdict set and public
labels; 3 evidence in git, scoring offline in CI; 4 the owner spike first, and
an unverified capability turns its row into "could not test"; 5 what stays
parked (11.2e, 11.3 to 11.7, Phase 15); 6 $0 AWS spend and no new credential;
7 order after E1-Core; 8 the owner exception to the selection rule (Canada test).

## Owner answers 2026-12-02

1. **Timing.** Run the owner spike early (a 90-minute, $0 session in a gap
   between E1 sessions). Build the six PRs (steps 2 to 7) after E1-Core is published (about 2026-12-20). The seventh PR, the spike record, runs early.
2. **Selection rule.** Record an owner exception dated 2026-12-02 for the Canada
   test of ADR 0031 Decision 2. The work meets FDE and AI directly. It meets
   Canada only through the owner's direction, and the record claims no more.
3. **Row 3, Cerberus side.** DuckDB in CI at $0, labelled "check logic", not
   Athena.
4. **What stays parked.** 11.2e, 11.3 to 11.7 and Phase 15 stay parked. Row 5 is
   recorded as verdict `could not test on Free Edition` (reason: no billing data).

## Acceptance evidence

Pattern: [docs/adr-status.md](../adr-status.md). The owner takes status only.

- A Sonnet review returns APPROVE.
- `make verify` is green.
- The spike record `docs/databricks/free-edition-spike.md` is committed, with S1
  to S9 each marked yes, no or partial.
- Every "no" is reflected as a "could not test" row in the ADR before
  acceptance.

At acceptance, add these lines (not before):

- ADR 0028, Status: "Amended by ADR 0034 (`docs/adr/0034-databricks-platform-evaluation.md`)
  (Decisions 1, 2 and 8)."
- ADR 0031, Status: "Amended by ADR 0034 (`docs/adr/0034-databricks-platform-evaluation.md`)
  (Decisions 4 and 7: 11.2b, 11.2c, 11.2d and 11.2f move from Parked to
  Continue after E1-Core is published)."
- ADR 0028 Decision 8 amendment also states the ordering (Decision 8 says "Steps
  11.2a-c run right after Phase 10, ahead of 14.2-14.4"; now 11.2b-d and 11.2f
  run after E1-Core is published) and the tick rule (11.2 is ticked when 11.2a-d
  and 11.2f are done, all five rows filled; 11.2e is optional).
- `Phases.md` Phase 11, exact edits:
  - Replace the Proposed ADR 0034 note with an Accepted note.
  - Delete the ADR 0031 parked note for 11.2b-11.2d and 11.2f. Keep it for
    11.2e and 11.3-11.7.
  - Rewrite the italic "Steps 11.2a-c ..." note: 11.2b-d and 11.2f run after
    E1-Core is published, 11.2 is ticked when 11.2a-d and 11.2f are done, and
    11.2e is optional.
  - Add "Genie score" to the 11.2c line and "rows 3 and 4" to the 11.2d line.

## Build steps

Each step is one small PR.

0. This PR: the plan, ADR 0034 (Proposed) and the Phase 11 note.
1. Owner spike (about 90 minutes, $0), then a PR with the record:
   - S1: sign in and note the region.
   - S2: CLI OAuth U2M and a bundle deploy. Blocks only "as code"; UI import is
     the fallback.
   - S3: volume upload and a Delta table with a fixed schema. Blocks everything.
   - S4: AI/BI dashboard file export and PNG export. Blocks the row 1 public
     images.
   - S5: a Genie space, one answer, the SQL shown, any quota message. Blocks
     row 2.
   - S6: a Lakeflow pipeline with one expectation and its event-log metrics.
     Blocks row 3.
   - S7: the lineage tab, or `system.access.table_lineage` and
     `column_lineage`, readable. Blocks row 4.
   - S8: invite a second user. Blocks only the live-invite path.
   - S9: read the Terms of Use on portfolio use. Blocks the public labels.
2. 11.2b `databricks/showcase/`: load notebook, fixed schemas, dashboard files
   with placeholders and the Genie instructions. The owner pastes table row
   counts equal to the JSON counts.
3. 11.2f scaffold: `rows.json` and its schema, a validator in `make verify` (the
   verdict set, the banned words and that each evidence path exists),
   `docs/databricks-evaluation.md`, and row 5 recorded.
4. Row 1 (11.2c): reader sheet, dashboards, PNGs under the Decision 6 gate.
5. Row 2 (11.2c): question set, truth script, transcript format and the offline
   scorer (runs in CI on a frozen transcript).
6. Fault fixture: a seeded `generate_payments.py` batch, the injected faults, a
   truth file and the Cerberus checks on DuckDB (CI shows each fault detected or
   listed).
7. Rows 3 and 4 (11.2d): the Lakeflow port of `payments_events` to
   `fct_transactions` with expectations. The owner runs it and records the
   expectation results and the lineage export. 11.2 is ticked when the rows are
   filled.

## Not verified by the planner

Genie, expectations, UC lineage and system tables, Photon, the CLI, bundles and
the Terraform provider on Free Edition. The "26 checks" count (13 + 2 static
counted).
