/**
 * EBATT-535 Sprint 1: storage for D8 sizing inputs and per-field requirements
 * provenance — camelToColumn mapping, hydrate() defaults, and the currency rule
 * (a provenance entry survives only while the field still holds its value).
 */
import { describe, it, expect } from 'vitest';
import { hydrate, isJsonColumn, camelToColumn } from '@/lib/project-context/hydrate';
import type { ProjectContextRow } from '@/lib/project-context/hydrate';
import {
  EMPTY_SIZING_INPUTS,
  REQUIREMENT_FIELDS,
  SIZING_INPUT_FIELDS,
} from '@/lib/project-context/requirement-fields';

const AT = '2026-09-29T00:00:00.000Z';

/** Minimal cast row: absent JSON columns hydrate to their fallbacks. New columns omitted (pre-0075 shape). */
function makeRow(overrides: Partial<ProjectContextRow> = {}): ProjectContextRow {
  return {
    id: 'ctx-1', user_id: 'user-a', name: 'Test Project', stage: 1, project_type: 'battery',
    application: null, system_voltage_v: null, backup_time_minutes: null, temperature_range_json: null,
    redundancy: null, chemistry_preference: null, ...overrides,
  } as ProjectContextRow;
}

describe('requirements provenance storage — EBATT-535 Sprint 1', () => {
  it('should map both new fields to _json columns that the generic PATCH serialises (T1-1)', () => {
    expect(camelToColumn.sizingInputs).toBe('sizing_inputs_json');
    expect(camelToColumn.requirementsProvenance).toBe('requirements_provenance_json');
    expect(isJsonColumn('sizing_inputs_json')).toBe(true);
    expect(isJsonColumn('requirements_provenance_json')).toBe(true);
  });

  it('should hydrate empty sizing inputs and no provenance when the columns are absent or NULL (T1-2)', () => {
    for (const row of [makeRow(), makeRow({ sizing_inputs_json: null, requirements_provenance_json: null })]) {
      const project = hydrate(row);
      expect(project.sizingInputs).toEqual(EMPTY_SIZING_INPUTS);
      expect(project.requirementsProvenance).toEqual({});
    }
  });

  it('should overlay stored sizing inputs on the empty value (T1-3)', () => {
    const project = hydrate(makeRow({ sizing_inputs_json: '{"agingFactor":1.25}' }));
    expect(project.sizingInputs).toEqual({ ...EMPTY_SIZING_INPUTS, agingFactor: 1.25 });
  });

  it('should fall back to the defaults without throwing when either column holds malformed JSON (T1-4)', () => {
    const project = hydrate(makeRow({ sizing_inputs_json: '{bad', requirements_provenance_json: 'not json' }));
    expect(project.sizingInputs).toEqual(EMPTY_SIZING_INPUTS);
    expect(project.requirementsProvenance).toEqual({});
  });

  it('should fall back to the defaults without throwing when either column holds non-object JSON (T1-4b)', () => {
    const project = hydrate(makeRow({ sizing_inputs_json: '[1,2]', requirements_provenance_json: 'null' }));
    expect(project.sizingInputs).toEqual(EMPTY_SIZING_INPUTS);
    expect(project.requirementsProvenance).toEqual({});
  });

  it('should keep provenance entries whose recorded value matches the current field value (T1-5)', () => {
    const stored = {
      systemVoltageV: { source: 'user', at: AT, value: 108 },
      temperatureRangeC: { source: 'spec:doc-1', at: AT, value: { min: 15, max: 30 } },
      agingFactor: { source: 'spec:doc-1', at: AT, value: 1.25 },
    };
    const project = hydrate(makeRow({
      system_voltage_v: 108,
      temperature_range_json: '{"min":15,"max":30}',
      sizing_inputs_json: '{"agingFactor":1.25}',
      requirements_provenance_json: JSON.stringify(stored),
    }));
    expect(project.requirementsProvenance).toEqual(stored);
  });

  it('should drop a provenance entry whose recorded value no longer matches the column (T1-6)', () => {
    const project = hydrate(makeRow({
      system_voltage_v: 110,
      backup_time_minutes: 480,
      requirements_provenance_json: JSON.stringify({
        systemVoltageV: { source: 'user', at: AT, value: 108 },
        backupTimeMinutes: { source: 'user', at: AT, value: 480 },
      }),
    }));
    expect(Object.keys(project.requirementsProvenance ?? {})).toEqual(['backupTimeMinutes']);
  });

  it('should drop entries that are not objects, lack a source, or name an unknown field (T1-7)', () => {
    const project = hydrate(makeRow({
      system_voltage_v: 108,
      backup_time_minutes: 480,
      requirements_provenance_json: JSON.stringify({
        systemVoltageV: 'x',
        backupTimeMinutes: { at: AT, value: 480 },
        roomDimensions: { source: 'user', at: AT, value: null },
      }),
    }));
    expect(project.requirementsProvenance).toEqual({});
  });

  it('should list 13 unique requirement fields and the sizing keys of the empty value (T1-8)', () => {
    expect(REQUIREMENT_FIELDS).toHaveLength(13);
    expect(new Set(REQUIREMENT_FIELDS).size).toBe(13);
    expect([...SIZING_INPUT_FIELDS]).toEqual(Object.keys(EMPTY_SIZING_INPUTS));
  });
});
