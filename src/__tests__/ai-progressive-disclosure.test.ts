/**
 * Tests for EBATT-050 Sprint 5: Progressive Disclosure Engine
 *
 * Validates that the system prompt contains progressive disclosure rules,
 * fields-mode guidance, pre-fill instructions, and skip guidance.
 * Also validates requestStructuredInput tool schema for field attributes.
 */
import { describe, it, expect } from 'vitest';
import { BATTERY_ASSISTANT_PROMPT } from '../lib/ai/system-prompts';
import { formatChoiceMessage, formatFieldMessage } from '../lib/ai/tools/input-tools';

describe('EBATT-050 Sprint 5: Progressive Disclosure', () => {
  describe('System prompt: fields mode guidance', () => {
    it('contains fields mode section header', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toContain(
        'requestStructuredInput (fields mode)'
      );
    });

    it('mentions numeric/technical values for fields mode', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /numeric.*values|technical.*values/i
      );
    });

    it('provides example of fields mode usage', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toContain(
        'call requestStructuredInput with fields for voltage'
      );
    });

    it('mentions unit attribute for fields', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(/unit.*"V"|unit.*"Ah"/);
    });

    it('mentions min/max for numeric ranges', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toContain('min');
      expect(BATTERY_ASSISTANT_PROMPT).toContain('max');
    });

    it('mentions validationHint for field guidance', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toContain('validationHint');
    });
  });

  describe('System prompt: progressive disclosure rules', () => {
    it('contains progressive disclosure section', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /progressive disclosure/i
      );
    });

    it('instructs to present ONE panel at a time', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /ONE input panel at a time/i
      );
    });

    it('instructs to summarise between panels', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /summarise.*what.*know/i
      );
    });

    it('instructs not to dump all questions at once', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /never dump all questions/i
      );
    });

    it('mentions at most 2 input panels for battery sizing', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /at most 2 input panels/i
      );
    });
  });

  describe('System prompt: pre-fill instructions', () => {
    it('contains pre-filling section', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /pre-filling known values/i
      );
    });

    it('mentions defaultValue for pre-filling', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toContain('defaultValue');
    });

    it('gives example of pre-filling from conversation', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /125V.*pre-fill|pre-fill.*125V/i
      );
    });

    it('mentions pre-filling from previous tool results', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /previous tool result.*pre-fill|pre-fill.*tool result/i
      );
    });

    // EBATT-552 (PRD D1): workflows are a read-only record and can no longer be
    // resumed from chat, so the prompt no longer asks for workflow-resume pre-fill.
    it('does not instruct pre-filling when resuming workflows', () => {
      expect(BATTERY_ASSISTANT_PROMPT).not.toMatch(
        /resuming.*workflow.*pre-fill|pre-fill.*workflow/i
      );
    });
  });

  describe('System prompt: skip guidance', () => {
    it('contains skip section', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /skipping input panels/i
      );
    });

    it('instructs to proceed directly when sufficient data exists', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /sufficient parameters.*proceed directly|skip.*proceed directly/i
      );
    });

    it('provides example of when to skip', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /125V VRLA.*4 hours.*200A|enough to call calculateIEEE485/i
      );
    });

    it('instructs to only present panels for missing parameters', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /only present.*missing|genuinely missing/i
      );
    });
  });

  describe('System prompt: choice mode guidance preserved', () => {
    it('contains choice mode section', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /requestStructuredInput \(choice mode\)/i
      );
    });

    it('mentions multiSelect for multi-selection', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toContain('multiSelect');
    });

    it('mentions allowCustomInput', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toContain('allowCustomInput');
    });
  });

  describe('System prompt: plain text guidance', () => {
    it('contains plain text questions section', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /when to use plain text/i
      );
    });

    it('mentions open-ended questions', () => {
      expect(BATTERY_ASSISTANT_PROMPT).toMatch(
        /open-ended questions/i
      );
    });
  });

  describe('formatFieldMessage with pre-filled defaults', () => {
    it('formats fields with values and units', () => {
      const result = formatFieldMessage('Sizing Parameters', [
        { label: 'System Voltage', value: '125', unit: 'V' },
        { label: 'Backup Duration', value: '4', unit: 'hours' },
      ]);
      expect(result).toBe(
        'Parameters: Sizing Parameters\nSystem Voltage = 125V\nBackup Duration = 4hours'
      );
    });

    it('skips empty-value fields', () => {
      const result = formatFieldMessage('Parameters', [
        { label: 'Voltage', value: '125', unit: 'V' },
        { label: 'Temperature', value: '', unit: '°C' },
        { label: 'Load', value: '200', unit: 'A' },
      ]);
      expect(result).toBe(
        'Parameters: Parameters\nVoltage = 125V\nLoad = 200A'
      );
    });

    it('handles fields without units', () => {
      const result = formatFieldMessage('Config', [
        { label: 'Design Margin', value: '1.15' },
        { label: 'Aging Factor', value: '1.25' },
      ]);
      expect(result).toBe(
        'Parameters: Config\nDesign Margin = 1.15\nAging Factor = 1.25'
      );
    });

    it('handles all empty fields', () => {
      const result = formatFieldMessage('Empty', [
        { label: 'A', value: '' },
        { label: 'B', value: '' },
      ]);
      expect(result).toBe('Parameters: Empty\n');
    });
  });

  describe('formatChoiceMessage formatting', () => {
    it('formats single selection', () => {
      const result = formatChoiceMessage('Chemistry', ['VRLA']);
      expect(result).toBe('Selected: Chemistry = VRLA');
    });

    it('formats multiple selections', () => {
      const result = formatChoiceMessage('Standards', [
        'IEEE 485',
        'EN 50272-2',
        'IEEE 484',
      ]);
      expect(result).toBe(
        'Selected: Standards = IEEE 485, EN 50272-2, IEEE 484'
      );
    });
  });
});
