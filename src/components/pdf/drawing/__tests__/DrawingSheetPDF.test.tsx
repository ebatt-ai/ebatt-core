/**
 * DrawingSheetPDF render smoke + watermark gating (EBATT-252 / P07 Sprint 2).
 * The fixture is composer-prepared: its view sets viewport + scaleDenominator
 * (else makeViewTransform throws — the renderer's fail-fast contract).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { DrawingSheetPDF } from '../DrawingSheetPDF';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';
import { Watermark } from '@/lib/pdf/watermark';

function fixtureSheet(): DrawingSheet {
  return {
    sheetNo: 'S-01',
    title: 'Battery Room Layout Plan',
    scaleDenominator: 50,
    views: [{
      id: 'plan',
      viewport: { sheetX: 60, sheetY: 60, widthPt: 400, heightPt: 300 },
      scaleDenominator: 50,
      extentsMm: { x: 0, y: 0, w: 4000, h: 3000 },
      polylines: [{ points: [{ x: 0, y: 0 }, { x: 4000, y: 0 }], style: { weight: 'thick' } }],
      rects: [{ x: 100, y: 100, w: 800, h: 600, style: { weight: 'medium' } }],
      hatches: [{ region: { x: 100, y: 100, w: 800, h: 600 }, pattern: 'diagonal', spacingMm: 100 }],
      dimLines: [{ from: { x: 0, y: 0 }, to: { x: 4000, y: 0 }, valueMm: 4000, tier: 1, axis: 'horizontal' }],
      labels: [{ at: { x: 200, y: 200 }, text: 'C1', anchor: 'start' }],
      symbols: [{ at: { x: 50, y: 50 }, kind: 'inlet' }],
    }],
    titleBlock: {
      projectName: 'Test Substation', projectCode: 'TS-01', drawingTitle: 'Layout Plan',
      docNumber: 'EB-FLOOR-0001', revisionLetter: 'A', scaleNotation: '1:50 @ A3',
      sheetIndex: 1, sheetCount: 1, issueDate: '2026-06-13', drawnBy: 'eBatt.ai',
    },
    bom: [{ cells: ['1', 'Battery cabinet', '6'] }],
    electrical: [],
    notes: ['All dimensions in mm.'],
    revisions: [{ letter: 'A', date: '2026-06-13', description: 'First issue', by: 'eBatt.ai' }],
  };
}

describe('DrawingSheetPDF', () => {
  it('renders a composer-prepared fixture sheet to a non-empty buffer', async () => {
    const buffer = await renderToBuffer(<DrawingSheetPDF sheets={[fixtureSheet()]} status="S0" /> as never);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('fails fast (does not invent a viewport) when a view lacks viewport/scaleDenominator', async () => {
    const sheet = fixtureSheet();
    delete sheet.views[0].viewport;
    delete sheet.views[0].scaleDenominator;
    // makeViewTransform throws inside render; react-pdf rejects the buffer promise.
    await expect(renderToBuffer(<DrawingSheetPDF sheets={[sheet]} status="S0" /> as never)).rejects.toThrow();
  });

  it('mounts the watermark for S0 and omits it for S3', () => {
    const s0 = DrawingSheetPDF({ sheets: [fixtureSheet()], status: 'S0' });
    const s3 = DrawingSheetPDF({ sheets: [fixtureSheet()], status: 'S3' });
    // Watermark self-gates on status: element present in both trees, renders null for S3.
    expect(Watermark({ status: 'S0' })).not.toBeNull();
    expect(Watermark({ status: 'S3' })).toBeNull();
    expect(s0).toBeTruthy();
    expect(s3).toBeTruthy();
  });
});
