# ADR-039: Batteries Sit in the Equipment Cabinet Below the Electronics, as Whole Strings; the Remainder Overflows to Battery Cabinets; All Client-Side

| Field | Value |
|---|---|
| **Status** | **Accepted** (as built, EBATT-606, 2026-10-05) |
| **Date** | 2026-10-05 |
| **Domain** | Architecture / Equipment mode (Design Studio) |
| **Decision-makers** | Spec author (program dsc-integcab plan rev 1, item INTEGCAB) and planner; implemented through the iwo-dbos pipeline in 6 sprints (PRs #1474, #1476, #1480, #1487, #1491, #1498). Rule 2 is an owner ruling (2026-10-05); the string-size derivation is an operator amendment made at the authoring gate (2026-10-05). The judgement constants below were flagged for owner review and have not had a recorded owner sign-off |
| **Companion documents** | `docs/agent-comms/EBATT-606/SPEC.md` (§1.1, §4, §5), `docs/plans/EBATT-606-implementation-plan.md` |

## Context

On smaller DC systems the batteries often sit inside the charger cabinet, in the space left below the rectifiers and distribution panels. Equipment mode (EBATT-601/602/603) could only draw the electronics rack and, from EBATT-601, hid the battery inputs entirely. The spec asked for an in-cabinet option, a count that respects shelf plan, weight, string integrity and hydrogen, an overflow path for blocks that do not fit, and BOM/E-01 output.

Constraints: no server engine change, no migration, no new API (`src/lib/calculations/server/**` and `migrations/` untouched); the combined scene must reuse the existing cabinet-mode layout and bridge rather than add a second layout engine.

## Decision

1. **Pure client-side fit.** `src/lib/3d/battery-in-cabinet.ts` holds `inCabinetCapacity` (rules 1-5), `fitBatteriesBelowEquipment` (rules 6, 8) and `withBatteriesInCabinet`. Batteries occupy only the zone from the RU-zone floor to the underside of the lowest occupied RU. The shelf-pitch maths is extracted from `computeMaxBatteries` into shared `blocksPerShelf`/`tierPitch` in `cabinet-templates.ts`, so cabinet mode and equipment mode cannot drift.
2. **Separation by construction (owner ruling).** Each tier is one whole pitch (shelf + block + `above_terminals`); the top tier's pitch ends at or below the zone top, so the clear height above the top block's terminals is at least `above_terminals`. Reported as `clearAboveMm`.
3. **Whole strings only, size derived.** String size = `voltageDc / batteryNominalVoltage` when that is a positive integer, `<= required` and divides `required`; otherwise the total is one string. The source is recorded as `stringSizeSource: "voltage" | "total"` on `BatteriesInCabinetSummary`. The Design Studio re-shows "Nominal Cell Voltage (V)" while "Batteries in this cabinet" is ticked, because the derivation reads it.
4. **Judgement constants** (named, owner-reviewable): `RACK_SHELF_USABLE_WIDTH_MM` 450, `RACK_SHELF_FRONT_BACK_ALLOWANCE_MM` 100, `RACK_BATTERY_SHELF_MAX_KG` 100, `VENTED_CHEMISTRIES = ["VLA", "NiCd"]`. VLA/NiCd give count 0 plus the verbatim vented warning; VRLA gets a note linking the Hydrogen venting calculator, not a computed requirement; unknown chemistry gets both notes; LiFePO4 none. An unknown battery weight gives a geometry-only count and the data gap `"battery-weight"`.
5. **Overflow = battery cabinets in the same spatial call.** Blocks that do not fit go into floor cabinets (equipment-profile footprint and top height, `maxTotalLoadKg` = profile `maxLoadKg`), counted by the cabinet-mode `computeLayout`, placed as slots 1..k of the single spatial POST and bridged by `bridgeCandidateToScene`. `overflowUnplacedNote` is appended to `summary.notes` when the layout places fewer cabinets than needed, so the sizing sentence never claims blocks that were not placed.
6. **Front-elevation invariant scoped to the rack.** Front elevation frames the rack only; battery cabinets beside it are still checked by Plan, Front and Iso.
7. **Equipment mode hides the `count × cell voltage` System line.** In equipment mode `computedSystemVoltage = round(count × nomV)` ignores strings (48 V DC, 12 V blocks, count 8 is 2 strings of 4 but would print `96V`). The line is rendered only when `!equipmentModeActive`; Nominal Cell Voltage stays visible while ticked.

We will not add a server endpoint, migration or persistence for this state (`form.equipment` persistence belongs to follow-up programme `dsc-eq-persist`). We will not compute a VRLA hydrogen requirement here.

## Consequences

- **Positive:** the studio now shows one combined scene (rack with battery tiers plus overflow cabinets), BOM lines for in-cabinet batteries, overflow cabinets and a sizing sentence, and E-01 tiers. Shared shelf maths means a cabinet-mode correction applies to both modes. No migration, no deploy gate.
- **Negative:** the constants above are judgements encoded in code; a wrong value changes counts silently until an owner reviews it. The fit runs in the browser, so no server-side check re-derives it; server-side validation of `equipment.batteriesInCabinet`/`batteryChemistry` on the spatial/equipmentrack POST bodies was out of scope (noted by the Sprint 6 Security pass). VRLA hydrogen is a note, so a VRLA design is not checked against EN 50272-2 in this path. The overflow cabinet template is a floor cabinet 1883.4 mm high (the slot height including the 1300 mm mount), recorded as a rule-7 judgement.
- **Neutral / open:** `DesignFormPanel.tsx` is 749 lines (over the 300-line cap, pre-existing); not split. The per-mode scene cache (EBATT-605) wraps the fit inside `rebridge`, so a candidate switch or cache restore keeps the batteries; this was not exercised against production (see the architecture-status entry).

## Alternatives Considered

- **Treat the total as one string always (spec original).** Rejected by the operator amendment: 48 V DC with 12 V blocks and count 8 is 2 strings of 4, and partial strings are not allowed.
- **Server-side fit in the calculation engine.** Rejected: the spec forbids an engine change, and the layout inputs already live on the client.
- **A separate battery layout for overflow.** Rejected: `computeLayout` plus `bridgeCandidateToScene` already place cabinets, and one spatial call can reserve equal slots so the rack bridge's rotation rule stays valid.
- **Compute VRLA hydrogen inline.** Rejected: the EN 50272-2 calculator is server-side and needs a project, not cheaply reachable from the equipment generate path.

## Amendment — EBATT-624 (2026-10-07): separate enclosed battery cabinets

EBATT-624 (5 sprints, final PR #1564) adds a second battery destination without changing the decisions above. `form.equipment.batteryEnclosure` is `"in-cabinet"` (default; `batteryEnclosureOf` maps any value other than `"separate"` to it) or `"separate"`. In separate mode the batteries leave the equipment cabinet and `enclosureCount` enclosed cabinets (library row or custom dimensions) are placed by the EBATT-623 `enclosures` field on the single spatial POST. The Design Studio control is `BatteryEnclosureSection.tsx`; it shows `separateCabinetsFit` as "fit F, chosen C" using the same field mapping as `equipment-generate.ts` (`effectiveCabinet ?? undefined`). The tick-box label is now "Include batteries". Rules 1-7 apply unchanged to in-cabinet mode. Still client-side, no migration. Open: the Rack 3D view does not show the separate enclosures and the plan view labels them "rack N" (see the Tester's VISUAL-SHADOW notes in `docs/test-reports/EBATT-624-test-20261007T013600Z.md`).

## Amendment — EBATT-BUGFIX-1655 (2026-10-08): the equipment cabinet is filled to capacity, one string may be split

This supersedes the "whole strings only" part of decision 3 and the title's "as Whole Strings". For non-vented chemistries the in-cabinet count is now `min(required, capacity)` (ebatt-ai/ebatt#1655, owner request). The in-cabinet blocks are whole strings plus at most one partial string at the boundary, so at most one string is split between the equipment cabinet and the battery cabinets: `splitBlocks = count % stringSize` (0 = no split). `StringIntegrity` gains `"split-string"`; `"string-does-not-fit"` now means capacity 0 only. Vented chemistries (`VENTED_CHEMISTRIES`) still go outside (count 0), and the `separate` / `separateRacks` fits are unchanged. The sizing sentence says which string is split, and the BOM carries one `cable` line "Inter-cabinet battery link (split string …)" only when `splitBlocks > 0` and an overflow cabinet was placed (no rating, length or part number invented). Alternatives rejected by the operator: split only when no whole string fits (leaves usable space empty), and split every string evenly (more inter-cabinet links for no gain). Known limit: with two or more battery cabinets `distributeBatteries` is not string-aware, so "one link" can understate the links needed (pre-existing distribution; follow-up candidate).

## References

- Spec: `docs/agent-comms/EBATT-606/SPEC.md`
- Plan: `docs/plans/EBATT-606-implementation-plan.md`
- Related ADRs: ADR-034 (canonical design model), ADR-035 (deterministic 3D verification), ADR-037 (controller catalogue class)
- Runtime Acceptance: `scripts/verify-ebatt-606-batteries-in-cabinet.ts`, `.github/ra-legs/1710-ebatt-606-batteries-in-cabinet.sh`
