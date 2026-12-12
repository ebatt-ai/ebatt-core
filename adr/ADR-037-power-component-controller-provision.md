# ADR-037: System Controllers Are a Catalogue Class; a Shelf's `controller_provision` Is Read-Side Only and Drives the Auto Pick and One Controller BOM Line

| Field | Value |
|---|---|
| **Status** | **Accepted** (as built, EBATT-603, 2026-10-05) |
| **Date** | 2026-10-05 |
| **Domain** | Architecture / Component catalogue / Equipment mode (Design Studio) |
| **Decision-makers** | Spec author and planner (EBATT-603); implemented through the iwo-dbos pipeline in 5 sprints. Owner approved the catalogue/schema change in chat (Vanya, 2026-10-05: "Yes, go ahead with the Smartpack S catalogue/schema change."). The tie-break and the one-controller-per-system rule are recorded in the spec as judgements the operator may override |
| **Companion documents** | `docs/agent-comms/EBATT-603/SPEC.md` (§2.2, §2.4, §4), `docs/plans/EBATT-603-implementation-plan.md`, `migrations/0083_power-controllers.sql` |

## Context

Before EBATT-603 the `power_components` catalogue (`0079`/`0080`) had no system-controller class, and no column said whether a shelf includes a controller. Two defects followed:

- A derived equipment design on the Flatpack S 1U/6R shelf (241122.901, "external controller") never showed a controller in its BOM. EBATT-601 papered over this with `SYSTEM_CONTROLLER_ADVISORY`, shown for every design.
- The Auto sub-rack pick ranked shelves by "most module slots" alone, so for the demo inputs it chose the 6R shelf (needs an external controller) over the C+5R shelf (241122.900, has a controller slot).

Constraints: `migrations/` is a frozen path (the deploy gate parks and the operator approves); the engine (`src/lib/calculations/server/**`) must not change; no runtime code may infer controller facts from a component's free-text `name`.

## Decision

1. **A `controller` catalogue class.** `"controller"` joins `COMPONENT_TYPES`. Controllers are catalogue rows only. They are never RU-placed in the elevation. Migration `0083` inserts three global Eltek rows (`eltek-smartpack-s` 242100.410, `eltek-smartpack-s-panelmount` 242100.415, `eltek-smartpack2-touch` 242100.510), `review_status = 'unreviewed'`.
2. **A read-side `controller_provision` column.** `power_components.controller_provision TEXT`, nullable, no CHECK constraint (the `0063`/`0079` house pattern). Values are `integrated | slot | external` (`CONTROLLER_PROVISIONS`). `rowToComponentInput` narrows it on read, omits it when NULL, and drops a row carrying an unknown value through the existing `mapRows` log path. It is not in the 30-column CSV contract, so no writer sets or clears it. `0083` sets it on all 7 seeded shelves from cited vendor evidence; NULL stays the value for every non-shelf row and for any shelf whose provision is not evidenced.
3. **Auto tie-break.** `compatibleSubracks` sorts by fewest shelves for the derived module count, then `provisionRank` (`integrated`/`slot` before `external`/unknown), then most module slots, then lowest `u_height`, then id byte order. `derivedModuleCount` mirrors `resolveDerivedDemand`; a parity test (T11) pins the two together.
4. **One controller line per system.** `controllerFor` maps `slot` to Smartpack S and `external` to Smartpack S Panel Mount through `PROVISION_CONTROLLER_IDS`, keyed by provision alone. The scene summary carries `controller?`. `controllerBomLine` emits exactly one line with quantity 1 for `slot`/`external`. For `integrated` there is no line and `BomPanel` shows "Controller: included in <shelf>". `SYSTEM_CONTROLLER_ADVISORY` (constant byte-identical to EBATT-601) renders only when the design has modules and the provision is unknown.

We will not read `name` to decide anything about controllers. The controller goes into the equipment bridge lookup set only, never into the POST body. The engine is untouched.

## Consequences

- **Positive:** A derived design on a known shelf shows its controller (or a note that it is included), and the demo Auto pick moves to the shelf that brings its own controller. The advisory no longer claims uncertainty where the catalogue knows the answer. No engine, API route or `schema/definitions.json` change; `GET /api/v1/components` rows simply gain an optional field.
- **Negative:**
  - `PROVISION_CONTROLLER_IDS` is keyed by provision alone. That is correct only because every `slot`/`external` shelf in `0083` is Flatpack S. A `slot`/`external` shelf of another series must change that constant before it is seeded, or it will be given the wrong controller.
  - Controller rows have NULL weight (no source gives one), so the BOM line has `weightKg: null`. This is a data gap, not a zero.
  - The Auto pick change altered existing probes' assumptions. Legs 1610 (RA-593c) and 1640 (RA-601a/d) were pinned to the 6R shelf, and EBATT-602's leg 1650 (`verify-eq3d-rack-depth.ts`) had to be pinned too after Sprint 3's reviewer caught it (see Changelog fragment). Any future probe that relies on the Auto pick for the demo inputs will see the C+5R shelf.
  - `heat_load_w` equals the published power consumption (judgement: a controller dissipates what it draws).
  - The one-controller-per-system rule is a judgement (one Smartpack S supervises every rectifier of the system). A design that spans several shelves still gets one line.
- **Neutral / open:** The three controller rows are `unreviewed`. Smartpack2 Touch (242100.510) is catalogued but no provision maps to it, so it is never auto-added. Cost/price for controllers is not modelled. Weight stays NULL until a source is found.

## Alternatives Considered

- **Infer provision from the shelf `name`** ("controller slot", "external controller"). Rejected: free-text names are not a contract, and test T25 pins that a shelf named "Smartpack S" with an unknown provision yields no summary and keeps the advisory.
- **A CHECK constraint on `controller_provision`.** Rejected: contradicts the `0063`/`0079` pattern of narrowing on read, and a CHECK change needs a table rebuild in SQLite.
- **Place the controller as an RU slot in the elevation.** Rejected: a slot controller occupies a position inside the shelf's envelope and an external one has no modelled mounting, so placement would assert geometry the catalogue does not carry.
- **One controller line per shelf.** Rejected: a Smartpack S supervises every rectifier of the system.
- **Keep the advisory for every design.** Rejected: it asserts uncertainty the catalogue has resolved (Claim ↔ Effect Parity). It is now shown only where the provision is unknown.

## References

- Spec: `docs/agent-comms/EBATT-603/SPEC.md` (authored as `ebatt-specs/v2-schema-first/EBATT-603.md`)
- Plan: `docs/plans/EBATT-603-implementation-plan.md`
- Migration: `migrations/0083_power-controllers.sql`
- Code: `src/lib/components/types.ts`, `src/app/room-layout-3d/equipment-mode.ts`, `src/lib/3d/equipment-scene-bridge.ts`, `src/lib/3d/bom-lines.ts`, `src/components/3d/BomPanel.tsx`
- Runtime Acceptance: `scripts/verify-dsc-controller.ts`, leg `.github/ra-legs/1660-dsc-controller.sh` (RA-603a-d)
- PRs: #1458, #1460, #1462, #1464, #1467
- Related ADRs: ADR-034 (canonical design model; scene and BOM are projections)
