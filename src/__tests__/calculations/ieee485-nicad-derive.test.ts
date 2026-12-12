/**
 * EBATT-946 Sprint 2 — unit pins for the NiCd C.1 derivation and the shared
 * datasheet-curve helper.
 *
 * SUBJECT: `kt-nicad-derive.ts` (Annex C equation C.1, anchor C5) and the
 * shared `deriveCurve` in `kt-datasheet-curve.ts` that it delegates to.
 *
 * Pins, in order: the C.1 identity at the rated end voltage; that C.1 derates
 * above it rather than forcing the 5-hour fraction to 1; that no nameplate
 * column is read; the gate order; that the C5 anchor is 300, not the lead-acid
 * 480; the two note constants and their prefix discriminator; and the shared
 * helper's own gates with the 480-minute own-row rule.
 *
 * Fixture verdicts: the series below are hand-derived against
 * `classifyRateSeries` (delivered Ah rising, spread above
 * `CONSTANT_AH_TOLERANCE`), so a happy-path case cannot silently become a
 * refusal. Case 4 asserts the detector's own reason rather than a copy.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The modules under test carry `import 'server-only'`, which throws outside a
// react-server condition. MUST precede the subject imports (precedent:
// ieee485-datasheet-derive.test.ts:24-27).
vi.mock("server-only", () => ({}));

import {
  deriveNicadCurve,
  NICAD_ANCHOR_MINUTES,
  NICAD_IEEE1115_DATASHEET_NOTE,
  NICAD_IEEE1115_KT_BASIS,
} from "@/lib/calculations/server/tables/kt-nicad-derive";
import { deriveCurve } from "@/lib/calculations/server/tables/kt-datasheet-curve";
import { classifyRateSeries } from "@/lib/batteries/discharge-provenance";
import {
  CELL_SPECIFIC_FACTOR_NOTE_PREFIX,
  disclosesCellSpecificFactor,
} from "@/lib/calculations/shared/capacity-rating-basis";

/** EBL10-like fictional series at the rated 1.00 V end voltage. Delivered Ah
 * [270, 324, 360], rising, spread 0.25 -> `measured`. */
const RATED_GROUP: Record<string, number> = { "60": 4.5, "180": 1.8, "300": 1.2 };

/** A higher end voltage. Delivered Ah [252, 306, 330], rising -> `measured`. */
const DERATED_GROUP: Record<string, number> = { "60": 4.2, "180": 1.7, "300": 1.1 };

/** C/t fill-in: delivered Ah constant at 100 -> `derived`, refused by Gate 2. */
const CONSTANT_AH_GROUP: Record<string, number> = { "60": 100, "240": 25, "480": 12.5 };

/** Measured, but carrying a 480-minute row and no 300-minute row. */
const LONG_GROUP: Record<string, number> = { "60": 4.5, "180": 1.8, "480": 1 };

/** The printed C5 rated capacity that makes RATED_GROUP's 300-minute row unity. */
const RATED_AH = 6;

const NICAD_SOURCE = readFileSync(
  join(process.cwd(), "src/lib/calculations/server/tables/kt-nicad-derive.ts"),
  "utf-8",
);

function expectOk(result: ReturnType<typeof deriveNicadCurve>) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}: ${result.detail}`);
  return result.curve;
}

describe("EBATT-946 Sprint 2 — NiCd C.1 derivation and shared curve helper", () => {
  it("case 1: C.1 identity at the rated end voltage", () => {
    const curve = expectOk(
      deriveNicadCurve({ "1.0": RATED_GROUP }, 1.0, RATED_AH),
    );
    expect(curve.fractions[60]).toBe(0.75);
    expect(curve.fractions[180]).toBe(0.9);
    expect(curve.fractions[300]).toBe(1);
    expect(curve.anchorMinutes).toBe(300);
    expect(curve.endVoltageVpc).toBe(1.0);
    expect(curve.pointCount).toBe(3);
  });

  it("case 2: C.1 derates above the rated end voltage", () => {
    const derated = expectOk(
      deriveNicadCurve({ "1.10": DERATED_GROUP }, 1.1, RATED_AH),
    );
    expect(derated.fractions[300]).toBeLessThan(1);
    expect(derated.fractions[300]).toBeCloseTo((1.1 * 300) / 60 / 6, 12);

    // The same group normalised by its own 300-minute row x 5 is unity at 5 h.
    const ownRowEquivalent = expectOk(
      deriveNicadCurve({ "1.10": DERATED_GROUP }, 1.1, 1.1 * 5),
    );
    expect(ownRowEquivalent.fractions[300]).toBeCloseTo(1, 12);
  });

  it("case 3: no nameplate read — ratedAh is an explicit parameter", () => {
    expect(deriveNicadCurve.length).toBe(3);
    expect(NICAD_SOURCE).not.toContain("nominal_capacity_ah");
    expect(NICAD_SOURCE).not.toContain("getBatteryById");
    expect(NICAD_SOURCE).not.toContain("batteries/queries");
  });

  it("case 4: gate order — EODV, then measured, then a usable rated capacity", () => {
    const noGroup = deriveNicadCurve({ "1.10": RATED_GROUP }, 1.0, RATED_AH);
    expect(noGroup.ok).toBe(false);
    if (noGroup.ok) throw new Error("expected no-matching-eodv-group");
    expect(noGroup.reason).toBe("no-matching-eodv-group");

    const synthetic = deriveNicadCurve({ "1.0": CONSTANT_AH_GROUP }, 1.0, 100);
    expect(synthetic.ok).toBe(false);
    if (synthetic.ok) throw new Error("expected series-not-measured");
    expect(synthetic.reason).toBe("series-not-measured");
    expect(synthetic.detail).toBe(classifyRateSeries(CONSTANT_AH_GROUP).reason);

    for (const ratedAh of [Number.NaN, 0, -1]) {
      const badRated = deriveNicadCurve({ "1.0": RATED_GROUP }, 1.0, ratedAh);
      expect(badRated.ok).toBe(false);
      if (badRated.ok) throw new Error(`expected no-anchor-row for ratedAh ${ratedAh}`);
      expect(badRated.reason).toBe("no-anchor-row");
    }
  });

  it("case 5: the C5 anchor is 300, not the lead-acid 480", () => {
    expect(NICAD_ANCHOR_MINUTES).toBe(300);
    expect(expectOk(deriveNicadCurve({ "1.0": RATED_GROUP }, 1.0, RATED_AH)).anchorMinutes).toBe(300);

    // Under C.1 every printed duration is a point; no 300-minute row is required.
    const noC5Row = expectOk(deriveNicadCurve({ "1.0": LONG_GROUP }, 1.0, RATED_AH));
    expect(noC5Row.anchorMinutes).toBe(300);
    expect(noC5Row.measuredRange.maxMinutes).toBe(480);
    expect(noC5Row.fractions[480]).toBeCloseTo((1 * 480) / 60 / 6, 12);
  });

  it("case 6: notes — the prefix discriminator and the IEEE 1115 citations", () => {
    expect(NICAD_IEEE1115_DATASHEET_NOTE.startsWith(CELL_SPECIFIC_FACTOR_NOTE_PREFIX)).toBe(true);
    expect(
      disclosesCellSpecificFactor({ complianceNotes: [NICAD_IEEE1115_DATASHEET_NOTE] }),
    ).toBe(true);
    expect(NICAD_IEEE1115_KT_BASIS).toContain("IEEE Std 1115-2025");
    expect(NICAD_IEEE1115_KT_BASIS).toContain("6.5.2");
    expect(NICAD_IEEE1115_KT_BASIS).toContain("C.1");
    expect(NICAD_IEEE1115_DATASHEET_NOTE).toContain("C.1");
    expect(NICAD_IEEE1115_DATASHEET_NOTE.endsWith(
      "(IEEE 1115-2025 Annex C, C.2): the datasheet does not state its charging basis.",
    )).toBe(true);
    for (const note of [NICAD_IEEE1115_KT_BASIS, NICAD_IEEE1115_DATASHEET_NOTE]) {
      expect(note).not.toContain("IEEE Std 485");
      expect(note).not.toContain("IEEE 485");
    }
  });

  it("case 7: the anchor constant is an exported number used as anchorMinutes", () => {
    const anchor: number = NICAD_ANCHOR_MINUTES;
    expect(anchor).toBe(300);
    const curve = expectOk(deriveNicadCurve({ "1.0": RATED_GROUP }, 1.0, RATED_AH));
    expect(curve.anchorMinutes).toBe(anchor);
  });

  it("case 8: the shared helper's own gates under the 480-minute own-row rule", () => {
    const ownRow = { kind: "own-row", minutes: 480 } as const;

    const noGroup = deriveCurve({ "1.85": RATED_GROUP }, 1.75, ownRow);
    expect(noGroup.ok).toBe(false);
    if (noGroup.ok) throw new Error("expected no-matching-eodv-group");
    expect(noGroup.reason).toBe("no-matching-eodv-group");

    const synthetic = deriveCurve({ "1.75": CONSTANT_AH_GROUP }, 1.75, ownRow);
    expect(synthetic.ok).toBe(false);
    if (synthetic.ok) throw new Error("expected series-not-measured");
    expect(synthetic.reason).toBe("series-not-measured");

    const noAnchor = deriveCurve({ "1.75": RATED_GROUP }, 1.75, ownRow);
    expect(noAnchor.ok).toBe(false);
    if (noAnchor.ok) throw new Error("expected no-anchor-row");
    expect(noAnchor.reason).toBe("no-anchor-row");

    const ok = deriveCurve(
      { "1.75": { "60": 90, "240": 27.5, "480": 15 } },
      1.75,
      ownRow,
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error(`expected ok, got ${ok.reason}`);
    expect(ok.curve.anchorMinutes).toBe(480);
    expect(ok.curve.fractions[480]).toBe(1);
  });
});
