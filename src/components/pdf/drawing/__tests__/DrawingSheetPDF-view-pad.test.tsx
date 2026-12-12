/**
 * EBATT-753: the 5 mm view pad, read back from the real PDF. Every view text (dimension figures, view labels,
 * the datum '+') is drawn with its origin inside `sheetZonesPt(sheet).padded`: VIEW_PAD_PT inside the frame
 * line and above the title strip, and one gutter left of the schedules column on a scheduled sheet.
 *
 * Drawn text origins only (pdf.js `getTextContent().items[].transform`, PDF y up, flipped here). Box-level
 * containment of every line, figure, extension line and tick is `sheetViolations`' job
 * (sheet-acceptance.test.ts, RA-751d).
 */
import { describe, it, expect } from 'vitest';
import { renderToBuffer } from '@react-pdf/renderer';
import { getDocumentProxy } from 'unpdf';
import { DrawingSheetPDF } from '../DrawingSheetPDF';
import { composeDrawingSet } from '@/lib/drawings/sheet-composer';
import type { ComposeDrawingSetInput, ElectricalInputs, RoomPlanInputs } from '@/lib/drawings/sheet-composer';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';
import { layoutViewDimensions, type PtRect } from '@/lib/drawings/dimension-layout';
import { A3_HEIGHT_PT } from '@/lib/drawings/sheet-layout';
import { sheetZonesPt } from '@/lib/drawings/__tests__/fixtures/df1-paper-acceptance';
import { revertDf5Set } from '@/lib/drawings/__tests__/fixtures/df5-view-pad-revert';
import { data as optimal } from '@/lib/3d/fixtures/optimal';
import { RENDER_TIMEOUT_MS } from '@/__tests__/reports/pdf-render-harness';

// Copied from DrawingSheetPDF-dimensions.test.tsx:28-49 (a test module is never imported).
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
// Copied from sheet-acceptance.test.ts:33-43: the §8.A probe room, 8 × 5 m with a vent on each wall.
const PROBE_ROOM: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [{ rackId: 'R1', role: 'battery', xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: [
    { id: 'p-s', wall: 'south', offsetM: 4, type: 'outlet' },
    { id: 'p-w', wall: 'west', offsetM: 2.5, type: 'inlet' },
    { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'p-e', wall: 'east', offsetM: 2.5, type: 'outlet' },
  ],
};

/** Origin tolerance (pt), as the title-block test in DrawingSheetPDF-dimensions.test.tsx. */
const ORIGIN_TOL_PT = 0.5;

/** One pdf.js text item: string and origin in sheet pt (y down). */
interface Item { str: string; x: number; y: number }

async function textItems(sheet: DrawingSheet): Promise<Item[]> {
  const buf = await renderToBuffer(<DrawingSheetPDF sheets={[sheet]} status="S3" /> as never);
  const page = await (await getDocumentProxy(new Uint8Array(buf))).getPage(1);
  const { items } = await page.getTextContent();
  return items.flatMap((it) => ('str' in it && it.str.trim() !== ''
    ? [{ str: it.str, x: it.transform[4], y: A3_HEIGHT_PT - it.transform[5] }]
    : []));
}

const within = (it: Item, r: PtRect, tol: number): boolean =>
  it.x >= r.x - tol && it.x <= r.x + r.w + tol && it.y >= r.y - tol && it.y <= r.y + r.h + tol;

/** The view texts of `original`, drawn on a copy with no schedule rows so no row can share a view string. */
async function viewHits(original: DrawingSheet): Promise<Item[]> {
  const bare: DrawingSheet = { ...original, bom: [], electrical: [], notes: [], revisions: [] };
  const viewStrings = new Set<string>([
    ...original.views.flatMap((v) => layoutViewDimensions(v).map((pd) => pd.text)),
    ...original.views.flatMap((v) => v.labels.map((l) => l.text)),
    ...(original.views.some((v) => v.symbols.some((s) => s.kind === 'datum')) ? ['+'] : []),
  ]);
  return (await textItems(bare)).filter((it) => viewStrings.has(it.str.trim()));
}

const set = composeDrawingSet(baseInput);
const probe = composeDrawingSet({ ...baseInput, room: PROBE_ROOM });
const padded: [string, DrawingSheet][] = [
  ['S-01', set.floor[0]],
  ['E-01', set.elevation[0]],
  ['E-02', set.elevation[1]],
  ['probe-room S-01', probe.floor[0]],
];

describe('DrawingSheetPDF view pad (EBATT-753)', () => {
  it.each(padded)('should draw every view text on %s inside the 5 mm view pad', async (name, original) => {
    const zone = sheetZonesPt(original).padded;
    const hits = await viewHits(original);
    expect(hits.length).toBeGreaterThan(0);
    for (const it of hits) {
      expect(within(it, zone, ORIGIN_TOL_PT), `${name} "${it.str}" at (${it.x.toFixed(2)}, ${it.y.toFixed(2)})`).toBe(true);
    }
  }, RENDER_TIMEOUT_MS);

  it('should find a view text inside the pad on S-01 under the pre-EBATT-753 placement (negative control)', async () => {
    // Pre-pad, S-01's tier-2 vertical figure is drawn at x ≈ 33.35 pt, left of the padded edge at 42.52 pt.
    const prePad = revertDf5Set(set).floor[0];
    const zone = sheetZonesPt(prePad).padded;
    const hits = await viewHits(prePad);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((it) => !within(it, zone, ORIGIN_TOL_PT))).toBe(true);
  }, RENDER_TIMEOUT_MS);
});
