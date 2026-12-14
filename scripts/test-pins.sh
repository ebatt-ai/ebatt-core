#!/usr/bin/env bash
# EBATT-712 (decision PK-5): the builder's pre-handoff pins in one command.
#
#   bash scripts/test-pins.sh [extra vitest arguments]
#
# Runs, in one vitest invocation, the census, parity and guard suites a scoped run misses
# (.claude/skills/ebatt-anti-patterns/references/pipeline-lessons.md, "the builder's pre-handoff
# pins"). Not a package.json script: package.json is a frozen path and a shared append point.
# vitest reads each path as a filter, so src/__tests__/scripts/test-pins.test.ts fails when a
# listed path stops existing; a rename cannot drop a suite from this list unnoticed.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

PINS=(
  src/__tests__/admin-route-census.test.ts
  src/__tests__/migrations/users-column-census.test.ts
  src/__tests__/quotes/quote-types-schema-parity.test.ts
  src/__tests__/quotes/equipment-rfq-schema-parity.test.ts
  src/__tests__/ai/tools/tool-ownership-census.test.ts
  src/__tests__/scripts/
  # EBATT-930: the EBATT-496 temperature-label static-source pin reads a
  # component the scoped sprint set did not list, so it went red in the full
  # suite. Pin it here to keep it in the builder's pre-handoff run.
  src/components/tools/__tests__/ieee485-temperature-label.test.tsx
  # EBATT-940: the Sprint 4 LITHIUM_MODULE_SELECT reached getBatteryById, but the
  # plan's scoped list omitted this suite, so the shared-harness schema gap only
  # surfaced in CI's full run. Pin it here.
  src/lib/batteries/__tests__/catalogue-writer-sqlite.test.ts
  # EBATT-956: the Sprint 2 selection schema gained continuousCurrentA and
  # peakDurationMinutes, but the scoped list omitted the EBATT-923 readiness
  # contract-parity suites, so the gap only surfaced in CI's full run. Pin them.
  src/lib/ai/readiness/__tests__/
  # EBATT-BUGFIX-3441: the prompt-cap assertion (P8, system-prompts.ts <= 657
  # lines) lives here, and only the full run caught it. Pin it to the pre-handoff.
  src/__tests__/ai/ieee485-prompt-contract.test.ts
)

exec npx vitest run "${PINS[@]}" "$@"
