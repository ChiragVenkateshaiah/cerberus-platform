#!/usr/bin/env bash
# Helpers for orchestration/verify.sh (make verify): one verify run at a time per repository,
# the time of each step, and the list of skipped checks. verify.sh sources this file, and so
# does orchestration/test_verify_lib.py. Sourcing only defines functions and variables.
#
# Lines that other scripts may grep (keep these prefixes):
#   ok    <name> (<n>s)           a passed step
#   FAIL  <name> (<n>s)           a failed step; the last 15 lines of its output follow
#   skip  <name> (<reason>)       a check that is not on this branch or not possible here
#   SKIPPED  <name> (<reason>)    a skip of a step that CI runs: fails the run unless
#                                 VERIFY_ALLOW_SKIP=1

VERIFY_LOCK_NAME="cerberus-verify.lock"

# verify_lock_path: the lock file. It is in the git directory that all worktrees share.
# VERIFY_LOCK_FILE overrides it (the tests use it).
verify_lock_path() {
  if [ -n "${VERIFY_LOCK_FILE:-}" ]; then
    echo "$VERIFY_LOCK_FILE"
    return 0
  fi
  local common
  common="$(git rev-parse --git-common-dir)" || return 1
  echo "$(cd "$common" && pwd)/$VERIFY_LOCK_NAME"
}

# verify_lock: take the one verify lock of the repository (every worktree shares it). It waits
# up to VERIFY_LOCK_WAIT seconds (default 5400, 90 minutes). VERIFY_NO_LOCK=1 skips the lock.
# A verify run started by another verify run (CERBERUS_VERIFY_HELD=1) does not wait for its
# own parent. Returns 1 when the wait times out.
verify_lock() {
  if [ "${VERIFY_NO_LOCK:-0}" = 1 ] || [ "${CERBERUS_VERIFY_HELD:-0}" = 1 ]; then
    return 0
  fi
  if ! command -v flock >/dev/null 2>&1; then
    echo "verify: warning: flock is not installed, running without the verify lock" >&2
    return 0
  fi
  local lockfile
  lockfile="$(verify_lock_path)" || return 1
  exec 9>"$lockfile" || {
    echo "verify: cannot open the lock file" >&2
    return 1
  }
  if ! flock -n 9; then
    echo "verify: waiting for another verify run (lock: .git/cerberus-verify.lock)"
    if ! flock -w "${VERIFY_LOCK_WAIT:-5400}" 9; then
      echo "verify: gave up after ${VERIFY_LOCK_WAIT:-5400}s waiting for another verify run"
      return 1
    fi
  fi
  export CERBERUS_VERIFY_HELD=1
  return 0
}

# verify_init: the state of one run. Call it once, after verify_lock.
verify_init() {
  fail=0
  SKIPS=()
  TIMES=()
  VERIFY_START="$(date +%s)"
  LOG="$(mktemp)"
  trap 'rm -f "$LOG"' EXIT
  # pytest prints one SKIPPED line per skipped test with -rs; _run_check collects them.
  export PYTEST_ADDOPTS="${PYTEST_ADDOPTS:+$PYTEST_ADDOPTS }-rs"
}

# check "name" command...: run a step; a failure sets fail=1.
check() { _run_check 0 "$@"; }

# check_strict "name" command...: like check, but a skipped pytest test fails the step
# (unless VERIFY_ALLOW_SKIP=1). Use it for the steps that CI runs with CERBERUS_REQUIRE_APP=1.
check_strict() { _run_check 1 "$@"; }

_run_check() {
  local strict="$1" name="$2" rc=0 t0 dt line skipped=""
  shift 2
  t0="$(date +%s)"
  "$@" >"$LOG" 2>&1 || rc=$?
  dt=$(($(date +%s) - t0))
  TIMES+=("$dt"$'\t'"$name")
  skipped="$(grep '^SKIPPED' "$LOG" || true)"
  while IFS= read -r line; do
    [ -n "$line" ] && SKIPS+=("$name: $line")
  done <<<"$skipped"
  if [ "$rc" = 0 ] && [ "$strict" = 1 ] && [ -n "$skipped" ]; then
    echo "SKIPPED  $name (pytest skipped tests, see skipped:)"
    [ "${VERIFY_ALLOW_SKIP:-0}" = 1 ] || fail=1
  elif [ "$rc" = 0 ]; then
    echo "ok    $name (${dt}s)"
  else
    echo "FAIL  $name (${dt}s)"
    tail -n 15 "$LOG"
    fail=1
  fi
}

# skip "name" "reason": a check that does not apply to this branch.
skip() {
  echo "skip  $1 ($2)"
  SKIPS+=("$1 ($2)")
}

# skip_ci "name" "reason": a skip of a step that CI runs. It fails the run unless
# VERIFY_ALLOW_SKIP=1.
skip_ci() {
  echo "SKIPPED  $1 ($2)"
  SKIPS+=("$1 ($2)")
  [ "${VERIFY_ALLOW_SKIP:-0}" = 1 ] || fail=1
}

# verify_finish: the skipped checks, the 5 slowest steps, the total, and the last line.
verify_finish() {
  local total=$(($(date +%s) - VERIFY_START)) s n
  if [ "${#SKIPS[@]}" -gt 0 ]; then
    echo "skipped:"
    printf '  %s\n' "${SKIPS[@]}"
  fi
  echo "slowest steps:"
  if [ "${#TIMES[@]}" -gt 0 ]; then
    printf '%s\n' "${TIMES[@]}" | sort -t$'\t' -k1,1nr | head -n 5 |
      while IFS=$'\t' read -r s n; do printf '  %4ss  %s\n' "$s" "$n"; done
  fi
  echo "total: ${total}s"
  if [ "$fail" = 0 ]; then
    echo "verify: all checks passed"
  else
    echo "verify: FAILED"
  fi
}
