#!/usr/bin/env bash
# Does a PR touch an interview path? (EBATT-733; the path list is PRD ic-e2e §5 plus this harness.)
# .github/workflows/interview-e2e.yml runs the journeys only when this prints run=true; the job
# reports either way. Fails open: if the changed files cannot be listed, the suite runs.
# Usage: ci-interview-scope.sh <base-ref>   |   ci-interview-scope.sh --files <file>...
set -uo pipefail

if [ "${1:-}" = "--files" ]; then
  shift
  files=("$@")
else
  base="${1:-}"
  if [ -z "$base" ] || ! git rev-parse --verify -q "$base" >/dev/null \
     || ! mapfile -t files < <(git diff --name-only "$base"...HEAD 2>/dev/null); then
    echo "ci-interview-scope: cannot diff against '${base}'; running the suite" >&2
    echo "run=true"
    exit 0
  fi
fi

run=false
for f in "${files[@]}"; do
  case "$f" in
    src/app/interview/*|src/app/admin-interviews/*|src/app/api/v1/interviews/*|\
    src/app/api/v1/admin/interviews/*|src/components/interview*/*|src/components/admin-interviews/*|\
    src/lib/interviews/*|src/lib/comms/resend.ts|migrations/*|e2e/interviews/*|\
    .github/workflows/interview-e2e.yml|scripts/ci-interview-scope.sh|playwright.interviews.config.ts)
      run=true ;;
  esac
done
echo "run=${run}"
