/**
 * Tests for shared ScoreBar utilities.
 * Verifies color threshold logic at boundaries.
 */
import { describe, it, expect } from "vitest";
import { scoreColor, scoreBgColor } from "@/components/shared/ScoreBar";

describe("scoreColor", () => {
  it("should return ok for scores >= 70", () => {
    expect(scoreColor(70)).toBe("text-ok");
    expect(scoreColor(100)).toBe("text-ok");
    expect(scoreColor(85)).toBe("text-ok");
  });

  it("should return warn for scores >= 40 and < 70", () => {
    expect(scoreColor(40)).toBe("text-warn");
    expect(scoreColor(69)).toBe("text-warn");
    expect(scoreColor(55)).toBe("text-warn");
  });

  it("should return fault for scores < 40", () => {
    expect(scoreColor(39)).toBe("text-fault");
    expect(scoreColor(0)).toBe("text-fault");
    expect(scoreColor(20)).toBe("text-fault");
  });
});

describe("scoreBgColor", () => {
  it("should return ok bg for scores >= 70", () => {
    expect(scoreBgColor(70)).toContain("bg-ok/15");
    expect(scoreBgColor(70)).toContain("border-ok/30");
  });

  it("should return warn bg for scores >= 40 and < 70", () => {
    expect(scoreBgColor(40)).toContain("bg-warn/15");
    expect(scoreBgColor(69)).toContain("border-warn/30");
  });

  it("should return fault bg for scores < 40", () => {
    expect(scoreBgColor(0)).toContain("bg-fault/15");
    expect(scoreBgColor(39)).toContain("border-fault/30");
  });
});
