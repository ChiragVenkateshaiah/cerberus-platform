#!/usr/bin/env bash
# 18.8 PR C: once the e1-prompt-freeze tag exists, agents/triage/FROZEN.json at HEAD must equal
# the tagged one byte for byte. With no tag it prints "skip" and exits 0. Read-only git.
#   orchestration/check_freeze_tag.sh
# Exit 0 equal or skipped, 1 differs, 2 not in a git repo.
set -uo pipefail

TAG="e1-prompt-freeze"
FILE="agents/triage/FROZEN.json"

cd "$(git rev-parse --show-toplevel)" || exit 2

if ! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  echo "skip: no $TAG tag"
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
if ! git show "$TAG:$FILE" >"$TMP/tagged" 2>/dev/null; then
  echo "FAIL: $FILE is not in the $TAG tag"
  exit 1
fi
if ! git show "HEAD:$FILE" >"$TMP/head" 2>/dev/null; then
  echo "FAIL: $FILE is not in HEAD"
  exit 1
fi
if cmp -s "$TMP/tagged" "$TMP/head"; then
  echo "ok: $FILE equals the $TAG tag"
  exit 0
fi
echo "FAIL: $FILE at HEAD differs from the $TAG tag"
exit 1
