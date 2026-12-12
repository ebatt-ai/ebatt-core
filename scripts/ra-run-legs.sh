#!/usr/bin/env bash
# EBATT-269 §8.A runtime-leg manifest runner (parallelism P2, ops/p2-ra-manifest).
#
# Runs every .github/ra-legs/*.sh file in sorted (NNNN) order, in place of what
# used to be one Actions step per leg. Continue-after-failure is deliberate: it
# is the runner-level replacement for the per-step `if: always()` that almost
# every leg used to carry, so one run still shows every red leg instead of
# stopping at the first. For the handful of legs that did NOT carry
# `if: always()` in the old per-step form, running them after an earlier
# failure is an intentional, strictly-more-informative change from the old
# behaviour (documented in the PR that introduced this file).
#
# Per-leg timeout: a leg file MAY carry a `# timeout-minutes: N` header comment
# (copied verbatim from the step it replaces). When present, the leg runs under
# `timeout N*60`; a timeout is reported as a FAILED leg with TIMEOUT in the
# summary. Legs without the header run with no timeout (matching a step that
# never declared one).
#
# $GITHUB_ENV propagation: when these were separate Actions steps, the runner
# re-loaded $GITHUB_ENV between steps, so a seed leg's `>> "$GITHUB_ENV"` was
# visible to the next leg. Now every leg is a subprocess of THIS script within
# one step, so nothing does that automatically — this script re-exports every
# line of $GITHUB_ENV into its own environment after each leg, which every
# subsequent leg (a child process) then inherits.
#
# Local-D1 lock retry (ebatt#1087): a leg that fails with `SQLITE_BUSY` /
# `database is locked` in its output is run ONCE more, because that is contention
# between `wrangler d1 execute --local` and the preview's workerd on one SQLite
# file, not a defect in the code under test (3 landings halted on it, 2026-09-28).
# Any other failure, or a second locked failure, is reported as before. Each leg's
# output is buffered and printed when the leg ends so the discarded attempt can be
# printed with its `PASS  RA-` / `FAIL  RA-` markers defused: ra-floor-guard.sh
# counts those markers in the job log, and a retried leg must not count twice.
#
# Shared-session write pacing (EBATT-BUGFIX-1264): a leg file MAY carry a
# `# shared-session-writes: N` header comment, on the line directly after
# `# timeout-minutes:`. N is the MOST authenticated requests the leg makes as the
# shared fixture user (E2E_SESSION_COOKIE) to the four rate-limited write routes:
# POST src/app/api/v1/projects/route.ts, PATCH .../projects/[id]/route.ts,
# PATCH .../projects/[id]/archive/route.ts and POST
# .../projects/[id]/requirements/route.ts. Count deliberate 400/404 cases too (the
# limit is checked before validation) and over-estimate when unsure. Those routes
# allow WRITE_MAX = 30 writes per user per fixed 60 s window, so before a writer
# leg runs this script sleeps until the writes recorded in the trailing 62 s plus
# N fit a budget of 28, and logs one `[ra-run-legs] pacing: waited Xs ...` line.
# Ledger entries age from the leg's END, not its start: the limiter's window opens
# at a leg's first write, which can come long after the leg starts. N > 28, or N
# that is not a plain decimal integer (digits only, no leading zero such as 09),
# is a configuration error: the leg is FAILED and NOT run (a leg needing more
# than 28 writes needs its own session). There is
# no retry for a 429; a leg that still gets one has a wrong N, so fix its header.
# Legs without the header are not paced. The ledger starts empty on each run, so
# shared-user writes made outside this script in the previous 62 s are not seen.
#
# Sharding (EBATT-630): the CI job runs as a matrix of N shards, each against its
# own freshly built and seeded preview. Set RA_SHARD=i and RA_SHARDS=N (both
# plain decimal integers, 1 <= i <= N, no leading zero) to run one shard; with
# both unset this script runs every leg exactly as before and prints nothing
# extra. Setting only one of them, or an invalid value, is a configuration error
# reported before any leg runs. A leg that provides state other legs read (it
# writes $GITHUB_ENV, or seeds D1 rows, sessions or files another leg consumes)
# carries the exact header line `# ra-shard: all`, in the leading `#` block:
# directly after `# timeout-minutes:` / `# shared-session-writes:` when the leg
# has them, otherwise directly after line 1. NEVER on line 1, which is the
# leg's step name. Such a "shared" leg runs in EVERY shard, at its sorted
# position. Every other leg is "distributed": numbering the distributed legs
# 0, 1, 2, ... in sorted order, shard i runs those whose number d satisfies
# d % N == i-1, so the shards are disjoint and together cover every
# distributed leg. Order inside a shard is the sorted order. One line,
# `[ra-run-legs] shard i/N: X shared + Y distributed legs`, is printed before
# the first leg. The classification and its evidence are in
# docs/runbooks/ra-leg-sharding.md. scripts/ra-floor-guard.sh attributes marker
# lines to legs by the `[ra-run-legs] running <file>` line below — do not
# change that line's text.
#
# RA_LEGS_DIR overrides the manifest directory, for local testing only.

set -uo pipefail

LEGS_DIR="${RA_LEGS_DIR:-.github/ra-legs}"

if [ ! -d "$LEGS_DIR" ]; then
  echo "::error::leg manifest directory '$LEGS_DIR' does not exist" >&2
  exit 1
fi

shopt -s nullglob
legs=("$LEGS_DIR"/*.sh)
shopt -u nullglob

if [ "${#legs[@]}" -eq 0 ]; then
  echo "::error::no legs found in '$LEGS_DIR' — refusing to report a green run with zero legs executed" >&2
  exit 1
fi

# Local runs (outside Actions) get a throwaway file so `>> "$GITHUB_ENV"` in a
# leg does not fail under an unset variable.
if [ -z "${GITHUB_ENV:-}" ]; then
  GITHUB_ENV="$(mktemp)"
  export GITHUB_ENV
fi
touch "$GITHUB_ENV"

sorted_legs=($(printf '%s\n' "${legs[@]}" | sort))

# Sharding (EBATT-630; contract in the header above). Validated before any leg runs.
readonly SHARD_N_RE='^[1-9][0-9]*$'
shard="${RA_SHARD:-}"
shards="${RA_SHARDS:-}"
if [ -n "$shard" ] || [ -n "$shards" ]; then
  if [ -z "$shard" ] || [ -z "$shards" ]; then
    echo "::error::RA_SHARD='${shard}' and RA_SHARDS='${shards}': set both or neither — refusing to guess which legs this shard owns" >&2
    exit 1
  fi
  if ! [[ "$shard" =~ $SHARD_N_RE ]] || ! [[ "$shards" =~ $SHARD_N_RE ]] || [ "$shard" -gt "$shards" ]; then
    echo "::error::invalid shard RA_SHARD='${shard}' RA_SHARDS='${shards}': both must be plain decimal integers (no leading zero) with 1 <= RA_SHARD <= RA_SHARDS" >&2
    exit 1
  fi
  run_legs=()
  shared_count=0
  dist_count=0
  d=0
  for leg in "${sorted_legs[@]}"; do
    if grep -qx '# ra-shard: all' "$leg"; then
      run_legs+=("$leg")
      shared_count=$((shared_count + 1))
    else
      if (( d % shards == shard - 1 )); then
        run_legs+=("$leg")
        dist_count=$((dist_count + 1))
      fi
      d=$((d + 1))
    fi
  done
  if [ "${#run_legs[@]}" -eq 0 ]; then
    echo "::error::shard ${shard}/${shards} selected no legs from '$LEGS_DIR' — refusing to report a green run with zero legs executed" >&2
    exit 1
  fi
  echo "[ra-run-legs] shard ${shard}/${shards}: ${shared_count} shared + ${dist_count} distributed legs"
else
  run_legs=("${sorted_legs[@]}")
fi

leg_log="$(mktemp)"
trap 'rm -f "$leg_log"' EXIT

# Runs one leg with its output captured in $leg_log; returns the leg's status.
run_leg() {
  local leg_file="$1" minutes="$2"
  if [ -n "$minutes" ]; then
    timeout "$((minutes * 60))" bash -euo pipefail "$leg_file" >"$leg_log" 2>&1
  else
    bash -euo pipefail "$leg_file" >"$leg_log" 2>&1
  fi
}

# Shared-session write pacing (EBATT-BUGFIX-1264; contract in the header above).
# No env override for either constant, by design.
readonly PACE_BUDGET=28   # < WRITE_MAX (30) in the four src/app/api/v1/projects/** write routes
readonly PACE_WINDOW_S=62 # the limiter window is 60 s (fixed, opened by the first write); +2 s margin
readonly PACE_N_RE='^(0|[1-9][0-9]*)$' # a valid N: plain decimal, no leading zero
pace_end=()
pace_n=()

# The external `date` (not bash's printf %(%s)T builtin), so tests can shim the clock.
pace_now() {
  date +%s
}

# Drops ledger entries (oldest first) whose leg ended PACE_WINDOW_S or more ago.
pace_prune() {
  local now="$1"
  while [ "${#pace_end[@]}" -gt 0 ] && [ $((now - pace_end[0])) -ge "$PACE_WINDOW_S" ]; do
    pace_end=("${pace_end[@]:1}")
    pace_n=("${pace_n[@]:1}")
  done
}

# Sleeps until the trailing-window writes plus this leg's N fit PACE_BUDGET.
# Bounded: N <= PACE_BUDGET, so an empty ledger always fits, and no entry is
# more than PACE_WINDOW_S from ageing out.
pace_before() {
  local base="$1" n="$2" now w=0 freed=0 i wait
  now="$(pace_now)"
  pace_prune "$now"
  for i in "${!pace_n[@]}"; do w=$((w + pace_n[i])); done
  if [ $((w + n)) -le "$PACE_BUDGET" ]; then
    return 0
  fi
  for i in "${!pace_n[@]}"; do
    freed=$((freed + pace_n[i]))
    [ $((w - freed + n)) -le "$PACE_BUDGET" ] && break
  done
  wait=$((pace_end[i] + PACE_WINDOW_S - now))
  [ "$wait" -lt 1 ] && wait=1
  echo "[ra-run-legs] pacing: waited ${wait}s before ${base} (window writes ${w} + ${n} > ${PACE_BUDGET})"
  sleep "$wait"
  pace_prune "$(pace_now)"
}

# Records a finished writer leg's N at its end time.
pace_after() {
  pace_end+=("$(pace_now)")
  pace_n+=("$1")
}

declare -a names
declare -a results
overall_status=0

for leg in "${run_legs[@]}"; do
  base="$(basename "$leg")"
  first_comment_line="$(sed -n '1{s/^# \{0,1\}//;p}' "$leg")"
  timeout_minutes="$(sed -n 's/^# timeout-minutes: *//p' "$leg" | head -1)"
  writes="$(sed -n 's/^# shared-session-writes: *//p' "$leg" | head -1)"

  echo "::group::${first_comment_line:-$base}"

  # No leading zeros: bash arithmetic would read 09 as invalid octal and abort the loop.
  if [ -n "$writes" ] && { ! [[ "$writes" =~ $PACE_N_RE ]] || [ "$writes" -gt "$PACE_BUDGET" ]; }; then
    echo "::error::$base declares shared-session-writes: $writes, above the pacing budget of ${PACE_BUDGET} (or not an integer) — configuration error; leg NOT run. A leg needing >${PACE_BUDGET} writes needs its own session (EBATT-BUGFIX-1264)."
    names+=("$base")
    if [[ "$writes" =~ $PACE_N_RE ]]; then
      results+=("FAIL (shared-session-writes ${writes} > budget ${PACE_BUDGET}: config error, not run)")
    else
      results+=("FAIL (invalid shared-session-writes '${writes}': config error, not run)")
    fi
    overall_status=1
    echo "::endgroup::"
    continue
  fi

  echo "[ra-run-legs] running $base"

  [ -n "$writes" ] && pace_before "$base" "$writes"
  run_leg "$leg" "$timeout_minutes"
  status=$?
  # A failed or timed-out leg may still have written, so record it either way.
  [ -n "$writes" ] && pace_after "$writes"
  retried=""
  if [ "$status" -ne 0 ] && [ "$status" -ne 124 ] && grep -qE 'SQLITE_BUSY|database is locked' "$leg_log"; then
    echo "[ra-run-legs] $base failed on a locked local D1 (SQLITE_BUSY); discarding attempt 1 and retrying once (ebatt#1087)"
    sed -E 's/(PASS|FAIL)  RA-/\1(discarded-attempt-1) RA-/' "$leg_log" | sed 's/^/[attempt 1, discarded] /'
    # The existing retry runs the leg's writes again, so it is paced like a first run.
    [ -n "$writes" ] && pace_before "$base" "$writes"
    run_leg "$leg" "$timeout_minutes"
    status=$?
    [ -n "$writes" ] && pace_after "$writes"
    retried=" after SQLITE_BUSY retry"
  fi
  cat "$leg_log"

  # Re-export anything a leg appended to $GITHUB_ENV so later legs see it,
  # the way separate Actions steps would have.
  while IFS= read -r envline; do
    case "$envline" in
      *=*) export "${envline?}" ;;
    esac
  done < "$GITHUB_ENV"

  names+=("$base")
  if [ "$status" -eq 0 ]; then
    results+=("PASS${retried}")
  elif [ "$status" -eq 124 ]; then
    results+=("FAIL (TIMEOUT after ${timeout_minutes}m)")
    overall_status=1
  else
    results+=("FAIL (exit $status${retried})")
    overall_status=1
  fi

  echo "::endgroup::"
done

echo ""
echo "=== §8.A runtime-leg summary (${#run_legs[@]} legs) ==="
for i in "${!names[@]}"; do
  printf '%-70s %s\n' "${names[$i]}" "${results[$i]}"
done

exit "$overall_status"
