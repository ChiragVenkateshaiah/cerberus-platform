# The Cerberus CLI

Planned design; most commands are not built yet.

Date: 2026-12-31. Decision: [ADR 0050 Amendment 2](../adr/0050-console-product-shell.md#amendment-2-2026-12-31) (Accepted 2026-12-31, design stage). Plan: [three layers, CLI first](../plans/2026-12-31-console-three-layers-cli.md).

Idea source: the OpenCode CLI docs (ideas only); the text and code are ours.

## What the CLI is

The CLI runs one background server on your laptop. Clients connect to that server. A client is a screen that you use. The server does the work.

- One server. Two or more clients can connect to it at the same time.
- The terminal client (TUI) is built today.
- A desktop client and a web client come later.
- The TUI, a headless `run` on the fake model, `serve`, the shared service and the private server are built. The other commands are planned, one slice at a time.

## The three layers

1. **Terminal client.** It owns the theme, the keys, the input, the tabs, the alerts and the diffs.
2. **Background server.** It owns sessions, agents, models, permissions, tools, plugins and MCP.
3. **Extension points.** These are plugins, the SDK, the HTTP API and the client library. They are design only. Nothing is built or published.

A client never reads `cerberus.json`. The server never reads `cli.json`.

## The config split

Each layer has its own config file.

| Setting | File | Owner |
|---|---|---|
| Theme | `cli.json` | Terminal client |
| Keys and the leader key (`keys`, `keys.leader`) | `cli.json` | Terminal client |
| Start state of the sidebar and the tool blocks (`startSidebar`, `startToolBlocks`) | `cli.json` | Terminal client |
| Sessions | `cerberus.json` | Server |
| Agents | `cerberus.json` | Server |
| Models | `cerberus.json` | Server |
| Permissions | `cerberus.json` | Server |
| Tools | `cerberus.json` | Server |
| Plugins | `cerberus.json` | Server (gated, not built) |
| MCP | `cerberus.json` | Server (gated, not built) |
| Ollama provider (`provider.ollama`) | `cerberus.json`, global file only | Server (keys checked; adapter not built, ADR 0051) |

The paths are:

- Client config: `cli.json` or `cli.jsonc` in `~/.config/cerberus/`. When `XDG_CONFIG_HOME` is an absolute path, the folder is `$XDG_CONFIG_HOME/cerberus/`.
- Server config: `~/.config/cerberus/cerberus.json`, or `cerberus.jsonc`.
- Project config: `cerberus.json`, or `cerberus.jsonc`, in your project folder.
- State: `~/.cerberus/`. The token, the sessions, the decision marks and the house rules stay here.
- The token file is `~/.cerberus/console.token`.

Both config files accept JSONC. JSONC allows comments and trailing commas. If `cli.json` and `cli.jsonc` sit in one folder, that is an error. The error names both files.

The `/settings` panel in the terminal client (ADR 0052) shows the `theme`, `startSidebar` and `startToolBlocks` settings, and the key rows (each action chord and the leader chord). A change lasts for the run until Save. Save writes the changed settings to `cli.json` or `cli.jsonc`, and only the owner's Enter on the Save row writes (ADR 0052 D4). The theme change applies at the next start. Enter on a key row takes the next key press as the new chord. A reserved chord, a chord that another action uses, and a chord that is the default of another action are refused with a fixed line. Undo changes drops the run changes (ADR 0052 D2, slice ST4).

The precedence is, from low to high:

1. Defaults.
2. The global file in `~/.config/cerberus/`.
3. The project file.
4. Server start flags.

Objects merge deeply. Arrays and scalars replace the lower value.

### Why the split exists

Two clients can share one server. The terminal and the desktop both use the same sessions, agents, models and permissions. If those settings lived in a client file, each client could show a different answer. So the server owns them in `cerberus.json`. Each client keeps only its own look and keys in `cli.json`.

## The scope and the Ollama keys

Only the global file sets `scope` (`cerberus` or `generic`, default `cerberus`). The start flag
`--scope cerberus` narrows it. `--scope generic` cannot widen it. In the generic scope the terminal
status line shows `scope: generic`, and `--decisions` and `--house-rules` are refused. The shared
service and `--standalone` always use the cerberus scope.

The global file may hold `provider.ollama` (ADR 0051 D2):

| Key | Value |
|---|---|
| `enabled` | `true` or `false` (default). `true` needs the other three keys and `"scope": "generic"` in the global file. |
| `url` | `http://127.0.0.1:PORT` or `http://[::1]:PORT`. No path. |
| `models` | 1 to 8 names: lowercase letters, digits, `.`, `_`, `:` and `-`. No `/`. |
| `model` | One of `models`. |

With `enabled: true` and no generic scope, `serve` and `--investigator` stop. This includes a
narrowing with `--scope cerberus`. With a global file in the generic scope, the shared service and
`--standalone` still start, in the cerberus scope, and ignore the provider.

The top-level `model` may be `ollama:NAME`, in the global or a project file, only when `NAME` is in
`provider.ollama.models`. Nothing calls Ollama yet.

## Project files

A project file may only make settings stricter. It can narrow a permission. It can pick a model from the global allowlist. It can pick a default agent.

A project file may not do these things:

- Set the scope.
- Add a plugin, MCP, a shell or a provider.
- Widen a permission.
- Point outside the project.

The project search starts at the start folder. It goes up and stops at the git root. With no git root, it stops at the start folder.

A project file is read with an allowlist. Any key that is not on the list is an error. A cloned repository is not trusted by default.

## Rules for both files

- No secret in either file. The loaders reject keys named `token`, `key`, `secret`, `password` and `apiKey`.
- No `{env:...}` or `{file:...}` substitution in version 1.
- The server refuses a config file that is group-writable, world-writable, or owned by another user.
- Limits: `cli.json` is 4 KB. `cerberus.json` is 16 KB.
- Unknown keys warn on the server. In a project file they are errors. The client ignores them.
- Bad files: the client falls back to the defaults and shows one line. The server stops at start and prints the file path and the reason.
- Error text prints the file path and the key name. It never prints the value.
- Reserved keys are gated by ADR 0043 D3: `plugin`, `mcp`, `shell`, `edit`, `provider` and `share`. The `provider` key opens only for `ollama`, and only after ADR 0051 is accepted.

## Migration from `~/.cerberus/console.json`

Today the client reads `~/.cerberus/console.json`. Only the client settings are read: `theme`, `startSidebar`, `startToolBlocks`, `keys` and `keys.leader`.

- With no `cli.json` or `cli.jsonc`, the client still reads the old file.
- The client shows a one-line notice. The notice shows the copy command.
- Nothing moves or writes the old file on its own.
- The notice shows this command: `install -Dm600 ~/.cerberus/console.json ~/.config/cerberus/cli.json`. It creates the folder and sets mode 0600. The panel's first Save can also copy the non-default values (ADR 0052 D9).
- The fallback is removed one release after 0.1.0.

## Commands

Source of the list: the OpenCode CLI page, page 1 (ideas only). Every row is on that page except `serve`, which is ours. The page has `--server` for the same job. Each command gets its own slice. The slice names come from the plan, section 7.

| Command | What it does | Status | Source |
|---|---|---|---|
| TUI (no argument) | Opens the terminal client | Built (`make tui`) | OpenCode page 1 |
| `<directory>` | Sets the folder for `serve`. An attaching client checks that the folder exists and sends nothing; its notice says the folder is not sent | Built (S4 PR B) | OpenCode page 1 |
| `serve` | Starts the server in the foreground | Built (S4 PR A) | Ours (not on the OpenCode page; the page has `--server` for the same job) |
| `--server <URL>` (attach) | Connects a client to a running server; loopback only | Built (S4 PR B) | OpenCode page 1 |
| `run` | Runs one request on the fake model and on Ollama | Built on the fake model (21.20q); Ollama support planned, slice S6 | OpenCode page 1 |
| `service start` | Starts the shared service | Built (S4b) | OpenCode page 1 |
| `service set disabled true` | Stops the shared service. Private servers are then the default (S4c) | Built (S4b, S4c) | OpenCode page 1 |
| `service unset disabled` | Returns to the automatic use of the shared service; starts nothing | Built (S4b) | OpenCode page 1 |
| `--standalone` | Starts a private server for one client | Built (S4c) | OpenCode page 1 |
| `mini` | A second interface on the same HTTP API and token | Planned, slice S6b | OpenCode page 1 |
| `debug paths` | Prints the local paths; starts no server | Planned, slice S7 | OpenCode page 1 |
| `uninstall` | Removes the install | Out of scope (nothing is distributed) | OpenCode page 1 |

Other commands from the docs are not on this page. Each one needs its own docs page first.

## The shared service

The shared service is the `serve` server in the background. Run it from the repository root:

```
make service ARGS='start'
make service ARGS='set disabled true'
make service ARGS='unset disabled'
```

The same commands are `python -m cerberus_app service ...`, run from `console/` with `agents` on `PYTHONPATH`.

- It uses the cerberus scope and the fake model. It has no decision marks, no live reads and no Bedrock. With the fake model, two sessions can run a turn at the same time.
- It listens on `127.0.0.1` on a free port. The port and its process id are in `~/.cerberus/service.port`.
- `start` reads the server config of the current folder and takes no folder argument. With `make`, the current folder is `console/`. The child process gets no `AWS_*` variable.
- `start` does not need the web build.
- The line "already running" is not a health check. `start` reads the record and the process id, and sends no request.

Values (fixed; no flag and no variable changes them):

| Value | Time |
|---|---|
| Idle limit (no request with the token, no running turn or stream) | 30 minutes |
| Hard maximum (it also cuts a running turn) | 12 hours |
| Wait of `start` and of `set disabled true` | 10 s |
| Check of the flag and the limits | 0.5 s |
| Health check of a client | 1 s |

How to stop it: `make service ARGS='set disabled true'`. There is no `service stop`. The command writes `~/.cerberus/service.disabled` and waits. It sends no signal. While the flag is set, `start` refuses, no client uses the service, and plain `make tui` uses a private server. A flag that is not a private file with exactly `false` counts as set. `serve` does not read the flag.

One server holds the state folder. `make serve`, `make app-investigator` and the other investigator starts fail while the service runs, and `start` fails while one of them runs. A new start writes a new token, and an open terminal client does not reconnect.

The terminal client uses a running service only with no `--server`, no `CERBERUS_INV_URL` and no `CERBERUS_INV_TOKEN_FILE`. Otherwise, or with no service, it behaves as before. With the disabled flag set, see the private server below. `cerberus run` does not look for the service (slice S6).

## The private server

```
make tui ARGS='--standalone [directory] [--last]'
```

- The script `console/scripts/tui.sh` starts the server and then the terminal client. The client starts no process.
- The server has the defaults of the shared service: cerberus scope and fake model, with no decision marks, no live reads and no Bedrock. The child process gets no `AWS_*` variable.
- It has its own state folder (`cerberus-standalone-*` under `TMPDIR`, mode 0700), lock, token and free port. It does not touch the files of the shared service.
- The directory is the start folder of the server config. The default is the current folder (with `make`, the repository root). A relative directory resolves from `console/tui`, so `.` is not the repository root; the default is the caller's folder.
- The server ends when its client ends, and removes the folder. Sessions are lost at exit. It has no idle limit and no maximum lifetime.
- It takes no `--server`, and it refuses `CERBERUS_INV_URL` and `CERBERUS_INV_TOKEN_FILE`.
- While the disabled flag is set, plain `make tui` uses a private server. `set disabled true` does not stop a private server.
- To reach a `make serve` while the flag is set, give its address: `make tui ARGS='--server http://127.0.0.1:8765'`.

## The local model

Ollama is planned under [ADR 0051](../adr/0051-local-model-provider-ollama.md). Only its config keys are built.

- Ollama runs only on loopback: `http://127.0.0.1:<port>` or `http://[::1]:<port>` (ADR 0051 intent).
- You must bind Ollama to `127.0.0.1` (ADR 0051 intent). If Ollama listens on `0.0.0.0`, other machines can reach it. Cerberus cannot enforce this.
- The model is a test model. Its output is not evaluated (ADR 0051 intent).

## Where to read more

- [ADR 0050 Amendment 2](../adr/0050-console-product-shell.md#amendment-2-2026-12-31): the three layers, the config split, the shared service and the CLI slices.
- [The plan](../plans/2026-12-31-console-three-layers-cli.md): the build steps S0 to S7 and the owner choices.
- [ADR 0043](../adr/0043-console-feature-scope-clean-room.md): the gated functions and the clean-room rule.
- [ADR 0046](../adr/0046-console-house-rules-file.md): the house rules file in `~/.cerberus/`.
- [ADR 0042](../adr/0042-console-desktop-and-rust.md): the desktop is not built.
