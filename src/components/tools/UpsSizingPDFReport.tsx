"use client";

import React from "react";
import {
  Document,
  Page,
  StyleSheet,
  Text,
  View,
  type DocumentProps,
} from "@react-pdf/renderer";
import { REPORT_COLORS } from "@/lib/reports/styles";
import { reportDateTimeLabel } from "@/lib/reports/report-date";
import {
  UPS_STANDARD_LABEL,
  type UpsFactor,
  type UpsSizingResult,
} from "@/lib/calculations/shared/ups-sizing-types";

/** The catalogue fields the report prints; `UpsEligibleProduct` is assignable. */
export interface UpsReportProduct {
  manufacturer_name: string;
  model_name: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  cells_in_series: number | null;
}

export interface UpsSizingReportProps {
  result: UpsSizingResult;
  product: UpsReportProduct | null;
  /** The render instant; the download control passes Date.now(). */
  generatedAt: Date | number;
  /** IANA zone override for tests; omitted, the printer's zone (EBATT-935). */
  timeZone?: string;
}

/**
 * Fixed disclosure. The first sentence names the method's real inputs (printed
 * table, margin, end-of-life fraction); the second is the house procurement
 * caveat already used by the LFP accuracy notice.
 */
export const UPS_REPORT_DISCLAIMER =
  "UPS-1 sizes from the printed 25 °C constant-power table plus the design margin " +
  "and end-of-life fraction above; every estimate is stamped provisional. Have " +
  "results independently verified before relying on them for procurement.";

const styles = StyleSheet.create({
  page: { padding: 40, paddingBottom: 64, fontSize: 10, fontFamily: "Helvetica", color: REPORT_COLORS.body },
  header: { borderBottomWidth: 1, borderBottomColor: REPORT_COLORS.border, paddingBottom: 10, marginBottom: 14 },
  title: { fontSize: 18, fontWeight: "bold", color: REPORT_COLORS.heading },
  meta: { fontSize: 9, color: REPORT_COLORS.muted, marginTop: 2 },
  sectionTitle: { fontSize: 12, fontWeight: "bold", color: REPORT_COLORS.heading, marginTop: 12, marginBottom: 6 },
  modules: { fontSize: 16, fontWeight: "bold", color: REPORT_COLORS.primary, marginBottom: 6 },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: REPORT_COLORS.borderLight, paddingVertical: 3 },
  label: { width: 180, color: REPORT_COLORS.muted },
  value: { flex: 1, color: REPORT_COLORS.body },
  provisional: { fontSize: 10, color: REPORT_COLORS.warning, marginTop: 4, lineHeight: 1.35 },
  disclaimer: { fontSize: 9, color: REPORT_COLORS.body, marginTop: 10, lineHeight: 1.35 },
  footer: { position: "absolute", bottom: 28, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between" },
  footerText: { fontSize: 8, color: REPORT_COLORS.muted },
  pageNumber: { fontSize: 8, color: REPORT_COLORS.muted },
});

/** "1.1 (default)" — the source mark comes from the response, never form state. */
export function factorText(factor: UpsFactor): string {
  return `${factor.value} (${factor.source === "default" ? "default" : "entered"})`;
}

/** Never a bare unit for absent data (Claim ↔ Effect). */
export function cellsText(cells: number | null): string {
  return cells === null ? "cells not stated" : `${cells} cells`;
}

/** "ok" prints the checked bounds; "not-checked" prints the not-checked sentence. */
export function windowText(result: UpsSizingResult): string {
  const basis = result.temperatureBasis;
  return basis.windowCheck === "ok"
    ? `checked against the stored bounds (${basis.dischargeWindowMinC} °C to ${basis.dischargeWindowMaxC} °C)`
    : "not checked — a discharge-temperature bound is not stored";
}

export function UpsSizingReport({
  result,
  product,
  generatedAt,
  timeZone,
}: UpsSizingReportProps): React.ReactElement<DocumentProps> {
  const entry = result.tableEntry;
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.title}>UPS Battery Sizing — {result.methodVersion}</Text>
          <Text style={styles.meta}>{UPS_STANDARD_LABEL}</Text>
          <Text style={styles.meta}>
            Generated {reportDateTimeLabel(generatedAt, timeZone)}
          </Text>
          <Text style={styles.meta}>
            {product
              ? `${product.manufacturer_name} — ${product.model_name} · ` +
                `${product.nominal_voltage} V · ${product.nominal_capacity_ah} Ah · ` +
                `${cellsText(product.cells_in_series)}`
              : "Product: not identified"}
          </Text>
        </View>

        <Text style={styles.sectionTitle}>Duty</Text>
        <View style={styles.row}>
          <Text style={styles.label}>Load</Text>
          <Text style={styles.value}>{result.duty.loadKw} kW</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Duration</Text>
          <Text style={styles.value}>{result.duty.durationMinutes} min</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>End voltage</Text>
          <Text style={styles.value}>{result.duty.endVoltageV} V</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Design temperature</Text>
          <Text style={styles.value}>{result.temperatureBasis.designTemperatureC} °C</Text>
        </View>

        <Text style={styles.sectionTitle}>Result</Text>
        <Text style={styles.modules}>{result.modules} modules</Text>
        <View style={styles.row}>
          <Text style={styles.label}>Printed CP row</Text>
          <Text style={styles.value}>
            {entry.durationMinutes} min to {entry.endVoltageV} V — {entry.valueW} W at{" "}
            {entry.temperatureC} °C, {entry.lifeBasis} (beginning of life)
          </Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Module power at end of life</Text>
          <Text style={styles.value}>{result.modulePowerAtEndOfLifeW} W</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Design margin</Text>
          <Text style={styles.value}>{factorText(result.factors.designMargin)}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>End-of-life fraction</Text>
          <Text style={styles.value}>{factorText(result.factors.endOfLifeFraction)}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Discharge window</Text>
          <Text style={styles.value}>{windowText(result)}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Method</Text>
          <Text style={styles.value}>{result.methodVersion}</Text>
        </View>

        <Text style={styles.sectionTitle}>Basis and provisional stamps</Text>
        <Text style={styles.provisional}>{result.provisional}</Text>
        <Text style={styles.disclaimer}>{UPS_REPORT_DISCLAIMER}</Text>

        <View style={styles.footer} fixed>
          <Text style={styles.footerText}>eBatt.ai · {UPS_STANDARD_LABEL}</Text>
          <Text
            style={styles.pageNumber}
            render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  );
}
