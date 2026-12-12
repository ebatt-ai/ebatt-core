import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createProjectContext,
  getProjectContext,
  listProjectContexts,
  patchProjectContext,
  deleteProjectContext,
  archiveProjectContext,
  restoreProjectContext,
  updateStage,
  updateIeee485Result,
  updateSelectedBattery,
  updateRoomDimensions,
} from '@/lib/project-context/queries';
import type { D1Database } from '@/lib/cloudflare-types';
import type { ProjectContextRow } from '@/lib/project-context/hydrate';
import type { WorkflowStage, StageStatus } from '@/lib/project-context/types';

// ---------------------------------------------------------------------------
// Mock D1
// ---------------------------------------------------------------------------

function createMockDb(): {
  db: D1Database;
  prepared: {
    bind: ReturnType<typeof vi.fn>;
    first: ReturnType<typeof vi.fn>;
    run: ReturnType<typeof vi.fn>;
    all: ReturnType<typeof vi.fn>;
  };
} {
  const prepared = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(null),
    run: vi.fn().mockResolvedValue({
      success: true,
      meta: { duration: 1, changes: 1 },
    }),
    all: vi.fn().mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 1 },
    }),
  };
  const db = {
    prepare: vi.fn().mockReturnValue(prepared),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
  } as unknown as D1Database;
  return { db, prepared };
}

/** Minimal valid D1 row with JSON defaults. */
function fakeRow(overrides: Partial<ProjectContextRow> = {}): ProjectContextRow {
  return {
    id: 'ctx-1',
    user_id: 'user-a',
    name: 'Test Project',
    project_code: 'PRJ-FAKEID',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    archived_at: null,
    stage: 1,
    stage_statuses_json: '{}',
    project_type: 'battery',
    application: null,
    location_json: '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}',
    system_voltage_v: null,
    load_profile_json: '{"presetId":null,"steps":[]}',
    backup_time_minutes: null,
    temperature_range_json: null,
    redundancy: null,
    standards_json: '[]',
    chemistry_preference: null,
    seismic_zone: null,
    ieee485_result_json: null,
    dc_system_result_json: null,
    h2_vent_result_json: null,
    selected_battery_json: '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}',
    shortlist_battery_ids_json: '[]',
    risk_assessment_json: null,
    escalation_status: null,
    escalation_id: null,
    rfq_id: null,
    rfq_status: null,
    manufacturers_invited_json: '[]',
    normalised_quote_ids_json: '[]',
    selected_quote_id: null,
    room_dimensions_json: '{"lengthM":null,"widthM":null,"heightM":null}',
    cabinet_placements_json: '[]',
    clearance_validation_json: null,
    h2_zone_result_json: null,
    layout_artifacts_json: '{}',
    vent_ports_json: '[]',
    ventilation_result_json: null,
    sector_preset: null,
    selected_candidate_index: null,
    placement_overrides_json: null,
    drawing_set_json: null,
    document_register_id: null,
    design_package_id: null,
    compliance_checklist_items_json: '[]',
    hybrid_topology: null,
    hybrid_simulation_id: null,
    hybrid_optimisation_id: null,
    hybrid_selected_design_json: null,
    primary_conversation_id: null,
    pinned_artifact_ids_json: '[]',
    version_label: null,
    parent_version_id: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

/** The SQL of the UPDATE statement a patch prepared. */
function updateSql(db: D1Database): string {
  const call = vi
    .mocked(db.prepare)
    .mock.calls.find((c) => c[0].startsWith('UPDATE project_contexts SET'));
  expect(call).toBeDefined();
  return call![0];
}

describe('createProjectContext', () => {
  it('should INSERT then SELECT and return hydrated record', async () => {
    const { db, prepared } = createMockDb();
    const row = fakeRow();
    // first() called twice: run for INSERT, first for SELECT readback
    prepared.first.mockResolvedValueOnce(row);

    const result = await createProjectContext(db, 'user-a', 'ebatt', { name: 'Test Project', projectType: 'battery' });

    expect(db.prepare).toHaveBeenCalledTimes(2);
    expect(result.id).toBe('ctx-1');
    expect(result.name).toBe('Test Project');
    expect(result.stage).toBe(1);
    expect(result.loadProfile).toEqual({ presetId: null, steps: [] });
  });

  it('should throw if readback returns null', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue(null);

    await expect(
      createProjectContext(db, 'user-a', 'ebatt', { name: 'Test', projectType: 'battery' }),
    ).rejects.toThrow('Failed to read back created project context');
  });
});

describe('getProjectContext', () => {
  it('should return hydrated record when found', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow({ name: 'Alpha' }));

    const result = await getProjectContext(db, 'ctx-1', 'user-a');

    expect(result).not.toBeNull();
    expect(result!.name).toBe('Alpha');
    expect(prepared.bind).toHaveBeenCalledWith('ctx-1', 'user-a');
  });

  it('should return null when not found (user isolation)', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(null);

    const result = await getProjectContext(db, 'ctx-1', 'user-b');

    expect(result).toBeNull();
    expect(prepared.bind).toHaveBeenCalledWith('ctx-1', 'user-b');
  });

  // EBATT-545 (D5) — derive-on-read from evidence, wired through getProjectContext.
  it('should derive stage statuses from evidence in one SELECT that joins the evidence tables', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(
      fakeRow({
        ieee485_result_json: JSON.stringify({ capacityAh: 200 }),
        stage_statuses_json: '{}',
      }),
    );

    const result = await getProjectContext(db, 'ctx-1', 'user-a');

    expect(result!.stageStatuses).toEqual({ '3': 'touched', '4': 'complete' });
    expect(db.prepare).toHaveBeenCalledTimes(1);
    const sql = vi.mocked(db.prepare).mock.calls[0][0];
    expect(sql).toContain('FROM project_contexts pc');
    expect(sql).toContain('doc_register');
    expect(sql).toContain('quote_requests');
    expect(sql).toContain('design_packages');
  });

  it('should ignore a stored stage-status map that no evidence supports', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(
      fakeRow({ stage_statuses_json: '{"1":"complete","2":"complete","9":"complete"}' }),
    );

    const result = await getProjectContext(db, 'ctx-1', 'user-a');

    expect(result!.stageStatuses).toEqual({});
  });

  it('should read requirements, spec document, RFQ and package evidence, and derive stage-9 stale from the layout basis', async () => {
    const evidenceRow = {
      ...fakeRow({
        system_voltage_v: 108,
        requirements_provenance_json: JSON.stringify({
          systemVoltageV: { source: 'user', at: '2026-09-30T00:00:00Z', value: 108 },
        }),
      }),
      evidence_doc_types: 'SPECIFICATION,QUOTE_RFQ',
      evidence_rfq_sent: 1,
      evidence_package_complete: 1,
    };
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(evidenceRow);

    const result = await getProjectContext(db, 'ctx-1', 'user-a');

    expect(result!.stageStatuses).toEqual({
      '1': 'complete',
      '2': 'complete',
      '7': 'complete',
      '8': 'complete',
      '10': 'complete',
    });

    expect(vi.mocked(db.prepare).mock.calls[0][0]).toContain('AS evidence_layout_stale');

    // EBATT-545 S2: a stored stage-9 'stale' no longer marks the layout stale (bridge removed).
    const storedStale = createMockDb();
    storedStale.prepared.first.mockResolvedValueOnce({
      ...evidenceRow,
      stage_statuses_json: '{"9":"stale"}',
      cabinet_placements_json: '[{}]',
      evidence_layout_stale: 0,
    });

    const storedResult = await getProjectContext(storedStale.db, 'ctx-1', 'user-a');

    // Placements without drawings: E4 in progress, not stale.
    expect(storedResult!.stageStatuses[9 as WorkflowStage]).toBe('touched');

    // A layout basis that differs from the current pair derives 'stale'.
    const stale = createMockDb();
    stale.prepared.first.mockResolvedValueOnce({
      ...evidenceRow,
      cabinet_placements_json: '[{}]',
      evidence_layout_stale: 1,
    });

    const staleResult = await getProjectContext(stale.db, 'ctx-1', 'user-a');

    expect(staleResult!.stageStatuses[9 as WorkflowStage]).toBe('stale');
  });
});

describe('listProjectContexts', () => {
  it('should return items and total', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce({ count: 2 });
    prepared.all.mockResolvedValueOnce({
      results: [
        { id: 'a', name: 'A', project_code: 'PRJ-A0001', application: null, project_type: 'battery', stage: 1, updated_at: '2026-01-01T00:00:00Z', archived_at: null },
        { id: 'b', name: 'B', project_code: 'PRJ-A0002', application: 'telecom', project_type: 'battery', stage: 3, updated_at: '2026-01-02T00:00:00Z', archived_at: null },
      ],
      success: true,
    });

    const result = await listProjectContexts(db, 'user-a', {
      includeArchived: false,
      limit: 50,
      offset: 0,
    });

    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].name).toBe('A');
    expect(result.items[1].application).toBe('telecom');
  });

  it('should list every row and derive is_draft in the page SELECT (SPEC §5 Sprint 1)', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce({ count: 2 });
    prepared.all.mockResolvedValueOnce({
      results: [
        { id: 'a', name: 'A', project_code: 'PRJ-A0001', application: null, project_type: 'battery', stage: 1, updated_at: '2026-01-01T00:00:00Z', archived_at: null, is_default: 1, is_draft: 1 },
        { id: 'b', name: 'B', project_code: null, application: null, project_type: 'battery', stage: 1, updated_at: '2026-01-02T00:00:00Z', archived_at: null },
      ],
      success: true,
    });

    const result = await listProjectContexts(db, 'user-a', {
      includeArchived: false,
      limit: 50,
      offset: 0,
    });

    expect(result.items[0].isDefault).toBe(true);
    expect(result.items[0].isDraft).toBe(true);
    expect(result.items[1].isDefault).toBe(false);
    expect(result.items[1].isDraft).toBe(false);
    const sqls = vi.mocked(db.prepare).mock.calls.map((c) => c[0]);
    const countSql = sqls.find((sql) => sql.includes('COUNT(*)'));
    const pageSql = sqls.find((sql) => sql.includes('ORDER BY updated_at DESC'));
    // The emptiness predicate is no longer a filter: the empty default is listed.
    expect(countSql).not.toContain('AND NOT (is_default = 1');
    expect(countSql).not.toContain('draftFilter');
    expect(pageSql).not.toContain('AND NOT (is_default = 1');
    expect(pageSql).toContain('AS is_draft');
    expect(pageSql).toContain('is_default');
    // The predicate carries no bind parameters: the binds are unchanged.
    expect(prepared.bind).toHaveBeenNthCalledWith(1, 'user-a');
    expect(prepared.bind).toHaveBeenNthCalledWith(2, 'user-a', 50, 0);
  });
});

describe('patchProjectContext', () => {
  it('should build SET clause for supplied fields only', async () => {
    const { db, prepared } = createMockDb();
    // patch call does UPDATE then getProjectContext (SELECT)
    prepared.first.mockResolvedValueOnce(fakeRow({ name: 'Renamed', stage: 5 }));

    const result = await patchProjectContext(db, 'ctx-1', 'user-a', {
      name: 'Renamed',
      stage: 5,
    });

    expect(result).not.toBeNull();
    expect(result!.name).toBe('Renamed');
    expect(result!.stage).toBe(5);
    // prepare called 2x: UPDATE + SELECT readback
    expect(db.prepare).toHaveBeenCalledTimes(2);
  });

  it('should return current record when patch is empty', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow());

    const result = await patchProjectContext(db, 'ctx-1', 'user-a', {});

    expect(result).not.toBeNull();
    // Only SELECT, no UPDATE
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it('should JSON-stringify JSON columns', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow());

    await patchProjectContext(db, 'ctx-1', 'user-a', {
      standards: ['IEEE-485', 'EN-50272-2'],
    });

    // The bind call for UPDATE should include stringified JSON
    expect(prepared.bind).toHaveBeenCalledWith(
      JSON.stringify(['IEEE-485', 'EN-50272-2']),
      'ctx-1',
      'user-a',
    );
  });

  // EBATT-327 S1 monotonic stage (SQL MAX); EBATT-545 S2: stageStatuses dropped, layout basis

  it('should write stage = MAX(stage, ?) for a stage patch (SPEC §5 S1 case 5)', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow({ stage: 5 }));

    await patchProjectContext(db, 'ctx-1', 'user-a', { stage: 3 });

    // EBATT-545: no pre-read SELECT → prepare called 2x
    // (UPDATE + readback SELECT).
    expect(db.prepare).toHaveBeenCalledTimes(2);
    const updateCall = (
      db.prepare as ReturnType<typeof vi.fn>
    ).mock.calls.find(
      (c) =>
        typeof c[0] === 'string' &&
        (c[0] as string).startsWith('UPDATE project_contexts SET'),
    );
    expect(updateCall).toBeDefined();
    expect(updateCall![0]).toContain('stage = MAX(stage, ?)');
    // The lower stage value 3 is bound; the SQL MAX keeps the stored 5.
    expect(prepared.bind).toHaveBeenCalledWith(3, 'ctx-1', 'user-a');
  });

  it('should ignore a client stageStatuses map and run no UPDATE when it is the only key (D5)', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow());

    const statusPatch: Partial<Record<WorkflowStage, StageStatus>> = { 4: 'complete' };
    await patchProjectContext(db, 'ctx-1', 'user-a', {
      stageStatuses: statusPatch as Record<WorkflowStage, StageStatus>,
    });

    // Only the readback SELECT ran.
    expect(db.prepare).toHaveBeenCalledTimes(1);
    const sqls = vi.mocked(db.prepare).mock.calls.map((c) => c[0]);
    expect(sqls.some((sql) => sql.startsWith('UPDATE'))).toBe(false);
  });

  it('should return null when a stageStatuses-only patch targets a missing row', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(null); // readback finds no row

    const statusPatch: Partial<Record<WorkflowStage, StageStatus>> = { 4: 'complete' };
    const result = await patchProjectContext(db, 'ctx-x', 'user-a', {
      stageStatuses: statusPatch as Record<WorkflowStage, StageStatus>,
    });

    expect(result).toBeNull();
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it('should write the stage and drop stageStatuses when both are patched (D5)', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow({ stage: 5 }));

    const statusPatch: Partial<Record<WorkflowStage, StageStatus>> = { 9: 'stale' };
    await patchProjectContext(db, 'ctx-1', 'user-a', {
      stage: 5,
      stageStatuses: statusPatch as Record<WorkflowStage, StageStatus>,
    });

    const sql = updateSql(db);
    expect(sql).toContain('stage = MAX(stage, ?)');
    expect(sql).not.toContain('stage_statuses_json');
    expect(prepared.bind).toHaveBeenCalledWith(5, 'ctx-1', 'user-a');
  });

  it('should stamp the layout basis from the stored pair on a layout write', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow());

    const placements = [{ rackId: 'r1' }];
    await patchProjectContext(db, 'ctx-1', 'user-a', { cabinetPlacements: placements });

    expect(updateSql(db)).toContain(
      "layout_basis_json = json_array(NULLIF(ieee485_result_json, 'null'), NULLIF(selected_battery_json, 'null'))",
    );
    expect(prepared.bind).toHaveBeenCalledWith(JSON.stringify(placements), 'ctx-1', 'user-a');
  });

  it('should bind a pair member the same patch writes into the layout basis', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow());

    const placements = [{ rackId: 'r1' }];
    const ieee485Result = { requiredCellCapacity: 400 };
    await patchProjectContext(db, 'ctx-1', 'user-a', {
      cabinetPlacements: placements,
      ieee485Result,
    });

    expect(updateSql(db)).toContain(
      "json_array(NULLIF(?, 'null'), NULLIF(selected_battery_json, 'null'))",
    );
    const placementsJson = JSON.stringify(placements);
    const ieeeJson = JSON.stringify(ieee485Result);
    expect(prepared.bind).toHaveBeenCalledWith(
      placementsJson,
      ieeeJson,
      ieeeJson,
      'ctx-1',
      'user-a',
    );
  });

  it('should clear the layout basis when the layout is emptied', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow());

    await patchProjectContext(db, 'ctx-1', 'user-a', { cabinetPlacements: [] });

    expect(updateSql(db)).toContain('layout_basis_json = NULL');
  });
});

describe('deleteProjectContext', () => {
  it('should return true when row deleted', async () => {
    const { db } = createMockDb();
    const result = await deleteProjectContext(db, 'ctx-1', 'user-a');
    expect(result).toBe(true);
  });

  it('should return false when no row matched', async () => {
    const { db, prepared } = createMockDb();
    prepared.run.mockResolvedValueOnce({ success: true, meta: { changes: 0 } });

    const result = await deleteProjectContext(db, 'ctx-1', 'user-b');
    expect(result).toBe(false);
  });
});

describe('archiveProjectContext / restoreProjectContext', () => {
  it('should return true when archive succeeds', async () => {
    const { db } = createMockDb();
    const result = await archiveProjectContext(db, 'ctx-1', 'user-a');
    expect(result).toBe(true);
  });

  it('should return false when already archived', async () => {
    const { db, prepared } = createMockDb();
    prepared.run.mockResolvedValueOnce({ success: true, meta: { changes: 0 } });

    const result = await archiveProjectContext(db, 'ctx-1', 'user-a');
    expect(result).toBe(false);
  });

  it('should return true when restore succeeds', async () => {
    const { db } = createMockDb();
    const result = await restoreProjectContext(db, 'ctx-1', 'user-a');
    expect(result).toBe(true);
  });
});

describe('granular update helpers', () => {
  it('updateStage should bind stage + id + userId and write no stage status', async () => {
    const { db, prepared } = createMockDb();
    const result = await updateStage(db, 'ctx-1', 'user-a', 7);
    expect(result).toBe(true);
    expect(prepared.bind).toHaveBeenCalledWith(7, 'ctx-1', 'user-a');
    expect(vi.mocked(db.prepare).mock.calls[0][0]).not.toContain('stage_statuses_json');
  });

  it('updateIeee485Result should JSON-stringify the result', async () => {
    const { db, prepared } = createMockDb();
    const calcResult = { capacity: 200, voltage: 48 };
    await updateIeee485Result(db, 'ctx-1', 'user-a', calcResult);
    expect(prepared.bind).toHaveBeenCalledWith(
      JSON.stringify(calcResult),
      'ctx-1',
      'user-a',
    );
  });

  it('updateSelectedBattery should JSON-stringify', async () => {
    const { db, prepared } = createMockDb();
    const battery = {
      batteryId: 'bat-1',
      userBatteryId: null,
      quantity: 4,
      seriesGroups: 2,
      parallelGroups: 1,
    };
    await updateSelectedBattery(db, 'ctx-1', 'user-a', battery);
    expect(prepared.bind).toHaveBeenCalledWith(
      JSON.stringify(battery),
      'ctx-1',
      'user-a',
    );
  });

  it('updateRoomDimensions should JSON-stringify', async () => {
    const { db, prepared } = createMockDb();
    const dims = { lengthM: 6, widthM: 4, heightM: 3 };
    await updateRoomDimensions(db, 'ctx-1', 'user-a', dims);
    expect(prepared.bind).toHaveBeenCalledWith(
      JSON.stringify(dims),
      'ctx-1',
      'user-a',
    );
  });
});

describe('org scope (EBATT-673 Sprint 2)', () => {
  const TEAM_SCOPE = {
    kind: 'org' as const,
    userId: 'u-b',
    orgId: 'org_kereru',
    role: 'member' as const,
    projectAccess: 'team' as const,
  };
  const VIEWER_SCOPE = { ...TEAM_SCOPE, role: 'viewer' as const };

  it('should bind org_kereru and the member id for a team list', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce({ count: 0 });

    await listProjectContexts(db, TEAM_SCOPE, { includeArchived: false, limit: 20, offset: 5 });

    expect(prepared.bind).toHaveBeenNthCalledWith(1, 'org_kereru', 'u-b', 'u-b');
    expect(prepared.bind).toHaveBeenNthCalledWith(2, 'org_kereru', 'u-b', 'u-b', 20, 5);
    const listSql = vi
      .mocked(db.prepare)
      .mock.calls.map((c) => c[0])
      .find((sql) => sql.includes('ORDER BY updated_at DESC'));
    expect(listSql).toContain('EXISTS (SELECT 1 FROM memberships psm');
    expect(listSql).toContain('project_contexts.org_id = ?');
  });

  it('should bind the org read clause for getProjectContext', async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValueOnce(fakeRow());

    await getProjectContext(db, 'ctx-1', TEAM_SCOPE);

    expect(prepared.bind).toHaveBeenCalledWith('ctx-1', 'org_kereru', 'u-b', 'u-b');
    expect(vi.mocked(db.prepare).mock.calls[0][0]).toContain('pc.org_id = ?');
  });

  it('should return null without a read-back when the write clause changes no row', async () => {
    const { db, prepared } = createMockDb();
    prepared.run.mockResolvedValueOnce({ success: true, meta: { changes: 0 } });

    const result = await patchProjectContext(db, 'ctx-1', VIEWER_SCOPE, { name: 'Nope' });

    expect(result).toBeNull();
    // Only the UPDATE ran; the read-back would be a second prepare.
    expect(db.prepare).toHaveBeenCalledTimes(1);
    // The viewer's write clause is `(0)` with no params, so only the SET value and the id bind.
    expect(prepared.bind).toHaveBeenCalledWith('Nope', 'ctx-1');
  });

  it('should use the write clause (psm.role IN) for delete, archive and restore', async () => {
    const { db } = createMockDb();

    await deleteProjectContext(db, 'ctx-1', TEAM_SCOPE);
    await archiveProjectContext(db, 'ctx-1', TEAM_SCOPE);
    await restoreProjectContext(db, 'ctx-1', TEAM_SCOPE);

    const sqls = vi.mocked(db.prepare).mock.calls.map((c) => c[0]);
    expect(sqls).toHaveLength(3);
    for (const sql of sqls) {
      expect(sql).toContain("psm.role IN ('owner', 'admin', 'member')");
    }
  });

  it('should bind org_id for an org scope and null for a string caller', async () => {
    const orgDb = createMockDb();
    orgDb.prepared.first.mockResolvedValueOnce(fakeRow());
    await createProjectContext(orgDb.db, TEAM_SCOPE, 'ebatt', { name: 'Team', projectType: 'battery' });
    const orgInsert = vi.mocked(orgDb.prepared.bind).mock.calls[0];
    expect(orgInsert[orgInsert.length - 1]).toBe('org_kereru');
    expect(orgInsert[2]).toBe('u-b');

    const stringDb = createMockDb();
    stringDb.prepared.first.mockResolvedValueOnce(fakeRow());
    await createProjectContext(stringDb.db, 'u-a', 'ebatt', { name: 'Mine', projectType: 'battery' });
    const stringInsert = vi.mocked(stringDb.prepared.bind).mock.calls[0];
    expect(stringInsert[stringInsert.length - 1]).toBeNull();
  });

  it('should refuse to create for a viewer scope', async () => {
    const { db } = createMockDb();

    await expect(
      createProjectContext(db, VIEWER_SCOPE, 'ebatt', { name: 'Nope', projectType: 'battery' }),
    ).rejects.toThrow('createProjectContext: scope may not create projects');
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('should keep queries.ts under 300 lines and stop exporting getProjectCode', async () => {
    const file = readFileSync(join(process.cwd(), 'src/lib/project-context/queries.ts'), 'utf-8');
    expect(file.split('\n').length).toBeLessThan(300);
    const mod = await import('@/lib/project-context/queries');
    expect('getProjectCode' in mod).toBe(false);
  });
});
