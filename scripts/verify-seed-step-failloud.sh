#!/usr/bin/env bash
#
# Seed-step fail-loud harness (EBATT-430, #785).
#
# The `§8.A seed shared runtime-acceptance identity + export env (EBATT-340)`
# step exists as a byte-identical block in two workflows. GitHub Actions runs a
# `run:` block as `bash -e {0}` — errexit WITHOUT pipefail — so a pipeline's
# status is its LAST command's. Before EBATT-430 both lines of that step were
# pipelines (`seed | tee` reported tee's status, `grep | sed >> $GITHUB_ENV`
# reported sed's), which left the step with no failure mode at all.
#
# This harness does not assert about the block's TEXT — the vitest guard does
# that. It EXTRACTS the real `run:` block from the real workflow files and
# EXECUTES it under the same `bash -e` Actions uses, against a stubbed `npx` on
# PATH and a temp $GITHUB_ENV, in four scenarios per file.
#
# Usage: bash scripts/verify-seed-step-failloud.sh [WORKFLOW_DIR]
# Exit 0  — every scenario behaved fail-loud in BOTH workflows
# Exit 1  — at least one scenario passed green that must have failed (the #785 defect)
# Exit 2  — could not locate/extract a seed block, or the scenario-run count was
#           not 8 (fail loudly, never vacuously — an exit 0 over 0 scenarios is
#           exactly what an extractor regression produces)
#
# Pure bash + awk: no npm install, no network, no YAML parser, so it runs before
# `npm ci` and finishes in seconds — the constraint its neighbour
# ci-workflow-mirror-guard.sh (header) already sets for the same `tsc` job.

set -uo pipefail

WF_DIR="${1:-.github/workflows}"

# EBATT-439: the workflow list and the block extractor are SHARED with
# ci-workflow-mirror-guard.sh, so the two bash consumers cannot silently drift.
# shellcheck source=lib/seed-step-block.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/seed-step-block.sh"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"

# The stub stands in for `npx tsx scripts/seed-runtime-acceptance-e2e.ts`.
# S2/S3 print all six exports the real seed prints; S4 prints three of them,
# omitting E2E_DOC_ID and E2E_NONOWNER_SESSION.
cat >"$tmp/bin/npx" <<'STUB'
#!/usr/bin/env bash
all()     { for v in E2E_SESSION_COOKIE E2E_OWNER_SESSION E2E_PROJECT_ID \
                     E2E_QUOTE_REQUEST_ID E2E_DOC_ID E2E_NONOWNER_SESSION; do
              echo "export ${v}=stub"; done; }
partial() { for v in E2E_SESSION_COOKIE E2E_OWNER_SESSION E2E_PROJECT_ID; do
              echo "export ${v}=stub"; done; }
case "${SEED_SCENARIO:-}" in
  S1) exit 1 ;;
  S2) all;     exit 0 ;;
  S3) all;     exit 1 ;;
  S4) partial; exit 0 ;;
  *)  echo "stub npx: unknown SEED_SCENARIO '${SEED_SCENARIO:-}'" >&2; exit 3 ;;
esac
STUB
chmod +x "$tmp/bin/npx"

runs=0
failed=0

echo "EBATT-430 seed-step fail-loud harness — workflow dir: ${WF_DIR}"

for wf in "${SEED_STEP_WORKFLOWS[@]}"; do
  path="${WF_DIR}/${wf}"
  if [ ! -f "$path" ]; then
    echo "::error::EBATT-430 harness: no such workflow file: ${path}"
    exit 2
  fi

  block="$(extract_seed_step_block "$path")"
  extract_rc=$?
  # A here-string, NOT `printf … | grep -q`: that pipe's printf stage can die of
  # SIGPIPE after grep -q matched, and pipefail made it a false failure (#1558).
  # An empty block leaves marker_rc at 1, so it still fails loud.
  marker_rc=1
  if [ -n "${block//[[:space:]]/}" ]; then
    grep -q 'seed-runtime-acceptance-e2e.ts' <<<"$block"; marker_rc=$?
  fi
  if [ "$marker_rc" -ne 0 ]; then
    echo "::error::EBATT-430 harness: could not extract the '§8.A seed shared runtime-acceptance identity' run: block from ${path} (step renamed, moved, or re-indented?). Refusing to pass vacuously."
    echo "       diagnostics: extract_rc=${extract_rc} extracted_bytes=${#block} marker_grep_rc=${marker_rc} file_bytes=$(wc -c <"$path")"
    exit 2
  fi

  stepfile="${tmp}/step-${wf}.sh"
  printf '%s\n' "$block" >"$stepfile"

  for s in S1 S2 S3 S4; do
    envfile="${tmp}/github_env-${wf}-${s}"
    outfile="${tmp}/out-${wf}-${s}"
    : >"$envfile"
    # `bash -e <file>`, not `bash -e -c "<string>"`: a script file is what
    # Actions actually executes, and the block's `{`, `}` and `${…}` must not be
    # pre-expanded by a parent shell. /tmp/ra-seed.log is written by the block
    # under test and is deliberately NOT removed here — S1 relies on `tee`
    # truncating it on open.
    PATH="${tmp}/bin:${PATH}" SEED_SCENARIO="$s" GITHUB_ENV="$envfile" \
      bash -e "$stepfile" >"$outfile" 2>&1
    rc=$?
    runs=$((runs + 1))

    envcount="$(grep -c '^E2E_' "$envfile" 2>/dev/null || true)"
    if [ "$s" = "S2" ]; then
      expect="zero+6env"
      if [ "$rc" -eq 0 ] && [ "$envcount" -eq 6 ]; then verdict=PASS; else verdict=FAIL; fi
    else
      expect="nonzero"
      if [ "$rc" -ne 0 ]; then verdict=PASS; else verdict=FAIL; fi
    fi

    echo "[${wf}] ${s} expect=${expect} got=${rc} env=${envcount} ${verdict}"
    if [ "$verdict" = "FAIL" ]; then
      failed=$((failed + 1))
      tail -5 "$outfile" | sed 's/^/    | /'
    fi
  done
done

echo "EBATT-430 seed-step fail-loud harness: ${runs} scenario-runs, ${failed} failed"

if [ "$runs" -ne 8 ]; then
  echo "::error::EBATT-430 harness: expected 8 scenario-runs (4 scenarios x 2 workflows), got ${runs}. An exit 0 over too few scenarios is an extractor regression, not a pass."
  exit 2
fi

if [ "$failed" -ne 0 ]; then
  echo "::error::EBATT-430 harness: ${failed} scenario-run(s) passed green that must have failed. The seed step can swallow a broken seed (#785)."
  exit 1
fi

exit 0
