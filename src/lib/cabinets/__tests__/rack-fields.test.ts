/**
 * EBATT-297 Sprint 1 — rack fields unit tests.
 *
 * Covers spec §5 Sprint 1 test cases 1–5: the parseTierDepthPositions
 * decoder contract (returns null, never throws) and the dormant
 * is_open_frame/review_status query-param schema entries.
 */
import { describe, it, expect } from "vitest";
import { parseTierDepthPositions } from "@/lib/cabinets/types";
import {
  listCabinetsQuerySchema,
  searchCabinetsQuerySchema,
} from "@/lib/cabinets/schemas";

describe("parseTierDepthPositions", () => {
  it("should decode a valid JSON int array matching tier_count", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "[1,1,1]", tier_count: 3 }),
    ).toEqual([1, 1, 1]);
  });

  it("should return null for a NULL value", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: null, tier_count: 3 }),
    ).toBeNull();
  });

  it("should return null for malformed JSON", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "[1,1", tier_count: 2 }),
    ).toBeNull();
  });

  it("should return null for non-array JSON", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "3", tier_count: 3 }),
    ).toBeNull();
  });

  it("should return null when array length disagrees with tier_count", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "[1,1,1]", tier_count: 2 }),
    ).toBeNull();
  });

  it("should return null for a value of 0", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "[0,1]", tier_count: 2 }),
    ).toBeNull();
  });

  it("should return null for a value of 3", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "[3,1]", tier_count: 2 }),
    ).toBeNull();
  });

  it("should return null for a non-integer entry", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "[1.5,1]", tier_count: 2 }),
    ).toBeNull();
  });

  it("should skip the length check when tier_count is null", () => {
    expect(
      parseTierDepthPositions({ tier_depth_positions: "[1,2]", tier_count: null }),
    ).toEqual([1, 2]);
  });
});

describe("listCabinetsQuerySchema is_open_frame", () => {
  it("should accept is_open_frame 'true'", () => {
    expect(listCabinetsQuerySchema.safeParse({ is_open_frame: "true" }).success).toBe(true);
  });

  it("should accept is_open_frame 'all'", () => {
    expect(listCabinetsQuerySchema.safeParse({ is_open_frame: "all" }).success).toBe(true);
  });

  it("should accept an empty query", () => {
    expect(listCabinetsQuerySchema.safeParse({}).success).toBe(true);
  });

  it("should reject is_open_frame '1'", () => {
    expect(listCabinetsQuerySchema.safeParse({ is_open_frame: "1" }).success).toBe(false);
  });
});

describe("searchCabinetsQuerySchema review_status", () => {
  it("should accept review_status 'verified'", () => {
    expect(searchCabinetsQuerySchema.safeParse({ review_status: "verified" }).success).toBe(true);
  });

  it("should reject review_status 'approved'", () => {
    expect(searchCabinetsQuerySchema.safeParse({ review_status: "approved" }).success).toBe(false);
  });
});
