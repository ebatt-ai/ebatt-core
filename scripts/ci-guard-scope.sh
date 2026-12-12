#!/usr/bin/env bash
# Which PR guards apply to a change. Single source of the path scopes that used
# to live as `paths:` / `paths-ignore:` pairs in bundle-guard.yml, worker-guard.yml
# and cosmic-guard.yml (+ their -skip companions). Those six workflows became one
# `guards` job (.github/workflows/guards.yml) so a PR occupies one self-hosted
# runner slot for its guards instead of three — each slot queued ~8 min on the
# 4-runner pool (measured 2026-09-27).
#
# Usage: ci-guard-scope.sh <base-ref>   (e.g. origin/main)
#        ci-guard-scope.sh --files <file>...   (test entry point)
# Prints `scaffold=`, `worker=`, `bundle=`, `any=` lines (true|false), the format
# GITHUB_OUTPUT expects. If the changed-file list cannot be computed every guard
# runs: failing open here would silently skip a blocking check.
set -uo pipefail

all_true() { printf 'scaffold=true\nworker=true\nbundle=true\nany=true\n'; }

if [ "${1:-}" = "--files" ]; then
  shift
  files=("$@")
else
  base="${1:-}"
  if [ -z "$base" ] || ! mapfile -t files < <(git diff --name-only "$base"...HEAD 2>/dev/null) \
     || ! git rev-parse --verify -q "$base" >/dev/null; then
    echo "ci-guard-scope: cannot diff against '${base}'; running every guard" >&2
    all_true; exit 0
  fi
fi

scaffold=false; worker=false; bundle=false
for f in "${files[@]}"; do
  case "$f" in
    src/components/tools/*|src/lib/calculations/*) scaffold=true ;;
  esac
  case "$f" in
    src/app/*|src/lib/*|src/components/*|src/middleware.ts|ee/*|\
    scripts/worker-constraint-guard.ts|scripts/test-path-import-guard.ts|scripts/pdf-wrap-guard.ts|\
    scripts/org-scope-guard.ts|scripts/org-scope-baseline.json|scripts/lib/sql-string-literals.ts)
      worker=true ;;
  esac
  case "$f" in
    src/components/3d/*|src/lib/3d/*|src/app/design-studio/*|src/app/room-layout-3d/*|\
    package.json|package-lock.json|scripts/check-bundle-size.ts|scripts/bundle-budget.json)
      bundle=true ;;
  esac
  case "$f" in
    .github/workflows/guards.yml|scripts/ci-guard-scope.sh) scaffold=true; worker=true; bundle=true ;;
  esac
done
any=false
{ $scaffold || $worker || $bundle; } && any=true
printf 'scaffold=%s\nworker=%s\nbundle=%s\nany=%s\n' "$scaffold" "$worker" "$bundle" "$any"
