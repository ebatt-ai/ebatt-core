/**
 * EBATT-416 Sprint 1 — `DischargeRateMap` → detector adapter unit matrix.
 *
 * These cases assert TRANSLATION FIDELITY, not verdict logic. The verdict table
 * is EBATT-408's and is covered by its own suite; duplicating it here would
 * create the second source of truth that EBATT-408's ruling exists to prevent
 * (SPEC §8, "Not tested here, by design").
 *
 * Node environment deliberately — this file renders nothing.
 *
 * Delivered Ah is `amps × durationMinutes ÷ 60`, and each fixture below states
 * its delivered-Ah series so the expected verdict is not ambiguous.
 *
 * NEVER assert `relativeSpread === 0` or any exact `relativeSpread` value:
 * EBATT-408 records real lithium spreads of `6.316e-16 … 5.684e-15`, so an exact
 * comparison is float-fragile. Assert on `provenance` (and `pointCount`).
 */

import { describe, it, expect } from "vitest";
import {
  seriesPoints,
  classifyRateSeries,
  classifyRateMap,
} from "@/lib/batteries/discharge-provenance";
import { MIN_POINTS_FOR_VERDICT } from "@/lib/validation/synthetic-discharge";
import {
  SYNTHESISED_SERIES_BADGE,
  UNVERIFIED_SERIES_BADGE,
  NON_MEASURED_SERIES_FOOTNOTE,
} from "@/lib/batteries/badge-copy";

/** Constant delivered Ah [100, 100, 100] — the #702 C/t fill-in signature. */
const CONSTANT_AH_GROUP = { "60": 100, "120": 50, "240": 25 };
/** Rising delivered Ah [90, 100, 110] — a well-formed measured curve. */
const RISING_AH_GROUP = { "60": 90, "120": 50, "240": 27.5 };

describe("classifyRateSeries — verdict pass-through", () => {
  it("classifies a constant-delivered-Ah group as derived", () => {
    expect(classifyRateSeries(CONSTANT_AH_GROUP).provenance).toBe("derived");
  });

  it("classifies a rising-delivered-Ah group as measured", () => {
    expect(classifyRateSeries(RISING_AH_GROUP).provenance).toBe("measured");
  });

  it("classifies a terminal-dip group as unknown", () => {
    // Delivered Ah [100, 110, 105] — spreads but is not monotone. This is the
    // shape EBATT-408 found in 17 of its 31 `unknown` VRLA series.
    expect(
      classifyRateSeries({ "60": 100, "120": 55, "240": 26.25 }).provenance,
    ).toBe("unknown");
  });

  it("classifies fewer than three distinct durations as unknown", () => {
    const result = classifyRateSeries({ "60": 100, "120": 50 });
    expect(result.provenance).toBe("unknown");
    expect(result.pointCount).toBe(2);
    expect(result.pointCount).toBeLessThan(MIN_POINTS_FOR_VERDICT);
  });
});

describe("seriesPoints — key translation", () => {
  it("parses string duration keys to numbers and preserves amps exactly", () => {
    // Sorted before comparison on purpose: JS enumerates integer-like object
    // keys in ascending numeric order, so `Object.entries` returns 60 before
    // 240 regardless of literal order. Emission order is not part of the
    // contract — `classifyDischargeSeries` sorts by duration itself — so this
    // asserts translation (string key -> number, amps untouched), not ordering.
    const points = seriesPoints({ "240": 25, "60": 100 }).sort(
      (a, b) => a.durationMinutes - b.durationMinutes,
    );
    expect(points).toEqual([
      { durationMinutes: 60, amps: 100 },
      { durationMinutes: 240, amps: 25 },
    ]);
  });

  it("does not let input key order change the verdict", () => {
    // Same series as CONSTANT_AH_GROUP, reordered — the detector sorts.
    expect(
      classifyRateSeries({ "240": 25, "60": 100, "120": 50 }).provenance,
    ).toBe("derived");
  });
});

describe("classifyRateMap — one entry per end-voltage key", () => {
  it("returns the same keys with per-series verdicts", () => {
    const result = classifyRateMap({
      "1.75": RISING_AH_GROUP,
      "0": CONSTANT_AH_GROUP,
    });
    expect(Object.keys(result).sort()).toEqual(["0", "1.75"]);
    expect(result["1.75"].provenance).toBe("measured");
    expect(result["0"].provenance).toBe("derived");
  });
});

describe("tolerance ownership — the adapter passes none", () => {
  // Both fixtures are monotone rising, so the ONLY variable that moves the
  // verdict is the spread crossing CONSTANT_AH_TOLERANCE (0.01). If the adapter
  // ever hard-codes a tolerance of its own, one of these two fails.
  it("returns derived just inside CONSTANT_AH_TOLERANCE", () => {
    // Delivered Ah [100, 100.25, 100.5] — spread 0.5/100.25 ≈ 0.00499.
    expect(
      classifyRateSeries({ "60": 100, "120": 50.125, "240": 25.125 }).provenance,
    ).toBe("derived");
  });

  it("returns measured just outside CONSTANT_AH_TOLERANCE", () => {
    // Delivered Ah [100, 101, 102] — spread 2/101 ≈ 0.0198.
    expect(
      classifyRateSeries({ "60": 100, "120": 50.5, "240": 25.5 }).provenance,
    ).toBe("measured");
  });
});

describe("badge copy constants (byte-exact, U+2014)", () => {
  // The constants ship in Sprint 1, so they are pinned in Sprint 1. Sprint 2's
  // render-site parity test asserts something different (the RENDERED text
  // equals the constant) and is not replaced by this.
  it("uses the em-dash, not a hyphen", () => {
    expect(SYNTHESISED_SERIES_BADGE).toBe(
      "Synthesised — constant-Ah fill-in, not measured datasheet data",
    );
    expect(UNVERIFIED_SERIES_BADGE).toBe(
      "Unverified — curve shape inconsistent; treat these figures with caution",
    );
    expect(NON_MEASURED_SERIES_FOOTNOTE).toBe(
      "Flagged rows are not manufacturer-measured values and must not be used as datasheet figures.",
    );
  });
});
