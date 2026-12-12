# ADR-041: Switching-Device Ratings Are Three Nullable Columns Outside the 0079 Fence; the Formula-Lead Rule Guards Only the New Free-Text Column; the Admin CSV Is a Strict 33 Columns

| Field | Value |
|---|---|
| **Status** | **Accepted** (as built, EBATT-625, 2026-10-07) |
| **Date** | 2026-10-07 |
| **Domain** | Architecture / Component catalogue / Admin CSV contract |
| **Decision-makers** | Spec author and planner (EBATT-625), programme `dsc-studio-next3` plan rev 2 (Revision 4, owner-approved 2026-10-07). Operator rulings recorded in the spec: DP1 → (a) (formula-lead rule on the new column only), DP1(c) rejected (no closed vocabulary), DP2 (strict 33 columns). Implemented through the iwo-dbos pipeline in 4 sprints |
| **Companion documents** | `docs/agent-comms/EBATT-625/SPEC.md`, `docs/plans/EBATT-625-implementation-plan.md`, `migrations/0084_power-component-ratings.sql` |

## Context

The `power_components` catalogue could not describe DC switching devices. The Design Studio programme's DISTSWMODEL item needs bus ties, battery isolators, battery fuses and low-voltage disconnects with rated breaking capacity, pole count and trip characteristic. Constraints from the spec and the code:

- `migrations/` is a frozen path (deploy gate parks; the operator approves). The programme allots one additive migration to this item.
- `power_components` is a `STRICT` table with no CHECKs, so `componentCreateBaseSchema` is the only write-boundary gate.
- `POWER_COMPONENT_COLUMNS` is the 0079 DDL fence. The 0080 seed and its generator are pinned byte for byte, and EBATT-603 already added `controller_provision` outside that fence (ADR-037).
- The admin CSV import requires the header to be exactly `COMPONENT_CSV_COLUMNS` (EBATT-580, A6 contract). A silently tolerant 30-column import would write NULL ratings over stored values.
- A spreadsheet reads a cell opening with `=`, `+`, `-`, `@`, tab or CR as a formula. `trip_characteristic` is the first free-text, hand-entered column that DISTSWMODEL and the UI will echo. Export-side hardening of the existing 30 columns is the separate, open issue #1342.
- Owner rules: hand entry only, no invented rows, nothing computed or coordinated from the ratings.

## Decision

1. **Three nullable columns, outside the fence.** Migration `0084` adds `breaking_capacity_ka REAL`, `poles INTEGER` and `trip_characteristic TEXT` with no CHECK. They are listed in `COMPONENT_RATING_COLUMNS`, not in `POWER_COMPONENT_COLUMNS`, so 0080 and its generator stay byte-identical. `WRITE_COLUMNS`/`UPDATE_COLUMNS` append them. On read they follow omit-never-null: a rating appears on `GET /api/v1/components` only when set, so every pre-0084 row keeps its exact JSON bytes. No row is seeded.
2. **Four types.** `bus_tie`, `battery_isolator`, `battery_fuse` and `lvd` join `COMPONENT_TYPES`. They are catalogue rows only. They are not in `EQUIPMENT_PANEL_TYPES`, so they never enter slotting, the BOM or the 3D scene.
3. **Bounds at the write boundary.** `RATING_FIELD_SCHEMAS`: `breaking_capacity_ka` finite and positive; `poles` integer 1–`MAX_POLES` (8, judgement); `trip_characteristic` trimmed, 1–64 characters (judgement). `trip_characteristic` is **free text**, because the owner has deferred naming a standard (DP1(c), a closed vocabulary, rejected).
4. **DP1: formula-lead rule on the new column only.** `trip_characteristic` is rejected when its raw (pre-trim) value starts with `=`, `+`, `-`, `@`, tab or CR, optionally after whitespace. The rule sits in `componentCreateBaseSchema`, which covers the only writers that exist (`POST /api/v1/components/import` and the seed generator). The other 30 columns are not touched; #1342 stays open.
5. **DP2: strict 33-column CSV.** `COMPONENT_CSV_COLUMNS` is the 30 A6 columns followed by `COMPONENT_RATING_COLUMNS`. A 30-column file is rejected as a whole with a header error naming the missing three, so nothing is written and stored ratings are never cleared. Export emits 33 columns and export → import → export stays byte-equal.

We will not compute, coordinate or check ratings against a standard. The ratings are a design aid the user verifies against the vendor datasheet.

## Consequences

- **Positive:** DISTSWMODEL has a catalogue to read. Existing rows and the 0080 seed are byte-unchanged. A stale 30-column template cannot erase ratings. A formula-leading value cannot enter `trip_characteristic` through any current writer.
- **Negative:**
  - Admins who kept a 30-column CSV from an earlier export must download the template once more; the import fails whole, with a message naming the three columns.
  - The formula-lead protection is asymmetric: `trip_characteristic` is guarded at write, but the existing 30 columns and `csvCell` on export are not (#1342, open). A formula-leading value already in another column still exports as-is.
  - The ratings sit outside `POWER_COMPONENT_COLUMNS`, so the DDL fence does not detect a drift in them. The pins that do are `component-queries.test.ts`, `power-component-ratings-migration.test.ts` and `power-components-ddl.test.ts` cases (9)–(13).
  - `MAX_POLES = 8` and the 64-character cap are judgements, not standards. A valid device outside them is rejected until the constants change.
  - There is no create route other than CSV import. If one is added it inherits the rule only by reusing `componentCreateBaseSchema`.
- **Neutral / open:**
  - Zero switching-device rows exist in the catalogue; seeding needs a cited public datasheet.
  - `equipmentSlotSchema` in the drawings route uses `z.enum(COMPONENT_TYPES)` and so accepts the four new types, which the client never sends. It was deliberately not edited.
  - Production write-path verification of the 33-column import/export is pending (see Verification below).

## Alternatives Considered

- **Add the columns to `POWER_COMPONENT_COLUMNS`.** Rejected: it would change the 0080 seed generator output, which a test pins byte for byte.
- **A closed vocabulary for `trip_characteristic`** (DP1(c)). Rejected: the owner has not named a standard, and vendors print IEC 60898-1 letters, IEC 60269 categories and UL 248 classes.
- **Tolerant import (a 30-column file accepted, ratings left untouched or written NULL).** Rejected: "left untouched" needs a second code path that differs by file width; "written NULL" silently clears stored ratings.
- **Harden `csvCell` and all 30 existing columns in this spec.** Rejected by operator ruling DP1 → (a): broader blast radius, and tracked as #1342.
- **CHECK constraints for the bounds.** Rejected: contradicts the 0063/0079 pattern, and a CHECK change on SQLite needs a table rebuild.

## Verification (as built)

- Tester, Workers preview (local D1 with 0079–0084): leg 1500 20/20 and leg 1830 (RA-625a–g) 7/7. The idempotent `updated=1` re-import path was not exercised (the leg ran once on a fresh D1).
- Production (Deployer, worker `b27f85ba-b697-4a08-816b-062c89b5cb4d`, tag `efb1c97e8e9d`): RA-625a and RA-625b passed read-only (24 existing rows keep their pre-0084 keys). **RA-625c–g, the write path, were not run on production** and the post-deploy monitoring window was 1–2 minutes with no CF analytics rollup read.

## References

- Spec: `docs/agent-comms/EBATT-625/SPEC.md` (authored as `ebatt-specs/v2-schema-first/EBATT-625.md`)
- Plan: `docs/plans/EBATT-625-implementation-plan.md`
- Migration: `migrations/0084_power-component-ratings.sql`
- Code: `src/lib/components/types.ts`, `src/lib/components/schemas.ts`, `src/lib/components/queries.ts`, `src/lib/components/csv-import.ts`, `src/lib/components/import-export.ts`
- Runtime Acceptance: `scripts/verify-ebatt-625-distswdata.ts`, leg `.github/ra-legs/1830-ebatt-625-distswdata.sh` (RA-625a–g)
- PRs: #1566, #1569, #1571, #1573
- Related: ADR-037 (`controller_provision` outside the 0079 fence), #1342 (formula-lead hardening of the other 30 columns, open)
