/**
 * Tests for the generateContainerLoadingPlan AI tool (EBATT-054 Sprint 3, re-keyed EBATT-552 Sprint 2).
 * The tool reads the `project_contexts` record via getProjectContext (mocked); the load and layout
 * figures come from the real containerizer / container-layout / logistics-bridge modules.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDeliverableTools } from '../deliverable-tools';
import { collectIdKeys } from '../tool-ownership-registry';
import type { AIEnv } from '../../provider';
import type { ProjectContext } from '@/lib/project-context/types';

// containerizer.ts is `import 'server-only'`; the tool loads it lazily on the success path.
vi.mock('server-only', () => ({}));

vi.mock('@/lib/project-context/queries', () => ({
  getProjectContext: vi.fn(),
}));

import { getProjectContext } from '@/lib/project-context/queries';

const mockGetProjectContext = vi.mocked(getProjectContext);

const mockEnv = {
  ANTHROPIC_API_KEY: 'test-key',
  DB: { prepare: vi.fn() } as unknown as AIEnv['DB'],
  AI_CACHE: {} as AIEnv['AI_CACHE'],
} as AIEnv;

const execOpts = {
  toolCallId: 'call-1',
  messages: [] as never[],
  abortSignal: undefined as unknown as AbortSignal,
};

const NOT_READY = 'This project has no selected battery with a quantity, dimensions and weight.';

function makeSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    batteryId: 'b-1',
    model: 'PowerSafe 2V',
    manufacturer: 'EnerSys',
    chemistry: 'VRLA',
    blockVoltageV: 2,
    cellCount: 1,
    capacityAh: 400,
    dimensionsMm: { lengthMm: 210, widthMm: 175, heightMm: 330 },
    weightKg: 30,
    capturedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeProject(battery: Record<string, unknown> = {}): ProjectContext {
  return {
    id: 'p-1',
    userId: 'user-1',
    selectedBattery: {
      batteryId: 'b-1',
      userBatteryId: null,
      quantity: 54,
      seriesGroups: null,
      parallelGroups: null,
      snapshot: makeSnapshot(),
      ...battery,
    },
  } as unknown as ProjectContext;
}

type Input = { projectId: string; palletType: 'EUR' | 'US'; containerType?: '20ft' | '40ft' | '40ft_hc' };

async function execTool(
  input: Partial<Input> = {},
  userId = 'user-1',
): Promise<Record<string, unknown>> {
  const tools = createDeliverableTools(mockEnv, userId);
  const result = await tools.generateContainerLoadingPlan.execute!(
    { projectId: 'p-1', palletType: 'EUR', ...input },
    execOpts,
  );
  return result as Record<string, unknown>;
}

describe('generateContainerLoadingPlan (project_contexts, EBATT-552)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return the project-not-found value when the project is unknown or not owned', async () => {
    mockGetProjectContext.mockResolvedValue(null);
    expect(await execTool()).toEqual({ error: 'Project not found', projectId: 'p-1' });
  });

  it('should return the auth-required shape without reading D1 when userId is empty', async () => {
    const result = await execTool({}, '');
    expect(result.authRequired).toBe(true);
    expect(result.blockedAction).toBe('generate a container loading plan');
    expect(mockGetProjectContext).not.toHaveBeenCalled();
  });

  it('should bind the caller when reading the project', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    await execTool();
    expect(mockGetProjectContext).toHaveBeenCalledWith(mockEnv.DB, 'p-1', 'user-1');
  });

  it('should point the user at battery search when no battery is selected', async () => {
    mockGetProjectContext.mockResolvedValue(
      makeProject({ batteryId: null, quantity: null, snapshot: undefined }),
    );
    const result = await execTool();
    expect(result.projectId).toBe('p-1');
    expect(String(result.error)).toContain(NOT_READY);
    expect(String(result.error)).toContain('battery search');
  });

  it.each([
    ['the snapshot weight is null', { snapshot: makeSnapshot({ weightKg: null }) }],
    ['the quantity is null', { quantity: null }],
  ])('should return the readiness error when %s', async (_label, battery) => {
    mockGetProjectContext.mockResolvedValue(makeProject(battery));
    const result = await execTool();
    expect(result).toEqual({ projectId: 'p-1', error: expect.stringContaining(NOT_READY) });
  });

  it.each([
    ['a dimension is zero', { dimensionsMm: { lengthMm: 210, widthMm: 0, heightMm: 330 } }],
    ['a dimension is negative', { dimensionsMm: { lengthMm: -210, widthMm: 175, heightMm: 330 } }],
    ['the weight is zero', { weightKg: 0 }],
  ])('should return the readiness error instead of NaN figures when %s', async (_label, snap) => {
    mockGetProjectContext.mockResolvedValue(makeProject({ snapshot: makeSnapshot(snap) }));
    const result = await execTool();
    expect(result).toEqual({ projectId: 'p-1', error: expect.stringContaining(NOT_READY) });
    expect(JSON.stringify(result)).not.toContain('NaN');
  });

  it('should name the chemistry when it has no shipping classification', async () => {
    mockGetProjectContext.mockResolvedValue(
      makeProject({ snapshot: makeSnapshot({ chemistry: 'unobtainium' }) }),
    );
    const result = await execTool();
    expect(result.projectId).toBe('p-1');
    expect(String(result.error)).toContain('unobtainium');
  });

  it('should compute the plan from the selected battery on EUR pallets', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect(result.error).toBeUndefined();
    expect(result.projectId).toBe('p-1');
    expect(result.totalBatteriesLoaded).toBe(54);
    expect(result.containersRequired as number).toBeGreaterThanOrEqual(1);
    expect(result.batteryGrid).toMatch(/^\d+x\d+ per layer$/);
    expect(result.documentsReady).toEqual(['container_loading_plan']);
    expect(String(result.summary)).toContain('54 x EnerSys PowerSafe 2V');
    expect(JSON.stringify(result)).not.toContain('NaN');
  });

  it('should honour the requested pallet and container type', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool({ palletType: 'US', containerType: '40ft' });
    expect(result.error).toBeUndefined();
    expect(result.containerType).toBe('40ft');
    expect(result.totalBatteriesLoaded).toBe(54);
  });

  it('should return an error, not throw, when the battery does not fit on a pallet', async () => {
    mockGetProjectContext.mockResolvedValue(
      makeProject({ snapshot: makeSnapshot({ dimensionsMm: { lengthMm: 2000, widthMm: 2000, heightMm: 300 } }) }),
    );
    const result = await execTool();
    expect(String(result.error)).toContain('exceed pallet size');
  });

  it('should suggest saving the plan as a CONTAINER deliverable', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect(result.shouldSuggestSave).toBe(true);
    expect(result.targetDocType).toBe('CONTAINER');
  });

  it('should never issue raw SQL', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    await execTool();
    mockGetProjectContext.mockResolvedValue(null);
    await execTool();
    expect(mockEnv.DB.prepare).not.toHaveBeenCalled();
  });

  it('should surface a D1 failure as an error value', async () => {
    mockGetProjectContext.mockRejectedValue(new Error('D1 connection failed'));
    expect(await execTool()).toEqual({ error: 'D1 connection failed' });
  });

  it('should carry no workflowId in its output and take projectId as its only id input', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect('workflowId' in result).toBe(false);
    const tools = createDeliverableTools(mockEnv, 'user-1');
    expect(collectIdKeys(tools.generateContainerLoadingPlan.inputSchema).map((k) => k.key)).toEqual([
      'projectId',
    ]);
  });

  // ----- EBATT-719 Sprint 3: the catalogue battery id the card re-reads at Save -----

  it('should carry the catalogue battery id as a string for the card to re-read (EBATT-719)', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject({ batteryId: '812' }));
    const result = await execTool();
    expect(result.batteryId).toBe('812');
    expect(typeof result.batteryId).toBe('string');
  });

  it('should carry a null battery id for a user battery or a non-catalogue id (EBATT-719)', async () => {
    mockGetProjectContext.mockResolvedValue(
      makeProject({ batteryId: null, userBatteryId: 'ub-1' }),
    );
    expect((await execTool()).batteryId).toBeNull();

    // The file's default fixture names 'b-1', which is not a catalogue id either.
    mockGetProjectContext.mockResolvedValue(makeProject());
    expect((await execTool()).batteryId).toBeNull();
  });

  it('should add exactly batteryId to its success key set (EBATT-719)', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect(Object.keys(result).sort()).toEqual(
      [
        'batteryGrid',
        'batteryId',
        'batteriesPerPallet',
        'containerType',
        'containersRequired',
        'documentsReady',
        'palletsPerContainer',
        'projectId',
        'shouldSuggestSave',
        'stackingLevels',
        'summary',
        'targetDocType',
        'totalBatteriesLoaded',
        'totalPallets',
        'volumeUtilization',
        'weightUtilization',
      ].sort(),
    );
  });

  it('should keep batteryId off the readiness error return (EBATT-719)', async () => {
    mockGetProjectContext.mockResolvedValue(
      makeProject({ snapshot: makeSnapshot({ weightKg: null }) }),
    );
    const result = await execTool();
    expect('batteryId' in result).toBe(false);
  });
});
