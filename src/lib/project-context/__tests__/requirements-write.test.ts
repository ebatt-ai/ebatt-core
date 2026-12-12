/**
 * EBATT-535 Sprint 2: RequirementsWriteSchema validation and the library write
 * path (buildRequirementsPatch, writeProjectRequirements) — merge, provenance,
 * no stage writes (D5), and a provenance round trip through hydrate().
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { D1Database } from '@/lib/cloudflare-types';
import { hydrate, isJsonColumn, camelToColumn } from '@/lib/project-context/hydrate';
import type { ProjectContextRow } from '@/lib/project-context/hydrate';
import { EMPTY_SIZING_INPUTS, REQUIREMENT_FIELDS } from '@/lib/project-context/requirement-fields';
import {
  ProjectContextPatchSchema,
  RequirementValuesSchema,
  RequirementsWriteSchema,
} from '@/lib/project-context/schemas';
import { buildRequirementsPatch, writeProjectRequirements } from '@/lib/project-context/requirements';
import { patchProjectContext } from '@/lib/project-context/queries';

vi.mock('@/lib/project-context/queries', () => ({ patchProjectContext: vi.fn() }));

const NOW = '2026-09-29T00:00:00.000Z';
const BASE = { values: { systemVoltageV: 108 }, source: 'user' };

/** The 13-field oracle body values (SPEC §8.A.1; the probe copy ships in Sprint 3). */
const FULL_VALUES = {
  application: 'substation',
  systemVoltageV: 108,
  backupTimeMinutes: 480,
  temperatureRangeC: { min: 15, max: 30 },
  chemistryPreference: 'VRLA',
  loadProfile: {
    presetId: null,
    steps: [
      { durationMinutes: 1, loadKw: 7.9, label: 'Standing + breaker trip' },
      { durationMinutes: 478, loadKw: 2.5, label: 'Standing load' },
      { durationMinutes: 1, loadKw: 13.3, label: 'Standing + breaker close' },
    ],
  },
  standards: ['IEEE-485'],
  redundancy: '2N',
  agingFactor: 1.25,
  endOfDischargeVpc: 1.85,
  designMarginFactor: 1.15,
  designLifeYears: 10,
  sizingTemperatureC: 15,
};

function makeRow(overrides: Record<string, unknown> = {}): ProjectContextRow {
  return {
    id: 'proj-1', user_id: 'user-1', name: 'Test Project', stage: 1, project_type: 'battery',
    application: null, system_voltage_v: null, backup_time_minutes: null, temperature_range_json: null,
    redundancy: null, chemistry_preference: null, ...overrides,
  } as ProjectContextRow;
}

function fakeDb(row: ProjectContextRow | null): D1Database {
  const first = vi.fn(async () => row);
  return { prepare: vi.fn(() => ({ bind: vi.fn(() => ({ first })) })) } as unknown as D1Database;
}

/** Apply a patch to a row the way patchProjectContext stores it (JSON columns stringified). */
function applyPatch(row: ProjectContextRow, patch: Record<string, unknown>): ProjectContextRow {
  const next: Record<string, unknown> = { ...row };
  for (const [key, value] of Object.entries(patch)) {
    const column = camelToColumn[key];
    next[column] = isJsonColumn(column) ? JSON.stringify(value) : value;
  }
  return next as unknown as ProjectContextRow;
}

describe('requirements write path — EBATT-535 Sprint 2', () => {
  beforeEach(() => vi.mocked(patchProjectContext).mockReset());

  it('should accept the full 13-field body (T2-1)', () => {
    expect(RequirementsWriteSchema.safeParse({ values: FULL_VALUES, source: 'spec:up-1' }).success).toBe(true);
  });

  it.each([
    ['empty values', { ...BASE, values: {} }],
    ['unknown value key', { ...BASE, values: { roomDimensions: { lengthM: 1, widthM: 1, heightM: 1 } } }],
    ['agingFactor above 2', { ...BASE, values: { agingFactor: 2.5 } }],
    ['designLifeYears above 50', { ...BASE, values: { designLifeYears: 51 } }],
    ['endOfDischargeVpc below 0.8', { ...BASE, values: { endOfDischargeVpc: 0.5 } }],
    ['source "model"', { ...BASE, source: 'model' }],
    ['source "spec:"', { ...BASE, source: 'spec:' }],
    ['fieldSources key with no value', { ...BASE, fieldSources: { agingFactor: 'user' } }],
    ['top-level extra key', { ...BASE, stage: 3 }],
  ])('should reject %s (T2-2)', (_label, body) => {
    expect(RequirementsWriteSchema.safeParse(body).success).toBe(false);
  });

  it('should expose exactly the 13 requirement fields as value keys (T2-3)', () => {
    expect(new Set(Object.keys(RequirementValuesSchema.shape))).toEqual(new Set(REQUIREMENT_FIELDS));
    expect(REQUIREMENT_FIELDS).toHaveLength(13);
  });

  it('should keep the generic PATCH schema rejecting the D8 keys (T2-4)', () => {
    expect(ProjectContextPatchSchema.safeParse({ sizingInputs: EMPTY_SIZING_INPUTS }).success).toBe(false);
    expect(ProjectContextPatchSchema.safeParse({ requirementsProvenance: {} }).success).toBe(false);
  });

  it('should merge sizing inputs and record provenance for saved fields only (T2-5)', () => {
    const chem = { source: 'user', at: '2026-01-01T00:00:00.000Z', value: 'VRLA' };
    const current = hydrate(makeRow({
      chemistry_preference: 'VRLA',
      sizing_inputs_json: '{"designLifeYears":10}',
      requirements_provenance_json: JSON.stringify({ chemistryPreference: chem }),
    }));
    const input = RequirementsWriteSchema.parse({ values: { systemVoltageV: 108, agingFactor: 1.25 }, source: 'spec:up-1' });
    const { patch, saved } = buildRequirementsPatch(current, input, NOW);
    expect(patch.systemVoltageV).toBe(108);
    expect(patch.sizingInputs).toEqual({ ...EMPTY_SIZING_INPUTS, agingFactor: 1.25, designLifeYears: 10 });
    expect(patch.requirementsProvenance).toEqual({
      systemVoltageV: { source: 'spec:up-1', at: NOW, value: 108 },
      agingFactor: { source: 'spec:up-1', at: NOW, value: 1.25 },
      chemistryPreference: chem,
    });
    expect(saved).toEqual(['systemVoltageV', 'agingFactor']);
  });

  it('should never write stage state, omit untouched sizing inputs, and scope fieldSources (T2-6)', () => {
    const current = hydrate(makeRow());
    const direct = buildRequirementsPatch(current, RequirementsWriteSchema.parse(BASE), NOW).patch;
    expect(direct).not.toHaveProperty('stage');
    expect(direct).not.toHaveProperty('stageStatuses');
    expect(direct).not.toHaveProperty('sizingInputs');
    const input = RequirementsWriteSchema.parse({
      values: { systemVoltageV: 108, agingFactor: 1.25 }, source: 'user', fieldSources: { agingFactor: 'calculator:ieee485' },
    });
    const { patch } = buildRequirementsPatch(current, input, NOW);
    expect(patch).not.toHaveProperty('stage');
    expect(patch).not.toHaveProperty('stageStatuses');
    expect(patch.requirementsProvenance?.agingFactor?.source).toBe('calculator:ieee485');
    expect(patch.requirementsProvenance?.systemVoltageV?.source).toBe('user');
  });

  it('should return null and not patch when the project is missing or not owned (T2-7)', async () => {
    const result = await writeProjectRequirements(fakeDb(null), 'proj-1', 'user-1', RequirementsWriteSchema.parse(BASE), NOW);
    expect(result).toBeNull();
    expect(patchProjectContext).not.toHaveBeenCalled();
  });

  it('should patch with the built patch, return {project, saved}, and round-trip provenance (T2-8)', async () => {
    const row = makeRow();
    const sentinel = hydrate(makeRow({ name: 'sentinel' }));
    vi.mocked(patchProjectContext).mockResolvedValue(sentinel);
    const input = RequirementsWriteSchema.parse({ values: FULL_VALUES, source: 'spec:up-1' });
    const db = fakeDb(row);
    const result = await writeProjectRequirements(db, 'proj-1', 'user-1', input, NOW);
    const { patch, saved } = buildRequirementsPatch(hydrate(row), input, NOW);
    expect(patchProjectContext).toHaveBeenCalledTimes(1);
    expect(patchProjectContext).toHaveBeenCalledWith(db, 'proj-1', 'user-1', patch);
    expect(result).toEqual({ project: sentinel, saved });
    const stored = applyPatch(row, patch);
    expect(hydrate(stored).requirementsProvenance).toEqual(patch.requirementsProvenance);
    expect(Object.keys(hydrate(stored).requirementsProvenance ?? {})).toHaveLength(13);
    // A null write keeps its entry current too.
    const nulled = buildRequirementsPatch(hydrate(stored), RequirementsWriteSchema.parse({ values: { systemVoltageV: null }, source: 'user' }), NOW);
    expect(hydrate(applyPatch(stored, nulled.patch)).requirementsProvenance?.systemVoltageV).toEqual({ source: 'user', at: NOW, value: null });
  });
});
