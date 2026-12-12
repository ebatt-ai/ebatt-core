/**
 * EBATT-805 Sprint 1 — the shared Incoterms 2020 vocabulary and the OD-6 display labels.
 */
import { describe, expect, it } from "vitest";
import {
  ASSUMED_INCOTERM_LABEL,
  INCOTERMS,
  ORIGIN_COUNTRY_PATTERN,
  UNKNOWN_ORIGIN_LABEL,
  displayIncoterm,
  displayOriginCountry,
  isIncoterm,
} from "@/lib/quotes/incoterms";

describe("INCOTERMS", () => {
  it("should declare the eleven Incoterms 2020 codes", () => {
    expect(INCOTERMS).toHaveLength(11);
    expect(INCOTERMS).toContain("FOB");
    expect(INCOTERMS).toContain("CIF");
    expect(new Set(INCOTERMS).size).toBe(11);
  });
});

describe("isIncoterm", () => {
  it("should accept a stored code and reject wrong case or an unknown code", () => {
    expect(isIncoterm("CIF")).toBe(true);
    expect(isIncoterm("cif")).toBe(false);
    expect(isIncoterm("XYZ")).toBe(false);
  });
});

describe("displayIncoterm", () => {
  it("should return the stored term unchanged", () => {
    expect(displayIncoterm("CIF")).toBe("CIF");
  });

  it("should label a null or undefined legacy value as assumed, never as a stored term", () => {
    expect(displayIncoterm(null)).toBe("FOB (assumed)");
    expect(displayIncoterm(undefined)).toBe("FOB (assumed)");
    expect(ASSUMED_INCOTERM_LABEL).toBe("FOB (assumed)");
  });
});

describe("displayOriginCountry", () => {
  it("should return the stored code unchanged", () => {
    expect(displayOriginCountry("CN")).toBe("CN");
  });

  it("should label a null or undefined legacy value as unknown", () => {
    expect(displayOriginCountry(null)).toBe("unknown");
    expect(displayOriginCountry(undefined)).toBe("unknown");
    expect(UNKNOWN_ORIGIN_LABEL).toBe("unknown");
  });
});

describe("ORIGIN_COUNTRY_PATTERN", () => {
  it("should accept exactly two upper-case letters", () => {
    expect(ORIGIN_COUNTRY_PATTERN.test("CN")).toBe(true);
    expect(ORIGIN_COUNTRY_PATTERN.test("US")).toBe(true);
  });

  it("should reject lower case, three letters or a mixed value", () => {
    expect(ORIGIN_COUNTRY_PATTERN.test("cn")).toBe(false);
    expect(ORIGIN_COUNTRY_PATTERN.test("CHN")).toBe(false);
    expect(ORIGIN_COUNTRY_PATTERN.test("C1")).toBe(false);
  });
});
