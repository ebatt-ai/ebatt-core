/**
 * EBATT-724 Sprint 3 — the ONE fixture/normaliser definition shared by the A7
 * pre-mount capture and `ieee485-rating-basis-pdf.test.tsx`.
 *
 * WHY THIS EXISTS. The report and certificate fixtures
 * (`ieee485-pdf-report-fixture.ts`, `ieee485-record-fixture.ts`) carry neither
 * `capacityRatingBasis` nor `sizingProvenance`, so the basis arms have to be
 * overlaid locally. A7 also compares the no-field render before the mount with
 * the same render after it, and both sides must pin the footer date and remove
 * the same two volatile spans — two definitions would let the comparison pass
 * vacuously.
 *
 * NOT a suite: vitest's default collection glob is
 * `**\/*.{test,spec}.?(c|m)[jt]s?(x)`, which this filename does not match.
 */
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import { makeIEEE485Props } from "./ieee485-pdf-report-fixture";
import { calculationRecord, makeCertProps } from "./ieee485-record-fixture";
import type { IEEE485PDFReportProps } from "@/generated/types";
import type { IEEE485ComplianceCertProps } from "@/components/tools/IEEE485ComplianceCert";
import type { CapacityRatingBasis, IEEE485Result } from "@/lib/calculations/shared/types";
import { reportTimeZone } from "@/lib/reports/report-date";

/** Pins the footer date so the render is not day-dependent (`savedAt`). */
export const PINNED_SAVED_AT = "2026-01-01";

export const BASIS_TABLE_ONLY: CapacityRatingBasis = {
  rateHours: 8,
  refTempC: 25,
  endCellVoltage: 1.8,
  endVoltageAppliedToCapacity: false,
};
export const BASIS_TRUE: CapacityRatingBasis = {
  rateHours: 8,
  refTempC: 25,
  endCellVoltage: 1.8,
  endVoltageAppliedToCapacity: true,
};
export const BASIS_NO_VOLTAGE: CapacityRatingBasis = {
  rateHours: 8,
  refTempC: 25,
  endCellVoltage: null,
  endVoltageAppliedToCapacity: false,
};
/** A3 (ii): the governing period took the curve (disclosure present) while the flag is false. */
export const MIXED_EXTRAS: Partial<IEEE485Result> = { sizingProvenance: "datasheet-measured" };

function withBasis(
  result: IEEE485Result | null | undefined,
  basis: CapacityRatingBasis | undefined,
  extras: Partial<IEEE485Result> = {},
): IEEE485Result | null {
  if (result === null || result === undefined) return null;
  return basis === undefined
    ? { ...result, ...extras }
    : { ...result, ...extras, capacityRatingBasis: basis };
}

export function reportProps(
  basis?: CapacityRatingBasis,
  extras: Partial<IEEE485Result> = {},
): IEEE485PDFReportProps {
  const props = makeIEEE485Props({ loadCount: 4, periodCount: 3 });
  return {
    ...props,
    savedAt: PINNED_SAVED_AT,
    ieee485Result: withBasis(props.ieee485Result, basis, extras),
  };
}

export function certProps(
  basis?: CapacityRatingBasis,
  extras: Partial<IEEE485Result> = {},
): IEEE485ComplianceCertProps {
  const props = makeCertProps();
  return {
    ...props,
    ieee485Result: withBasis(props.ieee485Result, basis, extras) as IEEE485Result,
  };
}

export function reportDocument(props = reportProps()): React.ReactElement<DocumentProps> {
  return React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>;
}

export function certDocument(props = certProps()): React.ReactElement<DocumentProps> {
  return calculationRecord(props);
}

/**
 * Removes the report's two volatile date spans, and only those: the first-page
 * "Generated: <locale date> | eBatt.ai" line and any bare ISO date (the pinned
 * footer). A7 compares the pre-mount and post-mount renders through this.
 *
 * EBATT-935 — the footer now carries the printer's zone after the date
 * (`2026-01-01 (Pacific/Auckland)`). This strips exactly the resolved zone (or
 * UTC), never a broad parenthetical, so prose parentheses survive. The stored
 * captures were written pre-F1 and carry no zone text; stripping the current
 * render's zone makes both sides equal again.
 */
export function normalizeVolatilePdfText(text: string): string {
  const zoneSuffix = new RegExp(
    `\\s*\\((?:UTC|${reportTimeZone().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\)`,
    "g",
  );
  return text
    .replace(/Generated: [^|]*\| eBatt\.ai/g, "Generated: <DATE> | eBatt.ai")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "<DATE>")
    .replace(zoneSuffix, "");
}
