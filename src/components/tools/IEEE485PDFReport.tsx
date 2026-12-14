"use client";

import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  PDFDownloadLink,
  Font,
  Image,
} from "@react-pdf/renderer";
import { FileDown } from "lucide-react";
import {
  Watermark,
  getTierFooter,
  getTierDocumentProps,
} from "@/lib/pdf/watermark";
import {
  DutyCyclePeriod,
} from "@/lib/calculations/shared/types";
import { IEEE485PDFReportProps } from "@/generated/types";
import {
  IEEE485_ACCURACY_NOTICE,
  IEEE485_AGING_CLAUSE,
  IEEE485_DESIGN_MARGIN_CLAUSE,
  IEEE485_KT_PROVENANCE_PREFIX,
  IEEE485_METHOD_NOTE,
  IEEE485_OUT_OF_SECTION_CELL,
  IEEE485_TEMPERATURE_CLAUSE,
  marginFactorToPercent,
} from "@/lib/calculations/shared/constants-public";
import { SIZING_PROVENANCE_COPY, SIZING_PROVENANCE_HEADING } from "@/lib/calculations/shared/sizing-provenance";
import { KT_HOURS_HEADER, formatKtHours } from "@/lib/calculations/shared/kt-hours";
// EBATT-441 Sprint 6. `shared/` carries no `import "server-only"`, so this is safe
// in a client component and `npm run guard:worker` has nothing to say about it.
import { DEFAULT_EODV_VPC } from "@/lib/calculations/shared/voltage-tables";
// EBATT-458 (P10) Sprint 4. Same `shared/` safety argument as above.
import {
  CHECKED_NOT_SIZED_NOTE,
  REFERENCE_ONLY_NOTE,
} from "@/lib/calculations/shared/reference-only-parameters";
import { DocMetadataFooter } from "@/components/pdf/DocMetadataFooter";
// EBATT-935 (OD-52 c): report dates print in the printer's zone, named.
import { reportDateLabel, reportDateTimeLabel } from "@/lib/reports/report-date";
import { SignatureBlock } from "@/components/pdf/SignatureBlock";
import { IEEE485RatingBasisPdf } from "./IEEE485RatingBasisPdf";
// EBATT-787 Sprint 3 (#829). Same `shared/` safety argument as above.
import { TEMPERATURE_INPUT_LABEL } from "@/lib/calculations/shared/temperature-basis-copy";
import { IEEE485ChargeCompensationPdf } from "./IEEE485ChargeCompensationPdf";
// EBATT-913 Sprint 1 — the LFP body, rendered in place of the generic estimate
// body when the engine's result carries a lithium sizing block.
import {
  IEEE485LithiumReportSection,
  lithiumReportTitle,
} from "./IEEE485LithiumReportSection";
// EBATT-763 Sprint 2 (#924). Same `shared/` safety argument as above.
import {
  GENERIC_BELOW_TABLE_NOTE,
  GENERIC_DESIGN_MARGIN_BODY,
  GENERIC_DUTY_CYCLE_LEAD,
  GENERIC_ENGINEERING_NOTES,
  GENERIC_ESTIMATE_LABEL,
  GENERIC_ESTIMATE_REPORT_TITLE,
  GENERIC_TEMPERATURE_BASIS,
  reportCarriesIeee485Attribution,
} from "@/lib/calculations/shared/ieee485-chemistry-scope";
// EBATT-993: the NiCd report copy and selectors. Client-safe (§7).
import {
  NICAD_COMPLIANCE_HEADING,
  NICAD_ENGINEERING_NOTES,
  NICAD_METHOD_HEADING,
  NICAD_METHOD_SENTENCE,
  NICAD_PROVENANCE_COPY,
  NICAD_TEMPERATURE_BASIS,
  NICAD_VOLTAGE_WINDOW_PREFIX,
  NICAD_WORKSHEET_LEAD,
  NICAD_WORKSHEET_NOTE,
  nicadKtBasisShort,
  nicadRatingBasisLine,
  nicadReportTitle,
  nicadResultCarriesMethod,
} from "@/lib/calculations/shared/nicad-surfaces";
import type { DocStatus } from "@/lib/doc-register/types";

// Register fonts (use system fonts as fallback)
Font.register({
  family: "Helvetica",
  fonts: [{ src: "Helvetica" }, { src: "Helvetica-Bold", fontWeight: "bold" }],
});

/**
 * EBATT-440 Sprint 2 — right-hand gutter reserved for the page-number element on
 * the SUBMISSION tier only.
 *
 * THE DEFECT. `styles.footer` and `styles.pageNumber` below are both absolutely
 * positioned at `bottom: 30, right: 30`, so they share a baseline AND a right
 * edge. `getTierFooter`'s submission branch is a `space-between` row whose right
 * child is `Report ID: {reportId}` — that child's right edge therefore lands
 * exactly on top of the `<n> / <total>` page number. Measured on the unmodified
 * component (60 loads, 6 pages, `renderPageTexts` + unpdf): every page extracted
 * `…Report ID: EBATT-429-SPRINT51 / 6` — the two runs fused with NO separating
 * character, because pdf.js emits a space only when it sees a horizontal gap and
 * there was none. The colliding geometry pre-dates EBATT-429 (verified against
 * `3e0751bb`, where both style objects are field-for-field identical).
 *
 * WHY A GUTTER, AND WHY THIS WIDTH. Reserving space on the footer's content box
 * keeps both baselines at `bottom: 30`, which matters because `DocMetadataFooter`
 * sits 20pt above at `bottom: 50` and would be disturbed by moving either one.
 * The widest page-number token is `999 / 999`; at `fontSize: 9` Helvetica the
 * digit advance is 0.556em, giving ~45pt. 48 rounds that up with a small margin.
 *
 * WHY IT IS NOT ON `styles.footer`. That style wraps BOTH tiers, and the draft
 * branch of `getTierFooter` (`watermark.tsx:120-143`) is an amber banner that
 * bleeds to the page edges with `marginHorizontal: -30`, cancelling the footer's
 * left/right insets. Yoga sizes that auto-width child as
 * `contentWidth - marginLeft - marginRight`, so padding the shared content box
 * drags the banner's right edge inward by the same 48pt while its left edge
 * still bleeds — a visibly lopsided draft footer. The draft branch renders no
 * report ID (`watermark.tsx:161` gates it on the submission branch), so the
 * gutter is pure cost there. It is therefore applied as a separate style key,
 * composed onto the footer element only when `tier !== "draft"`.
 */
const PAGE_NUMBER_GUTTER = 48;

// Create styles matching the original
const styles = StyleSheet.create({
  page: {
    padding: 30,
    fontSize: 11,
    fontFamily: "Helvetica",
  },
  title: {
    fontSize: 22,
    marginBottom: 20,
    fontWeight: "bold",
    color: "#1a365d",
  },
  section: {
    marginBottom: 18,
  },
  sectionTitle: {
    fontSize: 16,
    marginBottom: 10,
    fontWeight: "bold",
    color: "#2c5282",
  },
  subsectionTitle: {
    fontSize: 13,
    marginBottom: 6,
    fontWeight: "bold",
    color: "#2d3748",
  },
  text: {
    fontSize: 11,
    marginBottom: 4,
    lineHeight: 1.4,
  },
  blueBox: {
    backgroundColor: "#ebf8ff",
    padding: 14,
    borderRadius: 4,
    marginBottom: 14,
  },
  greenBox: {
    backgroundColor: "#f0fff4",
    padding: 14,
    borderRadius: 4,
    marginBottom: 14,
  },
  list: {
    marginLeft: 12,
    marginBottom: 8,
  },
  listItem: {
    fontSize: 11,
    marginBottom: 4,
  },
  formula: {
    fontFamily: "Courier",
    fontSize: 10,
    marginLeft: 16,
    marginVertical: 4,
    backgroundColor: "#f7fafc",
    padding: 6,
  },
  result: {
    fontSize: 12,
    fontWeight: "bold",
    marginTop: 4,
  },
  note: {
    fontSize: 10,
    fontStyle: "italic",
    color: "#4a5568",
    marginTop: 4,
    marginLeft: 16,
  },
  table: {
    width: "100%",
    marginVertical: 10,
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    minHeight: 24,
    alignItems: "center",
  },
  tableHeader: {
    backgroundColor: "#f7fafc",
    fontWeight: "bold",
  },
  tableCell: {
    flex: 1,
    fontSize: 10,
    padding: 5,
    textAlign: "left",
  },
  tableCellNarrow: {
    flex: 0.7,
    fontSize: 10,
    padding: 5,
    textAlign: "left",
  },
  footer: {
    position: "absolute",
    bottom: 30,
    left: 30,
    right: 30,
    textAlign: "center",
    fontSize: 9,
    color: "#718096",
  },
  // Composed onto the footer element for the submission tier ONLY — see the
  // PAGE_NUMBER_GUTTER note above for why the draft banner must not inherit it.
  footerSubmissionGutter: {
    paddingRight: PAGE_NUMBER_GUTTER,
  },
  pageNumber: {
    position: "absolute",
    bottom: 30,
    right: 30,
    fontSize: 9,
    color: "#718096",
  },
  subsection: {
    marginBottom: 12,
  },
  highlightBox: {
    backgroundColor: "#e6fffa",
    padding: 12,
    borderRadius: 4,
    marginBottom: 12,
    borderLeftWidth: 3,
    borderLeftColor: "#0891b2",
  },
  capacityHighlight: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#0891b2",
    marginBottom: 4,
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    marginVertical: 12,
  },
  chartContainer: {
    marginTop: 12,
    marginBottom: 12,
    backgroundColor: "#f8fafc",
    padding: 8,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  chartImage: {
    width: "100%",
    height: 180,
    objectFit: "contain",
  },
  chartPlaceholder: {
    width: "100%",
    height: 100,
    backgroundColor: "#f1f5f9",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 4,
  },
  chartCaption: {
    fontSize: 9,
    color: "#64748b",
    textAlign: "center",
    marginTop: 6,
  },
});

// IEEE 485 Duty Cycle Period interface
// DutyCyclePeriod imported from calculations module

// IEEE485Result imported from calculations module

// IEEE485PDFReportProps imported from generated/types

// The PDF Document component - exported for direct use with pdf()
export const BatteryReport = ({
  tier = "submission",
  reportId,
  batterySpecs,
  calculations,
  loads,
  chartDataUrl,
  ieee485Result,
  revisionLetter,
  docNumber,
  savedAt,
  status,
  pro = false,
}: IEEE485PDFReportProps) => {
  const energyKwh = (batterySpecs.capacity * batterySpecs.voltage) / 1000;
  const generatedDate = reportDateTimeLabel();

  // EBATT-214 Sprint 5 — status defaults:
  //   - Explicit `status` prop wins.
  //   - Otherwise derive from legacy `tier` (draft → S0, submission → S3).
  // This preserves backwards compatibility for callers still passing `tier`.
  const effectiveStatus: DocStatus =
    status ?? (tier === "draft" ? "S0" : "S3");
  const footerRevisionLetter = revisionLetter ?? "\u2014";
  const footerDocNumber = docNumber ?? "(unsaved)";
  const footerDate = reportDateLabel(savedAt && savedAt.length > 0 ? savedAt : undefined);

  // EBATT-763 Sprint 2 (#924): lithium and NiCd results carry no IEEE 485
  // method or clause attribution (ADR-016 (j.ii)). `scoped` gates every site
  // below; each `scoped` arm is the lead-acid copy, unchanged.
  const scoped = reportCarriesIeee485Attribution(
    batterySpecs.type,
    ieee485Result?.sizingProvenance,
  );
  // EBATT-993: a NiCd surface claims the IEEE 1115 method ONLY when the result
  // carries the EBATT-964 method note. A stored pre-964 result keeps the
  // generic-estimate layout it was produced with.
  const isNicadChemistry = batterySpecs.type.trim().toLowerCase() === "nicad";
  const isNicad = isNicadChemistry && nicadResultCarriesMethod(ieee485Result);

  // EBATT-913 Sprint 1 — switch on the block's PRESENCE, never the chemistry
  // string (operator amendment B3). A stored pre-L2 result has no block and
  // keeps the generic estimate body byte for byte.
  const lfp =
    ieee485Result && "lithiumSizing" in ieee485Result
      ? (ieee485Result.lithiumSizing ?? null)
      : null;
  const lfpTitle = lfp ? lithiumReportTitle(lfp.provisional, tier === "draft") : null;

  const documentProps = lfpTitle
    ? { ...getTierDocumentProps(tier, "ieee485"), title: lfpTitle }
    : isNicad
      ? {
          ...getTierDocumentProps(tier, "ieee485"),
          title: nicadReportTitle(tier === "draft"),
        }
      : scoped
        ? getTierDocumentProps(tier, "ieee485")
        : {
            ...getTierDocumentProps(tier, "ieee485"),
            title:
              tier === "draft"
                ? `${GENERIC_ESTIMATE_REPORT_TITLE} - Draft Evaluation`
                : GENERIC_ESTIMATE_REPORT_TITLE,
          };

  // EBATT-441 SPEC 5 Sprint 6. `null` for every request that supplied no voltage
  // inputs - Journey A. When null, NO voltage row renders at all: an omitted row
  // is correct when the value is unknown; a defaulted one presented as a choice
  // is not (SPEC 5 Sprint 6 test 2).
  const vw = ieee485Result?.voltageWindow ?? null;
  // `batterySpecs.type` is typed `string` (generated/types.ts:21), so the ADR-019
  // record cannot be indexed with it directly. Widen the READ, never the table -
  // the established idiom at CosmicIEEE485SizingCalculator.tsx:238. A chemistry
  // absent from the table yields `undefined`, which never equals a number, so the
  // default label is simply omitted. Fail-safe by construction.
  const eodvDefaultForType = (
    DEFAULT_EODV_VPC as Record<string, number | undefined>
  )[batterySpecs.type];

  return (
    <Document {...documentProps}>
      {/* Page 1: Summary & Load Profile */}
      <Page size="A4" style={styles.page} wrap>
        {!pro && <Watermark status={effectiveStatus} />}
        <Text style={styles.title}>
          {lfpTitle
            ? lfpTitle
            : isNicad
              ? nicadReportTitle(tier === "draft")
              : scoped
                ? tier === "draft"
                  ? "IEEE 485 Battery Sizing Report - Draft Evaluation"
                  : "IEEE 485 Battery Sizing Report"
                : tier === "draft"
                  ? `${GENERIC_ESTIMATE_REPORT_TITLE} - Draft Evaluation`
                  : GENERIC_ESTIMATE_REPORT_TITLE}
        </Text>
        <Text style={{ fontSize: 10, color: "#718096", marginBottom: 16 }}>
          Generated: {generatedDate} | eBatt.ai{" "}
          {tier === "draft" ? "(Draft)" : ""}
        </Text>

        {lfp ? (
          <IEEE485LithiumReportSection lithium={lfp} />
        ) : (
          <>
        {/* Accuracy notice — copy shared with the calculator page via
            IEEE485_ACCURACY_NOTICE so the two cannot drift. Issues #697, #700.
            Placed above the capacity figure deliberately: a reader must not be
            able to take the headline number without seeing this. */}
        <View
          style={{
            borderWidth: 1,
            borderColor: "#d97706",
            backgroundColor: "#fffbeb",
            borderRadius: 4,
            padding: 10,
            marginBottom: 16,
          }}
          wrap={false}
        >
          <Text
            style={{ fontSize: 11, fontWeight: "bold", color: "#92400e" }}
          >
            {IEEE485_ACCURACY_NOTICE.heading}
          </Text>
          <Text
            style={{ fontSize: 9, color: "#92400e", marginTop: 4, lineHeight: 1.4 }}
          >
            {IEEE485_ACCURACY_NOTICE.body}
          </Text>
        </View>

        {/* EBATT-993: the NiCd method block. States the method that actually
            ran, the result's own rating basis and the rating-factor source.
            No `.map` inside a `wrap={false}` block (pdf-wrap RULE A). */}
        {isNicad && ieee485Result && (
          <View style={[styles.section, styles.blueBox]} wrap={false}>
            <Text style={styles.sectionTitle}>{NICAD_METHOD_HEADING}</Text>
            <Text style={styles.text}>{nicadRatingBasisLine(ieee485Result)}</Text>
            <Text style={styles.text}>{NICAD_METHOD_SENTENCE}</Text>
            <Text style={styles.text}>{nicadKtBasisShort(ieee485Result)}</Text>
          </View>
        )}

        {/* Battery Specifications Section */}
        <View style={[styles.section, styles.blueBox]} wrap={false}>
          <Text style={styles.sectionTitle}>Battery Specifications</Text>

          <View style={styles.highlightBox}>
            <Text style={{ fontSize: 11, color: "#4a5568", marginBottom: 4 }}>
              Required Battery Capacity
            </Text>
            <Text style={styles.capacityHighlight}>
              {batterySpecs.capacity.toLocaleString()} Ah
            </Text>
            <Text style={styles.text}>
              at {batterySpecs.voltage}V DC = {energyKwh.toFixed(1)} kWh
            </Text>
          </View>

          <Text style={styles.subsectionTitle}>System Configuration</Text>
          <View style={styles.list}>
            <Text style={styles.listItem}>
              Battery Type: {batterySpecs.typeName}
            </Text>
            <Text style={styles.listItem}>
              Maximum Depth of Discharge:{" "}
              {(batterySpecs.maxDOD * 100).toFixed(0)}%
            </Text>
            {/* EBATT-458 (P10) Sprint 4 — D1. `maxDOD` sits in a list whose other
                entries ARE engine-read. It is `checked-not-sized`: EBATT-457 (P09)
                compares the sized result against it to raise a warning
                (server/depth-of-discharge.ts; engine-ieee485.ts:829, ADR-018 b.11) and
                never sizes from it. Rendered as a sibling <Text> so the merged
                "Maximum Depth of Discharge: 80%" run stays contiguous for
                ieee485-maxdod-convention.test.ts:117. */}
            <Text style={styles.note}>{CHECKED_NOT_SIZED_NOTE}</Text>
            <Text style={styles.listItem}>
              {TEMPERATURE_INPUT_LABEL}: {batterySpecs.temperature}°C
            </Text>
            <Text style={styles.listItem}>
              Industry Application: {batterySpecs.industryName}
            </Text>
            <Text style={styles.listItem}>
              System Voltage: {batterySpecs.voltage}V DC
            </Text>
            {/* EBATT-441 Sprint 6 — the ADR-019 voltage window, echoed from the
                verdict rather than back-derived (voltage-window.ts
                VoltageWindowEcho). `cond ? … : null` throughout and never
                `cond && …`: @react-pdf/renderer receives the `false` from a
                short-circuit as a child, and this section has no guard for it. */}
            {vw ? (
              <Text style={styles.listItem}>
                End-of-Discharge Voltage:{" "}
                {vw.inputs.endOfDischargeVoltage.toFixed(2)} V/cell
                {/* States EQUALITY, not provenance. `endOfDischargeVoltage` is
                    the POST-default-resolved value (voltage-window-inputs.ts:53,
                    `supplied ?? DEFAULT_EODV_VPC[batteryType]`), so whether the
                    operator typed it or omitted it is already gone by here. An
                    engineer who deliberately picks vrla's 1.85 must not have that
                    choice reported to a document reviewer as a default. */}
                {vw.inputs.endOfDischargeVoltage === eodvDefaultForType
                  ? " (equal to the ADR-019 (a) figure for this chemistry)"
                  : ""}
              </Text>
            ) : null}
            {vw && vw.inputs.equalizeVoltage !== null ? (
              <Text style={styles.listItem}>
                Equalizing Voltage: {vw.inputs.equalizeVoltage.toFixed(2)} V/cell
              </Text>
            ) : null}
            {vw && vw.inputs.minOperatingVoltage !== null ? (
              <Text style={styles.listItem}>
                Minimum Load Operating Voltage:{" "}
                {vw.inputs.minOperatingVoltage.toFixed(1)}V DC
              </Text>
            ) : null}
            {vw && vw.inputs.maxChargeVoltage !== null ? (
              <Text style={styles.listItem}>
                Maximum Charge Voltage: {vw.inputs.maxChargeVoltage.toFixed(1)}V
                DC
              </Text>
            ) : null}
            {/* Journey B in the PAID document. The engine appends the verdict's
                breach to `warnings` (engine-ieee485.ts:513) and this report
                renders `complianceNotes` only, so without these two lines a
                bound breach never reaches the buyer. Targeted rather than a
                `warnings` dump: a dump would surface every PRE-EXISTING engine
                warning into the paid document for the first time. Both bounds
                render because ADR-019:129-130 makes them mandatory rather than
                alternatives. Every string below reports a number computed above
                it — no "compliant", no "verified", no "approved". */}
            {vw?.lowerBound && !vw.lowerBound.satisfied ? (
              <Text style={styles.listItem}>
                {isNicad
                  ? NICAD_VOLTAGE_WINDOW_PREFIX
                  : "Voltage-window check (IEEE 485 §6.2.2, ADR-019 (c)):"}{" "}
                the string
                bottoms at {vw.lowerBound.stringVoltage.toFixed(1)}V against a{" "}
                {vw.lowerBound.limitVoltage.toFixed(1)}V minimum —{" "}
                {Math.abs(vw.lowerBound.marginVolts).toFixed(1)}V below the
                limit.
              </Text>
            ) : null}
            {vw?.upperBound && !vw.upperBound.satisfied ? (
              <Text style={styles.listItem}>
                {isNicad
                  ? NICAD_VOLTAGE_WINDOW_PREFIX
                  : "Voltage-window check (IEEE 485 §6.2.2, ADR-019 (c)):"}{" "}
                the string
                reaches {vw.upperBound.stringVoltage.toFixed(1)}V at equalize
                against a {vw.upperBound.limitVoltage.toFixed(1)}V maximum —{" "}
                {Math.abs(vw.upperBound.marginVolts).toFixed(1)}V above the
                limit.
              </Text>
            ) : null}
          </View>
        </View>

        {/* Load Profile Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Load Profile</Text>

          {/* Load Profile Chart */}
          {chartDataUrl && (
            <View style={styles.chartContainer}>
              <Image src={chartDataUrl} style={styles.chartImage} />
              <Text style={styles.chartCaption}>
                Stacked load profile visualization showing power demand over
                time
              </Text>
            </View>
          )}

          {/* Load Profile Metrics */}
          <View style={styles.greenBox} wrap={false}>
            <Text style={styles.subsectionTitle}>Load Profile Summary</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              <Text style={[styles.text, { width: "50%" }]}>
                Total Duration:{" "}
                {(calculations.loadAnalysis.totalDuration * 60).toFixed(0)}{" "}
                minutes
              </Text>
              <Text style={[styles.text, { width: "50%" }]}>
                Average Current:{" "}
                {calculations.loadAnalysis.avgCurrent.toFixed(1)} A
              </Text>
              <Text style={[styles.text, { width: "50%" }]}>
                Peak Current: {calculations.loadAnalysis.peakCurrent.toFixed(1)}{" "}
                A
              </Text>
              <Text style={[styles.text, { width: "50%" }]}>
                Peak/Average Ratio:{" "}
                {calculations.loadAnalysis.peakToAverageRatio.toFixed(2)}
              </Text>
            </View>
          </View>

          {/* Load Details Table */}
          {/*
           * EBATT-429 Sprint 6 — THE CONTAINER WRAPS, THE ROWS STAY ATOMIC.
           * This View carried `wrap={false}`, which clamped the whole table to
           * one page: measured 10 of 21 loads, 11 of 60 and 11 of 120, with
           * @react-pdf warning "Node of type VIEW can't wrap between pages and
           * it's bigger than available page height" and silently discarding the
           * overflow on a PAID report. `loads` is the user's own list and has no
           * cap, so this container must be allowed to paginate.
           *
           * The `wrap={false}` on each ROW below — the header row included, it
           * carries `styles.tableRow` too — is the mandatory other half, not
           * polish. `styles.tableRow` carries `minHeight: 24` + `alignItems:
           * "center"` — the signature Sprint 4 measured as LOSSY on the splitting
           * path (60-row table, 19 rows survived, pages 2-4 blank). Removing the
           * container's prop without making the rows atomic in the same change
           * trades this clamp for something worse. Precedent and the full
           * rationale: `src/lib/reports/components.tsx:262-289`.
           */}
          <View>
            <Text style={styles.subsectionTitle}>Load Details</Text>
            <View style={styles.table}>
              {/*
               * EBATT-440 Sprint 1 — `fixed` REPEATS this header onto the
               * continuation pages of the wrapping container above. MEASURED on
               * this document, not assumed from the @react-pdf docs (the Sprint 6
               * builder declined to guess these semantics): 60 loads render 6
               * pages, 3 of which carry load rows. Before: 1 page carried the
               * header, so 2 row-bearing pages opened on unlabelled numbers.
               * After: 3 of 3, and 0 pages WITHOUT rows carry it — `fixed` here
               * repeats across the parent's page span and does NOT leak
               * document-wide. Both arms are guarded in
               * `src/__tests__/reports/ieee485-table-header-repetition.test.ts`
               * (path only — line citations drift).
               *
               * `wrap={false}` stays. It is the EBATT-429 Sprint 6 matched pair
               * described above and `fixed` is orthogonal to it: repetition, not
               * atomicity. ADR-0007 is unchanged by this.
               */}
              <View
                fixed
                wrap={false}
                style={[styles.tableRow, styles.tableHeader]}
              >
                <Text style={styles.tableCellNarrow}>Type</Text>
                <Text style={styles.tableCell}>Power (kW)</Text>
                <Text style={styles.tableCell}>Current (A)</Text>
                <Text style={styles.tableCell}>Start (min)</Text>
                <Text style={styles.tableCell}>End (min)</Text>
                <Text style={styles.tableCell}>Duration</Text>
              </View>
              {loads.map((load, index) => (
                <View key={index} wrap={false} style={styles.tableRow}>
                  <Text style={styles.tableCellNarrow}>
                    {load.type.toUpperCase()}
                  </Text>
                  <Text style={styles.tableCell}>{load.power.toFixed(2)}</Text>
                  <Text style={styles.tableCell}>
                    {load.current.toFixed(1)}
                  </Text>
                  <Text style={styles.tableCell}>{load.startTime}</Text>
                  <Text style={styles.tableCell}>{load.endTime}</Text>
                  <Text style={styles.tableCell}>{load.duration} min</Text>
                </View>
              ))}
            </View>
            {loads.some((l) => l.description) && (
              <View style={{ marginTop: 8 }}>
                <Text
                  style={{ fontSize: 10, fontWeight: "bold", marginBottom: 4 }}
                >
                  Load Descriptions:
                </Text>
                {loads
                  .filter((l) => l.description)
                  .map((load, index) => (
                    <Text key={index} style={{ fontSize: 9, color: "#4a5568" }}>
                      • {load.description}
                    </Text>
                  ))}
              </View>
            )}
          </View>
        </View>

        {/* Force page break before engineering calculations */}
        <View break>
          <Text style={styles.title}>Detailed Engineering Calculations</Text>
        </View>

        {/* Temperature Correction Factors (IEEE 485 §6.3.2; not ADR-019 compensation) */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            1. Temperature Correction Factors
          </Text>

          <View style={styles.subsection} wrap={false}>
            <Text style={styles.subsectionTitle}>
              1.1 Temperature Correction Factor (K_temp)
            </Text>
            {/* EBATT-763 Sprint 2: the lead-acid copy below is the `scoped`
                arm, unchanged; lithium and NiCd read GENERIC_TEMPERATURE_BASIS. */}
            {scoped ? (
              <>
                <Text style={styles.text}>
                  Per IEEE 485, battery capacity varies with temperature:
                </Text>
                {/* EBATT-461 Sprint 4a: this block transcribed a closed form the
                    engine no longer evaluates. getTemperatureFactor
                    (engine-ieee485.ts:245-251) now delegates to
                    evaluateTemperatureCorrection, which reads the transcribed
                    IEEE 485-2020 Table 1, so §1.1 describes a LOOKUP, not
                    arithmetic. The prose below is the report's claim about the
                    method and must keep matching that evaluator: the linear
                    interpolation and two-decimal rounding
                    (server/temperature-correction.ts:126-147), the 4.4°C floor
                    clamp flagged as outside the standard (:117-123), and the flat
                    1.0 at or above the reference (:108-114).
                    The retired string is pinned out of this file by
                    src/__tests__/tools/ieee485-pdf-claim-parity.test.ts — do not
                    quote it here, the guard scans this file including its comments.
                    No above-48.9°C clamp or warning belongs here: the `T >= 25`
                    guard fires before the table is consulted, so the table's warm
                    bound is unreachable by construction (ADR-017 (h.2)).
                    The branch below is THREE-way, and the 4.4°C arm is the load-
                    bearing one: below the table's coldest row
                    evaluateTemperatureCorrection returns the clamped 1.300 with
                    `outsideStandard: true` (:117-123) BEFORE the table scan at
                    :126-147 runs, so no row is read and nothing is interpolated.
                    Describing that value as a Table 1 lookup would assert a
                    provenance it does not have — the same attribution the engine
                    itself refuses at engine-ieee485.ts:603, and it would contradict
                    this section's own disclosure a few lines down. Gated by
                    ieee485-pdf-claim-parity.test.ts (source structure) and rendered
                    at 0/20/30°C by reports/ieee485-pdf-temperature-copy.test.ts. */}
                <Text style={styles.text}>
                  {batterySpecs.temperature < 4.4
                    ? `IEEE 485-2020 ${IEEE485_TEMPERATURE_CLAUSE} tabulates no correction factor below its coldest row, so at this sizing temperature no factor was looked up. What K_temp carries instead is stated below.`
                    : batterySpecs.temperature < 25
                      ? `K_temp is read from IEEE 485-2020 ${IEEE485_TEMPERATURE_CLAUSE} Table 1, interpolated linearly between the two adjacent tabulated rows and rounded to two decimals.`
                      : `K_temp is 1.0 at or above the 25°C reference. ${IEEE485_TEMPERATURE_CLAUSE} treats sizing at the standard temperature as conservative practice: the additional capacity a warmer cell delivers is retained as design margin rather than sized away.`}
                </Text>
                <Text style={styles.text}>
                  Table 1 is scoped to cells of nominal 1.215 specific gravity rated
                  at 25°C. Consult the manufacturer for the specific battery.
                </Text>
                {batterySpecs.temperature < 4.4 && (
                  <Text style={styles.note}>
                    Below 4.4°C — the coldest Table 1 row — the factor is held at
                    1.300 and is not an IEEE 485 value. The standard defers
                    below-range temperatures to the battery manufacturer.
                  </Text>
                )}
              </>
            ) : isNicad ? (
              // EBATT-993: the NiCd method holds no below-4.4 °C note; the
              // standard's basis is 20 °C and Tt is 1.000 at and above it.
              <Text style={styles.text}>{NICAD_TEMPERATURE_BASIS}</Text>
            ) : (
              <>
                <Text style={styles.text}>{GENERIC_TEMPERATURE_BASIS}</Text>
                {batterySpecs.temperature < 4.4 && (
                  <Text style={styles.note}>{GENERIC_BELOW_TABLE_NOTE}</Text>
                )}
              </>
            )}
            <Text style={styles.formula}>
              K_temp = {calculations.temperatureFactors.Kt.toFixed(4)}
            </Text>
            {/* EBATT-413: the predicate is `> 1`, not `>= 1`. The factor is exactly
                1.0 at and above 25°C and > 1 below it, so under `>= 1` the else
                branch was unreachable and the report asserted that no derating had
                been applied in exactly the cases where up to +82% had been. */}
            <Text style={styles.note}>
              {isNicad
                ? calculations.temperatureFactors.Kt > 1
                  ? `Below the 20 °C rating basis: the derated section sum raises required capacity by ${(
                      (calculations.temperatureFactors.Kt - 1) *
                      100
                    ).toFixed(1)}%.`
                  : "Effective ratio F_T ÷ F_0 = 1.000: no temperature derating applies at or above the 20 °C rating basis."
                : calculations.temperatureFactors.Kt > 1
                  ? `Below the 25°C reference: required capacity is increased by ${(
                      (calculations.temperatureFactors.Kt - 1) *
                      100
                    ).toFixed(1)}%.`
                  : "At or above the 25°C reference: no temperature correction is applied."}
            </Text>
          </View>

          {/* EBATT-413: this subsection previously claimed the Peukert exponent
              was adjusted for temperature. No such adjustment is performed
              anywhere: the value is the chemistry's published exponent, read
              straight from the specs table. The note is unconditional by design —
              the prior ternary branched on a threshold of 1.2, which no chemistry
              reaches (max is vrla 1.15), so it was a second unreachable branch of
              the same defect class. The former §1.3 (the rate-factor subsection)
              was deleted outright: its value is a hardcoded 1.0 with no
              computation behind it anywhere in the repo.
              The retired strings are pinned out by
              src/__tests__/tools/ieee485-pdf-claim-parity.test.ts.
              EBATT-458 (P10) Sprint 4: the note below is now single-sourced from
              REFERENCE_ONLY_NOTE (@/lib/calculations/shared/reference-only-parameters)
              rather than a retyped literal; the rendered text is unchanged. */}
          <View style={styles.subsection} wrap={false}>
            <Text style={styles.subsectionTitle}>1.2 Peukert Number (n)</Text>
            <Text style={styles.text}>
              The published Peukert exponent for this battery chemistry:
            </Text>
            <Text style={styles.formula}>
              Peukert Number (n) ={" "}
              {calculations.temperatureFactors.adjustedPeukertN.toFixed(4)}
            </Text>
            <Text style={styles.note}>{REFERENCE_ONLY_NOTE}</Text>
          </View>
        </View>

        <View style={styles.divider} />

        {/* Capacity Factors */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            2. Capacity Adjustment Factors
          </Text>

          <View style={styles.subsection} wrap={false}>
            <Text style={styles.subsectionTitle}>2.1 Temperature Margin</Text>
            <Text style={styles.text}>
              Additional margin for temperature deviation from optimal:
            </Text>
            <Text style={styles.formula}>
              Temperature Margin ={" "}
              {calculations.capacityFactors.tempMarginAdjustment.toFixed(4)}
            </Text>
            {/* EBATT-937 (OD-55 b): the printed value is the hook's 1.0 constant;
                no capacity expression reads it. EBATT-993 adds the NiCd arm, so
                a live (method-carrying) NiCd result discloses it too; the
                pre-L2 lithium/NiCd generic estimate stays byte-identical. */}
            {(scoped || isNicad) && <Text style={styles.note}>{REFERENCE_ONLY_NOTE}</Text>}
          </View>

          <View style={styles.subsection} wrap={false}>
            <Text style={styles.subsectionTitle}>2.2 Aging Factor</Text>
            <Text style={styles.text}>
              End-of-life capacity compensation (battery + industry):
            </Text>
            <Text style={styles.formula}>
              Effective Aging Factor ={" "}
              {calculations.capacityFactors.effectiveAgingFactor.toFixed(4)}
            </Text>
          </View>

          <View style={styles.subsection} wrap={false}>
            <Text style={styles.subsectionTitle}>2.3 System Efficiency</Text>
            <Text style={styles.formula}>
              Effective Efficiency ={" "}
              {(calculations.capacityFactors.effectiveEfficiency * 100).toFixed(
                1,
              )}
              %
            </Text>
            {/* EBATT-937 (OD-52 d): the engine assigns the value but no sizing
                arithmetic reads it. EBATT-993 adds the NiCd arm; the pre-L2
                lithium/NiCd generic estimate stays byte-identical. */}
            {(scoped || isNicad) && <Text style={styles.note}>{REFERENCE_ONLY_NOTE}</Text>}
          </View>

          <View style={styles.subsection} wrap={false}>
            {scoped ? (
              <Text style={styles.subsectionTitle}>
                2.4 Design Margin (K_dm) - IEEE 485-2020{" "}
                {IEEE485_DESIGN_MARGIN_CLAUSE}
              </Text>
            ) : (
              <Text style={styles.subsectionTitle}>
                2.4 Design Margin (K_dm)
              </Text>
            )}
            {scoped ? (
              <Text style={styles.text}>
                Per IEEE Std 485-2020 {IEEE485_DESIGN_MARGIN_CLAUSE}, a design
                margin is applied to account for unforeseen additions to the DC
                system, less than optimum operating conditions, and aging of the
                battery.
              </Text>
            ) : (
              <Text style={styles.text}>{GENERIC_DESIGN_MARGIN_BODY}</Text>
            )}
            <Text style={styles.formula}>
              K_dm ={" "}
              {(calculations.capacityFactors.totalMargin * 100).toFixed(0)}%{" "}
              (factor: {calculations.capacityFactors.totalMargin.toFixed(2)})
            </Text>
            {scoped && (
              <Text style={styles.note}>
                Typical design margins range from 10% to 15% per IEEE 485-2020.
              </Text>
            )}
          </View>
        </View>

        <View style={styles.divider} />

        {/* Final Calculation - IEEE 485-2020 Compliant */}
        <View style={[styles.section, styles.highlightBox]} wrap={false}>
          <Text style={styles.sectionTitle}>3. Final Capacity Calculation</Text>
          {isNicad ? (
            <Text style={styles.text}>{NICAD_WORKSHEET_LEAD}</Text>
          ) : scoped ? (
            <Text style={styles.text}>
              Per IEEE Std 485-2020 Section 6 (Duty Cycle Method):
            </Text>
          ) : (
            <Text style={styles.text}>{GENERIC_DUTY_CYCLE_LEAD}</Text>
          )}
          <Text style={styles.formula}>
            C_required = C_uncorrected × K_temp × K_age × K_dm
          </Text>
          <Text style={styles.text}>Where:</Text>
          <View style={styles.list}>
            <Text style={styles.listItem}>
              • C_uncorrected = Maximum cumulative cell size from duty cycle
              analysis
            </Text>
            <Text style={styles.listItem}>
              • K_temp = Temperature correction factor (
              {ieee485Result?.temperatureFactor?.toFixed(3) || "1.000"})
            </Text>
            <Text style={styles.listItem}>
              • K_age = Aging factor (
              {ieee485Result?.agingFactor?.toFixed(2) ||
                calculations.capacityFactors.effectiveAgingFactor.toFixed(2)}
              )
            </Text>
            {/* EBATT-485 (#717): BOTH arms go through `marginFactorToPercent`.
                Converting only the first would leave one rendered sentence whose
                precision depends on which arm fires — the exact defect class this
                change closes. `.toFixed(0)` printed 13% for a 1.125 margin while
                the Calculation Record printed 12.5% for the same job. */}
            <Text style={styles.listItem}>
              • K_dm = Design margin (
              {ieee485Result
                ? marginFactorToPercent(ieee485Result.designMargin)
                : marginFactorToPercent(
                    calculations.capacityFactors.totalMargin,
                  )}
              %)
            </Text>
          </View>
          <Text style={[styles.formula, { fontSize: 12, fontWeight: "bold" }]}>
            Final Capacity = {batterySpecs.capacity.toLocaleString()} Ah
          </Text>
        </View>

        {/* IEEE 485 Duty Cycle Worksheet */}
        {ieee485Result && ieee485Result.periods.length > 0 && (
          // EBATT-429 Sprint 6 — same matched pair as Load Details above: the
          // container wraps, the rows below are atomic. `periods` is engine-derived
          // from the load profile and unbounded; clamped it showed 25 of 40.
          <View style={styles.section}>
            {scoped ? (
              <Text style={styles.sectionTitle}>
                4. IEEE 485-2020 Duty Cycle Worksheet
              </Text>
            ) : (
              <Text style={styles.sectionTitle}>4. Duty Cycle Worksheet</Text>
            )}
            <View style={styles.table}>
              {/*
               * EBATT-440 Sprint 1 — same `fixed` repetition as Load Details
               * above, same measured basis. 40 periods render 6 pages, 2 of which
               * carry period rows. Before: 1 page carried the header, leaving 1
               * row-bearing page unlabelled. After: 2 of 2, with 0 header-only
               * pages — and it is that 0, on a 6-page render where only 2 pages
               * carry rows, that rules out a document-wide `fixed` scope. (The
               * `periodCount: 0` render is a weaker check: the guard at the
               * section above skips this markup entirely, so it would show 0
               * either way.)
               *
               * `wrap={false}` stays, for the reason at the Load Details header.
               * Guard: `src/__tests__/reports/ieee485-table-header-repetition.test.ts`.
               */}
              <View
                fixed
                wrap={false}
                style={[styles.tableRow, styles.tableHeader]}
              >
                <Text style={[styles.tableCell, { flex: 0.5 }]}>Period</Text>
                <Text style={styles.tableCell}>Time (min)</Text>
                <Text style={styles.tableCell}>Load (A)</Text>
                <Text style={styles.tableCell}>ΔI (A)</Text>
                <Text style={styles.tableCell}>t to §-end</Text>
                <Text style={styles.tableCell}>{KT_HOURS_HEADER}</Text>
                <Text style={styles.tableCell}>Section term (Ah)</Text>
                <Text style={styles.tableCell}>Cum. in section</Text>
              </View>
              {ieee485Result.periods.map(
                (period: DutyCyclePeriod, idx: number) => {
                  // EBATT-437 / ADR-015 D2 — selected by POSITION, never by
                  // `value === 0`: a zero-valued term inside the section is a
                  // real result and must print as `0.00`.
                  const inSection =
                    period.periodNumber <= ieee485Result.worstCasePeriod;
                  return (
                    <View
                      key={idx}
                      wrap={false}
                      style={[
                        styles.tableRow,
                        period.periodNumber === ieee485Result.worstCasePeriod
                          ? { backgroundColor: "#fef3c7" }
                          : {},
                      ]}
                    >
                      <Text style={[styles.tableCell, { flex: 0.5 }]}>
                        {period.periodNumber}
                        {period.periodNumber === ieee485Result.worstCasePeriod
                          ? " ★"
                          : ""}
                      </Text>
                      <Text style={styles.tableCell}>{period.startTime}</Text>
                      <Text style={styles.tableCell}>
                        {period.loadAtEnd.toFixed(1)}
                      </Text>
                      <Text style={styles.tableCell}>
                        {period.loadChange >= 0 ? "+" : ""}
                        {period.loadChange.toFixed(1)}
                      </Text>
                      <Text style={styles.tableCell}>
                        {inSection
                          ? period.timeToEnd
                          : IEEE485_OUT_OF_SECTION_CELL}
                      </Text>
                      <Text style={styles.tableCell}>
                        {inSection
                          ? formatKtHours(period.Kt, period.timeToEnd)
                          : IEEE485_OUT_OF_SECTION_CELL}
                      </Text>
                      <Text style={styles.tableCell}>
                        {/* Signed. NEVER Math.abs, and never the `+`-prefixed
                            formatter the ΔI column above uses — ADR-015 rules
                            sign suppression here a parity defect. */}
                        {inSection
                          ? period.cellSizeContribution.toFixed(2)
                          : IEEE485_OUT_OF_SECTION_CELL}
                      </Text>
                      <Text style={[styles.tableCell, { fontWeight: "bold" }]}>
                        {inSection
                          ? period.cumulativeCellSize.toFixed(2)
                          : IEEE485_OUT_OF_SECTION_CELL}
                      </Text>
                    </View>
                  );
                },
              )}
            </View>
            <Text style={{ fontSize: 9, marginTop: 4, color: "#78716c" }}>
              ★ Last period of the governing section S ={" "}
              {ieee485Result.worstCasePeriod}{" "}
              {isNicad
                ? NICAD_WORKSHEET_NOTE
                : scoped
                  ? "(IEEE 485-2020 §6.4.2: the battery is sized on the largest section total, not on the whole cycle)."
                  : "(the battery is sized on the largest section total, not on the whole cycle)."}{" "}
              Periods after it fall outside that section and show{" "}
              {IEEE485_OUT_OF_SECTION_CELL}. Uncorrected cell size:{" "}
              {ieee485Result.uncorrectedCellSize.toFixed(2)} Ah
            </Text>
          </View>
        )}

        {/* IEEE 485 Compliance Notes */}
        {ieee485Result && ieee485Result.complianceNotes.length > 0 && (
          <View style={[styles.section, styles.greenBox]} wrap={false}>
            <Text style={styles.sectionTitle}>
              {isNicad
                ? NICAD_COMPLIANCE_HEADING
                : scoped
                  ? "IEEE 485-2020 Compliance"
                  : "Calculation Notes"}
            </Text>
            <View style={styles.list}>
              {ieee485Result.complianceNotes.map(
                (note: string, idx: number) => (
                  <Text key={idx} style={styles.listItem}>
                    • {note}
                  </Text>
                ),
              )}
            </View>
          </View>
        )}

        {/* EBATT-456 (P24): sizing provenance. `wrap={false}` is safe here and
            does NOT trip pdf-wrap RULE A, which only flags a wrap={false} tag
            that encloses a `.map(` (scripts/pdf-wrap-guard.ts:386-393) — this
            block renders one Text and maps nothing. Plan §2 F5. */}
        {ieee485Result?.sizingProvenance && (
          <View style={[styles.section, styles.greenBox]} wrap={false}>
            <Text style={styles.sectionTitle}>{SIZING_PROVENANCE_HEADING}</Text>
            <Text style={styles.listItem}>
              {isNicad
                ? NICAD_PROVENANCE_COPY
                : SIZING_PROVENANCE_COPY[ieee485Result.sizingProvenance]}
            </Text>
          </View>
        )}

        {/* EBATT-724: the capacity-rating-basis sentences, from the result field.
            Renders nothing for a result stored before the field existed. */}
        <IEEE485RatingBasisPdf result={ieee485Result} />

        {/* EBATT-787: ADR-019 (b.2) charge voltages at the sizing temperature.
            Renders nothing for a result stored before the field existed. */}
        <IEEE485ChargeCompensationPdf result={ieee485Result} />

        {/* Engineering Notes */}
        <View style={[styles.section, styles.blueBox]} wrap={false}>
          <Text style={styles.sectionTitle}>Engineering Notes</Text>
          {scoped ? (
            <View style={styles.list}>
              <Text style={styles.listItem}>• {IEEE485_METHOD_NOTE}</Text>
              <Text style={styles.listItem}>
                • {IEEE485_KT_PROVENANCE_PREFIX}.
              </Text>
              <Text style={styles.listItem}>
                • Temperature correction per IEEE Std 485-2020{" "}
                {IEEE485_TEMPERATURE_CLAUSE}
              </Text>
              <Text style={styles.listItem}>
                • Design margin per IEEE Std 485-2020{" "}
                {IEEE485_DESIGN_MARGIN_CLAUSE}
              </Text>
              <Text style={styles.listItem}>
                • Aging factor per IEEE Std 485-2020 {IEEE485_AGING_CLAUSE}
              </Text>
              <Text style={styles.listItem}>
                • Load profile analysis identifies worst-case duty cycle period
              </Text>
            </View>
          ) : isNicad ? (
            <View style={styles.list}>
              <Text style={styles.listItem}>• {NICAD_ENGINEERING_NOTES[0]}</Text>
              <Text style={styles.listItem}>• {NICAD_ENGINEERING_NOTES[1]}</Text>
              <Text style={styles.listItem}>• {NICAD_ENGINEERING_NOTES[2]}</Text>
              <Text style={styles.listItem}>• {NICAD_ENGINEERING_NOTES[3]}</Text>
            </View>
          ) : (
            <View style={styles.list}>
              <Text style={styles.listItem}>• {GENERIC_ESTIMATE_LABEL}</Text>
              <Text style={styles.listItem}>
                • {GENERIC_ENGINEERING_NOTES[0]}
              </Text>
              <Text style={styles.listItem}>
                • {GENERIC_ENGINEERING_NOTES[1]}
              </Text>
              <Text style={styles.listItem}>
                • {GENERIC_ENGINEERING_NOTES[2]}
              </Text>
              <Text style={styles.listItem}>
                • {GENERIC_ENGINEERING_NOTES[3]}
              </Text>
            </View>
          )}
        </View>
          </>
        )}

        {/* Signature block (last-page section) — EBATT-214 Sprint 5. */}
        <View wrap={false}>
          <SignatureBlock />
        </View>

        {/* Fixed per-page doc-register metadata footer — EBATT-214 Sprint 5. */}
        <View
          fixed
          style={{
            position: "absolute",
            bottom: 50,
            left: 30,
            right: 30,
          }}
        >
          <DocMetadataFooter
            revisionLetter={footerRevisionLetter}
            docNumber={footerDocNumber}
            date={footerDate}
          />
        </View>

        <View
          style={
            tier === "draft"
              ? styles.footer
              : [styles.footer, styles.footerSubmissionGutter]
          }
          fixed
        >
          {getTierFooter(tier, reportId)}
        </View>

        <Text
          style={styles.pageNumber}
          render={({ pageNumber, totalPages }) =>
            `${pageNumber} / ${totalPages}`
          }
          fixed
        />
      </Page>
    </Document>
  );
};

// Export the PDF Download component
export const IEEE485PDFReport: React.FC<IEEE485PDFReportProps> = (props) => {
  if (!props.calculations || !props.batterySpecs || !props.loads) {
    return null;
  }

  const fileName = `battery-sizing-report-${props.batterySpecs.capacity}Ah-${props.batterySpecs.voltage}V.pdf`;

  return (
    <PDFDownloadLink
      document={<BatteryReport {...props} />}
      fileName={fileName}
      style={{ textDecoration: "none", width: "100%" }}
    >
      {({ loading, error }) => {
        if (error) {
          return (
            <button
              disabled
              className="w-full py-3 rounded-xl bg-red-500/20 border border-red-500/30 text-red-300 flex items-center justify-center gap-2 cursor-not-allowed"
            >
              <FileDown size={18} />
              Error Generating PDF
            </button>
          );
        }
        return (
          <button
            disabled={loading}
            className={`w-full py-3 rounded-xl border text-white flex items-center justify-center gap-2 transition-all ${
              loading
                ? "bg-slate-700/30 border-slate-600/30 cursor-wait"
                : "bg-cyan-600/20 border-cyan-500/30 hover:bg-cyan-600/30 hover:border-cyan-400/50"
            }`}
          >
            <FileDown size={18} className={loading ? "animate-pulse" : ""} />
            {loading ? "Generating PDF..." : "Download PDF Report"}
          </button>
        );
      }}
    </PDFDownloadLink>
  );
};

export default IEEE485PDFReport;
