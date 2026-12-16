# Console web client (21.17)

The Solid web client of the local investigator console (ADR 0040). The server `cerberus_app`
serves its build with `--frontend web`. The build goes to `dist/`. Nothing is deployed from here.

## Run it

1. Start the server: `make app-web`. It builds the client, then serves it on
   http://127.0.0.1:8765/. Set `PORT=<n>` to change the port. The model is fake and the data is synthetic.
2. Print the token: `make inv-token`. The token is a secret. Copy it. Do not save it in a file or paste it into a chat.
3. Open http://127.0.0.1:8765/ in a browser. Type `127.0.0.1`, not `localhost`.
4. Type the token in the Connect form. The page keeps the token in memory only. A reload asks for it again.

To build only, run `make web-build`. It runs the build and the bundle budget.

## Design rules

- All server text is shown through `SafeText` (`src/safe.tsx`). It is a text node, so markup in
  server text stays text.
- Trusted Types: the build writes `dist/tt-allow.js`, a default policy. It accepts only the
  compiled Solid template strings and refuses every other string (ADR 0040 D6). The policy is
  `src/tt-policy.ts`.
- No inline script and no inline style. The CSP forbids both. The build emits files only.
- The source scan (`src/source-scan.test.ts`) fails on markup parsers, tags and attributes that load
  or submit data, and APIs that could keep or show the token.
- Kobalte is pinned to exact version 0.13.15 in `package.json`. Dialogs and lists use Kobalte. The timeline is our own code.
- The Bun install runs with `--frozen-lockfile --ignore-scripts`, and `trustedDependencies` is empty (ADR 0040 D5).
- A Bun patch bump moves the pin in three places together: `console/Dockerfile` (the digest and the tag
  comment), `.github/workflows/console-bun.yml` (`bun-version` in both jobs) and `@types/bun` in `console/package.json`.

## Tests

- `bun run typecheck` and `bun run test` run offline. They are part of `make console-bun-check`.
  The tests include the source scan, the Trusted Types build test and the bundle budget logic.
- `bun run check-bundle` checks the gzip size of the shipped JS and CSS against a budget. It runs in
  `make web-build` and in the CI job `console-bun.yml`. The budget values and their reason are in
  `scripts/check-bundle-size.mjs`.
- `make web-e2e` runs the browser tests on your machine. The same tests run in CI in the job `web-e2e`
  (`console-bun.yml`, ADR 0040 D7). That job is not a required check yet. Neither runs in `make verify`.
  The tests start the real server on port 8792 with the fake model. It covers the connect view, the chat, the dialogs, the keyboard, the
  section buttons and the token round trip, the three screens, the light and dark themes, reduced
  motion, the CSP and its headers, and hostile data. Axe must report 0 serious and 0
  critical violations. Before the first run, run `cd console/web && bun run playwright install chromium`.

## Accepted prepare-script packages

The installed tree has at least these five packages with a `prepare` script: `lightningcss`,
`enhanced-resolve`, `babel-plugin-jsx-dom-expressions`, `@axe-core/playwright` and `@tybys/wasm-util`
(nested under `@tailwindcss/oxide-wasm32-wasi`). `trustedDependencies` is empty and installs use
`--ignore-scripts`, so none of them runs its script. No written list of accepted packages exists in
the repo yet; `bun pm untrusted` must show 0.

## Parity with the React app (21.18)

ADR 0040 D7 retires `console/app` only when the Solid client has an equivalent of each React test
file or spec, or a written reason. The table has one row per React file. "Dropped" means no test
here, with the reason. The web has no DOM test library, so component tests are Playwright tests.

| React file | Solid counterpart (file, test) | Result |
|---|---|---|
| `app/e2e/csp.spec.ts` | `e2e/csp.spec.ts`: headers, exact CSP, fresh nonce, the four routes, inline style control. `e2e/trusted-types.spec.ts`: innerHTML refused, on a probe page (`e2e/probe.html`), not on the served app. React's "axe clean under TT" is covered by `e2e/axe.spec.ts` only | Ported (csp.spec.ts is new) |
| `app/e2e/fixtures.ts` | `e2e/fixtures.ts`: the guard (CSP, console, page error, dialog, outside request) | Ported, same shape |
| `app/e2e/hostile.spec.ts` | `e2e/hostile.spec.ts` (Investigator). Replay: `e2e/replay.spec.ts` "hostile text in the recorded bodies". Runs: `e2e/runs.spec.ts` "hostile text and extreme numbers". Security: `e2e/security.spec.ts` "hostile text in every slot" | Ported, one case per screen |
| `app/e2e/journey.spec.ts` | `e2e/replay.spec.ts`: "the library lists every recorded window", "a window opens by click", the Play timer, the Pause, "a number with no tool evidence", "a reported issuer", "a stopped window", "phone width" (no sideways scroll) | Ported |
| `app/e2e/keyboard.spec.ts` | `e2e/keyboard.spec.ts`: "replay library", "replay player", "replay tool card and evidence", "runs screen" | Ported. Keys that do not apply are "not applicable" cases, as in React |
| `app/e2e/reduced-motion.spec.ts` | `e2e/reduced-motion.spec.ts`: "replay under reduced motion: every item at once, Play disabled, no timer" | Ported |
| `app/e2e/runs.spec.ts` | `e2e/runs.spec.ts`: the journey, "the three groups", "a run in the hash", the run list keys, "an E1 window", "a launch run" (source path), "an invalid id", "the break points", "the chart", hostile, "a failed /api/runs", "a group with no runs" (new) | Ported. The source-path rule also in `src/lib/runs.test.ts` |
| `app/e2e/security.spec.ts` | `e2e/security.spec.ts`: journey, hash, axe per colour scheme, "an open finding at unknown severity", "a fixed finding", keyboard, reload, reduced motion, hostile, "a failed /api/security", "a finding with an unknown tool, severity and state" (new), "a snapshot with no tools and no summary" (new) | Ported |
| `app/e2e/theme.spec.ts` | `e2e/theme.spec.ts`: light and dark, axe and focus ring; "a change of the system colour scheme" (new). `e2e/navigation.spec.ts`: the badge on every screen. `e2e/reduced-motion.spec.ts`: no animation | Partly. Dropped: "OS dark, no choice", "OS light", "stored Dark", "blocked storage", "toggle reachable": the web has no toggle and follows the OS (`styles.css`). The scan bans `localStorage` and `sessionStorage`. "motion: items rise in normally": not applicable, the web has no rise animation (its only motion is a `motion-safe:` chevron transition). "wide screens 1920 and max width": gap, see Known gaps |
| `app/src/App.test.tsx` | `e2e/replay.spec.ts` (the rows above, "the Replay screen is the first screen"); `src/lib/replay.test.ts`; `src/route.test.ts`; `src/recorded-api.test.ts` ("keeps only ids that pass ID_RE") | Ported. Gaps: one aria-live rule and the no-request rule for an unknown id |
| `app/src/lib/contrast.test.ts` | none | Dropped: the web has no colour-token module. axe reads contrast in light and dark (`e2e/axe.spec.ts`, `e2e/theme.spec.ts`). A token-equality test is needed when a colour token module appears |
| `app/src/lib/replay.test.ts` | `src/lib/replay.test.ts` | Ported |
| `app/src/lib/runs.test.ts` | `src/lib/runs.test.ts` | Ported |
| `app/src/lib/security.test.ts` | `src/lib/security.test.ts`. The banned words: `e2e/security.spec.ts` (`BANNED`) | Ported |
| `app/src/lib/theme-boot.test.ts` | none | Dropped: the web has no boot script. `src/source-scan.test.ts` bans `localStorage`, `sessionStorage` and `eval` |
| `app/src/lib/theme.test.tsx` | none | Dropped: no toggle and no stored choice. OS following is in `e2e/theme.spec.ts` |
| `app/src/components/runs/runs-screen.test.tsx` | `e2e/runs.spec.ts`: navigation (`e2e/security.spec.ts` "the screen opens from the hash"), groups, facts, long id, source path, hash, not-in-list, fixed errors, empty group (new), chart, hostile | Ported by Playwright. Dropped: "Radix tabs activate on a mouse down". The web group buttons are plain buttons. The click switch is "the three groups" in `e2e/runs.spec.ts` |
| `app/scripts/source-scan.test.mjs` | `src/source-scan.test.ts` (the scan of `src`) | Ported. It runs in `bun run test` |
| `app/scripts/check-lockfile.test.mjs` | `console/scripts/check-bun-lock.test.mjs` (the Bun lockfile, one level up) | Ported to the Bun lockfile check. It runs in `make console-bun-check` |
| `app/eslint.config.js` (`react/no-danger`, `react/no-danger-with-children`) | none | Dropped: the web has no lint step. No lint rule for raw HTML exists here. The substitute is the source scan (`src/source-scan.test.ts`) and Trusted Types (`e2e/trusted-types.spec.ts`) |
| `app/scripts/check-bundle-size.mjs` | `scripts/check-bundle-size.mjs` and `src/bundle-size.test.ts` | Ported. The budget values are in `scripts/check-bundle-size.mjs`. It runs in `make web-build` |
| `app/src/components/security/security-screen.test.tsx` | `e2e/security.spec.ts`: snapshot, "not run", counts, banned words, hostile, failure, fallback text (new), empty tables (new). `src/lib/security.test.ts` for the rules | Ported |

## Known gaps

- No IME (input method) test.
- No mouse-focus test: the focus ring after a click is not checked.
- The history "more" row has no browser test.
- The scan is a tripwire (see below), not a control. Trusted Types and the CSP are the real controls.
- No test at 1920 px, and no check of the max-width rule. The React app has one (`theme.spec.ts`, wide screens).
- One aria-live region rule is not ported. The web has polite live regions in Connect, in the Replay
  player and in status lines. A test that counts them is not written.
- An unknown id in the Replay hash is not checked for "no request to the server".
- The stop reason of a stopped window: the Runs facts show it only if `/api/runs` sends it. The owner notes
  that `/api/runs` does not send it. Not re-checked against the server body.
- The web e2e runs in CI in the job `web-e2e` (`console-bun.yml`). It is not a required check yet. The owner
  decides when it becomes one. The React e2e job (`console-app-e2e`, `code-ci.yml`) is not required either.
- No token-equality test (React `app/src/lib/contrast.test.ts`). The web has no colour token module yet. A test
  is needed when one appears.

## Known gaps of the scan

The source scan (`src/source-scan.test.ts`) is a tripwire for honest mistakes. It is not a barrier.
The CSP, Trusted Types and code review are the real controls. The scan cannot see:

- Indirect access through a computed property name, such as `window["loc" + "ation"]`.
- A getter chain built at runtime, where a banned object is read through a value the scan does not name.

## Needed at 21.19 (retirement of the React app)

ADR 0040 D7 removes `console/app`. Each item below is checked against the repo. Remove or change each one in the 21.19 PR.

- `console/Dockerfile`: DONE in 21.19 PR B. Stage 1 is the Bun image and builds `console/web`; `COPY --from=build` takes `console/web/dist/`.
- `console/Dockerfile.dockerignore`: DONE in 21.19 PR B. The allow-list names the web build inputs only.
- `console/docker_smoke.sh`: DONE in 21.19 PR B. It checks `"frontend":"dist"`, the investigator flag, `tt-allow.js` and the Trusted Types CSP. The image ships the web build.
- `make app-docker-smoke` (`Makefile`) and the `console-image` job in `code-ci.yml` (line 380). Only the frontend step changes.
- `console/cerberus_app/server.py`: DONE in 21.19 PR B for the default (`--frontend web`), the container refusal and the placeholder text. `DIST`, `FRONTENDS` and `--frontend app` stay until PR C.
- `Makefile`: targets `app-install`, `app-test`, `app-build` and `app-e2e` (lines 105 to 118).
- `.github/workflows/code-ci.yml`: jobs `console-app` (line 310) and `console-app-e2e` (line 434), and the comment at line 277.
- `.github/dependabot.yml`: the docker `node` ignore rule is DONE in 21.19 PR B (now `oven/bun`). The npm entry for `/console/app` stays until PR C.
- `.github/workflows/code-ci.yml`, `console-image` job, step "did the image or its test change?": the filter matches all of `console/`. Review it. No path is named for `console/app`.
- `console/app/scripts/gen_hostile_fixture.py`: DONE in 21.19 PR A (now `console/tests/gen_hostile_fixture.py`, with a drift test). ADR 0040 (line 204) still names the old path: historical.
- Threat-model PR #312: ADR 0040 (line 274) says its paths cite `console/app`. The PR is not in the repo, so its paths are unverified here.
- The folder `console/app/` itself, with its `.nvmrc` and `.npmrc`.
