/**
 * EBATT-752 (DF-4, owner ruling OD-B) Sprint 2: the PDF renderer draws every dimension's extension lines and
 * 45° ticks from `paperDimTerminators`, the same drafting the DXF draws (spec §5 Sprint 2 cases 1-4).
 *
 * Cases 1-2 read `renderView`'s elements. Cases 3-4 read the real `renderToBuffer` output back with unpdf's
 * pdf.js (OD-C). Stroke counter: this pdf.js folds path painting into `OPS.constructPath`, whose first argument
 * is the paint op, and emits no standalone `OPS.stroke` for a react-pdf `Line` (one constructPath per Line,
 * checked on a scratch render); the counter takes both forms. Figures are text fills, so a render whose views
 * keep their viewports but lose their `dimLines` differs only by the dimension, extension and tick strokes.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToBuffer, Line } from '@react-pdf/renderer';
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import { DrawingSheetPDF, renderView } from '../DrawingSheetPDF';
import { composeDrawingSet } from '@/lib/drawings/sheet-composer';
import type { ComposeDrawingSetInput, ElectricalInputs, RoomPlanInputs } from '@/lib/drawings/sheet-composer';
import type { DrawingSheet, DrawingView } from '@/lib/drawings/sheet-model';
import { layoutViewDimensions, paperDimTerminators, type PaperDim, type PtRect } from '@/lib/drawings/dimension-layout';
import { type Segment } from '@/lib/drawings/dimension-terminators';
import { MM_PER_POINT } from '@/lib/drawings/scale';
import { A3_HEIGHT_PT } from '@/lib/drawings/sheet-layout';
import { data as optimal } from '@/lib/3d/fixtures/optimal';
import { RENDER_TIMEOUT_MS } from '@/__tests__/reports/pdf-render-harness';

// Copied from DrawingSheetPDF-dimensions.test.tsx:27-50 (a test module is never imported).
const room: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'R2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: 'INV1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
  ],
  ports: [
    { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
  ],
};
const electrical: ElectricalInputs = {
  systemVoltageV: 48, cellsInSeries: 24, designMargin: 1.1, agingFactor: 1.25, temperatureCorrection: 1.0,
  model: 'ST-1255', manufacturer: 'Acme', chemistry: 'VRLA', blockVoltageV: 12, cellCount: 6, capacityAh: 55,
  weightKg: 17.5, seriesGroups: 4, parallelGroups: 1, quantity: 4,
};
const baseInput: ComposeDrawingSetInput = {
  systemData: optimal, room, electrical, issueDate: '2026-06-13', projectName: 'Optimal', projectCode: 'EB-001',
  revisions: [{ letter: 'A', date: '2026-06-13', description: 'Issued for review', by: 'EB' }],
};

/** Renderer stroke widths (pt): DrawingSheetPDF DIM_STROKE_PT / TICK_STROKE_PT. */
const DIM_STROKE_PT = 0.3;
const TICK_STROKE_PT = 0.5;

/** A 1000 × 1000 mm view hand-placed at 1:10, one horizontal and one vertical tier-1 dimension 0 → 1000. */
function handView(): DrawingView {
  const k = MM_PER_POINT * 10;
  return {
    id: 'plan',
    viewport: { sheetX: 80, sheetY: 60, widthPt: 1000 / k, heightPt: 1000 / k },
    scaleDenominator: 10,
    extentsMm: { x: 0, y: 0, w: 1000, h: 1000 },
    polylines: [], rects: [], hatches: [], labels: [], symbols: [],
    dimLines: [
      { from: { x: 0, y: 0 }, to: { x: 1000, y: 0 }, valueMm: 1000, tier: 1, axis: 'horizontal' },
      { from: { x: 0, y: 0 }, to: { x: 0, y: 1000 }, valueMm: 1000, tier: 1, axis: 'vertical' },
    ],
  };
}

type Props = Record<string, unknown>;
const propsOf = (el: React.ReactElement): Props => el.props as Props;
const segOf = (el: React.ReactElement): Segment => {
  const p = propsOf(el);
  return { a: { x: p.x1 as number, y: p.y1 as number }, b: { x: p.x2 as number, y: p.y2 as number } };
};

/** One pdf.js text item: string, origin in sheet pt (y down), and the matrix's a/b (rotation). */
interface Item { str: string; x: number; y: number; a: number; b: number }
interface PageRead { strokes: number; items: Item[] }

/** Render one sheet and read page 1: stroke-painted paths, and the text items (copied from the dimensions test). */
async function readPage(sheet: DrawingSheet): Promise<PageRead> {
  const buf = await renderToBuffer(<DrawingSheetPDF sheets={[sheet]} status="S3" /> as never);
  const page = await (await getDocumentProxy(new Uint8Array(buf))).getPage(1);
  const { OPS } = await getResolvedPDFJS();
  const strokeOps = new Set<number>([OPS.stroke, OPS.closeStroke]);
  const { fnArray, argsArray } = await page.getOperatorList();
  const strokes = fnArray.filter((fn, i) =>
    strokeOps.has(fn) || (fn === OPS.constructPath && strokeOps.has((argsArray[i] as unknown[])[0] as number))).length;
  const { items } = await page.getTextContent();
  return {
    strokes,
    items: items.flatMap((it) => ('str' in it && it.str.trim() !== ''
      ? [{ str: it.str, x: it.transform[4], y: A3_HEIGHT_PT - it.transform[5], a: it.transform[0], b: it.transform[1] }]
      : [])),
  };
}

const within = (it: Item, r: PtRect, tol: number): boolean =>
  it.x >= r.x - tol && it.x <= r.x + r.w + tol && it.y >= r.y - tol && it.y <= r.y + r.h + tol;

/** Match every PaperDim to a distinct item with its text whose origin lies in its figureBox + 1 pt. */
function matchFigures(sheet: DrawingSheet, items: Item[]): { missing: string[]; matched: Array<{ pd: PaperDim; it: Item }> } {
  const used = new Set<Item>();
  const missing: string[] = [];
  const matched: Array<{ pd: PaperDim; it: Item }> = [];
  for (const pd of sheet.views.flatMap((v) => layoutViewDimensions(v))) {
    const it = items.find((c) => !used.has(c) && c.str.trim() === pd.text && within(c, pd.figureBox, 1));
    if (it) { used.add(it); matched.push({ pd, it }); } else missing.push(`${sheet.sheetNo} ${pd.axis} tier ${pd.tier} "${pd.text}"`);
  }
  return { missing, matched };
}

const s01 = composeDrawingSet(baseInput).floor[0];
const s01Bare: DrawingSheet = { ...s01, views: s01.views.map((v) => ({ ...v, dimLines: [] })) };
let reads: Promise<[PageRead, PageRead]> | null = null;
const readBoth = (): Promise<[PageRead, PageRead]> => (reads ??= Promise.all([readPage(s01), readPage(s01Bare)]));

describe('DrawingSheetPDF terminators (EBATT-752)', () => {
  it('should draw each extension line and tick as a Line at its paperDimTerminators segment', () => {
    const view = handView();
    const els = renderView(view);
    const term = paperDimTerminators(view);
    const byKey = (k: string): React.ReactElement => {
      const el = els.find((e) => e.key === k);
      if (!el) throw new Error(`no element ${k}`);
      return el;
    };
    expect(term.extensionLines).toHaveLength(4);
    expect(term.ticks).toHaveLength(4);
    term.extensionLines.forEach((s, i) => {
      const el = byKey(`plan-dx-${i}`);
      expect(el.type).toBe(Line);
      expect(segOf(el)).toEqual(s);
      expect(propsOf(el).strokeWidth).toBe(DIM_STROKE_PT);
    });
    term.ticks.forEach((s, i) => {
      const el = byKey(`plan-dk-${i}`);
      expect(el.type).toBe(Line);
      expect(segOf(el)).toEqual(s);
      expect(propsOf(el).strokeWidth).toBe(TICK_STROKE_PT);
    });
    view.dimLines.forEach((_, i) => expect(propsOf(byKey(`plan-d-${i}`)).strokeWidth).toBe(DIM_STROKE_PT));
    // 2 dimension lines + 4 extension lines + 4 ticks, and no other Line on a view with no other primitive.
    expect(els.filter((e) => e.type === Line)).toHaveLength(2 + 4 + 4);
  });

  it('should draw the ticks with the y-down hand: horizontal a.x < b.x, a.y > b.y; vertical a.x > b.x, a.y > b.y', () => {
    const els = renderView(handView());
    const ticks = [0, 1, 2, 3].map((i) => segOf(els.find((e) => e.key === `plan-dk-${i}`) as React.ReactElement));
    for (const s of ticks.slice(0, 2)) expect(s.a.x < s.b.x && s.a.y > s.b.y).toBe(true);
    for (const s of ticks.slice(2)) expect(s.a.x > s.b.x && s.a.y > s.b.y).toBe(true);
  });

  it('should add exactly the dimension, extension and tick strokes to the S-01 PDF', async () => {
    const [composed, bare] = await readBoth();
    const perView = s01.views.map((v) => {
      const term = paperDimTerminators(v);
      return { dims: v.dimLines.length, terminators: term.extensionLines.length + term.ticks.length };
    });
    const dims = perView.reduce((n, v) => n + v.dims, 0);
    const terminators = perView.reduce((n, v) => n + v.terminators, 0);
    // A renderer without terminators adds only `dims` strokes, so this fails on the pre-change renderer.
    expect(terminators).toBeGreaterThan(0);
    expect(composed.strokes - bare.strokes).toBe(dims + terminators);
  }, RENDER_TIMEOUT_MS);

  it('should leave every S-01 figure in its figureBox, vertical figures turned (P03)', async () => {
    const [composed] = await readBoth();
    const { missing, matched } = matchFigures(s01, composed.items);
    expect(missing).toEqual([]);
    const vertical = matched.filter((m) => m.pd.axis === 'vertical');
    expect(vertical.length).toBeGreaterThan(0);
    for (const { it } of vertical) {
      expect(Math.abs(it.a)).toBeLessThan(0.01);
      expect(it.b).toBeGreaterThan(0);
    }
    for (const { it } of matched.filter((m) => m.pd.axis === 'horizontal')) expect(Math.abs(it.b)).toBeLessThan(0.01);
  }, RENDER_TIMEOUT_MS);
});
