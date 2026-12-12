/**
 * Unit tests for hybrid simulation D1 queries (EBATT-101 Sprint 1).
 * Tests CRUD operations + status transition guards.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createSimulation,
  getSimulation,
  getOwnedSimulationRow,
  listSimulations,
  markSimulationRunning,
  updateSimulationResult,
  failSimulation,
  deleteSimulation,
} from '@/lib/hybrid-calculator/queries';
import type { HybridSimulationRow } from '@/lib/hybrid-calculator/types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';

// ── D1 mock ───────────────────────────────────────────────────────────────

function createMockDb(): {
  db: ReturnType<typeof createDb>;
  mockFirst: ReturnType<typeof vi.fn>;
  mockAll: ReturnType<typeof vi.fn>;
  mockRun: ReturnType<typeof vi.fn>;
  mockBind: ReturnType<typeof vi.fn>;
} {
  const mockFirst = vi.fn();
  const mockAll = vi.fn().mockResolvedValue({ results: [] });
  const mockRun = vi.fn().mockResolvedValue({ meta: { changes: 1 } });
  const mockBind = vi.fn();

  const statement = { bind: mockBind, first: mockFirst, all: mockAll, run: mockRun };
  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createDb(): any { return createMockDb().db; }

const SAMPLE_ROW: HybridSimulationRow = {
  id: 'sim-001',
  user_id: 'user-001',
  project_workflow_id: null,
  project_context_id: null,
  topology: TopologyType.PV_BATTERY,
  control_mode: 1,
  latitude: -33.8,
  seed: 42,
  input_json: '{}',
  summary_json: JSON.stringify({ totalEnergyDemand: 1000, energyUnsupplied: 50, unsuppliedPercent: 5 }),
  r2_key: 'simulations/sim-001.json.gz',
  status: 'completed',
  error_message: null,
  created_at: '2026-04-09T10:00:00',
  completed_at: '2026-04-09T10:00:01',
  contact_email: null,
  contact_name: null,
  contact_company: null,
  contact_phone: null,
  request_discussion: 0,
  request_quote: 0,
  lead_captured: 0,
};

describe('hybrid-calculator queries', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any;
  let mockFirst: ReturnType<typeof vi.fn>;
  let mockAll: ReturnType<typeof vi.fn>;
  let mockRun: ReturnType<typeof vi.fn>;
  let mockBind: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const mock = createMockDb();
    db = mock.db;
    mockFirst = mock.mockFirst;
    mockAll = mock.mockAll;
    mockRun = mock.mockRun;
    mockBind = mock.mockBind;
  });

  describe('createSimulation', () => {
    it('should INSERT and return a UUID', async () => {
      const id = await createSimulation(db, {
        userId: 'user-001',
        topology: TopologyType.PV_BATTERY,
        controlMode: 1,
        latitude: -33.8,
        seed: 42,
        inputJson: '{"system":{}}',
      });

      expect(id).toBeDefined();
      expect(typeof id).toBe('string');
      expect(id.length).toBeGreaterThan(0);
      expect(db.prepare).toHaveBeenCalledOnce();
      expect(mockRun).toHaveBeenCalledOnce();
      // Verify bind args: id, userId, null (no workflow), null (no context),
      // topology, controlMode, lat, seed, inputJson
      expect(mockBind).toHaveBeenCalledWith(
        id,
        'user-001',
        null,
        null,
        TopologyType.PV_BATTERY,
        1,
        -33.8,
        42,
        '{"system":{}}',
        null
      );
    });

    it('binds the acting org last when orgId is given', async () => {
      await createSimulation(
        db,
        {
          userId: 'user-001',
          topology: TopologyType.PV_BATTERY,
          controlMode: 1,
          latitude: -33.8,
          seed: 42,
          inputJson: '{}',
        },
        'org_kereru'
      );

      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain('org_id');
      expect(mockBind.mock.calls[0][9]).toBe('org_kereru');
    });

    it('should pass projectWorkflowId when provided', async () => {
      await createSimulation(db, {
        userId: 'user-001',
        projectWorkflowId: 'wf-001',
        topology: TopologyType.GENERATOR_ONLY,
        controlMode: 1,
        latitude: 51.5,
        seed: 99,
        inputJson: '{}',
      });

      expect(mockBind.mock.calls[0][2]).toBe('wf-001');
      expect(mockBind.mock.calls[0][3]).toBeNull();
    });
  });

  describe('getSimulation', () => {
    it('should return mapped simulation when found', async () => {
      mockFirst.mockResolvedValue(SAMPLE_ROW);

      const result = await getSimulation(db, 'sim-001');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('sim-001');
      expect(result!.topology).toBe(TopologyType.PV_BATTERY);
      expect(result!.status).toBe('completed');
      expect(result!.summary).not.toBeNull();
      expect(result!.summary!.totalEnergyDemand).toBe(1000);
    });

    it('should return null when not found', async () => {
      mockFirst.mockResolvedValue(null);

      const result = await getSimulation(db, 'nonexistent');
      expect(result).toBeNull();
    });

    it('should handle malformed summary_json gracefully', async () => {
      mockFirst.mockResolvedValue({ ...SAMPLE_ROW, summary_json: 'not-json' });

      const result = await getSimulation(db, 'sim-001');
      expect(result).not.toBeNull();
      expect(result!.summary).toBeNull();
    });
  });

  describe('getOwnedSimulationRow', () => {
    it('Q1: scopes the read by id and user_id in that bind order', async () => {
      mockFirst.mockResolvedValue(SAMPLE_ROW);

      await getOwnedSimulationRow(db, 'sim-001', 'user-001');

      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain('WHERE id = ? AND (hybrid_simulations.user_id = ?)');
      expect(mockBind).toHaveBeenCalledWith('sim-001', 'user-001');
    });

    it('Q2: returns null when no owned row is found, the row otherwise', async () => {
      mockFirst.mockResolvedValue(null);

      await expect(getOwnedSimulationRow(db, 'sim-001', 'other-user')).resolves.toBeNull();

      mockFirst.mockResolvedValue(SAMPLE_ROW);

      await expect(getOwnedSimulationRow(db, 'sim-001', 'user-001')).resolves.toEqual(SAMPLE_ROW);
    });
  });

  describe('listSimulations', () => {
    it('should return mapped list items', async () => {
      mockAll.mockResolvedValue({ results: [SAMPLE_ROW] });

      const items = await listSimulations(db, 'user-001');

      expect(items).toHaveLength(1);
      expect(items[0].id).toBe('sim-001');
      expect(items[0].topology).toBe(TopologyType.PV_BATTERY);
    });

    it('should filter by projectWorkflowId when provided', async () => {
      mockAll.mockResolvedValue({ results: [] });

      await listSimulations(db, 'user-001', 'wf-001');

      // Should have 2 bind args: userId + projectWorkflowId
      expect(mockBind).toHaveBeenCalledWith('user-001', 'wf-001');
    });

    it('should return empty array when no results', async () => {
      mockAll.mockResolvedValue({ results: [] });

      const items = await listSimulations(db, 'user-001');
      expect(items).toHaveLength(0);
    });
  });

  describe('markSimulationRunning', () => {
    it('should UPDATE status with terminal guard', async () => {
      await markSimulationRunning(db, 'sim-001');

      expect(mockRun).toHaveBeenCalledOnce();
      // Verify the SQL contains the terminal-status guard
      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain("status NOT IN ('completed', 'failed')");
    });
  });

  describe('updateSimulationResult', () => {
    it('should set completed status with summary and r2Key', async () => {
      const summary = { totalEnergyDemand: 2000, energyUnsupplied: 100, unsuppliedPercent: 5 };

      await updateSimulationResult(db, 'sim-001', summary, 'simulations/sim-001.json.gz');

      expect(mockBind).toHaveBeenCalledWith(
        JSON.stringify(summary),
        'simulations/sim-001.json.gz',
        'sim-001'
      );
      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain("status = 'completed'");
      expect(sql).toContain("status NOT IN ('completed', 'failed')");
    });
  });

  describe('failSimulation', () => {
    it('should set failed status with error message', async () => {
      await failSimulation(db, 'sim-001', 'Engine timeout');

      expect(mockBind).toHaveBeenCalledWith('Engine timeout', 'sim-001');
      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain("status = 'failed'");
      expect(sql).toContain("status NOT IN ('completed', 'failed')");
    });
  });

  describe('deleteSimulation', () => {
    it('should gate on the scope and count the DELETE ... RETURNING id row', async () => {
      mockFirst
        .mockResolvedValueOnce({ r2_key: 'simulations/sim-001.json.gz' })
        .mockResolvedValueOnce({ id: 'sim-001' });

      const result = await deleteSimulation(db, 'sim-001', 'user-001');

      expect(result.deleted).toBe(true);
      expect(result.r2Key).toBe('simulations/sim-001.json.gz');
      // Should have 2 prepare calls: SELECT + DELETE
      expect(db.prepare).toHaveBeenCalledTimes(2);
      const deleteSql = db.prepare.mock.calls[1][0] as string;
      expect(deleteSql).toContain('DELETE FROM hybrid_simulations');
      expect(deleteSql).toContain('RETURNING id');
    });

    it('should return deleted=false when the scope gates the row out', async () => {
      mockFirst.mockResolvedValue(null);

      const result = await deleteSimulation(db, 'sim-001', 'wrong-user');

      expect(result.deleted).toBe(false);
      expect(result.r2Key).toBeNull();
      // Only SELECT, no DELETE
      expect(db.prepare).toHaveBeenCalledTimes(1);
    });

    it('should report deleted=false when the DELETE returns no row', async () => {
      mockFirst
        .mockResolvedValueOnce({ r2_key: null })
        .mockResolvedValueOnce(null);

      const result = await deleteSimulation(db, 'sim-001', 'user-001');

      expect(result.deleted).toBe(false);
    });
  });
});
