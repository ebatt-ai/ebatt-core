/**
 * TitleBlock — ISO 5457-style bottom-strip title block for A3 drawing sheets
 * (EBATT-252 / P07 Sprint 1).
 *
 * Pure render of the P06 sheet-model `TitleBlock` plus the document's ISO 19650
 * status code. No clock, no random — `issueDate` and `docNumber` arrive as
 * props so the render stays deterministic (P06 determinism contract). Composes
 * <SignatureBlock /> for the PE-seal interop used by the calculator reports.
 *
 * Styling follows DocMetadataFooter (rev · docNumber · date) for parity with
 * the existing calculator templates.
 *
 * The block is stacked to the 230 pt width of the right-hand schedules
 * column at its foot, content-height (EBATT-808 A2/A5): the groups sit
 * top-down with fixed gaps, never `space-between`; every field is kept, the
 * 144 pt PE-seal box is not shrunk and no font shrinks. The content is an
 * absolutely positioned body so Yoga cannot shrink it below its natural height.
 * The project name is user input up to 200 characters, so it is bounded to two
 * rendered lines with an ellipsis (the code stays in full): that caps the body's
 * natural height and keeps the seal box above the frame line (EBATT-808 review
 * 2026-11-24 finding 1).
 *
 * Every dynamic string prints through `toWinAnsiText`, so Helvetica (WinAnsi)
 * prints a character it has instead of a wrong one (EBATT-754, OD-1).
 */
import React from 'react';
import { View, StyleSheet } from '@react-pdf/renderer';
import type { TitleBlock as TitleBlockModel } from '@/lib/drawings/sheet-model';
import type { DocStatus } from '@/lib/doc-register/types';
import { DOC_STATUS_LABELS } from '@/lib/doc-register/types';
import { SignatureBlock } from '@/components/pdf/SignatureBlock';
import { SheetText } from '@/components/pdf/drawing/SheetText';
import {
  FRAME_INSET_PT, SCHEDULE_COLUMN_LEFT_PT, SCHEDULE_COLUMN_WIDTH_PT, TITLE_BLOCK_HEIGHT_PT,
} from '@/lib/drawings/sheet-layout';
import { toWinAnsiText } from '@/lib/drawings/winansi-text';

/** Block padding (pt) on every side (EBATT-808 A2: the measurement shares these numbers). */
export const TITLE_BLOCK_PAD_PT = 6;
/** Fixed gap (pt) between the stacked groups; no `space-between` slack (A2). */
export const TITLE_BLOCK_GROUP_GAP_PT = 4;
/** Height (pt) of the projection-mark row at the top of the block, drawn by DrawingSheetPDF. */
export const TITLE_BLOCK_HEADER_PT = 16;
/** Maximum rendered lines of the project name (EBATT-808 review 2026-11-24 finding 1): the name is schema-valid
 *  user input up to 200 characters, and two lines is the most the block's slack holds above the frame line. The
 *  code is rendered in full beside it, so the field's overflow is elided, never the code. */
export const PROJECT_NAME_MAX_LINES = 2;

const styles = StyleSheet.create({
  block: {
    position: 'absolute',
    bottom: FRAME_INSET_PT,
    left: SCHEDULE_COLUMN_LEFT_PT,
    width: SCHEDULE_COLUMN_WIDTH_PT,
    height: TITLE_BLOCK_HEIGHT_PT,
    borderTopWidth: 1,
    borderTopColor: '#111827',
    borderTopStyle: 'solid',
  },
  // The content sits in an absolutely positioned body, not a flex child of the fixed-height block. react-pdf
  // coerces `flexShrink: 0` to 1 (@react-pdf/layout `setFlexShrink` does `value || 1`), so a flex column whose
  // wrapped drawing title or project line exceeds the block would shrink the groups and the 144 pt seal box
  // (EBATT-808 review 2026-11-24, finding 1). An absolute body is sized to its content and never shrinks. Its
  // natural height is bounded by the project name's two rendered lines (PROJECT_NAME_MAX_LINES) plus the fixed
  // groups, so the seal box keeps its 144 pt and stays above the frame line; a longer name is elided with an
  // ellipsis and its code still prints in full.
  body: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'column',
    paddingHorizontal: TITLE_BLOCK_PAD_PT,
    paddingVertical: TITLE_BLOCK_PAD_PT,
  },
  header: { height: TITLE_BLOCK_HEADER_PT },
  group: { flexDirection: 'column', marginTop: TITLE_BLOCK_GROUP_GAP_PT },
  projectRow: { flexDirection: 'row' },
  // `flexBasis: 0` + `flexGrow: 1` gives the name the width the code leaves, so the code renders in full and the
  // name wraps (and elides) within that width.
  projectName: {
    flexGrow: 1, flexBasis: 0, fontSize: 8, color: '#111827',
    maxLines: PROJECT_NAME_MAX_LINES, textOverflow: 'ellipsis',
  },
  label: { fontSize: 5, color: '#9ca3af', textTransform: 'uppercase' },
  value: { fontSize: 8, color: '#111827' },
  title: { fontSize: 10, color: '#111827' },
  meta: { fontSize: 7, color: '#374151' },
  note: { fontSize: 5, fontStyle: 'italic', color: '#6b7280' },
});

export interface DrawingTitleBlockProps {
  block: TitleBlockModel;
  statusCode: DocStatus;
}

export function TitleBlock({ block, statusCode }: DrawingTitleBlockProps): React.ReactElement {
  return (
    <View style={styles.block} fixed>
      <View style={styles.body}>
        <View style={styles.header} />

        <View style={styles.group}>
          <SheetText style={styles.label}>Project</SheetText>
          <View style={styles.projectRow}>
            <SheetText style={styles.projectName}>{toWinAnsiText(block.projectName)}</SheetText>
            {block.projectCode ? (
              <SheetText style={styles.value}>{toWinAnsiText(` (${block.projectCode})`)}</SheetText>
            ) : null}
          </View>
          <SheetText style={styles.title}>{toWinAnsiText(block.drawingTitle)}</SheetText>
          <SheetText style={styles.note}>All dimensions in mm unless noted.</SheetText>
          <SheetText style={styles.note}>
            Generated design — verify site conditions; structural/seismic by others.
          </SheetText>
        </View>

        <View style={styles.group}>
          <SheetText style={styles.label}>Drawing No.</SheetText>
          <SheetText style={styles.value}>{toWinAnsiText(`${block.docNumber ?? '—'} Rev ${block.revisionLetter}`)}</SheetText>
          <SheetText style={styles.label}>Scale</SheetText>
          <SheetText style={styles.meta}>{toWinAnsiText(block.scaleNotation)}</SheetText>
          <SheetText style={styles.label}>Sheet</SheetText>
          <SheetText style={styles.meta}>{`${block.sheetIndex}/${block.sheetCount}`}</SheetText>
        </View>

        <View style={styles.group}>
          <SheetText style={styles.label}>Issue date</SheetText>
          <SheetText style={styles.meta}>{toWinAnsiText(block.issueDate)}</SheetText>
          <SheetText style={styles.label}>Drawn by</SheetText>
          <SheetText style={styles.meta}>{toWinAnsiText(block.drawnBy ?? '—')}</SheetText>
          <SheetText style={styles.label}>Status</SheetText>
          <SheetText style={styles.meta}>{toWinAnsiText(`${statusCode} — ${DOC_STATUS_LABELS[statusCode]}`)}</SheetText>
        </View>

        <View style={styles.group}>
          <SheetText style={styles.label}>Checked / Sealed</SheetText>
          <SignatureBlock />
        </View>
      </View>
    </View>
  );
}

export default TitleBlock;
