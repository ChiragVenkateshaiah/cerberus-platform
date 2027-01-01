# Cerberus local app server (ADR 0037)

`python -m cerberus_app` (`make app`) serves the Solid web client (`console/web`, ADR 0040) and a read-only JSON API on
`127.0.0.1` only (the one exception is container mode, below), from the recorded data in `observability/showcase/explorer.json`. No AWS, no
network. The recorded data passes the explorer redaction gate at start-up (fail closed).

## Container mode (21.10a, ADR 0038)

`python -m cerberus_app --container` is for the container image. Only the flag turns this mode
on: no environment variable does. Do not use it directly on a laptop: it binds every IPv4 interface of the
machine it runs on, and the app cannot tell a container from a host.

| Rule | Behaviour |
|---|---|
| Bind | `0.0.0.0` (IPv4 only). Any other `--host` exits 2 |
| Port | fixed at 8765. `--port` exits 2, also `--port 8765` |
| Live mode | `--live` exits 2 |
| AWS variables | any variable whose name starts with `AWS_` (case-sensitive, any value, also empty) exits 2. The message names no variable and no value |
| Warning | prints `publish with -p 127.0.0.1:PORT:PORT only` to stderr |

Without the flag nothing changes: the app binds `127.0.0.1` only, and `--host 0.0.0.0` exits 2.
The Host and Origin allowlists, the CSP and the fixed error bodies are the same in both modes, so
the published host port must be 8765 too.

Honest limits: local only, recorded data, owner on one machine. Not production, no
authentication. Publish to `127.0.0.1` only. A wrong publish (`-p 8765:8765`) or
`--network host` exposes the app to your network, and it then exposes public data only.

### The image (21.10b)

Docker is the only tool needed. From the repository root:

```
make app-docker         # build, then run on http://127.0.0.1:8765/ (Ctrl-C to stop)
make app-docker-build   # build cerberus-console:local only
make app-docker-smoke   # build, run the checks of ADR 0038 D5, remove the test container
docker compose -f console/compose.yaml up --build   # the same run, with Compose
```

`console/Dockerfile` builds the web app (`console/web`, ADR 0040) in a Bun stage. The server serves
that build by default, and runs as uid 10001 on a Python slim base, both pinned by digest. The image holds the three Python packages,
the two recorded JSON files (`explorer.json`, `security.json`), `console/web/dist/` and the
hash-pinned `requirements-app.txt` packages. It does not hold boto3. `make app-docker` runs it on its own
network `cerberus-console`, with `--read-only --tmpfs /tmp --cap-drop ALL
--security-opt no-new-privileges --pids-limit 64 --memory 256m`. Never use `--network host`,
`--privileged` or `seccomp=unconfined`, and never mount the Docker socket. The build context is
the repository root; `console/Dockerfile.dockerignore` is an allowlist. Nothing is pushed to a
registry.

## Live read-only mode (21.6)

`python -m cerberus_app --live` (`make app-live`) adds live answers. The recorded data stays the
base of every answer. The server adds a `live` section to two endpoints and sets `mode` to
`"live"` in `/api/health`:

| Endpoint | Live section | Console command (the one door, `cerberus_console.api.dispatch`) |
|---|---|---|
| `GET /api/runs` | `live`: `{available, command, data}` | `status` (Step Functions, gold freshness from Athena, AMP) |
| `GET /api/runs/{id}` | `live`: same shape, for an id in the recorded details only | `run <id>` (record, Step Functions detail) |
| `GET /api/replay/{id}` | none: the E1 replay is a frozen recording | none |
| `GET /api/security` | none: the recorded security snapshot (`observability/showcase/security.json`, gated when the data loads: a missing or invalid file stops the app from starting, so the route has no 503 for that; an open finding has no path, line, package or advisory id) | none |

A source that fails gives `"live": {"available": false}`. No command, SQL text or query is added
here: the fixed commands and the fixed SQL are the ones of ADR 0024 (`FRESHNESS_SQL` in
`cerberus_console/config.py`). No write path, no new IAM, no new AWS resource, no Terraform.

### Get session credentials

The server refuses to start (exit code 2, no value echoed) unless the environment holds
short-lived session credentials: `AWS_ACCESS_KEY_ID` is `ASIA` plus 16 characters,
`AWS_SECRET_ACCESS_KEY` is set, and `AWS_SESSION_TOKEN` is set. An `AKIA` key or a missing token
is refused. Use one of these, then export the three variables in the same shell:

```
# With MFA (replace the placeholders; the serial is your MFA device ARN):
aws sts get-session-token --serial-number <mfa-device-arn> --token-code <6-digit-code> \
    --duration-seconds 3600

# Or with SSO:
aws sso login --profile <sso-profile>
aws configure export-credentials --profile <sso-profile> --format env
```

Export `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` from the output
(do not paste them into a file or a shell history you keep). Then run `make app-live`. The
server first calls `sts:GetCallerIdentity` and refuses (exit 2) if the credentials belong to the
account root user. It uses the credentials only to assume the read-only role
`cerberus-console-cli`; every read uses that role's 15-minute keys. The server assumes the role
again by itself when those keys are within 60 s of expiry, so a long demo keeps working. What does
expire is your own session: when the session credentials you exported expire (the
`get-session-token` duration, or the SSO session), the next role assumption fails and the live
sections answer `available: false` (cached 15 s) until you export new credentials and restart.

`make app-live` installs `boto3` from the hash-pinned `console/requirements-app-live.txt`
(same version as `make cerberus`) into `.venv-app`.

### Guards

- Live results pass the same kind of gate as the recorded data: every key and string must match a
  conservative character set and the explorer text rules (no ARN, key, token, email, account id,
  markup), the body must be finite JSON under the response cap. A failure gives the fixed 503
  body `{"ok":false,"error":"unavailable",...}`. Nothing of the result is logged.
- Timeout 20 s per read. A good answer is cached 30 s, a failed or timed-out answer 15 s. One
  read at a time per key. Cache keys are the fixed `("status",)` and `("run", <loaded id>)`.
- Same Guard as recorded mode: Host and Origin allowlists, CSP with a per-response nonce, the
  security headers on every response, GET and HEAD only.
- Logs hold the exception type name only, never a message, a request value or a credential.

### Cost of one page load (the (U) item of ADR 0037, "live Athena read cost")

Estimated from the code and the ADR 0024 price table; not measured (the owner's first
`make app-live` run measures it: `data.gold.bytes_scanned` in `/api/runs`).

- The only Athena statement is `FRESHNESS_SQL`: one query over the `$snapshots` metadata of 3
  gold tables. Athena bills $5 per TB scanned, 10 MB minimum per query (ADR 0024, list price read
  2026-10-27): 10 MB is 10 / 1,048,576 TB, about **$0.00005 per executed query**.
- Caches in front of it: this server 30 s, the console reader 300 s (60 s after a failure), and
  Athena result reuse for 5 minutes. So at most one query per 5 minutes reaches Athena, at most
  12 an hour, about **$0.0006 an hour** at the upper bound, and **$0** for a page load that hits
  a cache (almost all of them in a demo).
- `GET /api/runs/{id}` runs no Athena query (`run` reads Step Functions and local records). Step
  Functions read APIs are not billed (ADR 0024). The AMP queries of `status` are query samples
  at $0.10 per billion (ADR 0016); ADR 0021 estimates cents a month.
- Worst case, a hostile local loop: bounded by the caches above, not by the request rate.

## Investigator server (21.11a, ADR 0039)

`make app-investigator` starts the app with `--investigator`. The flag adds the `/api/inv/`
routes of `console/cerberus_investigator`. Without it, the app is unchanged and read only.

`serve` starts the same server (it is `--investigator`; the scope is cerberus unless the global config says generic):

```
python -m cerberus_app serve [directory] [--port N]   # run from console/
make serve ARGS='<directory> --port N'                 # from the repository root
```

- `directory` is the start folder of the project file search (`cerberus.json` or `cerberus.jsonc`).
  It is checked with its real path: it must exist and be a folder, at most 4096 bytes, with no
  control characters. Without it, the start folder is the current folder.
- `serve` refuses `--live`, `--container` and `--bedrock`. `--host` other than `127.0.0.1` is refused, as before.
- `directory` is accepted only with `serve`. Any other command exits 2.
- The fixed refusal lines never echo an argument. argparse still echoes an unrecognized extra
  argument on stderr (exit 2). That text is on stderr only and is never a log.
- Under `make`, the recipe runs in `console/`, so a relative `ARGS` directory is relative to
  `console/`. Give an absolute path to be sure.
- The server reads its config once at start from the start folder. A client that attaches later
  cannot change it.

### Scope and the `provider.ollama` keys (ADR 0051 D1, D2)

- `scope` is set only in the global `cerberus.json` or `cerberus.jsonc`. The default is `cerberus`.
- `--scope cerberus` narrows the scope. `--scope generic` never widens it: the start is refused unless
  the global file says `generic`. Container mode refuses `generic`.
- In the generic scope, `--decisions` and `--house-rules` are refused. The terminal status line shows
  `scope: generic`.
- The global file may hold `provider.ollama`: `enabled` (default `false`), `url`
  (`http://127.0.0.1:PORT` or `http://[::1]:PORT`), `models` (1 to 8 names) and `model` (one of
  `models`). `enabled: true` needs all three and `"scope": "generic"` in the global file.
- With `enabled: true` and no generic scope, `serve` and `--investigator` stop. This includes a
  narrowing with `--scope cerberus`. With a global file in the generic scope, the shared service and
  `--standalone` still start, in the cerberus scope, and ignore the provider.
- No Ollama call is made yet: the adapter and the local gate are a later step (S5b2).
- `service` and `--standalone` always run in the cerberus scope, whatever the global file says.

`service` runs the same server in the background (21.23f, `service.py`):

```
make service ARGS='start'              # from the repository root
make service ARGS='set disabled true'  # stop it, and refuse a new start
make service ARGS='unset disabled'     # allow a start again; starts nothing
```

- Ephemeral port on `127.0.0.1`, cerberus scope, fake model; no decision marks, no live reads, no Bedrock,
  and no web build is needed. Two sessions of the fake model can run at once.
- It stops after 30 minutes idle or 12 hours. Only a request with the token, a running turn or an open
  stream counts as use. There is no `service stop`.
- State in `~/.cerberus` (0700): `service.lock`, `service.port` and `service.disabled` (0600).
- It holds the same state folder lock as `serve`, so only one of them runs at a time.
- Details: [the CLI guide](../../docs/guides/cli.md#the-shared-service).

Only a **fake model** exists. It replays a fixed script and makes no model or AWS call. The
masking of the model input (step 21.11b) is narrow, so **type synthetic text only** (ADR 0041).
Text is kept on disk.

| Route | What it does |
|---|---|
| `GET /api/inv/models` | the offered models (the fake one) |
| `POST /api/inv/sessions` | a new session, body `{}` |
| `POST /api/inv/sessions/{id}/turns` | one message, body `{"message": "..."}`; answers 202 |
| `GET /api/inv/sessions/{id}/events` | server-sent events of the latest turn |
| `GET /api/inv/aws/{status\|runs\|cost}` | the AWS views for the owner; see below |

- Owner marks (ADR 0045): only with `--decisions` (`make app-investigator-marks`), `POST /api/inv/decisions` writes one local record. Without the flag that route does not exist. A mark runs nothing, sends nothing and reaches no model.
- Every route needs the header `X-Cerberus-Token`. The token is new at each start, in
  `~/.cerberus/console.token` (0600); `make inv-token` prints it. A foreign `Origin` or a wrong
  `Host` is refused even with the token. A process of the same OS user can read the file.
- POST takes `application/json` only, at most 32 KiB, with a message of at most 4 KB.
- Limits: 12 model calls a session, 3 tool calls a turn, one turn and one event stream a session,
  100 sessions, tool output cut to 16 KiB. The money caps and the kill switch arrive with the
  ledger (step 20.2).
- Sessions are JSONL files in `~/.cerberus/sessions/` (0700, files 0600), deleted after 24 hours,
  at a start or on the next use.
- Container mode refuses the flag, and the image does not copy the package.
- The API is described in `console/cerberus_investigator/openapi.json` (clients generate their
  types from it; no route serves it). Regenerate from `console/`:
  `../.venv-app/bin/python -m cerberus_investigator.schema > cerberus_investigator/openapi.json`

### AWS views (ADR 0041 D3)

`make app-investigator-live` is owner-run only. It starts `--live --investigator`: the investigator
routes plus the live read-only AWS status. It needs the same short-lived ASIA session credentials
as `make app-live` (see "Get session credentials" above); it refuses without them. It installs
the same hash-pinned packages as `make app-live`.

- `GET /api/inv/aws/status?confirm=1` reads live status. Each live read is an owner choice, and
  each costs cents (see "Cost of one page load" above). Without `confirm=1` it answers 400 and
  reads nothing. Without `--live` it answers a fixed message and reads nothing.
- `GET /api/inv/aws/runs` and `GET /api/inv/aws/cost` show the recorded views. They take no query
  string (400 otherwise).
- The views keep the same token and Origin checks. A result that fails the gate gives
  `available: false` and no text. The log holds a fixed sentence only.
- The views are shown only. They are never stored in a session file and never sent to a model.

## Tests

`make app-server-test` runs `tests/test_investigator.py`, `tests/test_app_server.py`, `tests/test_app_live.py` (fake sources:
no AWS, no network) and the closure test.
