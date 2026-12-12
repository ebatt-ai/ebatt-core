// @vitest-environment jsdom
/**
 * useGenerateDrawings — EBATT-599 Sprint 5. Pins the compose-body contract for
 * the optional `equipment` field: it reaches the prepare body and the save
 * `composeInput` as the SAME JSON string (inputsHash contract), and is omitted —
 * never null — when absent (§4.6). The PDF render and DrawingSheetPDF are mocked;
 * only the hook's request assembly is under test.
 *
 * EBATT-BUGFIX-1699: DrawingSheetPDF is loaded with `import()` inside `generate`,
 * so the react-pdf stack stays out of /design-studio's eager bundle. The hoisted
 * `vi.mock`s below also cover those dynamic imports; `pdfSpy` records the
 * elements handed to `pdf()` so the render and the retry can be pinned to the
 * loaded component.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { DrawingSheetPDFProps } from '@/components/pdf/drawing/DrawingSheetPDF';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';

// ----- Module mocks (must be declared before the hook import) -------------

// A plain vi.fn behind a wrapper: `vi.restoreAllMocks()` in afterEach must not
// strip the toBlob implementation the hook depends on.
const pdfSpy = vi.hoisted(() => vi.fn());
vi.mock('@react-pdf/renderer', () => ({
  pdf: (element: unknown) => {
    pdfSpy(element);
    return {
      toBlob: async () => new Blob(['%PDF'], { type: 'application/pdf' }),
    };
  },
}));
vi.mock('@/components/pdf/drawing/DrawingSheetPDF', () => ({
  DrawingSheetPDF: () => null,
}));

import {
  useGenerateDrawings,
  type GenerateDrawingsInput,
} from '@/hooks/useGenerateDrawings';
import type {
  EquipmentDrawingInputs,
  RackDrawingInputs,
} from '@/lib/drawings/sheet-composer';

// ----- Fixtures -----------------------------------------------------------

// Local copy of the WALL fixture literal (project-equipment-rack.test.ts) —
// copied, NOT imported: importing another test module would execute its suites here.
const WALL: EquipmentDrawingInputs = {
  profileName: 'wall-12u-600', widthMm: 600, heightMm: 583.4, plinthMm: 1300, wallMounted: true,
  usableRu: 12, freeRu: 10, reviewStatus: 'unreviewed',
  slots: [
    { startRu: 12, ruHeight: 1, componentType: 'dc_distribution', label: '1U MCB distribution',
      modelNumber: 'D00001.022', reviewStatus: 'unreviewed' },
    { startRu: 11, ruHeight: 1, componentType: 'subrack', label: 'Flatpack S shelf',
      modelNumber: 'C10032.010', moduleSlots: 6, modulesFitted: 5, reviewStatus: 'unreviewed' },
  ],
};

// Local copy of the DrawingsPanel test's RACK_FIXTURE literal.
const RACK: RackDrawingInputs = {
  frameName: 'RK-3T',
  frameWidthMm: 1900,
  frameHeightMm: 1600,
  frameDepthMm: 600,
  tierCount: 3,
  tierSpacingMm: 350,
  tierDeckElevationsMm: [100, 450, 800],
  tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4],
  unitsAlongLength: 8,
  batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2,
  seismicRating: 'UBC Zone 4',
  frameWeightKg: 85,
  floorLoadingKgM2: 640,
  reviewStatus: 'unreviewed',
};

// The hook forwards these opaquely to the server, so typed stubs suffice.
const BASE: GenerateDrawingsInput = {
  projectId: 'proj-1',
  systemData: {} as GenerateDrawingsInput['systemData'],
  room: {} as GenerateDrawingsInput['room'],
  electrical: {} as GenerateDrawingsInput['electrical'],
  issueDate: '2026-06-13',
};

const DOC_TYPES = ['FLOOR', 'ELEVATION_2D', 'FLOOR3D'] as const;

const PREPARE_RESULT = {
  sheetsByType: { FLOOR: [], ELEVATION_2D: [], FLOOR3D: [] },
  docNumbers: { FLOOR: 'DR-001', ELEVATION_2D: 'DR-002', FLOOR3D: 'DR-003' },
  inputsHash: 'h',
  status: 'S0',
};

const SAVE_RESULT = {
  drawings: DOC_TYPES.map((docType, i) => ({
    docType,
    docRegisterId: `d${i + 1}`,
    docNumber: `DR-00${i + 1}`,
    revisionLetter: 'A',
    numberMismatch: false,
  })),
};

/** URL-routed fetch stub; a fresh Response per call (a body reads only once). */
function stubFetch(): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const result = String(url).endsWith('/drawings/prepare') ? PREPARE_RESULT : SAVE_RESULT;
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  });
}

async function runGenerate(input: GenerateDrawingsInput): Promise<{
  prepBodyRaw: string;
  composeInputRaw: string;
}> {
  const fetchSpy = stubFetch();
  const { result } = renderHook(() => useGenerateDrawings());
  await act(async () => {
    await result.current.generate(input);
  });
  expect(fetchSpy).toHaveBeenCalledTimes(2);
  const prepBodyRaw = (fetchSpy.mock.calls[0][1] as RequestInit).body as string;
  const saveFd = (fetchSpy.mock.calls[1][1] as RequestInit).body as FormData;
  const composeInput = saveFd.get('composeInput');
  expect(typeof composeInput).toBe('string');
  return { prepBodyRaw, composeInputRaw: composeInput as string };
}

beforeEach(() => {
  pdfSpy.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useGenerateDrawings — EBATT-599 Sprint 5 equipment field', () => {
  it('sends equipment in the prepare body and the identical save composeInput string', async () => {
    const { prepBodyRaw, composeInputRaw } = await runGenerate({ ...BASE, equipment: WALL });

    expect(JSON.parse(prepBodyRaw).equipment).toEqual(WALL);
    expect(composeInputRaw).toBe(prepBodyRaw);
  });

  it('omits the equipment key from both bodies when absent (omit-never-null, §4.6)', async () => {
    const { prepBodyRaw, composeInputRaw } = await runGenerate(BASE);

    expect('equipment' in JSON.parse(prepBodyRaw)).toBe(false);
    expect('equipment' in JSON.parse(composeInputRaw)).toBe(false);
  });

  it('keeps the rack spread independent of equipment', async () => {
    const { prepBodyRaw } = await runGenerate({ ...BASE, rack: RACK });

    const prepBody = JSON.parse(prepBodyRaw);
    expect(prepBody.rack).toEqual(RACK);
    expect('equipment' in prepBody).toBe(false);
  });
});

// ----- EBATT-BUGFIX-1699: lazy DrawingSheetPDF ----------------------------

const HOOK_SOURCE = resolve(__dirname, '../useGenerateDrawings.ts');

/** Minimal sheet: the hook only reads/writes `titleBlock.docNumber`; the
 *  renderer is mocked, so the rest of the DrawingSheet shape is never read. */
function sheet(docNumber: string): DrawingSheet {
  return { titleBlock: { docNumber } } as unknown as DrawingSheet;
}

function prepareWithSheets(): Omit<typeof PREPARE_RESULT, 'sheetsByType'> & {
  sheetsByType: Record<(typeof DOC_TYPES)[number], DrawingSheet[]>;
} {
  return {
    ...PREPARE_RESULT,
    sheetsByType: {
      FLOOR: [sheet('DR-001')],
      ELEVATION_2D: [sheet('DR-002')],
      FLOOR3D: [sheet('DR-003')],
    },
  };
}

type PdfElement = ReactElement<DrawingSheetPDFProps>;

function pdfElements(): PdfElement[] {
  return pdfSpy.mock.calls.map((c) => c[0] as PdfElement);
}

describe('useGenerateDrawings — EBATT-BUGFIX-1699 lazy DrawingSheetPDF', () => {
  it('should not statically import DrawingSheetPDF (only import type is allowed)', () => {
    const src = readFileSync(HOOK_SOURCE, 'utf8');
    const staticImports = src
      .split('\n')
      .filter(
        (l) =>
          /^\s*import\s/.test(l) &&
          /DrawingSheetPDF/.test(l) &&
          !/^\s*import\s+type\s/.test(l),
      );
    expect(staticImports).toEqual([]);
    // Pins the dynamic edge so this test cannot pass by deleting the feature.
    expect(src).toContain("import('@/components/pdf/drawing/DrawingSheetPDF')");
  });

  it('should render all three doc types with the dynamically loaded component', async () => {
    const prepare = prepareWithSheets();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const result = String(url).endsWith('/drawings/prepare') ? prepare : SAVE_RESULT;
      return new Response(JSON.stringify({ success: true, result }), { status: 200 });
    });
    const { DrawingSheetPDF } = await import('@/components/pdf/drawing/DrawingSheetPDF');
    const { result } = renderHook(() => useGenerateDrawings());
    await act(async () => {
      await result.current.generate(BASE);
    });

    const elements = pdfElements();
    expect(elements).toHaveLength(3);
    elements.forEach((el, i) => {
      expect(el.type).toBe(DrawingSheetPDF);
      expect(el.props.status).toBe('S0');
      expect(el.props.sheets).toEqual(prepare.sheetsByType[DOC_TYPES[i]]);
    });
    const saveFd = (fetchSpy.mock.calls[1][1] as RequestInit).body as FormData;
    for (const t of DOC_TYPES) {
      expect(saveFd.get(`pdf_${t}`)).toBeInstanceOf(Blob);
    }
  });

  it('should render and post only the doc types prepare numbered (EBATT-758 spec case 1)', async () => {
    const prepare = {
      ...prepareWithSheets(),
      docNumbers: { FLOOR: 'DR-001', ELEVATION_2D: 'DR-002' },
      sheetsByType: { FLOOR: [sheet('DR-001')], ELEVATION_2D: [sheet('DR-002')], FLOOR3D: [] },
    };
    const twoSaved = { drawings: SAVE_RESULT.drawings.slice(0, 2) };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const result = String(url).endsWith('/drawings/prepare') ? prepare : twoSaved;
      return new Response(JSON.stringify({ success: true, result }), { status: 200 });
    });
    const { result } = renderHook(() => useGenerateDrawings());
    let saved: Awaited<ReturnType<typeof result.current.generate>> = [];
    await act(async () => {
      saved = await result.current.generate(BASE);
    });

    expect(pdfSpy).toHaveBeenCalledTimes(2);
    expect(pdfElements().map((el) => el.props.sheets)).toEqual([
      prepare.sheetsByType.FLOOR,
      prepare.sheetsByType.ELEVATION_2D,
    ]);
    const saveFd = (fetchSpy.mock.calls[1][1] as RequestInit).body as FormData;
    expect(saveFd.get('pdf_FLOOR')).toBeInstanceOf(Blob);
    expect(saveFd.get('pdf_ELEVATION_2D')).toBeInstanceOf(Blob);
    expect(saveFd.has('pdf_FLOOR3D')).toBe(false);
    expect(Object.keys(JSON.parse(String(saveFd.get('expectedDocNumbers'))))).toEqual(['FLOOR', 'ELEVATION_2D']);
    expect(saved.map((d) => d.docType)).toEqual(['FLOOR', 'ELEVATION_2D']);
  });

  it('should re-render the mismatched doc with the loaded component on retry', async () => {
    const prepare = prepareWithSheets();
    const mismatched = {
      drawings: SAVE_RESULT.drawings.map((d) =>
        d.docType === 'FLOOR' ? { ...d, numberMismatch: true, docNumber: 'AUTH-001' } : d,
      ),
    };
    const retried = {
      drawings: [{ ...SAVE_RESULT.drawings[0], docRegisterId: 'd9', docNumber: 'AUTH-001', revisionLetter: 'B' }],
    };
    const responses = [prepare, mismatched, retried];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const result = responses.shift();
      return new Response(JSON.stringify({ success: true, result }), { status: 200 });
    });
    const { DrawingSheetPDF } = await import('@/components/pdf/drawing/DrawingSheetPDF');
    const { result } = renderHook(() => useGenerateDrawings());
    let saved: Awaited<ReturnType<typeof result.current.generate>> = [];
    await act(async () => {
      saved = await result.current.generate(BASE);
    });

    const elements = pdfElements();
    expect(elements).toHaveLength(4);
    expect(elements[3].type).toBe(DrawingSheetPDF);
    expect(elements[3].props.sheets[0].titleBlock.docNumber).toBe('AUTH-001');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const retryFd = (fetchSpy.mock.calls[2][1] as RequestInit).body as FormData;
    expect(retryFd.get('isProUpgrade')).toBe('true');
    expect(retryFd.get('pdf_FLOOR')).toBeInstanceOf(Blob);
    expect(saved[0]).toEqual(retried.drawings[0]);
  });
});
