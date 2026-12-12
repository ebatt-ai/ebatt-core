/**
 * Tests for the generateInstallationDocs AI tool (EBATT-054 Sprint 1, re-keyed EBATT-552 Sprint 1).
 * The tool reads the `project_contexts` record via getProjectContext (mocked); chemistry content
 * and section counts come from the real installation-content / source-state-resolver modules.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDeliverableTools } from '../deliverable-tools';
import { collectIdKeys } from '../tool-ownership-registry';
import type { AIEnv } from '../../provider';
import type { ProjectContext } from '@/lib/project-context/types';

vi.mock('@/lib/project-context/queries', () => ({
  getProjectContext: vi.fn(),
}));

// Still imported by the container tool until EBATT-552 Sprint 2.
vi.mock('@/lib/project-workflow/queries', () => ({
  getProjectWorkflow: vi.fn(),
  getActiveWorkflow: vi.fn(),
}));

import { getProjectContext } from '@/lib/project-context/queries';
import { getProjectWorkflow, getActiveWorkflow } from '@/lib/project-workflow/queries';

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

function makeSnapshot(chemistry: string): Record<string, unknown> {
  return {
    batteryId: 'b-1',
    manufacturer: 'EnerSys',
    model: 'PowerSafe 2V',
    chemistry,
    blockVoltageV: 2,
    cellCount: 1,
    capacityAh: 200,
    dimensionsMm: { lengthMm: 200, widthMm: 150, heightMm: 350 },
    weightKg: 30,
    capturedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeProject(overrides: Record<string, unknown> = {}): ProjectContext {
  return {
    id: 'p-1',
    userId: 'user-1',
    ieee485Result: { requiredCellCapacity: 190, cellsInSeries: 60 },
    selectedBattery: {
      batteryId: 'b-1',
      userBatteryId: null,
      quantity: 60,
      seriesGroups: null,
      parallelGroups: null,
      snapshot: makeSnapshot('VRLA'),
    },
    roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
    chemistryPreference: null,
    systemVoltageV: 125,
    seismicZone: null,
    ...overrides,
  } as unknown as ProjectContext;
}

async function execTool(userId = 'user-1'): Promise<Record<string, unknown>> {
  const tools = createDeliverableTools(mockEnv, userId);
  const result = await tools.generateInstallationDocs.execute!({ projectId: 'p-1' }, execOpts);
  return result as Record<string, unknown>;
}

describe('generateInstallationDocs (project_contexts, EBATT-552)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return the project-not-found value when the project is unknown or not owned', async () => {
    mockGetProjectContext.mockResolvedValue(null);
    expect(await execTool()).toEqual({ error: 'Project not found', projectId: 'p-1' });
  });

  it('should return the auth-required shape without reading D1 when userId is empty', async () => {
    const result = await execTool('');
    expect(result.authRequired).toBe(true);
    expect(result.blockedAction).toBe('generate installation documentation');
    expect(mockGetProjectContext).not.toHaveBeenCalled();
  });

  it('should bind the caller when reading the project', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    await execTool();
    expect(mockGetProjectContext).toHaveBeenCalledWith(mockEnv.DB, 'p-1', 'user-1');
  });

  it('should never read a legacy workflow or issue raw SQL', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    await execTool();
    expect(getProjectWorkflow).not.toHaveBeenCalled();
    expect(getActiveWorkflow).not.toHaveBeenCalled();
    expect(mockEnv.DB.prepare).not.toHaveBeenCalled();
  });

  it('should name the IEEE 485 calculator when the project has no saved IEEE 485 result', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject({ ieee485Result: null }));
    const result = await execTool();
    expect(result.projectId).toBe('p-1');
    expect(result.error).toContain('IEEE 485');
    expect(result.documentsReady).toBeUndefined();
  });

  it('should return both documents when the project has an IEEE 485 result, room and VRLA battery', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect(result.error).toBeUndefined();
    expect(result.projectId).toBe('p-1');
    expect(result.chemistry).toBe('vrla');
    expect(result.batteryModel).toBe('EnerSys PowerSafe 2V');
    expect(result.documentsReady).toEqual(['installation_checklist', 'maintenance_schedule']);
    expect(result.summary).toContain('Installation checklist and maintenance schedule ready');
  });

  it('should return only the maintenance schedule and ask for room dimensions when the room is missing', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject({ roomDimensions: null }));
    const result = await execTool();
    expect(result.documentsReady).toEqual(['maintenance_schedule']);
    expect(result.summary).toContain('room dimensions');
  });

  it.each([
    ['LiFePO4', 'lithium', 'LiFePO4'],
    ['VLA', 'vla', 'VLA'],
    ['NiCd', 'nicad', 'NiCd'],
  ])('should map a %s battery snapshot to %s content named %s', async (snapChem, chemistry, name) => {
    const project = makeProject();
    const selectedBattery = { ...project.selectedBattery, snapshot: makeSnapshot(snapChem) };
    mockGetProjectContext.mockResolvedValue(makeProject({ selectedBattery }));
    const result = await execTool();
    expect(result.chemistry).toBe(chemistry);
    expect(result.chemistryName).toContain(name);
  });

  it('should fall back to the chemistry preference when no battery is selected', async () => {
    mockGetProjectContext.mockResolvedValue(
      makeProject({ selectedBattery: null, chemistryPreference: 'LiFePO4' }),
    );
    const result = await execTool();
    expect(result.chemistry).toBe('lithium');
    expect(result.batteryModel).toBe('Selected Battery');
  });

  it('should default to VRLA when neither a snapshot nor a preference names the chemistry', async () => {
    mockGetProjectContext.mockResolvedValue(
      makeProject({ selectedBattery: null, chemistryPreference: null }),
    );
    expect((await execTool()).chemistry).toBe('vrla');
  });

  it('should suggest saving to the project as an INSTALL document', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect(result.shouldSuggestSave).toBe(true);
    expect(result.targetDocType).toBe('INSTALL');
  });

  it('should report 5 installation sections without seismic and a positive maintenance task count', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect(result.installationSections).toBe(5);
    expect(typeof result.maintenanceTasks).toBe('number');
    expect(result.maintenanceTasks as number).toBeGreaterThan(0);
  });

  it('should return the error message instead of throwing when the project read fails', async () => {
    mockGetProjectContext.mockRejectedValue(new Error('D1 connection failed'));
    await expect(execTool()).resolves.toEqual({ error: 'D1 connection failed' });
  });

  it('should carry no workflowId in its output or its input schema', async () => {
    mockGetProjectContext.mockResolvedValue(makeProject());
    const result = await execTool();
    expect('workflowId' in result).toBe(false);
    const tools = createDeliverableTools(mockEnv, 'user-1');
    expect(collectIdKeys(tools.generateInstallationDocs.inputSchema).map((k) => k.key)).toEqual([
      'projectId',
    ]);
  });

  // ----- EBATT-719 Sprint 3: the catalogue battery id the card re-reads at Save -----

  it('should carry the catalogue battery id as a string for the card to re-read (EBATT-719)', async () => {
    const project = makeProject();
    const selectedBattery = { ...project.selectedBattery, batteryId: '812' };
    mockGetProjectContext.mockResolvedValue(makeProject({ selectedBattery }));
    const result = await execTool();
    expect(result.batteryId).toBe('812');
    expect(typeof result.batteryId).toBe('string');
  });

  it('should carry a null battery id for a user battery or a non-catalogue id (EBATT-719)', async () => {
    const project = makeProject();
    const userBattery = { ...project.selectedBattery, batteryId: null, userBatteryId: 'ub-1' };
    mockGetProjectContext.mockResolvedValue(makeProject({ selectedBattery: userBattery }));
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
        'batteryId',
        'batteryModel',
        'chemistry',
        'chemistryName',
        'documentsReady',
        'installationSections',
        'maintenanceTasks',
        'projectId',
        'shouldSuggestSave',
        'summary',
        'targetDocType',
      ].sort(),
    );
  });

  it('should keep batteryId off every error return (EBATT-719)', async () => {
    mockGetProjectContext.mockResolvedValue(null);
    expect('batteryId' in (await execTool())).toBe(false);

    mockGetProjectContext.mockResolvedValue(makeProject({ ieee485Result: null }));
    expect('batteryId' in (await execTool())).toBe(false);

    mockGetProjectContext.mockRejectedValue(new Error('D1 connection failed'));
    expect('batteryId' in (await execTool())).toBe(false);
  });
});
