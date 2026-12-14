/**
 * EBATT-977 — the current-map section of the lithium report and Calculation Record.
 * A pure projection of `lithium.currentMap`; it computes no sizing figure.
 */
import React from "react";
import { StyleSheet, Text } from "@react-pdf/renderer";
import { ReportSection, ReportTable } from "@/lib/reports/components";
import type { ReportTableColumn, ReportTableRow } from "@/lib/reports/types";
import type {
  IEEE485LithiumSizing,
  LithiumCurrentMapCheck,
} from "@/lib/calculations/shared/ieee485-lithium-result";

const COLUMNS: ReportTableColumn[] = [
  { key: "step", header: "Step", flex: 1 },
  { key: "amperes", header: "Current (A)", flex: 1 },
  { key: "start", header: "Start charge", flex: 1 },
  { key: "row", header: "Map row", flex: 1 },
  { key: "limit", header: "Limit (A)", flex: 1 },
  { key: "basis", header: "Basis", flex: 1 },
  { key: "modules", header: "Module (A)", flex: 1 },
];

export function buildCurrentMapRows(check: LithiumCurrentMapCheck): ReportTableRow[] {
  return check.steps.map((step) => ({
    step: String(step.stepIndex + 1),
    amperes: step.amperes.toFixed(1),
    start: `${(step.startStateOfCharge * 100).toFixed(1)} %`,
    row: step.stateOfChargePct === null ? "none" : `${step.stateOfChargePct} %`,
    limit: step.limitA === null ? "not checked" : step.limitA.toFixed(1),
    basis: step.limitBasis ?? "not checked",
    modules:
      step.moduleCurrentA === null ? "not checked" : step.moduleCurrentA.toFixed(1),
  }));
}

export const IEEE485LithiumCurrentMapSection: React.FC<{
  lithium: IEEE485LithiumSizing;
}> = ({ lithium }) => {
  const check = lithium.currentMap;
  if (!check) return null;
  return (
    <ReportSection title="Current map">
      {check.messages.map((message, index) => (
        <Text key={`current-map-${index}`} style={styles.line}>
          {message}
        </Text>
      ))}
      <Text style={styles.line}>
        Rows are read at the design temperature and each step's starting state of
        charge; no cell is interpolated. Module (A) is the step's current divided by the{" "}
        {check.modulesRequired} modules of {check.moduleAh} Ah required; the design margin is applied before each limit comparison.
      </Text>
      <ReportTable columns={COLUMNS} rows={buildCurrentMapRows(check)} />
    </ReportSection>
  );
};

const styles = StyleSheet.create({
  line: { fontSize: 9, color: "#2d3748", marginBottom: 3 },
});
