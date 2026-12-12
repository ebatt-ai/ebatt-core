/**
 * EBATT-230 Sprint 1 §8.1.B — regional-compliance.
 * Pure-function lookup; tests cover canonical-reference content for the 5
 * supported countries, null fallback for unknown codes, and defensive handling
 * of null/undefined/empty/lowercase input per §4.3 case-insensitive contract.
 *
 * EBATT-642 adds the NZ EWRB/CoC cases and byte-pins the AU strings.
 */
import { describe, it, expect } from "vitest";
import { getComplianceNote } from "@/lib/regional-compliance";

const CANONICAL_REFERENCES: Record<
  "AU" | "NZ" | "US" | "GB" | "DE",
  RegExp
> = {
  AU: /AS\/NZS 4777/,
  NZ: /AS\/NZS 4777/,
  US: /UL 9540/,
  GB: /BS 7671/,
  DE: /VDE-AR-N 4100/,
};

describe("getComplianceNote — canonical references", () => {
  it("returns non-null strings for all 5 supported countries × 2 install paths (10 lookups)", () => {
    for (const cc of Object.keys(CANONICAL_REFERENCES) as Array<
      keyof typeof CANONICAL_REFERENCES
    >) {
      const pro = getComplianceNote(cc, "professional");
      const diy = getComplianceNote(cc, "diy");
      expect(pro, `${cc} professional`).not.toBeNull();
      expect(diy, `${cc} diy`).not.toBeNull();
      // The professional-install string is the strict path: every country must
      // cite its canonical reference. DIY strings sometimes drop the reference
      // in favour of permit/inspection language (e.g. US per spec §2.5), so we
      // only assert the reference appears in either pro OR diy for each country.
      expect(pro, `${cc} professional missing canonical ref`).toMatch(
        CANONICAL_REFERENCES[cc],
      );
      const refMatchesEither =
        CANONICAL_REFERENCES[cc].test(pro ?? "") ||
        CANONICAL_REFERENCES[cc].test(diy ?? "");
      expect(refMatchesEither, `${cc} canonical ref absent from both paths`).toBe(true);
    }
  });
});

describe("getComplianceNote — unknown country", () => {
  it("returns null for an unknown country code 'XX'", () => {
    expect(getComplianceNote("XX", "professional")).toBeNull();
    expect(getComplianceNote("XX", "diy")).toBeNull();
  });
});

// Byte-pinned AU strings as they shipped at 01dc608c5 (EBATT-642 must not change
// them). Kept as named constants so a diff to the AU text is a test failure.
const AU_PROFESSIONAL_AT_01DC608C =
  "Grid-connect installs require a CEC-accredited installer (AS/NZS 4777). Contact a local CEC member.";
const AU_DIY_AT_01DC608C =
  "DIY component prices below; you are responsible for compliance with AS/NZS 4777 and CEC accreditation. Consult a licensed electrician in your jurisdiction.";

describe("getComplianceNote — EBATT-642 NZ EWRB/CoC", () => {
  it("should name EWRB registration and the CoC in the NZ professional note", () => {
    const note = getComplianceNote("NZ", "professional");
    expect(note).not.toBeNull();
    expect(note).toMatch(/EWRB/);
    expect(note).toMatch(/Certificate of Compliance \(CoC\)/);
    expect(note).toMatch(/Electricity \(Safety\) Regulations 2010/);
    expect(note).toMatch(/AS\/NZS 4777/);
    expect(note).not.toMatch(/CEC/);
  });

  it("should name EWRB registration and the CoC in the NZ DIY note", () => {
    const note = getComplianceNote("NZ", "diy");
    expect(note).not.toBeNull();
    expect(note).toMatch(/EWRB/);
    expect(note).toMatch(/Certificate of Compliance \(CoC\)/);
    expect(note).toMatch(/Electricity \(Safety\) Regulations 2010/);
    expect(note).toMatch(/AS\/NZS 4777/);
    expect(note).not.toMatch(/CEC/);
  });

  it("should leave the AU notes unchanged", () => {
    const professional = getComplianceNote("AU", "professional");
    const diy = getComplianceNote("AU", "diy");
    expect(professional).toBe(AU_PROFESSIONAL_AT_01DC608C);
    expect(diy).toBe(AU_DIY_AT_01DC608C);
    expect(professional).toMatch(/CEC/);
    expect(diy).toMatch(/CEC/);
  });

  it("should end every DIY note with the jurisdiction sentence", () => {
    for (const cc of ["AU", "NZ", "US", "GB", "DE"]) {
      expect(
        getComplianceNote(cc, "diy")?.endsWith(
          "Consult a licensed electrician in your jurisdiction.",
        ),
        cc,
      ).toBe(true);
    }
  });

  it('should resolve lowercase "nz" to the NZ entry', () => {
    const lower = getComplianceNote("nz", "diy");
    expect(lower).not.toBeNull();
    expect(lower).toBe(getComplianceNote("NZ", "diy"));
  });
});

describe("getComplianceNote — defensive input handling", () => {
  it("returns null for null/undefined/empty inputs and does not throw", () => {
    expect(getComplianceNote(null)).toBeNull();
    expect(getComplianceNote(undefined)).toBeNull();
    expect(getComplianceNote("")).toBeNull();
    expect(getComplianceNote(null, "diy")).toBeNull();
  });

  it("normalises lowercase country codes (case-insensitive per §4.3)", () => {
    const upper = getComplianceNote("AU", "professional");
    const lower = getComplianceNote("au", "professional");
    expect(lower).toBe(upper);
    expect(lower).not.toBeNull();
  });
});
