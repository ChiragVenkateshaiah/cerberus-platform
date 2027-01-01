# 51. Local model provider (Ollama), test use

Date: 2026-12-31

## Status

Accepted (2026-12-31), design stage. The owner answered "I accept ADR 0051" on 2026-12-31, after the Opus plan and a Sonnet security review of the record (CHANGES; 5 blocking and 7 minor findings, all applied). At acceptance nothing was built. S5b1 is built (2027-01-01, #577); the adapter and the local gate are not. Amends ADR 0039 D5 and D8, ADR 0041 D6, ADR 0043 D3 and ADR 0050 Amendment 2 D11.7 by name.

Amendment 1 of 2027-01-01 (Accepted 2027-01-01): the shared service and `--standalone` start in the cerberus scope and ignore an enabled Ollama provider; the local gate reads the server's effective scope. See "Amendment 1 (2027-01-01)" at the end of this record.

Owner decisions of 2026-12-31 that this record uses:

- Owner words: "We will add a small local ollama LLM to make the calls and check the functionalities even though the model capabilities are limited. For testing small model would not make a problem I guess."
- O9: the real-model gate counts as met for Ollama. The Bedrock-only conditions do not apply.
- O10: synthetic and replay data only, by default.
- O11: the owner picks the model and writes it in the global config model list (`provider.ollama.models`). `allowlist.json` is not used. The record names no model.
- O-peer (open, default: not done): check with `getpeername` that the peer is loopback after connect. This is optional. The risk that another local process takes the port is accepted by default (solo laptop). The name is O-peer, to avoid a clash with ADR 0050 O12 (state folder override).
- Answer 1: own local gate (Option A).
- Answer 2: S5b is split in two PRs (S5b1 2.5 h, S5b2 4 h).
- Answer 3: the F-9 fix (ADR 0024 Amendment 1) merges before the first Ollama call. Owner choice O1 there is open.
- Answer 4: fixtures only in S5b. The per-session owner "yes" is a later slice.

Plan: [the plan](../plans/2026-12-31-adr-0051-ollama-local-provider.md) (an Opus plan of 2026-12-31, with the owner's answers in its section 9). Marks: (V) verified from a file on 2026-12-31; (U) unverified.

## Context

ADR 0050 Amendment 2 D16 reserves a local Ollama model as a second provider. It names this record as ADR 0051. Step S5b cannot start before this record is accepted.

Facts this record relies on (plan section 2):

- (V) ADR 0043 D3: more than one provider is a gated function. The switch `scope = cerberus | generic` comes with the first gated function. The generic scope never leaves the laptop.
- (V) `console/cerberus_investigator/scope.py` holds only the scope names and `parse()`. Nothing reads the scope to gate a function.
- (V) The key blocker: `gate()` in `agents/cerberus_core/gate.py` refuses any non-fake adapter without a passing eval row. An Ollama adapter cannot pass that gate. The only other way is a false eval record. This record rejects that way.
- (V) ADR 0039 D5 and D8, and ADR 0041 D6: a model in the switch needs a passing eval row. Any real model call needs 20.2 and 21.11b merged. Both are merged (`Phases.md`).
- (V) The loop caps and the 12,000-token input cap are in `loop.py` and ADR 0039 D4.
- (V) ADR 0024 Amendment 1 (mask a bare 12-digit run) is Proposed and not built.
- (U) The Ollama API facts come from memory. They are checked in the S5b1 and S5b2 cards at the Ollama API documentation.

Constraints: $0 on AWS at idle and per use, nothing new in the cloud, `dev-compute` and `dev-standing` untouched. ADR 0043 D2 (clean room) and D3 (scope gate) hold. ADR 0039 D1 (no shell, write, URL fetch or free-text query) holds. ADR 0024 masking and the ADR 0040 and ADR 0041 hostile-text rules hold. ADR 0050 Amendment 2 D11, D13 and D16 hold.

Options (plan section 4):

- **A (chosen by the owner).** A generic-scope local provider with its own local gate, `local_gate()`, beside `gate()`. About 6.5 h.
- **B. Ollama in `allowlist.json` with pass and price 0.** REJECTED: it writes a false eval record.
- **C. Ollama in the `cerberus` scope with no switch.** REJECTED: it contradicts ADR 0043 D3.
- **D. A generic OpenAI-compatible endpoint.** DEFERRED: more surface, and it goes beyond "Ollama".

## Decision

### D1. Scope switch (the first gated function of ADR 0043 D3)

- The `scope` key is read only from the global `cerberus.json(c)`. The default is `cerberus`.
- A project file that sets `scope` is an error (ADR 0050 Amendment 2 D11.5).
- The start flag `--scope cerberus` may narrow the scope. No flag widens it.
- `scope.py` gains `require_generic(scope, function)`. It raises "gated by ADR 0043 D3".
- Container mode refuses `generic` at start.
- The status line shows `scope: generic` all the time when the scope is on.
- The Exit of ADR 0043 (delete the generic paths) still holds.
- The generic scope opens only `provider.ollama`. `require_generic` is called only by Ollama code. Shell, edit, plugin, MCP, share and all other `provider.*` keys stay refused in both scopes. `gate()` and the Bedrock path are identical in both scopes.

### D2. Config keys (server side, global file only)

- `provider.ollama.enabled`: a boolean, default `false`.
- `provider.ollama.url`: a string. Only `http://127.0.0.1:<port>` or `http://[::1]:<port>` is accepted. The port is 1 to 65535. No path, query, userinfo or fragment. `localhost`, `127.0.0.2`, zone IDs, `https` and any other form are refused.
- The URL and the model name are matched with fullmatch, ASCII only. URL pattern: `http://(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})`, with the port at most 65535. The adapter connects to this literal. The model name pattern is also used with fullmatch.
- `provider.ollama.models`: an array of 1 to 8 names. Each name matches `^[a-z0-9][a-z0-9._:-]{0,63}$`. A `/` is not allowed, so no registry path.
- `provider.ollama.model`: the default. It must be in `models`.
- A project file may not hold any `provider.*` key. It may set the top-level `model` to `ollama:<name>` only if `<name>` is in the global `models`. Anything else is an error.
- `enabled: true` with scope `cerberus` stops the server at start. The error names the path and the key.
- This opens ADR 0050 Amendment 2 D11.7 for `provider.ollama` only. All other `provider.*` keys stay reserved.
- This record names no model (O11).

### D3. Local gate

- `cerberus_core/gate.py` gains `local_gate(adapter, config, scope)`.
- It returns the adapter only if all of these hold:
  - the type is exactly `OllamaAdapter`;
  - the scope is `generic`;
  - the provider is enabled in the global file;
  - the URL is a loopback literal;
  - the model is on the list.
- Otherwise it raises `GateRefused`.
- `local_gate` runs for each session, not only at start.
- `app.py` accepts live-model factories of exactly two types: `BedrockAdapterFactory` and `OllamaAdapterFactory`.
- `gate()` is unchanged.

### D4. Real-model gate (O9)

- For an Ollama call, the condition "20.2 and 21.11b merged before any real model call" (ADR 0039 D8, ADR 0041 D6) counts as met.
- The Bedrock-only conditions (role PR, money OK, developer mode, gate 3) do not apply to Ollama. They stay unchanged for Bedrock.
- The first Ollama call against a model also needs the F-9 fix merged (ADR 0024 Amendment 1).
- The S5b2 PR does not merge before the F-9 PR. The masking test with a bare 12-digit number is part of S5b2 CI.

### D5. No new power

- The same tool registry and the same `allowlist.json`-bound tools as the fake model: read only, aggregates only.
- No shell, edit, write, MCP, plugin or URL fetch.
- `--live` (ADR 0041 D3) is refused with an Ollama session.
- The adapter reads no AWS environment or credentials and imports no `boto3`.

### D6. Data (O10)

- An Ollama session reads synthetic and replay fixtures and the committed run records only.
- `docs/engagements/**` and live readers are refused.
- In S5b, any other data is refused.
- The per-session owner "yes" for real incident data is a later slice with its own card.
- An Ollama session reads only paths under an explicit allowlist: the synthetic and replay fixture folders and the committed run-record folder named in the S5b2 card. Each path is resolved with realpath. A symlink or any path outside the allowlist is refused. `docs/engagements/**` is never on the list. The run-record folder named in the card must not be under `docs/engagements`. Any other tool input is refused and counted.

### D7. Adapter contract

- `id` = `ollama:<name>`. `label` = "local test model, not evaluated". `eval_status` = "not-evaluated". `cost` = "$0 (local)". `serial` = True.
- Transport: stdlib `http.client`, no SDK (ADR 0043 D2).
- No redirect is followed. Any 3xx is an error.
- Proxy environment variables are ignored.
- One route only: `POST /api/chat` with `stream:false`. Never pull, delete, create or push.
- Headers are built explicitly: `Host`, `Content-Type` and `Content-Length`. No token and no auth header.
- Options: `num_predict` = `max_output_tokens`, and a fixed `num_ctx` of 16384 (U) above the 12,000-token input cap.
- Timeouts: connect 2 s and read 180 s (U). Keep the per-recv timeouts as they are.
- One total wall-clock deadline of 180 s (U) covers connect, send and body read. The body is read in chunks up to the 256 KiB cap plus 1 byte. On expiry the socket is closed, the code is `timeout`, and the slot is released.
- Do not send Accept-Encoding. A body with Content-Encoding is `bad_reply`. A 1xx or a chunked body obeys the same total cap and deadline.
- On a turn cancel or a client disconnect, the adapter closes the socket and always releases the slot.
- Errors map to fixed codes with no Ollama text shown: `timeout`, `unavailable`, `bad_status`, `bad_reply`, `too_large`, `redirect`.

### D8. Model output is hostile

- The response body is read with a 256 KiB cap. More is `too_large`.
- The body must be strict JSON. `message.role` must be `assistant`.
- Parse with reject-constants and reject-duplicate-keys hooks. Reuse `_no_constant` (`console/cerberus_investigator/findings.py:88`) and `_no_duplicates` (`console/cerberus_investigator/model_catalog.py:143`). (U) Check the exact names in the S5b2 card. A ValueError or RecursionError gives `bad_reply`.
- Argument values go through the same type checks as `parse_reply` (`console/cerberus_investigator/bedrock_adapter.py:224`). (U) Check in the S5b2 card.
- Tool calls come only from `message.tool_calls`. Each name must be in the tool set. Arguments must be an object with at most 4 keys. At most 3 calls (`MAX_TOOL_CALLS`). Any break is `bad_reply`.
- No tool call is recovered from free text.
- Text goes through `loop.bounded` (printable ASCII, masked, `MAX_ANSWER_CHARS`), then the TUI hostile-text path (ADR 0041 D5).
- The citation validator applies unchanged.
- Tool output reaches Ollama by the same path and caps as Bedrock (16 KiB, masked, marked as data). The record claims no defence against prompt injection beyond read-only, aggregates-only tools.
- Usage comes from `prompt_eval_count` and `eval_count` when both are non-negative integers. Otherwise it is `None`.

### D9. Meter, ledger and label

- No ledger rows and no money caps, because the call costs nothing.
- The loop caps and the 12,000-token input cap stay.
- The status line shows the label and "$0 (local)".
- The session header and every export carry the label and `eval_status`.
- `/api/inv/models` lists the Ollama models only when D3 passes.

### D10. Never shipped

Not in the container image (test only), not in a public demo, not in the eval harness and not in the release artifacts.

## Build steps

After acceptance, after S4, and before S6. The split is the owner's Answer 2. The full plan is in plan section 7.

- **S5b1. Scope switch and config keys (2.5 h).** `require_generic`, the global-only `scope` key, the `--scope cerberus` narrow flag, container mode refusing `generic`, the `provider.ollama` keys, the project-file refusals, and the status line scope. Tests:
  - pytest for each URL form;
  - a project file that sets `scope`, `provider` or an unlisted model is an error;
  - container mode with `generic` is refused;
  - `--scope cerberus` narrows the scope;
  - `enabled: true` with scope `cerberus` stops the start;
  - the status line shows `scope: generic`;
  - generic plus a reserved key is still refused;
  - Bedrock still goes through `gate()` in both scopes;
  - "ollama_adapter is not in the container image" (image-content check, D10).
- **S5b2. Adapter, local gate and label (4 h).** `ollama_adapter.py`, `local_gate()`, the factory types, the label and `eval_status` in the status line and exports, the D6 refusal, and the `--live` refusal. Tests run against an in-process stub HTTP server on `127.0.0.1:0`. No outside network in CI. Tests:
  - URLs `localhost`, `127.0.0.2`, `https://127.0.0.1`, userinfo, path, query, `[::1%lo]`, port 0 or 65536, `0127.0.0.1`, `[0:0:0:0:0:0:0:1]`, a trailing slash, a trailing newline, port "+80", port " 80" and a non-ASCII digit port are refused;
  - `--live` is refused with an Ollama session;
  - D6 refusal: a path with `..`, a symlink, and `docs/engagements`;
  - the label and `eval_status` appear in the status line and in exports;
  - `local_gate` refuses each of: a subclass of `OllamaAdapter`, a missing scope, a disabled provider, a bad URL, an unlisted model (one case each);
  - a 301, 302 or 307 reply gives `redirect`, and no second request reaches the stub;
  - a redirect to a non-loopback `Location` gives `redirect`;
  - `HTTP_PROXY` set to a dead port is not used;
  - no gzip: no `Accept-Encoding` is sent;
  - the exact request headers are `Host`, `Content-Type` and `Content-Length` only;
  - the model name appears only in the JSON body, built with `json.dumps`;
  - a body over 256 KiB gives `too_large`; a malformed body gives `bad_reply`;
  - NaN, a duplicate key, a 5000-digit number and a deeply nested array give `bad_reply`;
  - `message.role` other than `assistant` gives `bad_reply`;
  - an unknown tool, 4 tool calls in one reply (the cap is 3), string arguments or 5 arguments give `bad_reply`;
  - usage is `None` for a bad count;
  - a JSON tool call in `content` is text only;
  - ANSI and OSC escapes and HTML in the content come out cleaned;
  - a canary secret and a bare 12-digit number are masked (needs F-9, and F-9 merges first);
  - a stub sleep gives `timeout`; a body that dribbles one byte per second gives `timeout`; a closed port gives `unavailable`;
  - a cancel in the middle of a call releases the slot;
  - two sessions at once: the second gets 409 busy;
  - with fake AWS keys in the environment, the stub sees no key in headers or body, and `boto3` is not imported;
  - no ledger file is written; no `Authorization` header is sent;
  - the 12th model call ends the session;
  - the live models list is empty unless the gate passes.
- **Owner local run (0.5 h, owner).** One session on replay data with the owner's model, after S5b2 and F-9 are merged.

## Amends by name

- **ADR 0039 D5.** Exception: local models under ADR 0051 in the generic scope are offered, labelled "not evaluated". The CI check still covers every model the `cerberus` scope offers.
- **ADR 0039 D8 and ADR 0041 D6.** The real-model conditions count as met for Ollama (D4). Bedrock is unchanged.
- **ADR 0043 D3.** The switch is built now (D1). "More than one provider" opens for Ollama only, and only in the generic scope.
- **ADR 0050 Amendment 2 D11.7.** `provider.ollama` opens (D2). All other `provider.*` keys stay reserved.

## Consequences

Good:

- Real-model tests cost $0.
- The shippable scope does not change.

Given up:

- Ollama is not in demos or in the image.
- No tolerant parsing. A small model fails more often, and the failure shows as `bad_reply`.

Risks and how they are closed:

- Another local process can listen on the port. This is accepted for a solo laptop (O-peer, optional check).
- A small context window cuts input without an error. A fixed `num_ctx` reduces this.
- Generic code could leak into the image. A container-mode test guards it.

Reversal triggers:

- A non-loopback call.
- Ollama available in the `cerberus` scope.
- A ledger or money path touched by Ollama.

Security. The four real risks are: a request that leaves loopback (redirect, proxy, hostname or DNS); the console token or AWS data reaching the Ollama request; model text reaching the terminal unmasked or with escapes; and generic code reaching the image. D2, D3, D7, D8 and D10 close each one in code, and S5b tests each one. The model gets no new power.

Well-Architected: Security, Cost ($0), Operational Excellence (label and scope shown).

## Acceptance evidence

Status: **Accepted** (2026-12-31), design stage. At acceptance nothing was built. S5b1 is built (2027-01-01, #577); the adapter and the local gate are not.

| Claim | Evidence | State |
|---|---|---|
| Owner words, verbatim (Ollama as a second small model for tests) | the plan, section 1; quoted in Status | done 2026-12-31 (quoted) |
| Owner agrees O9, O10 and O11 | the plan, section 1 | done 2026-12-31 |
| Owner answers 1 to 4 (gate, S5b split, F-9 order, fixtures only) | the plan, section 9 | done 2026-12-31 |
| Owner says "I accept ADR 0051" | owner word | done 2026-12-31 ("I accept #550, change the status to accepted") |
| S5b1 merged (scope switch and config keys) | the S5b1 PR | done 2027-01-01 (#577) |
| S5b2 merged (adapter, local gate and label) | the S5b2 PR | pending |
| F-9 merged (ADR 0024 Amendment 1) | the F-9 PR; owner accepts that amendment first | done 2026-12-31 (#560) |
| Sonnet security review of S5b1 | the Review section of PR #577 | done 2027-01-01 (APPROVE, no blocking findings) |
| Sonnet security review of S5b2 | review record | pending |
| Owner local run (one session on replay data, owner's model) | run record or a note in `docs/guides/cli.md` | pending |

## How to review

1. Read D1 to D10 in this record.
2. The owner accepted this record on 2026-12-31. A later change is a numbered change list or an amendment.

## Amendment 1 (2027-01-01): cerberus-only servers and the effective scope

Status: **Accepted** (2027-01-01), design stage. The owner chose the option on 2027-01-01 and then said "I accept ADR 0051 Amendment 1" on 2027-01-01. This amendment adds to D1, D2, D3 and D9. It does not rewrite D1 to D10.

Plan: [the plan](../plans/2027-01-01-adr-0051-amendment-1.md).

### Context

Owner words of 2027-01-01, verbatim: "yes, start the ADR 0051 amendment with recommended option".

The option offered, verbatim: "Keep it: `make tui` continues to work. We record the exception in an ADR 0051 amendment. S5b2 must read the server's real scope, not the config value."

Not chosen: the two servers also stop.

Facts, with the file paths (checked in the repo on 2027-01-01):

- D2 says that `enabled: true` with scope `cerberus` stops the server at start.
- `_serve` in `console/cerberus_app/service.py` and `run` in `console/cerberus_app/standalone.py` call `build(scope="cerberus")` and then attach the loaded `server_config`, which keeps the scope of the global file. With a `generic` global file and `enabled: true`, both servers start.
- `serve` builds with `server_config.values["scope"]`, which the `--scope cerberus` flag has already narrowed (`console/cerberus_app/server.py`).
- This is not a full bypass. `enabled: true` with a global file that is not `generic` is a config error for every server that loads the config (`console/cerberus_investigator/server_config.py`).
- `console/tests/test_service.py` and `console/tests/test_standalone.py` check that the two servers start and report scope `cerberus`. Nothing checks the models list.
- The TUI status line reads the scope from `/api/inv/policy`, which is the scope of the investigator.
- `serve` and the shared service share the state folder `~/.cerberus`, so they cannot run together.
- PR #577 (S5b1) merged on 2027-01-01.

### Decision

1. **Effective scope (adds to D1).** The effective scope is the scope the running server was built with (`investigator.scope`). The config value is only an input. `/api/inv/policy` reports the effective scope, and the status line uses it to show `scope: generic`.
2. **Exception to D2.** The shared service and `--standalone` always run in the `cerberus` scope. With a global file of scope `generic` and `enabled: true`, they start and ignore `provider.ollama`: no Ollama factory or adapter is built, no Ollama model is listed, and no connection is made to the Ollama URL.
3. **The stop rule stays elsewhere.** With `enabled: true` and an effective scope of `cerberus`, `serve` and `--investigator` stop at start, also when `--scope cerberus` did the narrowing. `enabled: true` without `generic` in the global file is a config error for every server that loads the config, the shared service and `--standalone` included.
4. **Local gate (D3).** The `scope` argument of `local_gate(adapter, config, scope)` is always `investigator.scope`. The caller never passes `server_config.values["scope"]`. The gate never reads a scope from the config. A missing or unknown scope is refused.
5. **Second check at construction (D3).** The server refuses to build when an `OllamaAdapterFactory` is given and the effective scope is not `generic`. The two cerberus-only servers pass no live models.
6. **Models list (D9).** `/api/inv/models` lists an Ollama model only when `local_gate` passes with the effective scope. In the `cerberus` scope:
   - a request that names `ollama:<name>` is refused, also for a session first made under `serve`;
   - a configured default model `ollama:<name>` is not used, the default stays the fake model, and this key alone does not stop the start (rule 3 still applies).
7. **Route to Ollama.** Use `make serve` with the `generic` global file, then the TUI with `--server http://127.0.0.1:8765`. Stop the shared service first, because both use one state folder. No flag makes the shared service or `--standalone` generic.

### Amends by name

- **ADR 0051 D2.** One exception (rule 2).
- **ADR 0051 D1, D3 and D9.** Made precise, not loosened.
- No other ADR changes. ADR 0043 D3 holds. ADR 0050 Amendment 2 D13 is unchanged.

### Consequences

Good:

- `make tui` keeps working.
- The two servers are always narrower than the file.
- The cost is $0, and there is no new power.

Given up:

- An enabled provider is ignored with no runtime message.
- Ollama needs a foreground `serve`.

Reversal triggers:

- A server with the effective scope `cerberus` lists an Ollama model or calls one.
- The local gate, the adapter construction or the models list trusts the config scope. The load-time stop check of rule 3 is not a trigger; it can only refuse a start.

Well-Architected: Security (least privilege, fail closed), Operational Excellence (one documented route), Cost ($0).

### Acceptance evidence

Status: **Accepted** (2027-01-01), design stage. Rules 4 to 6 are not built.

| Claim | Evidence | State on 2027-01-01 |
|---|---|---|
| Owner chose the option | quoted in Context | done |
| The two servers start in the `cerberus` scope with Ollama enabled | `console/tests/test_service.py`, `console/tests/test_standalone.py`, #577 | done |
| Opus plan | [the plan](../plans/2027-01-01-adr-0051-amendment-1.md) | done |
| Review of this text | Opus review: CHANGES (2 blocking, 6 minor wording findings), all applied; #578 | done |
| Owner says "I accept" | owner word: "I accept ADR 0051 Amendment 1, merge #578" | done |
| Rules 4 to 6 in code and tests | the S5b2 PR | pending |

### How to review

1. Read rules 1 to 7.
2. Answer "I accept ADR 0051 Amendment 1", or send a numbered change list.
