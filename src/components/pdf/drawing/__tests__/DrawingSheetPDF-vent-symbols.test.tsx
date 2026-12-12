/**
 * EBATT-750 (DF-3, owner ruling OD-A) Sprint 2: the PDF renderer draws each vent port as the
 * shared `ventTriangleMm` triangle (apex into the room for an inlet, out of it for an outlet),
 * not the Helvetica `▷`/`▶` glyphs that printed as `·`/`¶`.
 *
 * Scale check (hand-derived): k = MM_PER_POINT × 50 = 25.4/72 × 50 ≈ 17.639 mm/pt, so the
 * 8000 × 5000 mm view is ≈ 453.5 × 283.5 pt, inside the 600 × 400 pt viewport. The south inlet
 * apex (2000, 150) maps to sheet y = 60 + (5000 − 150)/k ≈ 335.0 and its base corners (·, −75) to
 * y ≈ 347.7: the apex is higher on the sheet (smaller y), i.e. it points into the room.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { Path, Text } from '@react-pdf/renderer';
import { DrawingSheetPDF, renderView } from '../DrawingSheetPDF';
import type { DrawingSheet, DrawingView, Point2 } from '@/lib/drawings/sheet-model';
import { makeViewTransform } from '@/lib/drawings/scale';
import { ventTriangleMm } from '@/lib/drawings/vent-symbol';
import { renderText, RENDER_TIMEOUT_MS } from '@/__tests__/reports/pdf-render-harness';

function fixtureView(): DrawingView {
  return {
    id: 'ga-plan',
    viewport: { sheetX: 60, sheetY: 60, widthPt: 600, heightPt: 400 },
    scaleDenominator: 50,
    extentsMm: { x: 0, y: 0, w: 8000, h: 5000 },
    polylines: [],
    rects: [],
    hatches: [],
    dimLines: [],
    labels: [
      { at: { x: 2000, y: 600 }, text: 'V1 (inlet, 2000mm)', anchor: 'start' },
      { at: { x: 6000, y: 600 }, text: 'V2 (outlet, 6000mm)', anchor: 'start' },
      { at: { x: 7000, y: 1500 }, text: 'V3 (inlet, 1500mm)', anchor: 'end' },
      { at: { x: 7000, y: 3500 }, text: 'V4 (outlet, 3500mm)', anchor: 'end' },
    ],
    symbols: [
      { at: { x: 2000, y: 0 }, kind: 'inlet', inwardNormal: { x: 0, y: 1 } },
      { at: { x: 6000, y: 0 }, kind: 'outlet', inwardNormal: { x: 0, y: 1 } },
      { at: { x: 8000, y: 1500 }, kind: 'inlet', inwardNormal: { x: -1, y: 0 } },
      { at: { x: 8000, y: 3500 }, kind: 'outlet', inwardNormal: { x: -1, y: 0 } },
      { at: { x: 0, y: 0 }, kind: 'datum' },
      { at: { x: 0, y: 0 }, kind: 'projection-3rd-angle' },
    ],
  };
}

function fixtureSheet(): DrawingSheet {
  return {
    sheetNo: 'S-01',
    title: 'Battery Room Layout Plan',
    scaleDenominator: 50,
    views: [fixtureView()],
    titleBlock: {
      projectName: 'Test Substation', projectCode: 'TS-01', drawingTitle: 'Layout Plan',
      docNumber: 'EB-FLOOR-0001', revisionLetter: 'A', scaleNotation: '1:50 @ A3',
      sheetIndex: 1, sheetCount: 1, issueDate: '2026-06-13', drawnBy: 'eBatt.ai',
    },
    bom: [],
    electrical: [],
    notes: [],
    revisions: [],
  };
}

type PathProps = { d: string; fill: string };

/** The element `renderView` emitted for symbol index `i` (key `ga-plan-s-<i>`). */
function symbolElement(i: number): React.ReactElement | undefined {
  return renderView(fixtureView()).find((el) => el.key === `ga-plan-s-${i}`);
}

function pathD(i: number): string {
  return (symbolElement(i)?.props as PathProps).d;
}

/** The three sheet points of an `M x y L x y L x y Z` path, apex first. */
function parsePoints(d: string): Point2[] {
  const n = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  expect(n).toHaveLength(6);
  return [{ x: n[0], y: n[1] }, { x: n[2], y: n[3] }, { x: n[4], y: n[5] }];
}

describe('DrawingSheetPDF vent symbols (EBATT-750)', () => {
  it('should draw each vent symbol as a Path built from ventTriangleMm through the view transform', () => {
    const view = fixtureView();
    const t = makeViewTransform(view);
    for (const i of [0, 1, 2, 3]) {
      const el = symbolElement(i);
      expect(el?.type).toBe(Path);
      const expected = ventTriangleMm(view.symbols[i])
        .map((v, j) => `${j === 0 ? 'M' : 'L'}${t(v).x.toFixed(1)} ${t(v).y.toFixed(1)}`)
        .join(' ');
      const props = el?.props as PathProps;
      expect(props.d).toBe(`${expected} Z`);
      expect(props.fill).toBe('none');
    }
  });

  it('should point an inlet apex into the room and an outlet apex out of it on paper', () => {
    const [sIn, sOut, eIn, eOut] = [0, 1, 2, 3].map((i) => parsePoints(pathD(i)));
    // Sheet y grows downward: the south wall's room side is up the sheet (smaller y).
    expect(sIn[0].y).toBeLessThan(Math.min(sIn[1].y, sIn[2].y));
    expect(sOut[0].y).toBeGreaterThan(Math.max(sOut[1].y, sOut[2].y));
    // The east wall's room side is left on the sheet (smaller x).
    expect(eIn[0].x).toBeLessThan(Math.min(eIn[1].x, eIn[2].x));
    expect(eOut[0].x).toBeGreaterThan(Math.max(eOut[1].x, eOut[2].x));
  });

  it('should give the inlet and outlet on the same wall different paths', () => {
    expect(pathD(0)).not.toBe(pathD(1));
    expect(pathD(2)).not.toBe(pathD(3));
  });

  it('should keep the datum as the "+" text and emit nothing for the projection symbol', () => {
    const datum = symbolElement(4);
    expect(datum?.type).toBe(React.Fragment);
    const child = (datum?.props as { children: React.ReactElement }).children;
    expect(child.type).toBe(Text);
    expect((child.props as { children: string }).children).toBe('+');
    expect(symbolElement(5)).toBeUndefined();
  });

  it('should render a PDF whose text keeps the vent labels and carries no vent glyph substitutes', async () => {
    const text = await renderText(<DrawingSheetPDF sheets={[fixtureSheet()]} status="S3" /> as never);
    expect(text).toContain('V1 (inlet, 2000mm)');
    for (const glyph of ['·', '¶', '▷', '▶']) {
      expect(text).not.toContain(glyph);
    }
  }, RENDER_TIMEOUT_MS);
});
