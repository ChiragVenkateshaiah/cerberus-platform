# Console architecture: page and GIF

![Console request flow, 12 steps](console-architecture.gif)

Last checked: 2026-12-27, on `main` at commit `7bbf3b4` (PR #516). Everything here describes merged work only.
The model is a scripted fake. The console has made no real model call.

## What is here

| File | What it is |
|---|---|
| `console-architecture.html` | One self-contained interactive page: status of the front end and the back end, how they talk, the ideas we took from OpenCode, the money gate, what is next, and the sources. No external request. |
| `console-architecture.gif` | An animated GIF (960 x 540, 12 frames) of the request flow "ask a question", then the layer map and the rules. |
| `build_gif.mjs` | The script that builds the GIF from the page. |

OpenCode is an idea source only. The code, the text and the names are ours (ADR 0043, clean-room rule).

## Open the page

GitHub shows the HTML as source, not as a page. Open it from a local copy:

```sh
xdg-open docs/architecture/console-architecture.html
```

Or download the file and open it in a browser. It needs no server and no network. It keeps working with
JavaScript off, as plain text. The relative links to other docs work when the file stays in this folder.

## How the GIF is built

The page has a frame mode. The address `console-architecture.html#frame=N` (N from 1 to 12) draws one step of the
diagram on a fixed 960 x 540 stage, in light colours, with no motion. `build_gif.mjs` opens each frame in a
headless Chromium (Playwright from `console/web`), takes a PNG, and joins the PNGs with ffmpeg (`palettegen` and
`paletteuse`). The script blocks every request except the local file, and it stops if the page makes any other
request or logs a console error. The PNG frames live in a temporary folder that the script deletes. Only the GIF is
kept in the repository.

## Rebuild the GIF

```sh
export PATH="$HOME/.bun/bin:$PATH"
(cd console && bun install --frozen-lockfile --ignore-scripts)
bun docs/architecture/build_gif.mjs
```

Needs `ffmpeg` on `PATH` and a Chromium in `~/.cache/ms-playwright` (the repo's own Playwright cache; run
`cd console/web && bun run playwright install chromium` once if it is missing). The script fails when the GIF is
over 2.5 MB.

## Keep it current

The numbers on the page (test counts, bundle size, ADR status) are a snapshot of 2026-12-27. Update them, the
date and the commit above when the page is next refreshed. Every claim on the page has a source file in its
Sources tab. A claim that could not be checked is marked "unverified".
