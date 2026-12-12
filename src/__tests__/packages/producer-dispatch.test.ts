/**
 * Unit tests for producer-dispatch (EBATT-226 Sprint 1).
 * Verifies routing, throw-on-unknown, and prop pass-through (pro + sourceState).
 *
 * `@react-pdf/renderer`'s `pdf()` is mocked so tests don't actually render PDFs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DocType } from '@/lib/doc-register/types';

const toBlobMock = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])]));
const pdfMock = vi.fn((_element: unknown) => ({ toBlob: toBlobMock }));

vi.mock('@react-pdf/renderer', () => ({
  pdf: (element: unknown) => pdfMock(element),
  Document: () => null,
  Page: () => null,
  Text: () => null,
  View: () => null,
  StyleSheet: { create: (s: unknown) => s },
  Font: { register: () => undefined },
  Image: () => null,
  PDFDownloadLink: () => null,
  Svg: () => null,
  Line: () => null,
  G: () => null,
}));

import { producePDFForDocType, SUPPORTED_DOC_TYPES } from '@/lib/packages/producer-dispatch';
import type {
  ComposeDrawingSetInput,
  ElectricalInputs,
  RoomPlanInputs,
} from '@/lib/drawings/sheet-composer';
import { data as optimal } from '@/lib/3d/fixtures/optimal';

const baseInput = {
  pro: false,
  project: { name: 'Demo', code: 'DEMO', id: 'p1' },
  user: { name: 'A', email: 'a@example.com' },
};

// Compose-input fixture replicated from
// src/lib/drawings/__tests__/sheet-composer.test.ts:40 — composeDrawingSet runs
// for real here (only @react-pdf/renderer's pdf() is mocked), so the drawing
// producers need a complete systemData/room/electrical payload.
const composeRoom: RoomPlanInputs = {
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

const composeElectrical: ElectricalInputs = {
  systemVoltageV: 48,
  cellsInSeries: 24,
  designMargin: 1.1,
  agingFactor: 1.25,
  temperatureCorrection: 1.0,
  model: 'ST-1255',
  manufacturer: 'Acme',
  chemistry: 'VRLA',
  blockVoltageV: 12,
  cellCount: 6,
  capacityAh: 55,
  weightKg: 17.5,
  seriesGroups: 4,
  parallelGroups: 1,
  quantity: 4,
};

const composeInput: ComposeDrawingSetInput = {
  systemData: optimal,
  room: composeRoom,
  electrical: composeElectrical,
  issueDate: '2026-06-13',
  projectName: 'Optimal',
  projectCode: 'EB-001',
  revisions: [{ letter: 'A', date: '2026-06-13', description: 'Issued for review', by: 'EB' }],
};

type RenderedElement = { type: { name?: string }; props: Record<string, unknown> };

function lastElement(): RenderedElement {
  expect(pdfMock).toHaveBeenCalled();
  const args = pdfMock.mock.calls[pdfMock.mock.calls.length - 1];
  return args[0] as RenderedElement;
}

beforeEach(() => {
  pdfMock.mockClear();
  toBlobMock.mockClear();
});

describe('producePDFForDocType', () => {
  it('routes IEEE485 → IEEE485PDFReport', async () => {
    await producePDFForDocType({ ...baseInput, docType: 'IEEE485', sourceState: {} });
    expect(pdfMock).toHaveBeenCalledTimes(1);
    expect(lastElement().type.name).toBe('BatteryReport');
  });

  it('routes H2VENT → HydrogenVentingPDFReport', async () => {
    await producePDFForDocType({ ...baseInput, docType: 'H2VENT', sourceState: {} });
    expect(pdfMock).toHaveBeenCalledTimes(1);
    expect(lastElement().type.name).toBe('HydrogenReport');
  });

  it('throws for an unknown docType', async () => {
    await expect(
      producePDFForDocType({
        ...baseInput,
        docType: 'CHAT_TRANSCRIPT' as DocType,
        sourceState: {},
      }),
    ).rejects.toThrow('No producer for docType CHAT_TRANSCRIPT');
  });

  it('passes pro=true through to the producer', async () => {
    await producePDFForDocType({
      ...baseInput,
      docType: 'IEEE485',
      sourceState: {},
      pro: true,
    });
    expect(lastElement().props.pro).toBe(true);
  });

  it('passes pro=false through to the producer', async () => {
    await producePDFForDocType({
      ...baseInput,
      docType: 'IEEE485',
      sourceState: {},
      pro: false,
    });
    expect(lastElement().props.pro).toBe(false);
  });

  it('spreads sourceState into the rendered template', async () => {
    const sourceState = { reportId: 'R-42' };
    await producePDFForDocType({
      ...baseInput,
      docType: 'IEEE485',
      sourceState,
    });
    expect(lastElement().props.reportId).toBe('R-42');
  });
});

describe('drawing producers (EBATT-254 Sprint 2 — P06/P07 engine swap)', () => {
  // (docType, compose group, expected sheet count) per ComposedDrawingSet
  // (sheet-composer.ts:65-69): floor=2, elevation=2, floor3d=0 (EBATT-758: no 3D-01 sheet without a snapshot;
  // the upgrade modal skips such a draft, `skipsProRender`).
  const cases: Array<[DocType, number]> = [
    ['FLOOR', 2],
    ['ELEVATION_2D', 2],
    ['FLOOR3D', 0],
  ];

  for (const [docType, sheetCount] of cases) {
    it(`${docType} (pro) → DrawingSheetPDF at S3 with ${sheetCount} sheet(s)`, async () => {
      await producePDFForDocType({
        ...baseInput,
        docType,
        sourceState: composeInput,
        pro: true,
      });
      const el = lastElement();
      expect(el.type.name).toBe('DrawingSheetPDF');
      expect(el.props.status).toBe('S3');
      expect(Array.isArray(el.props.sheets)).toBe(true);
      expect((el.props.sheets as unknown[]).length).toBe(sheetCount);
    });
  }

  it('FLOOR (not pro) → DrawingSheetPDF watermarked at S0', async () => {
    await producePDFForDocType({
      ...baseInput,
      docType: 'FLOOR',
      sourceState: composeInput,
      pro: false,
    });
    const el = lastElement();
    expect(el.type.name).toBe('DrawingSheetPDF');
    expect(el.props.status).toBe('S0');
  });

  it('FLOOR with a legacy ProjectContext sourceState → falls back to the legacy stub, no throw', async () => {
    await expect(
      producePDFForDocType({
        ...baseInput,
        docType: 'FLOOR',
        // legacy shape (source-state-resolver.ts:92): no systemData/room/electrical
        sourceState: { roomDimensions: {}, cabinetPlacements: [] },
      }),
    ).resolves.toBeInstanceOf(Uint8Array);
    const el = lastElement();
    expect(el.type.name).not.toBe('DrawingSheetPDF');
    expect(el.type.name).toBe('FloorPlanPDF');
  });

  it('SUPPORTED_DOC_TYPES still lists the drawing DocTypes (unchanged routing surface)', () => {
    expect(SUPPORTED_DOC_TYPES).toContain('FLOOR');
    expect(SUPPORTED_DOC_TYPES).toContain('ELEVATION_2D');
    expect(SUPPORTED_DOC_TYPES).toContain('FLOOR3D');
    // The swap repoints existing entries — it does not add or remove any.
    // (18 = 17 base + DCSC_REPORT registered in EBATT-330 Sprint 3.)
    expect(SUPPORTED_DOC_TYPES.length).toBe(18);
  });
});
