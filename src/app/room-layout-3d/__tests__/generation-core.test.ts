// @vitest-environment jsdom
/**
 * EBATT-294 Sprint 2 — generation-core pure helpers (T1–T3).
 *
 * T1: validateDesignForm table — valid defaults parse; every dimension field
 *     rejects non-numeric/zero/negative with the exact error string; battery
 *     count rejects 0/NaN/MAX+1 with the exact bounds string; count === MAX ok.
 * T2: auto-update pref round-trip via localStorage (key ebatt_studio_auto_update).
 * T3: pref helpers degrade silently when localStorage throws (private browsing).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AUTO_UPDATE_STORAGE_KEY,
  clampCandidateIndex,
  readAutoUpdatePref,
  validateDesignForm,
  writeAutoUpdatePref,
} from "../generation-core";
import { INITIAL_FORM } from "../DesignFormPanel";

// Exact user-facing strings (MAX_DESIGN_BATTERY_COUNT = 2000 — spatial/constants.ts).
const DIMENSIONS_ERROR = "All dimensions must be positive numbers.";
const COUNT_ERROR = "Battery count must be between 1 and 2000.";

describe("validateDesignForm — T1 validation table", () => {
  it("accepts INITIAL_FORM and parses the numeric inputs", () => {
    expect(validateDesignForm(INITIAL_FORM)).toEqual({
      ok: true,
      inputs: {
        roomLength: 5,
        roomWidth: 4,
        roomHeight: 3,
        batteryWidthMm: 137,
        batteryDepthMm: 228,
        batteryHeightMm: 213,
        batteryCount: 8,
      },
    });
  });

  const dimensionFields = [
    "roomLength",
    "roomWidth",
    "roomHeight",
    "batteryWidth",
    "batteryDepth",
    "batteryHeight",
  ] as const;
  const badDimensionValues = ["abc", "0", "-1"] as const;

  it.each(
    dimensionFields.flatMap((field) =>
      badDimensionValues.map((value) => [field, value] as const),
    ),
  )("rejects %s=%j with the exact dimensions error", (field, value) => {
    expect(validateDesignForm({ ...INITIAL_FORM, [field]: value })).toEqual({
      ok: false,
      error: DIMENSIONS_ERROR,
    });
  });

  // "0" below bounds, "" parses NaN, "2001" is MAX_DESIGN_BATTERY_COUNT + 1.
  it.each(["0", "", "2001"])(
    "rejects batteryCount=%j with the exact bounds error",
    (value) => {
      expect(validateDesignForm({ ...INITIAL_FORM, batteryCount: value })).toEqual({
        ok: false,
        error: COUNT_ERROR,
      });
    },
  );

  it("accepts batteryCount at the MAX_DESIGN_BATTERY_COUNT bound", () => {
    const v = validateDesignForm({ ...INITIAL_FORM, batteryCount: "2000" });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.inputs.batteryCount).toBe(2000);
  });
});

describe("auto-update pref — T2 round-trip / T3 degradation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(AUTO_UPDATE_STORAGE_KEY);
  });

  it("T2: round-trips true/false and defaults to false when the key is absent", () => {
    writeAutoUpdatePref(true);
    expect(localStorage.getItem(AUTO_UPDATE_STORAGE_KEY)).toBe("1");
    expect(readAutoUpdatePref()).toBe(true);

    writeAutoUpdatePref(false);
    expect(localStorage.getItem(AUTO_UPDATE_STORAGE_KEY)).toBe("0");
    expect(readAutoUpdatePref()).toBe(false);

    localStorage.removeItem(AUTO_UPDATE_STORAGE_KEY);
    expect(readAutoUpdatePref()).toBe(false);
  });

  it("T3: reads false and writes without throwing when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });

    expect(readAutoUpdatePref()).toBe(false);
    expect(() => writeAutoUpdatePref(true)).not.toThrow();
  });
});

describe("clampCandidateIndex — EBATT-296 restore clamp matrix", () => {
  it("returns null for null/undefined persisted input", () => {
    expect(clampCandidateIndex(null, 4)).toBeNull();
    expect(clampCandidateIndex(undefined, 4)).toBeNull();
  });

  it("returns null for an empty (or non-positive) candidate list", () => {
    expect(clampCandidateIndex(0, 0)).toBeNull();
    expect(clampCandidateIndex(2, 0)).toBeNull();
    expect(clampCandidateIndex(2, -1)).toBeNull();
  });

  it("returns null for negative or non-integer persisted values", () => {
    expect(clampCandidateIndex(-1, 4)).toBeNull();
    expect(clampCandidateIndex(1.5, 4)).toBeNull();
  });

  it("passes an in-range index through unchanged", () => {
    expect(clampCandidateIndex(2, 4)).toBe(2);
  });

  it("clamps an over-range index to the last candidate", () => {
    expect(clampCandidateIndex(5, 2)).toBe(1);
  });

  it("clamps index 0 against a single-candidate list to 0 (boundary)", () => {
    expect(clampCandidateIndex(0, 1)).toBe(0);
  });
});
