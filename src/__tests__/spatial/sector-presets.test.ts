/**
 * Tests for the sector preset domain model (EBATT-253 / P05, Sprint 1).
 */
import { describe, it, expect } from "vitest";
import {
  SECTOR_PRESETS,
  defaultPresetForApplication,
  resolveWeights,
  type SectorPresetId,
} from "@/lib/spatial/sector-presets";
import { SCORING_WEIGHTS } from "@/lib/spatial/scoring";

// The live CLEARANCE_PRESETS keys, mirrored here from
// src/app/room-layout-3d/DesignFormPanel.tsx. We re-declare the set rather than
// import the `"use client"` component module (it pulls React/Three.js
// sub-components that do not load under vitest's node environment). The
// compile-time guarantee that this stays in sync is the `import type
// { ClearancePresetKey }` in sector-presets.ts plus the assertion in the
// last test below.
const CLEARANCE_PRESET_KEYS = [
  "telecom_indoor",
  "utility_standard",
  "data_centre",
  "outdoor_nema",
  "custom",
] as const;

describe("SECTOR_PRESETS", () => {
  it("balanced preset matches the engine default weights (0.4/0.3/0.3)", () => {
    expect(SECTOR_PRESETS.balanced.weights).toEqual({
      spaceUtilization: 0.4,
      accessibility: 0.3,
      compliance: 0.3,
    });
    // And those equal the engine's own SCORING_WEIGHTS default (whose keys are
    // the uppercased SPACE_UTILIZATION/ACCESSIBILITY/COMPLIANCE form).
    expect(SECTOR_PRESETS.balanced.weights.spaceUtilization).toBe(
      SCORING_WEIGHTS.SPACE_UTILIZATION,
    );
    expect(SECTOR_PRESETS.balanced.weights.accessibility).toBe(
      SCORING_WEIGHTS.ACCESSIBILITY,
    );
    expect(SECTOR_PRESETS.balanced.weights.compliance).toBe(
      SCORING_WEIGHTS.COMPLIANCE,
    );
  });

  it("every preset's clearancePresetKey is a real CLEARANCE_PRESETS key", () => {
    for (const preset of Object.values(SECTOR_PRESETS)) {
      expect(CLEARANCE_PRESET_KEYS).toContain(preset.clearancePresetKey);
    }
  });
});

describe("defaultPresetForApplication", () => {
  it("maps substation -> industrial and null -> balanced", () => {
    expect(defaultPresetForApplication("substation")).toBe("industrial");
    expect(defaultPresetForApplication(null)).toBe("balanced");
  });

  it("maps the footprint-lean applications to their presets", () => {
    expect(defaultPresetForApplication("telecom")).toBe("telecom");
    expect(defaultPresetForApplication("data_center")).toBe("data_center");
  });

  it("falls back to balanced for applications without a footprint/access lean", () => {
    for (const app of ["off_grid", "ups", "hybrid", "other"] as const) {
      expect(defaultPresetForApplication(app)).toBe("balanced");
    }
  });
});

describe("resolveWeights", () => {
  it("returns the preset's own weights for a non-custom preset", () => {
    expect(resolveWeights("telecom")).toEqual({
      spaceUtilization: 0.5,
      accessibility: 0.2,
      compliance: 0.3,
    });
    expect(resolveWeights("industrial")).toEqual({
      spaceUtilization: 0.25,
      accessibility: 0.45,
      compliance: 0.3,
    });
  });

  it("honours caller-supplied overrides for the custom preset", () => {
    expect(resolveWeights("custom", { spaceUtilization: 0.6 })).toEqual({
      spaceUtilization: 0.6,
      accessibility: 0.3,
      compliance: 0.3,
    });
  });

  it("ignores overrides for non-custom presets (preset weights win)", () => {
    expect(resolveWeights("telecom", { spaceUtilization: 0.99 })).toEqual({
      spaceUtilization: 0.5,
      accessibility: 0.2,
      compliance: 0.3,
    });
  });

  it("returns a fresh object (no shared mutable reference to the preset)", () => {
    const w = resolveWeights("balanced");
    w.spaceUtilization = 0;
    expect(SECTOR_PRESETS.balanced.weights.spaceUtilization).toBe(0.4);
  });
});

describe("type integrity", () => {
  it("every SectorPresetId keys exactly one preset with a matching id", () => {
    const ids: SectorPresetId[] = [
      "telecom",
      "data_center",
      "industrial",
      "utility",
      "balanced",
      "custom",
    ];
    for (const id of ids) {
      expect(SECTOR_PRESETS[id].id).toBe(id);
    }
    expect(Object.keys(SECTOR_PRESETS).sort()).toEqual([...ids].sort());
  });
});
