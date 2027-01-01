#!/usr/bin/env bash
# The standard offline checks for a change, in one command (make verify).
# No AWS, no git writes. It skips a check whose files do not exist on this
# branch, and it prints at most 15 lines of a failing check.
#
#   orchestration/verify.sh           ruff, tests, terraform fmt, console JS,
#                                     shell syntax, scan
#   orchestration/verify.sh --full    also the Docker checks (alerts, e2e, render,
#                                     downloads silver job) and the dbt gating parse
#
# One run at a time per repository: the lock is .git/cerberus-verify.lock, shared by all
# worktrees (VERIFY_NO_LOCK=1 skips it). Each step prints its time; the end prints the 5
# slowest steps, the skipped checks and the total. The helpers are in verify_lib.sh.
# A skip of a step that CI runs fails the run unless VERIFY_ALLOW_SKIP=1.
#
# VERIFY_BASE (default origin/main) is the base for the account-number scan.
set -uo pipefail

cd "$(git rev-parse --show-toplevel)" || exit 2
# shellcheck source=orchestration/verify_lib.sh
. orchestration/verify_lib.sh
BASE="${VERIFY_BASE:-origin/main}"
FULL=0
[ "${1:-}" = "--full" ] && FULL=1

# The shared provider cache (see the Makefile). Set it only when unset, so an existing value
# wins. The directory must exist before terraform init (the init steps below).
if [ -z "${TF_PLUGIN_CACHE_DIR+x}" ]; then
  TF_PLUGIN_CACHE_DIR="$HOME/.terraform.d/plugin-cache"
  export TF_PLUGIN_CACHE_DIR
fi
[ -n "$TF_PLUGIN_CACHE_DIR" ] && mkdir -p "$TF_PLUGIN_CACHE_DIR"

verify_lock || exit 1
verify_init

check "ruff check" uvx ruff@0.17.7 check -q .
check "ruff format" uvx ruff@0.17.7 format --check -q .

# The app server tests need FastAPI: they run in the step "app server tests" below.
check "console tests" bash -c 'cd console && uv run --no-project --python 3.12 \
  --with pytest==9.2.0 --with PyYAML==6.0.4 python -m pytest -q \
  --ignore=tests/test_app_server.py --ignore=tests/test_app_live.py --ignore=tests/test_app_closure.py \
  --ignore=tests/test_investigator.py --ignore=tests/test_hostile_fixture.py --ignore=tests/test_decisions.py --ignore=tests/test_policy.py --ignore=tests/test_openapi_release.py --ignore=tests/test_model_gate.py --ignore=tests/test_core_wiring.py --ignore=tests/test_bedrock_adapter.py --ignore=tests/test_live_path.py --ignore=tests/test_eval_inv.py --ignore=tests/test_hunt_adapter_errors.py --ignore=tests/test_hunt_adapter_eval.py --ignore=tests/test_hunt_adapter_files.py --ignore=tests/test_hunt_adapter_gates.py --ignore=tests/test_hunt_adapter_server.py \
  --ignore=tests/test_house_rules_app.py --ignore=tests/test_house_rules_route.py --ignore=tests/test_hunt_support.py --ignore=tests/test_hunt_fuzz_routes.py --ignore=tests/test_hunt_auth_matrix.py --ignore=tests/test_hunt_planted.py --ignore=tests/test_hunt_limits.py --ignore=tests/test_hunt_concurrency.py --ignore=tests/test_hunt_stateful.py --ignore=tests/test_hunt_masking.py --ignore=tests/test_hunt_perf.py --ignore=tests/test_service.py --ignore=tests/test_standalone.py'
# The app server tests (ADR 0037, 21.2): like `make app-server-test` (the same venv and hash-pinned install,
# CERBERUS_REQUIRE_APP=1), and CI job console-app-tests, which runs the same files except test_investigator.py.
# A skipped test fails the step.
check_strict "app server tests" bash -c 'test -x .venv-app/bin/python || uv venv -q --python 3.12 .venv-app
  uv pip install -q --python .venv-app/bin/python --require-hashes -r console/requirements-app-test.txt
  cd console && CERBERUS_REQUIRE_APP=1 ../.venv-app/bin/python -m pytest -q tests/test_app_server.py \
    tests/test_app_live.py tests/test_app_closure.py tests/test_investigator.py tests/test_hostile_fixture.py tests/test_decisions.py tests/test_policy.py tests/test_openapi_release.py tests/test_model_gate.py tests/test_core_wiring.py tests/test_bedrock_adapter.py tests/test_live_path.py tests/test_eval_inv.py tests/test_house_rules_app.py tests/test_house_rules_route.py tests/test_hunt_adapter_errors.py tests/test_hunt_adapter_eval.py tests/test_hunt_adapter_files.py tests/test_hunt_adapter_gates.py tests/test_hunt_adapter_server.py tests/test_hunt_support.py tests/test_hunt_fuzz_routes.py tests/test_hunt_auth_matrix.py tests/test_hunt_planted.py tests/test_hunt_limits.py tests/test_hunt_concurrency.py tests/test_hunt_stateful.py tests/test_hunt_masking.py tests/test_hunt_perf.py tests/test_service.py tests/test_standalone.py'
# 21.11e milestone 2 item 4 (ADR 0039 D6): the real Bedrock runtime package, tested in its own venv
# with the hash-pinned boto3 (make console-bedrock-runtime-test). The default tests above skip it.
# When the venv is absent the step is skipped with its reason, and CI job console-bedrock-runtime runs it.
if [ -x .venv-bedrock-runtime/bin/python ]; then
  check "bedrock runtime tests" make console-bedrock-runtime-test
else
  skip_ci "bedrock runtime tests" "venv absent: make console-bedrock-runtime-test (CI job console-bedrock-runtime runs it)"
fi
check "verify lib tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q orchestration/test_verify_lib.py
check "verify_scan tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q orchestration/test_verify_scan.py
# 18.8 PR B: the triage tools share transform/rtr/rtr_athena.py (PYTHONPATH) and the tool SQL is
# parsed with sqlglot. `make triage-tools-test` runs the PR B subset of these tests.
check "agents tests" env PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 \
  --with pytest==9.2.0 --with sqlglot==30.35.0 python -m pytest -q agents/tests
# 20.2a: cerberus_core (kill switch, ledger, masking, validate, freeze, gate, closure, parity). Named
# here so a missing file fails this step; the agents tests above also collect them. No AWS, no model.
check "core tests" env PYTHONPATH=agents:console uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q agents/tests/test_core_killswitch.py \
  agents/tests/test_core_ledger.py agents/tests/test_core_masking.py agents/tests/test_core_validate.py \
  agents/tests/test_core_freeze.py agents/tests/test_core_gate.py agents/tests/test_core_closure.py \
  agents/tests/test_core_parity.py
# 14.3c (ADR 0025): the replay score. Fails when the bar fails or cited validity is
# below 100%; sweep drift only warns (exit 0). Offline: no AWS, no boto3.
if [ -d agents/agent_eval ]; then
  check "agents eval" bash -c 'export PYTHONPATH=agents:console
    uv run --no-project --python 3.12 python -m agent_eval >/dev/null &&
    uv run --no-project --python 3.12 python -m agent_eval.sweep >/dev/null'
else
  skip "agents eval" "not on this branch"
fi
# 18.8 (ADR 0032 Decision 9): the triage frozen-sample replay. The fresh report must equal
# the committed one. Offline: no model, no AWS, no boto3.
if [ -d agents/triage/frozen ]; then
  check "triage eval (frozen sample)" bash -c 'export PYTHONPATH=agents:console
    uv run --no-project --python 3.12 python -m triage.frozen >/dev/null'
else
  skip "triage eval (frozen sample)" "not on this branch"
fi
# 18.8 PR C: FROZEN.json equals a fresh hash of the prompt, tools, loop, scorer, harness, params and models.
# Offline: no AWS, no model, no boto3.
if [ -f agents/triage/FROZEN.json ]; then
  check "triage freeze (FROZEN.json)" env PYTHONPATH=agents:console:transform/rtr \
    uv run --no-project --python 3.12 python -m triage.freeze --check
else
  skip "triage freeze (FROZEN.json)" "not on this branch"
fi
# 18.8 PR C: the tag script and the make guards of the dev run (a throwaway git repo in a tmp
# folder; each make case stops at a guard). No AWS.
if [ -f orchestration/test_triage_freeze_shell.py ]; then
  check "triage freeze shell tests" uv run --no-project --python 3.12 \
    --with pytest==9.2.0 python -m pytest -q orchestration/test_triage_freeze_shell.py
else
  skip "triage freeze shell tests" "not on this branch"
fi
check "status tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 --with boto3==1.44.23 python -m pytest -q observability/status
check "slo report tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q observability/scale
check "grafana module tests (py3.9)" uv run --no-project --python 3.9 \
  --with "pytest>=8.4,<9" python -m pytest -q observability/grafana/console
# 17.2: the downloads generator core is pure Python, so no pyspark here. It
# runs on the Spark image's Python 3.10.
check "spark generator tests (py3.10)" uv run --no-project --python 3.10 \
  --with pytest==9.2.0 python -m pytest -q transform/spark/tests
# 18.4: the rtr generator is pure standard-library Python (laptop only), py3.10 safe.
check "rtr generator tests (py3.10)" uv run --no-project --python 3.10 \
  --with pytest==9.2.0 python -m pytest -q transform/rtr/tests --ignore=transform/rtr/tests/test_dbt_rtr.py \
  --ignore=transform/rtr/tests/test_rtr_athena_checks.py
# 18.6: the E1 silver and gold project. Models rendered and parsed with sqlglot, a
# Python reference run on a small generator sample, then the real dbt parse (CI profile).
if [ -d transform/dbt_rtr ]; then
  check "rtr dbt tests (py3.10)" make rtr-dbt-test
  check "rtr dbt parse (CI profile)" make rtr-dbt-parse
  # 18.6 PR C: fake-client tests of the live checks, no boto3 installed (sqlglot parses the SQL).
  check "rtr live-check tests (py3.10, no boto3)" make rtr-checks-test
else
  skip "rtr dbt" "not on this branch"
fi
# 17.5: the downloads data-quality suite (fake boto3 clients; sqlglot parses every
# query as Trino) and launch_exercise.sh against stubs on PATH. No AWS.
check "launch data-quality tests (py3.10)" uv run --no-project --python 3.10 \
  --with pytest==9.2.0 --with sqlglot==30.35.0 python -m pytest -q observability/launch
check "launch_exercise tests (stubs)" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q orchestration/test_launch_exercise.py
# 10.2 L1: the offline lineage extractor and its key-parity test (boto3 stubbed).
check "lineage extractor tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q lineage/extract
# 10.2 L2a: the lineage hook (lineage_collect.sh and exercise.sh's wrapper) against
# a fake aws on PATH. No AWS.
check "lineage hook tests (stubs)" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q orchestration/test_lineage_collect.py
# 18.5: the customer root, read as text, and its plan checker. No terraform, no AWS.
check "customer root tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q orchestration/test_customer_root.py
# The tests of the two documentation guards (E1 drafts, threat model): without them a broken guard
# would pass silently.
check "doc guard tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q orchestration/test_check_e1_drafts.py orchestration/test_check_threat_model.py orchestration/test_customer_env.py orchestration/test_claude_md.py
# Lane D: the bun-audit collector (its subprocess calls are fake bun scripts; no network, no AWS).
check "bun audit collector tests" env PYTHONPATH=console uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q orchestration/test_bun_audit_collect.py
# 18.5 PR2: the temporary E1 admin policy (ADR 0032 Action 10), read as JSON. No AWS.
# Remove this check with the policy at teardown.
if [ -f iam/cerberus-admin/policies/cerberus-admin-e1.json ]; then
  check "e1 admin policy tests" uv run --no-project --python 3.12 \
    --with pytest==9.2.0 python -m pytest -q iam/cerberus-admin/tests
else
  skip "e1 admin policy tests" "policy not on this branch"
fi

# 17.4: the launch tooling. Pure Python and shell, with stubs for aws, terraform,
# openssl, k6 and curl on PATH: no AWS and no network.
if [ -d launch/tests ]; then
  check "launch tests" uv run --no-project --python 3.12 \
    --with pytest==9.2.0 --with sqlglot==30.35.0 python -m pytest -q launch/tests
else
  skip "launch tests" "not on this branch"
fi

if [ -f tools/traceability/generate.py ]; then
  check "traceability tests" uv run --no-project --python 3.12 \
    --with pytest==9.2.0 python -m pytest -q tools/traceability
  check "traceability record" python3 tools/traceability/generate.py --check
else
  skip "traceability" "not on this branch"
fi

# 21.21 (S1): the version files (VERSION, names table, CHANGELOG, console versions). Offline.
check "version tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q tools/version
check "version check" make version-check

# Operator tooling (tools/ops): the wip push scan and the owner intake scripts. Offline, temp copies only.
check "ops tests" uv run --no-project --python 3.12 \
  --with pytest==9.2.0 python -m pytest -q tools/ops

# The demo video tooling's own tests (stdlib unittest scripts, no venv). Offline.
check "demo tests" bash -c 'python3 demo/test_masking.py && python3 demo/test_scenes.py'
# 20.11b (ADR 0049 D5): the Rust differential oracle skeleton. It needs cargo with the pinned
# toolchain (rust/cerberus-core/rust-toolchain.toml). Without cargo the step is a skip_ci: it fails
# the run unless VERIFY_ALLOW_SKIP=1 (plan F8). CI job rust-oracle runs the same commands.
if command -v cargo >/dev/null 2>&1; then
  check "rust oracle" bash -c 'cd rust/cerberus-core && cargo fmt --check &&
    cargo clippy --locked -- -D warnings && cargo test --locked && cargo build --locked --release &&
    cd ../.. && python3 tools/ops/check_rust_deps.py &&
    CERBERUS_RUST_ORACLE=1 CERBERUS_REQUIRE_RUST=1 PYTHONPATH=agents:console uv run --no-project --python 3.12 \
      --with pytest==9.2.0 python -m pytest -q agents/tests/test_diff_core_rs.py'
else
  skip_ci "rust oracle" "cargo not installed (CI job rust-oracle runs it)"
fi
check "test wiring" python3 tools/ops/check_test_wiring.py

# E1 report drafts (18.10/18.11): every number needs a (src:) or a [[LIVE:]] mark.
if [ -f orchestration/check_e1_drafts.py ]; then
  check "e1 drafts" make e1-drafts-check
else
  skip "e1 drafts" "not on this branch"
fi

# Console threat model (21.15): every path, symbol and line it names must exist.
if [ -f orchestration/check_threat_model.py ]; then
  check "threat model" make threat-model-check
else
  skip "threat model" "not on this branch"
fi

if [ -f console/cerberus_landing/showcase.py ]; then
  check "showcase snapshot" make showcase-check
else
  skip "showcase snapshot" "not on this branch"
fi

if [ -f console/cerberus_landing/explorer.py ]; then
  check "explorer snapshot" make explorer-check
else
  skip "explorer snapshot" "not on this branch"
fi

if [ -f console/cerberus_landing/security.py ]; then
  check "security snapshot" make security-check
else
  skip "security snapshot" "not on this branch"
fi

if command -v terraform >/dev/null 2>&1; then
  check "terraform fmt" terraform fmt -check -recursive terraform
else
  skip_ci "terraform fmt" "terraform not installed"
fi

# 9.4a: the console's two browser scripts (plain JavaScript, no toolchain).
# `node --check` reads one file per call.
if command -v node >/dev/null 2>&1; then
  check "console JS syntax" bash -c 'node --check console/cerberus_terminal/static/terminal.js &&
    node --check console/cerberus_landing/static/site.js &&
    node --check console/cerberus_landing/static/console.js &&
    node --check console/cerberus_landing/static/sw.js'
  check "console JS node tests" node --test console/tests/js/*.test.js
else
  skip_ci "console JS" "node not installed"
fi

# 21.13 (ADR 0040 D5): the console Bun workspace. Needs bun and the install (make console-bun-install);
# the audit needs the network and runs in CI only. Skips, with the reason, when either is missing.
if command -v bun >/dev/null 2>&1 && [ -d console/node_modules ]; then
  check "console Bun workspace" make console-bun-check
else
  skip "console Bun workspace" "bun or console/node_modules missing (make console-bun-install); CI job bun-workspace covers it"
fi

# 17.3b (ADR 0030): the launch edge. validate needs the provider from the
# registry; node runs the Function and static tests. Each skips when its tool
# or the registry is unavailable.
if [ -d terraform/envs/dev-launch ]; then
  if command -v terraform >/dev/null 2>&1; then
    if terraform -chdir=terraform/envs/dev-launch init -backend=false -input=false >"$LOG" 2>&1; then
      check "terraform validate (dev-launch)" terraform -chdir=terraform/envs/dev-launch validate
    else
      skip "terraform validate (dev-launch)" "init failed: registry unavailable?"
    fi
  else
    skip "terraform validate (dev-launch)" "terraform not installed"
  fi
  if command -v node >/dev/null 2>&1; then
    check "terraform module node tests" node --test terraform/modules/launch_edge/function/license.test.mjs terraform/modules/launch_edge/static.test.mjs terraform/modules/s3_medallion/static.test.mjs
  else
    skip_ci "terraform module node tests" "node not installed"
  fi
fi

# 18.5 (ADR 0032): the E1 customer root. Same pattern and skip rules as dev-launch.
if [ -d terraform/envs/customer-kelvora ]; then
  if command -v terraform >/dev/null 2>&1; then
    if terraform -chdir=terraform/envs/customer-kelvora init -backend=false -input=false >"$LOG" 2>&1; then
      check "terraform validate (customer-kelvora)" terraform -chdir=terraform/envs/customer-kelvora validate
    else
      skip "terraform validate (customer-kelvora)" "init failed: registry unavailable?"
    fi
  else
    skip "terraform validate (customer-kelvora)" "terraform not installed"
  fi
fi

# Shell syntax of every shell script that changed or is new.
shell_files="$( (git diff --name-only "$BASE" -- '*.sh'; git ls-files -o --exclude-standard -- '*.sh') | sort -u)"
if [ -n "$shell_files" ]; then
  # shellcheck disable=SC2086,SC2016
  check "shell syntax" bash -c 'for f in "$@"; do bash -n "$f" || exit 1; done' _ $shell_files
else
  skip "shell syntax" "no shell script changed"
fi

check "account-number scan" python3 orchestration/verify_scan.py "$BASE"

if [ "$FULL" = 1 ]; then
  check "alert rules (Docker)" make alerts-test
  check "status e2e (Docker)" make status-e2e
  check "dashboard render (Docker)" make status-render
  # 17.5: the downloads silver job on a real Spark, and the dbt gating in both modes.
  check "downloads silver job (Docker Spark)" env RUN_SPARK_DOCKER=1 uv run --no-project \
    --python 3.10 --with pytest==9.2.0 python -m pytest -q \
    transform/spark/tests/test_promote_downloads_docker.py
  check "dbt downloads gating (dbt parse x4)" env \
    DBT="uv run --no-project --python 3.12 --with-requirements requirements.txt dbt" \
    transform/dbt/check_gating.sh
fi

verify_finish
exit "$fail"
