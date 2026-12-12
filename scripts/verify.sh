#!/usr/bin/env bash
# EBATT parallelism P2 (ops/p2-ra-manifest): generic verify-script runner.
#
# A NEW §8.A probe is `scripts/verify-<name>.ts` + ONE new file under
# .github/ra-legs/ (see scripts/ra-run-legs.sh and the workflow header in
# .github/workflows/e2e-runtime-acceptance.yml) — never a new package.json
# `verify:*` alias. This script is the local-run entry point:
#
#   npm run verify -- <name>
#
# runs scripts/verify-<name>.ts with `npx tsx`. The 83 pre-existing
# `verify:*` aliases in package.json are untouched (docs and handoffs
# reference them by name); this is additive.

set -euo pipefail

list_available() {
  echo "Available verify scripts (scripts/verify-<name>.ts):" >&2
  for f in scripts/verify-*.ts; do
    [ -e "$f" ] || continue
    base="$(basename "$f" .ts)"
    echo "  ${base#verify-}" >&2
  done
}

name="${1:-}"

if [ -z "$name" ]; then
  echo "Usage: npm run verify -- <name>" >&2
  echo "" >&2
  list_available
  exit 1
fi

script="scripts/verify-${name}.ts"

if [ ! -f "$script" ]; then
  echo "::error::no such verify script: $script" >&2
  echo "" >&2
  list_available
  exit 1
fi

exec npx tsx "$script"
