/**
 * EBATT-993 Sprint 1 — the paid IEEE 485 PDF states the NiCd IEEE Std 1115-2025
 * method, and the VRLA render is byte-identical to the capture taken from the
 * UNEDITED tree (spec §4.2, S1 test cases 4, 5, 6, 7, 9).
 *
 * A real `renderToBuffer` + `unpdf` read-back, not a mock of the renderer. The
 * VRLA case is the FX-1-style control: `fixtures/ieee485-nicd-pdf-vrla-before.json`
 * was captured once, before any production edit, and is NEVER re-captured after
 * one — a difference is a defect in the branch, not in the fixture. The one
 * exception is EBATT-993 Sprint 4 (owner-approved 2026-12-14): the shared
 * `IEEE485_ACCURACY_NOTICE` NiCd sentence changed, and only that sentence was
 * re-pinned here; the longer sentence also reflowed the "Load Descriptions:"
 * label across the page 1/2 footer, with no other textual change.
 */
// @vitest-environment node
import React from "react";
import { describe, it, expect, vi } from "vitest";
import type { DocumentProps } from "@react-pdf/renderer";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

// The datasheet-Kt module lives under `server/`; unrelated to the PDF render,
// but imported so the fixture's notes are the engine's own sentences.
vi.mock("server-only", () => ({}));

import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import type { IEEE485PDFReportProps } from "@/generated/types";
import {
  GENERIC_ENGINEERING_NOTES,
  GENERIC_ESTIMATE_LABEL,
  GENERIC_ESTIMATE_REPORT_TITLE,
} from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
} from "@/lib/calculations/shared/nicad-method";
import {
  NICAD_COMPLIANCE_HEADING,
  NICAD_ENGINEERING_NOTES,
  NICAD_METHOD_HEADING,
  NICAD_REPORT_TITLE,
} from "@/lib/calculations/shared/nicad-surfaces";
import { NICAD_IEEE1115_DATASHEET_NOTE, NICAD_IEEE1115_KT_BASIS } from "@/lib/calculations/server/tables/kt-nicad-derive";
import { REFERENCE_ONLY_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import type {
  CapacityRatingBasis,
  IEEE485Result,
} from "@/lib/calculations/shared/types";
import type { VoltageWindowVerdict } from "@/lib/calculations/shared/voltage-window";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import {
  normalizeVolatilePdfText,
  reportDocument,
  reportProps,
} from "./ieee485-rating-basis-pdf-fixture";

const FIXTURE =
  "src/__tests__/reports/fixtures/ieee485-nicd-pdf-vrla-before.json";
const CAPTURED_FROM = "2a7e4f9d1";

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

const DATASHEET_NOTES: string[] = [
  NICAD_IEEE1115_KT_BASIS,
  NICAD_METHOD_NOTE_DATASHEET,
  "Design margin of 15% applied.",
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
  NICAD_IEEE1115_DATASHEET_NOTE,
];
const TABLE_NOTES: string[] = [
  GENERIC_ESTIMATE_LABEL,
  NICAD_METHOD_NOTE_TABLE,
  "Design margin of 15% applied.",
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
  "No correction for prolonged float charging applied.",
];

interface NicadOverrides {
  readonly basis: CapacityRatingBasis;
  readonly notes: string[];
  readonly temperatureFactor?: number;
  readonly temperature?: number;
  readonly tier?: "draft" | "submission";
  readonly voltageWindow?: VoltageWindowVerdict | null;
}

/** The shared report fixture, swapped to a NiCd result with the given notes. */
function nicadProps(overrides: NicadOverrides): IEEE485PDFReportProps {
  const base = reportProps();
  if (!base.ieee485Result) throw new Error("fixture must carry an ieee485Result");
  const kt = overrides.temperatureFactor ?? 1;
  const result: IEEE485Result = {
    ...base.ieee485Result,
    complianceNotes: overrides.notes,
    capacityRatingBasis: overrides.basis,
    sizingProvenance: "out-of-scope-chemistry",
    temperatureFactor: kt,
    voltageWindow: overrides.voltageWindow ?? null,
  };
  return {
    ...base,
    tier: overrides.tier ?? base.tier,
    batterySpecs: {
      ...base.batterySpecs,
      type: "nicad",
      typeName: "NiCd (Nickel-Cadmium)",
      temperature: overrides.temperature ?? base.batterySpecs.temperature,
    },
    calculations: {
      ...base.calculations,
      temperatureFactors: { ...base.calculations.temperatureFactors, Kt: kt },
    },
    ieee485Result: result,
  };
}

function render(props: IEEE485PDFReportProps): Promise<string> {
  return renderText(
    React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>,
  );
}

/** A hand-built verdict; these cases are about the document, not the engine. */
function verdict(lowerBound: VoltageWindowVerdict["lowerBound"]): VoltageWindowVerdict {
  return {
    basis: { kind: "nominal", cells: 24, reason: "test fixture" },
    minimumCellVoltage: 1.8,
    lowerBound,
    upperBound: null,
    suggestedCellCount: null,
    warnings: [],
    notes: [],
    inputs: {
      endOfDischargeVoltage: 1.75,
      equalizeVoltage: null,
      minOperatingVoltage: 43.2,
      maxChargeVoltage: null,
      cableVoltageDrop: 0,
    },
  };
}
const BREACHED_LOWER: NonNullable<VoltageWindowVerdict["lowerBound"]> = {
  satisfied: false,
  stringVoltage: 42,
  limitVoltage: 43.2,
  marginVolts: -1.2,
  message: "fixture",
};

/** The rendered text between two subsection headings, for a scoped assertion. */
function between(text: string, start: string, end: string): string {
  const at = text.indexOf(start);
  const to = text.indexOf(end);
  return at < 0 || to < 0 ? "" : text.slice(at, to);
}

describe("EBATT-993 NiCd paid PDF — the IEEE 1115 surface", () => {
  it(
    "should print the NiCd title, method block, 1115 notes and four Engineering Notes",
    async () => {
      const text = await render(
        nicadProps({
          basis: BASIS_5_20,
          notes: DATASHEET_NOTES,
          temperatureFactor: 1.18,
        }),
      );

      // NON-VACUITY FIRST.
      expect(text).toContain("Engineering Notes");
      expect(text).toContain("4. Duty Cycle Worksheet");

      expect(text).toContain(NICAD_REPORT_TITLE);
      expect(text).toContain(NICAD_METHOD_HEADING);
      expect(text).toContain("Rating basis: C5, 20 °C");
      expect(text).toContain("6.5.3");
      expect(text).toContain("6.3.2");
      expect(text).toContain(NICAD_COMPLIANCE_HEADING);
      expect(text).toContain("this product's printed discharge rows");
      for (const note of NICAD_ENGINEERING_NOTES) {
        expect(text, `Engineering Note missing: ${note}`).toContain(note);
      }

      // §2.1 and §2.3 each carry the reference-only note for NiCd.
      const s21 = between(text, "2.1 Temperature Margin", "2.2 Aging Factor");
      const s23 = between(text, "2.3 System Efficiency", "2.4 Design Margin");
      expect(s21, "§2.1 slice is empty — did the subsection move?").not.toBe("");
      expect(s23, "§2.3 slice is empty — did the subsection move?").not.toBe("");
      expect(s21).toContain(REFERENCE_ONLY_NOTE);
      expect(s23).toContain(REFERENCE_ONLY_NOTE);

      // The stale/generic strings are gone from the NiCd body.
      expect(text).not.toContain("does not implement yet");
      expect(text).not.toContain("IEEE 485 Table 1");
      expect(text).not.toContain(GENERIC_ESTIMATE_REPORT_TITLE);
      expect(text).not.toContain("Calculation Notes");
      expect(text).not.toContain("Duty-cycle section method (generic estimate)");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print the table-governed basis without ever claiming C5 or the printed rows",
    async () => {
      const text = await render(
        nicadProps({ basis: BASIS_8_20, notes: TABLE_NOTES }),
      );
      expect(text).toContain(NICAD_METHOD_HEADING);
      expect(text).toContain("Rating basis: 8-hour rate at 20 °C");
      expect(text).toContain(
        "the shipped generic NiCd table, whose source is not recorded",
      );
      expect(text).not.toContain("C5, 20 °C");
      expect(text).not.toContain("this product's printed discharge rows");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should branch the §1.1 note on the effective Kt ratio",
    async () => {
      const derated = await render(
        nicadProps({
          basis: BASIS_5_20,
          notes: DATASHEET_NOTES,
          temperatureFactor: 1.18,
        }),
      );
      expect(derated).toContain("Below the 20 °C rating basis");

      const unity = await render(
        nicadProps({ basis: BASIS_5_20, notes: DATASHEET_NOTES }),
      );
      expect(unity).toContain("Effective ratio F_T ÷ F_0 = 1.000");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print the voltage-window check with no IEEE 485 §6.2.2 cite for NiCd",
    async () => {
      const text = await render(
        nicadProps({
          basis: BASIS_5_20,
          notes: DATASHEET_NOTES,
          voltageWindow: verdict(BREACHED_LOWER),
        }),
      );
      expect(text).toContain("Voltage-window check:");
      expect(text).toContain("bottoms at");
      expect(text).not.toContain("IEEE 485 §6.2.2");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should keep the IEEE 485 §6.2.2 voltage-window cite for VRLA (control)",
    async () => {
      const text = await render(
        reportProps(undefined, { voltageWindow: verdict(BREACHED_LOWER) }),
      );
      expect(text).toContain(
        "Voltage-window check (IEEE 485 §6.2.2, ADR-019 (c)):",
      );
      expect(text).not.toContain("Voltage-window check:");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render the generic-estimate layout for a stored pre-964 NiCd result",
    async () => {
      const text = await render(
        nicadProps({
          basis: BASIS_8_20,
          notes: [
            GENERIC_ESTIMATE_LABEL,
            "NiCd sizing belongs to IEEE Std 1115, which eBatt does not implement yet.",
          ],
        }),
      );
      expect(text).toContain(GENERIC_ESTIMATE_REPORT_TITLE);
      // The renderer hyphenates the long sentence ("chemistry-spe- cific"), so
      // assert stable fragments rather than the whole constant.
      expect(text).toContain("K_temp comes from the lead-acid");
      expect(text).toContain("temperature correction table");
      expect(text).toContain("Calculation Notes");
      expect(text).toContain(GENERIC_ENGINEERING_NOTES[0]);
      // The old pair still renders verbatim in the compliance-notes block.
      expect(text).toContain("does not implement yet");
      // No NiCd surface claims 1115 for a result that does not carry the method.
      expect(text).not.toContain(NICAD_METHOD_HEADING);
      expect(text).not.toContain("Rating basis:");
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("EBATT-993 NiCd paid PDF — document metadata title", () => {
  const titleOf = (props: IEEE485PDFReportProps): unknown =>
    (BatteryReport(props) as React.ReactElement<DocumentProps>).props.title;

  it("should title a NiCd submission with the IEEE 1115 method", () => {
    expect(
      titleOf(nicadProps({ basis: BASIS_5_20, notes: DATASHEET_NOTES })),
    ).toBe(NICAD_REPORT_TITLE);
  });

  it("should title a NiCd draft with the draft suffix", () => {
    expect(
      titleOf(
        nicadProps({ basis: BASIS_5_20, notes: DATASHEET_NOTES, tier: "draft" }),
      ),
    ).toBe(`${NICAD_REPORT_TITLE} - Draft Evaluation`);
  });
});

describe("EBATT-993 VRLA control — the paid PDF is byte-identical to the capture", () => {
  it(
    "VRLA baseline — captures before the edit and compares after it",
    async () => {
      const current = normalizeVolatilePdfText(
        await renderText(reportDocument(reportProps())),
      );

      if (process.env.GENERATE_NICD_SURFACES_BASELINE === "1") {
        expect(current, "the VRLA capture came back empty").toContain(
          "IEEE 485 Battery Sizing Report",
        );
        const capture = {
          capturedFrom: CAPTURED_FROM,
          report: current,
        };
        const tmp = `${FIXTURE}.tmp`;
        writeFileSync(tmp, `${JSON.stringify(capture, null, 2)}\n`, "utf8");
        renameSync(tmp, FIXTURE);
        return;
      }

      expect(existsSync(FIXTURE), `${FIXTURE} is missing`).toBe(true);
      const capture = JSON.parse(readFileSync(FIXTURE, "utf8")) as {
        capturedFrom: string;
        report: string;
      };
      // Non-vacuity: both sides rendered the VRLA report, and the capture is not empty.
      expect(capture.report.length).toBeGreaterThan(0);
      expect(capture.report).toContain("IEEE 485 Battery Sizing Report");
      expect(current.length).toBeGreaterThan(0);
      expect(current).toContain("IEEE 485 Battery Sizing Report");
      expect(
        current,
        "the VRLA paid PDF changed — the NiCd branch is not VRLA-inert",
      ).toBe(capture.report);
    },
    RENDER_TIMEOUT_MS,
  );
});
