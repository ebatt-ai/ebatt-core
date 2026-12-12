/**
 * Tests for EBATT-050 Sprint 1: requestStructuredInput tool + InputChoiceCard.
 */
import { describe, it, expect } from 'vitest';
import { createInputTools, formatChoiceMessage } from '../lib/ai/tools/input-tools';
import { TOOL_DISPLAY_NAMES } from '../components/ai/ToolResultCard';
import { BATTERY_ASSISTANT_PROMPT } from '../lib/ai/system-prompts';

// Minimal AIEnv mock
const mockEnv = {
  ANTHROPIC_API_KEY: 'test-key',
  D1: null,
  KV: null,
  R2: null,
} as never;

describe('createInputTools', () => {
  it('returns an object with requestStructuredInput tool', () => {
    const tools = createInputTools(mockEnv);
    expect(tools).toHaveProperty('requestStructuredInput');
    expect(tools.requestStructuredInput).toBeDefined();
  });

  it('tool has correct description', () => {
    const tools = createInputTools(mockEnv);
    const tool = tools.requestStructuredInput as unknown as { description: string };
    expect(tool.description).toContain('structured input');
  });
});

describe('requestStructuredInput pass-through', () => {
  it('returns input params as output for choice mode', async () => {
    const tools = createInputTools(mockEnv);
    const execute = (tools.requestStructuredInput as unknown as {
      execute: (params: Record<string, unknown>) => Promise<unknown>;
    }).execute;

    const params = {
      mode: 'choice' as const,
      title: 'Battery Chemistry',
      description: 'Select the battery chemistry for your project',
      choices: [
        { label: 'VRLA', value: 'vrla' },
        { label: 'LiFePO4', value: 'lifepo4' },
      ],
      multiSelect: false,
    };

    const result = await execute(params);
    expect(result).toEqual(params);
  });

  it('returns input params unchanged for fields mode', async () => {
    const tools = createInputTools(mockEnv);
    const execute = (tools.requestStructuredInput as unknown as {
      execute: (params: Record<string, unknown>) => Promise<unknown>;
    }).execute;

    const params = {
      mode: 'fields' as const,
      title: 'Room Dimensions',
      fields: [
        { id: 'length', label: 'Length (m)', type: 'number' as const },
      ],
    };

    const result = await execute(params);
    expect(result).toEqual(params);
  });
});

describe('formatChoiceMessage', () => {
  it('formats single select correctly', () => {
    const result = formatChoiceMessage('Battery Chemistry', ['VRLA']);
    expect(result).toBe('Selected: Battery Chemistry = VRLA');
  });

  it('formats multi select correctly', () => {
    const result = formatChoiceMessage('Standards', ['IEEE 485', 'EN 50272-2']);
    expect(result).toBe('Selected: Standards = IEEE 485, EN 50272-2');
  });

  it('formats single select with custom input', () => {
    const result = formatChoiceMessage('Battery Chemistry', ['Custom Lithium NMC']);
    expect(result).toBe('Selected: Battery Chemistry = Custom Lithium NMC');
  });

  it('handles single value in array', () => {
    const result = formatChoiceMessage('Voltage Class', ['125V']);
    expect(result).toBe('Selected: Voltage Class = 125V');
  });

  it('handles three or more selections', () => {
    const result = formatChoiceMessage('Regions', ['US', 'EU', 'APAC']);
    expect(result).toBe('Selected: Regions = US, EU, APAC');
  });
});

describe('ToolResultCard integration', () => {
  it('includes requestStructuredInput in TOOL_DISPLAY_NAMES', () => {
    expect(TOOL_DISPLAY_NAMES).toHaveProperty('requestStructuredInput');
    expect(TOOL_DISPLAY_NAMES.requestStructuredInput).toBe('Preparing input options');
  });
});

describe('system prompt', () => {
  it('contains structured input guidance', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('Structured Input');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('requestStructuredInput');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('choice');
  });

  it('mentions when to use and when not to use', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('requestStructuredInput (choice mode)');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('When to use plain text');
  });

  it('mentions multiSelect and allowCustomInput', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('multiSelect');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('allowCustomInput');
  });
});
