/**
 * EBATT-993 Sprint 1 — the NiCd customer-surface selectors and copy (spec §4.1,
 * S1 test cases 1, 2, 3, 8).
 *
 * Every expectation here is the SHIPPED string, retyped where it pins copy the
 * surfaces print; the two prefix PINS import the engine-side constants they
 * track, so a future wording change fails rather than silently downgrading
 * every report to "not recorded".
 */
import { describe, it, expect, vi } from "vitest";

// The datasheet Kt-basis module lives under `server/` and carries no
// `server-only` itself, but its siblings do; the stub keeps the import safe in
// the node test environment and matches the engine-test idiom.
vi.mock("server-only", () => ({}));

import {
  GENERIC_ESTIMATE_LABEL,
} from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
} from "@/lib/calculations/shared/nicad-method";
import {
  NICAD_METHOD_NOTE_PREFIX,
  NICAD_PRINTED_ROWS_PREFIX,
  NICAD_RATING_BASIS_LABEL,
  NICAD_REPORT_TITLE,
  NICAD_TEMPERATURE_BASIS,
  nicadEngineVersionLabel,
  nicadKtBasisShort,
  nicadMethodLines,
  nicadRatingBasisLine,
  nicadRatingBasisValue,
  nicadReportTitle,
  nicadResultCarriesMethod,
} from "@/lib/calculations/shared/nicad-surfaces";
import { IEEE485_ENGINE_VERSION } from "@/lib/calculations/shared/constants-public";
import { NICAD_IEEE1115_KT_BASIS } from "@/lib/calculations/server/tables/kt-nicad-derive";
import type { CapacityRatingBasis } from "@/lib/calculations/shared/types";

const BASIS_5_20: CapacityRatingBasis = {
  rateHours: 5,
  refTempC: 20,
  endCellVoltage: 1,
  endVoltageAppliedToCapacity: true,
};
const BASIS_8_20: CapacityRatingBasis = {
  rateHours: 8,
  refTempC: 20,
  endCellVoltage: null,
  endVoltageAppliedToCapacity: false,
};

describe("EBATT-993 nicadRatingBasisValue", () => {
  it("should print C5, 20 °C only for the printed-row basis", () => {
    expect(nicadRatingBasisValue({ capacityRatingBasis: BASIS_5_20 })).toBe(
      NICAD_RATING_BASIS_LABEL,
    );
    expect(NICAD_RATING_BASIS_LABEL).toBe("C5, 20 °C");
  });

  it("should print the field's own rate for a table-governed basis", () => {
    expect(nicadRatingBasisValue({ capacityRatingBasis: BASIS_8_20 })).toBe(
      "8-hour rate at 20 °C",
    );
  });

  it("should print not recorded for an absent basis", () => {
    expect(nicadRatingBasisValue({ capacityRatingBasis: undefined })).toBe(
      "not recorded",
    );
  });

  it("should wrap the value in the Rating basis sentence", () => {
    expect(nicadRatingBasisLine({ capacityRatingBasis: BASIS_5_20 })).toBe(
      "Rating basis: C5, 20 °C.",
    );
  });
});

describe("EBATT-993 nicadKtBasisShort", () => {
  it("should name the printed rows when the first note carries the engine prefix", () => {
    expect(
      nicadKtBasisShort({ complianceNotes: [NICAD_IEEE1115_KT_BASIS] }),
    ).toContain("this product's printed discharge rows");
  });

  it("should name the generic table when the first note is the owner label", () => {
    expect(nicadKtBasisShort({ complianceNotes: [GENERIC_ESTIMATE_LABEL] })).toBe(
      "Capacity rating factor: the shipped generic NiCd table, whose source is not recorded.",
    );
  });

  it("should say not recorded for an empty note list", () => {
    expect(nicadKtBasisShort({ complianceNotes: [] })).toBe(
      "Capacity rating factor: not recorded.",
    );
  });

  it("should pin the printed-rows prefix to the engine's own sentence", () => {
    expect(NICAD_PRINTED_ROWS_PREFIX).toBe(
      "NiCd capacity rating factor from this product's own printed discharge table",
    );
    expect(
      NICAD_IEEE1115_KT_BASIS.startsWith(NICAD_PRINTED_ROWS_PREFIX),
      "kt-nicad-derive.ts's NICAD_IEEE1115_KT_BASIS no longer starts with " +
        "NICAD_PRINTED_ROWS_PREFIX; every datasheet-governed report would " +
        "downgrade to \"not recorded\"",
    ).toBe(true);
  });
});

describe("EBATT-993 nicadMethodLines", () => {
  const DERATING_NOTE =
    "Provisional temperature derating by discharge time for M-type pocket plate cells.";

  it("should say provisional only when the derating-source note is present", () => {
    const without = nicadMethodLines({
      capacityRatingBasis: BASIS_5_20,
      complianceNotes: [NICAD_IEEE1115_KT_BASIS],
    });
    const withNote = nicadMethodLines({
      capacityRatingBasis: BASIS_5_20,
      complianceNotes: [NICAD_IEEE1115_KT_BASIS, DERATING_NOTE],
    });

    expect(withNote[3]).toContain("provisional");
    expect(withNote[3]).toContain("6.3.2");
    expect(without[3]).toBe(
      "No temperature derating governs this result; no credit is taken above the 20 °C basis (6.3.2).",
    );
    // The other three lines are identical between the two cases.
    expect(withNote.slice(0, 3)).toEqual(without.slice(0, 3));
  });

  it("should open with the method, the basis and the rating-factor source", () => {
    expect(
      nicadMethodLines({
        capacityRatingBasis: BASIS_5_20,
        complianceNotes: [NICAD_IEEE1115_KT_BASIS],
      }),
    ).toEqual([
      "NiCd sizing follows IEEE Std 1115-2025: section method (6.5.3).",
      "Rating basis: C5, 20 °C.",
      "Capacity rating factor: this product's printed discharge rows where they are at or below the shipped generic factor (6.5.2, Annex C).",
      "No temperature derating governs this result; no credit is taken above the 20 °C basis (6.3.2).",
    ]);
  });
});

describe("EBATT-993 nicadResultCarriesMethod", () => {
  it("should be true for both EBATT-964 method notes", () => {
    for (const note of [NICAD_METHOD_NOTE_TABLE, NICAD_METHOD_NOTE_DATASHEET]) {
      expect(nicadResultCarriesMethod({ complianceNotes: [note] })).toBe(true);
    }
  });

  it("should be false for the old generic pair and for an empty list", () => {
    expect(
      nicadResultCarriesMethod({
        complianceNotes: [
          GENERIC_ESTIMATE_LABEL,
          "NiCd sizing belongs to IEEE Std 1115, which eBatt does not implement yet.",
        ],
      }),
    ).toBe(false);
    expect(nicadResultCarriesMethod({ complianceNotes: [] })).toBe(false);
    expect(nicadResultCarriesMethod(null)).toBe(false);
  });

  it("should pin the method-note prefix to both shared method notes", () => {
    expect(NICAD_METHOD_NOTE_PREFIX).toBe(
      "NiCd sizing uses the IEEE Std 1115-2025 section method",
    );
    expect(NICAD_METHOD_NOTE_TABLE.startsWith(NICAD_METHOD_NOTE_PREFIX)).toBe(true);
    expect(NICAD_METHOD_NOTE_DATASHEET.startsWith(NICAD_METHOD_NOTE_PREFIX)).toBe(
      true,
    );
  });
});

describe("EBATT-993 NICAD_TEMPERATURE_BASIS (operator amendment 3)", () => {
  it("should name one manufacturer's derating, provisional for other makers", () => {
    // The engine's own note (nicad-method.ts: DERATING_SOURCE_SUFFIX) says the
    // factors are one manufacturer's manual and may not be this maker's data, so
    // the report must not claim "the battery manufacturer's derating".
    expect(NICAD_TEMPERATURE_BASIS).toContain(
      "one manufacturer's published derating by plate type, provisional for other makers",
    );
    expect(NICAD_TEMPERATURE_BASIS).not.toContain("the battery manufacturer's derating");
  });
});

describe("EBATT-993 titles and version label", () => {
  it("should append the draft suffix to the NiCd title", () => {
    expect(nicadReportTitle(false)).toBe(NICAD_REPORT_TITLE);
    expect(nicadReportTitle(true)).toBe(
      `${NICAD_REPORT_TITLE} - Draft Evaluation`,
    );
  });

  it("should keep the release token in the engine version label", () => {
    const release = IEEE485_ENGINE_VERSION.split(" — ")[0];
    const label = nicadEngineVersionLabel();
    expect(label.startsWith(release)).toBe(true);
    expect(label).toContain("IEEE Std 1115-2025 NiCd method");
  });
});
