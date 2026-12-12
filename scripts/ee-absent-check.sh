#!/usr/bin/env bash
# EBATT-915: prove the core compiles and runs with the commercial ee/ tree deleted.
# A4: this file cites EBATT numbers only.
#
#   bash scripts/ee-absent-check.sh            # copy, delete ee/, swap stubs, tsc + stub test + guard
#   bash scripts/ee-absent-check.sh --preview  # the above, then build and probe the absent preview
#
# The copy is every file `git ls-files -z -co --exclude-standard` names from the working tree,
# filtered to files that exist. `ee/` is deleted and each `src/lib/ee-bridge/*.stub.ts` is copied
# over its live sibling (EBATT-915 amendment A2). A symlinked node_modules serves tsc and vitest;
# --preview unlinks it before npm ci because npm's recursive removal follows a symlink and can
# empty the source tree's real packages (EBATT-327).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-}"
case "$MODE" in
  "") MODE=fast ;;
  --preview) MODE=preview ;;
  *)
    echo "usage: bash scripts/ee-absent-check.sh [--preview]" >&2
    exit 2
    ;;
esac

PORT="${EE_ABSENT_PORT:-8789}"
INSPECTOR_PORT=9249
TMP="$(mktemp -d "${TMPDIR:-/tmp}/ee-absent.XXXXXXXX")"
PREVIEW_PID=""
READINESS_TRIES=90
READINESS_SLEEP=2

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [ -n "$PREVIEW_PID" ]; then
    kill -TERM -- "-$PREVIEW_PID" 2>/dev/null || kill -TERM "$PREVIEW_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$PREVIEW_PID" 2>/dev/null || break
      sleep 1
    done
    kill -KILL -- "-$PREVIEW_PID" 2>/dev/null || kill -KILL "$PREVIEW_PID" 2>/dev/null || true
    wait "$PREVIEW_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if [ ! -d "$ROOT/node_modules" ]; then
  echo "FAIL ee-absent: $ROOT/node_modules is missing — run npm ci in the source tree first" >&2
  exit 1
fi

# 1. Copy the working tree's tracked and untracked-but-not-ignored files, existing only.
(
  cd "$ROOT"
  git ls-files -z -co --exclude-standard |
    while IFS= read -r -d '' file; do
      [ -e "$file" ] && printf '%s\0' "$file"
    done |
    tar --null -T - -cf - |
    tar -xf - -C "$TMP"
)

# 2. Delete the commercial tree and swap both stubs in (A2: cp, keep the stubs).
rm -rf "$TMP/ee"
cp "$TMP/src/lib/ee-bridge/quotes.stub.ts" "$TMP/src/lib/ee-bridge/quotes.ts"
cp "$TMP/src/lib/ee-bridge/accepted-quote-pdf.stub.ts" "$TMP/src/lib/ee-bridge/accepted-quote-pdf.ts"

# 3. A symlinked node_modules for the fast checks (never for an npm ci: see the header).
ln -s "$ROOT/node_modules" "$TMP/node_modules"

# 4. Fast gates: the copy typechecks, the stub suite passes, the import guard finds no edge.
( cd "$TMP" && bash scripts/stub-opennext-types.sh )
( cd "$TMP" && NODE_OPTIONS=--max-old-space-size=4096 "$ROOT/node_modules/.bin/tsc" --noEmit )
echo "PASS ee-absent tsc"
( cd "$TMP" && "$ROOT/node_modules/.bin/vitest" run src/__tests__/ee-bridge/quotes-stub.test.ts )
echo "PASS ee-absent stub test"
( cd "$TMP" && "$ROOT/node_modules/.bin/tsx" scripts/ee-import-guard.ts )
echo "PASS ee-absent import guard"

if [ "$MODE" = "fast" ]; then
  exit 0
fi

# 5. --preview: real dependencies, build, migrate, start, probe. NEVER npm ci through the symlink.
unlink "$TMP/node_modules"
( cd "$TMP" && npm ci --no-audit --no-fund )
( cd "$TMP" && node scripts/preview-local.mjs --config-only )
( cd "$TMP" && npx opennextjs-cloudflare build )
( cd "$TMP" && npx wrangler d1 migrations apply DB --local --config wrangler.jsonc )

# 6. Start the preview in its own process group so the trap can kill workerd with it.
set -m
( cd "$TMP" && exec npx wrangler dev -c wrangler.dev.jsonc --port "$PORT" --inspector-port "$INSPECTOR_PORT" ) \
  > "$TMP/preview.log" 2>&1 &
PREVIEW_PID=$!
set +m

ready=0
for _ in $(seq 1 "$READINESS_TRIES"); do
  if ! kill -0 "$PREVIEW_PID" 2>/dev/null; then
    echo "FAIL ee-absent preview: the preview process exited before it bound" >&2
    tail -80 "$TMP/preview.log" >&2 || true
    exit 1
  fi
  if curl -fsS -o /dev/null "http://localhost:$PORT/" 2>/dev/null; then
    ready=1
    break
  fi
  sleep "$READINESS_SLEEP"
done
if [ "$ready" -ne 1 ]; then
  echo "FAIL ee-absent preview: no answer on http://localhost:$PORT/ after $((READINESS_TRIES * READINESS_SLEEP))s" >&2
  tail -80 "$TMP/preview.log" >&2 || true
  exit 1
fi

# 7. Run the probe WITH cwd = the copy so runSqlite reads the copy's local D1.
( cd "$TMP" && BASE_URL="http://localhost:$PORT" "$TMP/node_modules/.bin/tsx" scripts/verify-ee-absent-accept.ts --absent )
echo "PASS ee-absent preview"
