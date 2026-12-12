/**
 * Tests for field templates and merge logic.
 * Covers: template registry, IEEE 485 template fields,
 * merge/override behavior, and unknown template handling.
 */
import { describe, it, expect } from 'vitest';
import {
  getTemplate,
  mergeFields,
  IEEE485_SIZING_TEMPLATE,
} from '../lib/ai/tools/input-templates';
import type { FieldSpec } from '../lib/ai/tools/input-tools';

describe('getTemplate', () => {
  it('should return IEEE 485 sizing template for "ieee485_sizing"', () => {
    const tmpl = getTemplate('ieee485_sizing');
    expect(tmpl).not.toBeNull();
    expect(tmpl!.name).toBe('ieee485_sizing');
  });

  it('should return null for unknown template name', () => {
    expect(getTemplate('nonexistent')).toBeNull();
  });

  it('should return null for empty string', () => {
    expect(getTemplate('')).toBeNull();
  });
});

describe('IEEE485_SIZING_TEMPLATE', () => {
  it('should have 11 fields', () => {
    expect(IEEE485_SIZING_TEMPLATE.fields).toHaveLength(11);
  });

  it('should have a description', () => {
    expect(IEEE485_SIZING_TEMPLATE.description).toBeTruthy();
  });

  it('should contain all expected field IDs', () => {
    const ids = IEEE485_SIZING_TEMPLATE.fields.map((f) => f.id);
    expect(ids).toEqual([
      'systemVoltage',
      'batteryType',
      'industry',
      'temperature',
      'designMargin',
      'totalLoadWatts',
      'autonomyMinutes',
      'loadType',
      'momentaryLoadWatts',
      'momentaryDurationSeconds',
      'agingFactor',
    ]);
  });

  it('every field should have id, label, and type', () => {
    for (const field of IEEE485_SIZING_TEMPLATE.fields) {
      expect(field.id).toBeTruthy();
      expect(field.label).toBeTruthy();
      expect(field.type).toMatch(/^(text|number|select)$/);
    }
  });

  it('select fields should have non-empty options arrays', () => {
    const selectFields = IEEE485_SIZING_TEMPLATE.fields.filter(
      (f) => f.type === 'select',
    );
    expect(selectFields.length).toBeGreaterThan(0);
    for (const field of selectFields) {
      expect(field.options).toBeDefined();
      expect(field.options!.length).toBeGreaterThan(0);
    }
  });

  it('systemVoltage should have 5 standard voltage options', () => {
    const sv = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'systemVoltage',
    )!;
    expect(sv.type).toBe('select');
    expect(sv.options).toHaveLength(5);
    const values = sv.options!.map((o) => o.value);
    expect(values).toEqual(['48', '110', '125', '250', '400']);
  });

  it('batteryType should have 4 chemistry options', () => {
    const bt = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'batteryType',
    )!;
    expect(bt.options).toHaveLength(4);
    const values = bt.options!.map((o) => o.value);
    expect(values).toContain('VRLA');
    expect(values).toContain('VLA');
    expect(values).toContain('LiFePO4');
    expect(values).toContain('NiCd');
  });

  it('temperature should have no default (never defaultable by the Assistant)', () => {
    const temp = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'temperature',
    )!;
    expect(temp.defaultValue).toBeUndefined();
    expect(temp.unit).toBe('°C');
  });

  it('momentaryDurationSeconds should have no default', () => {
    const momentary = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'momentaryDurationSeconds',
    )!;
    expect(momentary.defaultValue).toBeUndefined();
  });

  it('designMargin should default to 1.15 with an ADR-0016 hint', () => {
    const dm = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'designMargin',
    )!;
    expect(dm.defaultValue).toBe('1.15');
    expect(dm.step).toBe('0.05');
    expect(dm.validationHint).toContain('ADR-0016');
  });

  it('agingFactor should default to 1.25 with an ADR-0016 hint', () => {
    const af = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'agingFactor',
    )!;
    expect(af.defaultValue).toBe('1.25');
    expect(af.validationHint).toContain('ADR-0016');
  });

  it('totalLoadWatts and autonomyMinutes should be required', () => {
    const load = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'totalLoadWatts',
    )!;
    const autonomy = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'autonomyMinutes',
    )!;
    expect(load.required).toBe(true);
    expect(autonomy.required).toBe(true);
  });

  it('systemVoltage and batteryType should be required', () => {
    const sv = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'systemVoltage',
    )!;
    const bt = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'batteryType',
    )!;
    expect(sv.required).toBe(true);
    expect(bt.required).toBe(true);
  });

  it('momentaryLoadWatts should be optional (no required flag)', () => {
    const ml = IEEE485_SIZING_TEMPLATE.fields.find(
      (f) => f.id === 'momentaryLoadWatts',
    )!;
    expect(ml.required).toBeUndefined();
  });
});

describe('mergeFields', () => {
  const baseFields: FieldSpec[] = [
    { id: 'a', label: 'Field A', type: 'text' },
    { id: 'b', label: 'Field B', type: 'number', unit: 'V' },
    { id: 'c', label: 'Field C', type: 'select' },
  ];

  it('should return template fields when no overrides', () => {
    const result = mergeFields(baseFields, []);
    expect(result).toEqual(baseFields);
  });

  it('should replace a template field when override has matching id', () => {
    const overrides: FieldSpec[] = [
      { id: 'b', label: 'Overridden B', type: 'number', defaultValue: '125' },
    ];
    const result = mergeFields(baseFields, overrides);
    expect(result).toHaveLength(3);
    expect(result[1].label).toBe('Overridden B');
    expect(result[1].defaultValue).toBe('125');
  });

  it('should append new fields that are not in the template', () => {
    const overrides: FieldSpec[] = [
      { id: 'x', label: 'Extra Field', type: 'text' },
    ];
    const result = mergeFields(baseFields, overrides);
    expect(result).toHaveLength(4);
    expect(result[3].id).toBe('x');
  });

  it('should handle both override and append in one call', () => {
    const overrides: FieldSpec[] = [
      { id: 'a', label: 'New A', type: 'text', defaultValue: 'test' },
      { id: 'z', label: 'New Z', type: 'number' },
    ];
    const result = mergeFields(baseFields, overrides);
    expect(result).toHaveLength(4);
    expect(result[0].label).toBe('New A');
    expect(result[3].id).toBe('z');
  });

  it('should preserve order of template fields', () => {
    const overrides: FieldSpec[] = [
      { id: 'c', label: 'New C', type: 'text' },
    ];
    const result = mergeFields(baseFields, overrides);
    const ids = result.map((f) => f.id);
    expect(ids).toEqual(['a', 'b', 'c']);
  });

  it('should not mutate the original template fields', () => {
    const original = [...baseFields];
    mergeFields(baseFields, [
      { id: 'a', label: 'Changed', type: 'text' },
    ]);
    expect(baseFields).toEqual(original);
  });
});
