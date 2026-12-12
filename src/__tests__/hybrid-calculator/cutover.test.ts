/**
 * Unit tests for EBATT-223 Sprint 4: hybrid_simulations.project_context_id cutover.
 * Verifies INSERT writes both legacy + new FK columns, mapRow surfaces the new field,
 * findByProjectContextId scopes to the owning user, and listSimulations accepts the
 * new optional filter parameter.
 *
 * Mock pattern matches src/__tests__/hybrid-calculator/queries.test.ts (vi.fn D1 mock).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createSimulation,
  findByProjectContextId,
  listSimulations,
} from '@/lib/hybrid-calculator/queries';
import type { HybridSimulationRow } from '@/lib/hybrid-calculator/types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';

function createMockDb(): {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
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

const SAMPLE_ROW: HybridSimulationRow = {
  id: 'sim-001',
  user_id: 'user-001',
  project_workflow_id: null,
  project_context_id: 'pc-1',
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

describe('EBATT-223 Sprint 4: hybrid project_context_id cutover', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any;
  let mockAll: ReturnType<typeof vi.fn>;
  let mockBind: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const mock = createMockDb();
    db = mock.db;
    mockAll = mock.mockAll;
    mockBind = mock.mockBind;
  });

  describe('createSimulation INSERT shape', () => {
    it('writes both project_workflow_id and project_context_id columns and binds 10 params', async () => {
      const id = await createSimulation(db, {
        userId: 'user-001',
        projectWorkflowId: 'wf-001',
        projectContextId: 'pc-1',
        topology: TopologyType.PV_BATTERY,
        controlMode: 1,
        latitude: -33.8,
        seed: 42,
        inputJson: '{"system":{}}',
      });

      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain('project_workflow_id');
      expect(sql).toContain('project_context_id');

      expect(mockBind).toHaveBeenCalledWith(
        id,
        'user-001',
        'wf-001',
        'pc-1',
        TopologyType.PV_BATTERY,
        1,
        -33.8,
        42,
        '{"system":{}}',
        null
      );
      expect(mockBind.mock.calls[0]).toHaveLength(10);
    });
  });

  describe('mapRow surfaces project_context_id', () => {
    it('with row.project_context_id="pc-1" returns projectContextId="pc-1"', async () => {
      mockAll.mockResolvedValue({ results: [{ ...SAMPLE_ROW, project_context_id: 'pc-1' }] });

      const rows = await findByProjectContextId(db, 'pc-1', 'user-001');

      expect(rows).toHaveLength(1);
      expect(rows[0].projectContextId).toBe('pc-1');
    });

    it('with row.project_context_id=null returns projectContextId=null (legacy rows readable)', async () => {
      mockAll.mockResolvedValue({
        results: [{ ...SAMPLE_ROW, project_context_id: null, project_workflow_id: 'wf-legacy' }],
      });

      // listSimulations uses mapListItem (not mapRow) so for this assertion we go through
      // findByProjectContextId which uses mapRow. Pre-cutover legacy rows that the
      // backfill missed should still surface a null projectContextId without throwing.
      const rows = await findByProjectContextId(db, 'pc-anything', 'user-001');

      expect(rows).toHaveLength(1);
      expect(rows[0].projectContextId).toBeNull();
      expect(rows[0].projectWorkflowId).toBe('wf-legacy');
    });
  });

  describe('findByProjectContextId', () => {
    it('issues SELECT WHERE project_context_id=? AND user_id=? and binds both args in order', async () => {
      mockAll.mockResolvedValue({ results: [] });

      await findByProjectContextId(db, 'pc-1', 'user-001');

      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain('project_context_id = ?');
      expect(sql).toContain('(hybrid_simulations.user_id = ?)');
      expect(mockBind).toHaveBeenCalledWith('pc-1', 'user-001');
    });

    it('returns mapped HybridSimulation[] from result.results', async () => {
      mockAll.mockResolvedValue({
        results: [
          { ...SAMPLE_ROW, id: 'sim-a', project_context_id: 'pc-1' },
          { ...SAMPLE_ROW, id: 'sim-b', project_context_id: 'pc-1' },
        ],
      });

      const rows = await findByProjectContextId(db, 'pc-1', 'user-001');

      expect(rows).toHaveLength(2);
      expect(rows[0].id).toBe('sim-a');
      expect(rows[1].id).toBe('sim-b');
      expect(rows[0].projectContextId).toBe('pc-1');
      expect(rows[1].projectContextId).toBe('pc-1');
      // Verify summary parsed (mapRow path, not mapListItem)
      expect(rows[0].summary?.totalEnergyDemand).toBe(1000);
    });

    it('enforces cross-tenant isolation (user_id mismatch returns empty)', async () => {
      // The mock D1 returns whatever the test sets; in real D1 the WHERE user_id = ?
      // filter would prevent any cross-tenant rows from coming back. Verify the
      // helper passes the userId through to the bind so D1 can enforce it.
      mockAll.mockResolvedValue({ results: [] });

      const rows = await findByProjectContextId(db, 'pc-1', 'wrong-user');

      expect(rows).toHaveLength(0);
      expect(mockBind).toHaveBeenCalledWith('pc-1', 'wrong-user');
    });
  });

  describe('listSimulations projectContextId filter', () => {
    it('appends AND project_context_id = ? to the SQL and binds the value', async () => {
      mockAll.mockResolvedValue({ results: [] });

      await listSimulations(db, 'user-001', undefined, 'pc-1');

      const sql = db.prepare.mock.calls[0][0] as string;
      expect(sql).toContain('AND project_context_id = ?');
      expect(mockBind).toHaveBeenCalledWith('user-001', 'pc-1');
    });
  });
});
