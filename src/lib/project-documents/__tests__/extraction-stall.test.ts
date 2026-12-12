/**
 * EBATT-927 (W1-6): the stall vocabulary. An `extracting` row is stalled only
 * once its epoch-seconds `updated_at` is at least EXTRACTION_STALL_MS behind the
 * request clock; every other stored status is never stalled. Imports the real
 * module; no mocks.
 */
import { describe, expect, it } from "vitest";

import {
  EXTRACTION_STALLED_CODE,
  EXTRACTION_STALL_MS,
  isExtractionStalled,
} from "@/lib/project-documents/extraction-failure";

/** Whole seconds, so `updatedAtSeconds * 1000` is exact. */
const NOW_MS = 1_700_000_000_000;
const NOW_SECONDS = NOW_MS / 1000;

describe("isExtractionStalled", () => {
  it("should be false 599 s old, true at the 600 s boundary and beyond", () => {
    expect(isExtractionStalled("extracting", NOW_SECONDS - 599, NOW_MS)).toBe(false);
    expect(isExtractionStalled("extracting", NOW_SECONDS - 600, NOW_MS)).toBe(true);
    expect(isExtractionStalled("extracting", NOW_SECONDS - 601, NOW_MS)).toBe(true);
  });

  it("should never stall a row that is not extracting, however old it is", () => {
    for (const status of ["review", "error", "pending", "confirmed", "rejected"]) {
      expect(isExtractionStalled(status, NOW_SECONDS - 86_400, NOW_MS)).toBe(false);
    }
  });

  it("should not stall an updated_at in the future", () => {
    expect(isExtractionStalled("extracting", NOW_SECONDS + 600, NOW_MS)).toBe(false);
  });

  it("should name the 10-minute limit and the derived code", () => {
    expect(EXTRACTION_STALL_MS).toBe(600_000);
    expect(EXTRACTION_STALLED_CODE).toBe("extraction_stalled");
  });
});
