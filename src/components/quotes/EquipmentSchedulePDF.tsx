/**
 * EBATT-668 Sprint 2 — the blank equipment Technical Schedule.
 *
 * A client-renderable @react-pdf document built from the RFQ's STORED source
 * (`quote_requests.source_data_json`, parsed by `parseEquipmentRfqSourceData`).
 * The buyer fills the five vendor columns by hand after the RFQ is sent; this
 * document only lays out what the design already knows and gives the vendor a
 * place to answer. It is rendered in the buyer's browser by
 * `fileEquipmentSchedule`, never on the Worker.
 */
import React from "react";
import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import type { EquipmentRfqLine, EquipmentRfqSourceData } from "@/lib/quotes/equipment-rfq";
import { INDICATIVE_ENVELOPE_LABEL } from "@/lib/quotes/labels";
import { RECTIFIER_DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";

export interface EquipmentSchedulePDFProps {
  rfqId: string;
  rfqTitle: string;
  /** Parsed from the RFQ's STORED source_data_json, as read back from the server. */
  source: EquipmentRfqSourceData;
  /** ISO timestamp of the render, printed as "Rendered". */
  renderedAt: string;
}

export const SCHEDULE_ENVELOPE_NOTE =
  `${INDICATIVE_ENVELOPE_LABEL}: catalogue envelope from the design; confirm every value with the vendor.`;
export const SCHEDULE_BUYER_COLUMNS = [
  "#", "Type", "Model", "Label", "Qty", "RU", "Width mm", "Depth mm", "Weight kg", "Review status",
] as const;
export const SCHEDULE_VENDOR_COLUMNS = [
  "Confirmed model", "Dimensions", "Unit price", "Lead time", "Notes",
] as const;

const SCHEDULE_COLUMNS = [...SCHEDULE_BUYER_COLUMNS, ...SCHEDULE_VENDOR_COLUMNS];

/** Fifteen fixed widths (pt); the sum is 760, inside A4 landscape's 761.9 pt of content. */
const COLUMN_WIDTHS = [20, 52, 74, 70, 28, 26, 42, 42, 44, 56, 60, 50, 44, 44, 108];

const DASH = "—";

const styles = StyleSheet.create({
  page: { padding: 40, fontSize: 9, fontFamily: "Helvetica", color: "#1e293b" },
  title: { fontSize: 16, fontWeight: "bold", marginBottom: 4 },
  subtitle: { fontSize: 9, color: "#64748b", marginBottom: 1 },
  table: { marginTop: 10 },
  headerRow: {
    flexDirection: "row",
    backgroundColor: "#f1f5f9",
    borderBottomWidth: 1,
    borderBottomColor: "#94a3b8",
    paddingVertical: 3,
  },
  headerCell: { fontSize: 7, fontWeight: "bold", paddingRight: 2 },
  row: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: "#e2e8f0",
    paddingVertical: 3,
  },
  cell: { fontSize: 7, paddingRight: 2 },
  notes: { marginTop: 12 },
  noteLine: { fontSize: 7, color: "#475569", marginBottom: 3 },
});

/** A null envelope value prints an em dash; a number prints verbatim. */
function dash(value: number | null): string {
  return value === null ? DASH : String(value);
}

function HeaderRow(): React.ReactElement {
  return (
    <View style={styles.headerRow} fixed>
      {SCHEDULE_COLUMNS.map((heading, index) => (
        <Text key={heading} style={[styles.headerCell, { width: COLUMN_WIDTHS[index] }]}>
          {heading}
        </Text>
      ))}
    </View>
  );
}

function ScheduleRow({ line }: { line: EquipmentRfqLine }): React.ReactElement {
  return (
    <View wrap={false} style={styles.row}>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[0] }]}>{String(line.lineNo)}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[1] }]}>{line.componentType}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[2] }]}>{line.modelNumber}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[3] }]}>{line.label ?? DASH}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[4] }]}>{String(line.quantity)}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[5] }]}>{dash(line.envelope.ruHeight)}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[6] }]}>{dash(line.envelope.widthMm)}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[7] }]}>{dash(line.envelope.depthMm)}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[8] }]}>{dash(line.envelope.weightKg)}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[9] }]}>{line.reviewStatus}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[10] }]}>{""}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[11] }]}>{""}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[12] }]}>{""}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[13] }]}>{""}</Text>
      <Text style={[styles.cell, { width: COLUMN_WIDTHS[14] }]}>{""}</Text>
    </View>
  );
}

function Notes({ showRectifierNote }: { showRectifierNote: boolean }): React.ReactElement {
  return (
    <View style={styles.notes}>
      <Text style={styles.noteLine}>{SCHEDULE_ENVELOPE_NOTE}</Text>
      {showRectifierNote ? (
        <Text style={styles.noteLine}>{RECTIFIER_DESIGN_AID_NOTE}</Text>
      ) : null}
    </View>
  );
}

export default function EquipmentSchedulePDF(
  props: EquipmentSchedulePDFProps,
): React.ReactElement {
  // The parser preserves stored order; the schedule prints lineNo order.
  const rows = [...props.source.lines].sort((a, b) => a.lineNo - b.lineNo);
  const hasRectifier = rows.some((line) => line.componentType === "rectifier_module");

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={styles.page}>
        <Text style={styles.title}>Technical Schedule — equipment rack</Text>
        <Text style={styles.subtitle}>RFQ {props.rfqId}</Text>
        <Text style={styles.subtitle}>{props.rfqTitle}</Text>
        <Text style={styles.subtitle}>Profile {props.source.profileId}</Text>
        <Text style={styles.subtitle}>Rendered {props.renderedAt}</Text>
        <View style={styles.table}>
          <HeaderRow />
          {rows.map((line) => (
            <ScheduleRow key={line.lineNo} line={line} />
          ))}
        </View>
        <Notes showRectifierNote={hasRectifier} />
      </Page>
    </Document>
  );
}
