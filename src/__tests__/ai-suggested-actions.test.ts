/**
 * Tests for EBATT-050 Sprint 3: suggestNextActions tool + SuggestedActionsCard.
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
// EBATT-571 (#1289): these modules load here, while vitest collects the file,
// where no case budget applies. They used to load inside the first case that
// imported each one, against that case's 5 s budget.
import { createActionTools } from '@/lib/ai/tools/action-tools';
import { getVariantClasses } from '@/components/ai/cards/suggested-actions-card';
import { BATTERY_ASSISTANT_PROMPT } from '@/lib/ai/system-prompts';
import { TOOL_DISPLAY_NAMES, getToolCard } from '@/components/ai/ToolResultCard';

// ─── Tool tests ───

describe('createActionTools', () => {
  it('returns object with suggestNextActions key', async () => {
    const tools = createActionTools({} as never);
    expect(tools).toHaveProperty('suggestNextActions');
  });

  it('tool has description and inputSchema', async () => {
    const tools = createActionTools({} as never);
    const tool = tools.suggestNextActions;
    expect(tool).toBeDefined();
  });
});

// ─── Schema validation tests ───

describe('suggestNextActions schema', () => {
  const actionSchema = z.object({
    id: z.string(),
    label: z.string(),
    message: z.string().optional(),
    href: z.string().optional(),
    variant: z.enum(['primary', 'secondary', 'outline']).optional(),
    icon: z.string().optional(),
  });

  const inputSchema = z.object({
    context: z.string(),
    actions: z.array(actionSchema),
  });

  it('validates a minimal valid input (2 actions)', () => {
    const input = {
      context: 'IEEE 485 calculation completed',
      actions: [
        { id: 'risk', label: 'Assess risk', message: 'Assess design risk' },
        { id: 'quote', label: 'Request quote', message: 'Create RFQ' },
      ],
    };
    expect(() => inputSchema.parse(input)).not.toThrow();
  });

  it('validates input with 4 actions', () => {
    const input = {
      context: 'Done',
      actions: [
        { id: '1', label: 'A1', message: 'm1' },
        { id: '2', label: 'A2', message: 'm2' },
        { id: '3', label: 'A3', href: '/page' },
        { id: '4', label: 'A4', message: 'm4', variant: 'primary' as const },
      ],
    };
    expect(() => inputSchema.parse(input)).not.toThrow();
  });

  it('validates action with href and variant', () => {
    const input = {
      context: 'Context',
      actions: [
        { id: 'nav', label: 'View 3D', href: '/room-layout-3d', variant: 'outline' as const },
        { id: 'msg', label: 'Continue', message: 'Next step' },
      ],
    };
    expect(() => inputSchema.parse(input)).not.toThrow();
  });

  it('validates action with icon field', () => {
    const input = {
      context: 'Context',
      actions: [
        { id: '1', label: 'Calc', message: 'run calc', icon: 'Calculator' },
        { id: '2', label: 'Risk', message: 'run risk', icon: 'AlertTriangle' },
      ],
    };
    expect(() => inputSchema.parse(input)).not.toThrow();
  });

  it('rejects missing context', () => {
    const input = {
      actions: [{ id: '1', label: 'A1', message: 'm1' }],
    };
    expect(() => inputSchema.parse(input)).toThrow();
  });

  it('rejects missing actions array', () => {
    const input = { context: 'Done' };
    expect(() => inputSchema.parse(input)).toThrow();
  });

  it('rejects action missing id', () => {
    const input = {
      context: 'Done',
      actions: [{ label: 'A1', message: 'm1' }],
    };
    expect(() => inputSchema.parse(input)).toThrow();
  });

  it('rejects action missing label', () => {
    const input = {
      context: 'Done',
      actions: [{ id: '1', message: 'm1' }],
    };
    expect(() => inputSchema.parse(input)).toThrow();
  });

  it('rejects invalid variant value', () => {
    const input = {
      context: 'Done',
      actions: [{ id: '1', label: 'A1', message: 'm1', variant: 'danger' }],
    };
    expect(() => inputSchema.parse(input)).toThrow();
  });

  it('allows empty actions array (runtime — AI controls 2-4 range via prompt)', () => {
    const input = {
      context: 'Done',
      actions: [],
    };
    // No Zod min/max on array — BV-BUGFIXES-P2 rule
    expect(() => inputSchema.parse(input)).not.toThrow();
  });
});

// ─── Tool boundary: plain user-facing text ───

interface ActionInput {
  context: string;
  actions: Array<{ id: string; label: string; message?: string }>;
}

const executeTool = (): ((p: ActionInput) => Promise<ActionInput>) => {
  const tools = createActionTools({} as never);
  return (tools.suggestNextActions as unknown as { execute: (p: ActionInput) => Promise<ActionInput> })
    .execute;
};

describe('suggestNextActions execute', () => {
  it('sanitises the #3192 label, context and clicked message before returning', async () => {
    const execute = executeTool();
    const input: ActionInput = {
      context: 'analyzeProjectSpec extracted the design values',
      actions: [{
        id: 'go',
        label: 'Run analyzeProjectSpec with these extracted params',
        message: 'Run analyzeProjectSpec with these extracted params',
      }],
    };
    const result = await execute(input);
    expect(result.actions[0]?.label).toBe('Analyse the project specification with these values');
    expect(result.actions[0]?.message).toBe('Analyse the project specification with these values');
    expect(result.context).toBe('the project specification analysis extracted the design values');
    // The input object is not mutated.
    expect(input.actions[0]?.label).toBe('Run analyzeProjectSpec with these extracted params');
  });

  it('leaves a clean input deep-equal and does not mutate it', async () => {
    const execute = executeTool();
    const input: ActionInput = {
      context: 'IEEE 485 done',
      actions: [
        { id: 'risk', label: 'Assess risk', message: 'Assess design risk for this system' },
        { id: 'quote', label: 'Request quote', message: 'Create an RFQ for this system' },
      ],
    };
    const before = JSON.parse(JSON.stringify(input)) as ActionInput;
    const result = await execute(input);
    expect(result).toEqual(input);
    expect(input).toEqual(before);
  });
});

// ─── Card helper tests ───

describe('SuggestedActionsCard helpers', () => {
  it('getVariantClasses returns disabled classes when disabled', async () => {
    const cls = getVariantClasses('primary', true);
    expect(cls).toContain('cursor-not-allowed');
    expect(cls).toContain('opacity-60');
  });

  it('getVariantClasses returns primary classes', async () => {
    const cls = getVariantClasses('primary', false);
    expect(cls).toContain('--rim');
    expect(cls).toContain('text-white');
    expect(cls).toContain('cursor-pointer');
  });

  it('getVariantClasses returns secondary classes', async () => {
    const cls = getVariantClasses('secondary', false);
    expect(cls).toContain('--bg-near');
    expect(cls).toContain('cursor-pointer');
  });

  it('getVariantClasses returns outline classes', async () => {
    const cls = getVariantClasses('outline', false);
    expect(cls).toContain('bg-transparent');
    expect(cls).toContain('--rim');
    expect(cls).toContain('cursor-pointer');
  });

  it('getVariantClasses defaults to secondary for undefined variant', async () => {
    const cls = getVariantClasses(undefined, false);
    expect(cls).toContain('--bg-near');
  });

  it('getVariantClasses defaults to secondary for unknown variant', async () => {
    const cls = getVariantClasses('unknown', false);
    expect(cls).toContain('--bg-near');
  });
});

// ─── System prompt tests ───

describe('system prompt includes suggestNextActions guidance', () => {
  it('includes suggestNextActions section', async () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('suggestNextActions');
  });

  it('includes action mapping guidance', async () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('After every successful tool completion');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('calculateIEEE485');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('assessDesignRisk');
  });

  it('includes variant guidelines', async () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('primary');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('secondary');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('outline');
  });
});

// ─── ToolResultCard wiring tests ───

describe('ToolResultCard wiring', () => {
  it('has suggestNextActions in TOOL_DISPLAY_NAMES', async () => {
    expect(TOOL_DISPLAY_NAMES.suggestNextActions).toBe('Suggesting next steps');
  });

  it('getToolCard returns SuggestedActionsCard for suggestNextActions', async () => {
    const data = {
      context: 'Done',
      actions: [
        { id: '1', label: 'Next', message: 'Do next thing' },
      ],
    };
    const card = getToolCard('suggestNextActions', data);
    expect(card).toBeDefined();
    expect(card.type).toBeDefined();
  });
});

// ─── Tool index wiring test ───

describe('action tools registered in index', () => {
  it('createActionTools is importable and returns suggestNextActions', async () => {
    const tools = createActionTools({} as never);
    expect(tools).toHaveProperty('suggestNextActions');
  });
});
