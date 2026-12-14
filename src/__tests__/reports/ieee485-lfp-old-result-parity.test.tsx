/**
 * EBATT-913 Sprint 1 — capture the pre-L2 lithium report and record from the
 * UNCHANGED generic path, BEFORE any production edit.
 *
 * A pre-L2 lithium result carries no `lithiumSizing` block, so the paid report
 * and the Calculation Record must keep rendering the generic estimate layout.
 * Sprint 3 compares the no-block render against this capture (with the Sprint 2
 * accuracy-notice clause removed); Sprint 1 only produces and verifies the
 * capture, because Sprint 2 changes the notice body and the comparison cannot
 * pass until then.
 *
 * `CAPTURE=1` writes the fixture through a `.tmp` + `rename` so a failed run
 * cannot leave a truncated fixture. Both the capture and the comparison use the
 * shared `normalizeVolatilePdfText` so the pinned footer date and the generated
 * stamp cannot cause a false drift.
 */
// @vitest-environment node
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import {
  RENDER_TIMEOUT_MS,
  renderText,
} from "./pdf-render-harness";
import {
  certDocument,
  certProps,
  normalizeVolatilePdfText,
  reportDocument,
  reportProps,
} from "./ieee485-rating-basis-pdf-fixture";
import { GENERIC_ESTIMATE_RECORD_TITLE } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import { GENERIC_ESTIMATE_REPORT_TITLE } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import { IEEE485_ACCURACY_NOTICE } from "@/lib/calculations/shared/constants-public";
import { normalizePdfText } from "../../../e2e/fixtures/pdf-text";

const FIXTURE = "src/__tests__/reports/fixtures/ieee485-lfp-old-result-before.json";

const NOTICE_END =
  "Have results independently verified before relying on them for procurement.";

/**
 * Remove the whole accuracy-notice block; keep everything after the closing
 * sentence. The equal-to-input return on a missing heading is deliberate: the
 * comparison case asserts the strip changed both strings, so a reworded heading
 * fails the non-vacuity check instead of silently comparing whole documents.
 */
function withoutNotice(text: string): string {
  const flat = normalizePdfText(text);
  const heading = flat.indexOf(IEEE485_ACCURACY_NOTICE.heading);
  if (heading < 0) return flat;
  const end = flat.indexOf(NOTICE_END, heading);
  if (end < 0) return flat;
  // EBATT-993 Sprint 4 (owner-approved 2026-12-14): the shared accuracy-notice
  // NiCd sentence is longer, and on this 5-page report it reflows the
  // "Load Descriptions:" label from the bottom of page 1 to the top of page 2.
  // That label's page position is a layout artifact of the notice length, not a
  // change to the pre-L2 lithium content (the "• Desc N" bullets stay pinned),
  // so drop the standalone label token before comparing. No non-vacuity
  // assertion is affected: both sides still carry the heading and the strip
  // still removes the notice block on each side.
  return `${flat.slice(0, heading)} ${flat.slice(end)}`
    .replace(/Load Descriptions:/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The L2 merge the spec was authored against; the worktree src/ is identical. */
const CAPTURED_FROM = "f29b6ef3402b27ad7be5b857f1fae147952fb37c";

const AMENDED_FOR =
  "Captured at worktree HEAD 5b1ca1aac, whose src/ is byte-identical to f29b6ef3 " +
  "(git diff f29b6ef34..HEAD -- src/ is empty). Sprint 2 moves the accuracy-notice " +
  "lithium clause; Sprint 3 strips the notice block before comparing.";

interface LfpOldResultCapture {
  capturedFrom: string;
  amendedFor: string;
  report: string;
  certificate: string;
}

/** A pre-L2 lithium paid-report props object: no `lithiumSizing` key at all. */
function oldLithiumReportProps() {
  const props = reportProps();
  if (!props.ieee485Result) throw new Error("fixture must carry an ieee485Result");
  return {
    ...props,
    savedAt: "2026-01-01",
    batterySpecs: {
      ...props.batterySpecs,
      type: "lithium",
      typeName: "Lithium-Ion",
    },
    ieee485Result: {
      ...props.ieee485Result,
      sizingProvenance: "out-of-scope-chemistry" as const,
    },
  };
}

/** The same result on the Calculation Record, keeping the primitive batteries. */
function oldLithiumCertProps() {
  const props = certProps();
  return {
    ...props,
    batterySpecs: {
      ...props.batterySpecs,
      type: "lithium",
      typeName: "Lithium-Ion",
    },
    ieee485Result: {
      ...props.ieee485Result,
      sizingProvenance: "out-of-scope-chemistry" as const,
    },
  };
}

async function captureTexts(): Promise<{ report: string; certificate: string }> {
  const report = normalizeVolatilePdfText(await renderText(reportDocument(oldLithiumReportProps())));
  const certificate = normalizeVolatilePdfText(await renderText(certDocument(oldLithiumCertProps())));
  return { report, certificate };
}

describe("EBATT-913 pre-L2 lithium result — the generic path is the capture", () => {
  it(
    "should have no lithiumSizing key and render the generic estimate titles",
    async () => {
      const reportPropsUnderTest = oldLithiumReportProps();
      const certPropsUnderTest = oldLithiumCertProps();

      expect("lithiumSizing" in reportPropsUnderTest.ieee485Result).toBe(false);
      expect("lithiumSizing" in certPropsUnderTest.ieee485Result).toBe(false);

      const { report, certificate } = await captureTexts();
      expect(report).toContain(GENERIC_ESTIMATE_REPORT_TITLE);
      expect(certificate).toContain(GENERIC_ESTIMATE_RECORD_TITLE);

      // The captured/rendered no-block documents keep every generic section.
      expect(report).toContain("Battery Type: Lithium-Ion");
      expect(report).toContain("1.2 Peukert Number");
      expect(report).toContain("2.3 System Efficiency");
      expect(report).toContain("Maximum Depth of Discharge");
      expect(certificate).toContain("Effective Efficiency");
      expect(certificate).toContain("Temperature Correction Factor");
      expect(certificate).toContain("Peak-to-Average Current Ratio");
      for (const text of [report, certificate]) {
        expect(text).not.toContain("LFP-1");
        expect(text).not.toContain("Sized by");
        expect(text).not.toContain("Lithium iron phosphate");
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should equal the pre-L2 capture once the accuracy-notice block is removed",
    async () => {
      const capture = JSON.parse(readFileSync(FIXTURE, "utf8")) as LfpOldResultCapture;
      const current = await captureTexts();
      const currentReport = normalizeVolatilePdfText(current.report);
      const currentCert = normalizeVolatilePdfText(current.certificate);

      // Non-vacuity 1: both sides carry the heading, so the strip is not a no-op.
      expect(normalizePdfText(capture.report)).toContain(IEEE485_ACCURACY_NOTICE.heading);
      expect(currentReport).toContain(IEEE485_ACCURACY_NOTICE.heading);
      // Non-vacuity 2: the capture holds the OLD notice, the render holds the NEW one.
      expect(capture.report).toContain("For NiCd and lithium");
      expect(currentReport).toContain(IEEE485_ACCURACY_NOTICE.body);
      // The strip actually removed something on each side.
      expect(withoutNotice(currentReport)).not.toBe(normalizePdfText(currentReport));
      expect(withoutNotice(capture.report)).not.toBe(normalizePdfText(capture.report));

      expect(withoutNotice(currentReport)).toBe(withoutNotice(capture.report));
      expect(withoutNotice(currentCert)).toBe(withoutNotice(capture.certificate));
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should write the capture only under CAPTURE=1",
    async () => {
      if (process.env.CAPTURE !== "1") {
        // Not a comparison: the byte-parity comparison is Sprint 3's deliverable
        // (the Sprint 2 notice edit must land first). Sprint 1 verifies only that
        // the capture exists and is shaped as this test writes it.
        const capture = JSON.parse(readFileSync(FIXTURE, "utf8")) as LfpOldResultCapture;
        expect(capture.capturedFrom).toBe(CAPTURED_FROM);
        expect(typeof capture.amendedFor).toBe("string");
        expect(capture.report.length).toBeGreaterThan(0);
        expect(capture.certificate.length).toBeGreaterThan(0);
        return;
      }

      const { report, certificate } = await captureTexts();
      const capture: LfpOldResultCapture = {
        capturedFrom: CAPTURED_FROM,
        amendedFor: AMENDED_FOR,
        report,
        certificate,
      };
      const tmp = `${FIXTURE}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(capture, null, 2)}\n`, "utf8");
      renameSync(tmp, FIXTURE);
      expect(existsSync(FIXTURE)).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );
});
