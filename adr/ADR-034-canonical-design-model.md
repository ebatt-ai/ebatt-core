# ADR-034: One Canonical Design Model; Scene, BOM, Schedules, SLD, Drawings and Exports Are Pure Projections

| Field | Value |
|---|---|
| **Status** | **Accepted** (owner, 2026-10-02) — as the direction. Each phase it implies (`dsc-pm`, `dsc-px`) still passes its own authoring gate. |
| **Date** | 2026-10-02 |
| **Domain** | Architecture / Design Studio |
| **Decision-makers** | Vanya (owner); DSC 3D-configurator review 2026-10-02 |
| **Companion documents** | [ADR-024](ADR-024-scene-unit-discriminated-union.md), [ADR-035](ADR-035-deterministic-3d-scene-verification.md), [ADR-0004 (renderer-agnostic drawing model)](../docs/adrs/ADR-0004-drawing-engine-renderer-agnostic-model.md), [program plan §6](../docs/plans/DS-COMPONENTS-program-plan-2026-09-07.md), PRD v2 §0.4 |

## Context

The goal is an engineering-grade configurator for DC, AC and hybrid standby power: batteries, rectifiers/chargers, inverters, DC distribution, racks, cabinets, rooms, cable routes, drawings, schedules and BOMs.

**How it works today.** The Design Studio's state of record is effectively `SceneData`, a 3D render payload. Every other output reads it:
- the BOM (`bom-generator.ts`);
- the drawing model (`scene-to-room-plan.ts`, `project-rack.ts`);
- DXF and PDF;
- the RFQ, planned in P6.

**What the scene cannot express.**
- **Connectivity.** No terminal, bus, conductor or protective device.
- **Hierarchy.** There is no site → room → row → rack → slot containment.
- **Mixed systems.** It cannot hold more than one system per room except by convention. ADR-014's mutually exclusive summaries are the symptom.

AC/hybrid, inverters, DC distribution, cable schedules, SLDs and IFC all need connectivity and containment.

**What the 2026 benchmarks do.** Hypar Elements, Tacton, Configit, Epicor CPQ and Onshape all derive 3D, drawings and BOM from one rules/parametric model. CIM/CGMES and IFC 4.3 both model connectivity through ports, terminals and connectivity nodes. Evidence: `dsc-review-2026-10/research/B3-domain-ux.md` §0, §2.7.

## Decision

1. **Introduce a typed, versioned design model as the single source of truth** (shape is conceptual; the `dsc-pm` spec fixes it):
   ```
   Project → Site → Room(polygon mm, clearance zones)
     Containers: cabinet | chargerCabinet | openRack | dcEnclosure | equipmentRack  (= ADR-024 `kind` values)
     Instances: { id, catalogueRef(power_components | dc_systems | batteries | cabinets), placement{container, slot/U, face, xyz mm, rot}, params }
     Ports/Terminals: { instanceId, system DC|AC, polarity/phase, ratings }
     ConnectivityNodes (busbars/junctions — derived where possible) · Conductors { from, to, route, CSA, length(derived) }
     Overrides: an ordered command log (user drags/pins), replayable
   ```
2. **Every output is a pure, deterministic function of the model.** That covers:
   - the 3D scene (today's `SceneData`);
   - the BOM and equipment schedule;
   - the drawing model: floor plan, elevations, and an SLD laid out deterministically, for example ELK layered with a fixed seed;
   - DXF, PDF, glTF and IFC4;
   - an analysis export (SKM-style CSV / CIM).

   No view owns state. Each projection gets a golden fixture (ADR-035).
3. **Constraints stay deterministic.** Enumeration and scoring engines plus validators, as with `engine-rack-config` and `engine-ru-slotting`, generate and check the geometry. An LLM may only emit Zod-validated *intents* that those engines realise. This is Claim ↔ Effect Parity applied to layout.
4. **Vocabulary is borrowed, not invented.**
   - Electrical connectivity follows CIM/IFC: `Terminal`, `ConnectivityNode`, `IfcDistributionPort`.
   - Catalogue rack fields follow the CC0 NetBox `devicetype-library` names where semantics match.
   - IFC export classes are `IfcElectricFlowStorageDevice` (BATTERY/UPS), `IfcTransformer` (RECTIFIER/INVERTER), `IfcElectricDistributionBoard` and `IfcFurniture` (TECHNICALCABINET in IFC4.3).
5. **Incremental, not a rewrite.**
   - P3 makes the container taxonomy explicit.
   - P4 introduces the first real slot-addressed instances (RU slots).
   - `dsc-pm` adds the model module, ports/connectivity and SLD derivation, and re-points `SceneData` production at the model.
   - `dsc-px` adds IFC4.
   - `SceneData` remains the renderer's input throughout.

## Alternatives considered

- **Keep `SceneData` as the source of truth and add optionals.** Cheapest per phase. Rejected: connectivity and hierarchy cannot be added without turning a render payload into a data model, and every consumer would re-derive engineering facts from geometry.
- **ECS (e.g. pmndrs Koota) as the model.** Good for real-time simulation. Rejected: eBatt's model is a document (versioned, diffable, golden-testable). ECS is a runtime pattern, and Koota is 0.x.
- **Adopt a commercial CPQ/configurator model** (Tacton, Configit, Threekit). Rejected: proprietary, conflicts with the FOSS direction, and duplicates the deterministic engines eBatt already owns.
- **CRDT document (Yjs) as the model now.** Deferred: real-time co-editing is not a requirement. A command log keeps the door open, since Yjs/y-partyserver on Durable Objects can sit on top later.

## Consequences

- **Positive:**
  - AC/hybrid/inverter/distribution, SLD, cable schedules and IFC become projections, not features bolted onto the renderer.
  - Golden tests per projection make each output auditable and deterministic.
  - Exports carry stable identities, because GlobalIds are hashed from model paths.
- **Negative:**
  - One more layer, plus a migration of the studio's state of record (in `dsc-pm`).
  - Two phases (PM, PX), roughly 15 sprints, before IFC ships.
- **Risks:**
  - Model churn before the first consumer. Mitigation: `dsc-pm` ships the SLD projection in the same programme as the model.
  - Persisted project state needs a versioned decoder from the first release of the model.

## To complete before Accepted

- The concrete TypeScript/Zod schema and its D1 storage (one JSON document per project revision vs normalised tables).
- The override/command-log encoding (Immer patches are the leading candidate).
- The first two projections to re-point: SLD and BOM.
