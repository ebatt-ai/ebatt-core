/**
 * EBATT-937 — reference-only labels on the paid report and the Calculation
 * Record, rendered through the real `@react-pdf` renderer.
 *
 * Sprint 1 pinned the Calculation Record: the VRLA (IEEE 485-scoped) record
 * must read `Effective Efficiency (reference only) 95.0%`, and a pre-L2 lithium
 * record (generic estimate body, `scoped === false`) must keep the bare
 * `Effective Efficiency 95.0%` with no `reference only` tag — that absence is
 * the falsifier for the `scoped` gate.
 *
 * Sprint 2 pins the paid report: §2.1 Temperature Margin and §2.3 System
 * Efficiency gain the same sentence §1.2 Peukert already carries. The VRLA
 * report therefore carries the note three times; the pre-L2 lithium report
 * carries it once (Peukert only) and its §2.1/§2.3 slices stay bare.
 *
 * The rendered sentence is pinned as a test-side literal (never by comparing
 * `REFERENCE_ONLY_NOTE` to itself), and the constant drives the slice-presence
 * checks (`plan` trap T9).
 */
import { describe, expect, it } from "vitest";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import {
  certDocument,
  certProps,
  reportDocument,
  reportProps,
} from "./ieee485-rating-basis-pdf-fixture";
import { REFERENCE_ONLY_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import type { IEEE485ComplianceCertProps } from "@/components/tools/IEEE485ComplianceCert";
import type { IEEE485PDFReportProps } from "@/generated/types";

/** The subsection titles that bound each slice (`renderText` merges pages, T10). */
const PEEKERT_TITLE = "1.2 Peukert Number";
const CAPACITY_TITLE = "2. Capacity Adjustment Factors";
const TEMP_MARGIN_TITLE = "2.1 Temperature Margin";
const AGING_TITLE = "2.2 Aging Factor";
const EFFICIENCY_TITLE = "2.3 System Efficiency";
const DESIGN_MARGIN_TITLE = "2.4 Design Margin";

/** The rendered sentence, pinned as a literal (Trap T9). */
const NOTE_LITERAL =
  "Reference value only — it is not applied in this calculation.";

/** The slice of `text` between two boundaries; both must occur exactly once. */
function between(text: string, start: string, end: string): string {
  const startIndex = text.indexOf(start);
  const endIndex = text.indexOf(end);
  expect(startIndex, `boundary ${JSON.stringify(start)} is missing`).toBeGreaterThanOrEqual(0);
  expect(endIndex, `boundary ${JSON.stringify(end)} is missing`).toBeGreaterThanOrEqual(0);
  expect(endIndex, `boundary ${JSON.stringify(end)} precedes ${JSON.stringify(start)}`).toBeGreaterThan(
    startIndex,
  );
  return text.slice(startIndex, endIndex);
}

describe("EBATT-937 — reference-only labels on the Calculation Record (Sprint 1)", () => {
  it(
    "non-vacuity: the rendered certificate carries its standards sections",
    async () => {
      const text = await renderText(certDocument(certProps()));
      expect(text).toContain("System Parameters");
      expect(text).toContain("Calculation state:");
      expect(text).toContain("Effective Efficiency");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "scoped VRLA certificate labels the Effective Efficiency row reference-only",
    async () => {
      const text = await renderText(certDocument(certProps()));
      expect(text).toContain("Effective Efficiency (reference only) 95.0%");
      expect(text).not.toContain("Effective Efficiency 95.0%");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "pre-L2 lithium certificate keeps the bare label and gains no tag",
    async () => {
      const base = certProps(undefined, { sizingProvenance: "out-of-scope-chemistry" });
      const lithiumProps: IEEE485ComplianceCertProps = {
        ...base,
        batterySpecs: { ...base.batterySpecs, type: "lithium", typeName: "Lithium-Ion" },
      };
      const text = await renderText(certDocument(lithiumProps));
      expect(text).toContain("Effective Efficiency 95.0%");
      expect(text).not.toContain("reference only");
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("EBATT-937 — reference-only labels on the paid report (Sprint 2)", () => {
  it(
    "case 4: the VRLA report carries the note in the Peukert, Temperature Margin and System Efficiency slices",
    async () => {
      const text = await renderText(reportDocument(reportProps()));

      expect(
        text.split(REFERENCE_ONLY_NOTE).length - 1,
        "the VRLA report does not carry the note exactly three times",
      ).toBe(3);

      const slices: Array<[string, string, string]> = [
        ["§1.2 Peukert", PEEKERT_TITLE, CAPACITY_TITLE],
        ["§2.1 Temperature Margin", TEMP_MARGIN_TITLE, AGING_TITLE],
        ["§2.3 System Efficiency", EFFICIENCY_TITLE, DESIGN_MARGIN_TITLE],
      ];
      for (const [name, start, end] of slices) {
        expect(between(text, start, end), `${name} carries no reference-only note`).toContain(
          REFERENCE_ONLY_NOTE,
        );
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 5: the rendered sentence is the literal, and the printed numbers are unchanged",
    async () => {
      const text = await renderText(reportDocument(reportProps()));
      expect(text).toContain(NOTE_LITERAL);
      expect(text).toContain("Peukert Number (n) = 1.1500");
      expect(text).toContain("Temperature Margin = 1.0000");
      expect(text).toContain("Effective Efficiency = 95.0%");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 6: the pre-L2 lithium report gains no note in §2.1/§2.3 and keeps Peukert's",
    async () => {
      const base = reportProps(undefined, { sizingProvenance: "out-of-scope-chemistry" });
      const lithiumProps: IEEE485PDFReportProps = {
        ...base,
        batterySpecs: { ...base.batterySpecs, type: "lithium", typeName: "Lithium-Ion" },
      };
      const text = await renderText(reportDocument(lithiumProps));

      // Non-vacuity: the generic estimate body still renders both subsections
      // and the figures, so their absence checks are not assertions over "".
      expect(text).toContain(TEMP_MARGIN_TITLE);
      expect(text).toContain(EFFICIENCY_TITLE);
      expect(text).toContain("Peukert Number (n) = 1.1500");
      expect(text).toContain("Temperature Margin = 1.0000");
      expect(text).toContain("Effective Efficiency = 95.0%");

      expect(between(text, PEEKERT_TITLE, CAPACITY_TITLE)).toContain(REFERENCE_ONLY_NOTE);
      expect(between(text, TEMP_MARGIN_TITLE, AGING_TITLE)).not.toContain(REFERENCE_ONLY_NOTE);
      expect(between(text, EFFICIENCY_TITLE, DESIGN_MARGIN_TITLE)).not.toContain(
        REFERENCE_ONLY_NOTE,
      );
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 7: the reflow keeps the page count, every section and every figure",
    async () => {
      const text = await renderText(reportDocument(reportProps()));

      // Amendment 1: the two notes reflow the 5-page report. The guard pins
      // the page count and every section/figure anchor so a future re-capture
      // cannot silently drop content.
      for (const footer of ["1 / 5", "2 / 5", "3 / 5", "4 / 5", "5 / 5"]) {
        expect(text, `missing page footer ${footer}`).toContain(footer);
      }
      expect(text).not.toContain("6 / 5");

      const anchors = [
        PEEKERT_TITLE,
        CAPACITY_TITLE,
        TEMP_MARGIN_TITLE,
        AGING_TITLE,
        EFFICIENCY_TITLE,
        "2.4 Design Margin (K_dm) - IEEE 485-2020 §6.3.3",
        "3. Final Capacity Calculation",
        "4. IEEE 485-2020 Duty Cycle Worksheet",
        "IEEE 485-2020 Compliance",
        "Engineering Notes",
        "PE SEAL",
        "Peukert Number (n) = 1.1500",
        "Temperature Margin = 1.0000",
        "Effective Efficiency = 95.0%",
      ];
      for (const anchor of anchors) {
        expect(text, `missing content anchor ${JSON.stringify(anchor)}`).toContain(anchor);
      }
    },
    RENDER_TIMEOUT_MS,
  );
});
