#!/usr/bin/env bash
#
# Type-only stub for the OpenNext build artifact (#864, EBATT-691).
#
# src/worker-entry.ts statically imports ../.open-next/worker.js, which only
# `npx opennextjs-cloudflare build` creates (~850 s, #333) and which is
# gitignored. Without it `npx tsc --noEmit` reports 2 errors in every fresh
# checkout. This writes a declaration for exactly the names worker-entry.ts
# imports, so tsc resolves the import; nothing else is stubbed.
#
# Callers: package.json `prepare` (runs on every `npm install` / `npm ci`, output
# discarded, failure non-fatal) and .github/workflows/typecheck.yml (the `tsc`
# job, explicit belt-and-braces call). A real `opennextjs-cloudflare build`
# deletes .open-next first, so the stub never reaches a deployed bundle.
# With allowJs on, tsc prefers worker.d.ts over worker.js, so running this
# beside a real build only replaces the types, never the bundle.
#
# Usage: bash scripts/stub-opennext-types.sh [OUT_DIR]   (default: <repo>/.open-next)

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out_dir="${1:-$root/.open-next}"

mkdir -p "$out_dir"
cat > "$out_dir/worker.d.ts" <<'EOF'
declare const worker: { fetch: (...args: unknown[]) => unknown };
export default worker;
export const DOQueueHandler: unknown;
export const DOShardedTagCache: unknown;
export const BucketCachePurge: unknown;
EOF
echo "stub-opennext-types: wrote $out_dir/worker.d.ts"
