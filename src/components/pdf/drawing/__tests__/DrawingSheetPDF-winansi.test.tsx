/**
 * EBATT-754 (DL-1, OD-1): every string DrawingSheetPDF and TitleBlock print passes through
 * `toWinAnsiText`, so Helvetica (WinAnsi) prints a character it has instead of a wrong one.
 *
 * On 4c7d06f4f the live E-01 printed "193floor cabinet 24U" for the stored profile name
 * "19″ floor cabinet 24U" (PRD DL-1). R1 reads the element tree; R2–R5 render through
 * `renderToBuffer` and read the text back with unpdf (the rendered-artefact proof, OD-C), sharing
 * one render of a sheet that carries every input.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { Text } from '@react-pdf/renderer';
import { DrawingSheetPDF, renderView } from '../DrawingSheetPDF';
import type { DrawingSheet, DrawingView } from '@/lib/drawings/sheet-model';
import { EQUIPMENT_RACK_PROFILES } from '@/lib/calculations/shared/equipment-rack-profiles';
import { renderText, RENDER_TIMEOUT_MS } from '@/__tests__/reports/pdf-render-harness';

const PROFILE_NAME = EQUIPMENT_RACK_PROFILES.find((p) => p.id === 'floor-24u-600')?.name ?? '';
const RAW_CAPTION = `${PROFILE_NAME} — 20 of 24 RU free`;
const PRINTED_CAPTION = '19" floor cabinet 24U — 20 of 24 RU free';
const PRINTED_NAME = '19" floor cabinet 24U';
const DRAWING_TITLE = 'Equipment Rack — Front Elevation';
const VIEW_ID = 'equipment-front';

function fixtureView(): DrawingView {
  return {
    id: VIEW_ID,
    viewport: { sheetX: 60, sheetY: 60, widthPt: 600, heightPt: 400 },
    scaleDenominator: 10,
    extentsMm: { x: 0, y: 0, w: 600, h: 1300 },
    polylines: [],
    rects: [],
    hatches: [],
    dimLines: [],
    labels: [{ at: { x: 0, y: 1250 }, text: RAW_CAPTION, anchor: 'start' }],
    symbols: [],
  };
}

function fixtureSheet(): DrawingSheet {
  return {
    sheetNo: 'E-01',
    title: DRAWING_TITLE,
    scaleDenominator: 10,
    views: [fixtureView()],
    titleBlock: {
      projectName: 'Ōtāhuhu Substation', projectCode: 'OT-01', drawingTitle: DRAWING_TITLE,
      docNumber: 'EB-ELEV-0001', revisionLetter: 'A', scaleNotation: '1:10 @ A3',
      sheetIndex: 1, sheetCount: 1, issueDate: '2026-11-20', drawnBy: 'eBatt.ai',
    },
    bom: [{ cells: ['1', '19″ floor cabinet 24U', 'cabinet'] }],
    electrical: [],
    notes: ['Ambient −5 to 40 C'],
    revisions: [],
  };
}

let rendered: Promise<string> | null = null;
/** One render shared by R2–R5. */
function sheetText(): Promise<string> {
  rendered ??= renderText(<DrawingSheetPDF sheets={[fixtureSheet()]} status="S3" /> as never);
  return rendered;
}

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;

describe('DrawingSheetPDF prints WinAnsi text (EBATT-754)', () => {
  it('R1: should emit the caption label as WinAnsi text with the em dash kept', () => {
    expect(PROFILE_NAME).toBe('19″ floor cabinet 24U');
    const el = renderView(fixtureView()).find((e) => e.key === `${VIEW_ID}-l-0`);
    const child = (el?.props as { children: React.ReactElement }).children;
    expect(child.type).toBe(Text);
    expect((child.props as { children: string }).children).toBe(PRINTED_CAPTION);
  });

  it('R2: should print the cabinet caption with a straight inch mark, not "193floor"', async () => {
    const text = await sheetText();
    expect(text).toContain(PRINTED_NAME);
    expect(text).not.toContain('″');
    expect(text).not.toMatch(/19\s*3\s*floor/);
  }, RENDER_TIMEOUT_MS);

  it('R3: should print a macron project name in plain vowels in the title block', async () => {
    expect(await sheetText()).toContain('Otahuhu Substation');
  }, RENDER_TIMEOUT_MS);

  it('R4: should print a bom cell and a note through the same mapping', async () => {
    const text = await sheetText();
    expect(text).toContain('Ambient -5 to 40 C');
    expect(occurrences(text, PRINTED_NAME)).toBeGreaterThanOrEqual(2);
  }, RENDER_TIMEOUT_MS);

  it('R5: should print the drawing title with its em dash unchanged', async () => {
    expect(await sheetText()).toContain(DRAWING_TITLE);
  }, RENDER_TIMEOUT_MS);
});
