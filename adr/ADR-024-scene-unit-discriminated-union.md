# ADR-024: `PositionedUnit` — Discriminated Union on `kind` for Scene Units (incl. the EBATT-405 Charger-Envelope Shape)

| Field | Value |
|---|---|
| **Status** | Accepted — 2026-10-02, landed by EBATT-565 Sprint 6 (DSC-P3-S1). Proposed 2026-10-02 (rev 2) |
| **Date** | 2026-09-07 (stub) · 2026-10-02 (completed) |
| **Domain** | Architecture / 3D scene model |
| **Decision-makers** | Vanya (owner, D4 2026-09-07); DSC review 2026-10-02 |
| **Companion documents** | [PRD v2 §4.3](../docs/prds/EBATT-DS-COMPONENTS-PRD-v2-2026-09-07.md), [program plan §2.3](../docs/plans/DS-COMPONENTS-program-plan-2026-09-07.md), [ADR-014](ADR-014-charger-envelope-scene-seam.md), [ADR-034](ADR-034-canonical-design-model.md), [ADR-035](ADR-035-deterministic-3d-scene-verification.md) |

## Context

`PositionedCabinet` (`src/lib/3d/spatial-bridge.ts` L120–139 on `d5327f62`) is one interface with two optional discriminating fields, `cabinetRole?: "charger" | "battery"` (L136) and `rack?: RackUnitSceneData` (L138). Four producers write it:
- `bridgeCandidateToScene` (L187), also called server-side by `src/lib/mechanical/room-handshake.ts:113` for the public `POST /api/v1/mechanical/optimize` response;
- `bridgeRackCandidateToScene`;
- `bridgeDcCandidateToScene`, which sets `cabinetRole` from the enclosure role at L161;
- `applyChargerRole` (`sector-wiring.ts` L126–131).

Consumers dispatch on presence. `SpatialCabinet.tsx:69` uses `if (cabinet.rack)`; L78 uses `cabinetRole ?? "battery"`; `isChargerCabinet` reads `cabinetRole` (`representative-cabinet.ts:9`). A fourth unit type (P4 equipment rack) would add a third optional and another implicit invariant.

Removing the two optional fields and running `tsc --noEmit` on `d5327f62` gives the real consumer set: 100 errors in 9 production files and 13 test files. Applying the final union below instead gives 45 errors in 7 production files and 14 test files.

## Decision

1. **Final shape.**
   ```ts
   interface UnitBase { position; rotation; data: BatterySystemData; isCompliant; violations; rackId; batteryCount }
   export type PositionedUnit =
     | (UnitBase & { kind: "cabinet";        rack?: never })
     | (UnitBase & { kind: "chargerCabinet"; rack?: never })
     | (UnitBase & { kind: "openRack";       rack: RackUnitSceneData })
     | (UnitBase & { kind: "dcEnclosure";    role: "charger" | "battery"; rack?: never });
   export type PositionedCabinet = PositionedUnit;
   export type UnitKind = PositionedUnit["kind"];
   export function unitKind(u: PositionedUnit): UnitKind { return u.kind; }
   ```
   - Shipped in `src/lib/3d/scene-types.ts`. `spatial-bridge.ts` re-exports the pre-existing scene type names, including `PositionedCabinet`. `PositionedUnit`, `UnitKind` and `unitKind` are imported from `scene-types.ts` directly.
   - `unitKind(u)` is kept as the identity so the Sprint-3 consumers need no Sprint-6 edit. DSC-P4 may inline it to `u.kind` when it touches those consumers.
   - `rack` stays the open-rack payload, so it is not an alias.
   - `rack?: never` on the other variants keeps `unit.rack` readable on the union, which means `bom-generator.ts`, `project-rack.ts` and `BomPanel.tsx` compile unchanged.
   - `cabinetRole` is retired in favour of `kind` plus the DC `role`. "Is a charger" becomes one helper: `kind === "chargerCabinet"`, or `kind === "dcEnclosure" && role === "charger"`.
2. **Scene-level summaries stay where ADR-014 put them.** `rackConfig`, `dcSystem` and `chargerEnvelope` remain on `SceneData`. The envelope does **not** move onto the unit (rev-1 PRD sketch withdrawn): that would be a behaviour change with no consumer benefit. A scene-level `mode` discriminant is deferred to the design-model phase (ADR-034).
3. **Sequencing keeps every sprint green** (plan §2.3, six sprints under the `dsc-p3` 8-file trial):
   1. goldens, then a pure move to `scene-types.ts`;
   2. producers write `kind`/`role`, plus a transitional `unitKind(u)`;
   3. consumers switch to `switch (unitKind(u))` with `assertNever`;
   4. and 5. test fixtures migrate, assertions 1:1;
   6. `kind` becomes required and `cabinetRole` is deleted.
4. **Golden gate over projections, not only the scene.** One committed `src/lib/3d/__tests__/fixtures/scene-goldens.json` holds `{scene, bom, drawingModel}` for **five** fixed inputs: `cabinet-charger-envelope`, `cabinet-charger-clone` (the ADR-014 no-envelope fallback), `rack`, `dc` and `mechanical-handshake`.
   - The file is canonical sorted-key JSON (`canonicalJson`), so the byte compare is stable.
   - It is regenerated only with `UPDATE_SCENE_GOLDENS=1 npx vitest run src/lib/3d/__tests__/scene-golden.test.ts`. CI never sets that variable.
   - `bom` and `drawingModel` stay byte-identical through all six sprints.
   - `scene` changes exactly twice, and both diffs are declared and mechanically checked: `+kind`/`+role` in S2, `−cabinetRole` in S6.
5. **Persistence (D4): no decoder.** `ProjectContext.cabinetPlacements` is `z.array(z.unknown())` (`src/lib/project-context/schemas.ts:247`), and it is written only from `chosenCandidate.positions` (`useLayoutGeneration.ts` L402/684/964/1180). Those are optimizer positions, not `SceneData`. No `SceneData` is stored in D1, KV or R2. A `git grep` for `localStorage|sessionStorage|JSON.parse` near `scene` in `src/` finds only an overlay-toggle preference (`src/components/3d/BatterySceneCanvas.tsx:99`) and a test. Nothing reads a scene unit back from browser storage, so there is no decoder and no schema-version bump.
6. **Public response.** `profiles[].sceneData.cabinets[*]` from `POST /api/v1/mechanical/optimize` gains `kind: "cabinet"` in S2 (additive). Those units never carried `cabinetRole`: only the client-side DC bridge and `applyChargerRole` wrote it. So the S6 removal does not show up on the wire for that path. The RA-565e S6 raw-text check pins this. The only in-repo reader is the studio itself.

## Alternatives considered

- **Fourth bolt-on optional field** (`equipment?`). Rejected (D4): it repeats the ADR-014 early-return hazard.
- **Keep `cabinetRole` as a deprecated alias indefinitely.** Cheapest, since nothing breaks. Rejected: two sources of truth for charger-ness, and the alias would never be removed.
- **Derived discriminant only** (`unitKind()` computed from optionals, no stored `kind`). Rejected: it centralises the invariant without enforcing it in the type. It is kept only as the S2–S5 transition aid.
- **Class hierarchy / per-kind components.** Rejected: BOM, drawings and clearances need one shape.

## Consequences

- **Positive:**
  - A missed consumer is a compile error. This extends the `CATEGORY_LABELS` / drawings-role tripwire to the scene.
  - P4's equipment rack is one variant plus one case per switch.
  - The `kind` values are the container classes of the ADR-034 design model.
- **Negative:**
  - Six sprints, two of them test-only. Rev-1 planned five; its "any residual site" hid 14 test files.
  - P4-S1 must ship a placeholder `equipmentRack` case in the sprint that adds the variant.
- **Risks:**
  - `tests_weakened` on the two fixture sprints. Mitigation: 1:1 assertion rewrites, so assertion lines per file never fall.
  - Hidden string-keyed reads in `e2e/`. `tsc` covers `**/*.ts`, including `e2e/` and `scripts/`, so the risk is low.

## As built (EBATT-565, Sprints 1–6)

- **Consumers** read the discriminant through `unitKind(u)`:
  - `isChargerCabinet` (`src/lib/3d/representative-cabinet.ts`) and the `SpatialCabinet` open-rack dispatch (`src/components/3d/canvas/SpatialCabinet.tsx`) `switch` on it, with an `assertNever` default;
  - the `sceneToRoomPlan` role (`src/lib/3d/scene-to-room-plan.ts`) delegates to `isChargerCabinet`;
  - the `applyChargerEnvelope` guard (`src/app/room-layout-3d/sector-wiring.ts`) compares `unitKind(scene.cabinets[0])` with `"chargerCabinet"`.
- **Producers** write `kind` (and `role` on DC units):
  - `bridgeCandidateToScene`, `bridgeRackCandidateToScene`, `bridgeDcCandidateToScene`;
  - `applyChargerRole`, which narrows on `cab.kind === "cabinet"`;
  - `src/lib/mechanical/room-handshake.ts`, which inherits `kind` from `bridgeCandidateToScene`.
- **Exhaustiveness helper:** `src/lib/3d/assert-never.ts`.
- **Runtime guard:** untyped or legacy data that bypasses the union (no `kind`, e.g. a bare `cabinetRole`) now throws through `assertNever` instead of rendering as a cabinet. Test D7 in `src/components/3d/__tests__/spatial-cabinet-dispatch.test.tsx` pins this. No producer emits such a unit, and no `SceneData` is persisted (Decision §5).
- **Test migration:** 18 test files moved to `kind`, with assertions rewritten 1:1. Of these, 14 were found by `tsc`, and 4 build fixtures through `as unknown as` casts, which `tsc` cannot see.
- **Golden diffs:** `scene` changed exactly twice, as declared: `+kind`/`+role` in S2, and the 4 `−"cabinetRole"` lines in S6. `bom` and `drawingModel` stayed byte-identical.
- **§8.A probe:** `scripts/verify-dsc-p3-scene-goldens.ts`, registered as CI leg `.github/ra-legs/1360-dsc-p3-scene-goldens.sh`, legs RA-565a–f. RA-565f asserts that no golden unit, and nothing in the committed golden file, carries `cabinetRole`.

## Evidence

- `tsc` probes, 2026-10-02:
  - legacy fields removed: 100 errors;
  - final union: 45 errors;
  - raw output kept with the DSC review: `dsc-review-2026-10/research/tsc-*.txt`.
- The two remaining environment-only errors (`pdf-lib` not installed locally, and `.open-next/worker.js` not built) are unrelated.
