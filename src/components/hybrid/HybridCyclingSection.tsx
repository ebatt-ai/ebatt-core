/**
 * Battery sizing — CYC-1 page for the hybrid simulation report (EBATT-952 §4.6).
 *
 * Every printed value is read from the carried CYC-1 result or the Quick Design
 * projection; nothing here hard-codes the method, a standard, a clause number or
 * a capacity. The page renders only while `batterySizing.cycling` is present, so
 * it cannot describe a battery the simulation is not using.
 */
import React from 'react';
import { Page, Text, View, StyleSheet } from '@react-pdf/renderer';
import { ReportFooter } from '@/lib/reports/components';
import { REPORT_COLORS } from '@/lib/reports/styles';
import type { RapsChemistry, RapsSizingResult } from '@/lib/calculations/shared/raps-types';
import type { QuickDesignBatterySizing } from '@/lib/hybrid-calculator/auto-sizer/types';

interface HybridCyclingSectionProps {
  batterySizing: QuickDesignBatterySizing;
  simulationId: string;
}

interface Row {
  label: string;
  value: string;
}

const s = StyleSheet.create({
  page: {
    padding: 40,
    paddingBottom: 60,
    fontSize: 10,
    fontFamily: 'Helvetica',
    color: REPORT_COLORS.body,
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
    flex: 3,
    fontSize: 9,
    padding: 5,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    textAlign: 'right',
  },
});

function chemistryLabel(chemistry: RapsChemistry): string {
  if (chemistry === 'vrla') return 'Lead-acid (VRLA)';
  if (chemistry === 'vla') return 'Lead-acid (VLA)';
  return 'LFP (lithium)';
}

function capacityBasis(batterySizing: QuickDesignBatterySizing, leadAcid: boolean): string {
  if (!leadAcid) return 'not applicable (LFP)';
  return batterySizing.ratedAh100h == null
    ? 'not recorded'
    : `${batterySizing.ratedAh100h} Ah at 100 h`;
}

/** Break only at word boundaries: extracted claims must not gain a hyphen. */
const withoutHyphenation = (word: string): string[] => [word];

function checkText(check: { clauses: readonly string[]; requiredAh: number }): string {
  return `${check.clauses.join(', ')}: ${check.requiredAh.toFixed(1)} Ah`;
}

function baseRows(batterySizing: QuickDesignBatterySizing, result: RapsSizingResult): Row[] {
  const leadAcid = result.chemistry !== 'lithium';
  return [
    { label: 'Method', value: result.methodVersion },
    { label: 'Standard', value: `${result.standard} (clauses cited by number)` },
    { label: 'Chemistry', value: chemistryLabel(result.chemistry) },
    {
      label: 'Autonomy',
      value:
        batterySizing.autonomyHours === undefined
          ? 'autonomy not recorded'
          : `${batterySizing.autonomyHours} h requested; ${Math.round(
              Math.min(batterySizing.batteryShare, 1) * 100,
            )} % of the daily load; the energy check uses ${result.daysOfAutonomy.value} day(s)`,
    },
    {
      label: 'Maximum depth of discharge',
      value: `${result.factors.maxDepthOfDischarge.value.toFixed(2)} (${result.factors.maxDepthOfDischarge.source})`,
    },
    {
      label: 'Daily depth of discharge',
      value: `${result.factors.dailyDepthOfDischarge.value.toFixed(2)} (${result.factors.dailyDepthOfDischarge.source})`,
    },
    {
      label: 'Design margin',
      value:
        result.working.designMarginNote ??
        `${result.factors.designMargin.value.toFixed(2)} (${result.factors.designMargin.source})`,
    },
    { label: 'Design temperature', value: `${result.temperatureC} °C` },
    { label: '100 h capacity', value: capacityBasis(batterySizing, leadAcid) },
    { label: 'Energy-storage check', value: checkText(result.checks.energyStorage) },
    { label: 'Daily-depth check', value: checkText(result.checks.dailyDepth) },
  ];
}

function conditionalRows(result: RapsSizingResult): Row[] {
  const rows: Row[] = [];
  if (result.checks.surge !== null) {
    rows.push({ label: 'Surge check', value: checkText(result.checks.surge) });
  }
  if (result.checks.current !== null) {
    rows.push({ label: 'Current check', value: checkText(result.checks.current) });
  }
  rows.push(
    { label: 'Governing check', value: result.governedBy },
    {
      label: 'Installed capacity',
      value: `${result.installedAh.toFixed(1)} Ah at ${result.systemVoltage} V`,
    },
  );
  if (result.parallelStrings !== null) {
    rows.push({ label: 'Parallel strings', value: String(result.parallelStrings) });
  }
  rows.push({ label: 'Cycle life', value: result.cycleLife.detail });
  if (result.provisional !== null) {
    rows.push({ label: 'Provisional', value: result.provisional });
  }
  if (result.notChecked.length > 0) {
    rows.push({ label: 'Not checked', value: result.notChecked.join('; ') });
  }
  return rows;
}

export function HybridCyclingSection({
  batterySizing,
  simulationId,
}: HybridCyclingSectionProps): React.ReactElement | null {
  const result = batterySizing.cycling;
  if (!result) return null;
  const rows = [...baseRows(batterySizing, result), ...conditionalRows(result)];

  return (
    <Page size="A4" style={s.page}>
      <Text style={s.sectionTitle}>Battery sizing — {result.methodVersion}</Text>
      {rows.map((row, i) => (
        <View key={row.label} wrap={false} style={i % 2 === 1 ? s.rowAlt : s.row}>
          <Text style={s.labelCell}>{row.label}</Text>
          <Text style={s.valueCell} hyphenationCallback={withoutHyphenation}>
            {row.value}
          </Text>
        </View>
      ))}
      <ReportFooter reportId={simulationId} />
    </Page>
  );
}
