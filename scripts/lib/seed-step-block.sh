# shellcheck shell=bash
#
# Shared extractor for the `§8.A seed shared runtime-acceptance identity +
# export env (EBATT-340)` step block (EBATT-430 #785; shared by EBATT-439).
#
# Sourced by BOTH bash consumers so that they cannot drift:
#   * scripts/verify-seed-step-failloud.sh — EXECUTES the block under `bash -e`
#   * scripts/ci-workflow-mirror-guard.sh  — compares the two copies byte-for-byte
#
# A drifted extractor would be silent and load-bearing: the mirror guard could
# certify two blocks identical while the fail-loud harness executed a different
# span of lines, and both would report green. There is a third, deliberate copy
# in TypeScript (src/__tests__/scripts/seed-step-failloud-guard.test.ts); that
# one cannot source bash and is documented as a twin. These two can, and now do.
#
# Pure bash + awk — no npm install, no YAML parser — because both consumers run
# in the `tsc` job BEFORE `npm ci` (ci-workflow-mirror-guard.sh header).
#
# EBATT parallelism P2 (ops/p2-ra-manifest, 2026-09-24): e2e-runtime-acceptance.yml
# moved its §8.A per-leg steps, including this one, out to .github/ra-legs/.
# extract_seed_step_block() below tries the inline YAML shape first and falls
# back to the leg file, so both this and the TS twin
# (src/__tests__/scripts/seed-step-failloud-guard.test.ts) keep working without
# a second copy of the fallback logic in the TS twin's own extractor. See that
# test's readWorkflow() for its equivalent fallback.

SEED_STEP_WORKFLOWS=(e2e-runtime-acceptance.yml e2e-runtime-browser.yml)

# Extracts the `run:` block of the seed step and dedents it by the ten spaces of
# the block scalar. A line that is neither blank nor ten-space indented ends the
# block, so the next `- name:` or six-space comment terminates it.
#
# Prints NOTHING when the step is absent or renamed. Every caller MUST treat an
# empty result as a failure, never as a skip — two empty blocks compare equal,
# which is the vacuous pass that both consumers' exit paths already guard
# against elsewhere.
#
# The return status is that of the awk that produced (or failed to produce) the
# output (#1558). It is diagnostic only: callers print it on failure, but still
# decide pass or fail on the output, never on this status.
extract_seed_step_block() {
  local wf="$1"
  local from_yaml
  from_yaml="$(awk '
    /^      - name: .*seed shared runtime-acceptance identity/ { instep=1; next }
    instep && /^        run: \|/ { inrun=1; next }
    inrun {
      if ($0 ~ /^[[:space:]]*$/) { print ""; next }
      if ($0 !~ /^          /) { exit }
      sub(/^          /, ""); print
    }
  ' "$wf")"
  local awk_rc=$?

  if [ -n "${from_yaml//[[:space:]]/}" ]; then
    printf '%s\n' "$from_yaml"
    return "$awk_rc"
  fi

  # EBATT parallelism P2 (ops/p2-ra-manifest): the step may now live as a leg
  # file under .github/ra-legs/ instead of inline in this workflow -- but
  # ONLY for e2e-runtime-acceptance.yml. e2e-runtime-browser.yml is untouched
  # and must still be found inline; if it is not, that is a real extraction
  # failure (e.g. a rename), not something this fallback should paper over by
  # returning the OTHER workflow's leg content (both files' fixtures live
  # under the same `ra-legs/` sibling in tests, so an unscoped fallback would
  # silently substitute the wrong workflow's block).
  if [ "$(basename "$wf")" != "e2e-runtime-acceptance.yml" ]; then
    return "$awk_rc"
  fi

  # Find the leg whose header names this step, skip its comment/blank
  # preamble, and return everything from the first real content line on --
  # the exact text that used to be the `run: |` block, since the leg
  # generator dedented it the same way.
  local wf_dir legs_dir leg leg_rc
  wf_dir="$(dirname "$wf")"
  # wf is normally .github/workflows/<file>.yml and legs live in
  # .github/ra-legs/ -- a sibling of workflows/, not a child of it.
  legs_dir="$(dirname "$wf_dir")/ra-legs"
  [ -d "$legs_dir" ] || return
  for leg in "$legs_dir"/*.sh; do
    [ -f "$leg" ] || continue
    grep -q '^# .*seed shared runtime-acceptance identity' "$leg" || continue
    awk '
      started { print; next }
      /^#/ { next }
      /^[[:space:]]*$/ { next }
      { started = 1; print }
    ' "$leg"
    leg_rc=$?
    return "$leg_rc"
  done
}
