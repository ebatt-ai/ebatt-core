/**
 * EBATT-452 Sprint 2 (P23b1) — pins for the shipped Sprint 1 degrade wrapper
 * `resolveConstructionClass` (`src/lib/calculations/shared/class-resolution.ts`).
 *
 * This module has zero production importers (SPEC §11 D4) — this suite is its
 * first importer. That does not weaken inertness: inertness is a property of
 * the production call graph, not of test coverage.
 */
import { describe, expect, it } from "vitest";

import { resolveConstructionClass } from "@/lib/calculations/shared/class-resolution";
import {
  CONSTRUCTION_CLASSES,
  type ConstructionClass,
} from "@/lib/calculations/shared/construction-class";

describe("EBATT-452 — resolveConstructionClass", () => {
  it("resolves a catalogue model via the unanchored /OPzV/ rule", () => {
    expect(resolveConstructionClass("OPzV-2V-1000")).toEqual({
      cls: "OPzV",
      basis: "inferred",
    });
  });

  it("prefers ^MR2-.*-MAX$ over the general ^MR2- rule (DP-37 ordering), and falls back to ^MR2- when -MAX is absent", () => {
    expect(resolveConstructionClass("MR2-500-MAX")).toEqual({
      cls: "MR2-MAX",
      basis: "inferred",
    });
    expect(resolveConstructionClass("MR2-500")).toEqual({
      cls: "MR2",
      basis: "inferred",
    });
  });

  it("resolves ^ST- and ^T12V models", () => {
    expect(resolveConstructionClass("ST-400")).toEqual({
      cls: "ST",
      basis: "inferred",
    });
    expect(resolveConstructionClass("T12V-105")).toEqual({
      cls: "T12V",
      basis: "inferred",
    });
  });

  it("resolves the EBATT-804 ^\\d+TS\\d OPzS rule", () => {
    expect(resolveConstructionClass("2TS030150")).toEqual({
      cls: "OPzS",
      basis: "inferred",
    });
  });

  it("degrades to unknown/degraded-no-match for a model matching no catalogue family", () => {
    expect(resolveConstructionClass("EODV-VRLA-CONTROL")).toEqual({
      cls: "unknown",
      basis: "degraded-no-match",
    });
  });

  it("returns unknown/no-model for a missing or blank model name", () => {
    expect(resolveConstructionClass(null)).toEqual({
      cls: "unknown",
      basis: "no-model",
    });
    expect(resolveConstructionClass(undefined)).toEqual({
      cls: "unknown",
      basis: "no-model",
    });
    expect(resolveConstructionClass("")).toEqual({
      cls: "unknown",
      basis: "no-model",
    });
    expect(resolveConstructionClass("   ")).toEqual({
      cls: "unknown",
      basis: "no-model",
    });
  });

  it("never throws, for any of the inputs above", () => {
    const inputs = [
      "OPzV-2V-1000",
      "MR2-500-MAX",
      "MR2-500",
      "ST-400",
      "T12V-105",
      "EODV-VRLA-CONTROL",
      null,
      undefined,
      "",
      "   ",
    ];
    for (const input of inputs) {
      expect(() => resolveConstructionClass(input)).not.toThrow();
    }
  });

  it("keeps no-model and degraded-no-match as distinct bases (no collapse to one string)", () => {
    const noModel = resolveConstructionClass("");
    const degraded = resolveConstructionClass("EODV-VRLA-CONTROL");
    expect(noModel.cls).toBe("unknown");
    expect(degraded.cls).toBe("unknown");
    expect(noModel.basis).not.toBe(degraded.basis);
  });

  /**
   * One representative catalogue model name per class. Typed as a total
   * Record over ConstructionClass DELIBERATELY: adding a sixth class to the
   * union without adding a sample here is a COMPILE error, and adding a
   * sample whose prefix no rule covers is a RUNTIME failure below. Either
   * way a new family cannot land silently degrading.
   */
  const SAMPLE_MODEL_BY_CLASS: Record<ConstructionClass, string> = {
    OPzV: "OPzV-2V-1000",
    "MR2-MAX": "MR2-500-MAX",
    MR2: "MR2-500",
    ST: "ST-400",
    T12V: "T12V-105",
    OPzS: "2TS030150",
  };

  it("resolves inferred for every catalogue class, exhaustively over CONSTRUCTION_CLASSES", () => {
    expect(CONSTRUCTION_CLASSES.length).toBe(6);
    expect(Object.keys(SAMPLE_MODEL_BY_CLASS).sort()).toEqual(
      [...CONSTRUCTION_CLASSES].sort(),
    );
    for (const cls of CONSTRUCTION_CLASSES) {
      expect(resolveConstructionClass(SAMPLE_MODEL_BY_CLASS[cls])).toEqual({
        cls,
        basis: "inferred",
      });
    }
  });

  /**
   * Characterization, not requirement: pins SHIPPED behaviour recorded as a
   * LOW finding in docs/reviews/EBATT-452-review-20260830T185734Z.md. The
   * guard clause trims to test for blank, but the try block forwards the
   * ORIGINAL untrimmed string to inferConstructionClass. Four of five rules
   * are start-anchored, so a leading space defeats them; /OPzV/ is
   * unanchored, so it still matches. resolveConstructionClass's body is
   * spec-mandated verbatim (SPEC :275-289) — normalisation is P23b3's call,
   * at the transport boundary, not this module's. If P23b3 trims at the
   * schema edge, this test is EXPECTED to go red and must be updated
   * deliberately — it is a tripwire, not an endorsement.
   */
  it("characterizes the untrimmed-forwarding quirk: a leading space defeats anchored rules but not the unanchored /OPzV/ rule", () => {
    expect(resolveConstructionClass(" MR2-500")).toEqual({
      cls: "unknown",
      basis: "degraded-no-match",
    });
    expect(resolveConstructionClass("  OPzV-2V-1000")).toEqual({
      cls: "OPzV",
      basis: "inferred",
    });
  });
});
