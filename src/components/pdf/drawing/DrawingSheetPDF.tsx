/**
 * DrawingSheetPDF — renders one register document's `DrawingSheet[]` into A3
 * landscape pages (EBATT-252 / P07 Sprint 2).
 *
 * Pure function of its props: no clock, no random (P06 determinism contract).
 * Each `DrawingView`'s geometry is mapped to sheet points through
 * `makeViewTransform(view)`, which THROWS for views lacking
 * `viewport`/`scaleDenominator` — so this renderer requires composer-prepared
 * views (fail-fast, matches the P06 contract; do not invent a viewport here).
 *
 * Line WEIGHT (thin/medium/thick), not colour, carries meaning so the sheets
 * stay legible in grayscale (spec §7).
 *
 * Dimensions are drawn through `layoutViewDimensions`, with extension lines and
 * 45° ticks from `paperDimTerminators` (EBATT-752); the frame, title strip
 * and schedules column come from `sheet-layout.ts` (EBATT-751).
 *
 * Every printed string passes through `toWinAnsiText`, so unembedded Helvetica (WinAnsi) prints a
 * character it has instead of a wrong one (EBATT-754, OD-1).
 *
 * Schedule cells are sized by their span's share of the table's columns, and sheet text does not hyphenate (EBATT-759).
 */
import React from 'react';
import {
  Document, Page, View, Text, StyleSheet, Svg, Line, Rect as SvgRect, Path, Image,
} from '@react-pdf/renderer';
import type {
  DrawingSheet, DrawingView, Polyline, Rect, Hatch, Label, DrawingSymbol,
  SheetTableRow, RevisionEntry,
} from '@/lib/drawings/sheet-model';
import type { DocStatus } from '@/lib/doc-register/types';
import { makeViewTransform, MM_PER_POINT } from '@/lib/drawings/scale';
import { ventTriangleMm } from '@/lib/drawings/vent-symbol';
import {
  A3_HEIGHT_PT, A3_WIDTH_PT, FRAME_INSET_PT, SCHEDULE_COLUMN_HEIGHT_PT, SCHEDULE_COLUMN_INSET_PT,
  SCHEDULE_COLUMN_LEFT_PT, SCHEDULE_COLUMN_TOP_PT, SCHEDULE_COLUMN_WIDTH_PT, TITLE_BLOCK_TOP_PT, drawableRect,
} from '@/lib/drawings/sheet-layout';
import {
  SCHEDULE_CELL_PAD_V_PT, SCHEDULE_FONT_PT, SCHEDULE_ROW_BORDER_PT, SCHEDULE_TABLE_GAP_PT,
  SCHEDULE_TITLE_FONT_PT, SCHEDULE_TITLE_GAP_PT,
} from '@/lib/drawings/schedule-pagination';
import { DIM_FIGURE_FONT_PT, layoutViewDimensions, paperDimTerminators, type PaperDim } from '@/lib/drawings/dimension-layout';
import { TitleBlock } from '@/components/pdf/drawing/TitleBlock';
import { SheetText } from '@/components/pdf/drawing/SheetText';
import { Watermark } from '@/lib/pdf/watermark';
import { toWinAnsiText } from '@/lib/drawings/winansi-text';
import { BOM_TABLE_TITLE, cellWidthsPct, tableColumnCount } from '@/lib/drawings/sheet-table';

export interface DrawingSheetPDFProps {
  /** One register document's sheets — one A3 landscape Page each. */
  sheets: DrawingSheet[];
  /** Drives the <Watermark/> (S0/S1/S2 watermarked, S3+ clean). */
  status: DocStatus;
}

// A3 landscape and the frame come from the layout module, which the composer placed the views with (EBATT-751).
const PAGE_W = A3_WIDTH_PT;
const PAGE_H = A3_HEIGHT_PT;
const FRAME = FRAME_INSET_PT;           // ISO 5457 frame inset (pt): one 10 mm inset, all sides (Decision point 4)
const INK = '#111827';
// Line weight (not colour) carries meaning — grayscale legibility (§7).
const STROKE_W: Record<NonNullable<NonNullable<Polyline['style']>['weight']>, number> =
  { thin: 0.4, medium: 0.8, thick: 1.4 };
// Dimension and extension lines stay thin (pt).
const DIM_STROKE_PT = 0.3;
// 45° ticks are slightly heavier so they read at A3 (pt).
const TICK_STROKE_PT = 0.5;

const strokeWidth = (s?: { weight?: keyof typeof STROKE_W }) => STROKE_W[s?.weight ?? 'thin'];
const dashArray = (s?: { dash?: 'solid' | 'dashed' | 'centre' }) =>
  s?.dash === 'dashed' ? '3 2' : s?.dash === 'centre' ? '6 2 1 2' : undefined;

const styles = StyleSheet.create({
  page: { backgroundColor: '#ffffff' },
  // The column sits between the frame's top inset and the title block at its foot (EBATT-808).
  schedules: {
    position: 'absolute', top: SCHEDULE_COLUMN_TOP_PT, right: FRAME + SCHEDULE_COLUMN_INSET_PT,
    width: SCHEDULE_COLUMN_WIDTH_PT, maxHeight: SCHEDULE_COLUMN_HEIGHT_PT,
  },
  // Every metric below is read from schedule-pagination.ts, so the row model and the drawn rows share one set of
  // numbers (EBATT-808 Sprint 3).
  table: { marginBottom: SCHEDULE_TABLE_GAP_PT },
  tableTitle: { fontSize: SCHEDULE_TITLE_FONT_PT, color: '#6b7280', textTransform: 'uppercase', marginBottom: SCHEDULE_TITLE_GAP_PT },
  row: { flexDirection: 'row', borderBottomWidth: SCHEDULE_ROW_BORDER_PT, borderBottomColor: '#d1d5db' },
  // Fixed widths from cellWidthsPct replace the per-row equal flex share (EBATT-759).
  cell: { flexGrow: 0, flexShrink: 0, fontSize: SCHEDULE_FONT_PT, color: INK, paddingVertical: SCHEDULE_CELL_PAD_V_PT / 2, paddingHorizontal: 2 },
  note: { fontSize: SCHEDULE_FONT_PT, color: '#374151', marginBottom: 1 },
});

/** SVG text honours fontSize at runtime though the prop type omits it. A turned figure is drawn at the
 *  origin and moved by its transform: react-pdf ignores rotate()'s origin arguments (EBATT-751 OA-1). */
function svgText(x: number, y: number, text: string, anchor: 'start' | 'middle' | 'end' = 'start', size = 5, rotateDeg = 0): React.ReactElement {
  const at = rotateDeg !== 0 ? { x: 0, y: 0, transform: `translate(${x}, ${y}) rotate(${rotateDeg})` } : { x, y };
  return React.createElement(Text, { ...at, fill: INK, textAnchor: anchor, ...({ fontSize: size } as object) }, toWinAnsiText(text));
}

/** Build an SVG path of evenly spaced diagonal lines clipping to a point-space rect. */
function hatchPath(x: number, y: number, w: number, h: number, spacing: number, cross: boolean): string {
  const segs: string[] = [];
  const step = Math.max(spacing, 2);
  for (let o = -h; o < w; o += step) {
    const x1 = x + Math.max(o, 0), y1 = y + Math.max(-o, 0);
    const x2 = x + Math.min(o + h, w), y2 = y + Math.min(h, w - o);
    segs.push(`M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)}`);
    if (cross) segs.push(`M${(x + w - (x1 - x)).toFixed(1)} ${y1.toFixed(1)} L${(x + w - (x2 - x)).toFixed(1)} ${y2.toFixed(1)}`);
  }
  return segs.join(' ');
}

/** Map one composer-prepared view's primitives to SVG elements (throws if un-prepared). Exported for the EBATT-750 element test. */
export function renderView(view: DrawingView): React.ReactElement[] {
  const t = makeViewTransform(view);          // fail-fast: requires viewport + scaleDenominator
  const k = MM_PER_POINT * (view.scaleDenominator as number);  // mm → pt divisor for sizes
  const out: React.ReactElement[] = [];

  view.polylines.forEach((pl: Polyline, i) => {
    if (pl.points.length < 2) return;
    const d = pl.points.map((p, j) => `${j === 0 ? 'M' : 'L'}${t(p).x.toFixed(1)} ${t(p).y.toFixed(1)}`).join(' ');
    out.push(<Path key={`${view.id}-pl-${i}`} d={d} stroke={INK} strokeWidth={strokeWidth(pl.style)} strokeDasharray={dashArray(pl.style)} fill="none" />);
  });
  view.rects.forEach((r: Rect, i) => {
    const tl = t({ x: r.x, y: r.y + r.h });    // model y-up → sheet top-left
    out.push(<SvgRect key={`${view.id}-r-${i}`} x={tl.x} y={tl.y} width={r.w / k} height={r.h / k} stroke={INK} strokeWidth={strokeWidth(r.style)} fill="none" />);
  });
  view.hatches.forEach((hc: Hatch, i) => {
    const tl = t({ x: hc.region.x, y: hc.region.y + hc.region.h });
    const d = hatchPath(tl.x, tl.y, hc.region.w / k, hc.region.h / k, hc.spacingMm / k, hc.pattern === 'cross');
    out.push(<Path key={`${view.id}-h-${i}`} d={d} stroke="#9ca3af" strokeWidth={0.3} fill="none" />);
  });
  // Tiers stack outward from the view's bbox in paper space (dimension-layout.ts, EBATT-751).
  layoutViewDimensions(view).forEach((pd: PaperDim, i) => {
    out.push(<Line key={`${view.id}-d-${i}`} x1={pd.a.x} y1={pd.a.y} x2={pd.b.x} y2={pd.b.y} stroke={INK} strokeWidth={DIM_STROKE_PT} />);
    out.push(<React.Fragment key={`${view.id}-dt-${i}`}>{svgText(pd.figureAt.x, pd.figureAt.y, pd.text, 'middle', DIM_FIGURE_FONT_PT, pd.rotateDeg)}</React.Fragment>);
  });
  // EBATT-752 (OD-B): one extension line per measured point and one 45° tick per (point, tier).
  const term = paperDimTerminators(view);
  term.extensionLines.forEach((s, i) => out.push(<Line key={`${view.id}-dx-${i}`} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke={INK} strokeWidth={DIM_STROKE_PT} />));
  term.ticks.forEach((s, i) => out.push(<Line key={`${view.id}-dk-${i}`} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke={INK} strokeWidth={TICK_STROKE_PT} />));
  view.labels.forEach((lb: Label, i) => {
    const p = t(lb.at);
    out.push(<React.Fragment key={`${view.id}-l-${i}`}>{svgText(p.x, p.y, lb.text, lb.anchor ?? 'start', 6)}</React.Fragment>);
  });
  view.symbols.forEach((sy: DrawingSymbol, i) => {
    if (sy.kind === 'projection-3rd-angle') return;   // drawn once as the fixed corner mark
    if (sy.kind === 'inlet' || sy.kind === 'outlet') {
      // EBATT-750 (OD-A): the shared triangle, apex into the room for an inlet and out of it for an
      // outlet. Vector, not a glyph: Helvetica has no ▷/▶ and printed them as "·"/"¶".
      const d = ventTriangleMm(sy).map((v, j) => `${j === 0 ? 'M' : 'L'}${t(v).x.toFixed(1)} ${t(v).y.toFixed(1)}`).join(' ');
      out.push(<Path key={`${view.id}-s-${i}`} d={`${d} Z`} stroke={INK} strokeWidth={STROKE_W.medium} fill="none" />);
      return;
    }
    const p = t(sy.at);
    out.push(<React.Fragment key={`${view.id}-s-${i}`}>{svgText(p.x, p.y, '+', 'middle', 7)}</React.Fragment>);
  });
  return out;
}

/** Fixed third-angle-projection symbol mark (ISO convention), drawn inside the title block's header row: the three
 *  strokes lie inside `{x0, y0, w: 32, h: 16}` at the top-left of the block's padding (EBATT-808). */
export function projectionSymbol(): React.ReactElement {
  const x0 = SCHEDULE_COLUMN_LEFT_PT + SCHEDULE_COLUMN_INSET_PT;
  const y0 = TITLE_BLOCK_TOP_PT + SCHEDULE_COLUMN_INSET_PT;
  return (
    <React.Fragment>
      <SvgRect x={x0} y={y0} width={16} height={16} stroke={INK} strokeWidth={0.5} fill="none" />
      <Path d={`M${x0 + 16} ${y0} L${x0 + 32} ${y0 + 8} L${x0 + 16} ${y0 + 16} Z`} stroke={INK} strokeWidth={0.5} fill="none" />
      <Line x1={x0 + 16} y1={y0 + 8} x2={x0 + 32} y2={y0 + 8} stroke={INK} strokeWidth={0.3} />
    </React.Fragment>
  );
}

/** One schedule table. Each cell's width is its span's share of the table's columns, so columns line up down the
 *  table (EBATT-759, DL-8). Exported for the EBATT-759 element test. */
export function Table({ title, rows }: { title: string; rows: SheetTableRow[] }): React.ReactElement | null {
  if (!rows.length) return null;
  const columns = tableColumnCount(rows);
  return (
    <View style={styles.table}>
      <SheetText style={styles.tableTitle}>{toWinAnsiText(title)}</SheetText>
      {rows.map((r, i) => {
        const widths = cellWidthsPct(r, columns);
        return (
          <View key={i} style={styles.row}>
            {r.cells.map((c, j) => (
              <SheetText key={j} style={[styles.cell, { width: `${widths[j]}%` }]}>{toWinAnsiText(c)}</SheetText>
            ))}
          </View>
        );
      })}
    </View>
  );
}

function RevisionTable({ revisions }: { revisions: RevisionEntry[] }): React.ReactElement | null {
  if (!revisions.length) return null;
  const rows: SheetTableRow[] = revisions.map((r) => ({ cells: [r.letter, r.date, r.description, r.by] }));
  return <Table title="Revisions" rows={rows} />;
}

function Schedules({ sheet }: { sheet: DrawingSheet }): React.ReactElement {
  return (
    <View style={styles.schedules}>
      <Table title={sheet.bomTitle ?? BOM_TABLE_TITLE} rows={sheet.bom ?? []} />
      <Table title="Electrical" rows={sheet.electrical ?? []} />
      {sheet.notes.length > 0 && (
        <View style={styles.table}>
          <SheetText style={styles.tableTitle}>Notes</SheetText>
          {sheet.notes.map((n, i) => <SheetText key={i} style={styles.note}>{`• ${toWinAnsiText(n)}`}</SheetText>)}
        </View>
      )}
      <RevisionTable revisions={sheet.revisions} />
    </View>
  );
}

function SheetPage({ sheet, status }: { sheet: DrawingSheet; status: DocStatus }): React.ReactElement {
  const viewArea = drawableRect();
  return (
    <Page size="A3" orientation="landscape" style={styles.page}>
      <Svg style={{ position: 'absolute', top: 0, left: 0 }} width={PAGE_W} height={PAGE_H}>
        {/* ISO 5457-style frame border */}
        <SvgRect x={FRAME} y={FRAME} width={PAGE_W - 2 * FRAME} height={PAGE_H - 2 * FRAME} stroke={INK} strokeWidth={1} fill="none" />
        {projectionSymbol()}
        {sheet.views.flatMap((v) => renderView(v))}
      </Svg>
      {sheet.image && (
        <Image
          src={sheet.image.dataUrl}
          style={{
            position: 'absolute',
            top: viewArea.y,
            left: viewArea.x,
            width: viewArea.widthPt,
            height: viewArea.heightPt,
            objectFit: 'contain',
          }}
        />
      )}
      <Schedules sheet={sheet} />
      <TitleBlock block={sheet.titleBlock} statusCode={status} />
      <Watermark status={status} />
    </Page>
  );
}

export function DrawingSheetPDF({ sheets, status }: DrawingSheetPDFProps): React.ReactElement {
  return (
    <Document>
      {sheets.map((sheet, i) => <SheetPage key={`${sheet.sheetNo}-${i}`} sheet={sheet} status={status} />)}
    </Document>
  );
}

export default DrawingSheetPDF;
