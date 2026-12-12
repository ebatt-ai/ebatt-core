/**
 * Render-cost tier mechanism (EBATT-387 Sprint 2, spec §4.1).
 *
 * Pure module — no React, no R3F, no DOM beyond an SSR-guarded
 * `window.location.search` read. Mirrors quality-mode.ts's shape so vitest
 * drives it directly.
 *
 * Sprint 2 ships NO fix and NO behaviour change: `DEFAULT_RENDER_COST_TIER`
 * is "full", and every consumer's "full" path reduces to the expression that
 * was already there at 096c6d73. The tier is reachable only via the
 * `?renderTier=` query param, which nothing in the product sets.
 *
 * QUALIFICATION 4 (collision with the existing QualityMode axis) is resolved
 * as option (b): the tier OVERRIDES quality mode, except "full", which DEFERS
 * to whatever quality mode would have produced. See `applyTier`. This is what
 * keeps "full" a provable no-op in BOTH quality modes.
 *
 * QUALIFICATION 5 (the default must stay resolvable) is resolved by
 * `resolveDefaultRenderCostTier`, a seam that currently returns "full" for
 * every environment. No adaptive branch is shipped.
 *
 * FINDING R1 — PREDICTED IN SPRINT 2, FALSIFIED BY MEASUREMENT IN SPRINT 3.
 * Read as a PREDICTION, not as fact. From the tree at 096c6d73, Sprint 2 read
 * that `<ContactShadows>` is mounted only inside `<Shadows>`, that `<Shadows>`
 * is mounted only in the single-cabinet FIXTURE branch of
 * `src/components/3d/canvas/Stage.tsx` (line 199), and that the spatial branch
 * (Stage.tsx:150) — what `/design-studio` renders, and what the drag-edit and
 * measure-tool rows exercise — never mounts it. It therefore PREDICTED that
 * `contactShadowResolution` has no consumer on `/design-studio` and that tier
 * "no-contact-shadows" is behaviourally identical to "full" there.
 *
 * Sprint 3 dropped "no-contact-shadows" from the measured Phase B ladder on
 * that prediction (its §3.1 unreachability proof) but deliberately kept Phase A
 * fingerprinting all four tiers, so the prediction stayed falsifiable. It was
 * FALSIFIED: "full" recorded 314 drawCalls against "no-contact-shadows" 158,
 * and the sidecar records `exceptedPairHeld: false` — per ADDENDUM 5 §1, the
 * operator's parse of run 31330590452. This module did not itself parse that
 * run; the sidecars are not in this repository.
 *
 * The falsification is MOOT IN EFFECT: no tier turned out to be eligible under
 * the frozen decision rule (see below), so the §3.1 exclusion could not have
 * changed which arm was selected. The claim is corrected here rather than
 * quietly dropped because a successor investigation will read this docblock.
 *
 * `shadows`, `shadowMapSize` and `environment` DO reach the measured surface,
 * via `<Lighting>` (Stage.tsx:205, unconditional) and the `<Canvas>` prop.
 */

export type RenderCostTier =
  | "full"
  | "no-contact-shadows"
  | "no-shadows"
  | "minimal";

export const RENDER_COST_TIER_QUERY_PARAM = "renderTier";

/** The tier every environment resolves to. SETTLED — Sprint 4 (final) applied
 *  the decision rule frozen in Sprint 3's committed plan §4 to run 31330590452
 *  (figures per ADDENDUM 5 §1, the operator's parse; this module parsed
 *  nothing). The rule requires BOTH the D4 and D3 retry windows to report
 *  `succeeded` under a tier. D4 exhausted all five grab retries under "full",
 *  "no-shadows" AND "minimal", so NO TIER WAS ELIGIBLE and NO ARM WAS SELECTED.
 *  The default therefore stays "full" and no adaptive branch was shipped;
 *  resolveDefaultRenderCostTier's seam (QUALIFICATION 5) remains deliberately
 *  unused. Record: docs/test-plans/EBATT-387-arm-selection.md.
 *
 *  Residual finding for a successor. Row 6 (measure-tool, D3) IS render-cost
 *  sensitive — "minimal" completed D3 in one attempt (3687 ms) — and stays
 *  reachable at `?renderTier=minimal`. Row 4 (drag-edit, D4) is NOT: it
 *  exhausted five retries under every measured tier, including "minimal" at
 *  ~4x the frame rate (16.4 vs 4.1 fps), which logged MORE long tasks than
 *  "full" (409 vs 194). Row 4's exhaustion is therefore not a frame-budget
 *  problem; its actual cause is unknown and is the owner's separate
 *  investigation (ADDENDUM 5 §5). */
export const DEFAULT_RENDER_COST_TIER: RenderCostTier = "full";

/** Environment facts an adaptive default could branch on. Sprint 2 reads none
 *  of them; the parameter exists so Sprint 4 is not forced into a global
 *  constant that degrades every GPU-accelerated user (QUALIFICATION 5). */
export interface RenderCostEnv {
  /** WebGL UNMASKED_RENDERER_WEBGL string when known, e.g.
   *  "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) …), SwiftShader driver)". */
  rendererString?: string;
}

/** Sprint 2 ships NO adaptive branch: every environment resolves to "full".
 *  This is the seam, not the policy. */
export function resolveDefaultRenderCostTier(
  _env: RenderCostEnv = {},
): RenderCostTier {
  return DEFAULT_RENDER_COST_TIER;
}

export interface RenderCostSettings {
  shadows: boolean;
  shadowMapSize: number;
  /** null omits <ContactShadows> entirely. */
  contactShadowResolution: number | null;
  environment: boolean;
}

export function resolveRenderCostSettings(
  tier: RenderCostTier,
): RenderCostSettings {
  switch (tier) {
    case "full":
      // Byte-for-byte today's engineering-mode values, re-read at 096c6d73:
      // Lighting.tsx:10 (SHADOW_MAP_SIZE), Shadows.tsx:9 (SHADOW_RESOLUTION),
      // Lighting.tsx:44 (<Environment> mounted).
      return {
        shadows: true,
        shadowMapSize: 1024,
        contactShadowResolution: 256,
        environment: true,
      };
    case "no-contact-shadows":
      return {
        shadows: true,
        shadowMapSize: 1024,
        contactShadowResolution: null,
        environment: true,
      };
    case "no-shadows":
      return {
        shadows: false,
        shadowMapSize: 0,
        contactShadowResolution: null,
        environment: true,
      };
    case "minimal":
      return {
        shadows: false,
        shadowMapSize: 0,
        contactShadowResolution: null,
        environment: false,
      };
  }
}

/** QUALIFICATION 4, option (b): the tier OVERRIDES quality mode — except
 *  "full", which DEFERS, returning whatever quality mode would have produced.
 *  This is what keeps "full" a provable no-op in BOTH quality modes. */
export function applyTier<T>(
  tier: RenderCostTier,
  qualityModeValue: T,
  tierValue: T,
): T {
  return tier === "full" ? qualityModeValue : tierValue;
}

const TIERS: readonly RenderCostTier[] = [
  "full",
  "no-contact-shadows",
  "no-shadows",
  "minimal",
];

function isRenderCostTier(value: string): value is RenderCostTier {
  return (TIERS as readonly string[]).includes(value);
}

/** Reads the query param. Absent, unrecognised, or unavailable `window` →
 *  resolveDefaultRenderCostTier(). Never throws (mirrors readQualityModePref).
 *  URLSearchParams strips a leading "?" per WHATWG, so both "?renderTier=x"
 *  and "renderTier=x" parse. */
export function readRenderCostTier(search?: string): RenderCostTier {
  try {
    const raw =
      search ?? (typeof window === "undefined" ? "" : window.location.search);
    const value = new URLSearchParams(raw).get(RENDER_COST_TIER_QUERY_PARAM);
    return value !== null && isRenderCostTier(value)
      ? value
      : resolveDefaultRenderCostTier();
  } catch {
    return resolveDefaultRenderCostTier();
  }
}
