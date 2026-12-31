# Owner look: the client settings panel

Date: 2027-01-01. Record: [ADR 0052](../adr/0052-cerberus-client-settings.md). Slice: ST5 (Phases.md step 21.23v).
Captures of this run: [t45 to t49](m1-verification/tui/) (fake data, 100 by 30, dark theme).

This guide runs the settings panel in a sandbox home folder. The real `~/.config` and `~/.cerberus` stay untouched.
Linux and macOS only. Save is refused on Windows.

## Before you start

- Run every command from the root of a checkout that holds this change.
- Run `make console-bun-install` once after a checkout. It needs Bun on `PATH`.
- Use two terminals. Terminal 1 runs the server. Terminal 2 runs the client.
- Set the sandbox variable in every terminal, with the same line. A new terminal does not keep it.
- If `$HOME/cerberus-look` exists from an earlier run, delete it first with the last command in this guide (`rm -r "$CERBERUS_SANDBOX"`). The sandbox must be new. An old `cli.json` makes rows read `(set in file)` before you save.
- If port 8765 is busy, use these full lines in place of the server and client lines in the steps. Use the same port in both terminals.
  - Terminal 1, start the server: `HOME="$CERBERUS_SANDBOX" PORT=8811 make app-investigator`
  - Terminal 1, restart the server: `HOME="$CERBERUS_SANDBOX" PORT=8811 make app-investigator`
  - Terminal 2, start the client: `HOME="$CERBERUS_SANDBOX" XDG_CONFIG_HOME="$CERBERUS_SANDBOX/.config" CERBERUS_INV_URL=http://127.0.0.1:8811 make tui`
  - Terminal 2, restart the client: `HOME="$CERBERUS_SANDBOX" XDG_CONFIG_HOME="$CERBERUS_SANDBOX/.config" CERBERUS_INV_URL=http://127.0.0.1:8811 make tui`

## The commands

Run these in the order shown. Each line is one command.

Make the sandbox folder (once, any terminal):

```sh
mkdir -m 700 "$HOME/cerberus-look"
```

Set the sandbox variable (every terminal, the same line):

```sh
export CERBERUS_SANDBOX="$HOME/cerberus-look"
```

Terminal 1, start the server:

```sh
HOME="$CERBERUS_SANDBOX" make app-investigator
```

Terminal 2, put Bun on `PATH` (run this before the next line):

```sh
export PATH="$HOME/.bun/bin:$PATH"
```

Terminal 2, start the client:

```sh
HOME="$CERBERUS_SANDBOX" XDG_CONFIG_HOME="$CERBERUS_SANDBOX/.config" make tui
```

Terminal 2, in the client, press these keys in order. They are not shell commands:

1. Type `/settings` and press Enter.
2. Press Down once, then Enter. The `startSidebar` row reads `hidden (changed)`.
3. Press End, then Up twice, then Enter. This is the Save row. The notice reads `Saved to cli.json`.
4. Press Escape, then Ctrl+C. The client quits.

Terminal 1, stop the server: press Ctrl+C. The terminal prints a `make` line that ends with `Interrupt`. This is expected.

Restart the server (terminal 1):

```sh
HOME="$CERBERUS_SANDBOX" make app-investigator
```

Restart the client (terminal 2):

```sh
HOME="$CERBERUS_SANDBOX" XDG_CONFIG_HOME="$CERBERUS_SANDBOX/.config" make tui
```

Terminal 2, in the client, type `/settings` and press Enter. The `startSidebar` row reads `hidden (set in file)`.

Check the saved file (any terminal):

```sh
ls -l "$CERBERUS_SANDBOX/.config/cerberus/"
```

```sh
cat "$CERBERUS_SANDBOX/.config/cerberus/cli.json"
```

Delete the sandbox when you finish (any terminal):

```sh
rm -r "$CERBERUS_SANDBOX"
```

## What the executor ran

| Command or step | Run | How |
|---|---|---|
| `mkdir -m 700 "$HOME/cerberus-look"` and `export CERBERUS_SANDBOX=...` | yes | literal lines, in tmux with `HOME` set to a new temporary folder, so the sandbox was new and empty |
| `export PATH="$HOME/.bun/bin:$PATH"` | yes | literal line; with the temporary `HOME` it added no folder, and Bun came from the `PATH` already set |
| `HOME="$CERBERUS_SANDBOX" make app-investigator` | partly | run with `PORT=8811` added (the busy-port form), in tmux with `env -i`; the server printed its address line |
| `HOME="$CERBERUS_SANDBOX" XDG_CONFIG_HOME="$CERBERUS_SANDBOX/.config" make tui` | partly | run with `CERBERUS_INV_URL=http://127.0.0.1:8811` added, in tmux with `env -i` |
| Client keys (steps 1 to 4) | yes | tmux `send-keys` with the same keys; captures t45 to t48 were taken after each step |
| Save writes the file | yes | `cli.json` held only `"startSidebar": "hidden"`, mode 0600, in a folder with mode 0700 |
| Restart shows `(set in file)` | yes | second start in tmux, same fresh run; capture t49 |
| Terminal 1 Ctrl+C | yes | Ctrl+C sent to the server pane; it printed a `make` line that ends with `Interrupt` |
| `ls -l` and `cat` on `cli.json` | partly | run with the resolved sandbox path of the temporary `HOME`, not the variable |
| `rm -r` of the sandbox | partly | run on the resolved temporary folder after the captures, not the literal line |

## Owner checklist

1. Open `/settings` and read the rows. Each row shows a name and a value.
2. Change `startSidebar` with Enter. The row reads `(changed)`.
3. Move to Save and press Enter. The notice reads `Saved to cli.json. A theme change applies at next start.`
4. Restart the client and open `/settings`. The changed row reads `(set in file)`.
5. Read `cli.json` in the sandbox. It holds the changed keys only, and the file mode is 600.
6. Delete the sandbox folder with the last command.
