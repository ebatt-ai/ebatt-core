# ADR-025: Equipment-Rack Renderer — Procedural `Block` Meshes and `Html` Badges; No GLB, No drei `Text`

| Field | Value |
|---|---|
| **Status** | Proposed — as-built values recorded below by EBATT-597 (2026-10-04); awaiting owner ratification to Accepted |
| **Date** | 2026-09-07 |
| **Domain** | Architecture / 3D rendering |
| **Decision-makers** | Vanya (owner, D3 2026-09-07); PRD v2 review session |
| **Companion documents** | [PRD v2 §4.4 mesh list](../docs/prds/EBATT-DS-COMPONENTS-PRD-v2-2026-09-07.md), [`OpenRack.tsx`](../src/components/3d/canvas/OpenRack.tsx) (precedent), [`material-presets.ts`](../src/lib/3d/material-presets.ts) |

## Context

The Worker bundle is ≈ 1.7 MB gzip; the `/design-studio` client chunks are capped by `guard:bundle` at 746,846 B gzip (51,200 B headroom, `scripts/bundle-budget.json`). *(Rev 2 correction: rev 1 said `components/3d` imports only `Html` from drei — it also imports `Text` (7 files, troika SDF labels), `Instances`, `Detailed`, `CameraControls`, `Line`, `Grid`.)* The open-rack renderer is eleven procedural `Block`s with `RACK_SCENE` constants and `MaterialFamily` presets. A 19″ rack is fully described by RU arithmetic (1 RU = 44.45 mm, 483 mm faceplates). The front elevation is the money shot for the first branded site's demo.

## Decision

Render `kind:"equipmentRack"` with the eleven-mesh procedural list in PRD v2 §4.4 (posts, plinth, top plate, front rails, per-slot faceplates coloured by `component_type`, per-sub-rack module faces, Presentation-only slot bodies, free-RU marker, `Html` slot/rack badges, explicit-prop `DimensionAnnotation`s). Add `MaterialFamily` entries `equipmentFrame`, `faceplate`, `equipmentBody`. Add an orthographic "Front elevation" view preset. Ship a 2D `equipment-front` elevation sheet through `sheet-composer` in the same phase (D3).

## Alternatives considered

- **GLB/GLTF vendor meshes** — pros: photoreal; cons: bundle/asset pipeline, per-vendor assets, ux-workflow Decision 1 (store-only) stands. Rejected; revisit with P7.
- **drei `Text` labels** — pros: labels in world space, already used elsewhere in the studio; cons: troika SDF text does not work under three's `WebGPURenderer` (no `onBeforeCompile`; drei v11 removed `Text` from `/webgpu`), so new label sites would deepen a future WebGPU blocker. Rejected for the equipment rack; `Html` badges keep it renderer-neutral.
- **Faceplate-only rendering with no bodies** — pros: fewest meshes; cons: side/rear views read as paper. Bodies are kept but Presentation-only (LOD-gated via `quality-mode`).

## Consequences

- **Positive:** zero bundle growth; renderer ≈ 150 lines; colour-by-class is a palette table; the elevation sheet reuses the drawings rail.
- **Negative:** stylised, not vendor-faithful; a branded-site faceplate looks like any other faceplate until P7 brings vendor imagery.
- **Risks:** palette contrast in Presentation vs Engineering modes and in the `minimal` render tier — reviewed against the ADR-035 tolerance captures in the non-blocking browser job. Repeated module faces should use drei `Instances` (already in the stack) once a rack exceeds ~50 faces.

## As built (EBATT-597, deployed 2026-10-04)

Recorded by the Docs stage from the shipped code; the owner still has to ratify the status.

- **Constants:** `EQUIPMENT_SCENE`, `EQUIPMENT_PALETTE`, `EMPTY_MODULE_COLOR`, `EQUIPMENT_FRAME_COLOR`, `EQUIPMENT_BODY_COLOR`, `FREE_RU_COLOR`, `EQUIPMENT_RACK_TAG` (`"EQ-1"`) in `src/lib/3d/equipment-rack-geometry.ts`. Faceplate 0.483 m wide x 0.02 m thick, 0.002 m gap, module field 0.44 m, frame grey `#6b7280`, free-RU marker opacity 0.15. PRD values except those the file marks "judgement" (module field width, frame grey, tag offset).
- **Mesh list:** eleven procedural meshes, no GLB, no drei `Text`; badges are `Html`. Live dispatch from `SpatialCabinet` for `kind: "equipmentRack"`.
- **Preset:** `front-elevation`, label "Front elevation", `FRONT_ELEVATION_PADDING = 1.1`, rotation-aware, offered only on equipment-rack scenes; `Stage` raises the ortho zoom ceiling to `FRONT_ELEVATION_MAX_ZOOM = 5000` while it is active (`src/lib/3d/camera-presets.ts`, `Stage.tsx`).
- **Screenshot reference:** the `dsc-golden-captures` artifact (13 PNGs) from the `e2e-runtime-browser` job, produced by `tests/snapshots/dsc-golden-capture.spec.ts` against `/dev/golden-scene` (404 in production).

### Known deviation: Front elevation does not frame the rack as designed

The preset computes a fit zoom, but `SceneController.tsx:160` writes `orthoCamera.zoom` directly and `camera-controls` overwrites it on each update (`camera-controls.module.js:2229-2231`). Ortho presets therefore render at `ORTHO_DEFAULTS.zoom = 100`. In the builder's local `equipment-front-elevation.png` the rack is about 60 px of an 800 px frame (about 7%), not the roughly 90% in the spec's §8.B. The Reviewer and Tester both confirmed this and treated it as non-gating under VISUAL-SHADOW. Likely fix (unverified): `controls.zoomTo(zoom, true)`. It needs a follow-up spec, so this ADR should not be read as saying the preset achieves its framing target. The PNGs reviewed were local captures, not the CI artifact.
