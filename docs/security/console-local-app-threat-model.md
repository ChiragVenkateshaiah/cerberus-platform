# Threat model: the Cerberus Console local app

Scope: the local product app in `console/app` (React) and `console/cerberus_app` (FastAPI on 127.0.0.1), ADR 0037. Method: STRIDE, one row per control. Status: written for step 21.9h. This is a list of controls I added and tested, not a claim that the app is safe. The Security checks screen and `security.json` (steps 21.9f and 21.9g) are planned, not built, and nothing here depends on them.

## Assets

- A1. Recorded data: the run records and replay windows the app serves. They are public-safe by design, but they must show as text and never run.
- A2. AWS session credentials, only in the opt-in `--live` mode (step 21.6). Not present in the default recorded mode.
- A3. The laptop that runs the app.
- A4. The build supply chain: npm and pip packages, the lockfiles, CI.

## Trust boundaries

- B1. Browser to the loopback server (127.0.0.1 only).
- B2. Server to the recorded files on disk.
- B3. Server to the live AWS read path (`--live` only).
- B4. npm and pip supply chain, installed from public registries.
- B5. CI (GitHub Actions) building and testing the code.

## Attackers

- X1. A malicious web page in the same browser (DNS rebinding, cross-site request forgery).
- X2. Hostile record data (a string that tries to run as script or markup).
- X3. A malicious or compromised package.
- X4. A local user or process on the same machine.

## STRIDE table

Test paths are relative to `console/tests/` (Python), `console/app/e2e/` (Playwright) and `console/app/scripts/` (Node). The names were checked to exist when this page was written.

| # | Asset | Boundary | Attacker | Threat (STRIDE) | Control | Proving test | Residual risk |
|---|---|---|---|---|---|---|---|
| 1 | A1, A3 | B1 | X1 | Spoofing: DNS rebinding makes a hostile site talk to the loopback port under its own name | Host guard: only `127.0.0.1` and `localhost` with the right port; a repeated Host or Origin header is refused; fixed 400 | `test_app_server.py::test_wrong_host_is_a_fixed_400`, `::test_a_repeated_host_or_origin_header_is_refused`, `::test_allowed_hosts` | A local process can still send a correct Host header (row 14) |
| 2 | A1, A3 | B1 | X1 | Spoofing, tampering: a cross-site page sends requests (CSRF) | Origin guard: a foreign Origin gets a fixed 403; no CORS headers; a preflight gets no CORS answer | `test_app_server.py::test_foreign_origin_is_a_fixed_403`, `::test_own_origin_is_allowed_and_no_cors_headers`, `::test_preflight_gets_no_cors_answer`; live mode: `test_app_live.py::test_host_and_origin_checks_apply_in_live_mode` | A request with no Origin header (a script, curl) passes by design |
| 3 | A1, A2 | B1 | X1 | Tampering: a state-changing request | Read-only app: every method but GET and HEAD gets a fixed 405 | `test_app_server.py::test_other_methods_give_a_fixed_405` | The app has no write route. A new route needs its own test |
| 4 | A1, A3 | B1 | X1 | Information disclosure: a stack trace or an internal path in an error | Fixed error bodies for 400, 403, 404, 405 and 500; no input is echoed | `test_app_server.py::test_headers_on_a_server_error`, `::test_unknown_ids_give_a_fixed_404`, `::test_hostile_headers_get_fixed_answers`; live mode: `test_app_live.py::test_a_second_server_error_stays_fixed` | A new route could skip the fixed body; each new route needs its own test |
| 5 | A3 | B1 | X2, X1 | Tampering, elevation: script injection in the page (XSS) | CSP with a fresh nonce per response, no `unsafe-inline` or `unsafe-eval`, `frame-ancestors 'none'` | `test_app_server.py::test_nonce_changes_per_response_and_is_in_header_and_html`, `::test_headers_on_every_route`; `csp.spec.ts`: "the CSP header carries a fresh nonce and never unsafe-inline or unsafe-eval" and "control: an inline style without the nonce IS blocked" | The nonce scheme depends on the server. A server bug that reused a nonce would weaken it |
| 6 | A3 | B1 | X2 | Elevation: a string write to a DOM sink (`innerHTML`) | Trusted Types enforced (`require-trusted-types-for 'script'`) | `csp.spec.ts`: "Trusted Types is enforced and the app renders with it: no violation, axe clean" and "control: a string write to innerHTML IS blocked by Trusted Types" | Needs a browser that supports Trusted Types. Others rely on the CSP only |
| 7 | A1, A3 | B2 | X2 | Tampering, elevation: hostile text in a record or id shows as markup or script | Data passes a gate at load and again before serving; ids are checked; React renders text, never HTML | `test_app_server.py::test_data_that_fails_the_gate_stops_the_load`, `::test_loaded_data_passes_the_gate_again`, `::test_hostile_path_ids`, `::test_hostile_query_strings_change_nothing`, `::test_hostile_bodies_are_never_read`; browser: `hostile.spec.ts` "hostile strings in every text slot show as text only", `runs.spec.ts` "hostile strings in every text slot of a run show as text only" | The corpus is finite. A new kind of hostile string is not covered until it is added |
| 8 | A1 | B2 | X4 | Information disclosure: path traversal reads another file | Static files come from an allowlist read once at startup | `test_app_server.py::test_path_traversal_serves_no_file`, `::test_dist_serves_only_allowlisted_files`, `::test_static_bytes_are_read_once_at_startup` | A local user can read the files directly anyway |
| 9 | A3 | B1, B4 | X2, X3 | Elevation: code that writes HTML enters the source | ESLint `react/no-danger` as an error (`console/app/eslint.config.js`); a source scan bans `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(` and `new Function` | `source-scan.test.mjs`: "finds every banned API in a hostile sample" and "finds nothing in console/app/src"; the lint step of the `console-app` job in `.github/workflows/code-ci.yml` | The scan covers `src` only (react-dom itself contains `innerHTML`) and matches text, so it can miss an indirect call. No separate test of the lint rule |
| 10 | A2 | B3 | X4, X2 | Elevation, information disclosure: long-lived or root keys in live mode | Live mode accepts only short-lived `ASIA` session keys with a token and refuses the root user. The refusal never echoes a credential | `test_app_live.py::test_accepts_session_credentials`, `::test_refuses_anything_that_is_not_session_credentials`, `::test_root_credentials_are_refused_with_a_fixed_message`, `::test_main_exits_2_and_never_echoes_a_credential` | Session credentials sit in the environment or shell history of the owner (row 15) |
| 11 | A2 | B3 | X2 | Tampering, disclosure: the live path writes, runs a query or leaks a key | Live reads only status and a loaded run id; no write or query names in the module; a failed gate gives one fixed body | `test_app_live.py::test_only_status_and_run_with_a_loaded_id_reach_dispatch`, `::test_no_write_or_query_names_in_the_live_module`, `::test_a_live_result_that_fails_the_gate_gives_one_fixed_body` | The scope of the session permissions is outside these tests. The owner sets it |
| 12 | A2 | B3 | X1, X4 | Denial of service: a page or loop hammers the AWS read path | A bounded cache, a short memory of failures, a timeout that is not retried at once | `test_app_live.py::test_the_cache_bounds_the_source_calls`, `::test_a_failed_read_is_remembered_briefly`, `::test_a_slow_source_times_out_and_is_not_asked_again` | A determined local process can still cause a few reads |
| 13 | A1, A3 | B1, B2 | X4 | Elevation: the model-based triage code enters the app and widens its reach | A closure test: nothing in the app imports a frozen file, no dynamic import, `create_app` opens nothing under `agents/triage` | `test_app_closure.py::test_the_app_closure_holds_no_frozen_file`, `::test_no_dynamic_imports_in_the_app`, `::test_create_app_opens_nothing_under_agents_triage` | Only imports are checked. Copied code would not be seen |
| 14 | A1, A3 | B1 | X4 | Spoofing, tampering: another local process calls the loopback port | The server binds to loopback only and refuses a non-loopback host argument | `test_app_server.py::test_a_non_loopback_host_argument_is_refused`, `::test_main_binds_loopback_only`, `::test_a_real_socket_is_bound_to_loopback_and_guards_host` | Accepted. Any process on the machine that can open a local socket can reach the port. The app has no login |
| 15 | A2 | B3 | X4 | Information disclosure: credentials in shell history or the process environment; a key in a header or log | Short-lived keys only (row 10); nothing is logged or echoed | `test_app_live.py::test_no_credential_in_any_response_header_or_log` | Accepted. The environment is readable by the same user. Use fresh session keys |
| 16 | A4 | B4 | X3 | Tampering: an install script, or a package from another host, runs code | `npm ci --ignore-scripts` (and `.npmrc`); every lockfile `resolved` URL must start with the npm registry | `check-lockfile.test.mjs`: "rejects a non-registry URL" and "accepts registry URLs and entries without resolved"; the "npm ci --ignore-scripts" step in `.github/workflows/code-ci.yml` (a CI step, no unit test of the flag) | A package from the real registry can still be malicious (row 18) |
| 17 | A4 | B4 | X3 | Tampering: a changed Python package | Hash-pinned requirements installed with `--require-hashes` (`console/requirements-app*.txt`) | The "Install hash-pinned app requirements" step in `.github/workflows/code-ci.yml` (a CI step, no unit test) | A hash pins the file I reviewed, not its safety |
| 18 | A4 | B4 | X3 | Tampering: a dependency flaw (zero-day or known) | `npm audit --omit=dev --audit-level=high` fails the build; the full audit reports only | The "npm audit (production, fails at high)" and "npm audit (full, report only)" steps in `.github/workflows/code-ci.yml` | Dependency zero-days. Planned: CodeQL and `pip-audit` (21.9c), report-only, not merged when this was written |
| 19 | A4 | B5 | X3 | Tampering: a regression in the browser-side controls reaches main | The Playwright browser tests run in CI (job `console-app-e2e`) | The `console-app-e2e` job in `.github/workflows/code-ci.yml` runs all of `console/app/e2e` | Older workflows still pin Actions by tag. The pin PR was deferred by the owner |

## Residual risks, in plain words

- A local process can reach the loopback port. The Host and Origin guards stop web pages, not local programs.
- Dependency zero-days. A scan reports what is known on the day it runs.
- Session credentials can sit in the shell history or the environment in live mode.
- The nonce scheme depends on the server making a new nonce for each response.
- The source scan covers `src` only and matches text. The hostile corpus is finite.
- CodeQL and `pip-audit` are planned as report-only. They will not fail the build. `npm audit` fails the build at high for production packages only.
- Not covered: a malicious browser extension, a compromised laptop, a compromised GitHub account, and the AWS side of live mode.

## Planned, not built

- The Security checks screen and `security.json` (21.9f and 21.9g).
- The CodeQL workflow and `pip-audit` (21.9c).

<!-- Control to test file map (owner check list):
1 Host guard: console/tests/test_app_server.py
2 Origin guard: console/tests/test_app_server.py, console/tests/test_app_live.py
3 405 on non-GET: console/tests/test_app_server.py
4 fixed error bodies: console/tests/test_app_server.py, console/tests/test_app_live.py
5 CSP nonce: console/tests/test_app_server.py, console/app/e2e/csp.spec.ts
6 Trusted Types: console/app/e2e/csp.spec.ts
7 hostile-data corpus: console/tests/test_app_server.py, console/app/e2e/hostile.spec.ts, console/app/e2e/runs.spec.ts
8 static allowlist and traversal: console/tests/test_app_server.py
9 source scan and react/no-danger: console/app/scripts/source-scan.test.mjs (no-danger: console/app/eslint.config.js, run by lint in .github/workflows/code-ci.yml)
10 ASIA-only and not-root: console/tests/test_app_live.py
11 live read-only: console/tests/test_app_live.py
12 live cache and timeout: console/tests/test_app_live.py
13 closure test: console/tests/test_app_closure.py
14 loopback bind: console/tests/test_app_server.py
15 no credential in output: console/tests/test_app_live.py
16 ignore-scripts and lockfile check: console/app/scripts/check-lockfile.test.mjs, .github/workflows/code-ci.yml
17 hash-pinned Python deps: .github/workflows/code-ci.yml (no unit test)
18 npm audit: .github/workflows/code-ci.yml
19 Playwright in CI: .github/workflows/code-ci.yml, console/app/e2e/*.spec.ts
-->
