#!/usr/bin/env bash
# setup-git-hooks.sh — one-time per-clone setup for the CLAUDE.md merge driver.
#
# Why this is per-clone, not per-repo: git's `merge.<name>.driver` config lives
# in .git/config (or ~/.gitconfig), not in the repository. .gitattributes tells
# git which files use which driver name; you must separately wire that driver
# name to a command. We wire it to scripts/git-merge-arch-status.sh.
set -euo pipefail
REPO_ROOT="$(git rev-parse --show-toplevel)"

git config merge.preserve-arch-status.name \
  "Preserve auto-generated ## Architecture Status block in CLAUDE.md"
git config merge.preserve-arch-status.driver \
  "$REPO_ROOT/scripts/git-merge-arch-status.sh %A %O %B %L %P"

# Post-merge hook: re-run the rebuild against the merged working tree so the
# inline top-N reflects any docs/architecture-status/ files that arrived in
# the merge. The merge driver itself only sees files already in the working
# tree at driver-invocation time; new files from the merging branch land
# AFTER the driver returns, so a single rebuild post-merge keeps CLAUDE.md
# current.
HOOK="$REPO_ROOT/.git/hooks/post-merge"
cat > "$HOOK" <<EOF
#!/usr/bin/env bash
# Auto-installed by scripts/setup-git-hooks.sh — refreshes CLAUDE.md's
# Architecture Status inline block after every merge.
set -e
ROOT="\$(git rev-parse --show-toplevel)"
if [[ -x "\$ROOT/scripts/rebuild-arch-status.sh" ]]; then
  "\$ROOT/scripts/rebuild-arch-status.sh" >/dev/null
  if ! git diff --quiet -- CLAUDE.md 2>/dev/null; then
    echo "post-merge: CLAUDE.md ## Architecture Status refreshed — review and commit:"
    echo "  git add CLAUDE.md && git commit --amend --no-edit"
  fi
fi
EOF
chmod +x "$HOOK"

echo "Installed merge driver: preserve-arch-status"
echo "Installed post-merge hook: $HOOK"
echo "  Repo: $REPO_ROOT"
echo "  Test: cat .gitattributes | grep CLAUDE.md"
