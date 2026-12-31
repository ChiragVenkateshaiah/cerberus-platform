# Plan: ADR 0051, local model provider (Ollama), test use

Date: 2026-12-31. Planned by the Opus decision agent (design stage). Owner answers are in section 9.
Status of the record this plan leads to: Accepted (2026-12-31). The owner said "I accept ADR 0051".

## 1. Question

How does a local Ollama model become a second provider, for tests only, without weakening the gates?

The owner wants real model calls in the local CLI for Milestone 1. Owner words (2026-12-31, verbatim): "We will add a
small local ollama LLM to make the calls and check the functionalities even though the model capabilities are limited.
For testing small model would not make a problem I guess."

ADR 0050 Amendment 2 D16 reserves this work for ADR 0051. Step S5b cannot start until ADR 0051 is accepted.

Owner agreements (2026-12-31):

- O9: the real-model gate counts as met for Ollama. The Bedrock-only conditions do not apply.
- O10: synthetic and replay data only, by default.
- O11: the owner picks the model and writes it in the global config model list (`provider.ollama.models`);
  `allowlist.json` is not used. The record names no model.
- O-peer (open, default: not done): check with `getpeername` that the peer is loopback after connect. Optional. The risk
  that another local process takes the port is accepted by default (solo laptop). Named O-peer to avoid a clash with
  ADR 0050 O12 (state folder override).

## 2. Facts

- F1. (V) ADR 0050 Amendment 2 D16 lists 8 intended rules and keys `provider.ollama.{enabled,url,model}`. D11.7 rejects
  the key `provider` until ADR 0051 is accepted. D11.5: a project file may not set the scope or the provider. D13: the
  Ollama adapter is serial.
- F2. (V) ADR 0043 D3: more than one provider is a gated function. The switch `scope = cerberus | generic` is built with
  the first gated function. The generic scope never leaves the laptop. Each gated function needs its own record, a
  Sonnet security review, and an amendment by name of the ADR it conflicts with. The Exit says: set `cerberus` and
  delete the generic paths.
- F3. (V) `console/cerberus_investigator/scope.py` holds only `SCOPES`, `DEFAULT` and `parse()`. Nothing reads the scope
  to gate a function. `app.py:466` stores `self.scope`.
- F4. (V) KEY BLOCKER. `app.py:451` passes every adapter through `agents/cerberus_core/gate.py:280` `gate()`. That gate
  refuses any non-fake adapter without an allowlist entry with `eval_status == "pass"`, set prices and an eval row file.
  `app.py:458` also refuses any live-model factory that is not a `BedrockAdapterFactory`. Without a code change, an
  Ollama adapter is refused. The only other way is to fake an eval pass, which is a false record.
- F5. (V) ADR 0039 D5: the switch offers only models with a passing eval row. CI fails if an offered model has none.
  ADR 0039 D8 and ADR 0041 D6: any real model call needs 20.2 and 21.11b merged. Developer mode (Bedrock) also needs the
  role PR applied and a dated money OK.
- F6. (V) 20.2 and 21.11b are merged (`Phases.md:682`, `:780`).
- F7. (V) `ModelAdapter` (`adapter.py`) has `id`, `label`, `eval_status`, `cost` (text), `serial` and
  `complete(system, history, tools, max_output_tokens) -> ModelTurn`. `bedrock_adapter.py` maps errors to fixed codes
  (`AdapterError.code`) and never shows provider text. `parse_reply` fails closed with `bad_reply`.
- F8. (V) Loop caps (`loop.py:26-32`): 4096-byte message, 12 model calls a session, 3 tool calls a turn, 1024 output
  tokens, 16 KiB tool output, 4 arguments. The 12,000-token input cap is ADR 0039 D4.
- F9. (V) `app.py:688-699`: refuses a turn whose model differs from the session header. Refuses a turn on a busy
  session. For a serial adapter, a server-wide `_slot` lock is taken without waiting, or the server answers 409 busy.
- F10. (V) ADR 0024 Amendment 1 (finding F-9: mask a bare 12-digit run) is Proposed, not built.
- F11. (V) `allowlist.json` is `{"models": []}`. ADR 0051 is a free number.
- F12. (U) Ollama facts, from memory. Check them in the S5b1 and S5b2 cards at
  https://github.com/ollama/ollama/blob/main/docs/api.md:
  - the default listen address is 127.0.0.1:11434, and `OLLAMA_HOST` changes it;
  - `POST /api/chat` takes `model`, `messages`, `tools`, `stream:false` and `options.num_predict` and `options.num_ctx`;
  - the reply has `message.content`, `message.tool_calls[].function.{name,arguments}` (arguments an object),
    `prompt_eval_count` and `eval_count`;
  - there is no auth header;
  - small models have a small default context (2k to 4k tokens), and a longer input is cut without an error.

## 3. Constraints

- $0 at idle and per use on AWS. Nothing new in the cloud. `dev-compute` and `dev-standing` are untouched.
- ADR 0043 D2 (clean room, our code), D3 (scope gate). ADR 0039 D1 (no shell, write, URL fetch or free-text query).
- ADR 0024 masking. ADR 0040 D2 and D6, and ADR 0041 D5: hostile-text rules.
- ADR 0050 Amendment 2 D11, D13 and D16 hold.
- This ADR amends by name: ADR 0039 D5 and D8, ADR 0041 D6, ADR 0043 D3, and ADR 0050 Amendment 2 D11.7.

## 4. Options

- **A (recommended). Generic-scope local provider with its own local gate.** Build the scope switch. Add `local_gate()`
  in `cerberus_core` beside `gate()`. It admits only the `OllamaAdapter` type, and only when the scope is `generic`,
  the provider is enabled in the global file, the URL is a literal loopback address, and the model is on the global
  list. No ledger rows. Label: "local test model, not evaluated". About 6.5 h (S5b1 plus S5b2).
  It gives up: the `cerberus` scope gets no real model, and Ollama is not in the public image or in demos.
- **B. Put Ollama in `allowlist.json` with pass and price 0.** Reuses `gate()`. About 3 h. It writes a false eval
  record. REJECTED.
- **C. Ollama in the `cerberus` scope with no switch.** About 4 h. It contradicts ADR 0043 D3 and owner answer 1.
  REJECTED.
- **D. A generic OpenAI-compatible endpoint (`/v1/chat/completions`).** About 7 h. More surface, and it goes beyond
  "Ollama". DEFERRED.

Pillars:

- Security favours A.
- Cost: $0 for all options.
- Operational Excellence favours A (the label and the scope are shown).
- Reliability: a small model is weak, so strict parsing beats tolerant parsing.

## 5. Recommendation

Option A. The owner chose it on 2026-12-31.

## 6. ADR outline

**ADR 0051: Local model provider (Ollama), test use.** Status: Accepted, 2026-12-31.

- Decision D1. Scope switch (the first gated function of ADR 0043 D3). The `scope` key is read only from the global
  `cerberus.json(c)`. Its default is `cerberus`. A project file that sets it is an error (D11.5). The start flag
  `--scope cerberus` may narrow the scope. No flag widens it. `scope.py` gains `require_generic(scope, function)`, which
  raises "gated by ADR 0043 D3". Container mode refuses `generic` at start. The status line shows `scope: generic` all
  the time when the scope is on. The Exit of ADR 0043 (delete the generic paths) still holds.
- Decision D2. Config keys (server side, global file only):
  - `provider.ollama.enabled` (bool, default `false`);
  - `provider.ollama.url` (string). Only `http://127.0.0.1:<port>` or `http://[::1]:<port>` is accepted. The port is 1 to
    65535. No path, query, userinfo or fragment. `localhost`, `127.0.0.2`, zone IDs, `https` and any other form are
    refused;
  - `provider.ollama.models` (an array of 1 to 8 names). Each name matches `^[a-z0-9][a-z0-9._:-]{0,63}$`. No `/`, so no
    registry path;
  - `provider.ollama.model` (the default). It must be in `models`.
  - A project file may not hold any `provider.*` key. It may set the top-level `model` to `ollama:<name>` only if `<name>`
    is in the global `models`. Anything else is an error.
  - `enabled: true` with scope `cerberus` stops the server at start, and names the path and the key.
  - This opens D11.7 for `provider.ollama` only. All other `provider.*` keys stay reserved.
  - The record names no model (O11).
  - The URL and the model name are matched with fullmatch, ASCII only. URL pattern:
    `http://(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})`, with the port at most 65535. The adapter connects to this literal.
    The model name pattern is also used with fullmatch.
  - The generic scope opens only `provider.ollama`. `require_generic` is called only by Ollama code. Shell, edit, plugin,
    MCP, share and all other `provider.*` keys stay refused in both scopes. `gate()` and the Bedrock path are identical
    in both scopes.
- Decision D3. Gate. `cerberus_core/gate.py` gains `local_gate(adapter, config, scope)`. It returns the adapter only if its
  type is exactly `OllamaAdapter`, the scope is `generic`, the provider is enabled in the global file, the URL is a
  loopback literal, and the model is on the list. Otherwise it raises `GateRefused`. `local_gate` runs for each session,
  not only at start. `app.py` accepts live-model factories of exactly two types: `BedrockAdapterFactory` and
  `OllamaAdapterFactory`. `gate()` is unchanged.
- Decision D4. Real-model gate (O9). For an Ollama call, the condition "20.2 and 21.11b merged before any real model call"
  of ADR 0039 D8 and ADR 0041 D6 counts as met (F6). The Bedrock-only conditions (role PR, money OK, developer mode, gate 3)
  do not apply to Ollama. They stay unchanged for Bedrock. The first Ollama call against a model also needs the F-9 fix
  merged (ADR 0024 Amendment 1). The S5b2 PR does not merge before the F-9 PR. The masking test with a bare 12-digit
  number is part of S5b2 CI.
- Decision D5. No new power. The same tool registry and the same `allowlist.json`-bound tools as the fake model: read
  only, aggregates only. No shell, edit, write, MCP, plugin or URL fetch. `--live` (ADR 0041 D3) is refused with an Ollama
  session. The adapter reads no AWS environment or credentials, and imports no `boto3`.
- Decision D6. Data (O10). An Ollama session reads synthetic and replay fixtures and the committed run records only.
  `docs/engagements/**` and live readers are refused. In S5b, any other data is refused. The per-session owner "yes" for
  real incident data is a later slice with its own card.
  - An Ollama session reads only paths under an explicit allowlist: the synthetic and replay fixture folders and the
    committed run-record folder named in the S5b2 card. Each path is resolved with realpath. A symlink or any path
    outside the allowlist is refused. `docs/engagements/**` is never on the list, and the run-record folder must not be
    under `docs/engagements`. Any other tool input is refused and counted.
- Decision D7. Adapter contract:
  - `id` = `ollama:<name>`; `label` = "local test model, not evaluated"; `eval_status` = "not-evaluated";
    `cost` = "$0 (local)"; `serial` = True.
  - Transport: stdlib `http.client`, no SDK (ADR 0043 D2).
  - No redirect is followed. Any 3xx is an error.
  - Proxy environment variables are ignored (`http.client` reads none).
  - One route only: `POST /api/chat` with `stream:false`. Never pull, delete, create or push.
  - Headers are built explicitly: `Host`, `Content-Type` and `Content-Length`. No token and no auth header.
  - Options: `num_predict` = `max_output_tokens`, and a fixed `num_ctx` of 16384 (U) above the 12,000-token input cap.
  - Timeouts: connect 2 s and read 180 s (U). Keep the per-recv timeouts as they are.
  - One total wall-clock deadline of 180 s (U) covers connect, send and body read. The body is read in chunks up to the
    256 KiB cap plus 1 byte. On expiry the socket is closed, the code is `timeout`, and the slot is released.
  - Do not send Accept-Encoding. A body with Content-Encoding is `bad_reply`. A 1xx or a chunked body obeys the same
    total cap and deadline.
  - On a turn cancel or a client disconnect, the adapter closes the socket and always releases the slot.
  - Errors map to fixed codes, with no Ollama text shown: `timeout`, `unavailable` (refused or reset), `bad_status`,
    `bad_reply`, `too_large`, `redirect`.
- Decision D8. Model output is hostile.
  - The response body is read with a 256 KiB cap. More is `too_large`.
  - The body must be strict JSON, and `message.role` must be `assistant`.
  - Parse with reject-constants and reject-duplicate-keys hooks. Reuse `_no_constant` (`console/cerberus_investigator/findings.py:88`)
    and `_no_duplicates` (`console/cerberus_investigator/model_catalog.py:143`). (U) Check the exact names in the S5b2 card.
    A ValueError or RecursionError gives `bad_reply`. Argument values go through the same type checks as `parse_reply`
    (`console/cerberus_investigator/bedrock_adapter.py:224`) (U).
  - Tool calls come only from `message.tool_calls`. Each name must be in the tool set. Arguments must be an object with at
    most 4 keys. At most 3 calls (`MAX_TOOL_CALLS`). Any break is `bad_reply`.
  - No recovery of tool calls from free text.
  - Text goes through `loop.bounded` (printable ASCII, masked, `MAX_ANSWER_CHARS`), then the TUI hostile-text path
    (ADR 0041 D5).
  - The citation validator applies unchanged.
  - Tool output reaches Ollama by the same path and caps as Bedrock (16 KiB, masked, marked as data). The record claims
    no defence against prompt injection beyond read-only, aggregates-only tools.
  - Usage comes from `prompt_eval_count` and `eval_count` when both are non-negative integers. Otherwise it is `None`.
- Decision D9. Meter, ledger and label. No ledger rows and no money caps, because the call costs nothing. The loop caps
  (F8) and the 12,000-token input cap stay. The status line shows the label and "$0 (local)". The session header and every
  export carry the label and `eval_status`. `/api/inv/models` lists the Ollama models only when D3 passes.
- Decision D10. Never shipped. Not in the container image (test only), not in a public demo, not in the eval harness and
  not in the release artifacts.

## 7. Build steps

After acceptance, after S4, and before S6.

- **S5b1. Scope switch and config keys (2.5 h).**
  - `scope.py` `require_generic`.
  - The global-only `scope` key, and the `--scope cerberus` narrow flag.
  - Container mode refuses `generic`.
  - `provider.ollama` keys with the URL, name and list checks, and the project-file refusals.
  - "enabled with scope cerberus" stops the start.
  - The status line shows the scope.
  - Verify: pytest for each URL form; for a project file that sets scope, provider or an unlisted model; and for container
    mode with `generic`.
  - Verify also: `--scope cerberus` narrows the scope; `enabled: true` with scope `cerberus` stops the start; the status
    line shows `scope: generic`; generic plus a reserved key is still refused; Bedrock still goes through `gate()` in
    both scopes; "ollama_adapter is not in the container image" as an image-content check (D10 test).
- **S5b2. Adapter, local gate and label (4 h).**
  - `ollama_adapter.py`, `local_gate()`, and the app factory types.
  - `/api/inv/models`, the label in the status line and exports, the D6 data refusal, and the `--live` refusal.
  - Verify with tests against an in-process stub HTTP server on `127.0.0.1:0`. Loopback only, and no outside network in CI.
    - URLs `localhost`, `127.0.0.2`, `https://127.0.0.1`, userinfo, path, query, `[::1%lo]`, and port 0 or 65536 are refused.
    - URLs `0127.0.0.1`, `[0:0:0:0:0:0:0:1]`, a trailing slash, a trailing newline, port "+80", port " 80" and a
      non-ASCII digit port are refused.
    - `--live` is refused with an Ollama session.
    - D6 refusal: a path with `..`, a symlink, and `docs/engagements` are refused.
    - The label and `eval_status` appear in the status line and in exports.
    - `local_gate` refuses each of: a subclass of `OllamaAdapter`, a missing scope, a disabled provider, a bad URL, an
      unlisted model (one case each).
    - A 301, 302 or 307 reply gives `redirect`, and no second request reaches the stub.
    - A redirect to a non-loopback `Location` gives `redirect`.
    - No gzip: no `Accept-Encoding` is sent.
    - The exact request headers are `Host`, `Content-Type` and `Content-Length` only.
    - The model name appears only in the JSON body, built with `json.dumps`.
    - NaN, a duplicate key, a 5000-digit number and a deeply nested array give `bad_reply`.
    - `message.role` other than `assistant` gives `bad_reply`.
    - Usage is `None` for a bad count.
    - A dribble of one byte per second gives `timeout`.
    - Four tool calls in one reply give `bad_reply` (the cap is 3, `MAX_TOOL_CALLS`).
    - `HTTP_PROXY` set to a dead port is not used.
    - A body over 256 KiB gives `too_large`. A malformed body gives `bad_reply`.
    - An unknown tool, 4 tool calls, string arguments or 5 arguments give `bad_reply`.
    - A JSON tool call in `content` is text only.
    - ANSI and OSC escapes and HTML in the content come out cleaned.
    - A canary secret and a bare 12-digit number are masked (needs F-9).
    - A stub sleep gives `timeout`. A closed port gives `unavailable`.
    - A cancel in the middle of a call releases the slot.
    - Two sessions at once: the second gets 409 busy.
    - With fake AWS keys in the environment, the stub sees no key in headers or body, and `boto3` is not imported.
    - No ledger file is written. No Authorization header is sent.
    - The 12th model call ends the session.
    - The live models list is empty unless the gate passes.
    - The S5b2 PR does not merge before the F-9 PR; the masking test with a bare 12-digit number runs in S5b2 CI.
- **Owner local run (0.5 h, owner).** One session on replay data with the owner's chosen model. Record the result as a run
  record, or as a note in `docs/guides/cli.md`. Only after S5b2 is merged and F-9 is fixed.

The plan gave S5b 4 h. The design needs about 6.5 h. A single 6.5 h slice would break the 150 percent stop (6 h). So S5b
is split in two PRs: S5b1 (2.5 h) and S5b2 (4 h).

Sonnet security review is required for S5b1 and S5b2. The review must check:

- the URL literal check, the no-redirect rule and the no-proxy behaviour;
- no token, auth or AWS data in requests;
- only `POST /api/chat`;
- strict parsing and the caps;
- masking and the hostile-text path on all model text;
- the tool set is identical to the fake model's;
- a project file cannot widen anything;
- `generic` is refused in container mode;
- the `gate()` path for Bedrock is unchanged;
- `local_gate` admits nothing else;
- the slot is always released.

## 8. Owner note

Owner note (not a Cerberus rule):

1. Install Ollama.
2. Leave `OLLAMA_HOST` unset, or set it to `127.0.0.1:11434`.
3. Check with `ss -ltnp | grep 11434` that the listen address is `127.0.0.1` or `[::1]`, never `0.0.0.0`.
4. Pull one small model that supports tool calls. (U) Which models do this is not verified.
5. Write its name in `provider.ollama.models` in `~/.config/cerberus/cerberus.json`, and set `scope: "generic"` there.
6. Ollama's own update checks and downloads are outside Cerberus.

Security note. The four real risks are:

- a request that leaves loopback (by redirect, proxy, hostname or DNS);
- the console token or AWS data reaching the Ollama request;
- model text reaching the terminal unmasked or with escapes;
- generic code reaching the image.

D2, D3, D7, D8 and D10 close each one in code. S5b tests each one. The model gets no new power.

## 9. Owner answers (2026-12-31)

1. Gate design: **Option A, own local gate** (recommended). The gate is `local_gate()`, beside `gate()`. `gate()` is not
   changed.
2. S5b estimate: **split in two PRs** (recommended). S5b1 is 2.5 h and S5b2 is 4 h. The total is 6.5 h.
3. F-9 fix (ADR 0024 Amendment 1): **it merges before the first Ollama call against a model**. The amendment still needs
   the owner's "I accept" on that amendment. The owner choice O1 in that amendment is open.
4. Data: **fixtures only in S5b**. These are synthetic and replay fixtures, and committed run records. The per-session
   owner "yes" (O10) is a later slice with its own card.
5. Open owner choice, O-peer (default: not done): `getpeername` loopback check after connect. Optional. The port risk is
   accepted for a solo laptop.

Simply put: a second, small engine (Ollama) goes in a separate test garage (the generic scope), with its own door
guard (the local gate). The main road (the cerberus scope) gets no new engine.
