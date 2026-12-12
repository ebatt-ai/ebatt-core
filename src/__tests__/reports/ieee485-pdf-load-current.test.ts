/**
 * EBATT-776 (PRD Z1): the PDF load table prints the current the hook holds.
 *
 * `pdfProps.loads` maps `load.current` from hook state (Cosmic calculator), and
 * `BatteryReport` prints it with `toFixed(1)`. This renders the real document
 * with the helper's real output for a 125 V project and reads the text back;
 * the control renders the raw 48 V seed and proves the number regex can see it.
 */
// @vitest-environment node
import React from "react";
import { describe, it, expect, beforeAll } from "vitest";
import type { DocumentProps } from "@react-pdf/renderer";
import type { IEEE485PDFReportProps } from "@/generated/types";
import type { LoadStep } from "@/lib/calculations/shared/types";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { makeIEEE485Props } from "./ieee485-pdf-report-fixture";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import { SEEDED_DC_LOAD, withLoadCurrentsAt } from "@/lib/calculations/shared/load-current";

/** The seed's 48 V current as printed, at number boundaries (EBATT-695 lesson). */
const STALE_CURRENT = /(?<![\d.])208\.3\d*(?!\d)/;
const FIXED_CURRENT_GLOBAL = /(?<![\d.])80\.0(?!\d)/g;

/** Project hook rows as the Cosmic calculator's pdfProps does (drops `id`). */
function toPdfLoads(rows: LoadStep[]): IEEE485PDFReportProps["loads"] {
  return rows.map(({ id: _id, ...rest }) => rest);
}

function render(rows: LoadStep[]): Promise<string> {
  const props = { ...makeIEEE485Props({ loadCount: 1 }), loads: toPdfLoads(rows) };
  const element = React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>;
  return renderText(element);
}

function countFixed(text: string): number {
  return (text.match(FIXED_CURRENT_GLOBAL) ?? []).length;
}

describe("IEEE 485 PDF load table current (EBATT-776)", () => {
  let fixedText = "";
  let controlText = "";

  beforeAll(async () => {
    fixedText = await render(withLoadCurrentsAt([{ id: 1, ...SEEDED_DC_LOAD }], "125"));
    controlText = await render([{ id: 1, ...SEEDED_DC_LOAD }]);
  }, RENDER_TIMEOUT_MS);

  it("should print the 125 V current and not the stale 48 V one", () => {
    expect(fixedText).not.toMatch(STALE_CURRENT);
    expect(countFixed(fixedText)).toBeGreaterThan(countFixed(controlText));
  });

  it("should print the stale figure when the seed is not recomputed (control)", () => {
    expect(controlText).toMatch(STALE_CURRENT);
  });
});
