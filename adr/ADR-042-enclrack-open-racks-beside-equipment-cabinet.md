# ADR-042: Separate open-frame battery racks beside the equipment cabinet, sized by the unmetered racks engine ahead of one metered placement

- **Status:** Accepted
- **Date:** 2026-10-07
- **Spec:** EBATT-626 — third "Battery enclosure" choice, "Separate open racks", in equipment mode (ENCLRACK); six sprints, PRs #1570, #1572, #1574, #1577, #1580, #1584
- **Deciders:** spec-author (DP-R1..DP-R6), operator (accepted DP-R1..DP-R6 as written at the authoring gate, added amendment A1)

## Context

Equipment mode's "Include batteries" offered two enclosure choices: in the equipment cabinet (EBATT-606) and separate enclosed cabinets (EBATT-624). Open-frame battery racks existed only in rack mode (EBATT-301/386). The spec asks for open racks beside the equipment cabinet while keeping ENCLSRV's rule of ONE metered `spatial` request per Generate (plan rule D4). Three constraints shaped the design:

- `POST /api/v1/racks/optimize` is anonymous and unmetered (EBATT-386); `equipment-racks/optimize` and `spatial/optimize` are metered.
- The rack count K is only known after the sizing request, so a typed count with a minimum (ENCLUI DP5, "raise, never lower") cannot be shown in the form.
- Saved projects must keep their bytes: an absent key must keep its meaning.

## Decision

We add a third choice, `batteryEnclosure: "racks"`, persisted as `studioSelection.equipment.batteriesInCabinet.separateRacks: true`. The key is optional, never stored as `false`, and exclusive with `separateEnclosures` through a schema refine. There is no D1 migration.

Generate runs `racks/optimize` (unmetered), then `equipment-racks/optimize` (metered), then `spatial/optimize` (metered), so "no feasible rack configuration" and "rack family not in the catalogue" stop the run before any metered POST (DP-R4). The placed configuration is the top-ranked one after the family filter, and K is the engine's `racksNeeded` (DP-R2, DP-R3). The rack family and seismic zone reuse the top-level `rackFrameId` / `seismicRequirement` fields (DP-R1). `RackModeSection` is exported and passed into `BatteryEnclosureSection` as a prop, not extracted (DP-R5).

We do not add a typed rack count or a Configuration select in equipment mode. The boundary is: sizing is unmetered and client-ordered first; placement is one metered request; everything else is a pure projection.

Sprint 6 (amendment A1) adds labels only: in an equipment scene Plan view tags enclosed battery cabinets `BC-k` and open racks `BR-k` (pure `planUnitTags`, `src/lib/3d/unit-tags.ts`), and leaves the equipment cabinet to its "EQ-1" badge. Scenes without an equipment rack keep raw `rackId` labels.

## Consequences

- **Positive:** no feasible rack config spends zero metered uses; saved projects are byte-identical when the key is absent; one metered `spatial` request per Generate is preserved; no extraction sprint for `RackModeSection`.
- **Negative:** choosing a rack family in equipment mode also changes Open-rack mode's selection (DP-R1, intended, to be merged by UNIFIED). The user cannot choose rack count or Configuration; they steer with family and seismic zone only. Equipment Generate now makes an extra network call before the metered ones.
- **Neutral / open:** Sprint 5 residual R18 — two battery-weight inputs render while "Separate open racks" is chosen — is deferred to UNIFIED. Raw `rack-N` still appears outside Plan view in equipment scenes (`scene-to-room-plan.ts:35` room-plan drawing; 3D object names). Placement policy for enclosed cabinets stays tracked in #1567.
- **Known visual defect (advisory):** in the Sprint 6 Plan capture the `BR-1` tag is not legible on the open rack (see Spec references). The unit tests assert label strings only.

## Alternatives Considered

- **Typed rack count applied after sizing.** Rejected: more surface, and its minimum is unknowable until the sizing request has run.
- **Configuration select in equipment mode.** Rejected: rack mode's select re-places with a second metered `spatial` use, which breaks D4.
- **Extract `RackModeSection` to its own module (as ENCLUI did for the cabinet control).** Rejected: costs one more sprint and changes no behaviour; passing it as a prop follows the `CabinetModeControl.tsx` cycle-rule precedent.
- **Request order spatial-first.** Rejected: an infeasible rack config would already have spent a metered `spatial` use.

## References

- Spec: `docs/agent-comms/EBATT-626/SPEC.md` (§2 DP-R1..DP-R6, §6, amendment A1)
- Plan: `docs/plans/EBATT-626-implementation-plan.md`
- Sprint 6 review: `docs/reviews/EBATT-626-sprint6-review-20261007T131401Z.md`
- Sprint 6 test report and captures: `docs/test-reports/EBATT-626-sprint6-test-20261007T141100Z.md`, `docs/test-reports/EBATT-626-sprint6-captures/`
- Related ADRs: ADR-039 (batteries in the equipment cabinet), ADR-034 (canonical design model)
- Probe: `scripts/verify-ebatt-626-enclrack.ts`, leg `.github/ra-legs/1840-ebatt-626-enclrack.sh`
