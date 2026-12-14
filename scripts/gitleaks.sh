#!/usr/bin/env bash
# Secret scan with gitleaks, used by the pre-commit hook (.githooks/pre-commit)
# and by the `guards` CI job. GitHub's own secret scanning stays on as
# well: this is a second net, not a replacement.
#
#   scripts/gitleaks.sh staged          scan the staged changes (pre-commit)
#   scripts/gitleaks.sh range <a>..<b>  scan the commits in a range (CI)
#   scripts/gitleaks.sh bin             print the path to the pinned binary
#
# The binary is pinned by version and SHA-256 and cached per user, so worker
# containers and runners need nothing preinstalled. Exit 1 means a secret was
# found; findings are printed redacted.
set -euo pipefail

VERSION=8.30.1
SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
DIR="${XDG_CACHE_HOME:-$HOME/.cache}/gitleaks/$VERSION"
BIN="$DIR/gitleaks"

if [ ! -x "$BIN" ]; then
  mkdir -p "$DIR"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  url="https://github.com/gitleaks/gitleaks/releases/download/v$VERSION/gitleaks_${VERSION}_linux_x64.tar.gz"
  curl -sSfL "$url" -o "$tmp/gitleaks.tar.gz"
  echo "$SHA256  $tmp/gitleaks.tar.gz" | sha256sum -c --quiet -
  tar -xzf "$tmp/gitleaks.tar.gz" -C "$tmp" gitleaks
  mv "$tmp/gitleaks" "$BIN"
fi

case "${1:-}" in
  bin) echo "$BIN" ;;
  staged) exec "$BIN" git --pre-commit --staged --redact --no-banner . ;;
  range) exec "$BIN" git --redact --no-banner --log-opts="${2:?range a..b}" . ;;
  *) echo "usage: $0 staged | range <a>..<b> | bin" >&2; exit 2 ;;
esac
