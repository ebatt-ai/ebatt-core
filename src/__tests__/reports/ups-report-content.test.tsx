/**
 * EBATT-959 Sprint 1 — the UPS report document's printable content.
 *
 * Renders the real `UpsSizingReport` through `renderToBuffer` + `unpdf` and
 * reads the text back. Every assertion reads a field of the shipped
 * `UpsSizingResult` shape or the fixed disclosure; nothing here hand-builds a
 * sentence the document does not print. `windowText` interpolates a JS number,
 * so the `-10 °C` bound renders with an ASCII hyphen (U+002D), not the spec
 * prose's U+2212 MINUS SIGN (which is also outside the Helvetica WinAnsi set).
 */
// @vitest-environment node
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, it, expect } from "vitest";

import { UpsSizingReport } from "@/components/tools/UpsSizingPDFReport";
import type {
  UpsReportProduct,
  UpsSizingReportProps,
} from "@/components/tools/UpsSizingPDFReport";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";

const FIXED_INSTANT = Date.UTC(2026, 11, 8, 22, 30); // 2026-12-09 11:30 Pacific/Auckland
const ZONE = "Pacific/Auckland";

const PRODUCT: UpsReportProduct = {
  manufacturer_name: "RA959 Labs",
  model_name: "RA959-LFP-230",
  nominal_voltage: 51.2,
  nominal_capacity_ah: 230,
  cells_in_series: 16,
};

/** The 25 °C result for the spec's journey (6 kW, 120 min, 46 V). */
const WARM: UpsSizingResult = {
  methodVersion: "UPS-1",
  duty: { loadKw: 6, durationMinutes: 120, endVoltageV: 46 },
  modules: 4,
  tableEntry: {
    durationMinutes: 120,
    endVoltageV: 46,
    valueW: 2400,
    temperatureC: 25,
    lifeBasis: "BOL",
  },
  modulePowerAtEndOfLifeW: 1920,
  factors: {
    designMargin: { value: 1.1, source: "default" },
    endOfLifeFraction: { value: 0.8, source: "default" },
  },
  temperatureBasis: {
    designTemperatureC: 25,
    tableTemperatureC: 25,
    dischargeWindowMinC: -10,
    dischargeWindowMaxC: 55,
    windowCheck: "ok",
  },
  provisional:
    "provisional: end-of-life power estimated from the beginning-of-life table and the end-of-life fraction",
};

const COLD: UpsSizingResult = {
  ...WARM,
  temperatureBasis: { ...WARM.temperatureBasis, designTemperatureC: 10 },
  provisional:
    "provisional: 25 °C table used at 10 °C; no cold derate applied; " +
    "end-of-life power estimated from the beginning-of-life table and the end-of-life fraction",
};

function render(
  result: UpsSizingResult,
  product: UpsReportProduct | null = PRODUCT,
): Promise<string> {
  const props: UpsSizingReportProps = {
    result,
    product,
    generatedAt: FIXED_INSTANT,
    timeZone: ZONE,
  };
  return renderText(
    React.createElement(UpsSizingReport, props) as React.ReactElement<DocumentProps>,
  );
}

describe("EBATT-959 UPS report — printable content", () => {
  it(
    "should print the module count and the printed 25 °C BOL CP row the method used",
    async () => {
      const text = await render(COLD);

      expect(text).toContain("4 modules");
      expect(text).toContain("120 min to 46 V");
      expect(text).toContain("2400 W at 25 °C");
      expect(text).toContain("BOL (beginning of life)");
      expect(text).toContain("Module power at end of life");
      expect(text).toContain("1920 W");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print the server's provisional sentence verbatim",
    async () => {
      const coldText = await render(COLD);
      expect(coldText).toContain("25 °C table used at 10 °C; no cold derate applied");

      const warmText = await render(WARM);
      expect(warmText).toContain(
        "end-of-life power estimated from the beginning-of-life table and the end-of-life fraction",
      );
      expect(warmText).not.toContain("no cold derate applied");
      expect(warmText).not.toContain("no hot derate applied");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should date the header in the named printer zone",
    async () => {
      const text = await render(WARM);
      expect(text).toContain("Generated 2026-12-09 11:30 (Pacific/Auckland)");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print the stored-window check or the explicit not-checked sentence",
    async () => {
      const checkedText = await render(WARM);
      expect(checkedText).toContain("checked against the stored bounds (-10 °C to 55 °C)");

      const notChecked: UpsSizingResult = {
        ...WARM,
        temperatureBasis: {
          ...WARM.temperatureBasis,
          dischargeWindowMinC: null,
          dischargeWindowMaxC: null,
          windowCheck: "not-checked",
        },
      };
      const notCheckedText = await render(notChecked);
      expect(notCheckedText).toContain(
        "not checked — a discharge-temperature bound is not stored",
      );
      expect(notCheckedText).not.toContain("checked against the stored bounds");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should mark each factor default or entered from the response",
    async () => {
      const defaultText = await render(WARM);
      expect(defaultText).toContain("1.1 (default)");
      expect(defaultText).toContain("0.8 (default)");

      const entered: UpsSizingResult = {
        ...WARM,
        factors: {
          designMargin: { value: 1.15, source: "entered" },
          endOfLifeFraction: { value: 0.9, source: "entered" },
        },
      };
      const enteredText = await render(entered);
      expect(enteredText).toContain("1.15 (entered)");
      expect(enteredText).toContain("0.9 (entered)");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should state an absent cell count instead of blanking it",
    async () => {
      const text = await render(WARM, { ...PRODUCT, cells_in_series: null });
      expect(text).toContain("cells not stated");
      expect(text).not.toContain("null");
      expect(text).not.toContain("undefined");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print no invented product name when the product is absent",
    async () => {
      const text = await render(WARM, null);
      expect(text).toContain("Product: not identified");
      expect(text).not.toContain("RA959 Labs");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should carry the fixed disclaimer",
    async () => {
      const text = await render(WARM);
      expect(text).toContain(
        "independently verified before relying on them for procurement",
      );
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should name UPS-1 and cite no licensed standard",
    async () => {
      const text = await render(WARM);
      expect(text).toContain("UPS-1");
      expect(text).toContain("UPS-1 (eBatt method)");
      expect(text).not.toMatch(/\b(IEEE|IEC|AS\/NZS)\b/);
    },
    RENDER_TIMEOUT_MS,
  );
});
