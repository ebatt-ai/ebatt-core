/**
 * EBATT-913 Sprint 1 — the lithium iron phosphate (LFP) body of the paid
 * battery report and Calculation Record.
 *
 * This component renders the engine's own result block (`IEEE485LithiumSizing`,
 * produced by LFP-1 in EBATT-912); it computes no sizing figure of its own. The
 * callers switch on the block's presence, never on the chemistry string, so a
 * stored pre-L2 result keeps the generic layout (EBATT-912 §9.4, operator
 * amendment B3).
 *
 * The four `LFP_METHOD_NOTES` are the reference's notes, quoted verbatim from
 * ethospower.ai master `src/lib/lithium/capacity-report.ts:47-52` (operator
 * amendment B1); they are not eBatt's own copy. EBATT-BUGFIX-3047 moved the
 * canonical bindings to `constants-public.ts` so the result-surface notices and
 * this PDF section share one copy; this module re-exports them unchanged.
 *
 * The Result section ends at the governing check and Working prints the
 * engine's `current` line unchanged (LFP-1's governing-run line). No second
 * governing-current line is added: that would duplicate the engine's own output
 * and invent copy the exact-lines contract does not carry.
 */
import React from "react";
import { StyleSheet, Text } from "@react-pdf/renderer";
import { ReportSection, ReportTable } from "@/lib/reports/components";
import type { ReportTableColumn, ReportTableRow } from "@/lib/reports/types";
import {
  lfpAccuracyNotice,
  LFP_METHOD_NOTES,
  LFP_SCOPE_LINE,
} from "@/lib/calculations/shared/constants-public";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";
import { stringDesignAdvisory } from "@/lib/calculations/shared/lithium-string-design-copy";
import { IEEE485LithiumCurrentMapSection } from "./IEEE485LithiumCurrentMapSection";

export { LFP_METHOD_NOTES, LFP_SCOPE_LINE };

export interface IEEE485LithiumReportSectionProps {
  /** The engine's block, already produced by L2; this component computes no sizing. */
  lithium: IEEE485LithiumSizing;
}

export const LFP_REPORT_TITLE =
  "Lithium iron phosphate (LFP) battery sizing, standby duty";

export const LFP_RECORD_TITLE =
  "Lithium iron phosphate (LFP) battery sizing calculation record";

export function lithiumReportTitle(provisional: string | null, draft: boolean): string {
  const base = provisional
    ? `${LFP_REPORT_TITLE} (provisional: ${provisional})`
    : LFP_REPORT_TITLE;
  return draft ? `${base} - Draft Evaluation` : base;
}

export function lithiumRecordTitle(provisional: string | null): string {
  return provisional
    ? `${LFP_RECORD_TITLE} (provisional: ${provisional})`
    : LFP_RECORD_TITLE;
}

export function lfpProductLine(lithium: IEEE485LithiumSizing): string {
  const parts = [
    lithium.manufacturer,
    lithium.model,
    lithium.datasheetRevision ? `datasheet revision ${lithium.datasheetRevision}` : null,
  ].filter((part): part is string => Boolean(part));
  return parts.length === 0
    ? "No product entered: typical defaults."
    : `Product: ${parts.join(" · ")}.`;
}

/** One factor per row, with the engine's own `default` / `entered` source. */
export function buildLfpFactorRows(lithium: IEEE485LithiumSizing): ReportTableRow[] {
  const factors = lithium.factors;
  const percent = (value: number): string => `${(value * 100).toFixed(1)} %`;
  const tiers = factors.shortTimeTiers.value;
  // The engine normalises an absent cold figure to the applied fraction and
  // keeps its provenance in `source`; `entered` is the only case that prints a
  // bare percentage (L1's `ResolvedCold` tri-state, capacity-sizing.ts).
  const coldEntered = factors.coldCapacityFraction.source === "entered";
  const cold = factors.coldCapacityFraction.value;
  const starting = factors.startingCharge;
  const ceiling = factors.maxDischargeTemperature;
  const chemistry = factors.cellChemistry;
  const table = factors.currentRatingByTemperature;
  const appliedAt = factors.currentRatingAppliedAtC?.value ?? null;
  const formatTable = (rows: readonly { temperatureC: number; continuousC: number }[]): string => {
    const values = rows.map((row) => `${row.temperatureC} °C: ${row.continuousC} C`).join(", ");
    return appliedAt === null ? values : `${values} (applied at ${appliedAt} °C)`;
  };
  return [
    { factor: "Design margin", value: percent(factors.designMargin.value), source: factors.designMargin.source },
    { factor: "Usable capacity", value: percent(factors.usableFraction.value), source: factors.usableFraction.source },
    {
      factor: "Cold capacity",
      value: coldEntered && cold !== null
        ? percent(cold)
        : `not entered (${percent(lithium.ampereHours.coldFraction)} applied)`,
      source: factors.coldCapacityFraction.source,
    },
    { factor: "End of life", value: percent(factors.endOfLifeFraction.value), source: factors.endOfLifeFraction.source },
    { factor: "Continuous rating", value: `${factors.continuousC.value} C`, source: factors.continuousC.source },
    {
      factor: "Short-time tiers",
      value: tiers.length === 0
        ? "none"
        : tiers.map((tier) => `${tier.cRating} C for ${tier.durationSeconds} s`).join(", "),
      source: factors.shortTimeTiers.source,
    },
    {
      factor: "Recovery time",
      value: factors.recoverySeconds.value === null
        ? "no source: the selected tier's own duration is used"
        : `${factors.recoverySeconds.value} s`,
      source: factors.recoverySeconds.source,
    },
    {
      factor: "Low-charge rating",
      value: factors.lowChargeContinuousC.value === null
        ? "none (warning only)"
        : `${factors.lowChargeContinuousC.value} C`,
      source: factors.lowChargeContinuousC.source,
    },
    { factor: "Rack capacity", value: `${factors.rackAh.value} Ah`, source: factors.rackAh.source },
    ...(starting
      ? [{ factor: "Starting charge", value: percent(starting.value), source: starting.source }]
      : []),
    ...(ceiling
      ? [{ factor: "Maximum discharge temperature", value: `${ceiling.value} °C`, source: ceiling.source }]
      : []),
    ...(chemistry
      ? [{ factor: "Cell chemistry", value: chemistry.value, source: chemistry.source }]
      : []),
    ...(table && table.value
      ? [{ factor: "Current rating by temperature", value: formatTable(table.value), source: table.source }]
      : []),
  ];
}

/** One duty-cycle row per engine step; no figure is recomputed. */
export function buildLfpDutyRows(lithium: IEEE485LithiumSizing): ReportTableRow[] {
  return lithium.steps.map((step, index) => ({
    step: String(index + 1),
    time: `${step.startTime}-${step.endTime} min`,
    current: `${step.amperes.toFixed(1)} A`,
    duration: `${step.durationMinutes} min`,
    ah: step.ahRemoved.toFixed(1),
    stateOfCharge: `${(step.stateOfCharge * 100).toFixed(1)} %`,
  }));
}

const FACTOR_COLUMNS: ReportTableColumn[] = [
  { key: "factor", header: "Factor", flex: 2 },
  { key: "value", header: "Value", flex: 2 },
  { key: "source", header: "Source", flex: 1 },
];

const DUTY_COLUMNS: ReportTableColumn[] = [
  { key: "step", header: "Step", flex: 1 },
  { key: "time", header: "Start-End (min)", flex: 2 },
  { key: "current", header: "Current", flex: 1 },
  { key: "duration", header: "Duration (min)", flex: 1 },
  { key: "ah", header: "Ah removed", flex: 1 },
  { key: "stateOfCharge", header: "State of charge", flex: 1 },
];

/**
 * L1's low-charge line ends `; the smaller X Ah applies` even when low charge
 * does not set the size (operator amendment B2). Rewrite only that suffix, and
 * only when low charge does not govern; a line whose suffix does not match is
 * returned unchanged.
 */
const LOW_CHARGE_APPLIES = /; the smaller ([\d.]+) Ah applies$/;

export function lfpLowChargeLine(lithium: IEEE485LithiumSizing): string | null {
  const line = lithium.working.lowCharge;
  if (line === null) return null;
  if (lithium.governedBy === "low-charge") return line;
  if (!LOW_CHARGE_APPLIES.test(line)) return line;
  return line.replace(
    LOW_CHARGE_APPLIES,
    (_match, smaller: string) =>
      `; the smaller ${smaller} Ah is below the ${lithium.ratedAhOneDecimal.toFixed(1)} Ah sized, so it does not govern`,
  );
}

const styles = StyleSheet.create({
  line: {
    fontSize: 9,
    color: "#2d3748",
    marginBottom: 3,
  },
  note: {
    fontSize: 8,
    color: "#4a5568",
    marginBottom: 3,
  },
});

export const IEEE485LithiumReportSection: React.FC<IEEE485LithiumReportSectionProps> = ({
  lithium,
}) => {
  const { provisional, racks, working } = lithium;
  const design = lithium.stringDesign;
  const recharge = lithium.recharge;
  const rated = `${lithium.headlineAh} Ah${
    provisional ? ` (provisional: ${provisional})` : ""
  }`;
  const lowCharge = lfpLowChargeLine(lithium);
  const notice = lfpAccuracyNotice(lithium.methodVersion);

  return (
    <>
      <ReportSection title={`Method ${lithium.methodVersion}`}>
        <Text style={styles.line}>{lfpProductLine(lithium)}</Text>
        <Text style={styles.line}>{LFP_SCOPE_LINE}</Text>
      </ReportSection>

      <ReportSection title={notice.heading}>
        <Text style={styles.line}>{notice.body}</Text>
      </ReportSection>

      <ReportSection title="Result">
        <Text style={styles.line}>Rated capacity: {rated}</Text>
        <Text style={styles.line}>
          One-decimal figure: {lithium.ratedAhOneDecimal.toFixed(1)} Ah; the
          headline is its ceiling.
        </Text>
        <Text style={styles.line}>
          Cells in series: {lithium.cellsInSeries}; system voltage:{" "}
          {lithium.systemVoltage} V.
        </Text>
        <Text style={styles.line}>
          Racks required: {racks.racksRequired}; installed: {racks.racksInstalled};
          C-rate on the required racks: {racks.cRateOnRequiredRacks.toFixed(2)} C.
        </Text>
        <Text style={styles.line}>Governing check: {lithium.governedBy}.</Text>
      </ReportSection>

      <IEEE485LithiumCurrentMapSection lithium={lithium} />

      {design && (
        <ReportSection title="Cell-count check">
          <Text style={styles.line}>Cells in series: {design.cellsInSeries}.</Text>
          {design.checks.map((check) => (
            <Text key={check.id} style={styles.line}>{check.message}</Text>
          ))}
          <Text style={styles.line}>{stringDesignAdvisory(design)}</Text>
        </ReportSection>
      )}

      {recharge && (
        <ReportSection title="Recharge">
          {recharge.messages.map((message, index) => (
            <Text key={`recharge-${index}`} style={styles.line}>{message}</Text>
          ))}
          {recharge.chargeTemperature && (
            <Text style={styles.line}>{recharge.chargeTemperature.message}</Text>
          )}
        </ReportSection>
      )}

      <ReportSection title="Duty cycle">
        <ReportTable columns={DUTY_COLUMNS} rows={buildLfpDutyRows(lithium)} />
      </ReportSection>

      <ReportSection title="Factors and ratings">
        <ReportTable columns={FACTOR_COLUMNS} rows={buildLfpFactorRows(lithium)} />
      </ReportSection>

      <ReportSection title="Working">
        <Text style={styles.line}>Ampere-hours: {working.ampereHours}</Text>
        <Text style={styles.line}>Current: {working.current}</Text>
        {lowCharge !== null && (
          <Text style={styles.line}>Low charge: {lowCharge}</Text>
        )}
        <Text style={styles.line}>Sized by: {working.sizedBy}</Text>
      </ReportSection>

      <ReportSection title="Notes">
        {LFP_METHOD_NOTES.map((note, index) => (
          <Text key={`method-note-${index}`} style={styles.note}>
            {note}
          </Text>
        ))}
        <Text style={styles.note}>{lithium.voltageNote}</Text>
        {lithium.warnings.map((warning, index) => (
          <Text key={`warning-${index}`} style={styles.note}>
            {warning}
          </Text>
        ))}
      </ReportSection>
    </>
  );
};
