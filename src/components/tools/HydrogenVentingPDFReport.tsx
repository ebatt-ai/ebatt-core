"use client";

import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet, Link,
  PDFDownloadLink,
} from "@react-pdf/renderer";
import { FileDown } from "lucide-react";
import { HydrogenVentingPDFReportProps } from "@/generated/types";
import {
  Watermark,
  getTierFooter,
  getTierDocumentProps,
} from "@/lib/pdf/watermark";
import { DocMetadataFooter } from "@/components/pdf/DocMetadataFooter";
import { SignatureBlock } from "@/components/pdf/SignatureBlock";
import type { DocStatus } from "@/lib/doc-register/types";
import { reportDateLabel, reportDateTimeLabel, reportFileStamp } from "@/lib/reports/report-date";
import { APERTURE_FLOOR_NOTE, HYDROGEN_PRODUCTION_NOTE, SAFETY_MARGIN_BASIS, STACK_EFFECT_NOTE, SAFETY_DISTANCE_LABEL, SAFETY_DISTANCE_CAVEAT, VERIFICATION_CLAIM, VERIFICATION_HREF, capacityBasisPlain } from "@/lib/calculations/shared/h2-venting-copy";

// Create styles matching EN 50272-2 compliance report look
const styles = StyleSheet.create({
  page: {
    padding: 30,
    fontSize: 11,
    fontFamily: "Helvetica",
  },
  title: {
    fontSize: 22,
    marginBottom: 8,
    fontWeight: "bold",
    color: "#0891b2",
  },
  subtitle: {
    fontSize: 12,
    marginBottom: 20,
    color: "#64748b",
  },
  section: {
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 14,
    marginBottom: 10,
    fontWeight: "bold",
    color: "#0891b2",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  subsectionTitle: {
    fontSize: 12,
    marginBottom: 6,
    fontWeight: "bold",
    color: "#334155",
  },
  text: {
    fontSize: 10,
    marginBottom: 4,
    lineHeight: 1.5,
  },
  blueBox: {
    backgroundColor: "#f0f9ff",
    padding: 12,
    borderRadius: 4,
    marginBottom: 14,
    borderLeftWidth: 3,
    borderLeftColor: "#0891b2",
  },
  greenBox: {
    backgroundColor: "#f0fdf4",
    padding: 12,
    borderRadius: 4,
    marginBottom: 14,
    borderLeftWidth: 3,
    borderLeftColor: "#10b981",
  },
  amberBox: {
    backgroundColor: "#fffbeb",
    padding: 12,
    borderRadius: 4,
    marginBottom: 14,
    borderLeftWidth: 3,
    borderLeftColor: "#f59e0b",
  },
  list: {
    marginLeft: 12,
    marginBottom: 8,
  },
  listItem: {
    fontSize: 10,
    marginBottom: 3,
  },
  formula: {
    fontFamily: "Courier",
    fontSize: 10,
    marginVertical: 6,
    backgroundColor: "#f1f5f9",
    padding: 8,
    borderRadius: 4,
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
    backgroundColor: "#f1f5f9",
    fontWeight: "bold",
  },
  tableCell: {
    flex: 1,
    fontSize: 10,
    padding: 6,
    textAlign: "left",
  },
  tableCellWide: {
    flex: 1.5,
    fontSize: 10,
    padding: 6,
    textAlign: "left",
  },
  footer: {
    position: "absolute",
    bottom: 30,
    left: 30,
    right: 30,
    textAlign: "center",
    fontSize: 9,
    color: "#64748b",
  },
  pageNumber: {
    position: "absolute",
    bottom: 30,
    right: 30,
    fontSize: 9,
    color: "#64748b",
  },
  complianceBadge: {
    padding: 12,
    borderRadius: 6,
    marginBottom: 16,
    textAlign: "center",
  },
  compliant: {
    backgroundColor: "#ecfdf5",
    borderWidth: 2,
    borderColor: "#10b981",
  },
  nonCompliant: {
    backgroundColor: "#fef2f2",
    borderWidth: 2,
    borderColor: "#ef4444",
  },
  complianceText: {
    fontSize: 16,
    fontWeight: "bold",
  },
  resultHighlight: {
    backgroundColor: "#ecfeff",
    padding: 10,
    borderRadius: 4,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: "#22d3ee",
  },
  resultLabel: {
    fontSize: 9,
    color: "#64748b",
    marginBottom: 2,
  },
  resultValue: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#0891b2",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginBottom: 10,
  },
  gridItem: {
    width: "50%",
    paddingRight: 8,
    paddingBottom: 6,
  },
  safetyIndicator: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 4,
  },
  safetyDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    marginVertical: 12,
  },
});

// The PDF Document component - exported for direct use with pdf()
export const HydrogenReport = ({
  tier = "submission",
  reportId,
  revisionLetter,
  docNumber,
  savedAt,
  status,
  projectName,
  location,
  batteryParams,
  roomParams,
  fanConfig,
  results,
  pro = false,
}: HydrogenVentingPDFReportProps) => {
  const generatedDate = reportDateTimeLabel();

  const systemVoltage =
    batteryParams.numCells *
    (batteryParams.batteryType === "NiCad" ? 1.2 : 2.0);

  // EBATT-214 Sprint 6 — status defaults (mirror IEEE485 Sprint 5 pattern):
  //   - Explicit `status` prop wins.
  //   - Otherwise derive from legacy `tier` (draft → S0, submission → S3).
  // This preserves backwards compatibility for callers still passing `tier`.
  const effectiveStatus: DocStatus =
    status ?? (tier === "draft" ? "S0" : "S3");
  const footerRevisionLetter = revisionLetter ?? "\u2014";
  const footerDocNumber = docNumber ?? "(unsaved)";
  const footerDate = reportDateLabel(savedAt && savedAt.length > 0 ? savedAt : undefined);

  const documentProps = getTierDocumentProps(tier, "hydrogen-venting");

  return (
    <Document {...documentProps}>
      <Page size="A4" style={styles.page} wrap>
        {!pro && <Watermark status={effectiveStatus} />}
        <Text style={styles.title}>
          {tier === "draft"
            ? "EN 50272-2 Battery Room Ventilation Report - Draft Evaluation"
            : "EN 50272-2 Battery Room Ventilation Report"}
        </Text>
        <Text style={styles.subtitle}>
          Generated: {generatedDate} | eBatt.ai{" "}
          {tier === "draft" ? "(Draft)" : ""}
        </Text>

        {/* Project Info */}
        {(projectName || location) && (
          <View style={styles.blueBox} wrap={false}>
            <Text style={styles.subsectionTitle}>Project Details</Text>
            {projectName && (
              <Text style={styles.text}>Project: {projectName}</Text>
            )}
            {location && <Text style={styles.text}>Location: {location}</Text>}
          </View>
        )}

        {/* Compliance Status */}
        <View
          wrap={false}
          style={[
            styles.complianceBadge,
            results.isCompliant ? styles.compliant : styles.nonCompliant,
          ]}
        >
          <Link src={VERIFICATION_HREF} style={[styles.complianceText, { color: results.isCompliant ? "#059669" : "#dc2626" }]}>
            {results.isCompliant ? VERIFICATION_CLAIM : "REVIEW REQUIRED"}
          </Link>
          <Text style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>
            Safety Margin: {results.safetyMargin}% {SAFETY_MARGIN_BASIS}
          </Text>
        </View>

        {/* Key Results */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>Key Results</Text>
          <View style={styles.grid}>
            <View style={styles.gridItem}>
              <View style={styles.resultHighlight}>
                <Text style={styles.resultLabel}>Hydrogen Production Rate</Text>
                <Text style={styles.resultValue}>
                  {results.hydrogenProduction} m³/h
                </Text>
              </View>
            </View>
            <View style={styles.gridItem}>
              <View style={styles.resultHighlight}>
                <Text style={styles.resultLabel}>
                  Required Ventilation Flow
                </Text>
                <Text style={styles.resultValue}>
                  {results.naturalVentFlow} m³/h
                </Text>
              </View>
            </View>
            <View style={styles.gridItem}>
              <View style={styles.resultHighlight}>
                <Text style={styles.resultLabel}>Required Aperture Area</Text>
                <Text style={styles.resultValue}>
                  {results.apertureArea} cm²
                </Text>
              </View>
            </View>
            <View style={styles.gridItem}>
              <View style={styles.resultHighlight}>
                <Text style={styles.resultLabel}>Opening Diameter</Text>
                <Text style={styles.resultValue}>
                  {results.requiredDiameter} cm
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* Battery Parameters */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>Battery Parameters</Text>
          <View style={styles.table}>
            <View style={[styles.tableRow, styles.tableHeader]}>
              <Text style={styles.tableCellWide}>Parameter</Text>
              <Text style={styles.tableCell}>Value</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Battery Type</Text>
              <Text style={styles.tableCell}>{batteryParams.batteryType}</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Charging Method</Text>
              <Text style={styles.tableCell}>
                {batteryParams.chargingMethod}
              </Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Number of Cells</Text>
              <Text style={styles.tableCell}>{batteryParams.numCells}</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Battery Capacity ({capacityBasisPlain(batteryParams.batteryType)})</Text>
              <Text style={styles.tableCell}>{batteryParams.capacity} Ah</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>System Voltage</Text>
              <Text style={styles.tableCell}>{systemVoltage.toFixed(1)} V</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>
                Gas Evolution Current (Igas)
              </Text>
              <Text style={styles.tableCell}>
                {batteryParams.gasEvolutionCurrent} mA/Ah
              </Text>
            </View>
          </View>
        </View>

        {/* Room Parameters */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>Room Parameters</Text>
          <View style={styles.table}>
            <View style={[styles.tableRow, styles.tableHeader]}>
              <Text style={styles.tableCellWide}>Parameter</Text>
              <Text style={styles.tableCell}>Value</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Room Dimensions</Text>
              <Text style={styles.tableCell}>
                {roomParams.length}m x {roomParams.width}m x {roomParams.height}
                m
              </Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Room Volume</Text>
              <Text style={styles.tableCell}>{roomParams.roomVolume} m³</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Ventilation Type</Text>
              <Text style={styles.tableCell}>{roomParams.ventilationType}</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>
                Height Difference (Inlet/Outlet)
              </Text>
              <Text style={styles.tableCell}>
                {roomParams.heightDifference} m
              </Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Ambient Temperature</Text>
              <Text style={styles.tableCell}>{roomParams.ambientTemp}°C</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCellWide}>Altitude</Text>
              <Text style={styles.tableCell}>{roomParams.altitude} m</Text>
            </View>
          </View>
        </View>

        {/* Fan Configuration (if Hybrid) */}
        {roomParams.ventilationType === "Hybrid" && fanConfig && (
          <View style={styles.section} wrap={false}>
            <Text style={styles.sectionTitle}>Fan Configuration</Text>
            <View style={styles.table}>
              <View style={[styles.tableRow, styles.tableHeader]}>
                <Text style={styles.tableCellWide}>Parameter</Text>
                <Text style={styles.tableCell}>Value</Text>
              </View>
              <View style={styles.tableRow}>
                <Text style={styles.tableCellWide}>Base Fan Flow Rate</Text>
                <Text style={styles.tableCell}>
                  {fanConfig.fanFlowRate} m³/h
                </Text>
              </View>
              <View style={styles.tableRow}>
                <Text style={styles.tableCellWide}>Fan Flow Margin</Text>
                <Text style={styles.tableCell}>{fanConfig.fanFlowMargin}%</Text>
              </View>
              <View style={styles.tableRow}>
                <Text style={styles.tableCellWide}>Fans in Base System</Text>
                <Text style={styles.tableCell}>{fanConfig.fansInParallel}</Text>
              </View>
              <View style={styles.tableRow}>
                <Text style={styles.tableCellWide}>Redundant Fans</Text>
                <Text style={styles.tableCell}>{fanConfig.fanRedundancy}</Text>
              </View>
              <View style={styles.tableRow}>
                <Text style={styles.tableCellWide}>Total Fans</Text>
                <Text style={styles.tableCell}>
                  {results.totalFansWithRedundancy}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Page break before Detailed Calculations */}
        <View break>
          <Text style={styles.title}>Detailed Calculations</Text>
          <Text style={styles.subtitle}>EN 50272-2:2001 Methodology</Text>
        </View>

        {/* Formula Section */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>1. Hydrogen Production Rate</Text>
          <Text style={styles.text}>
            Per EN 50272-2, the hydrogen generation volume (informational — not the required ventilation flow) is:
          </Text>
          <Text style={styles.text}>{HYDROGEN_PRODUCTION_NOTE}</Text>
          <View style={styles.formula}>
            <Text>QH2 = 0.42e-3 × n × Igas × {capacityBasisPlain(batteryParams.batteryType)} / 1000 [m³/h]</Text>
          </View>
          <Text style={styles.text}>Where:</Text>
          <View style={styles.list}>
            <Text style={styles.listItem}>
              • n = {batteryParams.numCells} cells
            </Text>
            <Text style={styles.listItem}>
              • Igas = {batteryParams.gasEvolutionCurrent} mA/Ah (per EN 50272-2
              Table 1)
            </Text>
            <Text style={styles.listItem}>• {capacityBasisPlain(batteryParams.batteryType)} = {batteryParams.capacity} Ah</Text>
          </View>
          <View style={styles.formula}>
            <Text>
              QH2 = 0.42e-3 × {batteryParams.numCells} ×{" "}
              {batteryParams.gasEvolutionCurrent} × {batteryParams.capacity} /
              1000
            </Text>
            <Text style={{ fontWeight: "bold", marginTop: 4 }}>
              QH2 = {results.hydrogenProduction} m³/h
            </Text>
          </View>
        </View>

        <View style={styles.divider} />

        {/* Ventilation Flow */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>2. Required Ventilation Flow</Text>
          <Text style={styles.text}>
            Per EN 50272-2, the required ventilation air flow Q is given directly
            by the standard formula — the 0.05 coefficient already embeds the
            dilution below the LEL and the safety factor, so Q is the required
            ventilation flow (no further dilution is applied):
          </Text>
          <View style={styles.formula}>
            <Text>Q = 0.05 × n × Igas × {capacityBasisPlain(batteryParams.batteryType)} / 1000 [m³/h]</Text>
            <Text style={{ marginTop: 4 }}>
              Q = 0.05 × {batteryParams.numCells} ×{" "}
              {batteryParams.gasEvolutionCurrent} × {batteryParams.capacity} /
              1000
            </Text>
            <Text style={{ fontWeight: "bold", marginTop: 4 }}>
              Q = {results.naturalVentFlow} m³/h
            </Text>
          </View>
        </View>

        <View style={styles.divider} />

        {/* Aperture Calculation */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>3. Aperture Area Calculation</Text>
          <Text style={styles.text}>EN 50272-2 standard aperture formula:</Text>
          <View style={styles.formula}>
            <Text>A = 28 × Q [cm²]</Text>
            <Text style={{ marginTop: 4 }}>
              A = 28 × {results.naturalVentFlow}
            </Text>
            <Text style={{ fontWeight: "bold", marginTop: 4 }}>
              Reported aperture: {results.apertureArea} cm²
            </Text>
            {results.stackEffectApplied && results.standardApertureArea ? (
              <Text style={{ marginTop: 4 }}>{`A = 28·Q with eBatt's 100 cm² floor: ${results.standardApertureArea} cm². ${STACK_EFFECT_NOTE}`}</Text>
            ) : null}
          </View>
          <Text style={[styles.text, { marginTop: 8 }]}>Equivalent circular opening diameter:</Text>
          <View style={styles.formula}>
            <Text>d = 2 × sqrt(A / π) = {results.requiredDiameter} cm</Text>
          </View>
          {results.safetyDistanceMm ? (<Text style={[styles.text, { marginTop: 8 }]}>{`${SAFETY_DISTANCE_LABEL}: ${results.safetyDistanceMm} mm. ${SAFETY_DISTANCE_CAVEAT}`}</Text>) : null}
        </View>

        <View style={styles.divider} />

        {/* Air Changes */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>4. Air Change Rate</Text>
          <Text style={styles.text}>
            Supplementary metric (not an EN 50272-2 requirement):
          </Text>
          <View style={styles.formula}>
            <Text>ACH = Q / Vroom</Text>
            <Text style={{ marginTop: 4 }}>
              ACH = {results.naturalVentFlow} / {roomParams.roomVolume}
            </Text>
            <Text style={{ fontWeight: "bold", marginTop: 4 }}>
              ACH = {results.naturalAirChanges} air changes/hour
            </Text>
          </View>
        </View>

        {/* Hybrid Ventilation Results */}
        {roomParams.ventilationType === "Hybrid" && (
          <>
            <View style={styles.divider} />
            <View style={styles.section} wrap={false}>
              <Text style={styles.sectionTitle}>5. Forced Ventilation</Text>
              <View style={styles.grid}>
                <View style={styles.gridItem}>
                  <Text style={styles.text}>Adjusted Fan Flow:</Text>
                  <Text style={{ fontWeight: "bold", fontSize: 11 }}>
                    {results.adjustedOneFanFlow} m³/h
                  </Text>
                </View>
                <View style={styles.gridItem}>
                  <Text style={styles.text}>Per-Fan Flow:</Text>
                  <Text style={{ fontWeight: "bold", fontSize: 11 }}>
                    {results.perFanFlow} m³/h
                  </Text>
                </View>
                <View style={styles.gridItem}>
                  <Text style={styles.text}>Forced Air Changes:</Text>
                  <Text style={{ fontWeight: "bold", fontSize: 11 }}>
                    {results.forcedAirChanges} ACH
                  </Text>
                </View>
              </View>
            </View>
          </>
        )}

        {/* Page break before Safety Information */}
        <View break>
          <Text style={styles.title}>Safety Information & Recommendations</Text>
        </View>

        {/* Hydrogen Safety Thresholds */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>Hydrogen Safety Thresholds</Text>
          <View style={styles.greenBox}>
            <View style={styles.safetyIndicator}>
              <View
                style={[styles.safetyDot, { backgroundColor: "#10b981" }]}
              />
              <Text style={styles.text}>&lt; 1% H2 - Normal operation</Text>
            </View>
            <View style={styles.safetyIndicator}>
              <View
                style={[styles.safetyDot, { backgroundColor: "#f59e0b" }]}
              />
              <Text style={styles.text}>
                1-2% H2 - Alarm level, increase ventilation
              </Text>
            </View>
            <View style={styles.safetyIndicator}>
              <View
                style={[styles.safetyDot, { backgroundColor: "#ef4444" }]}
              />
              <Text style={styles.text}>
                2-4% H2 - Shutdown level, evacuate area
              </Text>
            </View>
            <View style={styles.safetyIndicator}>
              <View
                style={[styles.safetyDot, { backgroundColor: "#7f1d1d" }]}
              />
              <Text style={styles.text}>
                &gt; 4% H2 - LEL (Lower Explosive Limit)
              </Text>
            </View>
          </View>
        </View>

        {/* Recommendations */}
        {results.recommendations.length > 0 && (
          <View style={styles.section} wrap={false}>
            <Text style={styles.sectionTitle}>Recommendations</Text>
            <View style={styles.blueBox}>
              {results.recommendations.map((rec, index) => (
                <Text key={index} style={styles.listItem}>
                  {index + 1}. {rec}
                </Text>
              ))}
            </View>
          </View>
        )}

        {/* Gas Evolution Reference */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>
            Gas Evolution Currents (EN 50272-2:2001 Table 1)
          </Text>
          <View style={styles.table}>
            <View style={[styles.tableRow, styles.tableHeader]}>
              <Text style={styles.tableCell}>Battery Type</Text>
              <Text style={styles.tableCell}>Float (mA/Ah)</Text>
              <Text style={styles.tableCell}>Boost (mA/Ah)</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCell}>VRLA (AGM/Gel)</Text>
              <Text style={styles.tableCell}>1</Text>
              <Text style={styles.tableCell}>8</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCell}>VLA (Flooded)</Text>
              <Text style={styles.tableCell}>5</Text>
              <Text style={styles.tableCell}>20</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tableCell}>NiCad</Text>
              <Text style={styles.tableCell}>5</Text>
              <Text style={styles.tableCell}>50</Text>
            </View>
          </View>
        </View>

        {/* Engineering Notes */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>Engineering Notes</Text>
          <View style={styles.amberBox}>
            <Text style={styles.listItem}>
              • The 0.05 coefficient includes empirical safety factors per
              standard
            </Text>
            <Text style={styles.listItem}>
              • {APERTURE_FLOOR_NOTE}
            </Text>
            <Text style={styles.listItem}>
              • Ventilation inlet should be at low level, outlet at high level
            </Text>
            <Text style={styles.listItem}>
              • Install hydrogen detection sensors at the highest point of the
              room
            </Text>
            <Text style={styles.listItem}>
              • Results should be verified by a qualified electrical engineer
            </Text>
          </View>
        </View>

        {/* Related Standards */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>Related Standards</Text>
          <View style={styles.list}>
            <Text style={styles.listItem}>
              • EN 50272-2 - Safety requirements for secondary batteries
            </Text>
            <Text style={styles.listItem}>
              • IEC 62485-2 - Safety requirements for secondary batteries
            </Text>
            <Text style={styles.listItem}>
              • IEEE 1635/ASHRAE 21 - Ventilation of stationary battery rooms
            </Text>
          </View>
        </View>

        {/* Signature block (last-page section) — EBATT-214 Sprint 6. */}
        <View wrap={false}>
          <SignatureBlock />
        </View>

        {/* Fixed per-page doc-register metadata footer — EBATT-214 Sprint 6. */}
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

        <View style={styles.footer} fixed>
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
export const HydrogenVentingPDFReport: React.FC<
  HydrogenVentingPDFReportProps
> = (props) => {
  if (!props.results || !props.batteryParams || !props.roomParams) {
    return null;
  }

  const fileName = `hydrogen-ventilation-report-${props.batteryParams.batteryType}-${props.batteryParams.numCells}cells-${reportFileStamp()}.pdf`;

  return (
    <PDFDownloadLink
      document={<HydrogenReport {...props} />}
      fileName={fileName}
      style={{ textDecoration: "none", flex: 1 }}
    >
      {({ loading, error }) => {
        if (error) {
          return (
            <button
              disabled
              className="flex-1 flex items-center justify-center gap-2 px-6 py-4 rounded-xl font-semibold bg-red-500/20 border border-red-500/30 text-red-300 cursor-not-allowed"
            >
              <FileDown size={20} />
              Error Generating PDF
            </button>
          );
        }
        return (
          <button
            disabled={loading}
            className={`flex-1 flex items-center justify-center gap-2 px-6 py-4 rounded-xl font-semibold text-white transition-all hover:scale-[1.02] active:scale-[0.98] ${
              loading ? "opacity-70 cursor-wait" : ""
            }`}
            style={{
              background: loading
                ? "linear-gradient(135deg, #475569 0%, #334155 100%)"
                : "linear-gradient(135deg, #0891b2 0%, #0e7490 100%)",
            }}
          >
            <FileDown size={20} className={loading ? "animate-pulse" : ""} />
            {loading ? "Generating PDF..." : "Download PDF Report"}
          </button>
        );
      }}
    </PDFDownloadLink>
  );
};

export default HydrogenVentingPDFReport;
