#!/usr/bin/env bash
# 18.6: prove the E1 rtr dbt project parses with the CI profile (no warehouse connection,
# no credentials, no bucket variable) and holds exactly the expected models, source and
# tests. Run from anywhere.
#
#   DBT="dbt"  (default)   or e.g. DBT="uv run --no-project --python 3.12 \
#                               --with-requirements requirements.txt dbt"
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
export DBT_PROFILES_DIR=ci_profiles
DBT="${DBT:-dbt}"

# shellcheck disable=SC2086
$DBT parse --no-partial-parse >/dev/null
python3 check_parse.py
