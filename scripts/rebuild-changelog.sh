#!/usr/bin/env bash
# rebuild-changelog.sh — regenerate docs/claude-context/changelog.md from the
# per-spec fragments under docs/claude-context/changelog.d/.
#
# WHY (#818): every iwo-dbos spec's docs stage used to PREPEND its entry to the
# single changelog.md. Two spec branches therefore always differed at the same
# line, and the moment one landed every other open spec PR went DIRTY on it.
# That is enough on its own to stop a finished spec's work reaching main, since
# orchestrator #179 only merges a PR GitHub reports as `clean`.
#
# A merge driver does NOT fix it. `merge=union` was tried (ebatt#817) and
# reverted: GitHub ignores .gitattributes merge drivers entirely — measured
# 2026-08-23, `git merge-tree` clean in a local checkout carrying the
# attribute while `PUT /repos/.../pulls/816/merge` still returned 405 "merge
# conflicts". Two further traps: merge-tree reads attributes from the checkout
# you run it in, and the attribute applies to the tree being merged INTO, so
# branches cut before the attribute landed never get it at all.
#
# The fix is the same one docs/architecture-status/ already uses for CLAUDE.md
# (see rebuild-arch-status.sh): give every spec its own file, and make the
# shared file's generated region carry NO per-spec content. With TOP_N=0 —
# the default — this script's output is a fixed index that does not change
# when a fragment is added, so two branches produce byte-identical
# changelog.md and merge cleanly. The fragments are the durable record.
#
# USAGE:
#   scripts/rebuild-changelog.sh                  # index only (default)
#   CHANGELOG_TOP_N=5 scripts/rebuild-changelog.sh  # inline the 5 newest
#
# Inlining costs every `claude -p` dispatch the full prefix of those entries on
# every turn — the same reason ARCH_STATUS_TOP_N defaults to 0. Only raise it
# for a human-facing build.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRAGMENT_DIR="${REPO_ROOT}/docs/claude-context/changelog.d"
TARGET="${1:-${REPO_ROOT}/docs/claude-context/changelog.md}"
TOP_N="${CHANGELOG_TOP_N:-0}"

if [ ! -d "$FRAGMENT_DIR" ]; then
  echo "rebuild-changelog: no fragment dir at $FRAGMENT_DIR" >&2
  exit 1
fi

# Sort by the `date:` frontmatter descending, then by filename, so the order is
# total and deterministic — two branches must produce identical bytes.
mapfile -t ORDERED < <(
  for f in "$FRAGMENT_DIR"/*.md; do
    [ -e "$f" ] || continue
    d="$(sed -n 's/^date: *//p' "$f" | head -1)"
    printf '%s\t%s\n' "${d:-0000-00-00}" "$f"
  done | LC_ALL=C sort -r -k1,1 -k2,2 | cut -f2
)

COUNT="${#ORDERED[@]}"

{
  echo "## Recent Changelog (Summary)"
  echo
  echo "One file per spec under [\`changelog.d/\`](changelog.d/), newest first."
  echo "**Do not add entries to this file — it is generated.** Write"
  echo "\`docs/claude-context/changelog.d/<SPEC-ID>.md\` and run"
  echo "\`scripts/rebuild-changelog.sh\`. Per-spec files are what stop two"
  echo "concurrent specs colliding on one line and blocking each other's PR (#818)."
  echo
  # Deliberately NO entry count and NO per-spec lines here. Anything that
  # changes when a fragment is added puts the conflict straight back: two
  # branches would differ on that line and block each other's PR, which is the
  # whole defect. This block must be byte-identical on every branch.
  echo "Browse newest first with \`ls -t docs/claude-context/changelog.d/\`."
  echo "Full history: \`docs/archive/changelog-archive.md\`,"
  echo "\`docs/archive/changelog-full.md\`."

  if [ "$TOP_N" -gt 0 ]; then
    echo
    echo "<!-- CHANGELOG-TOP-START -->"
    i=0
    for f in "${ORDERED[@]}"; do
      [ "$i" -ge "$TOP_N" ] && break
      # strip YAML frontmatter, keep the body
      sed '1{/^---$/!q};1,/^---$/d' "$f"
      echo
      i=$((i + 1))
    done
    echo "<!-- CHANGELOG-TOP-END -->"
  fi
} > "$TARGET"

echo "rebuild-changelog: ${COUNT} fragments indexed (TOP_N=${TOP_N}) -> ${TARGET}"
