#!/usr/bin/env bash
# Publish the built landing page to the standing edge (ADR 0024; plan
# docs/plans/2026-11-09-landing-page-publish.md).
#
# Usage: publish_site.sh DIR BUCKET DIST_ID URL
#
# Runs in CI (.github/workflows/console-site.yml) and as the owner fallback
# (make console-site-publish). It never echoes the bucket name, never mirrors
# the folder and never passes a bulk-delete flag: it deletes
# only the stale hashed files that cerberus_landing.publish says the builder
# owns, and only after the invalidation completes. healthz.txt and live.json
# are never touched.
set -euo pipefail

if [ "$#" -ne 4 ]; then
  echo "usage: $0 DIR BUCKET DIST_ID URL" >&2
  exit 2
fi
for a in "$1" "$2" "$3" "$4"; do [ -n "$a" ] || { echo "publish failed: empty argument" >&2; exit 2; }; done
DIR="$1"
BUCKET="$2"
DIST="$3"
URL="${4%/}"
HERE="$(cd "$(dirname "$0")" && pwd)"

IMMUTABLE="public, max-age=31536000, immutable"
S3_FLAGS=(--no-progress --only-show-errors)

fail() {
  echo "publish failed: $*" >&2
  exit 1
}

# 1. The build id comes from the page's own meta tag.
[ -f "$DIR/index.html" ] || fail "$DIR/index.html is missing; run make console-site"
BUILD_ID="$(sed -n 's/.*<meta name="cerberus-build" content="\([0-9a-f]\{64\}\)".*/\1/p' "$DIR/index.html" | head -n 1)"
[ -n "$BUILD_ID" ] || fail "no 64-hex cerberus-build meta tag in index.html"

# 2. Stylesheet.
for f in "$DIR"/site.*.css; do
  [ -f "$f" ] || fail "no site.*.css in $DIR"
  aws s3 cp "$f" "s3://$BUCKET/$(basename "$f")" "${S3_FLAGS[@]}" \
    --content-type "text/css; charset=utf-8" --cache-control "$IMMUTABLE"
done

# 3. The script.
for f in "$DIR"/site.*.js; do
  [ -f "$f" ] || fail "no site.*.js in $DIR"
  aws s3 cp "$f" "s3://$BUCKET/$(basename "$f")" "${S3_FLAGS[@]}" \
    --content-type "text/javascript; charset=utf-8" --cache-control "$IMMUTABLE"
done

# 4. Favicon and charts.
for f in "$DIR"/favicon.*.svg "$DIR"/img/*.svg; do
  [ -f "$f" ] || continue
  key="${f#"$DIR"/}"
  aws s3 cp "$f" "s3://$BUCKET/$key" "${S3_FLAGS[@]}" \
    --content-type "image/svg+xml" --cache-control "$IMMUTABLE"
done

# 5. The console page (19.1b): its hashed files first, its page after them and before the
# landing page, so the landing link never leads to a page that is not there yet.
for f in "$DIR"/console/console.*.css; do
  [ -f "$f" ] || fail "no console/console.*.css in $DIR"
  aws s3 cp "$f" "s3://$BUCKET/console/$(basename "$f")" "${S3_FLAGS[@]}" \
    --content-type "text/css; charset=utf-8" --cache-control "$IMMUTABLE"
done
for f in "$DIR"/console/console.*.js; do
  [ -f "$f" ] || fail "no console/console.*.js in $DIR"
  aws s3 cp "$f" "s3://$BUCKET/console/$(basename "$f")" "${S3_FLAGS[@]}" \
    --content-type "text/javascript; charset=utf-8" --cache-control "$IMMUTABLE"
done
for f in "$DIR"/console/explorer.*.json; do
  [ -f "$f" ] || fail "no console/explorer.*.json in $DIR"
  aws s3 cp "$f" "s3://$BUCKET/console/$(basename "$f")" "${S3_FLAGS[@]}" \
    --content-type "application/json; charset=utf-8" --cache-control "$IMMUTABLE"
done
# 19.3: the PWA files. Hashed manifest and icons first. The notice page, then the worker (which
# precaches both pages), then the shell that names the manifest. The worker is never immutable.
for f in "$DIR"/console/manifest.*.webmanifest; do
  [ -f "$f" ] || fail "no console/manifest.*.webmanifest in $DIR"
  aws s3 cp "$f" "s3://$BUCKET/console/$(basename "$f")" "${S3_FLAGS[@]}" \
    --content-type "application/manifest+json" --cache-control "$IMMUTABLE"
done
for f in "$DIR"/console/icon-*.png; do
  [ -f "$f" ] || fail "no console/icon-*.png in $DIR"
  aws s3 cp "$f" "s3://$BUCKET/console/$(basename "$f")" "${S3_FLAGS[@]}" \
    --content-type "image/png" --cache-control "$IMMUTABLE"
done
[ -f "$DIR/console/offline.html" ] || fail "$DIR/console/offline.html is missing"
aws s3 cp "$DIR/console/offline.html" "s3://$BUCKET/console/offline.html" "${S3_FLAGS[@]}" \
  --content-type "text/html; charset=utf-8" --cache-control "no-cache"
[ -f "$DIR/console/sw.js" ] || fail "$DIR/console/sw.js is missing"
aws s3 cp "$DIR/console/sw.js" "s3://$BUCKET/console/sw.js" "${S3_FLAGS[@]}" \
  --content-type "text/javascript; charset=utf-8" --cache-control "no-cache"
[ -f "$DIR/console/index.html" ] || fail "$DIR/console/index.html is missing"
aws s3 cp "$DIR/console/index.html" "s3://$BUCKET/console/index.html" "${S3_FLAGS[@]}" \
  --content-type "text/html; charset=utf-8" --cache-control "no-cache"

# 6. The page goes last, so it never points at a file that is not there yet.
aws s3 cp "$DIR/index.html" "s3://$BUCKET/index.html" "${S3_FLAGS[@]}" \
  --content-type "text/html; charset=utf-8" --cache-control "no-cache"

# 7. One wildcard path (free within 1,000 a month); wait until it is done.
INV="$(aws cloudfront create-invalidation --distribution-id "$DIST" --paths '/*' \
  --query 'Invalidation.Id' --output text)"
aws cloudfront wait invalidation-completed --distribution-id "$DIST" --id "$INV"

# 8. Delete stale builder-owned keys, after the invalidation.
REMOTE="$(aws s3api list-objects-v2 --bucket "$BUCKET" --query 'Contents[].Key' --output json)"
HAD_LIVE=0
if [[ "$REMOTE" == *'"live.json"'* ]]; then HAD_LIVE=1; fi
STALE="$(printf '%s' "$REMOTE" | PYTHONPATH="$HERE" python3 -m cerberus_landing stale --dir "$DIR")"
if [ -n "$STALE" ]; then
  while IFS= read -r key; do
    aws s3 rm "s3://$BUCKET/$key" --only-show-errors
  done <<<"$STALE"
fi

# 9. Checks against the public URL.
HDR="$(mktemp)"
BODY="$(mktemp)"
trap 'rm -f "$HDR" "$BODY"' EXIT

curl -fsS -D "$HDR" -o "$BODY" "$URL/"
grep -qi '^content-security-policy:' "$HDR" || fail "no CSP header on $URL/"
grep -qi '^cache-control:.*no-cache' "$HDR" || fail "no no-cache header on $URL/"
grep -q "content=\"$BUILD_ID\"" "$BODY" || fail "the live page is not build ${BUILD_ID:0:12}"

curl -fsS -o /dev/null "$URL/healthz.txt" || fail "healthz.txt does not return 200"

CSS="$(grep -o 'site\.[0-9a-f]\{10\}\.css' "$BODY" | head -n 1 || true)"
[ -n "$CSS" ] || fail "index.html names no stylesheet"
curl -fsS -D "$HDR" -o /dev/null "$URL/$CSS"
grep -qi '^cache-control:.*immutable' "$HDR" || fail "$CSS is not immutable"
grep -qi '^content-type:.*text/css' "$HDR" || fail "$CSS is not text/css"

JS="$(grep -o 'site\.[0-9a-f]\{10\}\.js' "$BODY" | head -n 1 || true)"
[ -n "$JS" ] || fail "index.html names no script"
curl -fsS -D "$HDR" -o /dev/null "$URL/$JS"
grep -qi '^cache-control:.*immutable' "$HDR" || fail "$JS is not immutable"
grep -qi '^content-type:.*text/javascript' "$HDR" || fail "$JS is not text/javascript"

# The console page (19.1b): the build id, then each hashed file it names.
curl -fsS -D "$HDR" -o "$BODY" "$URL/console/index.html"
grep -qi '^cache-control:.*no-cache' "$HDR" || fail "no no-cache header on $URL/console/index.html"
grep -q "content=\"$BUILD_ID\"" "$BODY" || fail "the live console page is not build ${BUILD_ID:0:12}"

CCSS="$(grep -o 'console\.[0-9a-f]\{10\}\.css' "$BODY" | head -n 1 || true)"
[ -n "$CCSS" ] || fail "console/index.html names no stylesheet"
curl -fsS -D "$HDR" -o /dev/null "$URL/console/$CCSS"
grep -qi '^cache-control:.*immutable' "$HDR" || fail "console/$CCSS is not immutable"
grep -qi '^content-type:.*text/css' "$HDR" || fail "console/$CCSS is not text/css"

CJS="$(grep -o 'console\.[0-9a-f]\{10\}\.js' "$BODY" | head -n 1 || true)"
[ -n "$CJS" ] || fail "console/index.html names no script"
curl -fsS -D "$HDR" -o /dev/null "$URL/console/$CJS"
grep -qi '^cache-control:.*immutable' "$HDR" || fail "console/$CJS is not immutable"
grep -qi '^content-type:.*text/javascript' "$HDR" || fail "console/$CJS is not text/javascript"

CJSON="$(grep -o 'explorer\.[0-9a-f]\{10\}\.json' "$BODY" | head -n 1 || true)"
[ -n "$CJSON" ] || fail "console/index.html names no data file"
curl -fsS -D "$HDR" -o /dev/null "$URL/console/$CJSON"
grep -qi '^cache-control:.*immutable' "$HDR" || fail "console/$CJSON is not immutable"
grep -qi '^content-type:.*application/json' "$HDR" || fail "console/$CJSON is not application/json"

# 19.3: the install files, by header. The worker must be no-cache with a script type, and the
# manifest and the icons must have their types. Every one carries the edge CSP.
curl -fsS -D "$HDR" -o /dev/null "$URL/console/sw.js"
grep -qi '^cache-control:.*no-cache' "$HDR" || fail "console/sw.js is not no-cache"
grep -qi '^content-type:.*text/javascript' "$HDR" || fail "console/sw.js is not text/javascript"
grep -qi '^content-security-policy:' "$HDR" || fail "no CSP header on console/sw.js"
curl -fsS -D "$HDR" -o "$BODY" "$URL/console/offline.html"
grep -qi '^cache-control:.*no-cache' "$HDR" || fail "console/offline.html is not no-cache"
grep -qi '^content-type:.*text/html' "$HDR" || fail "console/offline.html is not text/html"
curl -fsS -o "$BODY" "$URL/console/index.html"
CMAN="$(grep -o 'manifest\.[0-9a-f]\{10\}\.webmanifest' "$BODY" | head -n 1 || true)"
[ -n "$CMAN" ] || fail "console/index.html names no manifest"
curl -fsS -D "$HDR" -o "$BODY" "$URL/console/$CMAN"
grep -qi '^cache-control:.*immutable' "$HDR" || fail "console/$CMAN is not immutable"
grep -qi '^content-type:.*application/manifest+json' "$HDR" || fail "console/$CMAN is not application/manifest+json"
grep -qi '^content-security-policy:' "$HDR" || fail "no CSP header on console/$CMAN"
for ICON in $(grep -o 'icon-[a-z0-9-]*\.[0-9a-f]\{10\}\.png' "$BODY" | sort -u); do
  curl -fsS -D "$HDR" -o /dev/null "$URL/console/$ICON"
  grep -qi '^content-type:.*image/png' "$HDR" || fail "console/$ICON is not image/png"
  grep -qi '^cache-control:.*immutable' "$HDR" || fail "console/$ICON is not immutable"
done
[ -n "${ICON:-}" ] || fail "the manifest names no icon"

if [ "$HAD_LIVE" -eq 1 ]; then
  aws s3api head-object --bucket "$BUCKET" --key live.json >/dev/null || fail "live.json is gone"
fi

echo "published build ${BUILD_ID:0:12}"
