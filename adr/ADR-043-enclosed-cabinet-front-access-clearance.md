# ADR-043: Front-access clearance policy for enclosed battery cabinets on the spatial route

- **Status:** Accepted
- **Date:** 2026-10-08
- **Spec:** EBATT-629 — ENCLCLEAR server half (#1567); five sprints, PRs #1594, #1600, #1606, #1612 and the Sprint 5 PR
- **Deciders:** spec-author (C1–C6, R1–R3), operator (accepted at the authoring gate, added amendment A1); the judgements below are listed for owner review

## Context

`POST /api/v1/spatial/optimize` placed every battery unit under the IEEE 484 open-rack rule (#1567). Every placer starts at `getEffectiveWallOffset(V)` from each wall. `checkPlacementIEEE484` requires 610 mm of maintenance access on three sides and between units in a row, and a 914 mm aisle across rows. Accessibility rewards the largest rack-to-wall gap. Enclosed, front-serviceable cabinets were therefore placed mid-room, at least 0.914 m off every wall and away from the equipment cabinet. The EBATT-624 sprint 5 Plan capture showed this.

The program plan's numbered premises (1, 5, 8, 9 and 10) are not reachable from the build worker. The facts below are what spec §1.1, §2.3 and #1567 record for them:

- The open-rack rule applies to every unit, including enclosed cabinets (#1567, "Cause").
- No catalogue carries a manufacturer rear-gap figure, so the owner's rule "the manufacturer figure, else 0.10 m" resolves to 0.10 m (premise 5, spec §2.3).
- A designer places enclosed cabinets back-to-wall, next to the power system (#1567, "Symptom").
- Slots are filled either rear-wall row first or nearest first (premise 9, `enclosed-placement.ts` header).
- Open racks, the equipment cabinet and DC enclosures keep today's rules (#1567 "Proposal"; owner rule 3).

The basis for dropping side and rear access is NEC 110.26(A)(1)(a) **as the owner cites it**: working space is not required at the back or sides when every connection and renewable part is accessible from the front. That reading has **not** been checked against the standard's wording (spec §2.1; the `constants.ts` header says the same of every figure there).

## Decision

- **The declaration (C1).** `batteryUnits: { kind: "enclosed" }` on `optimizationInputSchema` (`batteryUnitsSchema`, `schemas.ts`). It is optional and `.strict()`, and `"enclosed"` is its only value. An absent key is the only encoding of today's open-rack rule, and every undeclared body stays byte-identical (sha256 goldens in `obstacle-placement.test.ts`). It covers every unit of a plain body, units 1..k with `firstUnit`, and the enclosures with `enclosures`. It never covers the equipment cabinet.
- **The rule (R1 seam, `src/lib/spatial/enclosed-rules.ts`).** An enclosed unit keeps only its front working space:
  - depth: two checks, IEEE 484 `IEEE_484.WORKING_SPACE` (0.914 m) and `getNec480WorkingSpace(V)` (0.914 / 1.067 / 1.219 m for < 50 V / 50–600 V / > 600 V). Together they equal `wallUnitWorkingSpaceM(V)`. The clear depth runs from the unit's front plane to the opposite wall, or to the nearest unit that reaches past that plane across the front band (`frontClearDepthM`);
  - width: `max(NEC_110_26_A2_MIN_WIDTH_M` (0.762 m)`, unit width)`, a band centred on the unit and shifted to stay inside the room (`frontBand`);
  - nothing at the sides or the rear, and no in-row or across-row check. `validateWithEnclosedUnits` takes `validateWithWallUnit`'s array and replaces each enclosed unit's `working_space`, `maintenance_access` and `aisle_width` violations with the unit's own. Ventilation and overhead (tier) violations are kept. The wall-mounted unit is never enclosed.
- **Placement (`enclosed-placement.ts`).**
  - Rows stand back-to-wall: rears `ENCLOSED_REAR_GAP_M` (0.10 m) off y = 0 facing +y ("north"), or off x = 0 facing +x ("east") when turned.
  - Units abut in a row, starting `WALL_CABINET_SIDE_CLEARANCE_M` (0.10 m) off the end wall, with the same gap kept at the far end.
  - A further row stands behind the previous row's front working space (row pitch = unit depth + `wallUnitWorkingSpaceM(V)`), facing the same way. Row 0 is placed when its footprint fits. A later row is placed only when its own front space fits too.
  - One facing per candidate, north or east (C2). A square unit has only the north facing. Two slot orders per facing: "wall-first" (rows in order, nearest first within a row) and "nearest" (nearest first overall). Ties fall back to fill order. Candidates are deduped on facing and positions.
  - Without an anchor, "nearest" means nearest the first grid slot's centre. With `enclosures`, the composer passes the equipment cabinet's centre as the anchor and forces the cabinet's quarter-turn (DP2).
- **Scoring.**
  - Utilisation and compliance are `scoreLayout`'s (`scoring.ts`, unchanged).
  - Accessibility is the front working space: `ratio = min(1, minᵢ frontClearDepthM(i) / wallUnitWorkingSpaceM(V))`, passed to `scoreLayout` as `ratio × IEEE_484.AISLE_WIDTH`, so the score is `min(1, ratio)` (0 when the ratio is 0).
  - `wallAdjacency` is the share of units whose rear coordinate (y for north, x for east) is ≤ `ENCLOSED_REAR_GAP_M` + 1 mm, rounded to 3 dp.
  - `proximity` is `1 − (mean unit-centre distance to the anchor) ÷ room diagonal`, clamped to [0, 1] and rounded to 3 dp. It is computed only when an anchor is given.
  - `ENCLOSED_SCORE_WEIGHTS = { WALL_ADJACENCY: 0.15, PROXIMITY: 0.15 }`. `enclosedScores` computes `composite = round3((1 − wW − wP) × base.composite + wW × wallAdjacency + wP × proximity)`, where `wW = 0.15` and `wP = 0.15` when a proximity term is present, else 0. Present terms are added to `scores`; absent ones are omitted, never null. Undeclared responses carry neither key.
- **The composers keep rack-1 on its own rule.**
  - `optimizeEnclosureLayout` places the cabinet alone with `batteryUnits: undefined`, through `optimizeLayout` or `optimizeWallMountLayout`, so the cabinet is never enclosed (owner rule 3). With the declaration, the enclosures come from `optimizeEnclosedLayout` with the cabinet's centre as anchor and its quarter-turn forced. The composite adds wall adjacency and proximity.
  - `optimizeWallMountLayout` keeps the wall cabinet on the wall rule. Units 1..k come from `optimizeLayout`, which dispatches a declared body to the enclosed placer, and they validate under the enclosed rule facing the wall cabinet's way. The composite adds wall adjacency only (no anchor, no proximity), and only when k > 0.
- **Obstacles constrain footprints only.** `avoidObstacles` removes slots whose footprint meets a room obstacle. The front working space is not tested against obstacles: `frontClearDepthM` considers other units and the opposite wall only.
- **The slot cap.** `ENCLOSED_SLOT_CAP = 4 × MAX_DESIGN_BATTERY_COUNT` (8000) bounds the slot grid for tiny-footprint bodies.

## What the studio will declare (ENCLCLEARUI)

Today no `src/` path sends `batteryUnits`. The only references are the spatial engine modules and their tests, so this ADR changes nothing a studio user sees. ENCLCLEARUI will:

- declare cabinet mode (Library and Custom sizes, with the CHG-1 charger cabinet in the same run), ENCLUI enclosures, EBATT-606 floor overflow sent as `enclosures`, and wall-profile units 1..k;
- never declare rack mode, "Separate open racks" or DC;
- add the C3 unit flag and the front-only room-plan hatch.

## Judgements for owner review

| Item | Value | Where | Why |
|------|-------|-------|-----|
| `ENCLOSED_REAR_GAP_M` | 0.10 m | `enclosed-rules.ts` | C5: no catalogue carries a manufacturer figure. A placement figure only; the rule does not check the rear |
| Row end gap | `WALL_CABINET_SIDE_CLEARANCE_M` 0.10 m (reused) | `enclosed-placement.ts` | Door swing at the row ends, the EBATT-614 judgement. Placement only, never validated |
| `ENCLOSED_SCORE_WEIGHTS` | wall adjacency 0.15, proximity 0.15 | `enclosed-scoring.ts` | C4. The sector-preset terms share the remaining weight |
| `ENCLOSED_SLOT_CAP` | 4 × `MAX_DESIGN_BATTERY_COUNT` (8000) | `enclosed-placement.ts` | The schema sets no minimum footprint |
| Custom cabinet sizes and the CHG-1 charger cabinet are enclosed | — | ENCLCLEARUI sends | Plan Revision 5 assumptions |

Also for review:

- The 0.762 m minimum width (NEC 110.26(A)(2)) and the NEC 110.26(A)(1)(a) side/rear exemption are the owner's citations, not checked against the standard's text.
- Doors are not modelled (A1; see Known limits).
- The front depth rides on the NEC 480 voltage bands, which are under review in ebatt-ai/ebatt#1589 (A1; see Known limits).

## Consequences

- Declared plain bodies return at most 4 candidates (2 facings × 2 slot orders, deduped). Declared `enclosures` bodies return at most 2 (one forced facing × 2 orders). Today's undeclared engine returns up to 6.
- No catalogue rear-clearance column exists. Adding one needs a D1 migration and the owner's approval.
- Room obstacles are kept out of unit footprints, not out of front working spaces, as for open racks today.

### Known limits (amendment A1, binding)

1. **Doors are not modelled.** `roomDimensionsSchema` accepts `room.doors` (default `[]`), but every placer builds its working room with `doors: []`. The four sites are `layout-optimizer.ts:43`, `enclosure-layout.ts:86`, `wall-mount-layout.ts:37` and `enclosed-placement.ts:39`. No studio body sends doors today. Once doors are sent, back-to-wall enclosed rows (rear 0.10 m off the wall) could stand across a door opening. Any client that sends `room.doors` with the declaration first needs door openings, swing and egress (NEC 110.26(C)) modelled as both footprint and front-zone exclusions.
2. **The front depth reuses `wallUnitWorkingSpaceM(V)`** = max(IEEE 484 0.914 m, `getNec480WorkingSpace(V)`). Its NEC voltage bands are under owner/domain review (ebatt-ai/ebatt#1589). If they change, this rule's depth follows with no code change here.

## Alternatives rejected

- **Editing the four open-rack placers.** That would put every undeclared output at risk. A separate placer behind one dispatch keeps the goldens byte-identical.
- **Inferring "enclosed" on the server** from footprint or mode. The server cannot tell an enclosed cabinet from an open rack of the same size, so the client must declare it.
- **An `"open"` value.** Absent already means today's rule. A second encoding of the same rule would be ambiguous, so `{ kind: "open" }` is a 400.
- **Extending the rule to the equipment cabinet or to DC enclosures.** Owner rule 3 keeps both on today's rules.
- **A rear-gap wire field (C5(b)).** No catalogue figure exists to send. The 0.10 m judgement stays server-side until a catalogue column is approved.
