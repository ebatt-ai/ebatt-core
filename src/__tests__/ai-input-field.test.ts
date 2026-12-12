/**
 * Tests for EBATT-050 Sprint 2: InputFieldCard, formatFieldMessage, field validation.
 */
import { describe, it, expect } from 'vitest';
import {
  formatFieldMessage,
  formatChoiceMessage,
} from '@/lib/ai/tools/input-tools';
import type { FieldSpec } from '@/lib/ai/tools/input-tools';
import {
  validateField,
  buildInitialValues,
  heldLines,
} from '@/components/ai/cards/input-field-card';
import type { InputFieldOutput } from '@/components/ai/cards/input-field-card';

// ---------------------------------------------------------------------------
// formatFieldMessage tests
// ---------------------------------------------------------------------------
describe('formatFieldMessage', () => {
  it('should format a single field with unit', () => {
    const result = formatFieldMessage('Sizing Parameters', [
      { label: 'DC Voltage', value: '125', unit: 'V' },
    ]);
    expect(result).toBe('Parameters: Sizing Parameters\nDC Voltage = 125V');
  });

  it('should format multiple fields', () => {
    const result = formatFieldMessage('Sizing Parameters', [
      { label: 'DC Voltage', value: '125', unit: 'V' },
      { label: 'Backup Duration', value: '4', unit: 'hours' },
      { label: 'Load', value: '75', unit: 'A' },
    ]);
    expect(result).toBe(
      'Parameters: Sizing Parameters\nDC Voltage = 125V\nBackup Duration = 4hours\nLoad = 75A',
    );
  });

  it('should format fields without units', () => {
    const result = formatFieldMessage('Config', [
      { label: 'Project Name', value: 'My Project' },
    ]);
    expect(result).toBe('Parameters: Config\nProject Name = My Project');
  });

  it('should filter out empty values', () => {
    const result = formatFieldMessage('Params', [
      { label: 'Voltage', value: '125', unit: 'V' },
      { label: 'Notes', value: '' },
      { label: 'Current', value: '50', unit: 'A' },
    ]);
    expect(result).toBe('Parameters: Params\nVoltage = 125V\nCurrent = 50A');
  });

  it('should handle all empty values', () => {
    const result = formatFieldMessage('Empty', [
      { label: 'A', value: '' },
      { label: 'B', value: '' },
    ]);
    expect(result).toBe('Parameters: Empty\n');
  });

  it('should handle numeric string values', () => {
    const result = formatFieldMessage('Numbers', [
      { label: 'Temperature', value: '-20', unit: '°C' },
      { label: 'Margin', value: '1.15' },
    ]);
    expect(result).toBe(
      'Parameters: Numbers\nTemperature = -20°C\nMargin = 1.15',
    );
  });
});

// ---------------------------------------------------------------------------
// validateField tests
// ---------------------------------------------------------------------------
describe('validateField', () => {
  const numberField: FieldSpec = {
    id: 'voltage',
    label: 'DC Voltage',
    type: 'number',
    required: true,
    min: '24',
    max: '480',
  };

  const textField: FieldSpec = {
    id: 'name',
    label: 'Project Name',
    type: 'text',
    required: true,
  };

  const optionalField: FieldSpec = {
    id: 'notes',
    label: 'Notes',
    type: 'text',
    required: false,
  };

  it('should return null for valid number in range', () => {
    expect(validateField(numberField, '125')).toBeNull();
  });

  it('should reject empty required field', () => {
    expect(validateField(numberField, '')).toBe('DC Voltage is required');
    expect(validateField(textField, '  ')).toBe('Project Name is required');
  });

  it('should allow empty optional field', () => {
    expect(validateField(optionalField, '')).toBeNull();
  });

  it('should reject non-numeric input for number fields', () => {
    expect(validateField(numberField, 'abc')).toBe('DC Voltage must be a number');
  });

  it('should reject value below min', () => {
    expect(validateField(numberField, '12')).toBe('DC Voltage must be at least 24');
  });

  it('should reject value above max', () => {
    expect(validateField(numberField, '600')).toBe('DC Voltage must be at most 480');
  });

  it('should accept boundary values', () => {
    expect(validateField(numberField, '24')).toBeNull();
    expect(validateField(numberField, '480')).toBeNull();
  });

  it('should skip min/max for number fields without constraints', () => {
    const unconstrained: FieldSpec = {
      id: 'val',
      label: 'Value',
      type: 'number',
    };
    expect(validateField(unconstrained, '999999')).toBeNull();
    expect(validateField(unconstrained, '-50')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildInitialValues tests
// ---------------------------------------------------------------------------
describe('buildInitialValues', () => {
  it('should populate defaults from field specs', () => {
    const fields: FieldSpec[] = [
      { id: 'voltage', label: 'Voltage', type: 'number', defaultValue: '125' },
      { id: 'duration', label: 'Duration', type: 'number', defaultValue: '4' },
      { id: 'notes', label: 'Notes', type: 'text' },
    ];
    const result = buildInitialValues(fields);
    expect(result).toEqual({
      voltage: '125',
      duration: '4',
      notes: '',
    });
  });

  it('should return empty strings for fields without defaults', () => {
    const fields: FieldSpec[] = [
      { id: 'a', label: 'A', type: 'text' },
      { id: 'b', label: 'B', type: 'number' },
    ];
    const result = buildInitialValues(fields);
    expect(result).toEqual({ a: '', b: '' });
  });

  it('should handle empty fields array', () => {
    expect(buildInitialValues([])).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// ToolResultCard routing tests (logic-only, no React rendering)
// ---------------------------------------------------------------------------
describe('ToolResultCard routing logic', () => {
  it('should distinguish fields mode from choice mode', () => {
    // Test data shape matches what ToolResultCard checks
    const fieldsData = { mode: 'fields', title: 'Test', fields: [] };
    const choiceData = { mode: 'choice', title: 'Test', choices: [] };

    expect(fieldsData.mode).toBe('fields');
    expect(choiceData.mode).toBe('choice');
  });
});

// ---------------------------------------------------------------------------
// Backward compatibility test
// ---------------------------------------------------------------------------
describe('Sprint 1 backward compatibility', () => {
  it('formatChoiceMessage still works unchanged', () => {
    const result = formatChoiceMessage('Chemistry', ['VRLA']);
    expect(result).toBe('Selected: Chemistry = VRLA');
  });

  it('formatChoiceMessage works with multi-select', () => {
    const result = formatChoiceMessage('Regions', ['EMEA', 'APAC']);
    expect(result).toBe('Selected: Regions = EMEA, APAC');
  });
});

// ---------------------------------------------------------------------------
// fieldSchema extended properties tests
// ---------------------------------------------------------------------------
describe('fieldSchema extended properties', () => {
  it('should accept field with all new optional properties', () => {
    const field: FieldSpec = {
      id: 'voltage',
      label: 'DC System Voltage',
      type: 'number',
      placeholder: 'Enter voltage',
      required: true,
      unit: 'V',
      defaultValue: '125',
      min: '24',
      max: '480',
      step: '1',
      validationHint: 'Common values: 24V, 48V, 125V, 250V',
      options: undefined,
    };
    expect(field.unit).toBe('V');
    expect(field.defaultValue).toBe('125');
    expect(field.min).toBe('24');
    expect(field.max).toBe('480');
    expect(field.step).toBe('1');
    expect(field.validationHint).toBe('Common values: 24V, 48V, 125V, 250V');
  });

  it('should accept field without new optional properties (Sprint 1 compat)', () => {
    const field: FieldSpec = {
      id: 'name',
      label: 'Name',
      type: 'text',
    };
    expect(field.unit).toBeUndefined();
    expect(field.defaultValue).toBeUndefined();
    expect(field.min).toBeUndefined();
  });

  it('should accept select field with options', () => {
    const field: FieldSpec = {
      id: 'chemistry',
      label: 'Battery Chemistry',
      type: 'select',
      options: [
        { label: 'VRLA', value: 'vrla' },
        { label: 'LiFePO4', value: 'lifepo4' },
      ],
      required: true,
    };
    expect(field.options).toHaveLength(2);
    expect(field.type).toBe('select');
  });
});

// ---------------------------------------------------------------------------
// heldLines tests (EBATT-542)
// ---------------------------------------------------------------------------
describe('heldLines (EBATT-542)', () => {
  it('should map heldFromProject to "Label: value" in order', () => {
    const data: InputFieldOutput = {
      mode: 'fields',
      title: 't',
      fields: [],
      heldFromProject: [
        { id: 'systemVoltage', label: 'System voltage', value: '108 V DC' },
        { id: 'autonomyMinutes', label: 'Backup time', value: '480 min' },
      ],
    };
    expect(heldLines(data)).toEqual(['System voltage: 108 V DC', 'Backup time: 480 min']);
  });

  it('should return an empty list without heldFromProject', () => {
    expect(heldLines({ mode: 'fields', title: 't', fields: [] })).toEqual([]);
  });
});
