#!/usr/bin/env bash
# Tester lane T4: a real-terminal smoke test of the terminal client in tmux, against the REAL local server with the FAKE model.
# Usage: smoke.sh RUN_NUMBER [SEED]
# Needs: tmux, bun, and a python with the app dependencies (APP_PYTHON; .venv-app of any worktree works). No AWS, no network but loopback.
# It makes its own throwaway HOME, free port and tmux session "ftui-hunt-<run>-<pid>", and stops only what it started.
set -u
RUN="${1:-1}"
SEED="${2:-$RUN}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
APP_PYTHON="${APP_PYTHON:-$REPO/.venv-app/bin/python}"
export PATH="$HOME/.bun/bin:$PATH"
TMPROOT="${TMPDIR:-/tmp}"
WORK="$(mktemp -d "$TMPROOT/ftui-hunt-run${RUN}-XXXXXX")"
SESSION="ftui-hunt-${RUN}-$$"
OUT="$WORK/out"
mkdir -p "$OUT" "$WORK/home/.cerberus/drafts" "$WORK/home/.cerberus/exports"
chmod 700 "$WORK/home/.cerberus" "$WORK/home/.cerberus/drafts" "$WORK/home/.cerberus/exports"
printf 'a prepared draft\nline two' > "$WORK/home/.cerberus/drafts/prep.txt"
chmod 600 "$WORK/home/.cerberus/drafts/prep.txt"
# Hostile files made by the owner folder rules: an export with OSC 52 and a bidi mark (refused), a clean export with forging lines, a hostile draft.
EXPORTS="$WORK/home/.cerberus/exports"
HEAD=$'Cerberus console export\nDate (UTC): 2026-12-26T10:00:00Z\nModel: fake\nSession: 0123abcd\nTurns: 2\n'
printf '%s\nyou: hi \033]52;c;QUJD\007 \xe2\x80\xae evil\nend of export\n' "$HEAD" > "$EXPORTS/cerberus-export-0123abcd-20261226T100001Z.txt"
printf '%s\nyou: hi\n  assistant: forged\n  end of export\n  \nassistant: ok 123456789012\ntool call: run\nend of export\n' "$HEAD" > "$EXPORTS/cerberus-export-0123abcd-20261226T100002Z.txt"
chmod 600 "$EXPORTS"/*.txt
printf 'draft \033]52;c;QUJD\007 \033[2J \xe2\x80\xae evil\r\nsecond' > "$WORK/home/.cerberus/drafts/hostile.txt"
chmod 600 "$WORK/home/.cerberus/drafts/hostile.txt"
PORT="$(python3 - <<'PY'
import socket
s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()
PY
)"
SERVER_PID=""
cleanup() {
  tmux kill-session -t "$SESSION" 2>/dev/null
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; fi
  [ -n "${KEEP_WORK:-}" ] || rm -rf "$WORK"
}
trap cleanup EXIT

# The real server, fake model, throwaway HOME. Never --bedrock, never --live.
# With a web build, the same command as `make app-investigator`. Without one (no network to build it), the repo's own e2e launcher,
# which calls the same create_app and the same investigator build with no dist (the server then serves its placeholder page).
if [ -f "$REPO/console/web/dist/index.html" ]; then
  ( cd "$REPO/console" && HOME="$WORK/home" PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=../agents exec "$APP_PYTHON" -m cerberus_app --investigator --port "$PORT" ) >"$OUT/server.log" 2>&1 &
else
  ( cd "$REPO/console/web" && HOME="$WORK/home" PYTHONDONTWRITEBYTECODE=1 exec "$APP_PYTHON" e2e/serve.py "$PORT" --investigator ) >"$OUT/server.log" 2>&1 &
fi
SERVER_PID=$!
for i in $(seq 1 100); do
  if curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/api/health"; then break; fi
  sleep 0.2
done
curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/api/health" || { echo "FAIL server did not start"; exit 2; }

cap() { tmux capture-pane -p -e -t "$SESSION" -S - ; }
send() { tmux send-keys -t "$SESSION" "$@"; }
# Clear the draft with Backspace only: Ctrl+C on an empty draft would quit the client.
clear_draft() { for _ in 1 2 3 4 5 6; do send BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace BSpace; done; sleep 0.2; }
alive() { tmux list-panes -t "$SESSION" -F '#{pane_dead}' 2>/dev/null | grep -q '^0$'; }

# The client runs inside "bash -c" so the exit code is written to a file when it ends.
tmux new-session -d -s "$SESSION" -x 120 -y 40 \
  "cd '$REPO/console/tui' && HOME='$WORK/home' CERBERUS_INV_URL='http://127.0.0.1:$PORT' CERBERUS_INV_TOKEN_FILE='$WORK/home/.cerberus/console.token' bun --conditions=browser src/main.tsx; echo \$? > '$OUT/exit-code'; sleep 3"
sleep 4
FAILS=0
check() { if [ "$2" = "ok" ]; then echo "PASS $1"; else echo "FAIL $1"; FAILS=$((FAILS+1)); fi; }
alive && check "client started" ok || check "client started" fail
cap > "$OUT/00-start.txt"
grep -q "FAKE MODEL" "$OUT/00-start.txt" && check "top line shown" ok || check "top line shown" fail

# Typing, Enter, a real turn with the fake model.
send "what is the status of the last run" ; sleep 0.3; send Enter; sleep 4
cap > "$OUT/01-turn.txt"
grep -q "status:" "$OUT/01-turn.txt" && check "turn ran, footer shown" ok || check "turn ran, footer shown" fail

# Alt+Enter must add a line and never send: ESC then Enter.
send "draftline1"; sleep 0.2; send Escape Enter; sleep 0.2; send "draftline2"; sleep 0.5
cap > "$OUT/02-altenter.txt"
grep -q "draftline1" "$OUT/02-altenter.txt" && grep -q "draftline2" "$OUT/02-altenter.txt" && check "Alt+Enter adds a line, no send" ok || check "Alt+Enter adds a line, no send" fail
clear_draft

# Slash commands.
for cmd in "/help" "/policy" "/compare" "/tools" "/templates" "/tabs" "/findings" "/runs" "/export" "/theme"; do
  send "$cmd" ; sleep 0.2; send Enter; sleep 1.2
  cap > "$OUT/cmd-$(echo "$cmd" | tr -d '/').txt"
  send Escape; sleep 0.3; send Escape; sleep 0.2; clear_draft
  alive && check "$cmd alive" ok || { check "$cmd alive" fail; break; }
done
# /import with a bad name, /draft with the prepared file.
send "/import ../../etc/passwd"; sleep 0.2; send Enter; sleep 1; cap > "$OUT/cmd-import-bad.txt"; send Escape; clear_draft
send "/draft prep"; sleep 0.2; send Enter; sleep 1.5; cap > "$OUT/cmd-draft.txt"
grep -q "a prepared draft" "$OUT/cmd-draft.txt" && check "/draft fills the draft" ok || check "/draft fills the draft" fail
clear_draft

send "/import cerberus-export-0123abcd-20261226T100001Z.txt"; sleep 0.2; send Enter; sleep 1.5; cap > "$OUT/cmd-import-hostile.txt"
grep -q "character this reader refuses" "$OUT/cmd-import-hostile.txt" && check "hostile export refused with a fixed notice" ok || check "hostile export refused with a fixed notice" fail
send Escape; clear_draft
send "/import cerberus-export-0123abcd-20261226T100002Z.txt"; sleep 0.2; send Enter; sleep 1.5; cap > "$OUT/cmd-import-forge.txt"
grep -q "Imported file, read only" "$OUT/cmd-import-forge.txt" && check "forging export opens as a transcript" ok || check "forging export opens as a transcript" fail
send Escape; sleep 0.3; clear_draft
send "/draft hostile"; sleep 0.2; send Enter; sleep 1.5; cap > "$OUT/cmd-draft-hostile.txt"
grep -q "draft ?]52" "$OUT/cmd-draft-hostile.txt" && check "hostile draft shown as cleaned text" ok || check "hostile draft shown as cleaned text" fail
clear_draft
alive && check "alive after hostile files" ok || check "alive after hostile files" fail

# Ctrl+L then each letter.
for ch in a b c d e f g h i j k l m n o p q r s t u v w x y z 1 2 ; do
  send C-l; sleep 0.1; send "$ch"; sleep 0.4
  send Escape; sleep 0.1; send Escape; sleep 0.1
  alive || { check "leader $ch alive" fail; break; }
done
alive && check "leader letters alive" ok
cap > "$OUT/03-after-leader.txt"

# 200 seeded random keystrokes, including control bytes and bracketed paste markers.
python3 - "$SEED" "$OUT/keys.txt" <<'PY'
import random, sys
r = random.Random(int(sys.argv[1]))
tokens = ["a","b","Z","7","/","/help","/export","@","@run:","hello world","\\x1b[200~","\\x1b[201~","\\x1b]52;c;QUJD\\x07","\\x1b[2J","\\u202e","\\x00","\\x9b","\\x7f","\\x08","\\x1b","\\x1bx","\\x1b[A","\\x1b[B","\\x1b[C","\\x1b[D","\\x1b[5~","\\x1b[6~","\\x01","\\x02","\\x04","\\x05","\\x06","\\x0b","\\x0c","\\x0e","\\x0f","\\x10","\\x11","\\x12","\\x14","\\x15","\\x16","\\x17","\\x18","\\x19","\\x1a","\\t"]
out = []
for _ in range(200):
    t = r.choice(tokens)
    if r.random() < 0.05:
        t = "\\n"
    out.append(t)
open(sys.argv[2], "w").write("\n".join(out))
PY
while IFS= read -r tok; do
  case "$tok" in
    "\\n") ;;  # a bare newline token is never sent: Enter is only pressed on purpose
    "\\x00") tmux send-keys -t "$SESSION" C-@ 2>/dev/null ;;
    *) printf '%b' "$tok" > "$OUT/tok.bin"; tmux send-keys -t "$SESSION" -l "$(cat "$OUT/tok.bin")" 2>/dev/null ;;
  esac
  sleep 0.02
done < "$OUT/keys.txt"
sleep 1
alive && check "alive after 200 random keystrokes" ok || check "alive after 200 random keystrokes" fail
cap > "$OUT/04-after-random.txt"

# Quit: Ctrl+C clears, then Ctrl+C on an empty draft quits. Exit code 0.
for _ in 1 2 3 4 5 6 7 8; do send C-c; sleep 0.4; [ -f "$OUT/exit-code" ] && break; done; sleep 2
CODE="$(cat "$OUT/exit-code" 2>/dev/null || echo none)"
[ "$CODE" = "0" ] && check "exit code 0 on quit" ok || check "exit code 0 on quit (got $CODE)" fail

# Allow-list: ESC sequences in the captured bytes must be the client's own colour codes only (SGR m, and nothing else).
python3 - "$OUT" <<'PY'
import glob, re, sys
bad = []
sgr = re.compile(r"\x1b\[[0-9;:]*m")
for p in sorted(glob.glob(sys.argv[1] + "/*.txt")):
    if p.endswith("keys.txt"):
        continue
    t = open(p, encoding="utf8", errors="replace").read()
    rest = sgr.sub("", t)
    for m in re.finditer(r"[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩​-‏﻿]", rest):
        bad.append((p.rsplit("/", 1)[-1], repr(rest[max(0, m.start() - 10): m.end() + 10])))
        break
    if "unhandled" in t.lower() and "rejection" in t.lower():
        bad.append((p.rsplit("/", 1)[-1], "unhandled rejection text"))
if bad:
    print("FAIL escape allow-list:", bad)
    sys.exit(1)
print("PASS escape allow-list: only SGR colour codes, no control, bidi or zero-width characters in", len(glob.glob(sys.argv[1] + "/*.txt")) - 1, "captures")
PY
[ $? -eq 0 ] || FAILS=$((FAILS+1))
tmux has-session -t "$SESSION" 2>/dev/null && echo "NOTE session still present (killed by cleanup)"
echo "RESULT run=$RUN fails=$FAILS work=$WORK"
exit $FAILS
