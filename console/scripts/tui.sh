#!/usr/bin/env bash
# The launcher of `make tui` (step 21.23g; ADR 0050 D13). The terminal client starts no process,
# so this script starts the private server. $1 is the app Python (absolute); the rest are the
# client arguments. No argument and no token is ever printed.
#
# Private mode: `--standalone`, or the shared service is disabled and no server is named.
set -eu
unset CDPATH

py=$1
shift
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)

explicit=
last=
directory=
directories=0
lasts=0
other=
for arg in "$@"; do
  case $arg in
    --standalone)
      if [ -n "$explicit" ]; then other=1; fi
      explicit=1
      ;;
    --last)
      last=1
      lasts=$((lasts + 1))
      ;;
    -*) other=1 ;;
    *)
      directory=$arg
      directories=$((directories + 1))
      ;;
  esac
done
plain=
if [ -z "$other" ] && [ "$directories" -le 1 ] && [ "$lasts" -le 1 ]; then plain=1; fi

need_python() {
  if [ ! -x "$py" ]; then
    echo "The app environment is missing. Run: make tui ARGS='--standalone'" >&2
    exit 1
  fi
}

private=
if [ -n "$explicit" ]; then
  if [ -z "$plain" ]; then
    echo "Usage: make tui ARGS='--standalone [directory] [--last]'" >&2
    exit 1
  fi
  if [ -n "${CERBERUS_INV_URL:-}" ] || [ -n "${CERBERUS_INV_TOKEN_FILE:-}" ]; then
    echo "--standalone does not use CERBERUS_INV_URL or CERBERUS_INV_TOKEN_FILE. Unset them." >&2
    exit 1
  fi
  need_python
  private=1
elif [ -n "$plain" ] && [ -z "${CERBERUS_INV_URL:-}" ] && [ -z "${CERBERUS_INV_TOKEN_FILE:-}" ]; then
  flag=${HOME:-}/.cerberus/service.disabled
  # no flag file: the shared service is enabled, and the client needs no Python
  if [ -e "$flag" ] || [ -L "$flag" ]; then
    need_python
    code=0
    (
      cd "$repo/console"
      PYTHONPATH="$repo/agents:$repo/console" exec "$py" -c \
        'import sys; from cerberus_app import service; sys.exit(10 if service.is_disabled() else 11)'
    ) 2>/dev/null || code=$?
    case $code in
      10) private=1 ;;
      11) ;;
      *)
        echo "Cannot read the disabled flag." >&2
        exit 1
        ;;
    esac
  fi
fi

if [ -z "$private" ]; then
  cd "$repo/console/tui"
  exec bun --conditions=browser src/main.tsx "$@"
fi

# a relative folder is read from console/tui, as the client reads it
start=$PWD
if [ "$directories" -eq 1 ]; then
  if ! start=$(cd "$repo/console/tui" && [ -d "$directory" ] && cd -- "$directory" 2>/dev/null && pwd); then
    echo "The folder must exist." >&2
    exit 1
  fi
fi

dir=$(mktemp -d -- "${TMPDIR:-/tmp}/cerberus-standalone-XXXXXXXX")
trap 'rm -rf -- "$dir"' EXIT
dir=$(cd -- "$dir" && pwd)
# `hold` is the server's stdin: fd 9 stays open in the client, so end of file means it is gone.
# `ready` carries the port. Keep this order, or the two FIFO opens deadlock.
mkfifo -m 600 "$dir/hold" "$dir/ready"
(
  cd "$repo/console"
  unset "${!AWS_@}"
  PYTHONPATH="$repo/agents:$repo/console" exec "$py" -m cerberus_app.standalone "$dir" "$start"
) <"$dir/hold" >"$dir/ready" &
server=$!
exec 9>"$dir/hold"
port=
code=0
read -r -t 30 port <"$dir/ready" || code=$?
if [ "$code" -ne 0 ] || ! [[ $port =~ ^[1-9][0-9]{0,4}$ ]]; then
  # end of file, not a time-out: the server is ending. Status 2: it printed the config error.
  if [ "$code" -eq 1 ]; then
    status=0
    wait "$server" || status=$?
    if [ "$status" -eq 2 ]; then exit 2; fi
  fi
  echo "The private server did not start." >&2
  exit 1
fi
cd "$repo/console/tui"
CERBERUS_INV_TOKEN_FILE="$dir/console.token" exec bun --conditions=browser src/main.tsx \
  --server "http://127.0.0.1:$port" ${last:+--last}
