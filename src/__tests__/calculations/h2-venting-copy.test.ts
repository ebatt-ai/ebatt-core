/**
 * EBATT-821 T1–T3: pin every literal and helper of the single client-safe copy
 * module (src/lib/calculations/shared/h2-venting-copy.ts). A changed literal
 * fails here before a surface can drift.
 *
 * This file imports ONLY the copy module — no engine import, so no
 * `server-only` mock is needed (EBATT-709). The engine-behaviour case (exactly
 * one floor note when floored, none above) stays in
 * h2-aperture-floor-unsourced.test.ts, which already mocks `server-only`.
 */
import { describe, it, expect } from "vitest";

import {
  APERTURE_FLOOR_NOTE,
  CERTIFICATE_TITLE,
  CONCENTRATION_BASIS_NOTE,
  DOWNLOAD_BUTTON_LABEL,
  HYDROGEN_PRODUCTION_NOTE,
  NEUTRAL_HYDROGEN_CONCENTRATION_ROW,
  NEUTRAL_VENTILATION_TYPE_ROW,
  SAFETY_DISTANCE_CAVEAT,
  SAFETY_DISTANCE_LABEL,
  SAFETY_MARGIN_BASIS,
  STACK_EFFECT_NOTE,
  VERIFICATION_FOOTER,
  capacityBasisLabel,
  capacityBasisNote,
  capacityBasisPlain,
} from "@/lib/calculations/shared/h2-venting-copy";

describe("EBATT-821 hydrogen venting copy", () => {
  it("T1: APERTURE_FLOOR_NOTE carries the OD-1 floor disclosure and not the retired sentence", () => {
    expect(APERTURE_FLOOR_NOTE).toContain("100 cm²");
    expect(APERTURE_FLOOR_NOTE).toContain("as its own floor");
    expect(APERTURE_FLOOR_NOTE).toContain("sets no minimum");
    expect(APERTURE_FLOOR_NOTE).not.toContain("no source for that figure is recorded");
  });

  it("T2: every copy constant equals its owner-decision literal", () => {
    expect(APERTURE_FLOOR_NOTE).toBe(
      "eBatt applies a 100 cm² minimum free area as its own floor; EN 50272-2:2001 cl. 8.3 requires A = 28·Q and sets no minimum.",
    );
    expect(STACK_EFFECT_NOTE).toBe(
      "eBatt method beyond EN 50272-2 (stack effect); the cl. 8.3 figure is shown alongside.",
    );
    expect(CONCENTRATION_BASIS_NOTE).toBe(
      "Ventilation sized per EN 50272-2:2001 cl. 8.2: dilution below 4% (v = 24) with general safety factor s = 5.",
    );
    expect(HYDROGEN_PRODUCTION_NOTE).toBe(
      "Includes Table 1's safety factor f_s = 5; not the expected hydrogen generation.",
    );
    expect(SAFETY_MARGIN_BASIS).toBe(
      "above eBatt's 100 cm² floor (cl. 8.3 sets no minimum)",
    );
    expect(CERTIFICATE_TITLE).toBe(
      "EN 50272-2:2001 Ventilation Calculation Certificate",
    );
    expect(DOWNLOAD_BUTTON_LABEL).toBe("Download Calculation Certificate");
    expect(VERIFICATION_FOOTER).toBe(
      "Verified against 10 worked cases, 26 Nov 2026",
    );
    expect(NEUTRAL_HYDROGEN_CONCENTRATION_ROW).toBe(
      "Install ventilation of at least Q to keep hydrogen below 4% (cl. 8.2) — confirm on site",
    );
    expect(NEUTRAL_VENTILATION_TYPE_ROW).toBe(
      "Confirm the ventilation type suits the room — not assessed by this calculator",
    );
  });

  it("T3: the cl. 8.2 capacity basis helpers split lead-acid (C₁₀) from NiCad (C₅)", () => {
    for (const leadAcid of ["VRLA", "VLA"]) {
      expect(capacityBasisLabel(leadAcid)).toBe("C₁₀");
      expect(capacityBasisPlain(leadAcid)).toBe("C10");
      expect(capacityBasisNote(leadAcid)).toBe(
        "C₁₀ at 1.80 V/cell (EN 50272-2:2001 cl. 8.2)",
      );
    }

    expect(capacityBasisLabel("NiCad")).toBe("C₅");
    expect(capacityBasisPlain("NiCad")).toBe("C5");
    expect(capacityBasisNote("NiCad")).toBe(
      "C₅ at 1.00 V/cell (EN 50272-2:2001 cl. 8.2)",
    );
  });

  it("T7: the safety-distance label and caveat are pinned verbatim and stay ASCII", () => {
    expect(SAFETY_DISTANCE_LABEL).toBe(
      "Safety distance d (cl. 8.7, Annex B; N = 1)",
    );
    expect(SAFETY_DISTANCE_CAVEAT).toBe(
      "For monoblocs, multiply by the cube root of N, where N = cells per monobloc.",
    );
    // The react-pdf Helvetica face does not reliably render non-ASCII glyphs.
    const isAscii = (s: string) => [...s].every((c) => c.charCodeAt(0) < 128);
    expect(isAscii(SAFETY_DISTANCE_LABEL + SAFETY_DISTANCE_CAVEAT)).toBe(true);
  });
});
