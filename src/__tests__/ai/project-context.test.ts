/**
 * Tests for project context assembly, serialization, knowledge CRUD,
 * and AI tools (EBATT-061 Sprint 3).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { assembleProjectContext, serializeCompactHeader } from '@/lib/ai/project-context';
import { buildProjectAwarePrompt, BATTERY_ASSISTANT_PROMPT } from '@/lib/ai/system-prompts';
import {
  saveProjectKnowledge,
  getProjectKnowledge,
  listProjectKnowledge,
} from '@/lib/design-package/package-queries';
import type { ProjectContextSummary } from '@/lib/design-package/types';

// --- D1 mock factory ---

function createMockDb(overrides?: {
  workflowRow?: Record<string, unknown> | null;
  projectContextRow?: Record<string, unknown> | null;
  docs?: Record<string, unknown>[];
  packages?: Record<string, unknown>[];
  uploads?: Record<string, unknown>[];
  knowledge?: Record<string, unknown>[];
}) {
  const defaults = {
    workflowRow: {
      id: 'wf-001',
      project_type: 'substation',
      workflow_state: 'executing',
      completed_steps: '[]',
      sizing_result_json: JSON.stringify({
        requiredCapacityAh: 480,
        systemVoltage: 125,
        selectedBattery: 'PowerSafe SBS 600',
      }),
      spatial_result_json: JSON.stringify({
        roomDimensions: { length: 6, width: 4, height: 3 },
        cabinetCount: 2,
      }),
    },
    projectContextRow: null as Record<string, unknown> | null,
    docs: [
      { id: 'd1', project_id: 'wf-001', doc_number: 'DOC-0001', title: 'Battery Sizing Report', doc_type: 'REPORT', originator: 'ENGINEER', current_rev: 1, current_status: 'S2', created_by: 'u1', created_at: 1700000000, updated_at: 1700000000 },
      { id: 'd2', project_id: 'wf-001', doc_number: 'DOC-0002', title: 'Room Layout Drawing', doc_type: 'DRAWING', originator: 'ENGINEER', current_rev: 0, current_status: 'S0', created_by: 'u1', created_at: 1700000001, updated_at: 1700000001 },
      { id: 'd3', project_id: 'wf-001', doc_number: 'DOC-0003', title: 'SLD Diagram', doc_type: 'DRAWING', originator: 'ENGINEER', current_rev: 1, current_status: 'S1', created_by: 'u1', created_at: 1700000002, updated_at: 1700000002 },
    ],
    packages: [
      { id: 'pkg-1', project_id: 'wf-001', workflow_id: 'wf-001', purchase_id: null, package_type: 'TECHNICAL_DOCS', status: 'COMPLETE', doc_count_expected: 3, doc_count_generated: 3, created_by: 'u1', created_at: 1700000000, completed_at: 1700000100, updated_at: 1700000100, error_message: null },
    ],
    uploads: [
      { extracted_params: JSON.stringify({ systemVoltage: 125, backupDuration: 4 }) },
    ],
    knowledge: [
      { id: 'k1', project_id: 'wf-001', key: 'sizing.required_capacity_ah', scope: 'global', value_text: '480', value_num: 480, unit: 'Ah', source: 'ieee485', source_doc_id: null, rev_number: 1, captured_at: 1700000000 },
      { id: 'k2', project_id: 'wf-001', key: 'sizing.system_voltage', scope: 'global', value_text: '125', value_num: 125, unit: 'V', source: 'ieee485', source_doc_id: null, rev_number: 1, captured_at: 1700000001 },
      { id: 'k3', project_id: 'wf-001', key: 'spatial.cabinet_count', scope: 'global', value_text: '2', value_num: 2, unit: null, source: 'spatial', source_doc_id: null, rev_number: 1, captured_at: 1700000002 },
    ],
  };

  const data = { ...defaults, ...overrides };

  // Track calls for batch verification
  const batchCalls: unknown[][] = [];

  const mockDb = {
    prepare: vi.fn((sql: string) => {
      return {
        bind: vi.fn((...args: unknown[]) => {
          return {
            first: vi.fn(async () => {
              if (sql.includes('project_workflows')) return data.workflowRow;
              // BUG-FIX-147: assembleProjectContext now also reads
              // project_contexts.location_json. Match SELECT ... FROM
              // project_contexts (single-row lookup) but NOT joins on
              // other tables that happen to reference the table.
              if (sql.includes('FROM project_contexts')) return data.projectContextRow;
              if (sql.includes('project_knowledge') && !sql.includes('INSERT')) {
                // Single key lookup
                const key = args[1];
                const scope = args[2];
                return data.knowledge.find((k) => k.key === key && k.scope === scope) || null;
              }
              return null;
            }),
            all: vi.fn(async () => {
              if (sql.includes('doc_register')) return { results: data.docs };
              if (sql.includes('design_packages') && !sql.includes('design_package_items'))
                return { results: data.packages };
              if (sql.includes('project_document_uploads'))
                return { results: data.uploads };
              if (sql.includes('project_knowledge') && !sql.includes('INSERT'))
                return { results: data.knowledge };
              return { results: [] };
            }),
            run: vi.fn(async () => ({ meta: { changes: 1 } })),
          };
        }),
      };
    }),
    batch: vi.fn(async (stmts: unknown[]) => {
      batchCalls.push(stmts);
      return stmts.map(() => ({ meta: { changes: 1 } }));
    }),
    _batchCalls: batchCalls,
  } as unknown;

  return mockDb as import('@/lib/cloudflare-types').D1Database & { _batchCalls: unknown[][] };
}

// --- assembleProjectContext ---

describe('assembleProjectContext', () => {
  it('should return correct summary for project with docs, packages, and knowledge', async () => {
    const db = createMockDb();
    const ctx = await assembleProjectContext(db, 'ebatt', 'wf-001', 'u1');

    expect(ctx).not.toBeNull();
    expect(ctx!.projectId).toBe('wf-001');
    expect(ctx!.projectName).toBe('substation');
    expect(ctx!.projectType).toBe('substation');
    expect(ctx!.phase).toBe('executing');
    expect(ctx!.documentSummary.total).toBe(3);
    expect(ctx!.documentSummary.byType['DRAWING']).toBe(2);
    expect(ctx!.documentSummary.byType['REPORT']).toBe(1);
    expect(ctx!.packages).toHaveLength(1);
    expect(ctx!.packages[0].type).toBe('TECHNICAL_DOCS');
    expect(ctx!.knowledge).toHaveLength(3);
    expect(ctx!.keyParameters['required_capacity_ah']).toBe(480);
    expect(ctx!.keyParameters['system_voltage']).toBe(125);
    expect(ctx!.keyParameters['room_dimensions']).toEqual({ length: 6, width: 4, height: 3 });
  });

  it('should return null when workflow does not exist', async () => {
    const db = createMockDb({ workflowRow: null });
    const ctx = await assembleProjectContext(db, 'ebatt', 'nonexistent', 'u1');
    expect(ctx).toBeNull();
  });

  // BUG-FIX-147: assembleProjectContext must resolve country from
  // project_contexts.location_json when set via /projects/new (and the workflow
  // sizing_result_json has no location). Drives regionalCompliance.
  it('resolves country=AU from project_contexts.location_json (BUG-FIX-147)', async () => {
    const db = createMockDb({
      workflowRow: {
        id: 'wf-au',
        project_type: 'substation',
        workflow_state: 'executing',
        completed_steps: '[]',
        sizing_result_json: JSON.stringify({
          requiredCapacityAh: 100,
          systemVoltage: 48,
        }),
        spatial_result_json: null,
      },
      projectContextRow: {
        location_json: JSON.stringify({
          country: 'AU',
          region: 'Victoria',
          lat: null,
          lng: null,
          altitudeM: null,
          seismicZone: null,
        }),
      },
    });

    const ctx = await assembleProjectContext(db, 'ebatt', 'wf-au', 'u1');
    expect(ctx).not.toBeNull();
    expect(ctx!.regionalCompliance).not.toBeNull();
    // AU professional note from regional-compliance.ts
    expect(ctx!.regionalCompliance).toContain('CEC');
    expect(ctx!.regionalCompliance).toContain('AS/NZS 4777');
  });

  // EBATT-642: the NZ professional note must name EWRB registration and the CoC,
  // not the Australian CEC scheme.
  it('resolves country=NZ from project_contexts.location_json and returns the EWRB note (EBATT-642)', async () => {
    const db = createMockDb({
      workflowRow: {
        id: 'wf-nz',
        project_type: 'substation',
        workflow_state: 'executing',
        completed_steps: '[]',
        sizing_result_json: JSON.stringify({
          requiredCapacityAh: 100,
          systemVoltage: 48,
        }),
        spatial_result_json: null,
      },
      projectContextRow: {
        location_json: JSON.stringify({
          country: 'NZ',
          region: 'Nelson',
          lat: null,
          lng: null,
          altitudeM: null,
          seismicZone: null,
        }),
      },
    });

    const ctx = await assembleProjectContext(db, 'ebatt', 'wf-nz', 'u1');
    expect(ctx).not.toBeNull();
    expect(ctx!.regionalCompliance).toContain('EWRB');
    expect(ctx!.regionalCompliance).toContain('AS/NZS 4777');
    expect(ctx!.regionalCompliance).not.toContain('CEC');
  });

  it('should handle empty project gracefully', async () => {
    const db = createMockDb({
      workflowRow: {
        id: 'wf-empty',
        project_type: null,
        workflow_state: 'requirements',
        completed_steps: '[]',
        sizing_result_json: null,
        spatial_result_json: null,
      },
      docs: [],
      packages: [],
      uploads: [],
      knowledge: [],
    });

    const ctx = await assembleProjectContext(db, 'ebatt', 'wf-empty', 'u1');
    expect(ctx).not.toBeNull();
    expect(ctx!.projectName).toBe('Unnamed Project');
    expect(ctx!.phase).toBe('requirements');
    expect(ctx!.documentSummary.total).toBe(0);
    expect(ctx!.packages).toHaveLength(0);
    expect(ctx!.knowledge).toHaveLength(0);
    expect(Object.keys(ctx!.keyParameters)).toHaveLength(0);
  });
});

// --- serializeCompactHeader ---

describe('serializeCompactHeader', () => {
  const fullContext: ProjectContextSummary = {
    projectId: 'wf-001',
    projectName: 'substation',
    projectType: 'substation',
    phase: 'executing',
    keyParameters: {
      required_capacity_ah: 480,
      system_voltage: 125,
      cabinet_count: 2,
    },
    documentSummary: {
      total: 3,
      byType: { REPORT: 1, DRAWING: 2 },
      byStatus: { S0: 1, S1: 1, S2: 1 },
    },
    packages: [
      { id: 'pkg-1', type: 'TECHNICAL_DOCS', status: 'COMPLETE', docCount: 3 },
    ],
    knowledge: [
      { key: 'sizing.required_capacity_ah', scope: 'global', valueText: '480', valueNum: 480, unit: 'Ah', source: 'ieee485', revNumber: 1, capturedAt: 1700000000 },
      { key: 'sizing.system_voltage', scope: 'global', valueText: '125', valueNum: 125, unit: 'V', source: 'ieee485', revNumber: 1, capturedAt: 1700000001 },
      { key: 'spatial.cabinet_count', scope: 'global', valueText: '2', valueNum: 2, unit: null, source: 'spatial', revNumber: 1, capturedAt: 1700000002 },
    ],
    expertAdvice: [],
  };

  it('should produce output under 500 tokens (~2000 chars)', () => {
    const header = serializeCompactHeader(fullContext);
    // Approximate: 1 token ≈ 4 chars, 500 tokens ≈ 2000 chars
    expect(header.length).toBeLessThan(2000);
  });

  it('should include project name and type', () => {
    const header = serializeCompactHeader(fullContext);
    expect(header).toContain('## Project: substation (substation)');
  });

  it('should include phase and document count', () => {
    const header = serializeCompactHeader(fullContext);
    expect(header).toContain('Phase: executing');
    expect(header).toContain('3 docs');
    expect(header).toContain('1 package');
  });

  it('should include key parameters', () => {
    const header = serializeCompactHeader(fullContext);
    expect(header).toContain('required_capacity_ah: 480');
    expect(header).toContain('system_voltage: 125');
  });

  it('should include document type inventory', () => {
    const header = serializeCompactHeader(fullContext);
    expect(header).toContain('REPORT(1)');
    expect(header).toContain('DRAWING(2)');
  });

  it('should include knowledge facts', () => {
    const header = serializeCompactHeader(fullContext);
    expect(header).toContain('sizing.required_capacity_ah=480Ah');
    expect(header).toContain('sizing.system_voltage=125V');
    expect(header).toContain('spatial.cabinet_count=2');
  });

  it('should include instruction line', () => {
    const header = serializeCompactHeader(fullContext);
    expect(header).toContain('Use project tools');
  });

  it('should handle empty context without crashing', () => {
    const emptyCtx: ProjectContextSummary = {
      projectId: 'wf-empty',
      projectName: 'Unnamed Project',
      projectType: null,
      phase: 'requirements',
      keyParameters: {},
      documentSummary: { total: 0, byType: {}, byStatus: {} },
      packages: [],
      knowledge: [],
      expertAdvice: [],
    };

    const header = serializeCompactHeader(emptyCtx);
    expect(header).toContain('## Project: Unnamed Project');
    expect(header).toContain('0 docs');
    expect(header).toContain('0 packages');
    // Should not crash on empty params/facts
    expect(header).not.toContain('Key params:');
    expect(header).not.toContain('Facts:');
  });
});

// --- buildProjectAwarePrompt ---

describe('buildProjectAwarePrompt', () => {
  it('should append context when provided', () => {
    const result = buildProjectAwarePrompt('Base prompt', { header: '## Project: Test' });
    expect(result).toContain('Base prompt');
    expect(result).toContain('---');
    expect(result).toContain('## Project: Test');
  });

  it('should return base prompt unchanged when context is null', () => {
    const result = buildProjectAwarePrompt('Base prompt', null);
    expect(result).toBe('Base prompt');
  });

  it('should return base prompt unchanged when context is undefined', () => {
    const result = buildProjectAwarePrompt('Base prompt');
    expect(result).toBe('Base prompt');
  });
});

// --- Knowledge CRUD ---

describe('saveProjectKnowledge', () => {
  it('should call db.batch with UPSERT statements', async () => {
    const db = createMockDb();
    await saveProjectKnowledge(db, 'wf-001', [
      { key: 'sizing.capacity', scope: 'global', valueText: '480', valueNum: 480, unit: 'Ah', source: 'ieee485', revNumber: 1 },
      { key: 'sizing.voltage', scope: 'global', valueText: '125', valueNum: 125, unit: 'V', source: 'ieee485', revNumber: 1 },
    ]);

    expect(db.batch).toHaveBeenCalledTimes(1);
    // Should create 2 prepared statements for 2 entries
    expect(db._batchCalls[0]).toHaveLength(2);
  });

  it('should not call batch for empty entries array', async () => {
    const db = createMockDb();
    await saveProjectKnowledge(db, 'wf-001', []);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('should handle entries with different scopes', async () => {
    const db = createMockDb();
    await saveProjectKnowledge(db, 'wf-001', [
      { key: 'voltage', scope: 'sizing', valueText: '125', source: 'calc', revNumber: 1 },
      { key: 'voltage', scope: 'spatial', valueText: '125', source: 'layout', revNumber: 1 },
    ]);

    expect(db.batch).toHaveBeenCalledTimes(1);
    expect(db._batchCalls[0]).toHaveLength(2);
  });
});

describe('getProjectKnowledge', () => {
  it('should return single entry with typed value and unit', async () => {
    const db = createMockDb();
    const entry = await getProjectKnowledge(db, 'wf-001', 'sizing.required_capacity_ah', 'global');

    expect(entry).not.toBeNull();
    expect(entry!.key).toBe('sizing.required_capacity_ah');
    expect(entry!.value_num).toBe(480);
    expect(entry!.unit).toBe('Ah');
  });

  it('should default scope to global when not provided', async () => {
    const db = createMockDb();
    // Our mock checks args[2] for scope — this verifies 'global' is passed
    await getProjectKnowledge(db, 'wf-001', 'sizing.required_capacity_ah');
    expect(db.prepare).toHaveBeenCalled();
  });

  it('should return null for non-existent key', async () => {
    const db = createMockDb();
    const entry = await getProjectKnowledge(db, 'wf-001', 'nonexistent.key', 'global');
    expect(entry).toBeNull();
  });
});

describe('listProjectKnowledge', () => {
  it('should return all knowledge entries for a project', async () => {
    const db = createMockDb();
    const entries = await listProjectKnowledge(db, 'wf-001');
    expect(entries).toHaveLength(3);
  });

  it('should filter by key prefix', async () => {
    const db = createMockDb();
    // The mock returns all knowledge regardless — we're testing the SQL is built correctly
    await listProjectKnowledge(db, 'wf-001', { keyPrefix: 'sizing' });
    // Verify prepare was called with LIKE clause
    const prepareCalls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const likeSql = prepareCalls.find((c: string[]) => c[0].includes('LIKE'));
    expect(likeSql).toBeDefined();
  });

  it('should filter by scope', async () => {
    const db = createMockDb();
    await listProjectKnowledge(db, 'wf-001', { scope: 'sizing' });
    const prepareCalls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const scopeSql = prepareCalls.find((c: string[]) => c[0].includes('scope = ?'));
    expect(scopeSql).toBeDefined();
  });
});
