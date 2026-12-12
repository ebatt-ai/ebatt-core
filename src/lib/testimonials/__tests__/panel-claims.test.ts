/**
 * EBATT-970 Sprint 3 (SPEC §8.1 cases 23-27): the pure claim-segment splitter. No DOM and no
 * mocks; out-of-range and overlapping spans are discarded and the segments always reassemble
 * into the author's words.
 */
import { describe, expect, it } from "vitest";
import { claimSegments } from "../panel-claims";
import type { ClaimClass, ClaimMatch } from "../claims";

function claim(claimClass: ClaimClass, start: number, end: number): ClaimMatch {
  return { class: claimClass, start, end, text: "" };
}

describe("EBATT-970 Sprint 3 — claimSegments", () => {
  it("case 23: no matches returns the whole body as one plain segment", () => {
    const words = "the IEEE 485 sizing walked me through every factor";
    expect(claimSegments(words, [])).toEqual([{ text: words, claimClass: null }]);
  });

  it("case 24: one match splits into a plain prefix, the mark and a plain suffix", () => {
    const words = "we passed inspection today";
    const start = words.indexOf("passed inspection");
    const segments = claimSegments(words, [
      claim("compliance", start, start + "passed inspection".length),
    ]);
    expect(segments).toEqual([
      { text: "we ", claimClass: null },
      { text: "passed inspection", claimClass: "compliance" },
      { text: " today", claimClass: null },
    ]);
  });

  it("case 25: out-of-order matches are sorted and bad spans are dropped", () => {
    const words = "alpha beta gamma";
    const segments = claimSegments(words, [
      claim("superlatives", 11, 16),
      claim("safety", 2, 7),
      claim("compliance", -1, 3),
      claim("savings", 1.5, 3),
      claim("names", 0, words.length + 1),
      claim("compliance", 0, 5),
    ]);
    expect(segments).toEqual([
      { text: "alpha", claimClass: "compliance" },
      { text: " beta ", claimClass: null },
      { text: "gamma", claimClass: "superlatives" },
    ]);
    expect(segments.map((segment) => segment.text).join("")).toBe(words);
  });

  it("case 26: adjacent matches produce no empty plain segment", () => {
    const segments = claimSegments("abcd", [
      claim("compliance", 0, 2),
      claim("safety", 2, 4),
    ]);
    expect(segments).toEqual([
      { text: "ab", claimClass: "compliance" },
      { text: "cd", claimClass: "safety" },
    ]);
    expect(segments).toHaveLength(2);
  });

  it("case 26: a multi-line body keeps its newline in the plain segment", () => {
    const words = "line one\nline two";
    const start = words.indexOf("line two");
    const segments = claimSegments(words, [claim("superlatives", start, words.length)]);
    expect(segments).toEqual([
      { text: "line one\n", claimClass: null },
      { text: "line two", claimClass: "superlatives" },
    ]);
  });

  it("case 27: empty words return one empty plain segment", () => {
    expect(claimSegments("", [])).toEqual([{ text: "", claimClass: null }]);
  });
});
