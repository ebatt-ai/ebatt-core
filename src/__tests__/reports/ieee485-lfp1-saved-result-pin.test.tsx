/**
 * EBATT-938 Sprint 1 — pin a saved LFP-1 result's report text and design-package
 * block, and prove the version plumbing actually reaches the surfaces.
 *
 * The constant is still "LFP-1" this sprint, so an LFP-1-only assertion cannot
 * tell a reader that uses the block from one that uses the constant (both print
 * the same string). The discriminating cases are the stored LFP-2 block through
 * the compiler and into the Calculation Record, and the LFP-2 AI card render:
 * they fail unless the reader takes the result's own `methodVersion`.
 */
// @vitest-environment node
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import { LithiumResultCard } from "@/components/ai/cards/lithium-result-card";
import type { IEEE485ComplianceCertProps } from "@/components/tools/IEEE485ComplianceCert";
import {
  LFP1_ACCURACY_NOTICE,
  LFP1_KICKER_LABEL,
  LFP1_STANDARD_LABEL,
  lfpAccuracyNotice,
  lfpKickerLabel,
  lfpStandardLabel,
} from "@/lib/calculations/shared/constants-public";
import {
  LFP_METHOD_VERSION,
  isLfpMethodVersion,
  lfpMethodVersionOf,
} from "@/lib/calculations/shared/lithium-sizing-types";
import type { IEEE485PDFReportProps } from "@/generated/types";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { calculationRecord, makeCertProps } from "./ieee485-record-fixture";
import { makeIEEE485Props } from "./ieee485-pdf-report-fixture";

const LITHIUM_DESIGN_MARGIN = 1.1;

function dcLoad(id: number, powerKw: number, startTime: number, endTime: number): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

/** The EBATT-913 record case: row 6 at 115.2 V, 36 cells, margin 1.1. */
const ROW6: LoadStep[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

function sizeLithium(
  loads: LoadStep[],
  voltage: number,
  cells: number,
  temperature = 25,
  query: LithiumSizingQuery = {},
): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    loads,
    "lithium",
    temperature,
    LITHIUM_DESIGN_MARGIN,
    voltage,
    undefined,
    undefined,
    undefined,
    "no-model",
    undefined,
    { ...query, cellsInSeries: cells },
  );
  if (!result) throw new Error(`engine returned null for lithium @ ${voltage} V`);
  return result;
}

/** The paid Battery Report props for a lithium result (mirrors ieee485-lfp-page-labels). */
function lfpProps(result: IEEE485Result): IEEE485PDFReportProps {
  const base = makeIEEE485Props({ loadCount: 1, periodCount: 1 });
  if (!result.lithiumSizing) throw new Error("the engine result carries no lithiumSizing block");
  return {
    ...base,
    savedAt: "2026-01-01",
    batterySpecs: {
      ...base.batterySpecs,
      type: "lithium",
      typeName: "Lithium-Ion",
      capacity: result.requiredCellCapacity,
      voltage: result.lithiumSizing.systemVoltage,
    },
    ieee485Result: result,
  };
}

/** The Calculation Record fixture with the result's own lithium block. */
function certProps(result: IEEE485Result): IEEE485ComplianceCertProps {
  const base = makeCertProps();
  if (!result.lithiumSizing) throw new Error("the engine result carries no lithiumSizing block");
  return {
    ...base,
    metadata: { ...base.metadata, generatedAt: "2026-01-01", reportId: "EBATT-938-PIN" },
    batterySpecs: {
      ...base.batterySpecs,
      type: "lithium",
      typeName: "Lithium-Ion",
      capacity: result.requiredCellCapacity,
      voltage: result.lithiumSizing.systemVoltage,
    },
    ieee485Result: result,
  };
}

const renderRecord = (props: IEEE485ComplianceCertProps): Promise<string> =>
  renderText(calculationRecord(props) as React.ReactElement<DocumentProps>);

const renderReport = (props: IEEE485PDFReportProps): Promise<string> =>
  renderText(React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>);

/** Strip React's client comment separators before matching a text node. */
const textOf = (markup: string): string => markup.replace(/<!--[^>]*-->/g, "");

const loadCompiler = () => import("@/lib/design-package/compiler");
const stored = (result: IEEE485Result): Record<string, unknown> =>
  JSON.parse(JSON.stringify(result)) as Record<string, unknown>;

describe("EBATT-938 — method-version helpers", () => {
  it("should accept both readable versions and reject anything else", () => {
    expect(isLfpMethodVersion("LFP-1")).toBe(true);
    expect(isLfpMethodVersion("LFP-2")).toBe(true);
    expect(isLfpMethodVersion("LFP-3")).toBe(false);
    expect(isLfpMethodVersion(null)).toBe(false);
    expect(isLfpMethodVersion(undefined)).toBe(false);
    expect(isLfpMethodVersion(1)).toBe(false);
  });

  it("should fall back to the current constant for an absent or unknown version", () => {
    expect(lfpMethodVersionOf("LFP-2")).toBe("LFP-2");
    expect(lfpMethodVersionOf(undefined)).toBe(LFP_METHOD_VERSION);
    expect(lfpMethodVersionOf(null)).toBe(LFP_METHOD_VERSION);
    expect(lfpMethodVersionOf("LFP-3")).toBe(LFP_METHOD_VERSION);
  });

  it("should keep the LFP-1 label functions byte-identical to the LFP-1 constants", () => {
    expect(lfpStandardLabel("LFP-1")).toBe(LFP1_STANDARD_LABEL);
    expect(lfpKickerLabel("LFP-1")).toBe(LFP1_KICKER_LABEL);
    expect(lfpAccuracyNotice("LFP-1")).toEqual(LFP1_ACCURACY_NOTICE);
  });
});

/** Sprint 6: the engine writes LFP-2, so a saved LFP-1 result is a stored block. */
function savedLfp1(result: IEEE485Result): Record<string, unknown> {
  const input = stored(result);
  (input.lithiumSizing as { methodVersion: string }).methodVersion = "LFP-1";
  return input;
}

describe("EBATT-938 — stored blocks through the design-package compiler", () => {
  it("should pass a stored LFP-1 block through unchanged", async () => {
    const result = sizeLithium(ROW6, 115.2, 36);
    const input = savedLfp1(result);
    const { buildComplianceCertProps } = await loadCompiler();
    const built = buildComplianceCertProps(input, null);
    expect(built.ieee485Result.lithiumSizing?.methodVersion).toBe("LFP-1");
  });

  it("should pass a stored LFP-2 block through unchanged", async () => {
    const result = sizeLithium(ROW6, 115.2, 36);
    const { buildComplianceCertProps } = await loadCompiler();
    const input = stored(result);
    (input.lithiumSizing as { methodVersion: string }).methodVersion = "LFP-2";
    const built = buildComplianceCertProps(input, null);
    expect(built.ieee485Result.lithiumSizing?.methodVersion).toBe("LFP-2");
  });

  it("should drop a block whose version is unknown", async () => {
    const result = sizeLithium(ROW6, 115.2, 36);
    const { buildComplianceCertProps } = await loadCompiler();
    const input = stored(result);
    (input.lithiumSizing as { methodVersion: string }).methodVersion = "LFP-3";
    expect(buildComplianceCertProps(input, null).ieee485Result.lithiumSizing).toBeUndefined();
  });
});

describe("EBATT-938 — a saved LFP-1 result keeps its report and record text", () => {
  it(
    "should render Method LFP-1 and the LFP-1 notice in the paid report",
    async () => {
      const result = sizeLithium(ROW6, 115.2, 36);
      const { buildComplianceCertProps } = await loadCompiler();
      const built = buildComplianceCertProps(savedLfp1(result), null);
      const props: IEEE485PDFReportProps = {
        ...lfpProps(result),
        batterySpecs: built.batterySpecs,
        calculations: built.calculations as unknown as IEEE485PDFReportProps["calculations"],
        ieee485Result: built.ieee485Result as unknown as IEEE485PDFReportProps["ieee485Result"],
      };
      const text = await renderReport(props);
      expect(text).toContain("Method LFP-1");
      expect(text).toContain(lfpAccuracyNotice("LFP-1").heading);
      expect(text).not.toContain("Method LFP-2");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render Method LFP-1 and the LFP-1 notice in the Calculation Record",
    async () => {
      const result = sizeLithium(ROW6, 115.2, 36);
      const { buildComplianceCertProps } = await loadCompiler();
      const built = buildComplianceCertProps(savedLfp1(result), null);
      const props: IEEE485ComplianceCertProps = {
        ...makeCertProps(),
        batterySpecs: built.batterySpecs,
        calculations: built.calculations as IEEE485ComplianceCertProps["calculations"],
        ieee485Result: built.ieee485Result as unknown as IEEE485ComplianceCertProps["ieee485Result"],
      };
      const text = await renderRecord(props);
      expect(text).toContain("Method LFP-1");
      expect(text).toContain("Basis of the LFP-1 sizing");
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("EBATT-938 — a stored LFP-2 block renders its own version", () => {
  it(
    "should render Method LFP-2 and the LFP-2 notice in the Calculation Record",
    async () => {
      const result = sizeLithium(ROW6, 115.2, 36);
      const { buildComplianceCertProps } = await loadCompiler();
      const input = stored(result);
      (input.lithiumSizing as { methodVersion: string }).methodVersion = "LFP-2";
      const built = buildComplianceCertProps(input, null);
      expect(built.ieee485Result.lithiumSizing?.methodVersion).toBe("LFP-2");

      const text = await renderRecord(certProps(built.ieee485Result as unknown as IEEE485Result));
      expect(text).toContain("Method LFP-2");
      expect(text).toContain("Basis of the LFP-2 sizing");
      expect(text).not.toContain("Method LFP-1");
    },
    RENDER_TIMEOUT_MS,
  );

  it("should render the LFP-2 kicker and notice on the AI card", () => {
    const markup = renderToStaticMarkup(
      React.createElement(LithiumResultCard, {
        data: { requiredCapacityAh: 330, lithiumSizing: { methodVersion: "LFP-2" } },
      }),
    );
    const text = textOf(markup);
    expect(text).toContain(lfpKickerLabel("LFP-2"));
    expect(text).toContain(lfpAccuracyNotice("LFP-2").heading);
    expect(text).not.toContain(lfpKickerLabel("LFP-1"));
  });

  it("should render the LFP-1 kicker and notice on the AI card for an LFP-1 block", () => {
    const markup = renderToStaticMarkup(
      React.createElement(LithiumResultCard, {
        data: { requiredCapacityAh: 330, lithiumSizing: { methodVersion: "LFP-1" } },
      }),
    );
    const text = textOf(markup);
    expect(text).toContain(lfpKickerLabel("LFP-1"));
    expect(text).toContain(lfpAccuracyNotice("LFP-1").heading);
  });
});
