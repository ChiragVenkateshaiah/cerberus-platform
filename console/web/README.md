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

## Tests

- `bun run typecheck` and `bun run test` run offline. They are part of `make console-bun-check`.
  The tests include the source scan, the Trusted Types build test and the bundle budget logic.
- `bun run check-bundle` checks the gzip size of the shipped JS and CSS against a budget. It runs in
  `make web-build` and in the CI job `console-bun.yml`. The budget values and their reason are in
  `scripts/check-bundle-size.mjs`.
- `make web-e2e` is LOCAL ONLY. It is not in CI or `make verify`. It starts the real server on port
  8792 with the fake model. It covers the connect view, the chat, the dialogs, the keyboard, the
  light and dark themes, reduced motion, the CSP and hostile data. Axe must report 0 serious and 0
  critical violations. Before the first run, run `cd console/web && bun run playwright install chromium`.

## Accepted prepare-script packages

The installed tree has at least these five packages with a `prepare` script: `lightningcss`,
`enhanced-resolve`, `babel-plugin-jsx-dom-expressions`, `@axe-core/playwright` and `@tybys/wasm-util`
(nested under `@tailwindcss/oxide-wasm32-wasi`). `trustedDependencies` is empty and installs use
`--ignore-scripts`, so none of them runs its script. No written list of accepted packages exists in
the repo yet; `bun pm untrusted` must show 0.

## Known gaps

- No IME (input method) test.
- No mouse-focus test: the focus ring after a click is not checked.
- The history "more" row has no browser test.

## Known gaps of the scan

The source scan (`src/source-scan.test.ts`) is a tripwire for honest mistakes. It is not a barrier.
The CSP, Trusted Types and code review are the real controls. The scan cannot see:

- Indirect access through a computed property name, such as `window["loc" + "ation"]`.
- A getter chain built at runtime, where a banned object is read through a value the scan does not name.
