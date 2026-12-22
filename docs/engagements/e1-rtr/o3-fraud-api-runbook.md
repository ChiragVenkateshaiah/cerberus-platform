# O3 runbook: rules fraud API, apply, k6 latency, teardown

Task 18.7 PR2. Plan: [2026-12-05-18-7-fraud-api-k6.md](../../plans/2026-12-05-18-7-fraud-api-k6.md).
Design: [ADR 0032](../../adr/0032-e1-rtr-participant-readiness.md) Decision 7. The owner
runs every step below. Nothing here is run by CI, by `make verify` or by an agent.
(U) marks a fact that is not verified.

Target: server p99 under 50 ms on warm requests (the API Gateway `integrationLatency`,
status 200, no cold start in the window). Cold start and client p99 are reported, not
targeted. The API is the rules scorer r1. It is not the Decision 8 baseline.

## What the tests measure

| Number | Source | Target |
|---|---|---|
| Warm server p99 | API access log, `integrationLatency`, status 200, warm window | under 50 ms |
| Cold start count and Init p99 | Lambda `REPORT` lines with `Init Duration` | 20 or more lines, reported |
| Client p50, p95, p99 | k6 summary (includes the network from the laptop) | reported |
| Request and failure counts | k6 summary | failure rate under 1 percent |

`integrationLatency` is the time API Gateway waits for the Lambda. It includes about
10 to 25 ms of gateway overhead (U). `responseLatency` is not used.

## Steps

### a. Preconditions

- The sealed snapshot exists at `~/.cerberus/e1-snapshot/snapshot.json.gz`, built by
  `transform/rtr/fraud_api/build_snapshot.py`. It is never committed.
- `k6`, `jq`, `aws` (CLI v2) and `terraform` are on the PATH. `curl` is 7.75 or newer
  for `--aws-sigv4` (U).
- `export AWS_PROFILE=cerberus-admin`, and `aws sts get-caller-identity` answers.
- The four variables of the customer root are exported: `TF_VAR_alert_email`,
  `TF_VAR_inference_profile_id`, `TF_VAR_bedrock_source_region`, `TF_VAR_routed_regions`
  (see `terraform/envs/customer-kelvora/README.md`).
- The bronze data is not needed for this runbook. The API reads only the snapshot.
- Run `make verify` and `make fraud-k6-test` on the branch first. Both must pass.

### b. Package, plan, apply

```
make fraud-package                 # OFFLINE: copies handler.py, rules.py, the snapshot
make customer-plan                 # READ-ONLY: init, plan, plan check
make customer-apply                # AWS WRITE: applies the saved, checked plan
terraform -chdir=terraform/envs/customer-kelvora output -raw fraud_api_endpoint
```

The plan and the apply fail without `.build/package/`. Put the printed URL in a shell
variable and do not paste it in a file or a report:

```
export API_URL="$(terraform -chdir=terraform/envs/customer-kelvora output -raw fraud_api_endpoint)"
```

The URL holds the API id. It is not a secret, but keep it out of the committed files.
The apply creates the function with memory 128 MB and `COLD_NONCE=0`.

### c. Smoke test: signed 200, unsigned 403

```
python3 launch/fraud_payloads.py --count 1 --seed 1 --out /tmp/o3-one.json
jq -c '.[0]' /tmp/o3-one.json > /tmp/o3-body.json
eval "$(aws configure export-credentials --format env)"
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API_URL/score" \
  -H 'content-type: application/json' --data @/tmp/o3-body.json
curl -s -w '\n%{http_code}\n' -X POST "$API_URL/score" \
  --aws-sigv4 "aws:amz:ca-central-1:execute-api" --user "$AWS_ACCESS_KEY_ID:$AWS_SECRET_ACCESS_KEY" \
  -H "x-amz-security-token: $AWS_SESSION_TOKEN" \
  -H 'content-type: application/json' --data @/tmp/o3-body.json
```

Expected: the first call prints `403` (no signature). The second prints a JSON body with
`end_to_end_id`, `score`, `decision`, `reasons`, `rules_version`, `snapshot_id`, then
`200`. Do not run `curl` with `-v`: it prints the signature headers. The key is on the
`curl` command line for the length of the call, so another user of the laptop could read
it with `ps` (U: acceptable on a single-user laptop). If the second call is not 200,
stop and read the Lambda log group with `aws logs filter-log-events` (do not paste ids).
Delete `/tmp/o3-one.json` and `/tmp/o3-body.json` afterwards.

### d. Warm run

```
date +%s%3N                         # write down T0 (epoch ms) just before the run
CONFIRM=yes make fraud-k6-warm      # AWS CALLS: 60 s warm-up, then 5 min at 50 a second
date +%s%3N                         # write down T1
```

`make fraud-k6-warm` prints the k6 summary: `requests`, `failures`,
`dropped_iterations`, `client_p50_ms`, `client_p95_ms`, `client_p99_ms` for the measure
phase only. Keep this JSON. About 15000 measure requests are expected (50 a second for
300 s). A rate of 50 is under the stage throttle of 100, burst 200. If `failures` is not
0 or `dropped_iterations` is not 0, note it in the report: do not rerun to hide it.

### e. Collect the logs and compute the server p99

Set the window from T0: the measure phase starts about 60 s after T0 plus the k6 setup
time (U). Use `WINDOW_START = T0 + 65000` and `WINDOW_END = T1`.

```
S=$((T0 - 60000)); E=$((T1 + 60000))     # a wide fetch; the window below narrows it
aws logs filter-log-events --region ca-central-1 \
  --log-group-name /aws/lambda/cerberus-kelvora-fraud-api-access \
  --start-time "$S" --end-time "$E" --output json \
  | jq -c '.events[] | (.message | fromjson) + {timestamp: .timestamp}' > /tmp/o3-access.jsonl
aws logs filter-log-events --region ca-central-1 \
  --log-group-name /aws/lambda/cerberus-kelvora-fraud-api \
  --start-time "$((T0 + 65000))" --end-time "$T1" --filter-pattern '"REPORT RequestId"' --output json \
  | jq -r '.events[].message' > /tmp/o3-warm-reports.txt
EVENTS=/tmp/o3-access.jsonl REPORTS=/tmp/o3-warm-reports.txt \
  WINDOW_START=$((T0 + 65000)) WINDOW_END=$T1 make fraud-latency
```

The output is `n`, `p50_ms`, `p95_ms`, `p99_ms` and skip counts. The pagination and the
output shape of `filter-log-events` through `jq` are unverified (U): check that `n` is
close to the k6 measure `requests` (within about 2 percent). The access log holds
`status` and `integrationLatency` as strings. The tool keeps status 200 only.

`fraud-latency` exits 1 and prints nothing else if any `Init Duration` line is in the
warm window. That means a cold start fell inside the measure phase. Record it, then
rerun step d with a longer warm-up (`WARMUP=180s make fraud-k6-warm`). The warm
p99 is the number to compare with 50 ms.

Cross-check (optional): the CloudWatch metric `IntegrationLatency` p99 of
`AWS/ApiGateway`. The admin policy has no `cloudwatch:GetMetricStatistics`, and the plan
does not add it, so use the access log only.

### f. Cold run

```
date +%s%3N                         # write down C0
CONFIRM=yes N=20 make fraud-k6-cold # AWS WRITE (Lambda configuration), 20 rounds
date +%s%3N                         # write down C1
```

Each round changes `COLD_NONCE`, waits for the update, then sends one signed request.
Terraform ignores the change (`ignore_changes = [environment]`). Then collect the REPORT
lines and count the cold starts:

```
aws logs filter-log-events --region ca-central-1 \
  --log-group-name /aws/lambda/cerberus-kelvora-fraud-api \
  --start-time "$C0" --end-time "$((C1 + 60000))" --filter-pattern '"REPORT RequestId"' --output json \
  | jq -r '.events[].message' > /tmp/o3-cold-reports.txt
EVENTS=/tmp/o3-cold-reports.txt INIT=1 make fraud-latency
```

The output is `init_count` and `init_p99_ms`. The result is valid only with an
`init_count` of 20 or more. With fewer, run step f again (the nonce differs on each
run). With 20 rounds the nearest-rank p99 is the largest value, so report it as the
maximum of 20 (U: a small sample). Each cold request also has a client time in the k6
output of the round.

### g. If the warm p99 misses 50 ms: 256 MB

Report the 128 MB numbers first. Then change `memory_size = 128` to `256` in
`terraform/envs/customer-kelvora/fraud_api.tf` (the one line), and run `make customer-plan`
and `make customer-apply` (the apply refuses a plan older than the `.tf` change). Repeat
steps c to f and report both sizes in one table. The rise in cost is a few cents (U).
Do not tune the rules or the snapshot to pass the target: they are frozen.

### h. Destroy and verify empty

```
make customer-destroy               # AWS WRITE: the teardown to $0
make customer-check                 # READ-ONLY: leftovers must be 0
aws lambda get-function --region ca-central-1 --function-name cerberus-kelvora-fraud-api
aws apigatewayv2 get-apis --region ca-central-1 --query "length(Items[?Name=='cerberus-kelvora-fraud-api'])"
aws logs filter-log-events --region ca-central-1 --log-group-name /aws/lambda/cerberus-kelvora-fraud-api-access
```

Expected: `customer-check` reports 0 for every item; `get-function` answers
`ResourceNotFoundException`; `get-apis` prints `0`; the log group call answers
`ResourceNotFoundException`. The tagging API can lag after a delete: if `customer-check`
shows a leftover, run it again later. Delete the temporary files:
`rm -f /tmp/o3-*.json /tmp/o3-*.jsonl /tmp/o3-*.txt`. Run `make customer-clean`.

### i. Report (counts and milliseconds only)

Copy this template. Fill it from the tool output. Put no account id, no URL, no request
id, no payment value and no token in it.

```
O3 fraud API run, <date>
Rules: r1. Snapshot id: <snapshot_id from a response>. Memory: 128 MB (and 256 MB: <yes/no>).
Warm (measure phase, 50 a second, 300 s)
  k6 requests: <n>   failures: <n>   dropped_iterations: <n>
  client p50 / p95 / p99 (ms): <a> / <b> / <c>
  server n: <n>   p50 / p95 / p99 (ms, integrationLatency): <a> / <b> / <c>
  Init Duration lines in the warm window: 0   Target: server p99 under 50 ms: <met / missed>
Cold
  Forced cold starts (Init Duration lines): <n, at least 20>   Init p99 or maximum (ms): <x>
Cost: <cents> (U)   Teardown: customer-check all 0: <yes/no>
Notes: <deviations, retries, anything unverified>
```

## Expected cost (U)

Estimated at 2 to 5 US cents for the run, including the 256 MB repeat (U: from HTTP API
request pricing of about 1 US dollar per million requests, about 20000 requests, plus
log ingest and Lambda duration; none of these prices was looked up, and the
Canada-region price is not checked). The `cerberus-kelvora-e1` budget alerts at 80 and
100 percent of 20 US dollars a month. The destroy takes the idle cost to $0.

## Safety

- `fraud_cold.sh` and `make fraud-k6-cold` refuse without `CONFIRM=yes` and with N above 50.
- The k6 scripts refuse a plain `http` URL except for 127.0.0.1 or localhost.
- Credentials come from `aws configure export-credentials`, evaluated in the shell, and
  are never written to a file. Do not run any of these commands with `set -x`.
- The k6 summary and the log files hold counts, status and times only. They hold no
  account, id or request body value, apart from the request ids in the raw log files in
  `/tmp`; delete those files after use (step h).
