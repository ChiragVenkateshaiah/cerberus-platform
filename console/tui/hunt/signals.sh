#!/usr/bin/env bash
# Tester lane T4: does the terminal client restore the terminal when a signal ends it (C5)? One signal per run.
# Usage: signals.sh TERM|INT|HUP|QUIT   (needs tmux, bun, APP_PYTHON; fake-model server on loopback, throwaway HOME)
set -u
SIG="${1:-TERM}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
APP_PYTHON="${APP_PYTHON:-$REPO/.venv-app/bin/python}"
export PATH="$HOME/.bun/bin:$PATH"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ftui-sig-$SIG-XXXXXX")"
SESSION="ftui-sig-$SIG-$$"
mkdir -p "$WORK/home/.cerberus"; chmod 700 "$WORK/home/.cerberus"
PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')"
SERVER_PID=""
cleanup() { tmux kill-session -t "$SESSION" 2>/dev/null; [ -n "$SERVER_PID" ] && { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }; [ -n "${KEEP_WORK:-}" ] || rm -rf "$WORK"; }
trap cleanup EXIT
( cd "$REPO/console/web" && HOME="$WORK/home" PYTHONDONTWRITEBYTECODE=1 exec "$APP_PYTHON" e2e/serve.py "$PORT" --investigator ) >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
for i in $(seq 1 100); do curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/api/health" && break; sleep 0.2; done
# The client runs in a tmux pane; its own wrapper shell stays alive after it ends, so the pane state can be read.
tmux new-session -d -s "$SESSION" -x 100 -y 30 "cd '$REPO/console/tui' && HOME='$WORK/home' CERBERUS_INV_URL='http://127.0.0.1:$PORT' CERBERUS_INV_TOKEN_FILE='$WORK/home/.cerberus/console.token' bun --conditions=browser src/main.tsx; echo \$? > '$WORK/exit-code'; sleep 20"
sleep 4
FMT='alt=#{alternate_on} cursor=#{cursor_flag} mouse=#{mouse_any_flag} keypad=#{keypad_flag} insert=#{insert_flag}'
echo "BEFORE: $(tmux display-message -p -t "$SESSION" "$FMT")"
PANE_PID="$(tmux list-panes -t "$SESSION" -F '#{pane_pid}')"
# The client is the child (bun) of the wrapper shell. Only this process gets the signal.
CLIENT_PID="$(pgrep -P "$PANE_PID" -f "src/main.tsx" | head -1)"
[ -z "$CLIENT_PID" ] && CLIENT_PID="$(pgrep -P "$PANE_PID" | head -1)"
echo "client pid found: $([ -n "$CLIENT_PID" ] && echo yes || echo no)"
kill -s "$SIG" "$CLIENT_PID"
sleep 3
echo "AFTER:  $(tmux display-message -p -t "$SESSION" "$FMT")"
echo "EXIT: $(cat "$WORK/exit-code" 2>/dev/null || echo none)"
alive=no; kill -0 "$CLIENT_PID" 2>/dev/null && alive=yes
echo "client still running: $alive"
tmux capture-pane -p -e -t "$SESSION" | sed 's/\x1b\[[0-9;:]*m//g' | grep -v '^\s*$' | tail -3 | cut -c1-100
