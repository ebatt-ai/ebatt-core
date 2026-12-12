/**
 * EBATT-759 (DL-8) Sprint 2, cases 5–8: schedule cells are sized by their span's share of the table's columns, sheet
 * text never hyphenates, and S-01's table prints its own title.
 *
 * Case 5 reads the exported `Table`'s element tree (the `renderView` precedent); case 8 walks `TitleBlock`'s.
 * Cases 6–7 render through `renderToBuffer` and read the text back with unpdf (the rendered-artefact proof, OD-C);
 * a hyphen break survives extraction as "oth- ers" because the harness normalises only whitespace.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { Text } from '@react-pdf/renderer';
import { DrawingSheetPDF, Table } from '../DrawingSheetPDF';
import { SheetText } from '../SheetText';
import { TitleBlock } from '../TitleBlock';
import { buildBomRows, type ElectricalInputs } from '@/lib/drawings/bom-rows';
import { composeDrawingSet } from '@/lib/drawings/sheet-composer';
import type { DrawingSheet, SheetTableRow, TitleBlock as TitleBlockModel } from '@/lib/drawings/sheet-model';
import { requestSchema } from '@/app/api/v1/projects/[id]/drawings/_shared';
import { data } from '@/lib/3d/fixtures/optimal';
import { renderText, RENDER_TIMEOUT_MS } from '@/__tests__/reports/pdf-render-harness';

// Same shape as bom-rows.test.ts's `electrical` fixture, copied (never import a test module).
const electrical: ElectricalInputs = {
  systemVoltageV: 48, cellsInSeries: 24, designMargin: 1.1, agingFactor: 1.25, temperatureCorrection: 1.0,
  model: 'ST-1255', manufacturer: 'EnerSys', chemistry: 'VRLA', blockVoltageV: 12, cellCount: 6, capacityAh: 55,
  weightKg: 38, seriesGroups: 4, parallelGroups: 1, quantity: 4,
};

/** distribution-drawings.test.ts's `cabinetBody`, copied inline (never import a test module). */
const cabinetBody = (): ReturnType<typeof requestSchema.parse> => requestSchema.parse({
  systemData: data,
  room: { roomLengthM: 4, roomWidthM: 3,
    cabinets: [{ rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }], ports: [] },
  electrical: {},
  issueDate: '2026-10-07',
});

const FLOOR_LOADING_LABEL = 'indicative — structural verification by others';
/** The three words react-pdf's default hyphenation could split in the floor-loading label. */
const HYPHEN_BREAKS = [/oth-\s?ers/, /verifi-\s?cation/, /struc-\s?tural/];

const titleBlock = (): TitleBlockModel => ({
  projectName: 'EBATT-759', projectCode: null, drawingTitle: 'Schedules',
  docNumber: 'EB-FLOOR-0001', revisionLetter: 'A', scaleNotation: 'NTS',
  sheetIndex: 1, sheetCount: 1, issueDate: '2026-11-21', drawnBy: 'eBatt.ai',
});

/** One sheet whose `electrical` table is the live floor-loading text in two columns of 115 pt (230 pt / 2). */
function twoColumnSheet(): DrawingSheet {
  return {
    sheetNo: 'S-02', title: 'Schedules', scaleDenominator: 50, views: [], titleBlock: titleBlock(),
    electrical: [{ cells: ['Characteristic', 'Value'] }, { cells: [FLOOR_LOADING_LABEL, '633 kg/m²'] }],
    notes: [], revisions: [],
  };
}

type AnyElement = React.ReactElement<{ children?: React.ReactNode; style?: unknown }>;
const childrenOf = (el: AnyElement): AnyElement[] =>
  React.Children.toArray(el.props.children).filter(React.isValidElement) as AnyElement[];
/** Every element in a tree, depth-first, without calling any component. */
const walk = (el: AnyElement): AnyElement[] => [el, ...childrenOf(el).flatMap(walk)];
/** The `width` in a cell's style array (`[styles.cell, { width }]`). */
const widthOf = (cell: AnyElement): unknown =>
  ([] as Array<{ width?: unknown }>).concat(cell.props.style as never).find((s) => s && 'width' in s)?.width;

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;

let twoColumnRender: Promise<string> | null = null;
const twoColumnText = (): Promise<string> =>
  (twoColumnRender ??= renderText(<DrawingSheetPDF sheets={[twoColumnSheet()]} status="S0" /> as never));

let floorRender: Promise<string> | null = null;
/** The FLOOR group the composer returns for the cabinet input, rendered as one document. */
const floorText = (): Promise<string> => (floorRender ??= renderText(
  <DrawingSheetPDF
    sheets={composeDrawingSet({ ...cabinetBody(), projectName: 'EBATT-759', projectCode: null, revisions: [] }).floor}
    status="S0"
  /> as never,
));

describe('DrawingSheetPDF schedules (EBATT-759)', () => {
  it('case 5: should size each BOM cell by its span, with every cell a SheetText', () => {
    const rows = buildBomRows(data, electrical);
    const table = Table({ title: 'Bill of Materials', rows });
    expect(table).not.toBeNull();
    const rowViews = childrenOf(table as AnyElement).slice(1);
    expect(rowViews).toHaveLength(rows.length);
    const widths = rowViews.map((v) => childrenOf(v).map(widthOf));
    for (const cells of rowViews.map(childrenOf)) for (const c of cells) expect(c.type).toBe(SheetText);
    const at = (first: string): unknown[] => widths[rows.findIndex((r) => r.cells[0] === first)];
    expect(at('Item')).toEqual(['20%', '20%', '20%', '20%', '20%']);
    expect(at('Per-cabinet payload')).toEqual(['20%', '60%', '20%']);
    expect(at(FLOOR_LOADING_LABEL)).toEqual(['80%', '20%']);
  });

  it('case 5b: should render nothing for an empty table and give a header-less 3-cell table three equal columns', () => {
    expect(Table({ title: 'Bill of Materials', rows: [] })).toBeNull();
    const rows: SheetTableRow[] = [{ cells: ['1', 'cabinet', 'x'] }];
    const [row] = childrenOf(Table({ title: 'Bill of Materials', rows }) as AnyElement).slice(1);
    expect(childrenOf(row).map(widthOf).map((w) => parseFloat(String(w)))).toEqual(
      [100 / 3, 100 / 3, 100 / 3].map((x) => expect.closeTo(x, 9)),
    );
  });

  it('case 6: should print the floor-loading text in a 115 pt column without a hyphen break', async () => {
    const text = await twoColumnText();
    expect(text).toContain('by others');
    for (const re of HYPHEN_BREAKS) expect(text).not.toMatch(re);
  }, RENDER_TIMEOUT_MS);

  it('case 7: should title S-01 "Equipment schedule" and print S-02 floor loading unbroken', async () => {
    const text = await floorText();
    expect(occurrences(text, 'EQUIPMENT SCHEDULE')).toBe(1);
    expect(occurrences(text, 'BILL OF MATERIALS')).toBe(1);
    expect(text).toContain(FLOOR_LOADING_LABEL);
    for (const re of HYPHEN_BREAKS) expect(text).not.toMatch(re);
  }, RENDER_TIMEOUT_MS);

  it('case 8: should print every title-block string through SheetText and none through react-pdf Text', () => {
    const tree = walk(TitleBlock({ block: titleBlock(), statusCode: 'S0' }) as AnyElement);
    expect(tree.filter((e) => e.type === SheetText)).toHaveLength(18);
    expect(tree.filter((e) => e.type === Text)).toHaveLength(0);
  });
});
