/**
 * EBATT-255 Sprint 6 — wizard NextStepCard recommendations retargeted onto the
 * consolidated /design-studio surface.
 *
 * The stage-9 recommendations (room layout 2D/3D, H₂ zones) previously linked to
 * the legacy /room-layout, /room-layout-3d, /h2-zones routes. They now point at
 * /design-studio with the deep-link params: ?view=plan for the 2D/plan view and
 * ?panel=safety for the H₂/safety view (SPEC §5 Sprint 6 test case 3).
 */
import { describe, it, expect } from "vitest";
import { getNextStepFor } from "@/lib/wizard/recommendations";

const PROJECT = "proj-123";

describe("EBATT-255 Sprint 6: stage-9 recommendations target /design-studio", () => {
  it("stage-9 recommended + also-option hrefs both begin with /design-studio", () => {
    // hasBattery=true routes to the room-layout recommendation pair (stage 9).
    const result = getNextStepFor(PROJECT, 8, true, false, true, false, false);
    expect(result).not.toBeNull();
    expect(result!.recommendedNext.href.startsWith("/design-studio")).toBe(true);
    expect(result!.alsoOption?.href.startsWith("/design-studio")).toBe(true);
  });

  it("the 2D/plan recommendation carries ?view=plan and preserves projectId", () => {
    const result = getNextStepFor(PROJECT, 8, true, false, true, false, false);
    const href = result!.recommendedNext.href;
    expect(href).toContain("/design-studio");
    expect(href).toContain("view=plan");
    expect(href).toContain(`projectId=${PROJECT}`);
  });

  it("the H₂-zones recommendation targets /design-studio?...&panel=safety", () => {
    // hasH2Vent=true (and not yet at stage 9) surfaces the H₂ zones recommendation.
    const result = getNextStepFor(PROJECT, 4, true, true, false, false, false);
    expect(result).not.toBeNull();
    expect(result!.recommendedNext.href).toContain("/design-studio");
    expect(result!.recommendedNext.href).toContain("panel=safety");
  });
});
