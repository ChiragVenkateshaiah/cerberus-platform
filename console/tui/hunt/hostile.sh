#!/usr/bin/env bash
# Tester lane T4: the real terminal client against a hostile loopback server (hostile-server.ts) in tmux (C1, C2, C5).
# Usage: hostile.sh MODE   (flood | huge | garbage | slow | hostiletext)
# Reports: alive, client memory (RSS), time from Ctrl+C to exit, exit code, and the escape allow-list check of the captured screen.
set -u
MODE="${1:-hostiletext}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
export PATH="$HOME/.bun/bin:$PATH"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ftui-host-$MODE-XXXXXX")"
SESSION="ftui-host-$MODE-$$"
mkdir -p "$WORK/home/.cerberus"; chmod 700 "$WORK/home/.cerberus"
printf '%s' "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" > "$WORK/home/.cerberus/console.token"; chmod 600 "$WORK/home/.cerberus/console.token"
PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')"
SERVER_PID=""
cleanup() { tmux kill-session -t "$SESSION" 2>/dev/null; [ -n "$SERVER_PID" ] && { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }; [ -n "${KEEP_WORK:-}" ] || rm -rf "$WORK"; }
trap cleanup EXIT
( cd "$HERE" && exec bun hostile-server.ts "$PORT" "$MODE" ) >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
for i in $(seq 1 50); do curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/api/health" && break; sleep 0.2; done
tmux new-session -d -s "$SESSION" -x 120 -y 40 "cd '$REPO/console/tui' && HOME='$WORK/home' CERBERUS_INV_URL='http://127.0.0.1:$PORT' CERBERUS_INV_TOKEN_FILE='$WORK/home/.cerberus/console.token' CRASH_LOG='$WORK/crash.log' bun --conditions=browser --preload '$HERE/log-crash.ts' src/main.tsx; echo \$? > '$WORK/exit-code'; sleep 20"
sleep 4
tmux send-keys -t "$SESSION" "hello" ; sleep 0.3; tmux send-keys -t "$SESSION" Enter
sleep 6
PANE_PID="$(tmux list-panes -t "$SESSION" -F '#{pane_pid}')"
CLIENT_PID="$(pgrep -P "$PANE_PID" | head -1)"
RSS_KB="$(ps -o rss= -p "$CLIENT_PID" 2>/dev/null | tr -d ' ')"
tmux capture-pane -p -e -t "$SESSION" > "$WORK/screen.txt"
grep -q "stopped after an unexpected error" "$WORK/screen.txt" && echo "CRASH before any Ctrl+C: yes" || echo "crash before any Ctrl+C: no"
echo "MODE=$MODE client_rss_mb=$(( ${RSS_KB:-0} / 1024 ))"
# Is the client still answering keys? Open the help dialog with F1 and look for it.
tmux send-keys -t "$SESSION" F1; sleep 4
tmux capture-pane -p -e -t "$SESSION" > "$WORK/screen2.txt"
sed 's/\x1b\[[0-9;:]*m//g' "$WORK/screen2.txt" | grep -q "Help" && echo "responsive: yes (F1 opened Help within 4 s)" || echo "responsive: NO (F1 did not open Help within 4 s)"
tmux send-keys -t "$SESSION" Escape; sleep 0.5
T0=$(date +%s.%N)
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do tmux send-keys -t "$SESSION" C-c; sleep 0.5; [ -f "$WORK/exit-code" ] && break; done
for _ in $(seq 1 60); do [ -f "$WORK/exit-code" ] && break; sleep 0.5; done
T1=$(date +%s.%N)
tmux capture-pane -p -t "$SESSION" | grep -v "^\s*$" | tail -4 | cut -c1-120 | sed "s/^/last pane lines: /"
echo "terminal after exit: $(tmux display-message -p -t "$SESSION" "alt=#{alternate_on} cursor=#{cursor_flag} mouse=#{mouse_any_flag}")"
echo "exit code: $(cat "$WORK/exit-code" 2>/dev/null || echo none); seconds from first Ctrl+C to exit: $(python3 -c "print(round($T1-$T0,1))")"
python3 - "$WORK" <<'PY'
import re, sys
sgr = re.compile(r"\x1b\[[0-9;:]*m")
bad = []
for name in ("screen.txt", "screen2.txt"):
    t = open(sys.argv[1] + "/" + name, encoding="utf8", errors="replace").read()
    rest = sgr.sub("", t)
    m = re.search(r"[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩​-‏﻿]", rest)
    if m:
        bad.append((name, repr(rest[max(0, m.start() - 10): m.end() + 10])))
print("escape allow-list:", "FAIL " + str(bad) if bad else "PASS (only SGR colour codes; no control, bidi or zero-width character on screen)")
PY
[ -f "$WORK/crash.log" ] && { echo "crash log (first lines):"; head -12 "$WORK/crash.log" | cut -c1-160; }
grep -c . "$WORK/server.log" | sed 's/^/server log lines: /'
