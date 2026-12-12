#!/usr/bin/env bash
# EBATT parallelism P2 (ops/p2-ra-manifest): fail if two migration files in
# migrations/ share the same leading token before the first underscore
# (e.g. two `0075_*.sql`). `0033a` and `0033` are different tokens — the
# guard compares tokens as strings, never as numbers.
#
# Run against main on introduction (2026-09-24): zero existing duplicates, so
# ALLOWLIST is empty. If a future run finds a legitimate pre-existing
# duplicate that must ship anyway, add its exact token to ALLOWLIST below with
# a comment explaining why, and this script will still catch any OTHER new
# duplicate.

set -euo pipefail

MIGRATIONS_DIR="${MIGRATIONS_DIR:-migrations}"

# Tokens allowlisted against a duplicate check (see header). Empty today.
ALLOWLIST=()

is_allowlisted() {
  local token="$1"
  local a
  for a in "${ALLOWLIST[@]:-}"; do
    [ "$a" = "$token" ] && return 0
  done
  return 1
}

if [ ! -d "$MIGRATIONS_DIR" ]; then
  echo "::error::migrations directory '$MIGRATIONS_DIR' not found" >&2
  exit 1
fi

shopt -s nullglob
files=("$MIGRATIONS_DIR"/*.sql)
shopt -u nullglob

if [ "${#files[@]}" -eq 0 ]; then
  echo "::error::no .sql files found in '$MIGRATIONS_DIR'" >&2
  exit 1
fi

declare -A seen
failed=0

for f in "${files[@]}"; do
  base="$(basename "$f")"
  token="${base%%_*}"
  if [ "$token" = "$base" ]; then
    echo "::error::migration '$base' has no underscore-delimited prefix token" >&2
    failed=1
    continue
  fi
  if [ -n "${seen[$token]:-}" ]; then
    if is_allowlisted "$token"; then
      echo "[guard-migration-prefixes] allowlisted duplicate prefix '$token': ${seen[$token]} vs $base"
    else
      echo "::error::duplicate migration prefix '$token': ${seen[$token]} and $base" >&2
      failed=1
    fi
  else
    seen[$token]="$base"
  fi
done

if [ "$failed" -ne 0 ]; then
  echo "::error::migration prefix collision(s) found — see above. Pick the next free numeric prefix." >&2
  exit 1
fi

echo "[guard-migration-prefixes] OK — ${#files[@]} migrations, no duplicate prefixes"
