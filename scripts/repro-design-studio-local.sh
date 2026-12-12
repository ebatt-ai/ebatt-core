#!/usr/bin/env bash
# EBATT-381 §3.2 — reproduce ARM A (headless Chromium, SwiftShader) locally, i.e.
# what CI runs. Every command mirrors .github/workflows/e2e-runtime-acceptance.yml
# (line refs inline). Rows 1/4/6/8 are EXPECTED to stay red: this script measures
# them, it does not fix them. Failures are attributed BY SPEC FILE from the parsed
# runtime-results.json (spec §2.4), never by message text — three specs emit the
# canvas-bounding-box string. No `|| true` on any seed or on the playwright run,
# ever (spec §5): a silently skipped seed makes a failed reproduction look real.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
BASE=http://localhost:8788

TRACE_ARGS=""
if [ "${1:-}" = "--trace" ]; then
  TRACE_ARGS="--trace on"
  echo "NOTICE: this is PLAYWRIGHT's trace, NOT a CDP v8-GC/GPU category trace."
  echo "NOTICE: the spec §2.3 four-way stall bucket is therefore NOT obtained here."
fi

npm ci                                                                    # :241
grep -q '^CALCOM_WEBHOOK_SECRET=' .dev.vars 2>/dev/null \
  || echo "CALCOM_WEBHOOK_SECRET=calcom-e2e-test-secret" >> .dev.vars     # :247
grep -q '^RESEND_API_KEY=' .dev.vars 2>/dev/null \
  || echo "RESEND_API_KEY=test-dummy" >> .dev.vars                        # :254
npx wrangler d1 migrations apply DB --local --config wrangler.jsonc       # :260
npx tsx scripts/seed-expert-reply-e2e.ts                                  # :262 FATAL
npx opennextjs-cloudflare build                                           # :265
node scripts/preview-local.mjs --config-only                              # :273
# NOT CI's `--with-deps || true` (:595): --with-deps needs root, and a silently
# missing browser is the difference between a red run and no run at all.
npx playwright install chromium || { echo "chromium install failed"; exit 1; }

CHOKIDAR_USEPOLLING=true npx opennextjs-cloudflare preview \
  -c wrangler.dev.jsonc -- --port 8788 > /tmp/preview.log 2>&1 &          # :291
PREVIEW_PID=$!
trap 'kill "$PREVIEW_PID" 2>/dev/null || echo "preview already stopped"' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -fsS -o /dev/null "$BASE/" 2>/dev/null; then UP=1; echo "preview up after $((i * 2))s"; break; fi
  sleep 2
done
if [ "$UP" -ne 1 ]; then echo "preview did not bind"; cat /tmp/preview.log; exit 1; fi

npx tsx scripts/seed-runtime-acceptance-e2e.ts | tee /tmp/ra-seed.log     # :565
# A command substitution used as an ARGUMENT does not propagate its status under
# `set -e`, so a seed that stops printing these lines would leave E2E_SESSION_COOKIE
# / E2E_PROJECT_ID unset, the design-studio specs would self-skip, and the operator
# would read a silently skipped board as a clean reproduction (spec §5). Fail loud.
grep -q '^export E2E_' /tmp/ra-seed.log || { echo "seed exported no E2E_ vars"; exit 1; }
eval "$(grep '^export E2E_' /tmp/ra-seed.log)"   # local stand-in for :566's $GITHUB_ENV
npx tsx scripts/seed-design-studio-e2e.ts                                 # FATAL

set +e
E2E_PREVIEW_BASE_URL="$BASE" npx playwright test e2e/design-studio/ \
  --config playwright.preview.config.ts $TRACE_ARGS
rc=$?
set -e

RESULTS=e2e-results/runtime-results.json
if [ ! -f "$RESULTS" ]; then echo "no $RESULTS — nothing to attribute"; exit 1; fi
STAMP="e2e-results/EBATT-381-arm-a-$(date -u +%Y%m%dT%H%M%SZ).runtime-results.json"
cp "$RESULTS" "$STAMP"
echo "stamped: $STAMP"

node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const walk = (s, f) => {
  for (const sp of s.specs ?? [])
    for (const t of sp.tests ?? [])
      for (const res of t.results ?? [])
        if (res.error?.message)
          console.log(`${sp.file ?? f}\n  ${sp.title}\n  ${res.error.message.split("\n")[0]}\n`);
  for (const c of s.suites ?? []) walk(c, c.file ?? f);
};
for (const s of r.suites ?? []) walk(s, s.file);
console.log(JSON.stringify(r.stats ?? {}));
' "$STAMP"
exit $rc
