# Security summary for the Cerberus Console local app

This is a plain-words summary. The detail is in [the threat model](console-local-app-threat-model.md).

## What the app protects

The app runs on one laptop and shows recorded runs of the Cerberus pipeline. It listens on the loopback address only. It does not write data. An optional live mode reads from AWS with short-lived session keys. The things worth protecting are the data shown, those session keys, the laptop, and the packages the app is built from.

## Controls I added and tested

- The server accepts only requests that carry the right Host and Origin. A web page in the same browser cannot talk to it.
- Every request that is not a read gets a fixed refusal. Every error has a fixed body that shows no internal detail.
- Every page response has its own one-time code (a nonce) in a Content Security Policy. Trusted Types is on. A browser test proves that an inline style without the nonce and a raw string write to `innerHTML` are blocked.
- Hostile text (script tags, markup, odd characters) shows as plain text. Server tests and browser tests send a set of hostile strings through the real page.
- The code may not use the HTML-writing APIs. A lint rule and a source scan check this.
- Live mode accepts only short-lived session keys and refuses the root user. It reads only. It never prints a key.
- A test keeps the model-based triage code out of the app.
- Packages are installed without running their scripts. A check makes sure each locked package comes from the npm registry. Python packages are pinned by hash.

Each control has a named test or CI step. The threat model lists them.

## What the automated checks are

- Playwright browser tests run in CI. They check the CSP, Trusted Types, hostile data and the main user journeys.
- `npm audit` runs in CI. It fails the build for a high finding in a production package. The full audit only reports.
- CodeQL and `pip-audit` are planned (step 21.9c) as report-only jobs. They were not merged when I wrote this. When they run, I will write "the tool reported N", and nothing more.

## What they are not

They are not a guarantee, and they are not a penetration test. No outside person has tested the app. A scan finds only what its rules and databases know on the day it runs.

## What is still open

- A local program on the same machine can reach the loopback port. The app has no login.
- A new flaw in a dependency may exist before any tool knows of it.
- Session keys can remain in shell history or the environment.
- The nonce scheme depends on the server.
- The source scan covers one folder and matches text.
- A Security checks screen is planned (21.9f and 21.9g). It is not built.
- There is no SECURITY.md yet. It waits for a contact address.

<!-- Control to test file map (owner check list):
Host and Origin guards, 405, fixed errors, nonce, loopback bind: console/tests/test_app_server.py
Live mode ASIA-only, not root, read-only, no key in output: console/tests/test_app_live.py
CSP, Trusted Types, blocked inline style and innerHTML: console/app/e2e/csp.spec.ts
Hostile text: console/tests/test_app_server.py, console/app/e2e/hostile.spec.ts, console/app/e2e/runs.spec.ts
Source scan: console/app/scripts/source-scan.test.mjs; react/no-danger: console/app/eslint.config.js
Triage closure: console/tests/test_app_closure.py
Lockfile registry check: console/app/scripts/check-lockfile.test.mjs; --ignore-scripts, --require-hashes, npm audit, Playwright: .github/workflows/code-ci.yml
-->
