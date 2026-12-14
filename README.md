# eBatt — open battery sizing and procurement core

This repository is the AGPL-licensed core of the eBatt battery sizing and procurement platform.

## Licence

```
eBatt — industrial battery sizing, selection and quotation
Copyright (C) 2026 eBatt Limited, and its successors and assigns

This program is free software: you can redistribute it and/or modify it
under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or (at your
option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero
General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
```

© eBatt Limited

The full licence text is in [`LICENSE`](LICENSE), with the per-licence texts it depends on
under [`LICENSES/`](LICENSES/). Every dependency's licence is disclosed in
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

## What this repository is not

The commercial layer is not published here.
The battery catalogue data is not included.
The `docs/` directory is not included.
Issue numbers in comments refer to a private tracker, and links into `docs/` do not resolve.

## Quick start

Node 22 is required; the local preview then answers on `http://localhost:8788`.

```bash
npm ci
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run preview:local -- --port 8788
```

Without an explicit `--port`, Wrangler binds 8787, which is why the command above passes `--port 8788`.

## Feature status

| Feature | What it needs |
|---|---|
| Works with no keys | The two calculators, the public pages and a local preview need no key. |
| Needs your own key | The AI assistant needs `ANTHROPIC_API_KEY`; payments need `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`; email needs `RESEND_API_KEY`; CRM and leads need `ERPNEXT_API_KEY` and `ERPNEXT_API_SECRET`; feedback filing needs `GITHUB_PAT`. |
| Needs a commercial licence | Quote acceptance needs the commercial layer: `ee/` is not published, and the core answers that route with "requires the commercial layer". |

## Excluded tests

Tests that need the withheld modules and data are not included in this repository.

Excluded tests: 91 files that read withheld documents, catalogue data or private CI files.

- `src/__tests__/app/features-page.test.tsx`
- `src/__tests__/app/features-states.test.tsx`
- `src/__tests__/app/first-claim-page.test.tsx`
- `src/__tests__/app/issue-log-page.test.tsx`
- `src/__tests__/app/privacy-page.test.tsx`
- `src/__tests__/batteries/opzs-datasheet-tier.test.ts`
- `src/__tests__/batteries/opzs-import-rules.test.ts`
- `src/__tests__/calculations/dc-system-duration-curve.test.ts`
- `src/__tests__/calculations/dc-system-golden.test.ts`
- `src/__tests__/calculations/dc-system-temperature-table.test.ts`
- `src/__tests__/calculations/ieee485-class-envelope-table.test.ts`
- `src/__tests__/calculations/ieee485-construction-class.test.ts`
- `src/__tests__/calculations/ieee485-opzs-envelope.test.ts`
- `src/__tests__/components/component-csv-import.test.ts`
- `src/__tests__/components/component-import-export.test.ts`
- `src/__tests__/e2e/dc-bom-render-instrumentation-guard.test.ts`
- `src/__tests__/e2e/ebatt-378-probe-specs-guard.test.ts`
- `src/__tests__/e2e/ebatt-381-arm-guard.test.ts`
- `src/__tests__/e2e/ebatt-383-probe-guard.test.ts`
- `src/__tests__/e2e/ebatt-387-render-cost-guard.test.ts`
- `src/__tests__/e2e/paint-timeline-recorder.test.ts`
- `src/__tests__/interviews/bank-content.test.ts`
- `src/__tests__/interviews/operator-api.test.ts`
- `src/__tests__/lib/marketing/features-data.test.ts`
- `src/__tests__/migrations/0043-tenant-scoping.test.ts`
- `src/__tests__/migrations/0090-dc-systems-publisher-owned.test.ts`
- `src/__tests__/migrations/0097-product-registry.test.ts`
- `src/__tests__/migrations/0104-dc-systems-stable-ids.test.ts`
- `src/__tests__/migrations/0107-everexceed-opzs-seed.test.ts`
- `src/__tests__/migrations/0129-everexceed-nicd-seed.test.ts`
- `src/__tests__/migrations/0130-lithium-catalogue-store.test.ts`
- `src/__tests__/migrations/power-components-ddl.test.ts`
- `src/__tests__/scripts/ai-probes-nightly-guard.test.ts`
- `src/__tests__/scripts/browser-green-board-gate-pins.test.ts`
- `src/__tests__/scripts/ci-migrations-step-pins.test.ts`
- `src/__tests__/scripts/ci-self-hosted-runner-guard.test.ts`
- `src/__tests__/scripts/ci-workflow-mirror-guard.test.ts`
- `src/__tests__/scripts/cla-workflow.test.ts`
- `src/__tests__/scripts/dc-send-gate-wiring.test.ts`
- `src/__tests__/scripts/dcsc-calculate-gate-wiring.test.ts`
- `src/__tests__/scripts/dcsc-configurator-gate-wiring.test.ts`
- `src/__tests__/scripts/dcsc-counterfactual-count-guard.test.ts`
- `src/__tests__/scripts/ebatt-33x-gate-wiring.test.ts`
- `src/__tests__/scripts/ebatt-443-gate-wiring.test.ts`
- `src/__tests__/scripts/ebatt-482-registration-census.test.ts`
- `src/__tests__/scripts/ebatt-515-seed.test.ts`
- `src/__tests__/scripts/ebatt-527-catalogue-d1.test.ts`
- `src/__tests__/scripts/expert-authz-origin-ci-guard.test.ts`
- `src/__tests__/scripts/failure-context-visibility-guard.test.ts`
- `src/__tests__/scripts/generate-adr-content-engine-lines.test.ts`
- `src/__tests__/scripts/generate-power-components-seed.test.ts`
- `src/__tests__/scripts/generated-adr-content-drift.test.ts`
- `src/__tests__/scripts/ic-prod-anon.test.ts`
- `src/__tests__/scripts/ieee485-capacity-fraction-derivation.test.ts`
- `src/__tests__/scripts/ieee485-class-envelope.test.ts`
- `src/__tests__/scripts/ieee485-cosmic-legacy-delta.test.ts`
- `src/__tests__/scripts/ieee485-floor-notice-surface-guard.test.ts`
- `src/__tests__/scripts/ieee485-long-end-notice-surface-guard.test.ts`
- `src/__tests__/scripts/ieee485-opzs-envelope-derivation.test.ts`
- `src/__tests__/scripts/ieee485-ui-body-contract-guard.test.ts`
- `src/__tests__/scripts/interview-e2e-workflow.test.ts`
- `src/__tests__/scripts/orphan-probe-registration.test.ts`
- `src/__tests__/scripts/preview-liveness-ci-guard.test.ts`
- `src/__tests__/scripts/preview-local-config.test.ts`
- `src/__tests__/scripts/preview-origin-posture-contract.test.ts`
- `src/__tests__/scripts/ra-floor-guard.test.ts`
- `src/__tests__/scripts/ra-run-legs-shard.test.ts`
- `src/__tests__/scripts/runtime-results-visibility-guard.test.ts`
- `src/__tests__/scripts/seed-fk-rebuild-skip-guard.test.ts`
- `src/__tests__/scripts/seed-step-failloud-guard.test.ts`
- `src/__tests__/scripts/stub-opennext-types.test.ts`
- `src/__tests__/scripts/test-pins.test.ts`
- `src/__tests__/scripts/test-tenant-fixture.test.ts`
- `src/__tests__/scripts/unit-tests-workflow-guard.test.ts`
- `src/lib/batteries/__tests__/nicd-read-path.test.ts`
- `src/lib/batteries/__tests__/nicd-seed-integrity.test.ts`
- `src/lib/batteries/__tests__/opzs-discharge-csv-provenance.test.ts`
- `src/lib/batteries/__tests__/opzs-read-path.test.ts`
- `src/lib/batteries/__tests__/opzs-seed-integrity.test.ts`
- `src/lib/catalogue-review/__tests__/review-record-writers.test.ts`
- `src/lib/dc-systems/__tests__/csv-import.test.ts`
- `src/lib/dc-systems/__tests__/seed-integrity.test.ts`
- `src/lib/batteries/__tests__/vrla-correction-seed-integrity.test.ts`
- `src/__tests__/migrations/0134-everexceed-vrla-correction.test.ts`
- `src/__tests__/scripts/vrla-sizing-impact.test.ts`
- `src/__tests__/docs/ebatt-408-ruling-record.test.ts`
- `src/__tests__/migrations/0135-restore-declared-foreign-keys.test.ts`
- `src/__tests__/migrations/0136-everexceed-ranges.test.ts`
- `src/__tests__/migrations/0137-everexceed-nicd-withdrawal.test.ts`
- `src/lib/batteries/__tests__/catalogue-rate-calibration-data.test.ts`
- `src/lib/batteries/__tests__/everexceed-range-seed-integrity.test.ts`

## Contributing

See [`CLA.md`](CLA.md), [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`SECURITY.md`](SECURITY.md).
