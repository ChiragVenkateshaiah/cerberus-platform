#!/usr/bin/env bash
# Smoke test of the console container image (ADR 0038 D5; step 21.10c). Run it with
# `make app-docker-smoke`, which builds the image and passes APP_IMAGE, APP_NETWORK and
# APP_RUN_FLAGS, so that the flags under test are the flags of `make app-docker`.
# Local Docker only: no push, no AWS, no secrets. It removes what it created, and only that.
set -euo pipefail

: "${APP_IMAGE:?run through make app-docker-smoke}"
: "${APP_NETWORK:?run through make app-docker-smoke}"
: "${APP_RUN_FLAGS:?run through make app-docker-smoke}"
read -r -a run_flags <<<"$APP_RUN_FLAGS"

name="cerberus-console-smoke-$$"
url="http://127.0.0.1:8765"
work="$(mktemp -d)"
made_network=""

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  if [ -n "$made_network" ]; then docker network rm "$APP_NETWORK" >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

fail() {
  echo "FAIL  $1" >&2
  docker logs "$name" >&2 2>/dev/null || true
  exit 1
}
ok() { echo "ok    $1"; }

# status <curl args...>: prints the HTTP status; headers and body go to $work.
status() {
  curl -s --max-time 10 -D "$work/headers" -o "$work/body" -w '%{http_code}' "$@" || true
}

if ! docker network inspect "$APP_NETWORK" >/dev/null 2>&1; then
  docker network create "$APP_NETWORK" >/dev/null
  made_network=1
fi

docker run -d --name "$name" --network "$APP_NETWORK" -p 127.0.0.1:8765:8765 \
  "${run_flags[@]}" "$APP_IMAGE" >/dev/null ||
  fail "port 8765 may be in use by another process; the container did not start"

health=""
for _ in $(seq 1 60); do
  health="$(docker inspect -f '{{.State.Health.Status}}' "$name")"
  [ "$health" = healthy ] && break
  sleep 1
done
[ "$health" = healthy ] || fail "HEALTHCHECK did not become healthy (state: $health)"
ok "HEALTHCHECK is healthy"

published="$(docker port "$name")"
[ "$published" = "8765/tcp -> 127.0.0.1:8765" ] || fail "unexpected publish: $published"
ok "published on 127.0.0.1 only"

[ "$(status "$url/api/health")" = 200 ] || fail "health with the right Host is not 200"
grep -q '"mode":"recorded"' "$work/body" || fail "health does not say mode recorded"
grep -q '"frontend":"dist"' "$work/body" || fail "the built frontend is not in the image"
grep -q '"investigator":false' "$work/body" || fail "the investigator is on in the image"
ok "health: 200, mode recorded, built frontend, investigator off"

for path in /api/runs /api/security /api/replay/w01; do
  [ "$(status "$url$path")" = 200 ] || fail "$path is not 200"
done
ok "recorded data and security snapshot answer 200"

[ "$(status -H 'Host: evil.example:8765' "$url/api/health")" = 400 ] ||
  fail "a wrong Host is not 400"
ok "wrong Host: 400"

[ "$(status -H 'Origin: http://evil.example' "$url/api/health")" = 403 ] ||
  fail "a foreign Origin is not 403"
ok "foreign Origin: 403"

[ "$(status "$url/")" = 200 ] || fail "the page is not 200"
grep -qi "^content-security-policy:.*style-src 'self' 'nonce-" "$work/headers" ||
  fail "no CSP with a nonce"
grep -qi "^content-security-policy:.*require-trusted-types-for 'script'" "$work/headers" ||
  fail "no Trusted Types directive in the CSP"
grep -qi '^x-content-type-options: nosniff' "$work/headers" || fail "no nosniff header"
grep -q '__CSP_NONCE__' "$work/body" && fail "the nonce placeholder is still in the page"
grep -q '/assets/' "$work/body" || fail "the page does not reference the web build assets"
ok "CSP with a nonce and Trusted Types, nosniff, the web build page"

[ "$(status "$url/tt-allow.js")" = 200 ] || fail "the Trusted Types policy file is not 200"
ok "tt-allow.js: 200"

[ "$(docker exec "$name" id -u)" = 10001 ] || fail "the process is not uid 10001"
[ "$(docker exec "$name" id -g)" = 10001 ] || fail "the process is not gid 10001"
ok "uid and gid 10001"

docker exec "$name" sh -c 'touch /smoke-probe' >/dev/null 2>&1 && fail "a write to / worked"
ok "write to / fails (with the run flags)"

# Without --read-only too: the files themselves must not be writable by uid 10001.
docker run --rm --network none --entrypoint sh "$APP_IMAGE" -c '
  ! touch /smoke-probe 2>/dev/null &&
  [ -z "$(find /app ! -user root)" ] &&
  [ -z "$(find /app -writable)" ]' || fail "app files are writable or not owned by root"
ok "app files are root-owned and not writable, also without --read-only"

if docker run --rm --network none --entrypoint python "$APP_IMAGE" -c 'import boto3' \
  >"$work/out" 2>&1; then
  fail "boto3 can be imported in the image"
fi
grep -q "No module named 'boto3'" "$work/out" || fail "the boto3 import failed for another reason"
ok "import boto3 fails: not installed"

# expect_refusal <label> <docker run args...>: exit code 2, a refusal, and no value echoed.
expect_refusal() {
  local label="$1" code=0
  shift
  timeout 60 docker run --rm --network none "$@" >"$work/out" 2>&1 || code=$?
  [ "$code" = 2 ] || fail "$label: exit $code, not 2"
  grep -q '^Refused: ' "$work/out" || fail "$label: no refusal message"
  grep -q 'smoke-canary' "$work/out" && fail "$label: a value was echoed"
  ok "$label: exit 2"
}
expect_refusal "-e AWS_ACCESS_KEY_ID" -e AWS_ACCESS_KEY_ID=smoke-canary "$APP_IMAGE"
expect_refusal "-e AWS_PROFILE" -e AWS_PROFILE=smoke-canary "$APP_IMAGE"
expect_refusal "-e AWS_CONTAINER_CREDENTIALS_FULL_URI" -e AWS_CONTAINER_CREDENTIALS_FULL_URI= "$APP_IMAGE"
expect_refusal "--live" "$APP_IMAGE" --live
expect_refusal "--port" "$APP_IMAGE" --port 9000
expect_refusal "--investigator" "$APP_IMAGE" --investigator

echo "smoke: all checks passed"
