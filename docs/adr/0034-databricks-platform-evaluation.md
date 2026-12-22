# 34. Where the Databricks platform earns its place: a scored Free Edition evaluation

Date: 2026-12-02

## Status

Proposed (2026-12-02). The owner decides acceptance. This ADR amends
[ADR 0028](0028-databricks-free-edition.md) (Decisions 1, 2 and 8) and
[ADR 0031](0031-fde-engagement-program.md) (Decisions 4 and 7) by name and in part.
Those amendments apply only when this ADR is Accepted, and the "Amended by"
lines are added to ADR 0028 and ADR 0031 at that time (see Consequences). It
keeps the stance of [ADR 0027](0027-public-showcase.md): Databricks is a
partner engine, shown side by side and never ranked. The facts, the options and
the build steps are in
[the plan](../plans/2026-12-02-databricks-platform-evaluation.md). ADR 0033
(Proposed, PR #241) is not linked here because its file is not on main.

## Context

On 2026-12-02 the owner asked which Databricks Free Edition capabilities should
be tested next to Cerberus, with what evidence, and which parked Phase 11 steps
come back. ADR 0031 Decision 4 parks 11.2b onward, and Decision 6 sends any
un-parking that changes an Accepted ADR through `/decision`.

Facts this ADR relies on. V is verified, U is unverified.

- (V) ADR 0028 Decision 8 splits 11.2 into 11.2a to 11.2e. 11.2a is built
  (`make showcase-snapshot`). Free Edition holds only the sanitised showcase
  JSON. Decisions 2 to 5 set the labels, the credential rule, owner-run deploys
  and rebuild from git.
- (V) ADR 0031 Decision 4 parks "11.2b onward" and Phase 15. Phase 11 returns "if
  an engagement needs a partner engine". Decision 2 requires new work to be
  FDE-relevant and Canada-relevant and to show AI or cloud skill.
- (V) E1-Core starts about 2026-12-07 and targets 2026-12-20. It needs at least 7
  owner-only sessions, and it does not use Databricks
  ([E1 plan](../plans/2026-11-27-fde-engagements.md), section 7).
- (V) `agents/agent_eval` is a replay-review harness. Its cases are run records
  with rule labels. It is not a question-and-answer harness. The "ask" panel
  does not exist.
- (V) `observability/scale/data_quality.py` runs SQL on Athena: 13 `CHECKS` and
  2 `FULL_CHECKS` are static, and the ledger and new-run checks are built at run
  time. The ledger checks are S3-specific. A total of 26 checks is (U), because
  the run-time checks were not counted.
- (V) [docs/lineage.md](../lineage.md): OpenLineage gives dataset and column
  lineage for the Spark and dbt steps, and a dbt docs site covers
  `payments_events` to `fct_transactions`.
- (V) The [Free Edition limitations
  page](https://docs.databricks.com/aws/en/getting-started/free-edition-limitations)
  (read 2026-12-02): serverless only; one SQL warehouse at 2X-Small; Lakeflow
  Declarative Pipelines "one active pipeline per pipeline type"; at most 5
  concurrent job tasks; one workspace and one metastore; custom compute and
  custom storage locations not supported; inactive accounts may be deleted.
- (U) That page does not mention Genie, AI/BI export, expectations as such, the
  Unity Catalog lineage tab, the `system.access.*` lineage tables, Photon, the
  CLI, bundles or the Terraform provider. A community post lists Genie on Free
  Edition, which is not official. [UC
  lineage](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage.html)
  needs system tables enabled, and Free Edition support is unverified.

Constraints: $20 a month with a forecast of about $17 (a stated forecast, ADR
0031), so about $3 of headroom. Free Edition is $0. No new AWS resource stays up
idle, nothing touches dev-compute, and CI applies only dev-standing. This ADR
changes no Terraform.

Tensions:

- Showing Databricks depth against the rule that it is never ranked.
- The Free Edition limits against the claims a portfolio wants to make.
- Owner time for this work against owner time for E1.

## Decision

Free Edition stays the partner workspace of ADR 0028. This ADR adds a scored,
recorded evaluation on top of it. It does not add a benchmark.

1. **Five rows, in build order, with gates.** Gates S1 to S9 are the spike
   checks in Decision 4.
   1. *Business reader view.* Cerberus: the Grafana run and status dashboards.
      Databricks: AI/BI dashboards on the showcase tables. Evidence: a fixed
      8-task reader sheet (for example "which run failed and why", "cost per
      million events", "SLO budget used"), an owner walkthrough with n=1, each
      task answered yes or no with a click count. PNGs follow the ADR 0028
      Decision 6 gate. Label: "Owner walkthrough, not user research." Gate: S1,
      S3, S4.
   2. *Plain-language questions.* Cerberus: the ask panel, which is not built.
      The row starts as `not compared` with the reason "Cerberus side not built;
      Genie scored alone". When the ask panel ships, the same question set and
      the same scorer run on it, and the verdict becomes `adds`, `equal` or
      `no better`. Databricks: a Genie space. Evidence: about 20 labelled
      questions with the truth computed from the showcase JSON by a git-only
      script. The owner pastes the Genie answers and SQL into a committed
      transcript. Workspace or warehouse IDs in the transcript become
      placeholders (ADR 0028 Decision 5). An offline scorer in CI reports correct
      %, wrong % and refused %. Label: "Free Edition, one author's question
      set." Gate: S5. `agents/agent_eval` is not a question-and-answer harness,
      so this row needs a small new scorer, and today it scores Genie only.
   3. *Data-quality detection.* Cerberus: the check SQL for the silver-to-gold
      pair, run on DuckDB over the fixture in CI at $0 and labelled "check
      logic", not Athena. (U) The Athena check SQL (Trino dialect) runs on DuckDB
      unchanged; any rewritten check is listed in the row. Databricks: Lakeflow expectations in the 11.2d port.
      Evidence: for each injected fault in a truth file, detected yes or no on
      each side. Checks with no equivalent (ledger, S3) are listed "out of
      scope". Label: "Same fixture; detection logic, not engine speed." Gate:
      S6 and the fault fixture PR.
   4. *Lineage.* Cerberus: the OpenLineage graph for `fct_transactions`.
      Databricks: Unity Catalog lineage of the same model in the 11.2d port.
      Evidence: an edge table of the datasets and columns each side captures,
      plus a screenshot or a `system.access.column_lineage` export. The
      screenshot follows the ADR 0028 Decision 6 image gate. Gate: S7 and the
      11.2d PR.
   5. *SQL engine.* Athena against Photon or serverless SQL. The verdict is
      `could not test on Free Edition`, with the reason "no billing data,
      2X-Small, run times are not benchmarks; see 11.5 (parked)". No gate.
2. **Verdict set and public labels.** Every row records one verdict from a
   closed set of five: `adds`, `equal`, `no better`, `not compared` (the
   Cerberus side does not exist yet, so the row records Genie scored alone) and
   `could not test on Free Edition`. No other verdict word is allowed. A verdict
   is never set before its test runs: row 2 starts as `not compared` and changes
   only when the same question set is rerun on the ask panel. CI rejects
   "beats", "faster than", "outperforms", "more powerful" and "better than" in
   the record. The verdict `no better` stays allowed, because it does not
   contain "better than". The owner's phrase that the platform is more capable
   is a hypothesis the evaluation tests, never a claim of this ADR. Each row
   carries its label from Decision 1. Free Edition run times are never
   presented as benchmarks. Only 11.5 is a measured comparison (ADR 0028
   Decision 2, ADR 0027 Decision 7).
3. **Evidence in git, scoring offline in CI.** The source of truth is
   `databricks/evaluation/rows.json`: row, question, both results, a `verdict`
   field, a separate `reason` field, evidence paths, date and label. Evidence files live in
   `databricks/evaluation/<row>/`. The public table is
   `docs/databricks-evaluation.md`, with a sources column. A validator in
   `make verify` accepts only the five verdict words, rejects the banned words
   and checks that each evidence path exists. The owner pastes Databricks output into git, and scoring runs in
   CI on those frozen files. Databricks writes nothing back, and no Databricks
   credential exists in CI (ADR 0028 Decisions 3 and 4). Public pages show only
   this record, and Phase 15 stays parked.
4. **Owner spike first.** A 90-minute, $0 owner session runs in a gap between E1
   sessions. It checks S1 to S9 and commits `docs/databricks/free-edition-spike.md`
   with each check marked yes, no or partial.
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
   - S7: the lineage tab, or `system.access.table_lineage` and `column_lineage`,
     readable. Blocks row 4.
   - S8: invite a second user. Blocks only the live-invite path.
   - S9: read the Terms of Use on portfolio use. Blocks the public labels.

   A check that fails turns its row into "could not test on Free Edition". The
   row stays in the record with the reason. No claim is made for it.
5. **What stays parked.** 11.2e, 11.3 to 11.7 and Phase 15 stay parked. They
   return with a later engagement need or a trial decision.
6. **$0 AWS spend and no new credential.** This work adds no AWS resource, no
   IAM role and no Terraform. No Databricks credential is placed in CI or on a
   public host.
7. **Order after E1-Core.** The spike runs early. The six build PRs (steps 2 to 7
   of the plan) start after E1-Core is published (about 2026-12-20): the 11.2b
   workspace files, the 11.2f scaffold, row 1, row 2, the fault fixture, and rows
   3 and 4. The seventh PR, the spike record, runs early. 11.2b to 11.2d and
   11.2f therefore run after E1-Core, and 11.2 is ticked when 11.2a-d and 11.2f
   are done (all five rows filled).
8. **Owner exception to the selection rule.** ADR 0031 Decision 2 asks for
   FDE and Canada relevance and AI or cloud skill. This work meets FDE (a partner
   platform at a customer, with handoff to their workspace) and AI (a scored
   Genie evaluation) directly. It meets the Canada test only through the
   owner's direction of 2026-12-02. This is recorded as an owner exception dated
   2026-12-02, and the work claims no more than that.

**Amendments applied at acceptance.**

- ADR 0028 Decision 1: Free Edition also holds one committed synthetic fault
  fixture and one Lakeflow pipeline.
- ADR 0028 Decision 2: adds the verdict set and its labels.
- ADR 0028 Decision 8: 11.2c adds a Genie score, 11.2d adds rows 3 and 4, and a
  new 11.2f adds the evaluation record. Ordering: Decision 8 says "Steps
  11.2a-c run right after Phase 10, ahead of 14.2-14.4". Now 11.2a stays there
  (built), and 11.2b-d and 11.2f run after E1-Core is published (Decision 7
  here). Tick rule: Phases.md says "11.2 is ticked when 11.2a-d are done". It
  becomes "when 11.2a-d and 11.2f are done (all five rows filled); 11.2e is
  optional".
- ADR 0031 Decision 4: 11.2b, 11.2c, 11.2d and 11.2f move from Parked to
  Continue, after E1-Core is published.
- ADR 0031 Decision 7, eval line: for this work, the row 2 metric is correct %,
  wrong % and refused %. The bar is written in `rows.json` before the Genie run,
  and a miss is published.

**Options considered.**

- **A. A scored evaluation on Free Edition data from git.** Chosen. $0 idle and
  $0 per use, about 7 small PRs and about 4 owner sessions. It gives up any
  number about Databricks at scale or cost.
- **B. A plus 11.2e (Free Edition reads Cerberus gold).** Rejected for now. It
  needs a new IAM role trusted by a Databricks-owned account (S tier, an Opus
  security review, and a first apply that is an owner session). The gain only
  shows that it connects.
- **C. Showcase only (11.2b and 11.2c, no scored rows).** Rejected. It is the
  cheapest, but it fails the owner's ask: no result is recorded per claim.
- **D. Un-park 11.3 to 11.5 (the trial) now.** Rejected for now. It is the only
  cost evidence, but it competes with E1 for the $3 headroom (trial cost
  unverified) and for owner sessions, and it starts a 14-day clock during E1.

## Consequences

**Good**

- Each Databricks claim has a recorded result with its evidence.
- Genie gets a real evaluation instead of a screenshot.
- A handoff story for FDE: a partner platform tested at a customer's workspace.
- $0 AWS spend, so the $3 headroom stays with E1.

**Given up**

- No cost or performance claim about Databricks. Row 5 is recorded as `could
  not test on Free Edition`.
- The reader view is n=1.
- The question set is small and written by one author.

**Owners and triggers**

| Decision | Phases.md step | Owner | Trigger |
| --- | --- | --- | --- |
| D1 rows | 11.2c, 11.2d, 11.2f | Executor PRs, owner runs on Free Edition | Each row's gate passes |
| D2 and D3 | 11.2f and the validator in `make verify` | Executor PR | The 11.2f scaffold PR |
| D4 spike | Before acceptance | Owner | A gap between E1 sessions, before acceptance |
| D5 parked | 11.2e, 11.3 to 11.7, Phase 15 | Owner | The next engagement Well-Architected pass, or trial approval |
| D6 | Every 11.2x PR | Reviewer | Each 11.2x PR review |
| D7 | 11.2b to 11.2d, 11.2f | Owner | E1-Core published |
| D8 | Not a build step | Owner | Recorded at acceptance in `docs/adr-status.md`; checked again at the E1 Well-Architected pass |

**Risks**

- A Free Edition quota stop or account deletion. Mitigated by rebuild from git
  (ADR 0028 Decision 5).
- Author bias in the question set. Mitigated by the label and by computing the
  truth from the JSON with a script.
- Capabilities on the unverified list may not exist on Free Edition. Mitigated
  by Decision 4: a failed check becomes a "could not test" row.
- Owner time. Mitigated by Decision 7: the build starts after E1-Core.

**Revisit if**

- The ask panel ships: rerun row 2 with the same set and scorer.
- A trial is approved: row 5 can then become a measured comparison under 11.5.
- 11.2e is needed.

**At acceptance, add these lines.** They are not added now, so ADR 0028 and ADR
0031 stay unchanged while this ADR is Proposed.

- In the Status of ADR 0028: "Amended by [ADR 0034](0034-databricks-platform-evaluation.md)
  (Decisions 1, 2 and 8)."
- In the Status of ADR 0031: "Amended by [ADR 0034](0034-databricks-platform-evaluation.md)
  (Decisions 4 and 7: 11.2b, 11.2c, 11.2d and 11.2f move from Parked to
  Continue after E1-Core is published)."
- In `Phases.md` Phase 11:
  - Replace the Proposed ADR 0034 note with an Accepted note.
  - Delete the ADR 0031 parked note for 11.2b-11.2d and 11.2f. Keep it for
    11.2e and 11.3-11.7.
  - Rewrite the italic "Steps 11.2a-c ..." note to say that 11.2b-d and 11.2f
    run after E1-Core is published, that 11.2 is ticked when 11.2a-d and 11.2f
    are done, and that 11.2e is optional.
  - Add "Genie score" to the 11.2c line and "rows 3 and 4" to the 11.2d line.

**Acceptance evidence** (the pattern of [adr-status.md](../adr-status.md); the
owner takes status only):

- A Sonnet review returns APPROVE.
- `make verify` is green.
- `docs/databricks/free-edition-spike.md` is committed, with S1 to S9 each marked
  yes, no or partial.
- Every "no" is reflected as a "could not test" row in this ADR before
  acceptance.

## Well-Architected

- Cost: $0. No AWS spend, and Free Edition is free.
- Security: no credential, and synthetic and sanitised data only.
- Operational Excellence: everything is rebuilt from git, and CI validates the
  record.
- Reliability: no SLA is claimed for Free Edition.
- Performance: not claimed.
- Sustainability: nothing stays up idle.
