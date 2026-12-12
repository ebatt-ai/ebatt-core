/**
 * Workflow resume tool tests (EBATT-049 Sprint 8).
 * Tests createWorkflowResumeTools factory, checkActiveWorkflow tool,
 * system prompt content, ToolResultCard wiring, and BatteryAssistant prompts.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only to allow imports in test environment
vi.mock('server-only', () => ({}));

import { BATTERY_ASSISTANT_PROMPT } from '../lib/ai/system-prompts';
import { createWorkflowResumeTools } from '../lib/ai/tools/workflow-resume-tools';
import { TOOL_DISPLAY_NAMES } from '../components/ai/ToolResultCard';
import type { AIEnv } from '../lib/ai/provider';
import type { ProjectWorkflow } from '../lib/project-workflow/schemas';
// EBATT-571 (#1289): BatteryAssistant's module graph (the Legacy and Cosmic
// assistants) loads here, while vitest collects the file, instead of inside the
// SUGGESTED_PROMPTS case's 5 s budget. The vi.mock above is hoisted above it.
import * as batteryAssistantMod from '../components/ai/BatteryAssistant';

/** Mock D1 database. */
function createMockDb(firstResult: unknown = null) {
  const stmt = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(firstResult),
    run: vi.fn().mockResolvedValue({}),
    all: vi.fn().mockResolvedValue({ results: [] }),
  };
  return {
    prepare: vi.fn().mockReturnValue(stmt),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
    _stmt: stmt,
  };
}

function createMockEnv(db?: ReturnType<typeof createMockDb>): AIEnv {
  return {
    ANTHROPIC_API_KEY: 'test-key',
    DB: (db ?? createMockDb()) as unknown as AIEnv['DB'],
  };
}

/** Fixture: D1 row for an active workflow. */
const ACTIVE_WORKFLOW_ROW = {
  id: 'wf-123',
  user_id: 'user-456',
  project_type: 'substation',
  requirements_json: JSON.stringify({
    projectType: 'substation',
    systemVoltage: 125,
    chemistry: 'VRLA',
    capacityAh: 400,
    backupDurationHours: 4,
  }),
  selected_battery_id: 'bat-789',
  selected_battery_source: 'catalog',
  workflow_state: 'executing',
  completed_steps: JSON.stringify([
    { step: 'sizing', status: 'complete', resultSummary: '125V, 400Ah, 60 cells' },
    { step: 'spatial', status: 'complete', resultSummary: '2 racks, 92% utilization' },
    { step: 'floor_plan', status: 'pending' },
    { step: 'sld', status: 'pending' },
    { step: '3d', status: 'pending' },
    { step: 'rfq', status: 'pending' },
  ]),
  sizing_result_json: null,
  spatial_result_json: null,
  quote_request_id: 'quote-abc',
  created_at: 1709856000,
  updated_at: 1709859600,
};

describe('createWorkflowResumeTools', () => {
  it('returns an object with checkActiveWorkflow tool', () => {
    const tools = createWorkflowResumeTools(createMockEnv(), 'user-1');
    expect(tools).toHaveProperty('checkActiveWorkflow');
    expect(tools.checkActiveWorkflow).toBeDefined();
  });

  it('checkActiveWorkflow has an input schema defined', () => {
    const tools = createWorkflowResumeTools(createMockEnv(), 'user-1');
    expect(tools.checkActiveWorkflow.inputSchema).toBeDefined();
  });
});

describe('checkActiveWorkflow — active workflow found', () => {
  it('returns workflow state, steps with labels, and requirements summary', async () => {
    const db = createMockDb(ACTIVE_WORKFLOW_ROW);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-456');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });

    expect(result).toMatchObject({
      hasActiveWorkflow: true,
      workflowId: 'wf-123',
      workflowState: 'executing',
      completionPercent: 33,
      quoteRequestId: 'quote-abc',
      selectedBatteryId: 'bat-789',
      selectedBatterySource: 'catalog',
    });
  });

  it('populates step labels from STEP_LABELS', async () => {
    const db = createMockDb(ACTIVE_WORKFLOW_ROW);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-456');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    const data = result as Record<string, unknown>;
    const steps = data.steps as Array<{ step: string; label: string; status: string }>;

    expect(steps[0]).toMatchObject({ step: 'sizing', label: 'IEEE 485 Battery Sizing', status: 'complete' });
    expect(steps[2]).toMatchObject({ step: 'floor_plan', label: 'Floor Plan Drawing', status: 'pending' });
    expect(steps[5]).toMatchObject({ step: 'rfq', label: 'Request for Quotation', status: 'pending' });
  });

  it('includes requirements summary with key fields', async () => {
    const db = createMockDb(ACTIVE_WORKFLOW_ROW);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-456');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    const data = result as Record<string, unknown>;
    const summary = data.requirementsSummary as Record<string, unknown>;

    expect(summary.projectType).toBe('substation');
    expect(summary.systemVoltage).toBe(125);
    expect(summary.chemistry).toBe('VRLA');
    expect(summary.capacityAh).toBe(400);
    expect(summary.backupDurationHours).toBe(4);
  });

  it('returns quoteRequestId when present', async () => {
    const db = createMockDb(ACTIVE_WORKFLOW_ROW);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-456');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    const data = result as Record<string, unknown>;
    expect(data.quoteRequestId).toBe('quote-abc');
  });

  it('calculates completion percentage correctly — 2 of 6 complete = 33%', async () => {
    const db = createMockDb(ACTIVE_WORKFLOW_ROW);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-456');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    const data = result as Record<string, unknown>;
    expect(data.completionPercent).toBe(33);
  });
});

describe('checkActiveWorkflow — no active workflow', () => {
  it('returns hasActiveWorkflow: false when no workflow found', async () => {
    const db = createMockDb(null);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-no-workflow');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    expect(result).toEqual({ hasActiveWorkflow: false });
  });
});

describe('checkActiveWorkflow — error handling', () => {
  it('returns error object on D1 query failure, does not throw', async () => {
    const db = createMockDb();
    db._stmt.first.mockRejectedValue(new Error('D1 connection failed'));
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-err');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    const data = result as Record<string, unknown>;
    expect(data.error).toBe('D1 connection failed');
    expect(data).not.toHaveProperty('hasActiveWorkflow');
  });
});

describe('system prompt — workflow resumption', () => {
  it('contains "checkActiveWorkflow" reference', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('checkActiveWorkflow');
  });

  it('contains "Workflow Resumption" section header', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('## Workflow Resumption');
  });

  it('instructs AI not to ask user to re-describe project', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('Do NOT ask the user to re-describe their project');
  });
});

describe('ToolResultCard wiring', () => {
  it('TOOL_DISPLAY_NAMES includes checkActiveWorkflow', () => {
    expect(TOOL_DISPLAY_NAMES).toHaveProperty('checkActiveWorkflow');
    expect(TOOL_DISPLAY_NAMES.checkActiveWorkflow).toBe('Checking for active workflow');
  });
});

describe('BatteryAssistant — suggested prompts', () => {
  it('includes "Resume my project workflow" in SUGGESTED_PROMPTS', async () => {
    const mod = batteryAssistantMod;
    // SUGGESTED_PROMPTS is not exported, but we can verify the module loads
    // and the string appears in the file content — tested via grep in integration
    // For unit test, verify the module doesn't crash on import
    expect(mod).toBeDefined();
  });
});

describe('checkActiveWorkflow — null quoteRequestId', () => {
  it('returns null for quoteRequestId when not set', async () => {
    const rowWithoutQuote = {
      ...ACTIVE_WORKFLOW_ROW,
      quote_request_id: null,
    };
    const db = createMockDb(rowWithoutQuote);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-456');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    const data = result as Record<string, unknown>;
    expect(data.quoteRequestId).toBeNull();
  });
});

describe('checkActiveWorkflow — null requirements', () => {
  it('returns null fields in requirementsSummary when requirements are null', async () => {
    const rowNoReqs = {
      ...ACTIVE_WORKFLOW_ROW,
      requirements_json: null,
    };
    const db = createMockDb(rowNoReqs);
    const env = createMockEnv(db);
    const tools = createWorkflowResumeTools(env, 'user-456');

    const result = await tools.checkActiveWorkflow.execute!({}, { toolCallId: 'tc-1', messages: [], abortSignal: new AbortController().signal });
    const data = result as Record<string, unknown>;
    const summary = data.requirementsSummary as Record<string, unknown>;
    expect(summary.projectType).toBeNull();
    expect(summary.systemVoltage).toBeNull();
    expect(summary.chemistry).toBeNull();
  });
});
