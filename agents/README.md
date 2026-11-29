# agents

The read-only tools of the AI operations agents (ADR 0025, plan
`docs/plans/2026-11-21-agent-review-core.md`).

- `review.py`, `evidence.py`, `baselines.py`: the model-free review core (14.2a).
- `registry.py`, `tools.py`: the tool registry (14.2b).
- `mcp_server.py`: a local stdio MCP server over that registry (14.2c).
- `agent_eval/`: the offline replay harness that scores the reviewer (14.3a): cases, scorer, answerers.

## The server

A newline-delimited JSON-RPC 2.0 server over stdin and stdout. Stdlib only, no
network, no write. Tools take named input only. A refused call is a normal tool
result with `isError` true. Errors have fixed text and never echo the request.
One input line is at most 64 KiB.

The nine tools: `status`, `runs`, `run`, `cost`, `dq`, `slo`, `review`,
`queries_list`, `query`.

It is offline by default. It reads the committed run records in
`observability/scale/runs` (change it with `--runs-dir`). `status` and `run`
show their AWS sections as "unavailable", and `query` answers "unavailable"
because no reader is wired. `--aws` is not available yet (IAM step): the flag
exits 2.

Run it by hand: `make mcp`. It waits silently on stdin for JSON lines. The
server stops answering tools after 100 calls per process (`CALL_BUDGET`, a
deliberate cap for a local review session), so the client must restart it.

## Register it in Claude Code

From the repo root:

```
claude mcp add cerberus-review -e PYTHONPATH=agents:console -- uv run --no-project --python 3.12 python -m cerberus_agents.mcp_server
```

The paths in `PYTHONPATH` are repo-relative, so the client must start the
command with the repo root as its working directory. The `claude mcp add` syntax
was checked against `claude mcp add --help`. A live session with the client was
not run (unverified), and the protocol version string is unverified against it.

## The replay harness

Run it with `PYTHONPATH=agents:console python -m agent_eval` from the repo root (`--json` for
JSON). It replays 17 labelled cases (6 incidents, 4 clean runs, 7 synthetic edges) with no
model and no AWS. Exit code 0 means the ADR 0025 bar is met, 1 means it is not, 2 means a case
file or an answer is malformed.

The incident score is three separate counts, not one number:

- detected: a real fault found and named;
- symptom only: the symptom was found, the cause is not in the record;
- correct negative: nothing to find, and the review claimed nothing.

A known gap (the record cannot show the incident) is in none of the three. On the real set the
counts are 1, 3 and 1, with 1 gap. The ADR bar adds the first three (5 of 6). Read the split,
not the sum.

The scorer fails closed. It raises an error and exits 2 on a malformed answer, a missing or
extra key, an unknown or duplicate case id, empty or non-string text, or a non-finite or
out-of-range number. An error is never a pass.

### Circularity: what a high score means

The replay labels come from the same rules and past incidents that the reviewer's own checks
were written from. A high score therefore shows regression safety: the rules still behave as
tuned. It does not show independent accuracy, and it is not a recall estimate.

It becomes independent only with cases from future runs, labelled by a person before the
reviewer sees them. Until those exist, do not quote the score as accuracy.

## Threshold sweep

`PYTHONPATH=agents:console python -m agent_eval.sweep` re-runs the replay with other
threshold values and shows which setting gives a different split. It moves one constant of
`cerberus_agents/baselines.py` at a time: `STEP_SLOW_FACTOR` (1.25, 1.5, 2, 3),
`COST_OUTLIER_FACTOR` (1.5, 2, 3) and `ATHENA_QUEUE_LIMIT_SECONDS` (30, 60, 120, 200). The
override is in memory only; `baselines.py` is never written and the values are restored after
the run, also after an error. It is offline: no model, no AWS.

`--write` writes the two sweep report files (`sweep-report.md` and `sweep-report.json`) in the
`docs/eval` folder. The report is sorted, with no clock and no path, so a fresh run gives the
same bytes (a test checks it). Drift against the committed defaults only prints a warning;
the exit code stays 0. Exit code 2 means a bad case file or grid (fail closed).

Circularity: the labels come from the incidents the thresholds were tuned on. A setting that
matches the defaults shows the defaults still fit those incidents. It does not show that the
defaults are right for future runs. The queue limit has one real point above it (230.5 s), so
the sweep cannot tune it with confidence.

## Known limit

Output text is allowlisted by shape, not by meaning. A short token that fits an
allowed shape (an execution name, a known check name) can still carry words.
This is accepted: the tools are read-only and take named input, and a human
approves each action. 14.4 builds the model loop and the validator on top.
