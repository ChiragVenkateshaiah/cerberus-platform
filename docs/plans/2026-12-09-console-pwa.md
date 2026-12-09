# 19.3 Console PWA: manifest, service worker, icons

Plan: `docs/plans/2026-12-08-console-v2.md` (S3 row, F14, 19.3). Decision: ADR 0035 Decision 4.
No new decision: the CSP, the headers and AWS stay as they are.

## Scope

Public, read-only, no model call, no new AWS resource, no IAM change.

| File | Where | Cache header |
|---|---|---|
| `console/manifest.<hash>.webmanifest` | built from `pwa.py` | immutable |
| `console/icon-192`, `icon-512`, `icon-maskable-512` `.<hash>.png` | `static/icons/`, made by `icons.py` | immutable |
| `console/sw.js` | `static/sw.js` with the build id and file list filled in | no-cache |
| `console/offline.html` | `pwa.offline_page()` | no-cache |

## Design

- The worker lives in `/console/`, so its scope cannot be wider than `/console/`.
  `console.js` registers it with `register("sw.js", { scope: "./" })` after `load`.
- It answers only a same-origin GET with no query for a path in `ASSETS`: the shell,
  the notice page, and the hashed console CSS, JS and explorer JSON. Anything else is not
  touched (no `respondWith`), so the API, Cognito, tokens and every non-GET go to the network.
- The builder (`pwa.cache_names`) and the worker (`NEVER`) both refuse an API, auth, token,
  Cognito, session, login or config name. Either lock alone is enough.
- Shell: network first, cached copy offline, notice page if the shell is gone. Hashed files:
  cache first. One cache per build id; older `cerberus-console-*` caches are deleted on activate.
- Manifest: `start_url` is `index.html` (the edge serves no directory index below `/`),
  `scope` is `./`, `display` is standalone, three icons (192, 512, maskable 512).
- CSP: unchanged. `manifest-src` falls back to `default-src 'self'`; `worker-src` falls back to
  `script-src 'self'` (F14). If the install test shows a need, stop and ask: adding
  `manifest-src 'self'; worker-src 'self'` needs an edge change.
- Icons: pure standard-library PNG writer, the three circles of `favicon.svg` on the dark
  background. No fetch.

## Tests

- `console/tests/test_console_pwa.py`: icons, manifest fields, shell links, cache allowlist,
  fail-closed names, worker source scan, CSP and headers (terraform text and preview server),
  `publish_site.sh` order, types and header checks.
- `console/tests/js/sw.test.js`: the worker in a vm with a fake Cache API: install, activate,
  every ignored request class, offline cases.
- `console/console_ui_check.py` (`make console-ui-check`): real Chromium registers the worker,
  checks scope, cache content, manifest, icons and offline.
- `make verify` also runs `node --check` on `sw.js`.

## Owner hand test (after merge and the CI publish)

Desktop install, phone install, offline. The steps are in the PR body. Tick 19.3 in
`Phases.md` after it passes; `/end-day` does that.
