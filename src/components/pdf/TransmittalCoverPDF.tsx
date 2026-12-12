/**
 * TransmittalCoverPDF — A4 transmittal cover sheet placed at the top of the
 * package-upgrade ZIP (EBATT-254 Sprint 5).
 *
 * Pure render of its `TransmittalCoverInput` props: no clock, no IO. Lists
 * every document with number / title / rev / status / pages / origin, and a
 * transparency note for any unavailable manufacturer document.
 *
 * See SPEC.md §4.5.
 */
import React from 'react';
import { Document, Page, View, Text, StyleSheet } from '@react-pdf/renderer';
import type { TransmittalCoverInput } from '@/lib/packages/transmittal';

const INK = '#111827';
const MUTED = '#6b7280';

const styles = StyleSheet.create({
  page: { backgroundColor: '#ffffff', padding: 40, fontSize: 9, color: INK },
  title: { fontSize: 18, marginBottom: 4 },
  subtitle: { fontSize: 11, color: MUTED, marginBottom: 16 },
  metaRow: { flexDirection: 'row', marginBottom: 2 },
  metaLabel: { width: 90, color: MUTED },
  metaValue: { flexGrow: 1 },
  sectionTitle: {
    fontSize: 8,
    color: MUTED,
    textTransform: 'uppercase',
    marginTop: 18,
    marginBottom: 4,
  },
  headerRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: INK,
    paddingVertical: 3,
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 0.4,
    borderBottomColor: '#d1d5db',
    paddingVertical: 3,
  },
  cell: { paddingHorizontal: 3 },
  cellNo: { width: 90 },
  cellTitle: { flexGrow: 1, flexBasis: 0 },
  cellRev: { width: 34 },
  cellStatus: { width: 44 },
  cellPages: { width: 36 },
  cellOrigin: { width: 70 },
  headerText: { fontSize: 8, color: MUTED, textTransform: 'uppercase' },
  note: { fontSize: 8, color: MUTED, marginTop: 2 },
});

export function TransmittalCoverPDF(
  props: TransmittalCoverInput,
): React.ReactElement {
  const { projectName, projectCode, issueDate, rows, manufacturerDocs } = props;
  const unavailable = manufacturerDocs.filter((m) => !m.available && m.note);

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <Text style={styles.title}>Document Transmittal</Text>
        <Text style={styles.subtitle}>{projectName}</Text>

        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Project code</Text>
          <Text style={styles.metaValue}>{projectCode ?? '—'}</Text>
        </View>
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Issue date</Text>
          <Text style={styles.metaValue}>{issueDate}</Text>
        </View>
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Documents</Text>
          <Text style={styles.metaValue}>{String(rows.length)}</Text>
        </View>

        <Text style={styles.sectionTitle}>Document register</Text>
        <View style={styles.headerRow}>
          <Text style={[styles.cell, styles.cellNo, styles.headerText]}>Doc No.</Text>
          <Text style={[styles.cell, styles.cellTitle, styles.headerText]}>Title</Text>
          <Text style={[styles.cell, styles.cellRev, styles.headerText]}>Rev</Text>
          <Text style={[styles.cell, styles.cellStatus, styles.headerText]}>Status</Text>
          <Text style={[styles.cell, styles.cellPages, styles.headerText]}>Pages</Text>
          <Text style={[styles.cell, styles.cellOrigin, styles.headerText]}>Origin</Text>
        </View>
        {rows.map((r, i) => (
          <View key={`${r.docNumber}-${i}`} style={styles.row}>
            <Text style={[styles.cell, styles.cellNo]}>{r.docNumber}</Text>
            <Text style={[styles.cell, styles.cellTitle]}>{r.title}</Text>
            <Text style={[styles.cell, styles.cellRev]}>{r.revisionLetter}</Text>
            <Text style={[styles.cell, styles.cellStatus]}>{r.status}</Text>
            <Text style={[styles.cell, styles.cellPages]}>
              {r.pageCount === null ? '—' : String(r.pageCount)}
            </Text>
            <Text style={[styles.cell, styles.cellOrigin]}>{r.origin}</Text>
          </View>
        ))}

        {unavailable.length > 0 && (
          <View>
            <Text style={styles.sectionTitle}>Manufacturer documents</Text>
            {unavailable.map((m, i) => (
              <Text key={`note-${i}`} style={styles.note}>
                {`${m.label}: ${m.note}`}
              </Text>
            ))}
          </View>
        )}
      </Page>
    </Document>
  );
}

export default TransmittalCoverPDF;
