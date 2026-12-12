/**
 * Integration tests for advancedBatterySearch normalization pre-processing.
 * Resolves EBATT-006D Reviewer MEDIUM-2.
 *
 * The advancedBatterySearch AI tool normalizes chemistry and applicationType
 * via normalizeTerm() before passing to selectBatteries(). This test suite
 * verifies the normalization path matches what the tool does.
 */
import { describe, it, expect } from "vitest";
import { normalizeTerm, normalizeSearchParams } from "@/lib/batteries/normalizer";

describe("advancedBatterySearch normalization integration", () => {
  // The tool accepts enum values like "VRLA", "LiFePO4" directly, but also
  // resolves natural language via normalizeTerm(). These tests verify the
  // resolution path that feeds selectBatteries().

  describe("chemistry normalization for search", () => {
    it("should pass through valid chemistry enum 'VRLA' unchanged", () => {
      const result = normalizeTerm("VRLA");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.field).toBe("chemistry");
      expect(result.mapTo?.value).toBe("VRLA");
    });

    it("should normalize 'agm' to VRLA for search", () => {
      const result = normalizeTerm("agm");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.field).toBe("chemistry");
      expect(result.mapTo?.value).toBe("VRLA");
    });

    it("should normalize 'sealed lead-acid' to VRLA for search", () => {
      const result = normalizeTerm("sealed lead-acid");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.value).toBe("VRLA");
    });

    it("should normalize 'lfp' to LiFePO4 for search", () => {
      const result = normalizeTerm("lfp");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.value).toBe("LiFePO4");
    });
  });

  describe("applicationType normalization for search", () => {
    it("should normalize 'data center' to ups for search", () => {
      const result = normalizeTerm("data center");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.field).toBe("applicationType");
      expect(result.mapTo?.value).toBe("ups");
    });

    it("should normalize 'solar' to renewable for search", () => {
      const result = normalizeTerm("solar");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.value).toBe("renewable");
    });

    it("should normalize 'cell tower' to telecom for search", () => {
      const result = normalizeTerm("cell tower");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.value).toBe("telecom");
    });

    it("should pass through 'substation' as already canonical", () => {
      const result = normalizeTerm("substation");
      expect(result.matched).toBe(true);
      expect(result.mapTo?.value).toBe("substation");
    });
  });

  describe("normalizeSearchParams combined normalization", () => {
    it("should normalize both chemistry and applicationType together", () => {
      const result = normalizeSearchParams({
        chemistry: "agm",
        applicationType: "data center",
      });
      expect(result.chemistry).toBe("VRLA");
      expect(result.applicationType).toBe("ups");
      expect(result.normalizedFrom?.chemistry).toContain("agm");
      expect(result.normalizedFrom?.applicationType).toContain("data center");
    });

    it("should normalize voltage string to number", () => {
      const result = normalizeSearchParams({
        chemistry: "VRLA",
        systemVoltage: "48vdc",
      });
      expect(result.chemistry).toBe("VRLA");
      expect(result.systemVoltage).toBe(48);
    });

    it("should normalize all fields together", () => {
      const result = normalizeSearchParams({
        chemistry: "sealed lead acid",
        applicationType: "server room",
        systemVoltage: "480v",
        formFactor: "rack mount",
      });
      expect(result.chemistry).toBe("VRLA");
      expect(result.applicationType).toBe("ups");
      expect(result.systemVoltage).toBe(480);
      expect(result.formFactor).toBe("rack_mount");
    });

    it("should return no normalizedFrom when values already canonical", () => {
      const result = normalizeSearchParams({
        chemistry: "VRLA",
        applicationType: "substation",
        systemVoltage: 125,
      });
      expect(result.normalizedFrom).toBeUndefined();
    });
  });
});
