# Cerberus Console app (Phase 21, step 21.1: scaffold)

The local React product app of [ADR 0037](../../docs/adr/0037-console-local-product-app.md).
This step is the scaffold only: one placeholder page, the supply-chain controls and CI.
There is no server (step 21.2), no screens (step 21.3 on), no AWS and no Terraform.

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
| shadcn/ui | CLI not installed | The `Button` source was written into `src/components/ui/button.tsx` in the new-york style, with `components.json`. shadcn copies source; no shadcn package is a dependency. Later components can be added with `npx shadcn` run by the owner, then reviewed as source. |

Node: the machine has 24.21.0. `actions/setup-node` v7.2.0 runs on node24 and reads
`.nvmrc` (`24`). Node 24 is an active LTS line.

### Direct runtime dependencies (7 of about 12)

| Package | Reason |
|---|---|
| react, react-dom | The UI. |
| @tanstack/react-query | Server state for the data screens (unused in 21.1). |
| @radix-ui/react-slot | `asChild` in the shadcn Button. |
| class-variance-authority | Button variants. |
| clsx, tailwind-merge | The `cn()` class helper that shadcn parts use. |

Room remains for Recharts (charts) and a few Radix parts in later steps. Each new
runtime dependency needs a reason here. Everything else is a dev dependency.

## What each (U) item resolved

| (U) item | Result |
|---|---|
| React 19 and shadcn/ui versions | React 19.3.1, Tailwind 4.3.5, Vite 8.4.2; shadcn config and Button work with Tailwind v4. Two version choices are below the npm `latest` (TypeScript 6.0.3, ESLint 9.39.5) because of plugin peer ranges. Neither changes ADR 0037. |
| Dependabot `cooldown` | Exists for version updates (GitHub docs, checked 2026-12-11): `cooldown: default-days: 7`. It is set on all three ecosystems. Closed. Security updates ignore it. |
| Bundle budget | 300 KB gzip of the initial JS and CSS, the ADR's example. The scaffold measures 79.8 KB (JS 77.1, CSS 2.7), so most of the budget is headroom for Recharts and screens. Closed for the scaffold; step 21.3 re-measures with real screens and may tighten it. |
| CI minutes for the npm job | Not measured yet: it needs a first CI run. Local timings: `npm ci` about 30 s, lint, tests and build under 10 s. Still open (U) until the first run. |
| Radix inline styles under the CSP, Trusted Types | Not in this step (Playwright, step 21.3). Still open (U). |

## Not done here

No FastAPI server, no CSP headers, no screens, no Playwright, no AWS. The owner's
end-day updates ADR 0037, `Phases.md`, the checkpoint and the root README.
