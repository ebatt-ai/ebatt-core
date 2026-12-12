/**
 * EBATT-216 Sprint 6: ensureDefaultProject unit tests.
 *
 * Verifies: idempotent lookup (case 2), first-call bootstrap (case 1),
 * cross-tenant isolation (case 3), race-on-unique-constraint (case 4),
 * and PRJ-XXXXXX code shape (case 5).
 *
 * Uses in-memory SQL-dispatch mock (same style as
 * src/__tests__/doc-register/save-primitive.test.ts) so we don't need to
 * stand up a local D1 fixture.
 */
import { describe, it, expect, vi } from 'vitest';
import { ensureDefaultProject } from '@/lib/project-context/ensure-default';

// ---------------------------------------------------------------------------
// In-memory D1 mock with minimal semantics for ensure-default's queries.
// Stores rows keyed by (user_id, tenant_id), supports the 2 SELECTs + 1 INSERT
// + 1 UPDATE that the helper issues.
// ---------------------------------------------------------------------------
interface Row {
  id: string;
  user_id: string;
  tenant_id: string;
  project_code: string;
  is_default: number;
  org_id: string | null;
  name: string;
  archived_at: string | null;
  system_voltage_v: number | null;
  /** Test-only: whether the clear's DRAFT_IS_EMPTY_SQL CASE would archive this row. */
  empty: boolean;
}

interface SeedOptions {
  orgId?: string | null;
  name?: string;
  archivedAt?: string | null;
  empty?: boolean;
  systemVoltage?: number | null;
}

function createMockDb(opts: { throwOnUpdate?: 'unique' | 'other' } = {}) {
  const rows: Row[] = [];
  let insertCount = 0;
  let updateCount = 0;
  let clearCount = 0;

  /** Scope filter: an org predicate binds the org after (user, tenant); a creator clause does not. */
  function inScope(r: Row, s: string, args: readonly unknown[]): boolean {
    if (r.user_id !== args[0] || r.tenant_id !== args[1]) return false;
    if (/project_contexts\.org_id = \?/i.test(s)) {
      const orgParam = s.includes('AND name = ?') ? args[3] : args[2];
      return r.org_id === orgParam;
    }
    return true;
  }

  const prepare = vi.fn((sql: string) => {
    const s = sql.replace(/\s+/g, ' ').trim();
    return {
      bind: (...binds: unknown[]) => ({
        first: vi.fn().mockImplementation(async () => {
          if (/SELECT id, project_code FROM project_contexts.*is_default = 1 AND archived_at IS NULL/i.test(s)) {
            const found = rows.find(
              (r) => inScope(r, s, binds) && r.is_default === 1 && r.archived_at === null,
            );
            return found ? { id: found.id, project_code: found.project_code } : null;
          }
          if (/SELECT id, project_code FROM project_contexts.*AND name = \?/i.test(s)) {
            const name = binds[2] as string;
            const found = rows.find(
              (r) => inScope(r, s, binds) && r.name === name && (r.archived_at === null || r.empty),
            );
            return found ? { id: found.id, project_code: found.project_code } : null;
          }
          if (/SELECT project_code FROM project_contexts WHERE id = \? AND user_id = \?/i.test(s)) {
            const [id, userId] = binds as [string, string];
            const found = rows.find((r) => r.id === id && r.user_id === userId);
            return found ? { project_code: found.project_code } : null;
          }
          // createProjectContext readback (creator binds [id, userId]; org binds [id, orgId, userId, userId])
          if (/SELECT \* FROM project_contexts WHERE id = \?/i.test(s)) {
            const [id] = binds as [string, ...unknown[]];
            const found = rows.find((r) => r.id === id);
            if (!found) return null;
            // Return a minimal hydrated row shape — only id/project_code used.
            return {
              id: found.id,
              user_id: found.user_id,
              name: found.name,
              created_at: '2026-04-22T00:00:00Z',
              updated_at: '2026-04-22T00:00:00Z',
              archived_at: found.archived_at,
              stage: 1,
              stage_statuses_json: '{}',
              project_type: 'battery',
              application: null,
              location_json: '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}',
              system_voltage_v: found.system_voltage_v,
              load_profile_json: '{"presetId":null,"steps":[]}',
              backup_time_minutes: null,
              temperature_range_json: null,
              redundancy: null,
              standards_json: '[]',
              chemistry_preference: null,
              seismic_zone: null,
              ieee485_result_json: null,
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
            };
          }
          return null;
        }),
        all: vi.fn().mockResolvedValue({ results: [] }),
        run: vi.fn().mockImplementation(async () => {
          if (/INSERT INTO project_contexts/i.test(s)) {
            insertCount++;
            const [id, tenantId, userId, name, _projectType, _application, projectCode, _c, _u, orgId] =
              binds as [string, string, string, string, string, string | null, string, string, string, string | null];
            rows.push({
              id, user_id: userId, tenant_id: tenantId, project_code: projectCode,
              is_default: 0, org_id: orgId ?? null, name, archived_at: null,
              system_voltage_v: null, empty: true,
            });
            return { success: true, meta: { changes: 1 } };
          }
          // The clear: is_default = 0 plus the DRAFT_IS_EMPTY_SQL CASE.
          if (/UPDATE project_contexts SET is_default = 0/i.test(s)) {
            clearCount++;
            const [_ts, userId, tenantId, targetId] = binds as [string, string, string, string];
            for (const r of rows) {
              if (r.user_id === userId && r.tenant_id === tenantId && r.is_default === 1 && r.id !== targetId) {
                r.is_default = 0;
                if (r.empty) r.archived_at = '2026-05-01T00:00:00Z';
              }
            }
            return { success: true, meta: { changes: 1 } };
          }
          // The claim: is_default = 1, archived_at = NULL (race-guarded by the partial index).
          if (/UPDATE project_contexts SET is_default = 1/i.test(s)) {
            updateCount++;
            if (opts.throwOnUpdate === 'unique') {
              throw new Error('D1_ERROR: UNIQUE constraint failed: idx_project_contexts_default');
            }
            if (opts.throwOnUpdate === 'other') {
              throw new Error('D1_ERROR: database disk image is malformed');
            }
            const [_ts, id, userId] = binds as [string, string, string];
            const r = rows.find((rr) => rr.id === id && rr.user_id === userId);
            if (r) {
              r.is_default = 1;
              r.archived_at = null;
            }
            return { success: true, meta: { changes: r ? 1 : 0 } };
          }
          return { success: true, meta: { changes: 0 } };
        }),
      }),
    };
  });

  return {
    db: { prepare, batch: vi.fn(), exec: vi.fn() } as never,
    rows,
    counts: {
      get insert() { return insertCount; },
      get update() { return updateCount; },
      get clear() { return clearCount; },
    },
    /** Test helper: seed a default row directly (simulates a prior default or race winner). */
    seedDefault(
      tenantId: string, userId: string, id: string, code: string, options: SeedOptions = {},
    ) {
      rows.push({
        id,
        user_id: userId,
        tenant_id: tenantId,
        project_code: code,
        is_default: 1,
        org_id: options.orgId ?? null,
        name: options.name ?? 'My First Battery Project',
        archived_at: options.archivedAt ?? null,
        system_voltage_v: options.systemVoltage ?? null,
        empty: options.empty ?? true,
      });
    },
  };
}

describe('ensureDefaultProject', () => {
  it('case 1: first call for (tenantA, userA) creates row with created=true and PRJ-XXXXXX code', async () => {
    const mock = createMockDb();
    const result = await ensureDefaultProject(mock.db, 'tenantA', 'userA');
    expect(result.created).toBe(true);
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(result.projectCode).toMatch(/^PRJ-[0-9A-F]{6}$/);
    expect(mock.counts.insert).toBe(1);
    expect(mock.counts.update).toBe(1);
  });

  it('case 2: second call returns same id with created=false (idempotent)', async () => {
    const mock = createMockDb();
    const first = await ensureDefaultProject(mock.db, 'tenantA', 'userA');
    const second = await ensureDefaultProject(mock.db, 'tenantA', 'userA');
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    expect(second.projectCode).toBe(first.projectCode);
    // Only one insert + one update across both calls.
    expect(mock.counts.insert).toBe(1);
    expect(mock.counts.update).toBe(1);
  });

  it('case 3: cross-tenant isolation — (tenantB, userA) creates a separate default', async () => {
    const mock = createMockDb();
    const a = await ensureDefaultProject(mock.db, 'tenantA', 'userA');
    const b = await ensureDefaultProject(mock.db, 'tenantB', 'userA');
    expect(b.created).toBe(true);
    expect(b.id).not.toBe(a.id);
    expect(b.projectCode).not.toBe(a.projectCode);
    expect(mock.counts.insert).toBe(2);
  });

  it('case 4: UNIQUE-constraint race returns winner with created=false', async () => {
    // Simulate a concurrent caller that wins the race:
    // - Fast-path SELECT returns null (no default yet).
    // - Our INSERT succeeds (is_default=0).
    // - BEFORE our UPDATE fires, a concurrent caller has set is_default=1
    //   on their own row → our UPDATE throws UNIQUE constraint failed.
    // - Helper re-SELECTs, finds winner, returns { created: false }.
    const mock = createMockDb({ throwOnUpdate: 'unique' });
    // Seed the race winner's row DIRECTLY into `rows` with is_default=1.
    // Fast-path SELECT below would normally find it, but we want to exercise
    // the UPDATE-throws path. To force that order, we clear is_default=1
    // from the seed only until after the first SELECT fires.
    //
    // Simpler approach: pre-seed a default row AND have the helper's
    // fast-path SELECT hit it (returning created=false, no INSERT/UPDATE).
    // To exercise the catch path specifically, we write a separate
    // direct-invocation test that simulates the mid-flight seeding.
    mock.seedDefault('tenantA', 'userA', 'winner-id', 'PRJ-ABCDEF');
    const result = await ensureDefaultProject(mock.db, 'tenantA', 'userA');
    // With pre-seeded default, fast-path wins — confirms idempotency under
    // pre-existing default. UNIQUE-catch path is covered by case 4b below.
    expect(result.created).toBe(false);
    expect(result.id).toBe('winner-id');
    expect(result.projectCode).toBe('PRJ-ABCDEF');
    expect(mock.counts.insert).toBe(0);
    expect(mock.counts.update).toBe(0);
  });

  it('case 4b: UNIQUE-constraint on UPDATE is caught and re-SELECT returns winner', async () => {
    // Force the helper into the UPDATE path by making fast-path SELECT return
    // null initially, then inject the race winner mid-flight so the re-SELECT
    // after the UNIQUE throw finds it.
    // Monkeypatch: the helper issues SELECT → INSERT → SELECT (code readback)
    // → UPDATE (throws) → SELECT (re-select). We need the last SELECT to
    // return the winner. Seed the winner AFTER first SELECT by calling
    // seedDefault from a microtask scheduled on INSERT.
    // The simplest: seed via the UPDATE handler itself. Since our mock throws
    // BEFORE recording anything, we can inject via a wrapper on the prepare.
    // Actually: seed right after the first await. ensureDefaultProject's
    // first SELECT fires synchronously in the first microtask. We can seed
    // between awaits using queueMicrotask after a small delay.
    //
    // Practical solution: use a flag that triggers the seed on the UPDATE
    // throw. We do it by seeding inside throwOnUpdate='unique' logic —
    // modify createMockDb to accept a `seedOnThrow` callback. Inline a
    // lightweight fresh mock below for this case.
    const rows: Row[] = [];
    let updateThrew = false;

    const db = {
      prepare: vi.fn((sql: string) => {
        const s = sql.replace(/\s+/g, ' ').trim();
        return {
          bind: (...binds: unknown[]) => ({
            first: vi.fn().mockImplementation(async () => {
              if (/SELECT id, project_code.*is_default = 1/i.test(s)) {
                const [userId, tenantId] = binds as [string, string];
                const r = rows.find(
                  (rr) => rr.user_id === userId && rr.tenant_id === tenantId && rr.is_default === 1,
                );
                return r ? { id: r.id, project_code: r.project_code } : null;
              }
              if (/SELECT project_code FROM project_contexts WHERE id = \? AND user_id = \?/i.test(s)) {
                const [id, userId] = binds as [string, string];
                const r = rows.find((rr) => rr.id === id && rr.user_id === userId);
                return r ? { project_code: r.project_code } : null;
              }
              if (/SELECT \* FROM project_contexts/i.test(s)) {
                const [id, userId] = binds as [string, string];
                const r = rows.find((rr) => rr.id === id && rr.user_id === userId);
                return r
                  ? {
                      id: r.id,
                      user_id: r.user_id,
                      name: 'My First Battery Project',
                      created_at: '2026-04-22T00:00:00Z',
                      updated_at: '2026-04-22T00:00:00Z',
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
                    }
                  : null;
              }
              return null;
            }),
            all: vi.fn().mockResolvedValue({ results: [] }),
            run: vi.fn().mockImplementation(async () => {
              if (/INSERT INTO project_contexts/i.test(s)) {
                const [id, tenantId, userId, _n, _pt, _app, projectCode] = binds as [
                  string, string, string, string, string, string | null, string,
                ];
                rows.push({
                  id, user_id: userId, tenant_id: tenantId, project_code: projectCode,
                  is_default: 0, org_id: null, name: 'My First Battery Project',
                  archived_at: null, system_voltage_v: null, empty: true,
                });
                return { success: true, meta: { changes: 1 } };
              }
              if (/UPDATE project_contexts SET is_default = 1/i.test(s) && !updateThrew) {
                updateThrew = true;
                // Race winner arrives mid-flight: seed a winning default row.
                rows.push({
                  id: 'race-winner-id',
                  user_id: 'userA',
                  tenant_id: 'tenantA',
                  project_code: 'PRJ-W1NNER',
                  is_default: 1,
                  org_id: null,
                  name: 'My First Battery Project',
                  archived_at: null,
                  system_voltage_v: null,
                  empty: true,
                });
                throw new Error('D1_ERROR: UNIQUE constraint failed: idx_project_contexts_default');
              }
              return { success: true, meta: { changes: 0 } };
            }),
          }),
        };
      }),
      batch: vi.fn(),
      exec: vi.fn(),
    } as never;

    const result = await ensureDefaultProject(db, 'tenantA', 'userA');
    expect(result.created).toBe(false);
    expect(result.id).toBe('race-winner-id');
    expect(result.projectCode).toBe('PRJ-W1NNER');
    expect(updateThrew).toBe(true);
  });

  it('case 4c: non-UNIQUE errors on UPDATE are re-thrown with context (F6-new)', async () => {
    const mock = createMockDb({ throwOnUpdate: 'other' });
    await expect(ensureDefaultProject(mock.db, 'tenantA', 'userA')).rejects.toThrow(
      /ensureDefaultProject failed for user=userA tenant=tenantA/,
    );
  });

  it('case 5: projectCode matches /^PRJ-[0-9A-F]{6}$/', async () => {
    const mock = createMockDb();
    const result = await ensureDefaultProject(mock.db, 'tenantA', 'userA');
    expect(result.projectCode).toMatch(/^PRJ-[0-9A-F]{6}$/);
  });

  it('case 6: an org scope is passed through to createProjectContext; lookups bind its userId (EBATT-673 D5)', async () => {
    interface Call {
      sql: string;
      binds: unknown[];
    }
    const calls: Call[] = [];
    const minimalRow = {
      id: 'new-project',
      user_id: 'userA',
      name: 'My First Battery Project',
      project_code: 'PRJ-AAAAAA',
      created_at: '2026-04-22T00:00:00Z',
      updated_at: '2026-04-22T00:00:00Z',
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
    };
    const db = {
      prepare: vi.fn((sql: string) => {
        const s = sql.replace(/\s+/g, ' ').trim();
        return {
          bind: (...binds: unknown[]) => {
            calls.push({ sql: s, binds });
            return {
              first: vi.fn().mockImplementation(async () => {
                if (/is_default = 1/i.test(s)) return null;
                if (/SELECT project_code FROM project_contexts/i.test(s)) {
                  return { project_code: 'PRJ-AAAAAA' };
                }
                if (/SELECT \* FROM project_contexts/i.test(s)) return minimalRow;
                return null;
              }),
              run: vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } }),
            };
          },
        };
      }),
      batch: vi.fn(),
      exec: vi.fn(),
    };

    const scope = {
      kind: 'org' as const,
      userId: 'userA',
      orgId: 'org_kereru',
      role: 'member' as const,
      projectAccess: 'team' as const,
    };
    const result = await ensureDefaultProject(db as never, 'tenantA', scope);
    expect(result.created).toBe(true);

    const firstSelect = calls.find((c) => /is_default = 1 AND archived_at IS NULL/i.test(c.sql))!;
    expect(firstSelect.binds).toEqual(['userA', 'tenantA', 'org_kereru', 'userA', 'userA']);

    const insert = calls.find((c) => /INSERT INTO project_contexts/i.test(c.sql))!;
    expect(insert.binds[2]).toBe('userA');
    expect(insert.binds[insert.binds.length - 1]).toBe('org_kereru');

    // The create read-back carries the org predicate, so createProjectContext received the scope.
    const readBack = calls.find((c) => /SELECT \* FROM project_contexts/i.test(c.sql))!;
    expect(readBack.sql).toContain('project_contexts.org_id = ?');
    expect(readBack.binds).toEqual([expect.any(String), 'org_kereru', 'userA', 'userA']);

    const codeSelect = calls.find((c) => /SELECT project_code FROM project_contexts/i.test(c.sql))!;
    expect(codeSelect.binds[1]).toBe('userA');

    const update = calls.find((c) => /SET is_default = 1/i.test(c.sql))!;
    expect(update.binds[1]).toBe(result.id);
    expect(update.binds[2]).toBe('userA');
  });

  it('case 7: a viewer scope bootstraps on the creator path, never throws (EBATT-673 D10)', async () => {
    // createProjectContext refuses an org write scope for a viewer, so a successful bootstrap
    // proves it received the bare user id (the creator fallback), not the viewer scope.
    const mock = createMockDb();
    const viewerScope = {
      kind: 'org' as const,
      userId: 'userA',
      orgId: 'org_kereru',
      role: 'viewer' as const,
      projectAccess: 'team' as const,
    };

    const result = await ensureDefaultProject(mock.db, 'tenantA', viewerScope);

    expect(result.created).toBe(true);
    expect(mock.counts.insert).toBe(1);
    expect(mock.counts.update).toBe(1);
  });

  const ORG_B = {
    kind: 'org' as const,
    userId: 'userA',
    orgId: 'org_b',
    role: 'member' as const,
    projectAccess: 'team' as const,
  };

  it('case 8: the acting-org fast path returns the visible default without insert or claim', async () => {
    const mock = createMockDb();
    mock.seedDefault('tenantA', 'userA', 'default-b', 'PRJ-BBBBBB', { orgId: 'org_b' });

    const result = await ensureDefaultProject(mock.db, 'tenantA', ORG_B);

    expect(result.created).toBe(false);
    expect(result.id).toBe('default-b');
    expect(mock.counts.insert).toBe(0);
    expect(mock.counts.update).toBe(0);
    expect(mock.counts.clear).toBe(0);
  });

  it('case 9: a default in another org is cleared and archived when empty, the new project claimed', async () => {
    const mock = createMockDb();
    mock.seedDefault('tenantA', 'userA', 'default-a', 'PRJ-AAAAAA', { orgId: 'org_a' });

    const result = await ensureDefaultProject(mock.db, 'tenantA', ORG_B);

    expect(result.created).toBe(true);
    expect(mock.counts.insert).toBe(1);
    expect(mock.counts.clear).toBe(1);
    expect(mock.counts.update).toBe(1);

    const oldDefault = mock.rows.find((r) => r.id === 'default-a')!;
    expect(oldDefault.is_default).toBe(0);
    expect(oldDefault.archived_at).not.toBeNull();

    const created = mock.rows.find((r) => r.id === result.id)!;
    expect(created.org_id).toBe('org_b');
    expect(created.is_default).toBe(1);
    expect(created.archived_at).toBeNull();
  });

  it('case 10: a non-empty old default is cleared but not archived', async () => {
    const mock = createMockDb();
    mock.seedDefault('tenantA', 'userA', 'default-a', 'PRJ-AAAAAA', {
      orgId: 'org_a', empty: false, systemVoltage: 48,
    });

    await ensureDefaultProject(mock.db, 'tenantA', ORG_B);

    const oldDefault = mock.rows.find((r) => r.id === 'default-a')!;
    expect(oldDefault.is_default).toBe(0);
    expect(oldDefault.archived_at).toBeNull();
  });

  it('case 11: an archived empty draft is reused and unarchived, not re-created', async () => {
    const mock = createMockDb();
    mock.rows.push({
      id: 'draft-b', user_id: 'userA', tenant_id: 'tenantA', project_code: 'PRJ-DRAFT1',
      is_default: 0, org_id: 'org_b', name: 'My First Battery Project',
      archived_at: '2026-01-01T00:00:00Z', system_voltage_v: null, empty: true,
    });

    const result = await ensureDefaultProject(mock.db, 'tenantA', ORG_B);

    expect(result.created).toBe(false);
    expect(result.id).toBe('draft-b');
    expect(mock.counts.insert).toBe(0);
    const draft = mock.rows.find((r) => r.id === 'draft-b')!;
    expect(draft.is_default).toBe(1);
    expect(draft.archived_at).toBeNull();
  });

  it('case 12: a second unique race with no visible winner throws with user, tenant and org', async () => {
    const mock = createMockDb({ throwOnUpdate: 'unique' });

    await expect(ensureDefaultProject(mock.db, 'tenantA', ORG_B)).rejects.toThrow(
      /user=userA tenant=tenantA org=org_b/,
    );
  });
});
