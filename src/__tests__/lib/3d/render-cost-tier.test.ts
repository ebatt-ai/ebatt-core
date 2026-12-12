import { describe, expect, it } from "vitest";

import {
  applyTier,
  DEFAULT_RENDER_COST_TIER,
  RENDER_COST_TIER_QUERY_PARAM,
  readRenderCostTier,
  resolveDefaultRenderCostTier,
  resolveRenderCostSettings,
  type RenderCostSettings,
  type RenderCostTier,
} from "@/lib/3d/render-cost-tier";

const ALL_TIERS: readonly RenderCostTier[] = [
  "full",
  "no-contact-shadows",
  "no-shadows",
  "minimal",
];

describe("resolveRenderCostSettings", () => {
  it("should return today's engineering-mode values for tier full (the no-op proof)", () => {
    // Byte-for-byte the pre-existing literals, read from the tree at 096c6d73:
    // Lighting.tsx:10 SHADOW_MAP_SIZE = 1024, Shadows.tsx:9
    // SHADOW_RESOLUTION = 256, Lighting.tsx:44 <Environment> mounted.
    expect(resolveRenderCostSettings("full")).toEqual({
      shadows: true,
      shadowMapSize: 1024,
      contactShadowResolution: 256,
      environment: true,
    });
  });

  it("should be total over every tier and produce pairwise distinct settings", () => {
    const settings: RenderCostSettings[] = ALL_TIERS.map((tier) =>
      resolveRenderCostSettings(tier),
    );

    for (const s of settings) {
      expect(s).toBeDefined();
      expect(typeof s.shadows).toBe("boolean");
      expect(typeof s.shadowMapSize).toBe("number");
      expect(typeof s.environment).toBe("boolean");
    }

    const serialised = settings.map((s) => JSON.stringify(s));
    expect(new Set(serialised).size).toBe(ALL_TIERS.length);
  });

  it("should drop contact shadows, shadows and the environment progressively", () => {
    expect(resolveRenderCostSettings("no-contact-shadows")).toEqual({
      shadows: true,
      shadowMapSize: 1024,
      contactShadowResolution: null,
      environment: true,
    });
    expect(resolveRenderCostSettings("no-shadows")).toEqual({
      shadows: false,
      shadowMapSize: 0,
      contactShadowResolution: null,
      environment: true,
    });
    expect(resolveRenderCostSettings("minimal")).toEqual({
      shadows: false,
      shadowMapSize: 0,
      contactShadowResolution: null,
      environment: false,
    });
  });
});

describe("readRenderCostTier", () => {
  it("should return full when the search string is empty", () => {
    expect(readRenderCostTier("")).toBe("full");
  });

  it("should return full for an unrecognised or empty param value", () => {
    expect(readRenderCostTier(`?${RENDER_COST_TIER_QUERY_PARAM}=bogus`)).toBe(
      "full",
    );
    expect(readRenderCostTier(`?${RENDER_COST_TIER_QUERY_PARAM}=`)).toBe("full");
  });

  it("should read a recognised tier with or without the leading question mark", () => {
    // URLSearchParams strips a leading "?" per WHATWG, so both forms parse.
    expect(readRenderCostTier("?renderTier=minimal")).toBe("minimal");
    expect(readRenderCostTier("renderTier=minimal")).toBe("minimal");
    expect(readRenderCostTier("?renderTier=no-contact-shadows")).toBe(
      "no-contact-shadows",
    );
  });

  it("should return full without throwing when window is undefined (SSR)", () => {
    // vitest.config.ts sets environment "node" and vitest.setup.ts polyfills
    // crypto only, so window is genuinely absent here.
    expect(typeof window).toBe("undefined");
    expect(() => readRenderCostTier()).not.toThrow();
    expect(readRenderCostTier()).toBe("full");
  });
});

describe("applyTier (QUALIFICATION 4, option b)", () => {
  it("should defer to the quality-mode value under tier full, in both quality modes", () => {
    expect(applyTier("full", 2048, 1024)).toBe(2048); // presentation preserved
    expect(applyTier("full", 1024, 1024)).toBe(1024); // engineering preserved
    expect(applyTier<number | null>("full", 512, null)).toBe(512);
    expect(applyTier<number | null>("full", 256, null)).toBe(256);
  });

  it("should override the quality-mode value under every reduced tier", () => {
    expect(applyTier("no-shadows", 2048, 0)).toBe(0);
    expect(applyTier("minimal", 2048, 0)).toBe(0);
    expect(applyTier<number | null>("minimal", 512, null)).toBeNull();
    expect(applyTier<number | null>("no-contact-shadows", 256, null)).toBeNull();
  });
});

describe("resolveDefaultRenderCostTier (QUALIFICATION 5)", () => {
  it("should resolve full for every environment — no adaptive branch is shipped", () => {
    expect(resolveDefaultRenderCostTier()).toBe("full");
    expect(
      resolveDefaultRenderCostTier({
        rendererString:
          "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)",
      }),
    ).toBe("full");
    expect(DEFAULT_RENDER_COST_TIER).toBe("full");
  });
});

describe("EBATT-387 Sprint 4 — no arm selected (run 31330590452)", () => {
  // Figures cited below are transcribed from ADDENDUM 5 §1, the operator's
  // parse of run 31330590452. This test file parsed nothing; the sidecars are
  // not in this repository.
  it('should keep DEFAULT_RENDER_COST_TIER at "full" because no tier was eligible', () => {
    // This duplicates the assertion above textually but pins a DIFFERENT fact:
    // not the default's initial value, but the OUTCOME of the decision rule
    // frozen in Sprint 3's committed plan §4. That rule requires BOTH the D4
    // and D3 retry windows to report `succeeded` under a tier. D4 exhausted all
    // five grab retries under "full", "no-shadows" AND "minimal", so no tier
    // satisfied the both-windows test and no arm was selected.
    expect(DEFAULT_RENDER_COST_TIER).toBe("full");
  });

  it('should ship no adaptive branch — every environment still resolves to "full"', () => {
    // QUALIFICATION 5's seam stays deliberately unused: Sprint 4 selected no
    // arm, so there is no tier for an adaptive branch to resolve to.
    expect(resolveDefaultRenderCostTier()).toBe("full");
    expect(
      resolveDefaultRenderCostTier({
        rendererString:
          "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)",
      }),
    ).toBe("full");
  });

  it("should keep every reduced tier reachable by query param for the successor investigation", () => {
    // Row 6 (measure-tool, D3) IS render-cost sensitive — "minimal" greened it
    // in one attempt — so the follow-up investigation needs that tier reachable
    // even though it was never made a default.
    expect(readRenderCostTier("?renderTier=full")).toBe("full");
    expect(readRenderCostTier("?renderTier=minimal")).toBe("minimal");
  });
});
