/**
 * Hybrid Simulation PDF Report — @react-pdf template.
 * 4-page report: cover, input summary, energy balance, monthly totals.
 * Tables and text only — no SVG chart rendering.
 *
 * EBATT-103 Sprint 4.
 */
import React from 'react';
import { Document, Page, View, Text, StyleSheet } from '@react-pdf/renderer';
import { ReportFooter } from '@/lib/reports/components';
import { REPORT_COLORS } from '@/lib/reports/styles';
import { reportDateLabel } from '@/lib/reports/report-date';
import { Watermark } from '@/lib/pdf/watermark';
import { HybridCyclingSection } from './HybridCyclingSection';
import type { SimulationSummary, SimulationOutput } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import {
  energyBalanceRows,
  inputSummaryRows,
  monthlyBreakdownRows,
  TOPOLOGY_NAMES,
  formatKwh,
  formatPercent,
} from '@/lib/hybrid-calculator/report-helpers';

// ── Styles ─────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  page: {
    padding: 40,
    paddingBottom: 60,
    fontSize: 10,
    fontFamily: 'Helvetica',
    color: REPORT_COLORS.body,
  },
  coverPage: {
    padding: 40,
    paddingBottom: 60,
    fontSize: 10,
    fontFamily: 'Helvetica',
    color: REPORT_COLORS.body,
    justifyContent: 'center',
    alignItems: 'center',
  },
  coverTitle: {
    fontSize: 28,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    marginBottom: 8,
  },
  coverSubtitle: {
    fontSize: 14,
    color: REPORT_COLORS.primaryLight,
    marginBottom: 40,
  },
  coverMeta: {
    fontSize: 10,
    color: REPORT_COLORS.muted,
    marginBottom: 4,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    marginBottom: 10,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: REPORT_COLORS.border,
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: REPORT_COLORS.borderLight,
    minHeight: 22,
    alignItems: 'center',
  },
  rowAlt: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: REPORT_COLORS.borderLight,
    minHeight: 22,
    alignItems: 'center',
    backgroundColor: '#f8fafc',
  },
  labelCell: {
    flex: 2,
    fontSize: 9,
    padding: 5,
    color: REPORT_COLORS.body,
  },
  valueCell: {
    flex: 1,
    fontSize: 9,
    padding: 5,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    textAlign: 'right',
  },
  headerRow: {
    flexDirection: 'row',
    backgroundColor: REPORT_COLORS.headerBg,
    minHeight: 24,
    alignItems: 'center',
  },
  headerCell: {
    fontSize: 8,
    fontWeight: 'bold',
    color: REPORT_COLORS.headerText,
    padding: 5,
    textTransform: 'uppercase',
  },
  dataCell: {
    fontSize: 8,
    padding: 5,
    color: REPORT_COLORS.body,
    textAlign: 'right',
  },
  brandText: {
    fontSize: 8,
    color: REPORT_COLORS.muted,
    marginTop: 20,
  },
});

// ── Props ──────────────────────────────────────────────────────────────────

interface HybridSimulationReportProps {
  simulationId: string;
  topologyId: number;
  summary: SimulationSummary;
  formState: HybridFormState;
  /** Full hourly output — optional. Monthly table shows 'N/A' if absent. */
  hourlyData?: SimulationOutput | null;
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}

// ── Component ──────────────────────────────────────────────────────────────

function HybridSimulationReport({
  simulationId,
  topologyId,
  summary,
  formState,
  hourlyData,
  pro = false,
}: HybridSimulationReportProps): React.ReactElement {
  const topologyName = TOPOLOGY_NAMES[topologyId] ?? `Topology ${topologyId}`;
  const dateStr = reportDateLabel();
  const inputRows = inputSummaryRows(formState);
  const balanceRows = energyBalanceRows(summary, topologyId);

  const monthlyRows = hourlyData
    ? monthlyBreakdownRows(
        hourlyData.hourlyLoad,
        topologyId,
        hourlyData.hourlyPV,
        hourlyData.hourlyGenerator,
        hourlyData.hourlySoC,
        hourlyData.hourlyUnsupplied,
      )
    : null;

  return (
    <Document>
      {/* Page 1: Cover */}
      <Page size="A4" style={s.coverPage}>
        {!pro && <Watermark status="S0" />}
        <Text style={s.coverTitle}>Hybrid Simulation Report</Text>
        <Text style={s.coverSubtitle}>{topologyName}</Text>
        <Text style={s.coverMeta}>Simulation ID: {simulationId}</Text>
        <Text style={s.coverMeta}>
          Location: {formState.latitude}, {formState.longitude}
        </Text>
        <Text style={s.coverMeta}>Generated: {dateStr}</Text>
        <Text style={s.brandText}>eBatt.ai — Hybrid Energy Calculator</Text>
        <ReportFooter reportId={simulationId} />
      </Page>

      {/*
       * EBATT-429 Sprint 7 — the `wrap={false}` on every row `<View>` from here
       * down is PREVENTATIVE AND UNMEASURED. `s.row`/`s.rowAlt`/`s.headerRow`
       * carry the `minHeight` + `alignItems: 'center'` signature that Sprint 4
       * measured as lossy at a page boundary (see
       * `src/lib/reports/components.tsx`), but MEASURED HERE the mode is not
       * reachable: each of these three tables is bounded (≤9, ≤10, and exactly
       * 12 from `MONTH_LABELS`) and sits alone on its own A4 portrait page, so
       * none of them reaches a boundary. R-1 is LATENT, not live — no month has
       * ever been lost from this PDF.
       *
       * The props are applied anyway on the matched-pair invariant: a ~22pt row
       * can never legitimately need to be split, so there is no downside case,
       * and a table's rows are atomic on all of them or on none. Guarded against
       * regression (not proven effective) by
       * `src/__tests__/reports/hybrid-report-pagination.test.ts`, which will fail
       * if these pages ever grow enough to paginate.
       */}
      {/* Page 2: Input Summary */}
      <Page size="A4" style={s.page}>
        <Text style={s.sectionTitle}>Input Parameters</Text>
        {inputRows.map((row, i) => (
          <View key={row.label} wrap={false} style={i % 2 === 1 ? s.rowAlt : s.row}>
            <Text style={s.labelCell}>{row.label}</Text>
            <Text style={s.valueCell}>{row.value}</Text>
          </View>
        ))}
        <ReportFooter reportId={simulationId} />
      </Page>

      {formState.cyclingSizing?.cycling ? (
        <HybridCyclingSection
          batterySizing={formState.cyclingSizing}
          simulationId={simulationId}
        />
      ) : null}

      {/* Page 3: Energy Balance */}
      <Page size="A4" style={s.page}>
        <Text style={s.sectionTitle}>Annual Energy Balance</Text>
        {balanceRows.map((row, i) => (
          <View key={row.label} wrap={false} style={i % 2 === 1 ? s.rowAlt : s.row}>
            <Text style={s.labelCell}>{row.label}</Text>
            <Text style={s.valueCell}>{row.value}</Text>
          </View>
        ))}
        <View style={{ marginTop: 20 }}>
          <Text style={s.sectionTitle}>Key Metrics</Text>
          <View wrap={false} style={s.row}>
            <Text style={s.labelCell}>Demand Met</Text>
            <Text style={s.valueCell}>
              {formatPercent(100 - summary.unsuppliedPercent)}
            </Text>
          </View>
          <View wrap={false} style={s.rowAlt}>
            <Text style={s.labelCell}>Total Demand</Text>
            <Text style={s.valueCell}>{formatKwh(summary.totalEnergyDemand)}</Text>
          </View>
          <View wrap={false} style={s.row}>
            <Text style={s.labelCell}>Unsupplied</Text>
            <Text style={s.valueCell}>{formatKwh(summary.energyUnsupplied)}</Text>
          </View>
        </View>
        <ReportFooter reportId={simulationId} />
      </Page>

      {/* Page 4: Monthly Breakdown */}
      <Page size="A4" style={s.page}>
        <Text style={s.sectionTitle}>Monthly Energy Breakdown</Text>
        {monthlyRows ? (
          <View>
            {/* Table header */}
            <View wrap={false} style={s.headerRow}>
              <Text style={[s.headerCell, { flex: 1.5 }]}>Month</Text>
              <Text style={[s.headerCell, { flex: 1, textAlign: 'right' }]}>Load</Text>
              {topologyId !== 1 && (
                <Text style={[s.headerCell, { flex: 1, textAlign: 'right' }]}>PV</Text>
              )}
              {topologyId !== 3 && (
                <Text style={[s.headerCell, { flex: 1, textAlign: 'right' }]}>Generator</Text>
              )}
              <Text style={[s.headerCell, { flex: 1, textAlign: 'right' }]}>Unsupplied</Text>
            </View>
            {/* Table rows */}
            {monthlyRows.map((row, i) => (
              <View key={row.month} wrap={false} style={i % 2 === 1 ? s.rowAlt : s.row}>
                <Text style={[s.dataCell, { flex: 1.5, textAlign: 'left', fontWeight: 'bold' }]}>
                  {row.month}
                </Text>
                <Text style={[s.dataCell, { flex: 1 }]}>{row.load}</Text>
                {topologyId !== 1 && (
                  <Text style={[s.dataCell, { flex: 1 }]}>{row.pv}</Text>
                )}
                {topologyId !== 3 && (
                  <Text style={[s.dataCell, { flex: 1 }]}>{row.generator}</Text>
                )}
                <Text style={[s.dataCell, { flex: 1 }]}>{row.unsupplied}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={{ fontSize: 10, color: REPORT_COLORS.muted, marginTop: 10 }}>
            Monthly breakdown requires hourly data. Load hourly details from the results
            view before downloading the PDF.
          </Text>
        )}
        <ReportFooter reportId={simulationId} />
      </Page>
    </Document>
  );
}

export default HybridSimulationReport;
