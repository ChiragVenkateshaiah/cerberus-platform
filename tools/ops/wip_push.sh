#!/usr/bin/env bash
# Push a lane's local branch as a work-in-progress branch `wip/<name>` of the public repository,
# after tools/ops/wip_scan.py finds nothing that must not become public.
#
#   tools/ops/wip_push.sh <local-branch> <name>
#
# It never force-pushes and never writes to main. A wip branch is for resuming work (for example from a
# second machine or a cloud session); it is not a pull request and nothing on it is reviewed.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: tools/ops/wip_push.sh <local-branch> <name>" >&2
  exit 2
fi
branch="$1"
name="$2"
if ! printf '%s' "$name" | grep -Eq '^[a-z0-9][a-z0-9._-]{0,59}$'; then
  echo "wip_push: the name must match [a-z0-9][a-z0-9._-]{0,59}" >&2
  exit 2
fi
case "$branch" in
  main | master | origin/*)
    echo "wip_push: refuse to push '$branch'" >&2
    exit 2
    ;;
esac

git fetch -q origin main
python3 "$(dirname "$0")/wip_scan.py" "$branch" --base origin/main
git push origin "$branch:refs/heads/wip/$name"
echo "wip_push: pushed $branch as wip/$name"
