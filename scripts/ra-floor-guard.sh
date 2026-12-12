#!/usr/bin/env bash
#
# §8.A leg-count floor guard.
#
# WHAT THIS CATCHES THAT NOTHING ELSE DOES. `ebatt-269-runtime` is fail-loud per
# step: a probe that returns non-zero reddens the run. But a probe that is
# DELETED, never REGISTERED, or silently stops emitting contributes **zero**
# legs — and zero failing steps. The job goes green and the coverage is gone.
#
# That is not hypothetical. ebatt#876: two ~440-line probes shipped in July 2026
# as the §8.A gate for EBATT-303 and EBATT-305 were never wired into CI. They
# gated nothing for two months and no job noticed, because there is nothing in
# CI that counts.
#
# This guard is that count. It is a FLOOR, not an equality: adding legs is
# always fine, and only a DECREASE against `.github/ra-floor.json` fails.
#
# WHAT IT DOES **NOT** COVER, stated plainly so nobody reads a green here as
# total coverage: it counts only legs printed as `PASS  RA-<n>`. A probe that
# names its legs differently is invisible to it. Since EBATT-706 and EBATT-708
# (#945) every registered probe that prints `PASS  ` legs names them `RA-`, so on
# a green run PASS= is the wide census minus ONE line: leg 2130's closing
# `PASS  all EBATT-645 §8.A legs` (scripts/verify-mt-bf8-vintage.ts), a summary
# that is not a leg. A gap larger than one is a probe that lost, or never had,
# the prefix. Two registered probes print no two-space `PASS  ` legs at all and
# are counted by NEITHER census: leg 2720 (scripts/verify-dcsc-card-nav.ts,
# `PASS`/`MISSING` tokens) and leg 2730 (scripts/verify-atlas-promotion-foundation.ts,
# `PASS:`/`FAIL:`). The wide census below is printed to make the gap visible and
# is DELIBERATELY NON-BLOCKING: it counts the whole job, so an unrelated spec's
# legs move it and a blocking version would refuse legitimate merges for reasons
# the author did not cause.
#
# WHY IT ONLY RUNS ON A GREEN UPSTREAM JOB. If `ebatt-269-runtime` is red the
# run is already red, and a truncated leg count is then a SYMPTOM rather than a
# finding — most often the #644 preview crash, whose signature is a low count
# with **zero** `FAIL  RA-` and a scatter of `fetch failed` / `ECONNREFUSED`.
# Asserting the floor there would convert one clear failure into two confusing
# ones. The caller gates on `needs.<job>.result == 'success'`.
#
# SHARDED RUNS (EBATT-630). Usage: `ra-floor-guard.sh LOG [LOG ...]`. One log
# keeps the single-job behaviour above exactly. Two or more logs are the N
# shard job logs of one run, IN SHARD ORDER (1..N). Legs marked
# `# ra-shard: all` in ${RA_LEGS_DIR:-.github/ra-legs} run in EVERY shard (see
# scripts/ra-run-legs.sh), so a plain line count over all logs would count
# their markers N times. The rule: shard 1 is counted in full; in shards 2..N
# the `PASS  ` lines inside a shared leg's segment are NOT counted. A segment
# runs from a `[ra-run-legs] running <file>` line to the next one or to the
# `=== §8.A runtime-leg summary` line. `FAIL  RA-` lines are counted in EVERY
# log with no exclusion — a red shared leg in any shard is still a finding. For
# a deterministic run the result equals what one unsharded job would print.
# Counting each DISTINCT marker text once was rejected on measurement: a single
# unsharded log (main run 37676715756) already repeats 32 marker texts, so
# de-duplicating by text would undercount today's legs and could falsely trip
# the floor. Before counting, sharded mode also checks that the logs cover the
# manifest exactly — every distributed leg in exactly one log, every shared leg
# in every log, no unknown leg, no log without legs — so drift between the
# classification and the logs is a loud failure, never a silent miscount.
set -uo pipefail

BASELINE_FILE="${BASELINE_FILE:-.github/ra-floor.json}"
LOG_FILE="${1:-}"
LEGS_DIR="${RA_LEGS_DIR:-.github/ra-legs}"

fail() { echo "::error::$*"; exit 1; }

[ -f "$BASELINE_FILE" ] || fail "baseline $BASELINE_FILE is missing — the floor cannot be checked, which is not the same as the floor being met"
[ -n "$LOG_FILE" ] && [ -f "$LOG_FILE" ] || fail "no job log supplied — a guard that cannot read its input must say so, not pass"
for log in "$@"; do
  [ -f "$log" ] || fail "shard log '$log' does not exist — a guard that cannot read its input must say so, not pass"
done

FLOOR=$(python3 -c "import json;print(json.load(open('$BASELINE_FILE'))['legs'])" 2>/dev/null) \
  || fail "could not parse 'legs' from $BASELINE_FILE"

# Sharded mode (EBATT-630; the rule is in the header). Sets PASS, FAILED, WIDE
# and WIDEF over the shard logs given in shard order, after checking that the
# logs' `[ra-run-legs] running <file>` lines cover the manifest exactly.
count_sharded() {
  local n="$#" i=0 log leg base clean runs p f wp wf c shared_list=""
  local -A shared=() in_dir=() seen_in=()
  [ -d "$LEGS_DIR" ] || fail "leg manifest directory '$LEGS_DIR' does not exist — sharded counting needs it to know which legs run in every shard"
  for leg in "$LEGS_DIR"/*.sh; do
    [ -f "$leg" ] || continue
    base="$(basename "$leg")"
    in_dir[$base]=1
    if grep -qx '# ra-shard: all' "$leg"; then
      shared[$base]=1
      shared_list+="$base "
    fi
  done
  [ "${#in_dir[@]}" -gt 0 ] || fail "no legs found in '$LEGS_DIR' — sharded counting cannot attribute marker lines to legs"
  WORK="$(mktemp -d)"
  trap 'rm -r -f -- "$WORK"' EXIT
  PASS=0 FAILED=0 WIDE=0 WIDEF=0
  for log in "$@"; do
    i=$((i + 1))
    clean="$WORK/shard-$i.log"
    runs="$WORK/shard-$i.runs"
    : > "$runs"
    sed 's/\x1b\[[0-9;]*m//g; s/\r$//' "$log" > "$clean"
    # `cur` is the leg whose segment the line is in; the summary line ends the
    # last segment. Only PASS lines inside a shared leg's segment, in shards
    # 2..N, are skipped.
    read -r p f wp wf < <(awk -v excl="$((i > 1 ? 1 : 0))" -v shared="$shared_list" -v runs="$runs" '
      BEGIN { k = split(shared, s, " "); for (j = 1; j <= k; j++) sh[s[j]] = 1; cur = "" }
      match($0, /\[ra-run-legs\] running [^ ]+\.sh[[:space:]]*$/) {
        cur = substr($0, RSTART + 22, RLENGTH - 22); sub(/[[:space:]]+$/, "", cur)
        print cur > runs; next
      }
      index($0, "=== §8.A runtime-leg summary") { cur = "" }
      { skip = (excl && cur != "" && (cur in sh)) }
      /PASS  RA-/ && !skip { pr++ }
      /FAIL  RA-/ { fr++ }
      /PASS  / && !skip { pw++ }
      /FAIL  / { fw++ }
      END { printf "%d %d %d %d\n", pr, fr, pw, fw }
    ' "$clean")
    PASS=$((PASS + p)) FAILED=$((FAILED + f)) WIDE=$((WIDE + wp)) WIDEF=$((WIDEF + wf))
    [ -s "$runs" ] || fail "shard ${i}/${n} log '${log}' has no \`[ra-run-legs] running\` lines — wrong log, truncated fetch, or a shard that ran no legs. The guard cannot attribute its markers, which is not the same as the floor being met."
    while IFS= read -r base; do
      [ -n "${in_dir[$base]:-}" ] || fail "shard ${i}/${n} ran '${base}', which is not in ${LEGS_DIR} — the logs and the manifest have drifted"
      seen_in[$base]=$(( ${seen_in[$base]:-0} + 1 ))
    done < <(sort -u "$runs")
  done
  for base in $(printf '%s\n' "${!in_dir[@]}" | sort); do
    c="${seen_in[$base]:-0}"
    if [ -n "${shared[$base]:-}" ]; then
      [ "$c" -eq "$n" ] || fail "shared leg '${base}' (# ra-shard: all) ran in ${c} of ${n} shard logs — it must run in every shard, or its markers are miscounted"
    else
      [ "$c" -eq 1 ] || fail "distributed leg '${base}' ran in ${c} shard logs — it must run in exactly one (0 = a leg went missing, >1 = shards overlapped and it would be double-counted)"
    fi
  done
}

if [ "$#" -eq 1 ]; then
  # Strip ANSI first: the runner colours output, and escapes sitting between the
  # literal and the digits make a naive grep match nothing — which reads as
  # "zero legs" when it means "the pattern never ran".
  CLEAN=$(sed 's/\x1b\[[0-9;]*m//g' "$LOG_FILE")
  PASS=$(printf '%s' "$CLEAN" | grep -cE 'PASS  RA-' || true)
  FAILED=$(printf '%s' "$CLEAN" | grep -cE 'FAIL  RA-' || true)
  WIDE=$(printf '%s' "$CLEAN" | grep -cE 'PASS  ' || true)
  WIDEF=$(printf '%s' "$CLEAN" | grep -cE 'FAIL  ' || true)
else
  count_sharded "$@"
fi

echo "§8.A legs: PASS=${PASS}  FAIL=${FAILED}  floor=${FLOOR}"

# Non-vacuity. If the log yields zero legs the guard has almost certainly failed
# to read what it thinks it is reading — an empty result must never be reported
# as a floor breach, nor silently as a pass.
if [ "$PASS" -eq 0 ]; then
  fail "read 0 \`PASS  RA-\` lines from ${LOG_FILE}. The floor is ${FLOOR}, so this is far more likely a BROKEN GUARD (wrong log, truncated fetch, changed probe output format) than ${FLOOR} genuinely-missing legs. Investigate the log, do not lower the baseline."
fi

if [ "$FAILED" -gt 0 ]; then
  fail "${FAILED} \`FAIL  RA-\` leg(s) in a job that reported success — a probe asserted false without reddening its step. Find the step that swallowed it."
fi

if [ "$PASS" -lt "$FLOOR" ]; then
  fail "§8.A legs FELL: ${PASS} < ${FLOOR}. A green run with fewer legs means a probe was deleted, unregistered, or stopped emitting — the one regression this job cannot catch by itself. If the removal is intended, lower \`legs\` in ${BASELINE_FILE} in the SAME PR so the decrease is reviewed on its own diff."
fi

if [ "$PASS" -gt "$FLOOR" ]; then
  echo "::notice::§8.A legs rose ${FLOOR} → ${PASS} (+$((PASS - FLOOR))). Raise 'legs' in ${BASELINE_FILE} once this lands on main, or the new coverage is not protected."
fi

# Wide census — informational ONLY, never a gate. See the header: this catches
# probes whose legs are not `RA-`-named, which the floor above cannot see.
echo "wide census (informational, NOT a gate): PASS=${WIDE}  FAIL=${WIDEF}"
if [ "$WIDEF" -gt 0 ]; then
  echo "::warning::${WIDEF} non-RA-named assertion(s) FAILED. This does not fail the build on its own — read the job log."
fi

echo "§8.A floor OK — ${PASS} legs, ${FAILED} failures, floor ${FLOOR}."
