/**
 * AI logistics tool tests (EBATT-042 Sprint 3 Phase 3).
 * Tests: tool factory, inputSchema validation, execution with partial/full params, error handling.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

// Import the real engines directly to call through in the mock
import { classifyHazmat } from '../../lib/logistics/hazmat-classifier';
import { calculateContainerLoad } from '../../lib/logistics/containerizer';
import { calculateLandedCost } from '../../lib/logistics/landed-cost';

// Mock the orchestrator so we can control it for error tests
const mockCalculateLogistics = vi.fn();
vi.mock('@/lib/logistics/logistics-calculator', () => ({
  calculateLogistics: (...args: unknown[]) => mockCalculateLogistics(...args),
}));

import { createLogisticsTools } from '../../lib/ai/tools/logistics-tools';
import { BATTERY_ASSISTANT_PROMPT } from '../../lib/ai/system-prompts';
import { SUPPORTED_COUNTRIES } from '../../lib/logistics/hs-codes';
import type { AIEnv } from '../../lib/ai/provider';
import type { ZodObject } from 'zod';

function createMockEnv(): AIEnv {
  return {
    ANTHROPIC_API_KEY: 'test-key',
    DB: {
      prepare: vi.fn(),
      batch: vi.fn(),
      dump: vi.fn(),
      exec: vi.fn(),
    } as unknown as AIEnv['DB'],
  };
}

/** Real orchestrator logic for call-through in happy path tests. */
function realCalculateLogistics(input: Record<string, unknown>): unknown {
  const hazmat = classifyHazmat({
    chemistry: input.chemistry as string,
    packingType: input.packingType as string | undefined,
    wattHours: input.wattHours as number | undefined,
  } as any);

  const containerization = calculateContainerLoad(
    {
      batteryDimensions: input.batteryDimensions,
      batteryWeightKg: input.batteryWeightKg,
      quantity: input.quantity,
      containerType: input.containerType,
      palletType: input.palletType,
    } as any,
    input.chemistry as any
  );

  if (input.originCountry && input.destinationCountry && input.baseFreightUsd != null && input.cifValueUsd != null) {
    const landedCost = calculateLandedCost({
      baseFreightUsd: input.baseFreightUsd as number,
      cifValueUsd: input.cifValueUsd as number,
      originCountry: input.originCountry as string,
      destinationCountry: input.destinationCountry as string,
      chemistry: input.chemistry as any,
      containerCount: containerization.containersRequired,
      hazmatClass: hazmat.hazardClass,
    });
    return { hazmat, containerization, landedCost };
  }

  return { hazmat, containerization };
}

const VALID_PARTIAL_INPUT = {
  chemistry: 'VRLA' as const,
  batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 285 },
  batteryWeightKg: 25,
  quantity: 100,
  transportMode: 'sea' as const,
  palletType: 'EUR' as const,
};

const VALID_FULL_INPUT = {
  ...VALID_PARTIAL_INPUT,
  originCountry: 'CN',
  destinationCountry: 'US',
  baseFreightUsd: 3000,
  cifValueUsd: 50000,
};

beforeEach(() => {
  // Default: call through to real engine logic
  mockCalculateLogistics.mockImplementation(realCalculateLogistics);
});

describe('createLogisticsTools', () => {
  it('should return calculateShippingLogistics tool', () => {
    const tools = createLogisticsTools(createMockEnv());
    expect(tools).toHaveProperty('calculateShippingLogistics');
    expect(tools.calculateShippingLogistics).toBeDefined();
  });

  it('should have a description mentioning hazmat and containerization', () => {
    const tools = createLogisticsTools(createMockEnv());
    const desc = tools.calculateShippingLogistics.description;
    expect(desc).toContain('hazmat');
    expect(desc).toContain('containerization');
    expect(desc).toContain('landed cost');
  });
});

describe('calculateShippingLogistics inputSchema', () => {
  const tools = createLogisticsTools(createMockEnv());
  // AI SDK wraps inputSchema as FlexibleSchema — cast to Zod for .safeParse()
  const schema = tools.calculateShippingLogistics.inputSchema as unknown as ZodObject<any>;

  it('should accept valid partial input', () => {
    const result = schema.safeParse(VALID_PARTIAL_INPUT);
    expect(result.success).toBe(true);
  });

  it('should accept valid full input with cost params', () => {
    const result = schema.safeParse(VALID_FULL_INPUT);
    expect(result.success).toBe(true);
  });

  it('should reject missing chemistry', () => {
    const { chemistry: _, ...noChemistry } = VALID_PARTIAL_INPUT;
    const result = schema.safeParse(noChemistry);
    expect(result.success).toBe(false);
  });

  it('should reject invalid chemistry value', () => {
    const result = schema.safeParse({ ...VALID_PARTIAL_INPUT, chemistry: 'INVALID' });
    expect(result.success).toBe(false);
  });

  // .min/.max constraints removed from AI tool schemas — Anthropic API rejects minimum/maximum
  // Quantity validation is now enforced at the prompt level, not the schema level

  it('should accept lithium-specific params', () => {
    const result = schema.safeParse({
      ...VALID_PARTIAL_INPUT,
      chemistry: 'LiFePO4',
      packingType: 'standalone',
      wattHours: 150,
    });
    expect(result.success).toBe(true);
  });
});

describe('calculateShippingLogistics execution', () => {
  it('should return hazmat + containerization when cost params omitted', async () => {
    const tools = createLogisticsTools(createMockEnv());
    const result = await tools.calculateShippingLogistics.execute!(VALID_PARTIAL_INPUT, {
      toolCallId: 'test-1',
      messages: [],
    });

    expect(result).toHaveProperty('hazmat');
    expect(result).toHaveProperty('containerization');
    expect(result).not.toHaveProperty('landedCost');

    const typed = result as { hazmat: { unNumber: string }; containerization: { containersRequired: number } };
    expect(typed.hazmat.unNumber).toBe('UN2800');
    expect(typed.containerization.containersRequired).toBeGreaterThan(0);
  });

  it('should return all 3 sections when cost params provided', async () => {
    const tools = createLogisticsTools(createMockEnv());
    const result = await tools.calculateShippingLogistics.execute!(VALID_FULL_INPUT, {
      toolCallId: 'test-2',
      messages: [],
    });

    expect(result).toHaveProperty('hazmat');
    expect(result).toHaveProperty('containerization');
    expect(result).toHaveProperty('landedCost');

    const typed = result as { landedCost: { totalLandedCostUsd: number; lineItems: unknown[] } };
    expect(typed.landedCost.totalLandedCostUsd).toBeGreaterThan(0);
    expect(typed.landedCost.lineItems.length).toBeGreaterThan(0);
  });

  it('should return error object on engine failure', async () => {
    mockCalculateLogistics.mockImplementation(() => {
      throw new Error('Engine failure test');
    });

    const tools = createLogisticsTools(createMockEnv());
    const result = await tools.calculateShippingLogistics.execute!(VALID_PARTIAL_INPUT, {
      toolCallId: 'test-err',
      messages: [],
    });

    expect(result).toHaveProperty('error');
    expect((result as { error: string }).error).toContain('Engine failure test');
  });
});

describe('calculateShippingLogistics inputSummary', () => {
  it('should include inputSummary in successful tool output', async () => {
    const tools = createLogisticsTools(createMockEnv());
    const result = await tools.calculateShippingLogistics.execute!(VALID_PARTIAL_INPUT, {
      toolCallId: 'test-summary-1',
      messages: [],
    });

    const typed = result as Record<string, unknown>;
    expect(typed).toHaveProperty('inputSummary');
    const summary = typed.inputSummary as Record<string, unknown>;
    expect(summary.chemistry).toBe('VRLA');
    expect(summary.batteryWeightKg).toBe(25);
    expect(summary.quantity).toBe(100);
    expect(summary.transportMode).toBe('sea');
    expect(summary.batteryDimensions).toEqual({ lengthMm: 350, widthMm: 170, heightMm: 285 });
  });

  it('should include origin/destination in inputSummary when provided', async () => {
    const tools = createLogisticsTools(createMockEnv());
    const result = await tools.calculateShippingLogistics.execute!(VALID_FULL_INPUT, {
      toolCallId: 'test-summary-2',
      messages: [],
    });

    const summary = (result as Record<string, unknown>).inputSummary as Record<string, unknown>;
    expect(summary.originCountry).toBe('CN');
    expect(summary.destinationCountry).toBe('US');
  });

  it('should NOT include inputSummary on error', async () => {
    mockCalculateLogistics.mockImplementation(() => {
      throw new Error('Test error for summary');
    });

    const tools = createLogisticsTools(createMockEnv());
    const result = await tools.calculateShippingLogistics.execute!(VALID_PARTIAL_INPUT, {
      toolCallId: 'test-summary-err',
      messages: [],
    });

    expect(result).toHaveProperty('error');
    expect(result).not.toHaveProperty('inputSummary');
  });
});

describe('System prompt logistics section', () => {
  it('should mention calculateShippingLogistics tool', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('calculateShippingLogistics');
  });

  it('should mention hazmat classification', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('Hazmat classification');
  });

  it('should mention landed cost is optional', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('only computed when ALL four cost parameters');
  });

  it('should build the supported-country list from SUPPORTED_COUNTRIES (EBATT-BUGFIX-3441)', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain(SUPPORTED_COUNTRIES.join(', '));
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain('CA, UK');
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain('DE, FR');
  });

  it('should state the EU, GB and unknown-country rules (EBATT-BUGFIX-3441)', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('Use EU for an EU destination');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('GB and UK both mean the United Kingdom');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('not available');
  });
});
