/**
 * EBATT-816 (walkthrough PRD D2, OD-5): the pure system-voltage comparison helper.
 *
 * Cases 1-7 of the spec's §5 test list. The sentence is pinned with `toBe`, so an accidental
 * `x`, `·`, a double space or a missing U+00D7 fails instead of drifting.
 */
import { describe, expect, it } from "vitest";

import { stringVoltageNotice } from "../string-voltage-notice";

/** The exact OD-5 sentence for a 125 V project holding ten 12 V blocks (spec §4.1). */
const PINNED = "String: 10 × 12 V = 120 V nominal. Project system voltage: 125 V. Clearances are assessed at 120 V.";

describe("EBATT-816 stringVoltageNotice", () => {
  it("should return the exact OD-5 sentence for a 125 V project holding 10 × 12 V (case 1)", () => {
    expect(stringVoltageNotice("10", "12", 125)).toBe(PINNED);
  });

  it("should return null when the string equals the project voltage (case 2)", () => {
    expect(stringVoltageNotice("10", "12", 120)).toBeNull();
  });

  it("should return null without a usable project voltage (case 3)", () => {
    expect(stringVoltageNotice("10", "12", null)).toBeNull();
    expect(stringVoltageNotice("10", "12", undefined)).toBeNull();
    expect(stringVoltageNotice("10", "12", 0)).toBeNull();
    expect(stringVoltageNotice("10", "12", -125)).toBeNull();
  });

  it("should return null for unusable count or block-voltage fields (case 4)", () => {
    expect(stringVoltageNotice("", "12", 125)).toBeNull();
    expect(stringVoltageNotice("10", "", 125)).toBeNull();
    expect(stringVoltageNotice("abc", "12", 125)).toBeNull();
    expect(stringVoltageNotice("10", "abc", 125)).toBeNull();
    expect(stringVoltageNotice("0", "12", 125)).toBeNull();
    expect(stringVoltageNotice("10", "0", 125)).toBeNull();
    expect(stringVoltageNotice("10", "-12", 125)).toBeNull();
  });

  it("should print a fractional block voltage exactly as the form holds it (case 5)", () => {
    expect(stringVoltageNotice("4", "12.5", 48)).toBe(
      "String: 4 × 12.5 V = 50 V nominal. Project system voltage: 48 V. Clearances are assessed at 50 V.",
    );
  });

  it("should round the product exactly as the Studio's computedSystemVoltage does (case 6)", () => {
    // Math.round(3 × 12.5) = Math.round(37.5) = 38, so 38 agrees and 37 differs.
    expect(stringVoltageNotice("3", "12.5", 38)).toBeNull();
    expect(stringVoltageNotice("3", "12.5", 37)).toBe(
      "String: 3 × 12.5 V = 38 V nominal. Project system voltage: 37 V. Clearances are assessed at 38 V.",
    );
  });

  it("should inform and never warn (case 7)", () => {
    const values = [
      stringVoltageNotice("10", "12", 125),
      stringVoltageNotice("4", "12.5", 48),
      stringVoltageNotice("3", "12.5", 37),
    ];
    for (const value of values) {
      expect(value).not.toBeNull();
      expect((value as string).startsWith("String: ")).toBe(true);
      expect((value as string).toLowerCase()).not.toContain("warning");
    }
    expect(PINNED.startsWith("String: ")).toBe(true);
    expect(PINNED.toLowerCase()).not.toContain("warning");
  });
});
