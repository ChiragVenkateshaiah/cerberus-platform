.DEFAULT_GOAL := help

# Override with `make standing-plan TF_BIN=tofu` to use OpenTofu instead of Terraform.
TF_BIN ?= terraform

# The shared provider cache: one provider copy for every worktree (each copy is about 675 MB).
# The owner or CI may set another path; an existing value always wins. The directory must exist
# before terraform init, so each init target below runs mkdir -p first.
export TF_PLUGIN_CACHE_DIR ?= $(HOME)/.terraform.d/plugin-cache

# Every target runs as cerberus-admin unless the shell already sets a
# profile (`AWS_PROFILE=other make ...` still wins). Terraform's S3 backend
# and providers read it from the environment; without it, a shell with no
# profile set fails with "No valid credential sources found" (twice on
# 2026-10-08). orchestration/exercise.sh sets the same profile itself.
export AWS_PROFILE ?= cerberus-admin
TF_STANDING_DIR := terraform/envs/dev-standing
TF_COMPUTE_DIR := terraform/envs/dev-compute
TF_CONSOLE_DIR := terraform/envs/dev-console
TF_LAUNCH_DIR := terraform/envs/dev-launch
TF_CUSTOMER_DIR := terraform/envs/customer-kelvora
TF_BOOTSTRAP_DIR := terraform/bootstrap

.PHONY: help
help: ## Show this help
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-20s %s\n", $$1, $$2}'

.PHONY: bootstrap-init bootstrap-plan bootstrap-apply
bootstrap-init: ## terraform init the state-backend bootstrap
	mkdir -p $(TF_PLUGIN_CACHE_DIR)
	cd $(TF_BOOTSTRAP_DIR) && $(TF_BIN) init

bootstrap-plan: ## terraform plan the state-backend bootstrap
	cd $(TF_BOOTSTRAP_DIR) && $(TF_BIN) plan

bootstrap-apply: ## terraform apply the state-backend bootstrap
	cd $(TF_BOOTSTRAP_DIR) && $(TF_BIN) apply

.PHONY: standing-init standing-plan standing-apply standing-destroy
standing-init: ## terraform init the CI-managed standing environment (S3/IAM/Glue/Athena/Lambda/orchestration)
	mkdir -p $(TF_PLUGIN_CACHE_DIR)
	cd $(TF_STANDING_DIR) && $(TF_BIN) init

standing-plan: ## terraform plan the standing environment -- same plan GitHub Actions runs on PR
	cd $(TF_STANDING_DIR) && $(TF_BIN) plan

standing-apply: ## terraform apply the standing environment -- same apply GitHub Actions runs on merge to main
	cd $(TF_STANDING_DIR) && $(TF_BIN) apply

standing-destroy: ## terraform destroy the standing environment (rarely needed -- this is the always-on layer)
	cd $(TF_STANDING_DIR) && $(TF_BIN) destroy

.PHONY: compute-init compute-plan compute-apply compute-destroy
compute-init: ## terraform init the human-run compute environment (VPC NAT/EIP, EKS, Spark)
	mkdir -p $(TF_PLUGIN_CACHE_DIR)
	cd $(TF_COMPUTE_DIR) && $(TF_BIN) init

compute-plan: ## terraform plan the compute environment -- spin up for a Spark exercise
	cd $(TF_COMPUTE_DIR) && $(TF_BIN) plan

compute-apply: ## terraform apply the compute environment -- spin up for a Spark exercise
	cd $(TF_COMPUTE_DIR) && $(TF_BIN) apply

compute-destroy: ## terraform destroy the compute environment -- tear down after a Spark exercise (cost discipline)
	cd $(TF_COMPUTE_DIR) && $(TF_BIN) destroy

.PHONY: console-plan console-session console-check console-destroy
# dev-console has a partial backend (the state bucket name holds the account
# ID, which a committed file must not). orchestration/console_init.sh reads the
# account ID with one sts:GetCallerIdentity call and passes the backend
# settings as -backend-config flags; the session, check and destroy scripts
# use the same helper, so all of them agree.
MINUTES ?= 90
console-plan: ## READ-ONLY, owner-run: init dev-console against the shared state backend, then terraform plan (applies nothing)
	@mkdir -p $(TF_PLUGIN_CACHE_DIR) && TF_BIN=$(TF_BIN) orchestration/console_init.sh && \
	$(TF_BIN) -chdir=$(TF_CONSOLE_DIR) plan

console-session: ## AWS WRITE, owner-run: one live Grafana session -- preflight, y/N, apply, countdown, destroy from an EXIT trap, check (MINUTES=90, 1 to 120; ARGS=--yes; about 0.068 USD/hour)
	TF_BIN=$(TF_BIN) orchestration/console_session.sh --minutes $(MINUTES) $(ARGS)

console-check: ## READ-ONLY: every session count must be 0 (instances, distributions, VPC origins, Cognito client, IAM, SG, NAT route, live.json, state)
	TF_BIN=$(TF_BIN) orchestration/console_check.sh

console-destroy: ## AWS WRITE, owner-run: destroy dev-console after an interrupted session (-refresh=false retry, ENI wait), then console-check
	TF_BIN=$(TF_BIN) orchestration/console_session.sh --destroy

# Live-check harness (plan docs/plans/2026-11-15-live-check-harness.md). Read-only. The
# standing URL comes from the dev-standing outputs; nothing here writes to AWS.
.PHONY: console-wait console-verify-public console-verify
console-wait: ## READ-ONLY, no password: wait for live.json 200 and ring the bell (ARGS=--gone waits for it to go)
	@cd console && uv run --no-project --python 3.12 python -m cerberus_live_check watch \
	  --standing "$$($(TF_BIN) -chdir=../$(TF_STANDING_DIR) output -raw console_url)" $(ARGS)

console-verify-public: ## READ-ONLY, no password, Claude-safe: headers, 401/404, CSP, TLS, live.json (ARGS=--no-wait skips the wait for a session)
	@cd console && uv run --no-project --python 3.12 --with playwright==1.65.1 --with pytest==9.2.0 \
	  python -m cerberus_live_check verify --no-sign-in \
	  --standing "$$($(TF_BIN) -chdir=../$(TF_STANDING_DIR) output -raw console_url)" $(ARGS)

console-verify: ## READ-ONLY, owner-run in your own terminal: public checks plus the console-check sign-in checks; asks for the password
	@cd console && uv run --no-project --python 3.12 --with playwright==1.65.1 --with pytest==9.2.0 \
	  python -m cerberus_live_check verify \
	  --standing "$$($(TF_BIN) -chdir=../$(TF_STANDING_DIR) output -raw console_url)" $(ARGS)

.PHONY: exercise exercise-check
exercise: ## one-command compute exercise: apply -> run -> collect -> destroy (orchestration/exercise.sh; ARGS="--generate 1000000")
	orchestration/exercise.sh $(ARGS)

exercise-check: ## read-only preflight for an exercise: no cluster, empty dev-compute state, nothing running
	orchestration/exercise.sh --check

# 21.13 (ADR 0040 D4 and D5): the Bun workspace in console/ (console/client-core, console/tui,
# console/web). Installs run with scripts off and a frozen lockfile. The check is offline after the
# install. The audit needs the registry, so it is NOT in make verify; CI runs it.
.PHONY: console-bun-install console-bun-check console-bun-audit
console-bun-install: ## console Bun workspace: bun install --frozen-lockfile --ignore-scripts (needs network; Bun 1.5.0 in CI)
	cd console && bun install --frozen-lockfile --ignore-scripts

console-bun-check: ## console Bun workspace, OFFLINE: typecheck, tests, exact-version and lockfile checks (after console-bun-install)
	cd console && bun run typecheck && bun run test && bun run check-lockfile

console-bun-audit: ## console Bun workspace: bun audit at high (needs network; CI runs it)
	cd console && bun run audit

# 21.20h: the API reference, written from openapi.json. The stale check is a test in console-bun-check
# (src/api-doc.test.ts), the same way as the generated types; check-doc is the same check on its own.
.PHONY: console-api-doc console-api-doc-check
console-api-doc: ## OFFLINE, no AWS: write docs/console-api.md from console/cerberus_investigator/openapi.json (after console-bun-install)
	cd console/client-core && bun run generate-doc

console-api-doc-check: ## OFFLINE, no AWS: fail when docs/console-api.md is stale (after console-bun-install)
	cd console/client-core && bun run check-doc

.PHONY: web-build
web-build: ## console/web: production build into console/web/dist (after console-bun-install; served by make app and the console image, ADR 0040 D8)
	cd console/web && bun run build && bun run check-bundle

.PHONY: web-e2e
web-e2e: ## LOCAL and CI (job web-e2e in console-bun.yml, not a required check), not in verify: Playwright on the console/web server (a free port and a throwaway HOME per run; WEB_E2E_PORT sets the port by hand): connect, chat, axe, theme, keyboard, reduced motion, CSP, hostile data (after console-bun-install; once: cd console/web && bun run playwright install chromium)
	cd console/web && bun run e2e

.PHONY: tui
tui: ## LOCAL, no AWS: the terminal client on the local console server (CERBERUS_INV_URL, CERBERUS_INV_TOKEN_FILE; needs Bun; exits 1 with one line when the settings are bad; ARGS='[directory] [--server URL] [--last]'; ARGS=--last opens the newest session; ARGS='--standalone [directory] [--last]' runs a private server that ends with the client, which is also the default while the shared service is disabled)
	$(if $(findstring --standalone,$(ARGS)),@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV))
	$(if $(findstring --standalone,$(ARGS)),@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt)
	@bash console/scripts/tui.sh "$(CURDIR)/$(APP_VENV)/bin/python" $(ARGS)

.PHONY: demo-video
demo-video: web-build ## LOCAL, no AWS, no model: the narrated, subtitled practice video of the console (demo/; needs ffmpeg, tmux, Bun; the voice model is a one-time download to ~/.cache/cerberus-demo; DEMO_ONLY=s00,t11 makes a slice)
	@test -x .venv-demo/bin/python || { echo "demo-video: .venv-demo is missing. Create it once from the repo root: uv venv --python 3.12 .venv-demo && uv pip install --python .venv-demo/bin/python --require-hashes -r demo/requirements-demo.txt"; exit 1; }
	@uv pip install -q --python .venv-demo/bin/python --require-hashes -r demo/requirements-demo.txt
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt
	python3 demo/test_scenes.py
	.venv-demo/bin/python demo/tts.py $(if $(DEMO_ONLY),--only $(DEMO_ONLY))
	.venv-demo/bin/python demo/drive_web.py $(if $(DEMO_ONLY),--only $(DEMO_ONLY))
	.venv-demo/bin/python demo/drive_terminal.py $(if $(DEMO_ONLY),--only $(DEMO_ONLY))
	.venv-demo/bin/python demo/assemble.py $(if $(DEMO_ONLY),--only $(DEMO_ONLY))
	python3 demo/practice_card.py
	python3 demo/check_outputs.py

.PHONY: demo-video-slice
demo-video-slice: ## LOCAL, no AWS, no model: a two-minute slice of demo-video (scenes s00, s02, s03 and t11); it overwrites demo/out/subtitles.*
	$(MAKE) demo-video DEMO_ONLY=s00,s02,s03,t11

.PHONY: run
run: ## LOCAL, no AWS: headless question (Q="..." SESSION=<id> ARGS="--json --tools --timeout 60" or ARGS="--last"); the answer goes to stdout (one JSON line with --json), exit codes in console/client-core/src/cli/run-cli.ts
	@if [ -z "$(Q)" ]; then echo 'usage: make run Q="your question" [SESSION=<id>] [ARGS="--json --tools --timeout 60"]'; exit 2; fi
	cd console/client-core && bun --conditions=browser bin/cerberus-run.ts $(if $(SESSION),--session $(SESSION)) $(ARGS) -- "$$Q"

.PHONY: run-e2e
run-e2e: ## LOCAL and CI (job web-e2e, console-bun.yml): the headless run client against the real local server with the fake model (a free port and a throwaway HOME; needs .venv-app, skipped with a message without it; after console-bun-install; it also runs in console-bun-check when .venv-app exists)
	cd console/client-core && bun --conditions=browser test e2e

.PHONY: verify verify-full
verify: ## OFFLINE, no AWS: the standard checks for a change, one run at a time per repository (see orchestration/verify.sh)
	orchestration/verify.sh

verify-full: ## OFFLINE, Docker: verify plus the alert-rule, e2e and dashboard-render checks
	orchestration/verify.sh --full

.PHONY: ci-parity
ci-parity: ## NETWORK on the first run (uv gets Python and the job's packages from PyPI; needs uv on PATH): run one test job of .github/workflows/code-ci.yml as CI runs it, in a venv with the job's python-version, PYTHONPATH unset (JOB=<name>; no JOB lists the jobs; tools/ops/ci_parity.py). Not run here: python-lint, status-e2e, alert-rules, console-image, launch-edge, customer-root, dbt-validate (Docker, Terraform, dbt or lint). Not covered: the Bun jobs of console-bun.yml (use make console-bun-check) and the cargo job of rust-oracle.yml (use make rust-oracle-test)
	export JOB; env -u PYTHONPATH python3 tools/ops/ci_parity.py $(if $(value JOB),--job "$$JOB",--list)

.PHONY: e1-drafts-check
e1-drafts-check: ## OFFLINE, no AWS: fail when an E1 report draft states a number with no (src: ...) or [[LIVE: ...]] on its line (orchestration/check_e1_drafts.py); skips drafts not on the branch
	python3 orchestration/check_e1_drafts.py

.PHONY: threat-model-check
threat-model-check: ## OFFLINE, no AWS: fail when the console threat model names a path, symbol or line that does not exist (orchestration/check_threat_model.py); skips the doc when it is not on the branch
	python3 orchestration/check_threat_model.py

.PHONY: claude-md-check
claude-md-check: ## OFFLINE, no AWS: the root CLAUDE.md check (under 60 lines, ASCII, no private markers, every docs/ and .claude/ path exists) (orchestration/test_claude_md.py)
	uv run --no-project --python 3.12 --with pytest==9.2.0 python -m pytest -q orchestration/test_claude_md.py

.PHONY: mcp
mcp: ## OFFLINE, no AWS: the local stdio MCP server for the review tools (14.2c); reads stdin, writes stdout; a client such as Claude Code starts it as a stdio command (see agents/README.md)
	@PYTHONPATH=agents:console uv run --no-project --python 3.12 python -m cerberus_agents.mcp_server

.PHONY: agent-eval
agent-eval: ## OFFLINE, no AWS: score the agent replay set (14.3), write docs/eval/report.{md,json} and the sweep report; fails when the ADR 0025 bar fails, sweep drift only warns (see agents/README.md)
	@PYTHONPATH=agents:console uv run --no-project --python 3.12 python -m agent_eval --write
	@PYTHONPATH=agents:console uv run --no-project --python 3.12 python -m agent_eval.sweep --write
	@echo "agent-eval: bar met; wrote docs/eval/report.{md,json} and sweep-report.{md,json}"

# Shell-injection guard for the rtr targets: a recipe reads RUN_ID, OUT, RTR_VARS, TRUTH and
# PAYMENTS only as "$$RUN_ID" and so on (Make exports command-line variables), never as
# $(RUN_ID) inside shell text. The guard uses `case`, not grep, because grep -q on a value
# with a newline passes when any one line matches.
define RTR_RUN_ID_GUARD
test -n "$$RUN_ID" || { echo "$(1): set RUN_ID=<id>"; exit 1; }; case "$$RUN_ID" in [!A-Za-z0-9]*|*[!A-Za-z0-9_-]*) echo "$(1): invalid RUN_ID (letters, digits, _ and -, max 64)"; exit 1;; esac; test $${#RUN_ID} -le 64 || { echo "$(1): invalid RUN_ID (letters, digits, _ and -, max 64)"; exit 1; }
endef
define RTR_DIGITS_GUARD
case "$$PAYMENTS" in ""|*[!0-9]*) echo "$(1): PAYMENTS must be digits"; exit 1;; esac
endef

# 18.8 (ADR 0032 Decisions 8 to 10): the E1 triage agent. PR A is the offline core, PR B adds the
# five Athena tools (agents/triage/rtr_tools.py). The tools share transform/rtr/rtr_athena.py, so
# the triage targets put transform/rtr on PYTHONPATH. triage-tools-check is OWNER-RUN and READ-ONLY
# and is not called from verify.sh or any workflow.
.PHONY: triage triage-eval-frozen triage-run rtr-windows triage-tools-test triage-tools-check
triage: ## LOCAL, fail-open: triage one window id with the Athena tools and the capped model loop, FINDING=<window id>; needs RUN_ID, TRIAGE_PROFILE_ID, TRIAGE_REGION, KELVORA_ATHENA_RESULTS_BUCKET and an existing spend ledger (see agents/README.md); without them it prints what is missing and runs nothing
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.triage_cli "$$FINDING"

triage-eval-frozen: ## OFFLINE, no AWS, no model: replay the 8 synthetic frozen triage fixtures and write docs/eval/triage-frozen-report.{md,json} (byte-stable; CI checks a fresh run equals the committed report)
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.frozen --write

triage-run: ## DRY RUN by default, no AWS: plan the capped triage run for RUN_ID=<id> (windows from ~/.cerberus/e1-windows); live needs ARGS="--live --max-usd N --profile-id <id> --region <r>" and KELVORA_ATHENA_RESULTS_BUCKET, owner only
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.triage_run --run-id "$$RUN_ID" $(ARGS)

triage-tools-test: ## OFFLINE, no AWS, no boto3: the 18.8 PR B tests (tool SQL and outputs against a fake Athena built from the generator, the reader, the CLI, banned calls); also run inside make verify
	PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 --with pytest==9.2.0 --with sqlglot==30.35.0 python -m pytest -q agents/tests/test_rtr_tools.py agents/tests/test_athena_reader.py agents/tests/test_triage_cli.py agents/tests/test_banned_calls.py

# 20.2a: cerberus_core, the stdlib-only gate package (ADR 0039 D5, D6). No AWS, no boto3, no model.
.PHONY: core-test
core-test: ## OFFLINE, no AWS, no boto3, no model: the 20.2a tests of agents/cerberus_core (kill switch, ledger, masking, validate, freeze, gate, closure, parity); also run inside make verify
	PYTHONPATH=agents:console uv run --no-project --python 3.12 --with pytest==9.2.0 python -m pytest -q agents/tests/test_core_killswitch.py agents/tests/test_core_ledger.py agents/tests/test_core_ledger_reset.py agents/tests/test_core_masking.py agents/tests/test_core_validate.py agents/tests/test_core_freeze.py agents/tests/test_core_gate.py agents/tests/test_core_closure.py agents/tests/test_core_parity.py

# 20.11b (ADR 0049 D5): the Rust differential oracle skeleton, the same commands as the verify.sh rust
# step and CI job rust-oracle. Needs cargo with the pinned toolchain (rust/cerberus-core/rust-toolchain.toml).
.PHONY: rust-oracle-test
rust-oracle-test: ## OFFLINE, no AWS, no model: the ADR 0049 Rust oracle (fmt, clippy, tests, build, zero-crate check, the differential harness); needs cargo; the verify.sh rust step runs the same commands
	cd rust/cerberus-core && cargo fmt --check && cargo clippy --locked -- -D warnings && cargo test --locked && cargo build --locked --release
	python3 tools/ops/check_rust_deps.py
	CERBERUS_RUST_ORACLE=1 CERBERUS_REQUIRE_RUST=1 PYTHONPATH=agents:console uv run --no-project --python 3.12 --with pytest==9.2.0 python -m pytest -q agents/tests/test_diff_core_rs.py

.PHONY: console-ledger-reset
console-ledger-reset: ## OWNER-RUN, OFFLINE, no AWS: reset a deleted or renamed spend ledger with MONTH=<YYYY-MM> REASON=<code> and FROM=<old file> and/or CARRY_USD=<USD>; the month total of FROM carries over and the old file is kept; MONTH must be the current month unless ALLOW_OTHER_MONTH=1; refuses when the ledger exists or there is no seal
	@test -n "$$MONTH" -a -n "$$REASON" || { echo "console-ledger-reset: set MONTH=<YYYY-MM> REASON=<code> and FROM=<old file> or CARRY_USD=<USD> (or both)"; exit 1; }
	@set -- --month "$$MONTH" --reason "$$REASON"; test -z "$$FROM" || set -- "$$@" --from "$$FROM"; test -z "$$CARRY_USD" || set -- "$$@" --carry-usd "$$CARRY_USD"; test "$$ALLOW_OTHER_MONTH" != 1 || set -- "$$@" --allow-other-month; PYTHONPATH=agents python3 -m cerberus_core.ledger_reset "$$@"

triage-tools-check: ## OWNER-RUN, READ-ONLY (STS assume-role, Athena): run the 5 triage tools once on RUN_ID=<id> FROM=<YYYY-MM-DDTHH:MMZ> TO=<same> and print only shapes and sizes; needs KELVORA_ATHENA_RESULTS_BUCKET
	@$(call RTR_RUN_ID_GUARD,triage-tools-check)
	@test -n "$$FROM" -a -n "$$TO" || { echo "triage-tools-check: set FROM and TO (YYYY-MM-DDTHH:MMZ)"; exit 1; }
	@case "$$FROM$$TO" in *[!0-9TZ:-]*) echo "triage-tools-check: invalid FROM or TO"; exit 1;; esac
	@test -n "$$KELVORA_ATHENA_RESULTS_BUCKET" || { echo "triage-tools-check: set KELVORA_ATHENA_RESULTS_BUCKET"; exit 1; }
	PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 --with boto3 python -m triage.tools_check --run-id "$$RUN_ID" --from "$$FROM" --to "$$TO"

# 18.8 PR C: the prompt freeze (agents/triage/FROZEN.json) and the dev run. Only triage-freeze-check
# runs in verify and CI. The others are owner-run. No shell text below uses make's dollar-paren
# expansion (a test greps for it): the guards read the environment with case and test.
.PHONY: triage-freeze-check triage-freeze-regen triage-freeze triage-dev-run triage-dev-report triage-report
triage-freeze-check: ## OFFLINE, no AWS: FROZEN.json equals a fresh hash of the prompt, tools, loop, scorer, harness, params and models (exit 1 on drift); also run in make verify and CI
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.freeze --check

triage-freeze-regen: ## OFFLINE, owner: rewrite the hashes of FROZEN.json from the files; refuses once the state is frozen
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.freeze --regen

triage-freeze: ## OFFLINE, owner: set FROZEN.json to frozen after a clean check and print the tag commands; needs a clean git tree; writes nothing to git
	@test -z "$$(git status --porcelain)" || { echo "triage-freeze: the git tree is not clean (commit FROZEN.json first)"; exit 1; }
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.freeze --freeze

triage-dev-run: ## OWNER-RUN (AWS Bedrock and Athena, costs money): the dev run of RUN_ID=e1-dev-<n>; dry run unless LIVE=1; optional ROW=primary|secondary (default primary; the Ergo smoke is ROW=secondary), needs LIMIT (1 to 8), MAX_USD (at most 0.50), TRIAGE_PROFILE_ID, TRIAGE_REGION, KELVORA_ATHENA_RESULTS_BUCKET; INIT_LEDGER=1 creates the ledger
	@case "$$RUN_ID" in e1-dev-?*) ;; *) echo "triage-dev-run: RUN_ID must start with e1-dev-"; exit 1;; esac
	@case "$$RUN_ID" in *[!A-Za-z0-9_-]*) echo "triage-dev-run: invalid RUN_ID (letters, digits, _ and -, max 64)"; exit 1;; esac
	@test $${#RUN_ID} -le 64 || { echo "triage-dev-run: invalid RUN_ID (letters, digits, _ and -, max 64)"; exit 1; }
	@ROW="$${ROW:-primary}"; case "$$ROW" in primary|secondary) ;; *) echo "triage-dev-run: ROW must be primary or secondary"; exit 1;; esac
	@case "$$LIMIT" in [1-8]) ;; *) echo "triage-dev-run: LIMIT must be one digit from 1 to 8"; exit 1;; esac
	@case "$$MAX_USD" in 0.[0-9]*) ;; *) echo "triage-dev-run: MAX_USD must look like 0.25 (at most 0.50)"; exit 1;; esac
	@case "$$MAX_USD" in *[!0-9.]*|*.*.*) echo "triage-dev-run: MAX_USD must be a plain number"; exit 1;; esac
	@awk -v m="$$MAX_USD" 'BEGIN { exit !(m + 0 > 0 && m + 0 <= 0.50) }' || { echo "triage-dev-run: MAX_USD must be above 0 and at most 0.50"; exit 1; }
	@test -n "$$TRIAGE_PROFILE_ID" || { echo "triage-dev-run: set TRIAGE_PROFILE_ID"; exit 1; }
	@test -n "$$TRIAGE_REGION" || { echo "triage-dev-run: set TRIAGE_REGION"; exit 1; }
	@test -n "$$KELVORA_ATHENA_RESULTS_BUCKET" || { echo "triage-dev-run: set KELVORA_ATHENA_RESULTS_BUCKET"; exit 1; }
	@FLAGS=""; test "$$LIVE" = 1 && FLAGS="--live"; test "$$INIT_LEDGER" = 1 && FLAGS="$$FLAGS --init-ledger"; awk -v m="$$MAX_USD" 'BEGIN { exit !(m + 0 > 0.25) }' && FLAGS="$$FLAGS --allow-higher-cap"; PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 --with boto3 python -m triage.triage_run --run-id "$$RUN_ID" --row "$${ROW:-primary}" --limit "$$LIMIT" --max-usd "$$MAX_USD" --profile-id "$$TRIAGE_PROFILE_ID" --region "$$TRIAGE_REGION" $$FLAGS

triage-report: ## OFFLINE, no AWS, no model: score the records of RUN_ID=<id> against TRUTH=<its truth file> and print the report; a row-secondary/ records folder gives the two-row report (never-run windows are misses); BASELINES=<json> and OUT=<dir> are optional
	@case "$$RUN_ID" in ""|*[!A-Za-z0-9._-]*) echo "triage-report: invalid RUN_ID (letters, digits, . _ and -, max 64)"; exit 1;; esac
	@test $${#RUN_ID} -le 64 || { echo "triage-report: invalid RUN_ID (letters, digits, . _ and -, max 64)"; exit 1;; }
	@test -f "$$TRUTH" || { echo "triage-report: set TRUTH=<an existing truth file>"; exit 1; }
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.triage_report --run-id "$$RUN_ID" --truth "$$TRUTH" $${BASELINES:+--baselines "$$BASELINES"} $${OUT:+--out-dir "$$OUT"}

triage-dev-report: ## OFFLINE, no AWS: counts only (no transcript) of the dev run RUN_ID=e1-dev-<n> against TRUTH=<its truth file>; EXPORT=<dir> also copies the guarded dev sample
	@case "$$RUN_ID" in e1-dev-?*) ;; *) echo "triage-dev-report: RUN_ID must start with e1-dev-"; exit 1;; esac
	@case "$$RUN_ID" in *[!A-Za-z0-9_-]*) echo "triage-dev-report: invalid RUN_ID (letters, digits, _ and -, max 64)"; exit 1;; esac
	@test -f "$$TRUTH" || { echo "triage-dev-report: set TRUTH=<an existing truth file>"; exit 1; }
	@PYTHONPATH=agents:console:transform/rtr uv run --no-project --python 3.12 python -m triage.triage_dev --run-id "$$RUN_ID" --truth "$$TRUTH" $${EXPORT:+--export "$$EXPORT"}

rtr-windows: ## OFFLINE, no AWS: write the investigation windows (ids and times, no labels) of RUN_ID=<id> from its truth to ~/.cerberus/e1-windows (TRUTH=<file> overrides the truth path)
	@$(call RTR_RUN_ID_GUARD,rtr-windows)
	python3 transform/rtr/rtr_windows.py --run-id "$$RUN_ID" $${TRUTH:+--truth "$$TRUTH"}

.PHONY: status-e2e
status-e2e: ## OFFLINE, Docker only: push run records to a throwaway Prometheus on 127.0.0.1:9099 and check every status query (10.2c; no AWS)
	observability/status/e2e.sh

.PHONY: status-render status-render-shots
status-render: ## OFFLINE, Docker only: throwaway Prometheus + Grafana 13.2.3 on 127.0.0.1 (9098, 3098); every status-dashboard query through Grafana (10.3b; no AWS)
	observability/grafana/render_check/run.sh

status-render-shots: ## OFFLINE, Docker + Playwright, local only: two screenshots of the status dashboard into observability/grafana/render_check/screenshots/ (git-ignored)
	RENDER_CMD="uv run --no-project --python 3.12 --with playwright==1.65.1 python -I observability/grafana/render_check/screenshot.py" observability/grafana/render_check/run.sh

.PHONY: alerts-test
alerts-test: ## OFFLINE, Docker only: promtool check and test the alert rules, amtool check the Alertmanager template (10.4a; no AWS)
	observability/alerts/test.sh

.PHONY: status-publish status-smoke
# AWS WRITE, owner-run (10.2d). Both are a dry run unless ARGS=--send, which signs
# a remote-write to AMP as cerberus-admin and needs aps:RemoteWrite (policy paste).
status-publish: ## AWS WRITE, owner-run: publish a run's status series; EXECUTION= required; dry run unless ARGS=--send
	@test -n "$(EXECUTION)" || { echo "EXECUTION= is required"; exit 2; }
	AWS_PROFILE=cerberus-admin uv run -q --no-project --python 3.12 --with boto3==1.44.23 \
	  python observability/status/publish.py end --execution "$(EXECUTION)" $(ARGS)

status-smoke: ## AWS WRITE, owner-run: write one cerberus_publisher_smoke sample and read it back; dry run unless ARGS=--send
	AWS_PROFILE=cerberus-admin uv run -q --no-project --python 3.12 --with boto3==1.44.23 \
	  python observability/status/publish.py smoke $(ARGS)

.PHONY: alerts-health
alerts-health: ## READ-ONLY, owner-run: health of each alert rule in AMP (aps:ListRules, aps:ListAlerts; needs the root policy paste); fails on a rule that is not ok
	AWS_PROFILE=cerberus-admin uv run -q --no-project --python 3.12 --with boto3==1.44.23 \
	  python observability/alerts/alerts_health.py

.PHONY: grafana-up grafana-down grafana-logs grafana-token
# up.sh looks up the AMP endpoint and assumes cerberus-grafana-read (ADR 0024).
# down and logs only need placeholders to satisfy the compose interpolation.
GRAFANA_COMPOSE := docker compose -f observability/grafana/compose.yaml --env-file observability/grafana/.env
GRAFANA_STUB_ENV := AMP_URL=unused AWS_ACCESS_KEY_ID=unused AWS_SECRET_ACCESS_KEY=unused AWS_SESSION_TOKEN=unused
grafana-up: ## start the local Grafana on 127.0.0.1:3000 with short-lived cerberus-grafana-read credentials (ADR 0024; needs observability/grafana/.env)
	@test -f observability/grafana/.env || { echo "create observability/grafana/.env (see observability/grafana/.env.example)"; exit 1; }
	@observability/grafana/up.sh

grafana-down: ## stop and remove the local Grafana container (keeps the data volume and repo files)
	$(GRAFANA_STUB_ENV) $(GRAFANA_COMPOSE) down

grafana-logs: ## follow the local Grafana logs
	$(GRAFANA_STUB_ENV) $(GRAFANA_COMPOSE) logs -f grafana

grafana-token: ## make the Grafana service account and its 30-day annotation token (needs grafana-up)
	@observability/grafana/token.sh

.PHONY: demo-forward
demo-forward: ## port-forward the agent UI (:9090) and the current Spark driver UI (:4040) to localhost (ADR 0022)
	@observability/demo/forward.sh

.PHONY: cerberus
cerberus: ## run one read-only console command locally as cerberus-console-cli (CMD="status"; CMD="--json run latest")
	cd console && uv run --no-project --python 3.12 --with boto3==1.44.23 python -m cerberus_console $(CMD)

.PHONY: status
# The AMP URL is AMP_QUERY_URL, else CERBERUS_AMP_QUERY_URL, else `terraform output` (read-only, 30 s limit).
status: ## READ-ONLY, owner-run: pipeline status from AMP + Step Functions + Athena + newest record (optional AMP_QUERY_URL=<workspace query URL>); needs cerberus-admin credentials to assume cerberus-console-cli
	@CERBERUS_AMP_QUERY_URL="$${AMP_QUERY_URL:-$${CERBERUS_AMP_QUERY_URL:-$$(timeout 30 $(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw prometheus_endpoint 2>/dev/null || true)}}" \
	  $(MAKE) --no-print-directory cerberus CMD=status

# 21.2 (ADR 0037): the local app server. FastAPI and uvicorn install into .venv-app from the
# hash-pinned console/requirements-app*.txt with --require-hashes. Outside the existing
# requirements files, so verify and the other CI jobs never need them.
APP_VENV := .venv-app

.PHONY: app app-live app-server-test app-investigator app-investigator-marks app-investigator-live app-web inv-token eval-inv console-bedrock-runtime-test
app: web-build ## OFFLINE, local only: serve the local app on http://127.0.0.1:8765/ with recorded data, read only, the web build in console/web/dist (PORT=8765; builds it first; installs hash-pinned deps into .venv-app)
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt
	cd console && ../$(APP_VENV)/bin/python -m cerberus_app --port $${PORT:-8765}

app-live: web-build ## LIVE READ-ONLY, owner-run, local only: like app, but reads live sources through the console dispatch; refuses unless AWS_ACCESS_KEY_ID starts ASIA and AWS_SESSION_TOKEN is set (see console/cerberus_app/README.md)
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt -r console/requirements-app-live.txt
	cd console && ../$(APP_VENV)/bin/python -m cerberus_app --live --port $${PORT:-8765}

app-investigator: web-build ## OFFLINE, local only: like app, plus the token-checked investigator routes with the FAKE model (ADR 0039, 21.11a); writes under ~/.cerberus; synthetic text only
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt
	cd console && PYTHONPATH=../agents ../$(APP_VENV)/bin/python -m cerberus_app --investigator --port $${PORT:-8765}

app-investigator-marks: web-build ## OFFLINE, local only: the investigator with the owner decision marks ON (ADR 0045), fake model, loopback only
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt
	cd console && PYTHONPATH=../agents ../$(APP_VENV)/bin/python -m cerberus_app --investigator --decisions --port $${PORT:-8765}

app-web: app-investigator ## OFFLINE, local only: an alias of app-investigator (the web build is the default frontend, ADR 0040 D8); kept for existing commands

app-investigator-live: web-build ## LIVE READ-ONLY, owner-run, local only: app-investigator plus the live AWS views (ADR 0041 D3); refuses unless AWS_ACCESS_KEY_ID starts ASIA and AWS_SESSION_TOKEN is set; fake model; synthetic text only
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt -r console/requirements-app-live.txt
	cd console && PYTHONPATH=../agents ../$(APP_VENV)/bin/python -m cerberus_app --live --investigator --port $${PORT:-8765}

.PHONY: serve
serve: web-build ## OFFLINE, local only: the investigator server with the FAKE model on 127.0.0.1; `make serve ARGS='<directory> --port N'`
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt
	cd console && PYTHONPATH=../agents ../$(APP_VENV)/bin/python -m cerberus_app serve $(ARGS)

.PHONY: service
service: ## OFFLINE, local only: the shared service (FAKE model); `make service ARGS='start'`, 'set disabled true' or 'unset disabled'
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app.txt
	cd console && PYTHONPATH=../agents ../$(APP_VENV)/bin/python -m cerberus_app service $(ARGS)

inv-token: ## OFFLINE: print the investigator token of the last app-investigator start (a secret; print it only when you need to paste it)
	@cat "$$HOME/.cerberus/console.token" && echo

app-server-test: ## OFFLINE: the Python server tests (headers, Host, Origin, ids, bind, hostile corpus, freeze closure) with the hash-pinned test deps
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app-test.txt
	cd console && CERBERUS_REQUIRE_APP=1 ../$(APP_VENV)/bin/python -m pytest -q tests/test_app_server.py tests/test_app_live.py tests/test_app_closure.py tests/test_investigator.py tests/test_hostile_fixture.py tests/test_decisions.py tests/test_policy.py tests/test_openapi_release.py tests/test_model_gate.py tests/test_core_wiring.py tests/test_bedrock_adapter.py tests/test_live_path.py tests/test_eval_inv.py tests/test_house_rules_app.py tests/test_house_rules_route.py tests/test_hunt_adapter_errors.py tests/test_hunt_adapter_eval.py tests/test_hunt_adapter_files.py tests/test_hunt_adapter_gates.py tests/test_hunt_adapter_server.py tests/test_hunt_support.py tests/test_hunt_fuzz_routes.py tests/test_hunt_auth_matrix.py tests/test_hunt_planted.py tests/test_hunt_limits.py tests/test_hunt_concurrency.py tests/test_hunt_stateful.py tests/test_hunt_masking.py tests/test_hunt_perf.py tests/test_service.py tests/test_standalone.py

# 21.11e prework (ADR 0039 D7): the offline eval and injection harness on the fake model, $0. It is not part of the server.
eval-inv: ## OFFLINE, fake model, $0: run the 20 scripted sessions and the injection suite on FakeAdapter (console/eval_inv); refuses when the pass rules differ from rules.sha256
	@test -x $(APP_VENV)/bin/python || uv venv -q --python 3.12 $(APP_VENV)
	@uv pip install -q --python $(APP_VENV)/bin/python --require-hashes -r console/requirements-app-test.txt
	cd console && PYTHONPATH=../agents ../$(APP_VENV)/bin/python -m eval_inv

# 21.11e milestone 2 item 4 (ADR 0039 D5, D6): the real Bedrock runtime package and its tests, in
# their own venv. boto3 is pinned in console/requirements-bedrock-runtime.txt (hash-pinned). The app
# venv and the default tests never import it. The tests use botocore's Stubber and fakes only.
BEDROCK_VENV := .venv-bedrock-runtime

console-bedrock-runtime-test: ## OFFLINE, no AWS: the real Bedrock runtime package and its wiring tests (botocore Stubber, no network) in .venv-bedrock-runtime with the hash-pinned boto3
	@test -x $(BEDROCK_VENV)/bin/python || uv venv -q --python 3.12 $(BEDROCK_VENV)
	@uv pip install -q --python $(BEDROCK_VENV)/bin/python --require-hashes -r console/requirements-app-test.txt -r console/requirements-bedrock-runtime.txt
	cd console && CERBERUS_REQUIRE_APP=1 CERBERUS_REQUIRE_BEDROCK_RUNTIME=1 ../$(BEDROCK_VENV)/bin/python -m pytest -q tests/test_bedrock_runtime.py tests/test_bedrock_runtime_wiring.py tests/test_hunt_runtime_config.py tests/test_hunt_runtime_errors.py tests/test_hunt_runtime_logs.py tests/test_hunt_runtime_session.py

# 21.10 (ADR 0038): the console container image, built and run locally. Recorded data only, no
# live mode, no push. APP_NETWORK is a dedicated user-defined network, not the default bridge.
# The publish is hard-coded to 127.0.0.1; host and container port are both 8765 (the Host check).
APP_IMAGE := cerberus-console:local
APP_NETWORK := cerberus-console
APP_RUN_FLAGS := --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 256m

.PHONY: app-docker-build app-docker app-docker-smoke
app-docker-build: ## OFFLINE of AWS, Docker: build the console image cerberus-console:local (console/Dockerfile; no push)
	docker build -f console/Dockerfile -t $(APP_IMAGE) .

app-docker: app-docker-build ## LOCAL ONLY, Docker: run the console image on http://127.0.0.1:8765/ with recorded data (Ctrl-C to stop)
	@docker network inspect $(APP_NETWORK) >/dev/null 2>&1 || docker network create $(APP_NETWORK) >/dev/null
	docker run --rm --name cerberus-console --network $(APP_NETWORK) -p 127.0.0.1:8765:8765 $(APP_RUN_FLAGS) $(APP_IMAGE)

app-docker-smoke: app-docker-build ## LOCAL and CI, Docker: build, run and test the console image (ADR 0038 D5), then remove the test container
	APP_IMAGE="$(APP_IMAGE)" APP_NETWORK="$(APP_NETWORK)" APP_RUN_FLAGS="$(APP_RUN_FLAGS)" console/docker_smoke.sh

.PHONY: console-site console-site-preview console-site-publish
console-site: ## build the public landing page into console/site-dist (one same-origin script for the live dashboard link; no AWS; ADR 0024)
	cd console && rm -rf site-dist && uv run --no-project --python 3.12 python -m cerberus_landing build --out site-dist

console-site-preview: ## serve console/site-dist at http://127.0.0.1:8088/ with the edge CSP (run console-site first; no live.json, so the live link stays hidden)
	cd console && uv run --no-project --python 3.12 python -m cerberus_landing.serve --dir site-dist

console-site-publish: console-site ## AWS WRITE, needs approval: publish console/site-dist to the standing edge (owner fallback for console-site.yml)
	console/publish_site.sh console/site-dist \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_site_bucket_name)" \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_distribution_id)" \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_url)"

.PHONY: console-ui-check
console-ui-check: console-site ## OFFLINE, local only, not in CI or verify: headless Chromium (Playwright 1.65.1) at 1280 and 390 px on console/site-dist/console/index.html with the edge CSP (no console error, no CSP violation, no sideways scroll, 44 px targets, theme persists; the service worker, cache list, manifest and offline notice, 19.3)
	cd console && uv run --no-project --python 3.12 --with playwright==1.65.1 python console_ui_check.py --dir site-dist

.PHONY: showcase-snapshot showcase-check explorer-snapshot explorer-check
showcase-snapshot: ## OFFLINE, git only: write observability/showcase/*.json from the run records, with the fail-closed redaction gate (11.2a; no AWS)
	PYTHONPATH=console uv run --no-project --python 3.12 python -m cerberus_landing.showcase --runs observability/scale/runs --out observability/showcase

showcase-check: ## OFFLINE, git only: fail if the committed observability/showcase/*.json are stale (11.2a; no AWS)
	PYTHONPATH=console uv run --no-project --python 3.12 python -m cerberus_landing.showcase --runs observability/scale/runs --out observability/showcase --check

explorer-snapshot: ## OFFLINE, git only: write observability/showcase/explorer.json (run explorer and E1 replay data) with the fail-closed redaction gate (19.1a; no AWS)
	PYTHONPATH=console uv run --no-project --python 3.12 python -m cerberus_landing.explorer

explorer-check: ## OFFLINE, git only: fail if the committed observability/showcase/explorer.json is stale or hand-edited (19.1a; no AWS)
	PYTHONPATH=console uv run --no-project --python 3.12 python -m cerberus_landing.explorer --check

.PHONY: security-snapshot security-check
# Inputs are files you made by hand (see observability/showcase/README.md). A tool with no file is
# written as ran: false. Nothing is committed for you. SEC_ARGS holds the --pip-audit, --bun-audit,
# --codeql, --playwright, --tool-version and --tool-exit flags.
security-snapshot: ## OFFLINE: write observability/showcase/security.json from tool result files (SEC_ARGS="--pip-audit f.json --bun-audit b.json ..."), gated, atomic, never auto-committed (21.9f; no AWS)
	PYTHONPATH=console uv run --no-project --python 3.12 python -m cerberus_landing.security --commit-sha "$$(git rev-parse HEAD)" $(SEC_ARGS)

security-check: ## OFFLINE: fail unless the committed observability/showcase/security.json passes the security gate (21.9f; no AWS); also run in make verify
	PYTHONPATH=console uv run --no-project --python 3.12 python -m cerberus_landing.security --check

# Lane D: the bun audit row. The collector runs `bun audit --json` in console/ (needs the npm
# registry audit endpoint: it sends package names and versions there) and writes a counts-only
# file. It is report-only; nothing is committed.
BUN_AUDIT_OUT ?= /tmp/cerberus-bun-audit.json
.PHONY: security-collect-bun
security-collect-bun: ## LIVE, not in verify: run bun audit --json in console/ (needs bun and the npm registry) and write counts only to BUN_AUDIT_OUT; ran: false with a reason if bun fails (21.9 lane D)
	PYTHONPATH=console uv run --no-project --python 3.12 python orchestration/bun_audit_collect.py --out "$(BUN_AUDIT_OUT)"

.PHONY: fmt
fmt: ## terraform fmt across the whole terraform/ tree
	$(TF_BIN) fmt -recursive terraform/

.PHONY: clean clean-worktree
clean: ## Remove local Terraform working state (not remote state)
	find terraform -type d -name ".terraform" -prune -exec rm -rf {} +

# Only the per-env .terraform folders of THIS worktree. Never state, tfvars or the shared plugin cache.
clean-worktree: ## remove regenerable Terraform build output of THIS worktree (terraform/envs/*/.terraform only; console/node_modules and console/web/dist are NOT removed)
	@root="$$(git rev-parse --show-toplevel 2>/dev/null)" || root=""; \
	test -n "$$root" -a -d "$$root/terraform/envs" || { echo "clean-worktree: cannot find the repo root; nothing removed"; exit 1; }; \
	cd "$$root" && find terraform/envs -mindepth 2 -maxdepth 2 -type d -name .terraform -print -exec rm -rf {} + && echo "clean-worktree: done"

.PHONY: console-terminal console-terminal-preview console-terminal-publish
console-terminal: ## build the terminal page into console/terminal-dist (plain DOM terminal, no AWS; ADR 0024 amendment 2026-11-12)
	cd console && rm -rf terminal-dist && uv run --no-project --python 3.12 python -m cerberus_terminal build --out terminal-dist

console-terminal-preview: ## serve console/terminal-dist at http://127.0.0.1:8089/terminal/index.html with the edge CSP (run console-terminal first; no config.json, so it shows "not configured")
	cd console && uv run --no-project --python 3.12 python -m cerberus_terminal.serve --dir terminal-dist

console-terminal-publish: console-terminal ## AWS WRITE, needs approval: publish console/terminal-dist to the standing edge (owner fallback for console-terminal.yml)
	console/publish_terminal.sh console/terminal-dist \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_site_bucket_name)" \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_distribution_id)" \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_url)" \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_client_id)" \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_auth_domain)"

.PHONY: console-artifacts
console-artifacts: ## AWS WRITE, needs approval: stage the pinned Grafana tarball and AMP plugin in the private artifacts/ prefix of the site bucket (once per version)
	observability/grafana/console/stage_artifacts.sh \
	  "$$($(TF_BIN) -chdir=$(TF_STANDING_DIR) output -raw console_site_bucket_name)"

.PHONY: slo
slo: ## READ-ONLY, OFFLINE, no AWS: SLO 1 (trailing 20 runs) and the 90-day share from observability/scale/runs/*.json; fails closed on a bad record (10.5)
	python3 observability/scale/slo_report.py

.PHONY: traceability traceability-check
traceability: ## Regenerate observability/showcase/history.json and docs/traceability.md (git only, no AWS)
	python3 tools/traceability/generate.py

traceability-check: ## Fail if the traceability files are stale or a link dangles (what CI runs)
	python3 tools/traceability/generate.py --check

# 21.21 (S1): one version for the product. VERSION, the names table, CHANGELOG and the
# console versions. Stdlib only, offline.
.PHONY: version-check version-sync
version-check: ## OFFLINE: fail when VERSION, the names table, CHANGELOG or the console versions disagree (verify and CI run it)
	python3 tools/version/check.py check

version-sync: ## OFFLINE: write the console package versions and version.gen.ts from VERSION (no network)
	python3 tools/version/check.py sync

# 17.3b (ADR 0030): the per-session launch edge. The 17.4 targets sit between
# launch-plan and launch-function-test; launch-exercise (17.5) goes at the end of the file.
.PHONY: launch-plan launch-function-test
launch-plan: ## READ-ONLY, owner-run: init dev-launch against the shared state backend, then terraform plan with no load generator (applies nothing)
	@mkdir -p $(TF_PLUGIN_CACHE_DIR) && TF_BIN=$(TF_BIN) orchestration/launch_init.sh && \
	$(TF_BIN) -chdir=$(TF_LAUNCH_DIR) plan -var create_load_gen=false

# 17.4 (ADR 0030): the launch session tooling. Pass flags with ARGS, for
# example `make launch-session SCENARIO=bcd MINUTES=90 ARGS=--yes`. SCENARIO,
# MINUTES, PREWARM and HOLD reach the script through the environment.
.PHONY: launch-baseline launch-session launch-collect launch-check launch-destroy launch-test
launch-baseline: ## READ-ONLY (Cost Explorer), owner-run once before Run A: write launch/cost_baseline.json (November Usage through 11-24, credits excluded)
	python3 launch/ledger.py baseline

launch-session: ## AWS WRITE, owner-run: one launch session (SCENARIO, MINUTES, PREWARM, HOLD; ARGS=--dry-run prints the plan and calls nothing)
	@TF_BIN=$(TF_BIN) orchestration/launch_session.sh $(ARGS)

launch-collect: ## AWS WRITE (bronze), owner-run: copy the CDN logs of RUN_ID (read from the environment) to bronze (checked against the field allowlist first; repeatable)
	@orchestration/launch_collect.sh

launch-check: ## READ-ONLY: report 0 for every launch resource; exit 1 on any leftover or unreadable value
	@TF_BIN=$(TF_BIN) orchestration/launch_check.sh

launch-destroy: ## AWS WRITE, owner-run: stage 1 (leftover cookie parameter) and stage 2 destroy of dev-launch, then launch-check. Needs no shell state
	@TF_BIN=$(TF_BIN) orchestration/launch_destroy.sh

launch-test: ## offline: pytest of the launch tooling (stubs aws, terraform, openssl, k6 and curl on PATH)
	uv run --no-project --python 3.12 --with pytest==9.2.0 --with sqlglot==30.35.0 python -m pytest -q launch/tests

# 17.7: the launch results. The two pulls are read-only and owner-run; the render
# reads the files they write and needs no AWS.
.PHONY: launch-pull-results launch-pull-cost launch-results-render
launch-pull-results: ## READ-ONLY (Athena), owner-run: pull the gold marts into observability/launch/extracts/ (SESSION= one or more run ids separated by spaces, EXERCISE= the exercise run id)
	@printf '%s\n' "$$SESSION $$EXERCISE" | grep -Eqx '[a-z0-9-]+( [a-z0-9-]+)+' \
	  || { echo "SESSION= (one or more run ids) and EXERCISE= are required, as [a-z0-9-] ids"; exit 2; }
	set -f; args=""; for s in $$SESSION; do args="$$args --session $$s"; done; \
	  uv run -q --no-project --python 3.12 --with boto3==1.44.23 \
	  python launch/results_pull.py results $$args --exercise "$$EXERCISE"

launch-pull-cost: ## READ-ONLY (Cost Explorer), owner-run: write observability/launch/extracts/cost.json (November Usage total and daily cost by service; needs ce:GetCostAndUsage)
	AWS_PROFILE=cerberus-admin uv run -q --no-project --python 3.12 --with boto3==1.44.23 \
	  python launch/results_pull.py cost

launch-results-render: ## OFFLINE, no AWS: render docs/launch-day-results.md and docs/img/launch/*.svg from the run records, ledger and extracts
	python3 launch/results_render.py

launch-function-test: ## offline: node tests of the /license Function and the launch edge Terraform (no AWS, no network)
	node --test terraform/modules/launch_edge/function/license.test.mjs terraform/modules/launch_edge/static.test.mjs

# 17.5 (ADR 0030): the downloads telemetry exercise. Owner-run: it applies
# dev-compute, then destroys it before dbt and data quality. The other launch-*
# targets belong to 17.4.
.PHONY: launch-exercise
launch-exercise: ## OWNER-RUN, AWS: apply dev-compute -> generate downloads events -> silver -> destroy -> dbt marts -> data quality (orchestration/launch_exercise.sh; ARGS="--generate 1000000"; fails closed without the spend guard)
	orchestration/launch_exercise.sh $(ARGS)

# 18.4 (ADR 0032 Decisions 2, 3 and 8): the E1 rtr generator, laptop only, no AWS.
# The salt is read by the script from E1_SALT or ~/.cerberus/e1-salt. It is never
# a Makefile variable and never on a command line.
.PHONY: rtr-dev rtr-sealed rtr-calibrate
rtr-calibrate: ## SLOW (about 25 to 30 min; about 6 min a 2M set), local, no AWS: dev + 3 throwaway sealed-shaped sets at 2M, score baselines B0/B1, write docs/engagements/e1-rtr/calibration.json (work dir ~/.cache/cerberus-rtr-cal, needs about 3 GB disk)
	python3 transform/rtr/calibrate.py

rtr-dev: ## OFFLINE, no AWS: dev rtr set (committed dev seed, run id e1-dev-001) in /tmp/cerberus-rtr-dev, deleted first; its truth goes under ~/.cerberus (PAYMENTS=20000)
	@PAYMENTS="$${PAYMENTS:-20000}"; $(call RTR_DIGITS_GUARD,rtr-dev) && rm -rf /tmp/cerberus-rtr-dev && python3 transform/rtr/generate_rtr.py --mode dev --out /tmp/cerberus-rtr-dev --payments "$$PAYMENTS"

rtr-sealed: ## OWNER-RUN, OFFLINE: sealed rtr set; needs E1_SALT in the environment or ~/.cerberus/e1-salt, RUN_ID=<id> and OUT=<dir> (PAYMENTS=2000000)
	@$(call RTR_RUN_ID_GUARD,rtr-sealed)
	@test -n "$$OUT" || { echo "rtr-sealed: set OUT=<dir>"; exit 1; }
	@test -n "$$E1_SALT" -o -f "$$HOME/.cerberus/e1-salt" || { echo "rtr-sealed: set E1_SALT in the environment or write ~/.cerberus/e1-salt"; exit 1; }
	@PAYMENTS="$${PAYMENTS:-2000000}"; $(call RTR_DIGITS_GUARD,rtr-sealed) && python3 transform/rtr/generate_rtr.py --mode sealed --run-id "$$RUN_ID" --out "$$OUT" --payments "$$PAYMENTS"

# 18.6 (ADR 0032 Decision 4): the E1 silver and gold, a separate dbt project in
# transform/dbt_rtr. rtr-dbt-parse and rtr-dbt-test are offline (no AWS, no
# credentials). PR B adds the owner-run targets rtr-upload, rtr-load, rtr-silver and
# rtr-gold; none is called from verify.sh or any workflow. They need
# KELVORA_BRONZE_BUCKET (and the silver and gold bucket variables for dbt) in the
# environment, and AWS credentials. Order: rtr-upload, rtr-load, rtr-silver, rtr-gold.
# PR C adds the owner-run, read-only targets rtr-dq, rtr-reconcile and rtr-residency (also
# not in verify.sh or any workflow) and the offline rtr-checks-test. Owner order after
# rtr-gold: rtr-dq, rtr-reconcile, rtr-residency. rtr-residency needs KELVORA_BRONZE_BUCKET,
# KELVORA_SILVER_BUCKET and KELVORA_GOLD_BUCKET.
.PHONY: rtr-dbt-parse rtr-dbt-test rtr-upload rtr-load rtr-silver rtr-gold rtr-dq rtr-reconcile rtr-residency rtr-checks-test
rtr-dbt-parse: ## OFFLINE, no AWS: dbt parse of transform/dbt_rtr with the CI profile, then check the models, tests and silver config in the manifest
	DBT="uv run --no-project --python 3.12 --with-requirements requirements.txt dbt" transform/dbt_rtr/check_parse.sh

rtr-dbt-test: ## OFFLINE, no AWS: render every transform/dbt_rtr model (is_incremental on and off), parse with sqlglot, and run the Python reference of silver, gold and the data-quality rules on a small generator sample
	uv run --no-project --python 3.10 --with pytest==9.2.0 --with sqlglot==30.35.0 --with jinja2==3.1.6 --with PyYAML==6.0.4 python -m pytest -q transform/rtr/tests/test_dbt_rtr.py

RTR_VARS ?= /tmp/rtr_run_ids.json
export RTR_VARS
RTR_DBT = uv run --no-project --python 3.12 --with-requirements transform/dbt_rtr/requirements.txt dbt

rtr-upload: ## OWNER-RUN, AWS WRITE (S3): sync the part files of OUT=<dir> to the bronze bucket (KELVORA_BRONZE_BUCKET, ca-central-1), then upload _manifest.json last; needs RUN_ID and OUT
	@$(call RTR_RUN_ID_GUARD,rtr-upload)
	@test -n "$$OUT" || { echo "rtr-upload: set OUT=<dir>"; exit 1; }
	@test -n "$$KELVORA_BRONZE_BUCKET" || { echo "rtr-upload: set KELVORA_BRONZE_BUCKET"; exit 1; }
	@test -f "$$OUT/rtr_bulk/run_id=$$RUN_ID/_manifest.json" || { echo "rtr-upload: no manifest under OUT for this RUN_ID"; exit 1; }
	aws s3 sync "$$OUT/rtr_bulk/run_id=$$RUN_ID/" "s3://$$KELVORA_BRONZE_BUCKET/rtr_bulk/run_id=$$RUN_ID/" --region ca-central-1 --exclude "*" --include "dt=*/part-*.json"
	aws s3 cp "$$OUT/rtr_bulk/run_id=$$RUN_ID/_manifest.json" "s3://$$KELVORA_BRONZE_BUCKET/rtr_bulk/run_id=$$RUN_ID/_manifest.json" --region ca-central-1

rtr-load: ## OWNER-RUN, READ-ONLY (S3): check the bronze files of RUN_ID=<id> against their manifest (count, size, bytes, events) and write $(RTR_VARS) only on a pass; needs KELVORA_BRONZE_BUCKET
	@$(call RTR_RUN_ID_GUARD,rtr-load)
	@test -n "$$KELVORA_BRONZE_BUCKET" || { echo "rtr-load: set KELVORA_BRONZE_BUCKET"; exit 1; }
	uv run --no-project --python 3.10 --with boto3 python transform/rtr/rtr_load.py --run-id "$$RUN_ID" --region ca-central-1 --vars-out "$$RTR_VARS"

rtr-silver: ## OWNER-RUN, AWS WRITE (Athena, S3): dbt build of the rtr_events silver model for the run ids in $(RTR_VARS); refuses unless rtr-load wrote that file
	@test -f "$$RTR_VARS" || { echo "rtr-silver: no vars file at RTR_VARS; run make rtr-load first"; exit 1; }
	$(RTR_DBT) build --select rtr_events --indirect-selection cautious --vars "$$(cat "$$RTR_VARS")" --project-dir transform/dbt_rtr --profiles-dir transform/dbt_rtr

rtr-checks-test: ## OFFLINE, no AWS, no boto3: fake-client tests of rtr_athena, rtr_data_quality, reconcile and residency_check, and sqlglot parse of their queries
	uv run --no-project --python 3.10 --with pytest==9.2.0 --with sqlglot==30.35.0 python -m pytest -q transform/rtr/tests/test_rtr_athena_checks.py

# Order matters: rtr-gold reads the silver table that rtr-silver builds; run rtr-silver first.
rtr-gold: ## OWNER-RUN, AWS WRITE (Athena, S3): dbt build of the rtr gold marts for the run ids in $(RTR_VARS); refuses unless rtr-load wrote that file
	@test -f "$$RTR_VARS" || { echo "rtr-gold: no vars file at RTR_VARS; run make rtr-load first"; exit 1; }
	$(RTR_DBT) build --select marts --vars "$$(cat "$$RTR_VARS")" --project-dir transform/dbt_rtr --profiles-dir transform/dbt_rtr

rtr-dq: ## OWNER-RUN, READ-ONLY (Athena): the live data-quality checks on the rtr silver and gold for RUN_ID=<id>; counts only, exit 3 on any violation
	@$(call RTR_RUN_ID_GUARD,rtr-dq)
	uv run --no-project --python 3.10 --with boto3 python transform/rtr/rtr_data_quality.py --run-id "$$RUN_ID" --region ca-central-1

rtr-reconcile: ## OWNER-RUN, READ-ONLY (S3 get and list, Athena): reconcile manifest, bronze, silver and gold for RUN_ID=<id>; writes docs/engagements/e1-rtr/reconciliation-<id>.json (counts only); needs KELVORA_BRONZE_BUCKET
	@$(call RTR_RUN_ID_GUARD,rtr-reconcile)
	@test -n "$$KELVORA_BRONZE_BUCKET" || { echo "rtr-reconcile: set KELVORA_BRONZE_BUCKET"; exit 1; }
	uv run --no-project --python 3.10 --with boto3 python transform/rtr/reconcile.py --run-id "$$RUN_ID" --region ca-central-1

rtr-residency: ## OWNER-RUN, READ-ONLY (S3, Glue, Athena, Lambda, API Gateway, tagging, EC2): check the E1 data stays in ca-central-1; needs KELVORA_BRONZE_BUCKET, KELVORA_SILVER_BUCKET, KELVORA_GOLD_BUCKET; no RUN_ID
	@test -n "$$KELVORA_BRONZE_BUCKET" -a -n "$$KELVORA_SILVER_BUCKET" -a -n "$$KELVORA_GOLD_BUCKET" || { echo "rtr-residency: set KELVORA_BRONZE_BUCKET, KELVORA_SILVER_BUCKET and KELVORA_GOLD_BUCKET"; exit 1; }
	uv run --no-project --python 3.10 --with boto3 python transform/rtr/residency_check.py --region ca-central-1

# 18.7 (ADR 0032 Decision 7): the rules API package. Copies handler.py, rules.py and the
# snapshot into the customer root's .build/package/ (git-ignored). The snapshot comes
# from SNAPSHOT=<path> (default ~/.cerberus/e1-snapshot/snapshot.json.gz, built by
# build_snapshot.py) and is never committed. Offline, no AWS.
.PHONY: fraud-package
fraud-package: ## OFFLINE, no AWS: copy the rules API (handler.py, rules.py, snapshot.json.gz) into terraform/envs/customer-kelvora/.build/package/ (SNAPSHOT=<path>)
	@snap="$(or $(SNAPSHOT),$$HOME/.cerberus/e1-snapshot/snapshot.json.gz)"; \
	test -f "$$snap" || { echo "fraud-package: no snapshot at $$snap; run transform/rtr/fraud_api/build_snapshot.py first"; exit 1; }; \
	rm -rf $(TF_CUSTOMER_DIR)/.build/package && mkdir -p $(TF_CUSTOMER_DIR)/.build/package && \
	cp transform/rtr/fraud_api/handler.py transform/rtr/fraud_api/rules.py $(TF_CUSTOMER_DIR)/.build/package/ && \
	cp "$$snap" $(TF_CUSTOMER_DIR)/.build/package/snapshot.json.gz && \
	ls -l $(TF_CUSTOMER_DIR)/.build/package

# 18.7 PR2: the k6 latency test of the rules API (runbook docs/engagements/e1-rtr/o3-fraud-api-runbook.md).
# These targets read their inputs from the environment ($$VAR), never as text in the
# shell line. fraud-k6-test and fraud-latency are offline. The other two are owner-run,
# are not called by verify.sh or any workflow, and need AWS_PROFILE (cerberus-admin).
# Credentials come from `aws configure export-credentials`, evaluated in the shell.
.PHONY: fraud-k6-test fraud-k6-warm fraud-k6-cold fraud-latency
fraud-k6-test: ## OFFLINE, no AWS: the k6 SigV4 signer and fraud_score.js against a local stub server, plus the payload and latency tools (needs k6)
	uv run --no-project --python 3.12 --with pytest==9.2.0 python -m pytest -q launch/tests/test_fraud_k6.py launch/tests/test_fraud_tools.py

fraud-k6-warm: ## OWNER-RUN, AWS CALLS (signed requests to the API, about 18000 in 6 minutes): k6 warm run, 60 s warm-up then 5 min at RATE=50; needs API_URL=<https://host> CONFIRM=yes and AWS_PROFILE
	@test "$$CONFIRM" = yes || { echo "fraud-k6-warm: set CONFIRM=yes"; exit 1; }
	@echo "$$API_URL" | grep -Eq '^https://[A-Za-z0-9.-]+/?$$' || { echo "fraud-k6-warm: set API_URL=https://<host> (no path)"; exit 1; }
	@echo "$${RATE:-50}" | grep -Eq '^[0-9]{1,3}$$' || { echo "fraud-k6-warm: bad RATE"; exit 1; }
	@tmp="$$(mktemp -d)" && trap 'rm -rf "$$tmp"' EXIT && \
	python3 launch/fraud_payloads.py --count 5000 --seed 1 --out "$$tmp/payloads.json" && \
	eval "$$(aws configure export-credentials --format env)" && \
	PHASE=warm PAYLOADS_FILE="$$tmp/payloads.json" AWS_REGION=ca-central-1 k6 run --quiet launch/k6/fraud_score.js

fraud-k6-cold: ## OWNER-RUN, AWS WRITE (Lambda configuration): N=20 forced cold starts (changes COLD_NONCE, waits, one signed request each; N is 1 to 50); needs API_URL=<https://host> CONFIRM=yes and AWS_PROFILE
	@echo "$${N:-20}" | grep -Eq '^[0-9]{1,2}$$' || { echo "fraud-k6-cold: N must be 1 to 50"; exit 1; }
	@echo "$$API_URL" | grep -Eq '^https://[A-Za-z0-9.-]+/?$$' || { echo "fraud-k6-cold: set API_URL=https://<host> (no path)"; exit 1; }
	N="$${N:-20}" launch/fraud_cold.sh

fraud-latency: ## OFFLINE, no AWS: server p50/p95/p99 from an access-log JSON-lines file, EVENTS=<file> (optional REPORTS=<file>, WINDOW_START=<ms>, WINDOW_END=<ms>; INIT=1 reads REPORT lines and counts Init Duration)
	@test -n "$$EVENTS" || { echo "fraud-latency: set EVENTS=<file>"; exit 1; }
	@echo "$$EVENTS" | grep -Eq '^[A-Za-z0-9_./~-]+$$' || { echo "fraud-latency: bad EVENTS path"; exit 1; }
	@test -f "$$EVENTS" || { echo "fraud-latency: no such file"; exit 1; }
	@case "$$WINDOW_START$$WINDOW_END" in *[!0-9]*) echo "fraud-latency: WINDOW_START and WINDOW_END are epoch milliseconds (digits)"; exit 1;; esac
	@test -z "$$REPORTS" || echo "$$REPORTS" | grep -Eq '^[A-Za-z0-9_./~-]+$$' || { echo "fraud-latency: bad REPORTS path"; exit 1; }
	@if [ -n "$$INIT" ]; then python3 launch/fraud_latency.py "$$EVENTS" --init-count; else \
	python3 launch/fraud_latency.py "$$EVENTS" $${REPORTS:+--reports "$$REPORTS"} $${WINDOW_START:+--window-start "$$WINDOW_START"} $${WINDOW_END:+--window-end "$$WINDOW_END"}; fi

# 18.5 (ADR 0032 Decision 5): the E1 customer root, human-run, never CI. The
# root is in ca-central-1; only its state backend is in us-east-1. The plan needs
# TF_VAR_alert_email, TF_VAR_inference_profile_id, TF_VAR_bedrock_source_region and
# TF_VAR_routed_regions (a JSON list) in the environment; none has a default.
# customer-plan writes .build/plan.out (it holds the alert email in plaintext;
# .build/ is gitignored) and, only when customer_plan_check.py passes, the marker
# .build/plan.ok. customer-apply applies that saved plan and nothing else, and
# refuses when the marker is missing or older than a .tf or .py file of the root.
# customer-clean deletes both files; apply deletes them after it succeeds.
# customer-destroy needs the four TF_VAR values too (the variables have no
# defaults and the validations run). Destroy does not depend on their values
# (reasoned from how Terraform destroys, not tested: unverified), so it fills any
# unset one with a placeholder: nothing needs exporting for a teardown.
.PHONY: customer-plan customer-apply customer-destroy customer-check customer-clean
customer-plan: ## READ-ONLY, owner-run: init customer-kelvora, plan, then fail on any resource or provider outside ca-central-1 (applies nothing)
	@rm -f $(TF_CUSTOMER_DIR)/.build/plan.ok && \
	mkdir -p $(TF_PLUGIN_CACHE_DIR) && TF_BIN=$(TF_BIN) orchestration/customer_init.sh && \
	mkdir -p $(TF_CUSTOMER_DIR)/.build && \
	$(TF_BIN) -chdir=$(TF_CUSTOMER_DIR) plan -out=.build/plan.out && \
	$(TF_BIN) -chdir=$(TF_CUSTOMER_DIR) show -json .build/plan.out | python3 orchestration/customer_plan_check.py && \
	touch $(TF_CUSTOMER_DIR)/.build/plan.ok

# The next two WRITE to AWS. Owner-run only, and only after the E1 policy
# (PR2) is pasted at root and the December exception is recorded (ADR 0032
# Actions 1 and 2). No agent runs them.
customer-apply: ## AWS WRITE, owner-run only: apply the saved customer-kelvora plan (run customer-plan first; refuses a stale or unchecked plan)
	@test -f $(TF_CUSTOMER_DIR)/.build/plan.out -a -f $(TF_CUSTOMER_DIR)/.build/plan.ok || { echo "customer-apply: run make customer-plan first (no checked plan)"; exit 1; }
	@test -z "$$(find $(TF_CUSTOMER_DIR) -path '*/.build' -prune -o -type f \( -name '*.tf' -o -name '*.py' \) -newer $(TF_CUSTOMER_DIR)/.build/plan.ok -print)" || { echo "customer-apply: a file changed after the plan; run make customer-plan again"; exit 1; }
	@mkdir -p $(TF_PLUGIN_CACHE_DIR) && TF_BIN=$(TF_BIN) orchestration/customer_init.sh && \
	$(TF_BIN) -chdir=$(TF_CUSTOMER_DIR) apply .build/plan.out && \
	rm -f $(TF_CUSTOMER_DIR)/.build/plan.out $(TF_CUSTOMER_DIR)/.build/plan.ok

customer-destroy: ## AWS WRITE, owner-run only: destroy customer-kelvora (the teardown to $0); run customer-check after it
	@mkdir -p $(TF_PLUGIN_CACHE_DIR) && TF_BIN=$(TF_BIN) orchestration/customer_init.sh && \
	TF_VAR_alert_email="$${TF_VAR_alert_email:-destroy-placeholder}" \
	TF_VAR_inference_profile_id="$${TF_VAR_inference_profile_id:-us.destroy-placeholder}" \
	TF_VAR_bedrock_source_region="$${TF_VAR_bedrock_source_region:-ca-central-1}" \
	TF_VAR_routed_regions="$${TF_VAR_routed_regions:-[\"us-east-1\"]}" \
	$(TF_BIN) -chdir=$(TF_CUSTOMER_DIR) destroy

customer-env: ## READ-ONLY, no AWS call: print export lines (bucket names, API_URL) from the customer-kelvora Terraform outputs; use: eval "$$(make -s customer-env)"
	@$(TF_BIN) -chdir=$(TF_CUSTOMER_DIR) output -json | python3 orchestration/customer_env.py

customer-clean: ## OFFLINE: delete the saved customer-kelvora plan and its marker (the plan holds the alert email in plaintext)
	rm -f $(TF_CUSTOMER_DIR)/.build/plan.out $(TF_CUSTOMER_DIR)/.build/plan.ok

customer-check: ## READ-ONLY: 0 resources tagged engagement=e1 in every Region and 0 roles named cerberus-kelvora-*; exit 1 on any leftover or unreadable value
	@orchestration/customer_check.sh
