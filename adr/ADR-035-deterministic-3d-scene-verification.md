# ADR-035: Verify the 3D Studio Deterministically — Scene/Projection Goldens and Invariants Block; Tolerant Canvas Captures Advise; No LLM Visual Gate

| Field | Value |
|---|---|
| **Status** | **Accepted** (owner, 2026-10-02), including the non-gating Sonnet 5.5 shadow trial in DSC-P4-S2 |
| **Date** | 2026-10-02 |
| **Domain** | Architecture / Testing / 3D |
| **Decision-makers** | Vanya (owner); DSC 3D-configurator review 2026-10-02 |
| **Companion documents** | [ADR-024](ADR-024-scene-unit-discriminated-union.md), [ADR-034](ADR-034-canonical-design-model.md), `.claude/rules/quality-gates.md` (Runtime Acceptance), the review's own notes (not published) |

## Context

The Design Studio will grow to more unit kinds, rooms, an SLD and IFC/DXF outputs, all built by LLM agents in the iwo-dbos pipeline. The question is how a defective 3D result gets caught before it ships: wrong slot, missing or extra unit, interpenetration, wrong label or orientation, scale error, a floating unit, or a mis-framed view.

What exists today (`d5327f62`):

- No scene, BOM or drawing-model goldens.
- `playwright.snapshots.config.ts` sets `maxDiffPixels: 0`. It has no committed baselines and no workflow runs it.
- The design-studio runtime specs attach screenshots but never assert on them.
- Labels are drei `Text` (SDF in WebGL), so they exist only in pixels.
- CI and worker Chromium render WebGL through SwiftShader. There is no GPU, and Playwright passes `--enable-unsafe-swiftshader`.

A pre-registered bake-off on 2026-10-02 measured this. The protocol was frozen at 18:49 NZDT, before any model call. It used 20 eBatt scenes built by the real bridges: 10 clean and 10 with one seeded defect each, each with 2 views.

| Check | Seeded defects caught | False positives on clean | Stable | Marginal cost |
|---|---|---|---|---|
| Scene-JSON invariants (count, footprint overlap, floor contact, orientation, catalog dims, charger placement, bottom-up fill, front-view framing) | **10/10** | **0/10** | deterministic | ≈ 0 (ms, in vitest) |
| SwiftShader capture vs clean golden, tolerance 1,024 px | 9/10 (missed the inverted tier fill: 522 px) | 0/10 | — | ~5 s per capture, CI only |
| Same captures at `maxDiffPixels: 0` | — | **27/40 re-captures differ** (up to 285 px) | not deterministic | — |
| Claude Sonnet 5.5 (vision, 3 repeats, majority) | 9/10 | 1/10 | 19/20 | $0.014/call |
| Claude Opus 5.5 | 9/10 | 3/10 | 13/20 | $0.033/call |
| OpenAI GPT-5.6 Sol | 9/10 | 3/10 | 14/20 | $0.018/call |
| Claude Haiku 4.5 | 6/10 | 1/10 | 15/20 | $0.027/call |
| Gemini 3.1 Pro (preview) | 10/10 | **10/10** (flags every scene; hallucinated battery counts, orientations, floating units) | 19/20 | $0.067/call |
| Gemini 3.8 Flash | 10/10 | 8/10 | 19/20 | $0.015/call |
| Qwen 3.8 Max (OpenRouter) | 10/10 | 5/10 | 18/20 | $0.096/call, p50 121 s |

How to read the table:

- Every Claude and GPT model missed the inverted tier fill in one of four racks. The deterministic invariants caught it.
- Gemini and Qwen show 10/10 detection only because they flag nearly every scene, clean or not.
- Only Sonnet 5.5 met the pre-registered bar (≥ 9/10 detection, ≤ 1/10 FP, ≥ 18/20 stable).
- Total spend was US$16.16.
- Several LLM "false positives" were real properties of the clean renders that the spec text over-claimed. The isometric preset crops the room's near corner, and the charger's blue is not visible at the `minimal` tier. The LLMs were right about the pixels, and the protocol scored those calls against the text.

Full raw results and the post-hoc breakdown: `C-visual-agent-decision.md`.

## Decision

1. **Blocking, in vitest, deterministic.**
   - The scene and its projections are pinned as goldens: one `scene-goldens.json` holding `{scene, bom, drawingModel}` for fixed inputs (ADR-024).
   - Each new unit kind adds an inputs row.
   - Engineering invariants run on every golden and every generated scene: count, footprint overlap with no interpenetration or coincident duplicates, floor contact, consistent orientation, dimensions equal to the catalog, tag placement, fill order, and every unit inside each preset's view volume (computed from the preset maths, not from pixels).
   - These checks are the Runtime Acceptance substrate for P3, P4 and P5.
2. **Advisory, in the non-blocking browser job, tolerant.**
   - Capture the `front` and `isometric` presets of the golden inputs at `renderTier=minimal`, dpr 1, under Playwright's Chromium (SwiftShader).
   - Compare against committed baselines with a pixel-count tolerance (1,024 px at 1280×800), or with Playwright's `maxDiffPixelRatio`.
   - Pin the Playwright and Chromium versions, and re-baseline deliberately on every three/Chromium bump.
   - `maxDiffPixels: 0` is withdrawn: SwiftShader is not byte-stable.
3. **No LLM visual stage, and no non-Claude vision vendor, in the pipeline.** By the pre-registered rule, an LLM stage must beat the bar *and* beat option 1 on cost per caught defect or catch a class option 1 misses. No model did both:
   - Sonnet 5.5 met the bar but caught a strict subset of what the invariants caught.
   - Gemini failed outright.
4. **Labels:** new label sites use `Html` badges (DOM-assertable), not drei `Text`.

## Alternatives considered

- **Tester vision step** (the tester is already Sonnet 5.5). The bake-off shows it would be cheap, at about $0.09 per sprint. But it would be redundant on every seeded class, and it adds a text-spec dependency: verdicts are only as good as the expected-composition text. **Adopted by the owner (2026-10-02)** as a **shadow trial**, recorded and never gating, for the first renderer-changing spec (P4-S2). It needs the tester-skill change first (the review's `issues/skills-01`). Its job there is to measure unknown-unknowns on real, unseeded regressions.
- **New conditional `visual` stage** (modelled on `security`). This is about 6 orchestrator touch points, plus a new skill and a `_GREEN_OPTIONAL_STAGES` entry, at roughly one agent run (~$1.3, ~7 min) per sprint. Rejected: it pays agent overhead for checks vitest already does deterministically.
- **Non-Claude specialist judge** (Gemini, GPT-5.6, Qwen). Rejected:
  - Gemini 3.1 Pro had a 100% false-positive rate.
  - GPT-5.6 and Opus missed the bar on false positives.
  - A second vendor path needs a second CLI/API and a second key. The OpenCode precedent shows silent-fallback traps.
- **Pixel-exact goldens.** Rejected as measured: 27/40 SwiftShader re-captures differ.

## Consequences

- **Positive:**
  - Visual regressions in the seeded classes are caught at unit-test speed, with no GPU and no LLM.
  - The goldens double as the projection-consistency gate ADR-034 needs.
- **Negative:**
  - Invariants encode only what someone thought of. Genuinely novel visual defects rely on the advisory capture diff and on human review.
  - The tolerant diff flags any visual change, so intended changes need a re-baseline commit.
- **Risks:**
  - A Chromium bump changes SwiftShader output beyond tolerance. Mitigation: pinned Playwright, plus a deliberate re-baseline.
  - The isometric preset's room crop (`SceneController.applyPreset` → `fitToSphere(0.6·maxDim)`) is a real framing defect the LLMs surfaced. It is filed for a fix, and the framing invariant is extended to the isometric preset.

## Open items (do not block acceptance)

- The capture script and its ra-legs/browser-job placement, in the sprint that introduces it (P3 S1 for the baselines, per plan §2.3).
- The tolerance value confirmed on the CI runner image, not only on the review workstation.

## Amendment — EBATT-BUGFIX-1629 (2026-10-08): the floor tint is a clearance projection

Source: issue #1629. The 3D/Plan room floor tint drew one green plane inset 0.914 m from every wall (`RoomEnvelope.tsx`). A back-to-wall enclosed cabinet ([ADR-043](ADR-043-enclosed-cabinet-front-access-clearance.md)) stood outside that zone, while the issued drawings hatched only the unit's front working space.

1. **Rule.** `floorTint(scene, systemVoltage)` (`src/lib/3d/floor-tint.ts`) returns `{ inset, bands }`.
   - Each unit flagged `enclosed` tints its front working-space band, computed as the drawings hatch computes it (`sceneToRoomPlan` + `frontBand`, depth `wallUnitWorkingSpaceM(V)`). The band is not clipped to the room.
   - The uniform 0.914 m inset is drawn only when the scene has no units or at least one unit without the flag. An all-enclosed scene shows only bands; an open-rack, DC or undeclared scene renders as before; a mixed scene shows both.
   - `Stage` passes `systemVoltage ?? 0`, the value the drag re-validation uses. Bands are anonymous meshes with no text, so the tint makes no claim beyond the geometry.
2. **New blocking invariant (decision 1).** In `src/components/3d/__tests__/room-envelope.test.ts`, every `floorTint` band must equal one `CLEARANCE`-layer region of `projectRoomPlan(sceneToRoomPlan(scene, V)).view.hatches`, converted mm to m and shifted by (-L/2, -W/2), within 1 mm. The oracle is the drawing projection, not a recomputation of `floorTint`. The 3D/Plan tint and the issued drawing therefore cannot diverge (ADR-034 projection consistency).
3. **Advisory capture (decision 2).** Plan view of enclosed scenes through RA-632B1's PNGs (`ENCLCLEARUI_BROWSER=equipment,cabinet`), judged in the Tester's VISUAL-SHADOW. For this spec the browser run (e2e-runtime-browser 37807118908) had not finished when the Tester reported, so no PNG was read and no visual verdict exists.
4. **Open item.** No golden scene carries `enclosed`, so `tests/snapshots/dsc-golden-capture.spec.ts` (317 lines, over the 300 cap) has no enclosed Plan capture. Adding one needs a later spec and a deliberate re-baseline.

Known limits carried by this change: abutting enclosed units' bands overlap (`frontBand` widens a 0.6 m unit to 0.762 m), so the tint alpha doubles in the overlap, as the drawing hatch does; and `sceneToRoomPlan` maps every quarter-turn to `+x` facing, which the tint inherits for parity.
