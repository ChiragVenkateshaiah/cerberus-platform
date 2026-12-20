# Threat model: the local Cerberus console

Status: written 2026-12-18 for step 21.15. Method: STRIDE, one row per control.
Scope: the local console app and its terminal client, as they are in the repository today.

## Summary

- I wrote this threat model myself.
- Each control in the table below has a named test. A row with no test says so.
- No outside person has tested the app. There was no penetration test.
- Tools report. I write only what a tool reported, with the date of the report.
- The tools named here are CodeQL, pip-audit, bun audit and Playwright.
- The snapshot `observability/showcase/security.json` is dated 2026-12-11.
- In that snapshot, only pip-audit ran. It exited 0 and reported zero findings.
- The snapshot also lists CodeQL and the Playwright CSP check. None of them ran. Its `npm-audit` row was renamed to `bun-audit` on 2026-12-19 (lane D). Both are ran:false.
- The snapshot row `bun-audit` reads ran:false (not collected) as of 2026-12-19. Bun audit also runs in the `console-bun.yml` workflow. Its result is not in the snapshot.
- This is a list of controls I added and tested. It is not a claim that the app is protected against attack.

Open items are in the Open list below. The rows marked `open` or `partly` are the open items. Row 19 is `accepted`. Row 22 is not a security control.

## Scope

In scope:

- `console/web`, `console/tui`, `console/client-core`
- `console/cerberus_app`, `console/cerberus_investigator`
- `console/Dockerfile`, `console/docker_smoke.sh`
- `observability/showcase/security.json`
- The CI workflows: `.github/workflows/code-ci.yml`, `.github/workflows/console-bun.yml`, `.github/workflows/security.yml`
- The HTTP server: uvicorn 0.56.0 with h11 0.16.0, under FastAPI 0.167.0 and Starlette 1.10.0 (`console/requirements-app.txt`). The pinned set has no httptools. Request parsing and HEAD handling belong to these libraries (row 26).

Out of scope:

- The public edge (CloudFront and Cognito). The CloudFront module is `terraform/modules/console_edge/main.tf`. The identity table is in `docs/cost-security-summary.md`.
- The real Bedrock model. The investigator uses a fake model only. ADR 0039 gates any real model call (`docs/adr/0039-console-investigator.md`, Decision 8).
- A compromised laptop.
- Browser extensions.
- A malicious process run by the same user. I accept this risk.

Dev-preview servers are in scope as row 23 only. They are `console/cerberus_landing/serve.py` and `console/cerberus_terminal/serve.py`.

## Assets

- A1. The investigator token, `~/.cerberus/console.token`, mode 0600.
- A2. Session files, `~/.cerberus/sessions`, mode 0600. A 24 hour time to live. At most 100 live files.
- A3. The recorded data and `observability/showcase/security.json`.
- A4. The host that runs the app.
- A5. The container image and the build supply chain.
- A6. Short-lived `ASIA` session credentials. Only with `--live`.

## Trust boundaries and routes

The Guard runs first on every request. It is `console/cerberus_app/server.py::Guard`.

- Host: must be `127.0.0.1:PORT`, with exactly one Host header. Otherwise a fixed 400. The Guard checks the header string only. It does not check the client address.
- Origin: if present, must be exactly `http://127.0.0.1:PORT`. Otherwise a fixed 403. If no Origin header is sent, this check does not run.

Routes without a token (GET, plus HEAD where the route allows it; every other method gets a fixed 405):

- `/api/health`, `/api/runs`, `/api/runs/{id}`, `/api/replay/{id}`, `/api/security`
- Static files from the web build

Routes under `/api/inv/`:

- Mounted only with `--investigator`. Never mounted in container mode.
- Every route needs the header `X-Cerberus-Token`. The check is `console/cerberus_investigator/app.py::_authorised`.
- GET: `models`, `sessions`, `sessions/{id}/history`, `sessions/{id}/events` (SSE), `aws/status` (needs `?confirm=1`), `aws/runs`, `aws/cost`.
- POST: `sessions`, `sessions/{id}/turns`, `sessions/{id}/cancel`, `sessions/{id}/delete`.

Trust boundaries:

- B1. Browser to the loopback server. The traffic is plain http.
- B2. Server to the recorded files and the session folder on disk.
- B3. Server to the AWS read path. Only with `--live`.
- B4. npm and pip packages from public registries.
- B5. GitHub Actions and the container build.

## STRIDE table

Paths are repository paths. A name after two colons, placed after a file path, is a symbol in that file. The line number after a symbol is a hint only. A test is either a Python test written as the file path, two colons and the test name, or a quoted test title in a JavaScript, TypeScript or Playwright file.

| # | STRIDE | Threat | Control today (file::symbol, line as a hint only) | Proving test (path::name) | Residual risk | Status |
|---|---|---|---|---|---|---|
| 1 | Spoofing | DNS rebinding: a web page under another host name reaches the loopback port | `console/cerberus_app/server.py::Guard` (line 109): Host must be `127.0.0.1` with the port (`localhost` is refused), one Host header only; fixed 400 | `console/tests/test_app_server.py::test_wrong_host_is_a_fixed_400`; `console/tests/test_investigator.py::test_dns_rebinding_is_refused` | A local program can still send a correct Host header. See row 20. | mitigated |
| 2 | Tampering, Spoofing | Cross-site POST (CSRF) from another web page | `console/cerberus_app/server.py::Guard` (line 109): a foreign Origin gets a fixed 403. No CORS middleware (header comment of `console/cerberus_app/server.py`, line 13) | `console/tests/test_investigator.py::test_a_foreign_origin_is_refused_even_with_the_token`; `console/tests/test_app_server.py::test_preflight_gets_no_cors_answer` | A request with no Origin header passes this check (row 3). | mitigated |
| 3 | Spoofing, Elevation | A request with no Origin header (a script, curl). The token is the only control | `console/cerberus_investigator/app.py::_authorised` (line 240): exactly one `X-Cerberus-Token` header, compared with `hmac.compare_digest`. No token, no route | `console/tests/test_investigator.py::test_no_route_answers_without_the_token`; `console/tests/test_investigator.py::test_the_own_origin_and_no_origin_pass`; `console/tests/test_investigator.py::test_two_token_headers_and_a_token_in_the_url_are_refused` | A process that holds the token acts as the owner. There is no rate limit on bad tokens. The token is 256 bits (`console/cerberus_investigator/store.py::write_token`), so guessing is not practical. A POST with no Origin header needs only the token, because the Guard checks Origin only when the header is present (`console/cerberus_app/server.py::Guard`, line 147). This includes session delete. The token is compared in constant time (`hmac.compare_digest`, `console/cerberus_investigator/app.py::_authorised`, line 242). A missing or wrong token gets a fixed 401 (`console/cerberus_investigator/app.py::_ERRORS`, `unauthorized`). | partly |
| 4 | Information disclosure | A same-user process reads the token file or the session files | `console/cerberus_investigator/store.py::write_token` (line 53): mode 0600, `O_NOFOLLOW`, written then renamed. `console/cerberus_investigator/store.py::_owned_dir` (line 34): folder mode 0700. `make inv-token` prints the token (Makefile target `inv-token`) | `console/tests/test_investigator.py::test_the_token_file`; `console/tests/test_investigator.py::test_a_linked_sessions_folder_is_refused`; `console/tests/test_investigator.py::test_old_sessions_are_deleted_on_access_and_at_start` | The same user and root can read both files. The token does not change until the next start. A printed token can stay in the terminal history. Accepted risk. | open |
| 5 | Tampering, Information disclosure | A symlink or a planted file in the session folder | `console/cerberus_investigator/store.py::records` (line 79) and `console/cerberus_investigator/store.py::_header` (line 98): `O_NOFOLLOW`, `O_NONBLOCK`, then `os.fstat` on the open descriptor | `console/tests/test_investigator.py::test_a_linked_session_file_is_not_followed` | Only the link case has a test. A regular file with a valid name is read as a session. | partly |
| 6 | Denial of service | Stream holding and session flooding | `console/cerberus_investigator/app.py::STREAM_IDLE_SECONDS` = 60.0 (line 34). `console/cerberus_investigator/store.py::MAX_SESSIONS` = 100 (line 20). One stream per session (`Investigator._events`, `state.streaming`). One turn in flight (`state.busy`) | `console/tests/test_investigator.py::test_an_idle_stream_closes`; `console/tests/test_investigator.py::test_a_real_server_start_token_and_stream`; `console/tests/test_investigator.py::test_the_session_count_is_bounded`; `console/tests/test_investigator.py::test_one_turn_in_flight` | No global cap on streams across sessions. No test of a client that stops reading. | partly |
| 7 | Denial of service | A big or slow POST body | `console/cerberus_investigator/app.py::_body` (line 280): JSON content type only; 32 KiB cap (`console/cerberus_investigator/schema.py::MAX_BODY_BYTES`); 4096-byte message cap (`console/cerberus_investigator/loop.py::MAX_MESSAGE_BYTES`); 10 s body timeout (`BODY_SECONDS`, line 35, used at line 294) | `console/tests/test_investigator.py::test_only_json_is_accepted` (content type); `console/tests/test_investigator.py::test_oversize_bodies_and_messages` (body cap and message cap); `console/tests/test_investigator.py::test_hostile_bodies_start_nothing`; `console/tests/test_investigator.py::test_a_stalled_body_is_refused_within_the_limit` (the timeout, with a short limit) | The timeout test calls the ASGI app directly with a receive that stalls. It does not use a real socket, because the test client cannot send a stalled body. The limits apply per request. There is no limit on the number of requests. Request framing is inherited from the HTTP stack (row 26). | partly |
| 8 | Elevation, Information disclosure | The AWS view route is used to read live data without the owner choosing it | `console/cerberus_investigator/app.py::_aws` (line 533): `aws/status` needs `?confirm=1` (400 otherwise). One read through `self.live.status`, checked by the gate. Text passes through `sanitize.clean_text`. The view never goes to a model. `aws/runs` and `aws/cost` read recorded data only. Without `--live`, the answer is the fixed "Live status is off" text | `console/tests/test_investigator.py::test_status_without_confirm_is_400_and_reads_nothing`; `console/tests/test_investigator.py::test_aws_views_leave_the_session_files_and_the_model_alone`; `console/tests/test_investigator.py::test_a_status_that_fails_the_gate_gives_no_data`; `console/tests/test_investigator.py::test_an_aws_route_answers_nothing_without_the_token` | A token holder can trigger a live read. There is no audit log of reads (row 9). | partly |
| 9 | Repudiation | No audit trail of live reads or deletes | None. The server logs only the exception type name on a failed request (`console/cerberus_investigator/app.py::__call__`) | None | The owner cannot see who read or deleted what. | open |
| 10 | Tampering, Information disclosure (terminal) | The terminal client reads a planted or wrong token file, or sends the token to another server | `console/tui/src/config.ts::readToken`: `O_NOFOLLOW`, `O_NONBLOCK`, then `fstat` on the descriptor: regular file, owner is the current user (line 41), no group or other bits in the mode (line 44). 256-byte cap (`MAX_TOKEN_BYTES`). Two environment overrides: `CERBERUS_INV_TOKEN_FILE` (`config.ts`, line 19) and `CERBERUS_INV_URL` (`config.ts`, line 67). `console/client-core/src/api.ts::createApi` (line 99) accepts only http on the literal `127.0.0.1`, with no path, query, hash or user (`localhost` is refused) | `console/tui/src/config.test.ts` "a symlink to a good token file is refused"; "a token file with mode 0644 is refused"; "a directory at the token path is refused"; "a token file over the size bound is refused without its content"; "the API client takes the URL and the token from the environment"; `console/client-core/src/api.test.ts` "the base URL must be http on a loopback host with no path"; `console/tui/src/config.test.ts` "a token file with a group or a world read bit is refused"; "a token file of another user is refused" | The owner check (line 41) is tested by stubbing `process.getuid`, not with a real second user. The overrides can point the token at another file the user owns, or at another loopback http port. The token then goes to that port in the header. The content of the file is not checked, only its owner and mode. A process that can set these variables runs as the same user (see Scope). | partly |
| 11 | Tampering (terminal) | Escape codes or bidi text from server data reach the terminal screen | `console/client-core/src/sanitize.ts::clean`. `console/tui/src/safe.tsx::boundText` and `console/tui/src/safe.tsx::SafeText`. The source scan `console/tui/src/source-scan.test.ts` allows text tags in `safe.tsx` | `console/tui/src/safe.test.tsx` "hostile characters show as ? and no control or bidi character reaches the frame"; `console/tui/src/hostile.test.tsx` "hostile server text in every shown field reaches the screen as printable ASCII"; `console/tui/src/source-scan.test.ts` "every source file under src/ passes the scan"; `console/tui/src/crash.test.ts` "an error with an escape payload never reaches stderr" | A new screen that skips `SafeText` is caught only if the scan rules reach it. The scan covers `console/tui/src/` only. | mitigated |
| 12 | Information disclosure, Spoofing (web) | The web token is kept in page storage, a cookie or the URL | `console/web/src/connect.tsx`: no form element, so no default GET submit. The token goes only into the API client (`console/web/src/connect-logic.ts`). `connect.tsx` line 30: a page origin that `originOf` refuses sends no token | `console/web/e2e/connect.spec.ts` "the right token connects with Enter, and the token is in no storage, cookie, URL or page"; `console/web/src/connect-logic.test.ts` "a right token lists the models and the token goes only into the request header" | Any script in the page can read the token. Browser extensions are out of scope. The token travels over plain http on loopback, so it is not encrypted. The client requires http (`console/client-core/src/api.ts`, line 99). The web client accepts only `http://127.0.0.1:PORT` (`console/web/src/connect-logic.ts::originOf`, line 46). The Guard's Origin list holds only `http://127.0.0.1:PORT` (`console/cerberus_app/server.py::Guard`, line 115). Who else can read loopback traffic is unverified. | partly |
| 13 | Tampering, Elevation (web) | Hostile server text becomes markup or script | Solid text nodes. The web source scan `console/web/src/source-scan.test.ts` bans `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` and other HTML write APIs | `console/web/e2e/hostile.spec.ts` "hostile text in every shown field stays text, and the page stays usable"; `console/web/e2e/security.spec.ts` "hostile text in every slot of a snapshot shows no markup and no hostile string"; `console/web/src/connect-logic.test.ts` "hostile server text is bounded and holds no control code, bidi mark or markup tag" | The test corpus is finite. | mitigated |
| 14 | Elevation (web) | Trusted Types bypass. A markup string that is not in the build list gets through | `console/web/src/tt-policy.ts::ttAllowScript`: the default policy accepts an HTML string only when it equals a string the build collected from a Solid `template()` call. `console/web/tt-allow-plugin.ts` writes that list and stops the build on a non-literal `template()` argument. `console/cerberus_app/server.py::CSP_TEMPLATE` (line 66) has `require-trusted-types-for 'script'` | `console/web/src/tt-policy.test.ts` "an unknown string is refused"; `console/web/src/tt-build.test.ts` "every markup string in the build output is accepted by the shipped policy"; `console/web/e2e/trusted-types.spec.ts` "an innerHTML string that is not in the allow-list is refused" | The default policy accepts any string equal to a build-collected template string. So a bug in the build plugin would be a bypass. The CSP has no `trusted-types` allowlist directive, so a same-origin script may create other policies. The build test scans only strings that start with `<` and a letter. No known bug exists. | partly |
| 15 | Tampering (XSS) | Inline script or style, or a reused nonce | `console/cerberus_app/server.py::Guard` (line 130): a new nonce per response (`secrets.token_urlsafe`). `console/cerberus_app/server.py::CSP_TEMPLATE` (line 66): `script-src 'self'`, `style-src 'self' 'nonce-...'`, no unsafe source | `console/tests/test_app_server.py::test_nonce_changes_per_response_and_is_in_header_and_html`; `console/web/e2e/csp.spec.ts` "each response has a fresh nonce, and the page carries that nonce"; `console/web/e2e/csp.spec.ts` "control: an inline style without the nonce IS blocked (the listener works)" | The control depends on the server making a new nonce for each response. | mitigated |
| 16 | Tampering (build supply chain) | A changed or malicious npm package, or a Bun build step that runs code | `console/Dockerfile` build stage: `oven/bun` pinned by digest; `bun install --frozen-lockfile --ignore-scripts`. `console/bunfig.toml`: `exact = true`. `.github/workflows/console-bun.yml`: "bun audit (fails at high)" | `console/scripts/supply-chain.test.mjs` "the root sets exact installs, an empty trustedDependencies and no install scripts"; `console/scripts/check-bun-lock.test.mjs` "rejects an entry from another registry"; `console/scripts/check-bun-lock.test.mjs` "rejects an entry with no integrity hash" | A malicious package from the public registry passes these checks. There is no image scan and no SBOM. The Docker build stage has network access. Nothing checks that the build output came from the source. As of 2026-12-18, some actions in `.github/workflows/` are pinned by tag and not by commit SHA. PR #365 (open) pins the ones in code-ci.yml, terraform-plan.yml and console-bun.yml by verified SHA. The AWS credentials action and the deploy workflows are not part of it. | partly |
| 17 | Tampering (Python supply chain) | A changed Python package | `console/requirements-app.txt` is installed with `--require-hashes --no-deps` (`console/Dockerfile`). `.github/workflows/security.yml`: the pip-audit job uses `continue-on-error`, so it reports and does not block. `console/tests/test_app_closure.py::test_the_investigator_imports_no_cloud_or_network_module` limits what the investigator can import | `console/tests/test_app_closure.py::test_the_investigator_imports_no_cloud_or_network_module` | A hash pins the file I reviewed. It does not check what the package does. pip-audit does not fail the build. | partly |
| 18 | Tampering (security snapshot) | A forged, stale or wrong `security.json` is shown in the app | `console/cerberus_landing/security.py::gate` (line 293): shape, size and text rules. The app does not start on a snapshot that fails the gate | `console/tests/test_security.py::test_the_committed_snapshot_passes_the_gate_and_is_honest`; `console/tests/test_security.py::test_the_gate_rejects_hostile_strings_and_keys`; `console/tests/test_app_server.py::test_the_server_refuses_to_load_a_snapshot_that_fails_the_gate` | The snapshot is dated 2026-12-11 and can be stale. The gate checks shape, not truth. The file has no signature. | partly |
| 19 | Information disclosure | `/api/health` tells any local caller whether the investigator is on | `console/cerberus_app/server.py::create_app` (health route, line 269): field `investigator`, set at start-up. No request sets it. The route is GET and HEAD with no token | `console/tests/test_app_server.py::test_health_says_whether_the_investigator_is_mounted`; `console/web/src/health.test.ts` "is true only for a true flag" | Accepted disclosure, not a mitigation. The route is unauthenticated, so any local caller that can reach the port learns whether `--investigator` is on. The token is the control for the investigator routes (row 3), not this field. | accepted |
| 20 | Elevation, Information disclosure (container) | The container starts with live mode, the investigator, AWS variables or another port. Or the port is published to the LAN | `console/cerberus_app/server.py::_container_refusal` (line 356): refuses `--port`, `--live`, `--investigator` and any `AWS_*` variable. `CONTAINER_HOST` is `0.0.0.0` (line 60). Makefile target `app-docker` publishes `127.0.0.1:8765:8765`; `APP_RUN_FLAGS` adds `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges`. `console/Dockerfile`: `USER 10001:10001`. `console/docker_smoke.sh`, run by the CI step through `make app-docker-smoke` (a script, not pytest) | `console/tests/test_app_server.py::test_container_mode_refuses_any_aws_variable_and_echoes_nothing`; `console/tests/test_app_server.py::test_container_mode_refuses_the_investigator`; `console/tests/test_app_server.py::test_container_mode_refuses_live_before_any_credential_check` | The container binds `0.0.0.0` by design. A plain `docker run -p 8765:8765` exposes the recorded data to the LAN. Only a printed warning (`CONTAINER_WARNING`) says so. The Host check is not a network access control. The Guard checks the Host string only (`console/cerberus_app/server.py::Guard`, lines 143-146), not the client address. A LAN client that sends `Host: 127.0.0.1:8765` passes the Guard and gets the recorded data, because the recorded routes need no token. | partly |
| 21 | Information disclosure | Path traversal on the static files | `console/cerberus_app/server.py::_static_files` (line 206): a dict built at start-up. It keeps only files whose extension is in `_TYPES`, skips symlinks (`path.is_symlink()`), and checks that the resolved path is under the resolved root (line 219). Bytes are read once here. The route `static` (line 325) reads only that dict, and a dotted name that is not in the dict gets 404 | `console/tests/test_app_server.py::test_dist_serves_only_allowlisted_files` (a `.env` file, a `.map` file, a symlink to a file outside the folder and a missing file all get 404); `console/tests/test_app_server.py::test_static_bytes_are_read_once_at_startup`; `console/tests/test_app_server.py::test_a_folder_linked_from_dist_serves_no_file` (a symlinked folder pointing outside the folder gives 404); `console/tests/test_app_server.py::test_a_file_that_resolves_outside_dist_is_skipped` (the resolved-root check, with the walk patched to offer a path through a linked folder); `console/tests/test_app_server.py::test_traversal_through_dist_serves_no_secret` (dot-dot and encoded dot-dot paths never return the secret file or the file outside the folder) | The resolved-root check is reached only through the patched walk in its test. On the Python in the app venv (3.12), `rglob` does not descend a linked folder, so the real walk never reaches it. The check is kept as defence in depth. A local user can read the files directly anyway. | mitigated |
| 22 | Elevation | Frozen triage code enters the app. Repository-integrity check, not a security control | `console/tests/test_app_closure.py::test_the_app_closure_holds_no_frozen_file`: an import check. The frozen code is not imported by the app | `console/tests/test_app_closure.py::test_the_app_closure_holds_no_frozen_file` | Not a security control. It is a repository-integrity check. The check sees imports only. Copied code is not seen. | not a control |
| 23 | Spoofing, Information disclosure (dev preview) | The landing and terminal preview servers are reached from outside, or send the wrong headers | `console/cerberus_landing/serve.py` and `console/cerberus_terminal/serve.py`: bind `127.0.0.1` (`HOST`). Send the edge CSP on every response (`Handler.end_headers`). No token. Serve built pages only | `console/tests/test_landing_csp.py::test_preview_server_sends_the_csp_on_every_response`; `console/tests/test_landing_csp.py::test_preview_policy_matches_the_edge_minus_two_parts`; terminal: `console/tests/test_terminal_js_scan.py::test_preview_server_sends_the_csp_on_every_response` and `console/tests/test_terminal_js_scan.py::test_preview_policy_is_the_edge_policy_minus_upgrade_insecure_requests` | Accepted. Dev preview only, not the public edge. | accepted |
| 24 | Denial of service, Elevation (model spend) | Unbounded model spend | Not applicable today: the investigator uses a fake model only (`console/cerberus_investigator/app.py::build`). ADR 0039 Decision 8 as amended by ADR 0041 D6 blocks any Bedrock call before the owner's money OK | None | When a real model is wired, a spend limit is needed. It is not built. | open |
| 25 | Spoofing (port and localhost) | Another local process holds the port, or answers on ::1 for `localhost`, and receives what the browser or the terminal client sends | `console/cerberus_app/server.py::_bind` (line 369): an `AF_INET` socket only, with `SO_REUSEADDR` set. It binds `HOST` (`127.0.0.1`, line 56). It is used only with `--investigator` (line 454), so a busy port stops the start before the token is written. Without the flag, uvicorn creates the socket (line 492). The Guard (`console/cerberus_app/server.py::Guard`, lines 114-115) accepts only `127.0.0.1:PORT` as Host and `http://127.0.0.1:PORT` as Origin. `console/client-core/src/api.ts::createApi` refuses `localhost`. `console/web/src/connect-logic.ts::originOf` refuses `localhost`. The console no longer offers `localhost` anywhere, and `console/web/README.md` tells the user to type `127.0.0.1` | `console/tests/test_investigator.py::test_a_busy_port_does_not_replace_the_token` (IPv4 127.0.0.1 port, busy); `console/tests/test_app_server.py::test_wrong_host_is_a_fixed_400` (`localhost:PORT` and `LOCALHOST:PORT` get the fixed 400); `console/tests/test_app_server.py::test_localhost_origin_is_a_fixed_403`; `console/client-core/src/api.test.ts` "localhost is refused, because it may resolve to ::1"; `console/client-core/src/hostile.test.ts` "the request goes to 127.0.0.1 for each accepted spelling, and no other host is accepted"; `console/web/src/connect-logic.test.ts` "originOf refuses localhost and every other origin" | A user who types `localhost` in a browser still reaches whatever listens on ::1. The browser then shows the squatter's page, not this console. The Guard cannot stop that, because the request never reaches this server. The user must type `127.0.0.1`. No test covers a listener on ::1. No test covers a busy port when the app starts without `--investigator`. Linux rules for same-port binds are unverified. | partly |
| 26 | Tampering, Denial of service (HTTP stack) | Request parsing, framing and HEAD handling in the HTTP stack (uvicorn 0.56.0 with h11 0.16.0, FastAPI 0.167.0, Starlette 1.10.0) | The Guard and the routes sit on top of the library. `console/cerberus_app/server.py` runs uvicorn with `ws` set to `none`, `access_log` off, `server_header` off and `proxy_headers` off (the options dict in `main`). HEAD is registered on each GET route (lines 269-325). The pinned set has h11 and no httptools. Which parser uvicorn picks by default is unverified | `console/tests/test_app_server.py::test_head_works_and_has_headers` (HEAD only) | No repo test covers request smuggling, header parsing or chunked bodies. Grep of `console/tests` finds no `Transfer-Encoding` and no smuggling test. Request framing and HEAD body handling are inherited from the library. The versions are pinned with hashes in `console/requirements-app.txt`. Whether the library is robust to bad input is not checked here. | partly |
| 27 | Information disclosure (logs and errors) | A traceback or a log line holds request text, or an error text leaks | `console/cerberus_app/server.py::_failed` (line 265): a fixed 500 body and a log line with the exception type name only (line 266). `console/cerberus_investigator/app.py::__call__` (line 275): the type name only, no traceback. uvicorn runs at log level warning with `access_log` off (the options dict in `main`). The server header comment says that Starlette re-raises after the fixed 500, so uvicorn may print a traceback to local stderr (`console/cerberus_app/server.py`, lines 30-31) | `console/tests/test_app_server.py::test_headers_on_a_server_error` (a 500 body is the fixed text; the exception text and a request body marker do not appear in it); `console/tests/test_investigator.py::test_a_handler_error_gives_fixed_text_and_no_request_or_error_text` (the Investigator answers a fixed 503, not 500); the `no_leak` helper in `console/tests/test_app_server.py` (checks bodies for `traceback`, `file "` and `exception`) | The code does not stop the stderr output. An exception message can hold request text (general Python behaviour, unverified in this repo). No test reads stderr after a request. The bodies are fixed. | open |

## Open list

Rows with status `open` or `partly`:

- Row 3, partly. A process with the token acts as the owner. No rate limit on bad tokens. A POST with no Origin header needs only the token.
- Row 4, open (accepted). Same-user and root read of the token and session files. The token does not rotate until restart. The printed token can stay in terminal history.
- Row 5, partly. Only the link case has a test.
- Row 6, partly. No global stream cap. No test of a client that stops reading.
- Row 7, partly. The body timeout is tested only at the ASGI level, not on a real socket. No limit on the number of requests.
- Row 8, partly. A token holder can trigger a live status read. No audit log.
- Row 9, open. No audit trail of live reads or deletes. No test.
- Row 10, partly. The owner check is tested with a stubbed user id, not a second user. The environment overrides can point the token at another file or another loopback port.
- Row 12, partly. A script in the page can read the token. Plain http on loopback.
- Row 14, partly. Trusted Types: the default policy accepts build-collected strings. The CSP has no `trusted-types` allowlist. The build test scans only strings that start with `<` and a letter.
- Row 16, partly. No image scan, no SBOM, network in the Docker build stage, no check that the build output matches the source. Some actions in `.github/workflows/` are pinned by tag (as of 2026-12-18). PR #365 (open) pins code-ci.yml, terraform-plan.yml and console-bun.yml by verified SHA.
- Row 17, partly. pip-audit reports only.
- Row 18, partly. The snapshot can be stale. No signature.
- Row 20, partly. The container binds `0.0.0.0` by design. A plain `docker run -p 8765:8765` exposes the data. The Host check is not a network access control.
- Row 24, open. Spend limit needed when a real model is wired.
- Row 25, partly. The console refuses `localhost` everywhere (tested). A user who types `localhost` in a browser can still reach a squatter on ::1. A busy port without `--investigator` has no test.
- Row 26, partly. Request parsing and framing are inherited from the HTTP library. No repo test covers smuggling or header parsing. The Starlette test client skips the HTTP parser, so such a test needs a real socket (not written).
- Row 27, open. A traceback may reach local stderr. No test reads stderr.

Accepted, not open:

- Row 19, accepted. `/api/health` tells any local caller whether the investigator is on.
- Row 23, accepted. Dev preview only.
- Row 22 is a repository-integrity check, not a security control.

Other open items:

- No outside person has tested the app. There was no penetration test.
- CodeQL and the Playwright CSP check did not run in the 2026-12-11 snapshot. Its npm-audit row (renamed bun-audit on 2026-12-19) did not run either.
- Bun audit has no result in `observability/showcase/security.json`.

## Sources

| Claim | Status | Source |
|---|---|---|
| Host and Origin rules, fixed 400 and 403. The Guard checks the header strings only, and the Origin check runs only when the header is present | V | `console/cerberus_app/server.py::Guard` (lines 143-147) |
| No CORS middleware | V | header comment of `console/cerberus_app/server.py` |
| CSP string with `require-trusted-types-for 'script'` and no `trusted-types` directive | V | `console/cerberus_app/server.py::CSP_TEMPLATE` |
| Token is 256 bits, written 0600 with `O_NOFOLLOW` | V | `console/cerberus_investigator/store.py::write_token` |
| Token compared with `hmac.compare_digest`; missing or wrong token gets a fixed 401 | V | `console/cerberus_investigator/app.py::_authorised` (line 240-242); `console/cerberus_investigator/app.py::_ERRORS` (`unauthorized`) |
| Session time to live 24 h; at most 100 live files | V | `console/cerberus_investigator/store.py` (`TTL_SECONDS`, `MAX_SESSIONS`) |
| Stream idle close at 60 s | V | `console/cerberus_investigator/app.py::STREAM_IDLE_SECONDS` |
| Body cap 32 KiB; message cap 4096 bytes | V | `console/cerberus_investigator/schema.py::MAX_BODY_BYTES`; `console/cerberus_investigator/loop.py::MAX_MESSAGE_BYTES` |
| Body timeout 10 s. No test covers it: `BODY_SECONDS` and `body_seconds` appear only in `console/cerberus_investigator/app.py` (grep of all `.py` files) | V | `console/cerberus_investigator/app.py::BODY_SECONDS` (line 35, used at line 294) |
| Terminal token cap 256 bytes | V | `console/tui/src/config.ts::MAX_TOKEN_BYTES` |
| Terminal overrides `CERBERUS_INV_TOKEN_FILE` and `CERBERUS_INV_URL` | V | `console/tui/src/config.ts` (lines 17-20, 66-70) |
| `createApi` accepts only http on the literal `127.0.0.1`, with no path; `localhost` is refused | V | `console/client-core/src/api.ts` (`LOOPBACK_HOST`, `checkBase`) |
| Web client accepts only `http://127.0.0.1:PORT`; the Guard accepts only `127.0.0.1` as Host and Origin | V | `console/web/src/connect-logic.ts::originOf` (line 46); `console/cerberus_app/server.py::Guard` (line 115); `console/web/src/connect.tsx` (line 30) |
| `localhost` may resolve to ::1 | U | code comment only, `console/client-core/src/api.ts` (`LOOPBACK_HOST` comment). Not tested. Browser resolution order unverified |
| Server socket is IPv4 only (`AF_INET`) with `SO_REUSEADDR`, bound to `HOST` `127.0.0.1` | V | `console/cerberus_app/server.py::_bind` (lines 369-371); `HOST` (line 56) |
| Linux rules for two listeners on one port | U | not checked in the repo |
| HTTP stack: uvicorn 0.56.0, h11 0.16.0, FastAPI 0.167.0, Starlette 1.10.0. No httptools in the pinned set | V | `console/requirements-app.txt` |
| Which HTTP parser uvicorn picks by default | U | not checked in the repo |
| uvicorn options: `ws` none, `access_log` off, `server_header` off, `proxy_headers` off, log level warning | V | options dict in `console/cerberus_app/server.py::main` |
| On an unhandled error, uvicorn may print a traceback to local stderr; never in a body | V | header comment of `console/cerberus_app/server.py` (lines 30-31) |
| Investigator logs the exception type name only | V | `console/cerberus_investigator/app.py::__call__` (line 275); `console/cerberus_app/server.py::_failed` (line 266) |
| Health field `investigator` is set at start-up and no request sets it | V | `console/cerberus_app/server.py::create_app` (health route, line 269) |
| Static files: extension allowlist, symlink skip, resolved-root check, bytes read once | V | `console/cerberus_app/server.py::_static_files` (lines 206-221) |
| Terminal `config.ts` reads the token with `O_NOFOLLOW` and `fstat` | V | `console/tui/src/config.ts::readToken` |
| Container run flags and 127.0.0.1 publish | V | `Makefile` (`APP_RUN_FLAGS`, target `app-docker`) |
| Container runs as uid 10001; base images pinned by digest | V | `console/Dockerfile` |
| CI runs the image smoke test through `make app-docker-smoke` | V | `.github/workflows/code-ci.yml` (step "build the image and run the smoke test"); `Makefile` (target `app-docker-smoke`) |
| Bun install is frozen and runs no scripts; `exact = true` | V | `console/Dockerfile`; `console/bunfig.toml` |
| `bun audit` fails at high in CI | V | `.github/workflows/console-bun.yml` (step "bun audit (fails at high)") |
| pip-audit and CodeQL steps use `continue-on-error` | V | `.github/workflows/security.yml` |
| Snapshot dated 2026-12-11; only pip-audit ran (exit 0); zero findings | V | `observability/showcase/security.json` |
| As of 2026-12-18, some actions in `.github/workflows/` are pinned by tag, not SHA. PR #365 (open) pins code-ci.yml, terraform-plan.yml and console-bun.yml by verified SHA. The AWS credentials action and the deploy workflows are not part of it | V | `.github/workflows/code-ci.yml`; PR #365 (open) |
| Web test run: 204 pass, 0 fail, 17 files, on 2026-12-18 | V | output of `bun run test` in `console/web` (run on 2026-12-18) |
| App server test run: 982 passed, 13 skipped. Point-in-time run by the author on 2026-12-18; not re-run for this version of the document | V | output of `make app-server-test` (run on 2026-12-18). The 13 skips are in console/tests/test_app_server.py at line 397, "nothing printable survives as a header value" |
| Investigator is fake model only; no Bedrock call before the money OK | V | `console/cerberus_investigator/app.py::build` (docstring); `docs/adr/0039-console-investigator.md` (Decision 8, as amended by ADR 0041 D6) |
| CloudFront module exists in the repository | V | `terraform/modules/console_edge/main.tf` |
| Identity of callers is listed in the cost and security summary | V | `docs/cost-security-summary.md` (section "Identity: how every caller authenticates") |
| No outside person has tested the app; no penetration test was run | U | owner statement for step 21.15 (no repository source) |
| Test names in the table exist | V | checked by grep |
