# Cerberus Console app (Phase 21: 21.1 scaffold, 21.3 shell and replay screen)

The local React product app of [ADR 0037](../../docs/adr/0037-console-local-product-app.md).
Step 21.1 set up the scaffold and the supply-chain controls. Step 21.3 adds the app shell
and the first screen, the E1 incident replay, with the same behaviour as the vanilla
player of #288 (`console/cerberus_landing/static/console.js`). The server is step 21.2
(`console/cerberus_app/`). No AWS and no Terraform.

## The 21.3 screen

- Header: "Cerberus Console" and a "Synthetic data, recorded" badge.
- Left sidebar: the incident library, the 8 frozen synthetic windows from `/api/runs`.
  Under 768 px the sidebar and the player are two tabs (Radix Tabs): "Replay" first, then "Windows".
- Main pane: with no window, the hero and one button, "Replay an incident" (opens the
  first window). With a window, the player: Play, Pause, Step, Restart, Show all, the question,
  one tool card per step, then the answer or the stopped notice. The evidence table beside it
  (below it on a phone) shows the rows of a tool result, with the cited row and column marked.
- Citations resolve with `^t(\d+):rows\.(\d+)\.([a-z_]+)$` against the loaded tool results.
  An unresolved number, a cell that holds a different value, or an issuer no tool names shows
  "unsupported, no tool evidence".
- Reduced motion: every item shows at once, no timer, Play disabled.
- Data: TanStack Query on `/api/runs` and `/api/replay/{id}`; every body is shape-checked
  (`src/lib/api.ts`) and the window id passes the id rule before a request.
- Route: the hash (`#/replay/<id>`). Only an id in the loaded list is used.
- Themes: light and dark, since 21.5 (see "The 21.5 design pass" below). Colours are CSS variables in
  `src/index.css`.

All data reaches the page as React text children. There is no `dangerouslySetInnerHTML`
(ESLint and the source scan stay as in 21.1), no markdown, no link, no `<img>` from data,
no external request, no font or CDN. The built `index.html` has
`<meta name="csp-nonce" content="__CSP_NONCE__">`, which the server fills with the
per-response nonce, and no inline script or style.

## Tests

- `npm test`: Vitest and Testing Library. The cite resolver and the player reducer (the #288
  cases: w07 invented peak, w08 issuer p99, w04 stopped), the screens, the keyboard-focus rule,
  and the hostile corpus as text. The recorded windows are read from
  `observability/showcase/explorer.json`, the file the server loads. The hostile strings are
  `console/tests/hostile.py` `DATA_STRINGS`, written to `src/test/hostile.json` by
  `python3 console/tests/gen_hostile_fixture.py --app-copy` (`--check` finds a stale copy;
  the generator writes the web copy, `console/web/src/test/hostile.json`, by default).
- `make app-e2e` (local only, see below): Playwright against the built app on the real server.

### Playwright (`make app-e2e`, local only)

`e2e/` has: the journey from hero to library to player at 1280 and 390 px; axe
(`@axe-core/playwright`, zero serious or critical violations in each state); keyboard only
(Tab, Enter, Space, arrow keys); the CSP header and nonce; reduced motion; the hostile corpus
through the real page. Every test also fails on a CSP violation (a `securitypolicyviolation`
listener), a console error, a page error, a dialog, or a request that leaves the origin.

Setup, once: `make app-install`, then `cd console/app && npx playwright install chromium`.
Run: `make app-e2e` (builds, starts `make app` on port 8791, runs 22 checks in about 20 s).
It is not in `make verify` and not in CI: it needs a browser download, the hash-pinned Python
install and a free port, and that path has not been run on a GitHub runner. Like
`console-ui-check`, the owner runs it before a merge that changes the UI. Adding it to CI needs
no secrets (`playwright install --with-deps chromium`, `pip install` of
`console/requirements-app.txt`); it is a follow-up once someone can watch one run.

## Settled (U) items of ADR 0037 (checked 2026-12-11, Chromium 160, Playwright 1.66.0)

**(a) Radix inline styles under the CSP.** Radix Tabs injects no style. Radix ScrollArea (removed in 21.3b) injected an
inline `<style>` element (it hides the native scrollbar). Its Viewport takes a `nonce` prop (the
Root does not); the app passes the per-response nonce read from `<meta name="csp-nonce">`
(`src/lib/nonce.ts`, `src/components/ui/scroll-area.tsx`). Under the real server CSP
(`style-src 'self' 'nonce-<fresh>'`) the style applies and there is no violation; an inline style
without the nonce is blocked (a control test proves the listener). `'unsafe-inline'` is never
needed. Dialog, Popover and similar parts use `react-remove-scroll`, which also injects styles; we
do not use them yet, so that is not measured. When one is added, check how it takes a nonce and
extend `e2e/csp.spec.ts`.
Rule: a Radix part that injects a style must get the nonce, or it is not used.

**(b) `require-trusted-types-for 'script'`.** Adopted on 2026-12-11 (step 21.3b). The 21.3
finding was that Radix ScrollArea writes its `<style>` with `innerHTML`, a Trusted Types sink, so
the app did not render under the directive. The library list is now a native `overflow-y-auto`
`div`; ScrollArea, its UI part and `src/lib/nonce.ts` are removed, and so is the
`@radix-ui/react-scroll-area` dependency. The server CSP (`console/cerberus_app/server.py`) now
ends with `require-trusted-types-for 'script'`; there is no `trusted-types` allowlist, because the
app creates no policy. Proof: `e2e/csp.spec.ts` (Chromium 160, 1280 and 390 px) checks the header,
renders the app with the directive on, and finds zero CSP or Trusted Types violations, zero console
errors and a clean axe run. A control test shows the listener works: a string write to `innerHTML`
throws and logs a `require-trusted-types-for` violation. The `nonce` on `style-src` stays in the
server (React 19 and the shipped parts inject no inline style, so nothing uses it now).

**Bundle budget.** Initial JS and CSS gzip: 103.8 KB (JS 99.7, CSS 4.1; was 108.0 KB before ScrollArea was removed), against the 300 KB
budget. The budget stays at 300 KB; Recharts (21.4) will use most of the rest.

## Run

Needs Node 24 (`.nvmrc`) and the network for the first install.

```
make app-install     # npm ci --ignore-scripts
make app-test        # typecheck, lint, tests (with the source scan), lockfile check
make app-build       # production build plus the bundle budget
cd console/app && npm run dev    # Vite dev server on localhost
```

Other scripts: `npm run typecheck`, `npm run lint`, `npm test`, `npm run scan` (the
source scan alone), `npm run check-lockfile`.

These targets are not part of `make verify`: `verify` is offline and fast, and the
first `npm ci` needs the network and about 200 MB. CI runs the same checks in the
`console-app` job of `.github/workflows/code-ci.yml`.

## Controls (ADR 0037 Decisions 3 and 4)

| Control | Where |
|---|---|
| `package-lock.json` committed; install with `npm ci --ignore-scripts` | repo, CI |
| `.npmrc`: `ignore-scripts=true`, `save-exact=true`, `engine-strict=true` | `.npmrc` |
| Node pinned to the LTS major (24) | `.nvmrc`, `engines` in `package.json` |
| Exact versions, no `^` or `~` | `package.json` |
| `actions/setup-node` pinned by commit SHA (tag v7.2.0 in a comment) | CI |
| `npm audit --omit=dev --audit-level=high` fails the job; full audit is report only | CI |
| Every lockfile `resolved` URL starts with `https://registry.npmjs.org/` | `scripts/check-lockfile.mjs`, CI |
| ESLint `react/no-danger` is an error | `eslint.config.js` |
| Source scan bans `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(`, `new Function` in `src` | `scripts/source-scan.mjs`, run by `npm test` |
| Bundle budget: initial JS and CSS, gzip, 300 KB | `scripts/check-bundle-size.mjs`, run by `npm run build` |
| Dependabot: npm (`/console/app`), pip, github-actions; weekly, grouped, 7 day cooldown | `.github/dependabot.yml` |

The scan covers `src` only, because react-dom itself contains `innerHTML`. A unit test
(`scripts/source-scan.test.mjs`) feeds the scanner a hostile sample and checks that each
banned API is found. `scripts/check-lockfile.test.mjs` does the same for the lockfile check.

## Versions chosen (checked with `npm view` on 2026-12-11)

| Package | Version | Why |
|---|---|---|
| react, react-dom | 19.3.1 | Current major (owner answer: React 19). |
| vite | 8.4.2 | Current stable. Needs Node 20.19+ or 22.12+. |
| @vitejs/plugin-react | 6.3.1 | Requires vite 8. |
| tailwindcss, @tailwindcss/vite | 4.3.5 | Tailwind v4 is current. shadcn/ui targets v4 (`components.json` has an empty `tailwind.config`; theme tokens are in `src/index.css`). |
| typescript | 6.0.3 | Not 7.0.2 (the npm `latest`): `typescript-eslint` 8.75.0 declares `typescript >=4.8.4 <6.1.0`. Move to 7 when typescript-eslint supports it. |
| eslint, @eslint/js | 9.39.5 | Not 10.16.0: `eslint-plugin-react` 7.37.5 declares eslint up to `^9.7`, and it provides `react/no-danger`. npm marks 9.39.5 deprecated (out of support). Revisit when eslint-plugin-react supports eslint 10. |
| vitest | 5.1.2 | Needs Node 22.12+ or 24. |
| jsdom | 31.2.0 | Test DOM. Needs Node 24.15+ or 22.22+. |
| @testing-library/react, dom, jest-dom | 16.3.3, 10.4.2, 8.0.0 | Component tests. |
| @tanstack/react-query | 5.108.7 | Installed, not used yet (ADR 0037 Decision 2). |
| @playwright/test, @axe-core/playwright | 1.66.0, 4.14.1 | Dev only: `make app-e2e` (21.3). Browsers are not an npm download (`npx playwright install chromium`). |
| shadcn/ui | CLI not installed | The `Button` source was written into `src/components/ui/button.tsx` in the new-york style, with `components.json`; 21.3 adds `badge` and `tabs` the same way, by hand (`scroll-area` was added and then removed in 21.3b, see (b)). shadcn copies source; no shadcn package is a dependency. Later components can be added with `npx shadcn` run by the owner, then reviewed as source. |

Node: the machine has 24.21.0. `actions/setup-node` v7.2.0 runs on node24 and reads
`.nvmrc` (`24`). Node 24 is an active LTS line.

### Direct runtime dependencies (8 of about 12)

| Package | Reason |
|---|---|
| react, react-dom | The UI. |
| @tanstack/react-query | Server state: `/api/runs` and `/api/replay/{id}` (used since 21.3). |
| @radix-ui/react-slot | `asChild` in the shadcn Button. |
| @radix-ui/react-tabs | The phone switch between the library and the player (keyboard and ARIA tab pattern). 21.3. |
| class-variance-authority | Button and badge variants. |
| clsx, tailwind-merge | The `cn()` class helper that shadcn parts use. |

Room remains for Recharts (charts) and one or two Radix parts in later steps. Each new
runtime dependency needs a reason here. Everything else is a dev dependency.

## What each (U) item resolved

| (U) item | Result |
|---|---|
| React 19 and shadcn/ui versions | React 19.3.1, Tailwind 4.3.5, Vite 8.4.2; shadcn config and Button work with Tailwind v4. Two version choices are below the npm `latest` (TypeScript 6.0.3, ESLint 9.39.5) because of plugin peer ranges. Neither changes ADR 0037. |
| Dependabot `cooldown` | Exists for version updates (GitHub docs, checked 2026-12-11): `cooldown: default-days: 7`. It is set on all three ecosystems. Closed. Security updates ignore it. |
| Bundle budget | 300 KB gzip of the initial JS and CSS, the ADR's example. The scaffold measures 79.8 KB (JS 77.1, CSS 2.7), so most of the budget is headroom for Recharts and screens. Closed for the scaffold; 21.3 re-measured with real screens: 108.0 KB. |
| CI minutes for the npm job | Not measured yet: it needs a first CI run. Local timings: `npm ci` about 30 s, lint, tests and build under 10 s. Still open (U) until the first run. |
| Radix inline styles under the CSP, Trusted Types | Closed in 21.3: see "Settled (U) items" above. |

## Not done here

No AWS, no write path, no chat. The owner's
end-day updates ADR 0037, `Phases.md`, the checkpoint and the root README.

## The 21.4 run explorer

Second screen, next to the E1 replay. Same behaviour as the vanilla explorer of #283.

- Navigation: header buttons "Replay" and "Runs" (buttons, not links, so no `href` exists on the page).
  Routes: `#/runs` and `#/runs/<id>`. The id must pass the id rule and name a run or window in the loaded
  `/api/runs` list before `/api/runs/{id}` or `/api/replay/{id}` is asked. Any other hash is the replay screen.
- Tabs (Radix Tabs): Scale runs, Launch Day, E1 windows, each with its count. A tab change clears the selection.
- List: native `overflow-y-auto` (no Radix ScrollArea). Facts panel: every figure shows its source ("run list",
  "run detail", "replay record"), the badge "recorded run of synthetic data", and "(estimated)" on cost figures when
  the record says `cost_estimated`. The source file path is a fixed pattern per group plus the validated id, shown
  as text. `generated_from` is not in `/api/runs`, so the path is not checked against it (the vanilla page did).
- Chart (scale tab): run time by event count, hand-built inline SVG (one `rect` pair per row), a text alternative
  on the chart, and a data table in a `details` element. No chart library and no new runtime dependency.
- Hostile data: React text children only. A run of control characters is one unbreakable cluster, so the facts and
  list columns use `overflow-x-clip`: such text is clipped, never a sideways page scroll. Status badges wrap.
- The nav label "Replay" contains "play", so the older e2e specs now match the Play button with `exact: true`.
- Tests: `src/lib/runs.test.ts`, `src/components/runs/runs-screen.test.tsx` (hostile corpus), `e2e/runs.spec.ts`.
- Bundle: initial JS and CSS gzip 112.9 KB (JS 108.2, CSS 4.7), budget 300 KB.
- Port note: `make app-e2e E2E_PORT=<free port>` if another lane holds 8791 (`reuseExistingServer` would then test the other server).

## The 21.5 design pass

Design tokens, two themes, a self-hosted font and a polish of all three views. No new runtime
dependency. Behaviour, data handling, CSP and Trusted Types are unchanged.

- **Tokens** (`src/index.css`): colour, elevation (`--elev-1..3`), radius (`--radius-sm..xl`), type scale
  (`--text-xs` to `--text-display`), layout (`--container-page`, 90rem) and motion (`--animate-rise`,
  `--animate-shimmer`). Light is the base `:root`. Dark is the same names, set twice: under
  `@media (prefers-color-scheme: dark)` for `:root:not([data-theme="light"])` (no choice made) and under
  `:root[data-theme="dark"]`. `src/lib/contrast.test.ts` reads the file and checks the two dark blocks are equal.
- **Palette**: a calm teal accent on a blue-grey ground.

  | Token | Light | Dark |
  |---|---|---|
  | background | `#f4f7f8` | `#0a1115` |
  | card | `#ffffff` | `#111b20` |
  | foreground | `#0e1a1f` | `#e9f0f2` |
  | muted-foreground | `#4b5d65` | `#9fb1b8` |
  | primary (accent) | `#0a6a62` | `#4fd1c0` |
  | accent (tint) | `#e1f2ef` | `#12302f` |
  | border-strong (controls) | `#7a8c94` | `#6a7f88` |
  | success / warning / danger text | `#14572f` / `#6b4a05` / `#8f1a10` | `#8fe0ae` / `#f3d27a` / `#ffb4aa` |
  | cited cell | `#f9e6a0` on `#261c00` | `#51430e` on `#fff1b8` |
  | chart bar / track | `#0a6a62` / `#dbe5e8` | `#4fd1c0` / `#1f2e35` |

- **Theme toggle** in the header: Light, Dark, System (buttons with `aria-pressed`). The choice is in
  `localStorage` (`cerberus-console-theme`), every access in try/catch; if storage is blocked a memory copy keeps the
  choice for the page. System sets no attribute, so the CSS follows `prefers-color-scheme` with no script, and follows a
  live OS change. Light and Dark set `data-theme` on `<html>`.
- **No flash**: `public/theme-boot.js` is a small same-origin classic script (blocking, first in `<head>`; no inline
  script, so the CSP is unchanged). It is not a module: a module is deferred, and Vite would merge it into the bundle.
  It mirrors `src/lib/theme.ts`; `src/lib/theme-boot.test.ts` runs it in a sandbox and keeps the two equal.
  `e2e/theme.spec.ts` samples every frame before React mounts (OS light, stored Dark) and finds only dark frames, and
  every e2e test fails on a CSP or Trusted Types violation.
- **Font**: Inter variable (Latin subset), SIL Open Font License 1.1, served from the app:
  `public/fonts/inter-latin-wght-normal.woff2` and `public/fonts/Inter-OFL-LICENSE.txt`. Source: npm package
  `@fontsource-variable/inter` 5.3.1, file `files/inter-latin-wght-normal.woff2` (tarball integrity
  `sha512-McJ04rv2/XRd98ijTMKdCTKTDn3DLEiKQ3ZwZ2/DZ+SZPLDVyBkmECYEOV322SwIljiiUzis+IZ6NxZ7+bUPQQ==`, equal to the
  registry value). The package is not a dependency: the file was copied once.
  SHA-256 of the font: `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62`;
  of the licence: `3b0a5fca3d17942cde889069889dedbbbd075e9b599968c82a95f4d944e9b345`. `font-src 'self'` is
  enough; no CDN. The fallback stack is the system UI fonts.
- **Views**: hero with three step cards and three figures; library cards; player with outcome badge, controls bar,
  "Item n of N" and a native `<progress>`; tool cards, question, answer and stopped notices; cite chips; a sticky
  evidence table with a cited cell marked by fill, bold text, underline and outline (not colour alone); status badges carry
  a shape (check, triangle, cross, dot) beside the word; run explorer with fact cards and the scale chart. Skeletons for
  loading, `StateCard` for empty and error states (error: `role="alert"` and "Try again"). The badge "Synthetic data,
  recorded" is in the header on every screen and on the player.
- **Chart**: one hue, a track behind each bar, and the value written at the end of each bar, so no meaning rests on colour.
- **Motion**: a 220 ms rise on new thread items, button press and colour transitions, a loading shimmer. All of it is
  off under `prefers-reduced-motion` (a global rule in `index.css`; `e2e/theme.spec.ts` checks every element).
- **Layout**: content is centred at a 90rem maximum. The root font size is `clamp(16px, 0.5vw + 9.6px, 20px)`: 16 px at
  1280 and below, about 19 px at 1920, so a wide screen is filled by scale and not by empty margin. At 390 px the header
  has three rows (name, badge, navigation and theme) and the screens keep the tabs.
- **Contrast**: `src/lib/contrast.test.ts` checks 27 token pairs in each theme (4.5:1 for text, 3:1 for UI parts, the
  focus ring, control borders and chart bars). Axe (zero serious or critical) runs in both themes at 1280 and 390 px on
  the hero, the library, the player with an open card and evidence, an unsupported number, and the run explorer.
- **No SVG or link was added to the replay path**: the brand mark is plain boxes, the chevron is a CSS border, the
  progress bar is `<progress>`. The hostile-data tests still require no `svg`, `a`, `img` there. There is no skip link
  for the same reason (no `href` on the page).
- **Dependencies**: no new runtime dependency and no new dev dependency (8 runtime, as before). Reasons: tokens, themes,
  motion and the font need CSS and one small script; the font file is a static asset.
- **Bundle**: initial JS and CSS gzip 115.0 KB (JS 106.9, CSS 7.7, `theme-boot.js` 0.4), budget 300 KB (was 112.9 KB).
  The font (about 47 KB, woff2) is not JS or CSS and is not in the budget; it is preloaded.
- Tests: `src/lib/theme.test.tsx` (logic and toggle, blocked storage), `src/lib/theme-boot.test.ts`,
  `src/lib/contrast.test.ts`, `e2e/theme.spec.ts` (axe in both themes, System and OS change, no flash, blocked storage,
  keyboard, reduced motion, 1280 and 1920 px). `e2e/fixtures.ts` waits for finite animations before axe runs.

## The 21.9g Security checks screen

Third screen, `#/security`, nav item "Security" (the Replay stays the first screen and the hero).
Source: `src/lib/security.ts` (shape check and the fixed text table), `src/components/security/`.
Data: TanStack Query on `/api/security` (the gated `observability/showcase/security.json`), body
shape-checked in `parseSecurity`. No new runtime dependency; CSP and Trusted Types unchanged.

- Text only. All wording is a fixed table keyed by tool, severity, state, accepted reason, rule id
  class and summary `text_key`. A snapshot string is shown only if it matches the gate's pattern
  (version, sha, rule id, finding id, advisory, package, path) and then in a monospace span.
  Anything else reads "not shown". No link, no `dangerouslySetInnerHTML`.
- Open findings show tool, rule id, severity and counts only. `findingDetails()` returns nothing
  for an open finding even if the data carries a package, advisory or path (a test treats that as
  a rendering bug). Fixed and accepted findings may show package, advisory, path, line and the
  fixing PR number, as text.
- Headline: "open at high, critical or unknown severity" = open critical + high + unknown.
- Zero findings read "the tool reported 0". A tool with `ran: false` reads "not run".
- The screen shows the snapshot date, the 7 character commit sha and "These checks ran on that
  commit and date. They are checks, not a guarantee."
- The summary is labelled "Summary written by a script from the rows below (no model)"; each
  sentence shows the short (8 character) ids it cites.
- Banned words in the screen text: secure, production, agent, clean, safe, passed (a test scans the
  text table and the rendered screen).
- Tests: `src/lib/security.test.ts`, `src/components/security/security-screen.test.tsx`,
  `e2e/security.spec.ts` (the server cannot load another snapshot file, so the open-unknown and
  hostile variants are served through the Playwright page route).

**Screenshot rule (ADR 0037 D13).** A screenshot of this screen for the README, LinkedIn or a video
comes only from a snapshot with 0 open findings at high, critical or unknown severity.

Bundle: initial JS and CSS gzip 118.7 KB (JS 110.5, CSS 7.9, boot 0.4), budget 300 KB.

## Console polish (after 21.10)

- The hero headline uses a smaller `--text-display` scale: three lines at 1280, 1920 and 390 px (was four at
  1280 and 1920).
- The line under the hero button says that the app runs on your computer with recorded, synthetic data.
- Run ids in the run list and the facts heading wrap after a hyphen (`src/components/runs/run-id.tsx`,
  `<wbr aria-hidden="true">` between text parts, because a bare `<wbr>` adds a space to the accessible name in
  Chromium; `overflow-wrap: anywhere` is the last resort).
- Bundle with this polish and the Security screen: initial JS and CSS gzip 118.8 KB, budget 300 KB.
