# ADR-014 — Charger Envelope Scene Seam (`SceneData.chargerEnvelope`, not `SceneData.dcSystem`)

**Status:** Accepted
**Date:** 2026-08-14
**Decision-makers:** Vanya (owner), EBATT-405 pipeline (planner / builder / reviewer)
**Companion documents:**

- [PRD — Design Studio component library](../docs/prds/EBATT-DS-COMPONENTS-PRD-2026-08-14.md) §3 P0
- [Sprint 2 implementation plan](../docs/plans/EBATT-405-Sprint2-implementation-plan.md) §A1, §B
- [As-built status](../docs/architecture-status/EBATT-405.md)

> Numbered 014 because ADR-013 is taken (`ADR-013-floating-ui-react-popover.md`). The
> EBATT-405 Sprint 2 plan proposed "ADR-013-charger-envelope-scene-seam"; that slug would
> have collided. Both ADR series already contain duplicate numbers (two ADR-012s), so
> check `ls adr/` before assigning, not the last number you remember.

---

## Context

EBATT-405 made the Design Studio's cabinet-mode charger unit (CHG-1) render at real
Eltek/Eaton catalog enclosure dimensions when a project has an accepted DC system.
Before it, CHG-1 was a byte-identical clone of the selected battery cabinet — tinted,
badged, and filled with batteries.

`SceneData` already had a `dcSystem` field carrying exactly the vendor data the new
feature needed (enclosure dims, vendor description, landed cost, provenance), populated
by the separate **DC mode** render path (`dc-scene-bridge.ts`, EBATT-306). Reusing it
was the spec's explicit prescription: spec §1.4 claimed that populating
`SceneData.dcSystem` "yields the BOM line with NO bom-generator changes".

That claim is false, and the way it is false is destructive.

`bom-generator.ts` branches on `scene.dcSystem` as an **early return**:

```ts
const dc = scene.dcSystem;
if (dc) {
  // ... emits one dc-system line + one line per enclosure ...
  return { lineItems, totalCabinets: scene.cabinets.length, totalBatteries: 0, ... };
}
```

Its own comment says it "reads only the summary, never cabinet data, keeping the
cabinet/rack paths below byte-identical". That is correct and desirable for a DC-mode
scene, where there are no user cabinets. On a **cabinet-mode** scene it would have
deleted every battery, cabinet and shelf line item and reported `totalBatteries: 0` —
silently gutting a user-facing, CSV-exportable procurement deliverable.

Two further mismatches made reuse untenable even setting the early return aside:

1. `DcSystemSceneSummary` requires non-null `estimatedLandedCost`, `landedCostCurrency`,
   `typicalHeatLoadW` and `priceIndicative`. The charger envelope's cost fields are
   genuinely nullable — the resolver reads them from a JSON column of unknown shape.
   `bom-generator.ts` calls `dc.estimatedLandedCost.toLocaleString(...)` unguarded, so a
   null would have thrown at render.
2. `dcSystem` semantically asserts "this scene **is** a DC system". A cabinet-mode scene
   with a charger is not one: the batteries come from the user's own cabinet selection.

## Decision

Add a **distinct, narrower field** — `SceneData.chargerEnvelope`, typed
`ChargerEnvelopeSceneSummary | null` and declared in `spatial-bridge.ts` — written only
by `applyChargerEnvelope`. Leave `SceneData.dcSystem` and its early return completely
untouched.

Emit the `dc-charger` BOM line **additively at the end of the cabinet path**, gated on
`scene.chargerEnvelope != null && chargerCabinets.length > 0`.

Consequences of the gate wording are load-bearing and were arrived at through two review
rejections:

- Gate on a **placed** enclosure, not the summary alone, so quantity always equals what
  the scene contains.
- The charger-exclusion predicate is
  `scene.chargerEnvelope != null && isChargerCabinet(c) && c.batteryCount === 0`, **not**
  `cabinetRole === "charger"`. `applyChargerRole` tags slot 0 whenever the toggle is on,
  including on the fallback path where no envelope exists and slot 0 is still a
  battery-filled clone. A role-only predicate under-ordered one cabinet and three shelves
  on that path. The `batteryCount === 0` conjunct additionally makes any future path that
  leaves batteries in slot 0 fail **safe** (counts the slot, never under-orders).

## Alternatives considered

**Reuse `SceneData.dcSystem`** (the spec's prescription). Rejected: destroys the cabinet
BOM via the early return, cannot represent nullable costs, and misstates what the scene is.

**Make the early return conditional** (e.g. `if (dc && scene.cabinets.length === 0)`).
Rejected: changes behaviour of the shipped DC-mode path to serve cabinet mode, putting an
existing, tested, deployed feature at risk to avoid adding one optional field.

**Put the charger in the existing enclosure list.** Rejected: the DC branch's enclosure
lines are derived from a catalog system that also owns the battery enclosures; the cabinet
path's batteries are the user's own and are already itemised.

## Consequences

### Positive

- The cabinet BOM is untouched on every path; the byte-identity regression pin at
  `bom-generator.test.ts:320` passes unmodified.
- Fallback (no accepted DC system) is byte-identical to pre-EBATT-405, satisfying the
  PRD's scope fence, and is guaranteed by construction: every new expression collapses to
  the old one when no cabinet carries a charger enclosure.
- DC mode and cabinet mode stay independently evolvable.

### Negative

- Two fields now carry vendor enclosure data (`dcSystem`, `chargerEnvelope`) with
  overlapping shape. A reader must know which path populated the scene.
- `bom-generator.ts` grew to 367 lines, over the 300-line quality gate. Extracting
  `src/lib/3d/bom-lines.ts` is the tracked follow-up.

### Neutral

- `ChargerEnvelopeSceneSummary` carries `reviewStatus` and `dataVintage` verbatim and sets
  `priceIndicative: true`. Catalog data is never labelled as verified, and the landed cost
  is explicitly attributed to the **whole system**, never to the enclosure alone — the
  figure comes from `system.totalPrice × conversion × deliveryCostFactor`
  (`dc-system/engine.ts:161`) over a catalog row that includes battery enclosures.

## References

- `src/lib/3d/bom-generator.ts` — the `if (dc)` early return, and the additive cabinet-path line
- `src/lib/3d/spatial-bridge.ts` — `ChargerEnvelopeSceneSummary`, `SceneData.chargerEnvelope`
- `src/app/room-layout-3d/sector-wiring.ts` — `applyChargerEnvelope`
- `src/lib/3d/representative-cabinet.ts` — why `cabinets[0]` is not the battery cabinet
- Issue #689 — the snapshot records no `cheapest`/`smallest` choice
- Issue #690 — wiring the §8.A probe into the runtime gate
