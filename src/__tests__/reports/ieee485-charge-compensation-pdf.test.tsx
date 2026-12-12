/**
 * EBATT-787 Sprint 3 — the ADR-019 (b.2) charge-voltage block and the
 * temperature relabel on the two PDF surfaces (paid report + Calculation Record).
 *
 * Every expected string is a literal, never built from the copy module, so a
 * copy change has to move this file too. The existing report and certificate
 * fixtures carry no `chargeVoltageCompensation`, so each case overlays it through
 * `reportProps` / `certProps`, which apply extras only when a basis is passed
 * (`ieee485-rating-basis-pdf-fixture.ts` `withBasis`): hence BASIS_TABLE_ONLY.
 */
// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  RENDER_TIMEOUT_MS,
  renderPageCount,
  renderPageTexts,
  renderText,
} from "./pdf-render-harness";
import {
  BASIS_TABLE_ONLY,
  certDocument,
  certProps,
  reportDocument,
  reportProps,
} from "./ieee485-rating-basis-pdf-fixture";
import type { ChargeVoltageCompensation } from "@/lib/calculations/shared/temperature-compensation";

const HEADING = "Charge voltages at the lowest expected electrolyte temperature";

/** Spec §4.4: VRLA at 5 °C, equalize 2.35, maximum 56.4 (24 cells). */
const BREACH: ChargeVoltageCompensation = {
  kind: "compensated",
  temperatureC: 5,
  referenceTemperatureC: 25,
  tempcoVPerCellPerC: -0.003,
  floatVpcAtReference: 2.25,
  floatVpc: 2.31,
  equalizeVpcAtReference: 2.35,
  equalizeVpc: 2.41,
  upperBoundAtTemperature: {
    satisfied: false,
    stringVoltage: 57.84,
    limitVoltage: 56.4,
    marginVolts: -1.44,
    message:
      "24 cells at 2.41 V/cell equalizing give 57.84 V against a maximum of 56.4 V (ADR-019 (c)).",
  },
};

/** The engine's LiFePO4 reason (temperature-compensation.ts), copied as a literal. */
const LITHIUM_REASON =
  "Charge voltages are not temperature-compensated for LiFePO4 here: it is charged to 3.6 V/cell " +
  "and not boosted (ADR-019 (b)), and the -3 mV/cell/°C of ADR-019 (b.2) is applied to lead-acid only.";

const BREACH_SENTENCES = [
  HEADING,
  "Float 2.31 V/cell at 5 °C (2.25 V/cell at 25 °C, -3 mV/cell/°C, ADR-019 (b.2)).",
  "Equalize 2.41 V/cell at 5 °C (2.35 V/cell at 25 °C).",
  "Above the maximum; the cell count was not changed.",
];

/** Extraction may break a sentence across lines; compare on single spaces. */
const flat = (text: string): string => text.replace(/\s+/g, " ");

const breachReport = (): ReturnType<typeof reportDocument> =>
  reportDocument(reportProps(BASIS_TABLE_ONLY, { chargeVoltageCompensation: BREACH }));
const breachCert = (): ReturnType<typeof certDocument> =>
  certDocument(certProps(BASIS_TABLE_ONLY, { chargeVoltageCompensation: BREACH }));

describe("EBATT-787 — charge voltages and the temperature label on the PDF surfaces", () => {
  it(
    "case 1: the paid report prints the §4.4 breach block",
    async () => {
      const text = flat(await renderText(breachReport()));
      for (const sentence of BREACH_SENTENCES) expect(text).toContain(sentence);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 2: the Calculation Record prints the §4.4 breach block",
    async () => {
      const text = flat(await renderText(breachCert()));
      for (const sentence of BREACH_SENTENCES) expect(text).toContain(sentence);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 3 (Journey C): a result without the field prints no block on either surface",
    async () => {
      const report = flat(await renderText(reportDocument(reportProps())));
      const certificate = flat(await renderText(certDocument(certProps())));
      expect(report).not.toContain(HEADING);
      expect(certificate).not.toContain(HEADING);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 4: the report names the input and calls §6.3.2 a correction, not compensation",
    async () => {
      const text = flat(await renderText(reportDocument(reportProps())));
      expect(text).toContain("Lowest expected electrolyte temperature:");
      expect(text).toContain("1. Temperature Correction Factors");
      expect(text).not.toContain("Operating Temperature");
      expect(text).not.toContain("Temperature Compensation Factors");
      expect(text).not.toContain("Temperature compensation per IEEE Std 485");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 5: the record drops 'compensation' and 'ambient', and the block does not move the Assumptions page",
    async () => {
      const text = flat(await renderText(certDocument(certProps())));
      expect(text).not.toContain("Temperature compensation applied");
      expect(text).not.toContain("°C ambient");

      const withBreach = breachCert();
      const without = certDocument(certProps(BASIS_TABLE_ONLY));
      expect(await renderPageCount(withBreach)).toBeLessThanOrEqual(
        (await renderPageCount(without)) + 1,
      );

      // R-S3-1 (ieee485-rating-basis-pdf.test.tsx case 6): an atomic section
      // that no longer fits clamps to one page and moves to it, so its index
      // is the clamp detector.
      const pageIndexOf = (pages: string[]): number =>
        pages.findIndex((page) => page.includes("Assumptions and Basis"));
      const withoutIndex = pageIndexOf(await renderPageTexts(without));
      expect(withoutIndex).toBeGreaterThanOrEqual(0);
      expect(pageIndexOf(await renderPageTexts(withBreach))).toBe(withoutIndex);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 7: a not-modelled result prints the heading and the reason, and no voltages",
    async () => {
      const text = flat(
        await renderText(
          reportDocument(
            reportProps(BASIS_TABLE_ONLY, {
              chargeVoltageCompensation: {
                kind: "not-modelled",
                temperatureC: 5,
                reason: LITHIUM_REASON,
              },
            }),
          ),
        ),
      );
      expect(text).toContain(HEADING);
      expect(text).toContain(LITHIUM_REASON);
      expect(text.slice(text.indexOf(HEADING))).not.toContain("V/cell at");
    },
    RENDER_TIMEOUT_MS,
  );
});
