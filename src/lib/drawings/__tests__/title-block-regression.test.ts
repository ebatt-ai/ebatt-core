// EBATT-808 Sprint 5 (A1, the as-built): the rendered title-block containment across the whole drawing-regression
// set. Each composed A3 sheet is rendered with the real `renderToBuffer` and its text read back with unpdf's pdf.js
// (the proof `DrawingSheetPDF-dimensions.test.tsx` makes for S-01/E-01, extended to every sheet of the nine
// fixtures and both continuation sheets). The numbered cases are §2.2 of docs/plans/EBATT-808-implementation-plan.md.
// A *.test.ts module is never imported; the cabinet/rack/equipment/probe-room inputs are copied from
// dimension-figure-2-5mm-regression.test.ts and sheet-acceptance.test.ts, the named fixtures are imported.
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { getDocumentProxy } from 'unpdf';
import { DrawingSheetPDF } from '@/components/pdf/drawing/DrawingSheetPDF';
import { composeDrawingSet } from '@/lib/drawings/sheet-composer';
import type {
  ComposeDrawingSetInput, ElectricalInputs, EquipmentDrawingInputs, RackDrawingInputs, RoomPlanInputs,
} from '@/lib/drawings/sheet-composer';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';
import type { PtRect } from '@/lib/drawings/dimension-layout';
import {
  A3_HEIGHT_PT, FRAME_INSET_PT, SCHEDULE_COLUMN_LEFT_PT, TITLE_BLOCK_TOP_PT,
} from '@/lib/drawings/sheet-layout';
import { sheetZonesPt } from '@/lib/drawings/__tests__/fixtures/df1-paper-acceptance';
import { LIVE_ROOM } from '@/lib/drawings/__tests__/fixtures/dl4-live-room';
import { PRJ_27569B_6X6_ROOM } from '@/lib/drawings/__tests__/fixtures/prj-27569b-6x6-room';
import { PRJ_27569B_SET4_ROOM } from '@/lib/drawings/__tests__/fixtures/prj-27569b-set4-room';
import { SET4_RACK } from '@/lib/drawings/__tests__/fixtures/e807-set4-rack';
import { TWO_STRING_TWO_BUS } from '@/lib/distribution/fixtures/two-string-two-bus';
import { data as optimal } from '@/lib/3d/fixtures/optimal';
import { DOC_STATUS_LABELS } from '@/lib/doc-register/types';
import { RENDER_TIMEOUT_MS } from '@/__tests__/reports/pdf-render-harness';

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
const electrical: ElectricalInputs = {
  systemVoltageV: 48, cellsInSeries: 24, designMargin: 1.1, agingFactor: 1.25, temperatureCorrection: 1.0,
  model: 'ST-1255', manufacturer: 'Acme', chemistry: 'VRLA', blockVoltageV: 12, cellCount: 6, capacityAh: 55,
  weightKg: 17.5, seriesGroups: 4, parallelGroups: 1, quantity: 4,
};
const baseInput: ComposeDrawingSetInput = {
  systemData: optimal, room, electrical, issueDate: '2026-06-13', projectName: 'Optimal', projectCode: 'EB-001',
  revisions: [{ letter: 'A', date: '2026-06-13', description: 'Issued for review', by: 'EB' }],
};
const rackFixture: RackDrawingInputs = {
  frameName: 'RK-3T', frameWidthMm: 1900, frameHeightMm: 1600, frameDepthMm: 600, tierCount: 3,
  tierSpacingMm: 350, tierDeckElevationsMm: [100, 450, 800], tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4], unitsAlongLength: 8, batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2, seismicRating: 'UBC Zone 4', frameWeightKg: 85, floorLoadingKgM2: 640, reviewStatus: 'unreviewed',
};
const equipmentFixture: EquipmentDrawingInputs = {
  profileName: 'wall-12u-600', widthMm: 600, heightMm: 583.4, plinthMm: 1300, wallMounted: true,
  usableRu: 12, freeRu: 10, reviewStatus: 'unreviewed',
  slots: [
    { startRu: 12, ruHeight: 1, componentType: 'dc_distribution', label: '1U MCB distribution',
      modelNumber: 'D00001.022', reviewStatus: 'unreviewed' },
    { startRu: 11, ruHeight: 1, componentType: 'subrack', label: 'Flatpack S shelf',
      modelNumber: 'C10032.010', moduleSlots: 6, modulesFitted: 5, reviewStatus: 'unreviewed' },
  ],
};
/** The nine §2.3 regression inputs — 37 composed sheets, measured on the built tree. */
const CASES: Readonly<Record<string, ComposeDrawingSetInput>> = {
  cabinet: baseInput,
  rack: { ...baseInput, rack: rackFixture },
  equipment: { ...baseInput, equipment: equipmentFixture },
  'probe-room': { ...baseInput, room: PROBE_ROOM },
  'live-room': { ...baseInput, room: LIVE_ROOM },
  '6x6': { ...baseInput, room: PRJ_27569B_6X6_ROOM },
  'set4-room': { ...baseInput, room: PRJ_27569B_SET4_ROOM },
  'set4-rack': { ...baseInput, equipment: SET4_RACK },
  distribution: { ...baseInput, distribution: TWO_STRING_TWO_BUS },
};
const SETS = Object.fromEntries(
  Object.entries(CASES).map(([name, input]) => [name, composeDrawingSet(input)]),
) as Record<string, ReturnType<typeof composeDrawingSet>>;

interface Item { str: string; x: number; y: number; w: number }
async function textItems(sheet: DrawingSheet): Promise<Item[]> {
  const buf = await renderToBuffer(
    React.createElement(DrawingSheetPDF, { sheets: [sheet], status: 'S3' }) as never,
  );
  const page = await (await getDocumentProxy(new Uint8Array(buf))).getPage(1);
  const { items } = await page.getTextContent();
  return items.flatMap((it) => ('str' in it && it.str.trim() !== ''
    ? [{ str: it.str, x: it.transform[4], y: A3_HEIGHT_PT - it.transform[5], w: it.width }]
    : []));
}
const rendered = new Map<DrawingSheet, Promise<Item[]>>();
const itemsOf = (sheet: DrawingSheet): Promise<Item[]> => {
  if (!rendered.has(sheet)) rendered.set(sheet, textItems(sheet));
  return rendered.get(sheet) as Promise<Item[]>;
};
const within = (it: Item, r: PtRect, tol: number): boolean =>
  it.x >= r.x - tol && it.x <= r.x + r.w + tol && it.y >= r.y - tol && it.y <= r.y + r.h + tol;
const sheetsOf = (set: ReturnType<typeof composeDrawingSet>): DrawingSheet[] =>
  [...set.floor, ...set.elevation, ...set.floor3d];

/** Every block field except the drawing title, lower-cased (the title is matched word by word: a wrapped title is
 *  several pdf.js items). These are the strings the block itself draws. */
function titleBlockStrings(sheet: DrawingSheet): Set<string> {
  const b = sheet.titleBlock;
  const strings = [
    b.projectName, b.projectCode ? `(${b.projectCode})` : '',
    'Project', 'All dimensions in mm unless noted.',
    'Generated design — verify site conditions; structural/seismic by others.',
    'Drawing No.', 'Scale', 'Sheet', 'Issue date', 'Drawn by', 'Status', 'Checked / Sealed', 'PE SEAL',
    `${b.docNumber ?? '—'} Rev ${b.revisionLetter}`, b.scaleNotation, `${b.sheetIndex}/${b.sheetCount}`,
    b.issueDate, b.drawnBy ?? '—', `S3 — ${DOC_STATUS_LABELS.S3}`,
  ];
  return new Set(strings.filter(Boolean).map((s) => s.toLowerCase()));
}
/** The schedule rows the renderer draws: bom/electrical cells and the notes. */
const scheduleStrings = (sheet: DrawingSheet): Set<string> => new Set([
  ...(sheet.bom ?? []).flatMap((r) => r.cells), ...(sheet.electrical ?? []).flatMap((r) => r.cells), ...sheet.notes,
].map((t) => t.trim()).filter(Boolean));
/** A drawn item belongs to the block when its text is a block field, the drawing title, or part of either. */
function isBlockText(sheet: DrawingSheet, it: Item): boolean {
  const t = it.str.trim().toLowerCase();
  const b = sheet.titleBlock;
  return titleBlockStrings(sheet).has(t) || b.drawingTitle.toLowerCase().includes(t)
    || b.projectName.toLowerCase().includes(t);
}

describe('EBATT-808 rendered title block — every regression sheet', () => {
  it('should compose the nine fixtures into the 37 measured sheets', () => {
    // Pin the inventory so a fixture that silently empties cannot make a render case pass vacuously.
    const sheets = Object.entries(SETS).flatMap(([, set]) => sheetsOf(set));
    expect(sheets).toHaveLength(37);
  });

  it.each(Object.entries(CASES))('%s: every block field renders inside the block, no schedule row does', async (name) => {
    for (const sheet of sheetsOf(SETS[name])) {
      const zone = sheetZonesPt(sheet).titleBlock;
      // The block's foot is the frame line on every sheet.
      expect(zone.y + zone.h).toBeCloseTo(A3_HEIGHT_PT - FRAME_INSET_PT, 9);
      const items = await itemsOf(sheet);
      const at = `${name} ${sheet.sheetNo}`;
      for (const wanted of titleBlockStrings(sheet)) {
        const hits = items.filter((it) => it.str.trim().toLowerCase() === wanted);
        expect(hits.length, `${at} "${wanted}" is drawn`).toBeGreaterThan(0);
        // A block string can legitimately recur in the schedule (the two static notes, the issue date), so the
        // claim is that at least one drawn copy is inside the block.
        expect(hits.some((it) => within(it, zone, 0.5)), `${at} "${wanted}" inside the block`).toBe(true);
      }
      const inBlock = items.filter((it) => within(it, zone, 0.5)).map((it) => it.str).join(' ').toLowerCase();
      for (const word of sheet.titleBlock.drawingTitle.split(/\s+/)) {
        expect(inBlock, `${at} drawing title word "${word}"`).toContain(word.toLowerCase());
      }
      const block = titleBlockStrings(sheet);
      const schedule = scheduleStrings(sheet);
      for (const it of items) {
        const text = it.str.trim();
        if (!schedule.has(text) || block.has(text.toLowerCase())) continue;
        expect(within(it, zone, 0.5), `${at} schedule "${it.str}" at (${it.x}, ${it.y})`).toBe(false);
      }
    }
  }, RENDER_TIMEOUT_MS);

  it('should keep the 144 pt seal box unshrunk on every regression sheet', async () => {
    for (const [name, set] of Object.entries(SETS)) {
      for (const sheet of sheetsOf(set)) {
        const items = await itemsOf(sheet);
        const at = `${name} ${sheet.sheetNo}`;
        const seal = items.find((it) => it.str.trim() === 'PE SEAL') as Item;
        const checked = items.find((it) => it.str.trim().toLowerCase() === 'checked / sealed') as Item;
        expect(seal, `${at} PE SEAL`).toBeDefined();
        expect(checked, `${at} CHECKED / SEALED`).toBeDefined();
        // 144 pt box plus its fixed 16 pt margin; a Yoga-shrunk box moves this to 87–89.4 pt.
        expect(seal.y - checked.y, `${at} seal gap`).toBeCloseTo(91.1, 1);
        // The box's foot (its text baseline + 72 pt) stays above the frame line.
        expect(seal.y + 72, `${at} seal foot`).toBeLessThanOrEqual(A3_HEIGHT_PT - FRAME_INSET_PT);
      }
    }
  }, RENDER_TIMEOUT_MS);

  it('should carry the same block and the (continued) marker on both continuation sheets', async () => {
    const cases: Array<[string, string, number, number]> = [['rack', 'S-03', 3, 3], ['distribution', 'S-04', 4, 4]];
    for (const [name, sheetNo, index, count] of cases) {
      const sheet = sheetsOf(SETS[name]).find((s) => s.sheetNo === sheetNo) as DrawingSheet;
      const at = `${name} ${sheetNo}`;
      expect(sheet.title.endsWith(' (continued)'), `${at} title`).toBe(true);
      expect(sheet.views, `${at} views`).toEqual([]);
      expect(sheet.titleBlock.drawingTitle, `${at} block title`).toBe(sheet.title);
      expect(`${sheet.titleBlock.sheetIndex}/${sheet.titleBlock.sheetCount}`, `${at} sheet index`).toBe(`${index}/${count}`);
      const inBlock = (await itemsOf(sheet)).filter((it) => within(it, sheetZonesPt(sheet).titleBlock, 0.5))
        .map((it) => it.str).join(' ');
      expect(inBlock, `${at} block text`).toContain('(continued)');
    }
  }, RENDER_TIMEOUT_MS);

  it('should keep the schedules column clear of the title block on every regression sheet', async () => {
    for (const [name, set] of Object.entries(SETS)) {
      for (const sheet of sheetsOf(set)) {
        const zone = sheetZonesPt(sheet).titleBlock;
        for (const it of await itemsOf(sheet)) {
          if (it.x < SCHEDULE_COLUMN_LEFT_PT - 0.5 || it.y < TITLE_BLOCK_TOP_PT) continue;
          expect(isBlockText(sheet, it), `${name} ${sheet.sheetNo} column item "${it.str}" at (${it.x}, ${it.y})`)
            .toBe(true);
          expect(within(it, zone, 0.5), `${name} ${sheet.sheetNo} "${it.str}" inside the block`).toBe(true);
        }
      }
    }
  }, RENDER_TIMEOUT_MS);
});
