#!/usr/bin/env bash
#
# CI-workflow mirror guard (#623).
#
# Three path-filtered guard workflows are each paired with a no-op "-skip"
# companion that carries the SAME job name and the INVERSE filter, so the
# branch-protection context always reports. That pairing is a contract:
#
#   1. companion `paths-ignore` == base `paths`, exactly
#   2. companion job name SET   == base job name set, exactly (every job key —
#      each one is its own branch-protection context string)
#   3. every path-filtered workflow has a companion, or is explicitly exempt
#
# A FOURTH cross-workflow duplication contract is policed here too. It is
# unrelated to the `-skip` pairing above — nothing about it is path-filtered —
# but it is the same shape: a contract held by two copies that must match.
#
#   4. the two copies of the `§8.A seed shared runtime-acceptance identity`
#      step, in e2e-runtime-acceptance.yml and e2e-runtime-browser.yml, stay
#      byte-identical (EBATT-439, #785)
#
# Break (1) and PRs touching only the un-mirrored path report NEITHER check run,
# which is the outage of 2026-08-10 (#568, #620, #623) all over again. Break (2)
# and the required context can never be satisfied. Break (4) and the two seed
# copies diverge, so the job that seeds D1 and the job that exports E2E_* to
# $GITHUB_ENV stop doing the same thing. Each contract used to be kept by a
# comment; this script makes them blocking checks.
#
# Runs from the `tsc` job in typecheck.yml — an UNFILTERED, already-required
# context — so it executes on every PR without adding a new required context.
# Pure bash + awk: no pyyaml, no js-yaml, no npm install needed, so it can run
# before `npm ci` and fail in seconds.

set -uo pipefail

WF_DIR="${1:-.github/workflows}"

# EBATT-439: SEED_STEP_WORKFLOWS + extract_seed_step_block() for assertion (4).
# Shared with scripts/verify-seed-step-failloud.sh, which EXECUTES the same
# block, so the two bash consumers cannot silently drift.
# shellcheck source=lib/seed-step-block.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/seed-step-block.sh"

# This script runs under `set -uo pipefail` and deliberately NOT `set -e`, so a
# failed `.` above is only a stderr warning and execution CONTINUES. Bash >=4.4
# then expands "${SEED_STEP_WORKFLOWS[@]}" of an UNSET array to zero words
# without tripping `set -u`, so assertion (4)'s loop would run zero times and
# the guard would print "OK." over real seed-step drift. Assert the library
# actually loaded. Exit 2, matching scripts/verify-seed-step-failloud.sh, whose
# scenario-count assertion makes the same call: an exit 0 over zero comparisons
# is an extractor regression, not a pass.
if ! declare -F extract_seed_step_block >/dev/null 2>&1 ||
   ! declare -p SEED_STEP_WORKFLOWS >/dev/null 2>&1; then
  echo "ERROR: scripts/lib/seed-step-block.sh failed to load, so assertion (4)"
  echo "       cannot run. Refusing to pass vacuously."
  exit 2
fi

# The check above closes the UNSET-array path; this closes the SHORT-array path
# it does not reach. With one entry in the array both `declare` checks succeed,
# assertion (4)'s loop runs once, and its first-element comparison is skipped by
# design — the guard prints "OK." over real drift (measured: EBATT-439 Sprint 1
# re-review, ARM G). Symmetric to verify-seed-step-failloud.sh:115's count check.
if [ "${#SEED_STEP_WORKFLOWS[@]}" -lt 2 ]; then
  echo "ERROR: SEED_STEP_WORKFLOWS holds ${#SEED_STEP_WORKFLOWS[@]} entry/entries, so"
  echo "       assertion (4) would make zero comparisons. Refusing to pass vacuously."
  exit 2
fi

# Path-filtered workflows that deliberately have NO companion, because they are
# NOT branch-protection required contexts. Adding a file here is a deliberate
# statement: "this must never be made a required context without first giving it
# a companion reporter."
COMPANION_EXEMPT=(
  # EBATT-395 Sprint 2 deleted the transitional "e2e-runtime-acceptance.yml"
  # entry that Sprint 1 added: that file is now UNFILTERED, so it never reaches
  # assertion (3) and needs no exemption — same as typecheck.yml and
  # unit-tests.yml. Do not re-add it; if it ever needs an exemption again, that
  # means its `paths:` filter came back and it can no longer be a required
  # context.
  #
  # The browser half of the EBATT-269 §8.A runtime acceptance. Path-filtered and
  # deliberately never a required context — the gate intended for branch
  # protection is `ebatt-269-runtime` in e2e-runtime-acceptance.yml, which is
  # unfiltered and therefore needs no companion either.
  "e2e-runtime-browser.yml"
)

# Print the sorted list entries of a top-level `on.pull_request.<key>` block.
# Exact-match on the key line so `paths:` never matches `paths-ignore:`.
# The block ends at the first line that is neither a list item, a comment, nor
# blank, so `jobs:` or the next key still terminates it. Blank lines are skipped
# rather than terminating, so a cosmetically grouped filter list is read whole.
#
# #627: the key match is SCOPED to `on.pull_request`. It used to be
# unconditional, so a later `    paths:` re-entered the block and merged its
# entries into one list — a workflow carrying both `on.pull_request.paths` and
# `on.push.paths` was compared against the union of the two. Two rules now track
# the enclosing structure:
#
#   * a column-0 key opens `on:` or closes it (`jobs:` and friends), and
#   * a 2-space key inside `on:` names the trigger.
#
# Both also clear `inblock`, so block TERMINATION does not rest on the key match
# alone — that is deliberate. The scoping rule stops a `push:` list being
# entered; the termination rules stop any list running past the end of its own
# trigger. Losing either would reopen #627 from the other side.
extract() {
  awk -v key="    $2:" '
    # A column-0 comment is prose, not structure — never a block boundary.
    /^#/                                    { next }
    # A column-0 key ends whatever came before. Only `on:` opens the trigger map.
    # `"on":` is accepted because YAML 1.1 readers may quote it (`on` is a bool).
    /^[^[:space:]]/                         { inon = ($0 ~ /^["'"'"']?on["'"'"']?:([[:space:]]|$)/)
                                              trigger = ""; inblock = 0; next }
    # A 2-space key inside `on:` names the trigger (pull_request, push, ...).
    inon && /^  [A-Za-z0-9_-]+:/            { trigger = $0
                                              sub(/^  +/, "", trigger)
                                              sub(/:.*/, "", trigger)
                                              inblock = 0; next }
    trigger == "pull_request" && $0 == key  { inblock = 1; next }
    !inblock                                { next }
    /^      - /                             { print; next }
    /^      #/                              { next }
    /^[[:space:]]*$/                        { next }
                                            { inblock = 0 }
  ' "$1" | sort
}

# ALL job keys under `jobs:` — each is a branch-protection context string.
# The explicit column-0 rule ends the block at the next top-level key.
jobnames() {
  awk '
    /^jobs:[[:space:]]*$/                { injobs = 1; next }
    !injobs                              { next }
    /^[^[:space:]]/                      { injobs = 0; next }
    /^  [A-Za-z0-9_-]+:[[:space:]]*$/    { sub(/:.*/, ""); sub(/^  /, ""); print }
  ' "$1" | sort
}

fail=0
shopt -s nullglob

# --- (1) + (2): every companion mirrors its base -----------------------------
for skip in "$WF_DIR"/*-skip.yml "$WF_DIR"/*-skip.yaml; do
  # Strip order is load-bearing: on a .yaml companion the first strip is a
  # no-op and the second applies, and vice versa.
  stem="${skip%-skip.yml}"; stem="${stem%-skip.yaml}"
  sn=$(basename "$skip")

  # GitHub treats .yml and .yaml identically, so a mixed-extension pair
  # (foo.yaml + foo-skip.yml) is legitimate. Both bases existing is not.
  candidates=()
  [ -f "$stem.yml" ] && candidates+=("$stem.yml")
  [ -f "$stem.yaml" ] && candidates+=("$stem.yaml")

  if [ "${#candidates[@]}" -eq 0 ]; then
    echo "ERROR: $sn has no base workflow ($(basename "$stem").yml or $(basename "$stem").yaml)."
    fail=1; continue
  fi
  if [ "${#candidates[@]}" -gt 1 ]; then
    echo "ERROR: ambiguous base for $sn: both $(basename "$stem").yml and $(basename "$stem").yaml exist."
    echo "       GitHub would run BOTH workflows, so which one this companion"
    echo "       mirrors is undefined. Rename or delete one of them."
    fail=1; continue
  fi

  base="${candidates[0]}"
  bn=$(basename "$base")

  a=$(extract "$base" paths)
  b=$(extract "$skip" paths-ignore)

  if [ -z "$a" ]; then
    echo "ERROR: $bn declares no 'paths:' filter, but $sn exists to mirror one."
    echo "       Either restore the filter or delete the companion."
    fail=1; continue
  fi
  if [ -z "$b" ]; then
    echo "ERROR: $sn declares no 'paths-ignore:' filter."
    fail=1; continue
  fi
  if [ "$a" != "$b" ]; then
    echo "ERROR: filter drift between $bn and $sn"
    echo "       (< only in $bn, > only in $sn)"
    diff <(echo "$a") <(echo "$b")
    fail=1
  fi

  ja=$(jobnames "$base"); jb=$(jobnames "$skip")

  # Kept SEPARATE from, and earlier than, the set comparison: equality over two
  # empty sets is vacuously true — the same trap the paths side has above.
  if [ -z "$ja" ]; then
    echo "ERROR: $bn declares no jobs; there is no branch-protection context to mirror."
    fail=1; continue
  fi
  if [ "$ja" != "$jb" ]; then
    echo "ERROR: job-name drift between $bn and $sn"
    echo "       (< only in $bn, > only in $sn)"
    diff <(echo "$ja") <(echo "$jb")
    echo "       The job name IS the branch-protection context; the sets must match."
    fail=1
  fi
done

# --- (3): every path-filtered workflow has a companion, or is exempt ---------
for wf in "$WF_DIR"/*.yml "$WF_DIR"/*.yaml; do
  f=$(basename "$wf")
  case "$f" in *-skip.yml|*-skip.yaml) continue ;; esac
  [ -n "$(extract "$wf" paths)" ] || continue
  stem="${wf%.yml}"; stem="${stem%.yaml}"
  { [ -f "$stem-skip.yml" ] || [ -f "$stem-skip.yaml" ]; } && continue

  exempt=0
  for e in "${COMPANION_EXEMPT[@]}"; do [ "$f" = "$e" ] && exempt=1; done
  if [ "$exempt" -eq 0 ]; then
    # Strip EITHER extension: a bare ${f%.yml} is a no-op on a .yaml file and
    # would name a "new-thing.yaml-skip.yml" companion that nobody should create.
    fstem="${f%.yml}"; fstem="${fstem%.yaml}"
    echo "ERROR: $f is path-filtered but has no $fstem-skip.yml companion."
    echo "       A path-filtered workflow cannot be a required status check: on a PR"
    echo "       touching none of its paths it never reports and the PR is stranded."
    echo "       Add a companion, or add '$f' to COMPANION_EXEMPT in this script."
    fail=1
  fi
done

# --- (4): the duplicated §8.A seed step stays byte-identical ------------------
#
# EBATT-439 (#785). e2e-runtime-acceptance.yml and e2e-runtime-browser.yml each
# carry a copy of the `§8.A seed shared runtime-acceptance identity` step, and
# both files state in prose that the copies are byte-identical
# (e2e-runtime-acceptance.yml:565, e2e-runtime-browser.yml:482-483). $GITHUB_ENV
# crosses neither jobs nor workflows, so one copy genuinely cannot serve both:
# the duplication is required and no refactor removes it, so a guard is the only
# available protection.
#
# This assertion did not close an unguarded hole. EBATT-430 shipped case G7 in
# src/__tests__/scripts/seed-step-failloud-guard.test.ts, which already caught a
# one-sided edit; G7 was labelled PROVISIONAL and named this work as its
# successor. What changes is WHERE the invariant is checked: here, in the `tsc`
# job before `npm ci`, in seconds — instead of in `unit-tests` after `npm ci`
# and inside the full vitest run. G7 is deliberately kept as a cheap duplicate
# in a different job.
#
# SCOPE: only the `run:` block body is compared. The comments AROUND the two
# blocks are deliberately different — each explains why its own job needs the
# copy — so comparing anything wider would fail on the shipped tree.
#
# This assertion does NOT consult COMPANION_EXEMPT. That list governs assertion
# (3) — whether a path-filtered workflow needs a `-skip` companion — and
# e2e-runtime-browser.yml remains correctly exempt there. The two rules are
# independent, and the exemption is not weakened by this check.

seed_prev=""
seed_prev_name=""

for wf in "${SEED_STEP_WORKFLOWS[@]}"; do
  seed_path="$WF_DIR/$wf"

  if [ ! -f "$seed_path" ]; then
    echo "ERROR: $wf is missing from $WF_DIR, so the §8.A seed byte-identity"
    echo "       contract cannot be checked. Refusing to pass vacuously."
    fail=1; continue
  fi

  seed_block="$(extract_seed_step_block "$seed_path")"
  extract_rc=$?

  # Non-vacuity, kept BEFORE the comparison: two empty blocks compare equal, the
  # same trap the paths and job-name sides guard against above. An empty block
  # leaves marker_rc at 1, so it fails exactly as before.
  #
  # A here-string, NOT `printf … | grep -q`: under load the printf stage of that
  # pipe died of SIGPIPE after grep -q had already matched, and pipefail turned
  # the 141 into a false "could not extract" (#1558; PIPESTATUS [141 0] in 15/15
  # captured failures, every extracted block intact).
  marker_rc=1
  if [ -n "${seed_block//[[:space:]]/}" ]; then
    grep -q 'seed-runtime-acceptance-e2e.ts' <<<"$seed_block"; marker_rc=$?
  fi
  if [ "$marker_rc" -ne 0 ]; then
    echo "ERROR: could not extract the '§8.A seed shared runtime-acceptance"
    echo "       identity' run: block from $wf (step renamed, moved, or"
    echo "       re-indented?). Refusing to pass vacuously."
    echo "       diagnostics: extract_rc=$extract_rc extracted_bytes=${#seed_block} marker_grep_rc=$marker_rc file_bytes=$(wc -c <"$seed_path")"
    fail=1; continue
  fi

  if [ -n "$seed_prev_name" ] && [ "$seed_block" != "$seed_prev" ]; then
    echo "ERROR: §8.A seed-step drift between $seed_prev_name and $wf"
    echo "       (< only in $seed_prev_name, > only in $wf)"
    diff <(printf '%s\n' "$seed_prev") <(printf '%s\n' "$seed_block")
    echo "       Both copies must stay byte-identical: \$GITHUB_ENV crosses"
    echo "       neither jobs nor workflows, so one copy cannot serve both."
    fail=1
  fi

  seed_prev="$seed_block"
  seed_prev_name="$wf"
done

if [ "$fail" -ne 0 ]; then
  echo
  echo "CI-workflow mirror guard FAILED. See .github/workflows/cosmic-guard-skip.yml"
  echo "for the companion pattern, and #623 for why this matters."
  exit 1
fi

echo "CI-workflow mirror guard OK."
