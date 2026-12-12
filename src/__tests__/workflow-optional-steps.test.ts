/**
 * Tests for optional workflow steps (risk + logistics) and design package compiler
 * support for risk_report + logistics_report item types.
 * EBATT-051-Sprint5 Phase 3.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock server-only to allow imports in test environment
vi.mock('server-only', () => ({}));

// Mock the IEEE 485 engine (imported by step-executors.ts)
vi.mock('@/lib/calculations/server/engine-ieee485', () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

// Mock the spatial layout optimizer (imported by step-executors.ts)
vi.mock('@/lib/spatial/layout-optimizer', () => ({
  optimizeLayout: vi.fn(),
}));

// Mock the queries module
vi.mock('@/lib/project-workflow/queries', () => ({
  getProjectWorkflow: vi.fn(),
  updateWorkflowResult: vi.fn(),
  updateWorkflowStep: vi.fn(),
  updateWorkflowStepWithParams: vi.fn(),
}));

// Mock the quote queries module
vi.mock('@/lib/quotes/queries', () => ({
  createQuoteRequest: vi.fn(),
}));

// Mock the accepted-reply reader. Required, not cosmetic: the @/lib/quotes/queries
// mock above exports only createQuoteRequest, so the real acceptance module would
// call an undefined mapQuoteResponseRow.
vi.mock('@/lib/quotes/acceptance-queries', () => ({
  getAcceptedResponse: vi.fn(),
}));

// Mock the logistics calculator
vi.mock('@/lib/logistics/logistics-calculator', () => ({
  calculateLogistics: vi.fn(),
}));

import {
  executeRiskStep,
  executeLogisticsStep,
} from '@/lib/project-workflow/step-executors';
import { getProjectWorkflow, updateWorkflowStep, updateWorkflowStepWithParams } from '@/lib/project-workflow/queries';
import { calculateLogistics } from '@/lib/logistics/logistics-calculator';
import { getAcceptedResponse } from '@/lib/quotes/acceptance-queries';
import { acceptedQuoteAnchor } from '@/lib/project-workflow/logistics-step';
import { mapWorkflowToRiskInput } from '@/lib/project-workflow/risk-bridge';
import { mapWorkflowToLogisticsInput } from '@/lib/project-workflow/logistics-bridge';
import { getAvailableItems } from '@/lib/ai/tools/package-tools';
import type { ProjectWorkflow } from '@/lib/project-workflow/schemas';

const mockGetWorkflow = vi.mocked(getProjectWorkflow);
const mockUpdateStep = vi.mocked(updateWorkflowStep);
const mockUpdateStepWithParams = vi.mocked(updateWorkflowStepWithParams);
const mockCalculateLogistics = vi.mocked(calculateLogistics);
const mockGetAcceptedResponse = vi.mocked(getAcceptedResponse);

const mockDb = {} as Parameters<typeof getProjectWorkflow>[0];

/** Helper: minimal workflow with sizing result for risk/logistics. */
function makeWorkflow(overrides: Partial<ProjectWorkflow> = {}): ProjectWorkflow {
  return {
    id: 'wf-test-1',
    userId: 'user-1',
    projectType: 'substation',
    requirements: { chemistry: 'vrla', systemVoltage: 125, temperature: 25 },
    selectedBatteryId: 'bat-1',
    selectedBatterySource: 'catalog',
    workflowState: 'executing',
    steps: [],
    sizingResult: {
      requiredCellCapacity: 200,
      cellsInSeries: 60,
      stringCapacity: 200,
      energyCapacity: 25000,
      designMargin: 1.15,
    },
    spatialResult: null,
    quoteRequestId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

type AcceptedReply = NonNullable<Awaited<ReturnType<typeof getAcceptedResponse>>>;

/** Helper: one accepted quote reply with every field the anchor and provenance read. */
function makeAcceptedReply(overrides: Partial<AcceptedReply> = {}): AcceptedReply {
  return {
    id: 'resp-1',
    quoteRequestId: 'qr-1',
    manufacturerId: 7,
    manufacturerName: 'Acme Cells',
    offeredModelName: 'Model X',
    offeredChemistry: 'LiFePO4',
    offeredCapacityAh: 200,
    offeredVoltage: 3.2,
    unitPriceAmount: 200,
    unitPriceCurrency: 'USD',
    totalPriceAmount: 2000,
    quantityOffered: 10,
    leadTimeDays: 30,
    shippingCostAmount: null,
    shippingCostCurrency: null,
    shippingMethod: null,
    incoterm: 'FOB',
    originCountry: 'CN',
    warrantyYears: 2,
    warrantyTerms: null,
    paymentTerms: null,
    validUntil: null,
    conditionsText: null,
    meetsSpec: true,
    complianceNotes: null,
    batterySnapshotJson: '{}',
    status: 'accepted',
    submittedAt: null,
    createdAt: 0,
    manufacturerCompanyName: 'Acme Cells',
    manufacturerEmail: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────
// executeRiskStep
// ─────────────────────────────────────────────
describe('executeRiskStep', () => {
  it('should return ready status with input_params when workflow has sufficient data', async () => {
    mockGetWorkflow.mockResolvedValue(makeWorkflow());

    const result = await executeRiskStep(mockDb, 'wf-test-1', 'user-1');

    expect(result.success).toBe(true);
    expect(result.step).toBe('risk_assessment');
    expect(result.summary).toContain('ready');
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      mockDb, 'wf-test-1', 'user-1', 'risk_assessment', 'ready',
      expect.objectContaining({ input_params: expect.any(Object) }),
    );
  });

  it('should return skipped when workflow has no data for risk assessment', async () => {
    mockGetWorkflow.mockResolvedValue(makeWorkflow({
      requirements: null,
      sizingResult: null,
    }));

    const result = await executeRiskStep(mockDb, 'wf-test-1', 'user-1');

    expect(result.success).toBe(true);
    expect(result.step).toBe('risk_assessment');
    expect(result.summary).toContain('Skipped');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      mockDb, 'wf-test-1', 'user-1', 'risk_assessment', 'skipped',
      expect.any(String),
    );
  });

  it('should return error when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await executeRiskStep(mockDb, 'wf-test-1', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });
});

// ─────────────────────────────────────────────
// executeLogisticsStep
// ─────────────────────────────────────────────
describe('executeLogisticsStep', () => {
  beforeEach(() => {
    // vi.clearAllMocks() does not reset implementations, so a reply fixture from
    // one case would otherwise leak into the next.
    mockGetAcceptedResponse.mockResolvedValue(null);
  });

  it('should store result in input_params via updateWorkflowStepWithParams (not updateWorkflowResult)', async () => {
    const mockLogisticsResult = {
      hazmatClassification: { chemistry: 'VRLA', unNumber: 'UN2800', properShippingName: 'Test', packingGroup: 'II', hazardClass: '8' },
      containerization: { containersNeeded: 2, totalWeightKg: 120 },
      landedCost: { totalCost: 5000, transportMode: 'sea' },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow());
    mockCalculateLogistics.mockReturnValue(mockLogisticsResult as unknown as ReturnType<typeof calculateLogistics>);

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'US');

    expect(result.success).toBe(true);
    expect(result.step).toBe('logistics');
    expect(result.result).toBeDefined();
    // Key assertion: uses updateWorkflowStepWithParams (stores input_params), NOT updateWorkflowResult
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      mockDb, 'wf-test-1', 'user-1', 'logistics', 'complete',
      expect.objectContaining({
        input_params: expect.any(Object),
        resultSummary: expect.any(String),
      }),
    );
  });

  it('should return skipped when no chemistry data available', async () => {
    mockGetWorkflow.mockResolvedValue(makeWorkflow({
      requirements: null,
      sizingResult: null,
    }));

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'US');

    expect(result.success).toBe(true);
    expect(result.summary).toContain('Skipped');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      mockDb, 'wf-test-1', 'user-1', 'logistics', 'skipped',
      expect.any(String),
    );
  });

  it('should return error when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'US');

    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });

  it('should return failed when calculateLogistics throws', async () => {
    mockGetWorkflow.mockResolvedValue(makeWorkflow());
    mockCalculateLogistics.mockImplementation(() => { throw new Error('Bad input'); });

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'US');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Bad input');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      mockDb, 'wf-test-1', 'user-1', 'logistics', 'failed', 'Bad input',
    );
  });

  it('should persist the destination next to the result (EBATT-653)', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'VRLA', unNumber: 'UN2800' },
      containerization: { containersNeeded: 2, totalWeightKg: 120 },
      landedCost: { totalCost: 5000, transportMode: 'sea' },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow());
    // mockImplementation, not mockReturnValue: the previous case leaves a throwing
    // implementation and vi.clearAllMocks() does not reset implementations.
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.destinationCountry).toBe('NZ');
    expect(params.input_params?.containerization).toEqual(fixture.containerization);
    expect(result.result).toBeDefined();
    expect(result.result).not.toHaveProperty('destinationCountry');
  });

  // EBATT-655 T11: the mapper normalises a name/alias pair before the engine
  // and storage see it. Fails on main (stores and passes 'New Zealand').
  it('should store the normalised destination from a country name (EBATT-655 T11)', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'VRLA', unNumber: 'UN2800' },
      containerization: { containersNeeded: 2, totalWeightKg: 120 },
      landedCost: { totalCost: 5000, transportMode: 'sea' },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow());
    // mockImplementation, not mockReturnValue: the earlier throwing case
    // survives vi.clearAllMocks() (see the EBATT-653 case above).
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'China', 'New Zealand');

    expect(mockCalculateLogistics).toHaveBeenCalledWith(
      expect.objectContaining({ originCountry: 'CN', destinationCountry: 'NZ' }),
    );
    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.destinationCountry).toBe('NZ');
    expect(params.input_params?.containerization).toEqual(fixture.containerization);
    expect(result.result).toBeDefined();
    expect(result.result).not.toHaveProperty('destinationCountry');
  });

  // EBATT-655 T12: regression pin (A2) for the pass-through boundary — an
  // unknown value is stored unchanged rather than guessed at.
  it('should store an unknown destination unchanged (EBATT-655 T12)', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'VRLA', unNumber: 'UN2800' },
      containerization: { containersNeeded: 2, totalWeightKg: 120 },
      landedCost: { totalCost: 5000, transportMode: 'sea' },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow());
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'de');

    expect(mockCalculateLogistics).toHaveBeenCalledWith(
      expect.objectContaining({ destinationCountry: 'de' }),
    );
    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.destinationCountry).toBe('de');
    expect(result.result).toBeDefined();
  });

  // EBATT-661 T1 (D1): the exact object handed to the engine is the object
  // stored as input_params.calculationInput — reference identity, not a clone.
  // Fails on main: calculationInput does not exist.
  it('should store the exact calculator input as calculationInput (EBATT-661 T1)', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'LiFePO4', unNumber: 'UN3480' },
      containerization: { containersRequired: 2, totalBatteriesLoaded: 40 },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow({
      requirements: {
        chemistry: 'LiFePO4',
        batteryWeightKg: 62.5,
        batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
        quantity: 40,
      },
    }));
    // mockImplementation, not mockReturnValue: an earlier case leaves a throwing
    // implementation and vi.clearAllMocks() does not reset implementations.
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    const engineArg = mockCalculateLogistics.mock.calls[0][0];
    expect(engineArg).toEqual({
      chemistry: 'LiFePO4',
      batteryWeightKg: 62.5,
      batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
      quantity: 40,
      palletType: 'EUR',
      transportMode: 'sea',
      originCountry: 'CN',
      destinationCountry: 'NZ',
    });

    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.calculationInput).toBe(engineArg);
    expect(params.input_params?.destinationCountry).toBe('NZ');
  });

  // EBATT-663 T15 (A1): the estimate flags are a SIBLING of calculationInput,
  // so the engine argument remains the exact object stored as calculationInput.
  it('should store estimate flags beside the calculator input (EBATT-663 T15)', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'LiFePO4', unNumber: 'UN3480' },
      containerization: { containersRequired: 2, totalBatteriesLoaded: 40 },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow({
      requirements: { chemistry: 'LiFePO4' },
      sizingResult: null,
    }));
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    const engineArg = mockCalculateLogistics.mock.calls[0][0];
    expect(engineArg).not.toHaveProperty('estimated');

    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.calculationInput).toBe(engineArg);
    expect(params.input_params?.estimatedInputs).toEqual({
      weight: true,
      dimensions: true,
      quantity: true,
    });
  });

  // EBATT-663 T16 (A1): supplied values store explicit false, not absent.
  it('should store false flags for supplied inputs (EBATT-663 T16)', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'LiFePO4', unNumber: 'UN3480' },
      containerization: { containersRequired: 2, totalBatteriesLoaded: 40 },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow({
      requirements: {
        chemistry: 'LiFePO4',
        batteryWeightKg: 62.5,
        batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
        quantity: 40,
      },
    }));
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.estimatedInputs).toEqual({
      weight: false,
      dimensions: false,
      quantity: false,
    });
    expect(params.input_params?.destinationCountry).toBe('NZ');
    expect(params.input_params?.containerization).toEqual(fixture.containerization);
  });

  it('should not read an accepted reply or anchor goods when the workflow has no RFQ', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'VRLA', unNumber: 'UN2800' },
      containerization: { containersRequired: 2 },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow());
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    expect(mockGetAcceptedResponse).not.toHaveBeenCalled();
    const engineArg = mockCalculateLogistics.mock.calls[0][0];
    expect(engineArg).not.toHaveProperty('goodsValueUsd');
    expect(engineArg).not.toHaveProperty('goodsValueAmount');
    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.acceptedQuote).toBeNull();
    expect(params.input_params?.landedCost).toBeUndefined();
  });

  it('should anchor an accepted FOB reply as the goods value and store its provenance', async () => {
    const actual = await vi.importActual<typeof import('@/lib/logistics/logistics-calculator')>(
      '@/lib/logistics/logistics-calculator',
    );
    mockGetWorkflow.mockResolvedValue(makeWorkflow({
      quoteRequestId: 'qr-1',
      requirements: {
        chemistry: 'LiFePO4',
        batteryWeightKg: 62.5,
        batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
        quantity: 40,
      },
    }));
    mockGetAcceptedResponse.mockResolvedValue(makeAcceptedReply());
    mockCalculateLogistics.mockImplementation(actual.calculateLogistics);

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'US', 'NZ');

    const engineArg = mockCalculateLogistics.mock.calls[0][0];
    expect(engineArg).toEqual(expect.objectContaining({
      originCountry: 'CN',
      goodsValueUsd: 2000,
    }));
    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.calculationInput).toBe(engineArg);
    expect(params.input_params?.acceptedQuote).toEqual(expect.objectContaining({
      responseId: 'resp-1',
      manufacturerName: 'Acme Cells',
      unitPriceAmount: 200,
      unitPriceCurrency: 'USD',
      quantityOffered: 10,
      incotermLabel: 'FOB',
      originCountry: 'CN',
      goodsValueUsd: 2000,
      valuationError: null,
    }));

    const landedCost = result.result?.landedCost as Record<string, unknown>;
    const lineItems = landedCost.lineItems as Array<{ component: string; amount: number | null }>;
    const goodsLine = lineItems.find((item) => item.component === 'Goods Value');
    expect(goodsLine?.amount).toBe(2000);
    expect(landedCost.estimateComplete).toBe(false);
    expect(result.summary).toContain('freight not estimated');
  });

  it('should treat a legacy reply with no Incoterm as FOB (assumed)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/logistics/logistics-calculator')>(
      '@/lib/logistics/logistics-calculator',
    );
    mockGetWorkflow.mockResolvedValue(makeWorkflow({ quoteRequestId: 'qr-1' }));
    mockGetAcceptedResponse.mockResolvedValue(makeAcceptedReply({ incoterm: null }));
    mockCalculateLogistics.mockImplementation(actual.calculateLogistics);

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    const landedCost = result.result?.landedCost as Record<string, unknown>;
    const lineItems = landedCost.lineItems as Array<{
      component: string;
      amount: number | null;
      description: string;
    }>;
    const goodsLine = lineItems.find((item) => item.component === 'Goods Value');
    expect(goodsLine?.amount).toBe(2000);
    expect(goodsLine?.description).toContain('FOB (assumed)');

    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.acceptedQuote).toEqual(expect.objectContaining({
      incotermLabel: 'FOB (assumed)',
      goodsValueUsd: 2000,
    }));
  });

  it('should convert an accepted NZD FOB reply at the dated ECB rate', async () => {
    const actual = await vi.importActual<typeof import('@/lib/logistics/logistics-calculator')>(
      '@/lib/logistics/logistics-calculator',
    );
    mockGetWorkflow.mockResolvedValue(makeWorkflow({ quoteRequestId: 'qr-1' }));
    mockGetAcceptedResponse.mockResolvedValue(makeAcceptedReply({
      unitPriceAmount: 100,
      unitPriceCurrency: 'NZD',
    }));
    mockCalculateLogistics.mockImplementation(actual.calculateLogistics);

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    const landedCost = result.result?.landedCost as Record<string, unknown>;
    const lineItems = landedCost.lineItems as Array<{
      component: string;
      amount: number | null;
      description: string;
    }>;
    const goodsLine = lineItems.find((item) => item.component === 'Goods Value');
    expect(goodsLine?.amount).toBeGreaterThan(0);
    expect(goodsLine?.description).toContain('2026-11-23');
    expect(goodsLine?.description).toContain('NZD');

    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.acceptedQuote).toEqual(expect.objectContaining({
      unitPriceCurrency: 'NZD',
      goodsValueUsd: goodsLine?.amount,
    }));
  });

  it('should refuse a CIF-inclusive accepted price instead of inventing freight', async () => {
    const actual = await vi.importActual<typeof import('@/lib/logistics/logistics-calculator')>(
      '@/lib/logistics/logistics-calculator',
    );
    mockGetWorkflow.mockResolvedValue(makeWorkflow({ quoteRequestId: 'qr-1' }));
    mockGetAcceptedResponse.mockResolvedValue(makeAcceptedReply({ incoterm: 'CIF' }));
    mockCalculateLogistics.mockImplementation(actual.calculateLogistics);

    const result = await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'CN', 'NZ');

    expect(result.result).not.toHaveProperty('landedCost');
    expect(result.summary).toContain('landed cost not computed');
    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.acceptedQuote).toEqual(expect.objectContaining({
      goodsValueUsd: null,
      valuationError: expect.stringContaining('freight figure'),
    }));
    expect(params.input_params?.hazmat).toBeDefined();
    expect(params.input_params?.containerization).toBeDefined();
  });

  it('should fall back to the tool origin when the accepted reply has no origin', async () => {
    const fixture = {
      hazmatClassification: { chemistry: 'VRLA', unNumber: 'UN2800' },
      containerization: { containersRequired: 2 },
    };
    mockGetWorkflow.mockResolvedValue(makeWorkflow({ quoteRequestId: 'qr-1' }));
    mockGetAcceptedResponse.mockResolvedValue(makeAcceptedReply({ originCountry: null }));
    mockCalculateLogistics.mockImplementation(
      () => fixture as unknown as ReturnType<typeof calculateLogistics>,
    );

    await executeLogisticsStep(mockDb, 'wf-test-1', 'user-1', 'China', 'NZ');

    const engineArg = mockCalculateLogistics.mock.calls[0][0];
    expect(engineArg).toEqual(expect.objectContaining({ originCountry: 'CN' }));
    const calls = mockUpdateStepWithParams.mock.calls;
    const params = calls[calls.length - 1][5];
    expect(params.input_params?.acceptedQuote).toEqual(expect.objectContaining({ originCountry: null }));
  });
});

// ─────────────────────────────────────────────
// acceptedQuoteAnchor (pure mapping)
// ─────────────────────────────────────────────
describe('acceptedQuoteAnchor', () => {
  it('should refuse a DAP price with the conversion reason intact', () => {
    const anchor = acceptedQuoteAnchor({
      unitPriceAmount: 200,
      unitPriceCurrency: 'USD',
      quantityOffered: 10,
      incoterm: 'DAP',
      originCountry: 'CN',
    });

    expect(anchor.ok).toBe(false);
    if (!anchor.ok) {
      expect(anchor.reason).toContain('DAP');
      expect(anchor.reason).toContain('mixes goods with freight');
    }
  });

  it('should refuse an unrecognised Incoterm', () => {
    const anchor = acceptedQuoteAnchor({
      unitPriceAmount: 200,
      unitPriceCurrency: 'USD',
      quantityOffered: 10,
      incoterm: 'XYZ',
      originCountry: 'CN',
    });

    expect(anchor.ok).toBe(false);
    if (!anchor.ok) expect(anchor.reason).toContain('unrecognised Incoterm XYZ');
  });

  it('should refuse a CIF price for want of a freight figure', () => {
    const anchor = acceptedQuoteAnchor({
      unitPriceAmount: 200,
      unitPriceCurrency: 'USD',
      quantityOffered: 10,
      incoterm: 'CIF',
      originCountry: 'CN',
    });

    expect(anchor.ok).toBe(false);
    if (!anchor.ok) {
      expect(anchor.reason).toContain('CIF-inclusive');
      expect(anchor.reason).toContain('freight figure this step does not have');
    }
  });
});

// ─────────────────────────────────────────────
// Bridge functions (pure mapping)
// ─────────────────────────────────────────────
describe('mapWorkflowToRiskInput', () => {
  it('should return risk input when workflow has requirements', () => {
    const workflow = makeWorkflow();
    const input = mapWorkflowToRiskInput(workflow);
    expect(input).not.toBeNull();
    expect(input?.chemistry).toBeDefined();
  });

  it('should return null when workflow lacks both requirements and sizing result', () => {
    const workflow = makeWorkflow({ requirements: null, sizingResult: null });
    const input = mapWorkflowToRiskInput(workflow);
    expect(input).toBeNull();
  });
});

describe('mapWorkflowToLogisticsInput', () => {
  it('should return logistics input when workflow has chemistry', () => {
    const workflow = makeWorkflow();
    const input = mapWorkflowToLogisticsInput(workflow, 'CN', 'US');
    expect(input).not.toBeNull();
    expect(input?.chemistry).toBeDefined();
  });

  it('should return null when workflow lacks chemistry data', () => {
    const workflow = makeWorkflow({ requirements: null, sizingResult: null });
    const input = mapWorkflowToLogisticsInput(workflow, 'CN', 'US');
    expect(input).toBeNull();
  });
});

// ─────────────────────────────────────────────
// Tool creation (workflow-optional-tools.ts)
// ─────────────────────────────────────────────
describe('workflow optional tools', () => {
  it('should export createWorkflowOptionalTools that returns both tool objects', async () => {
    const { createWorkflowOptionalTools } = await import('@/lib/ai/tools/workflow-optional-tools');
    const mockEnv = { DB: mockDb } as Parameters<typeof createWorkflowOptionalTools>[0];
    const tools = createWorkflowOptionalTools(mockEnv, 'user-1');
    expect(tools.executeWorkflowRisk).toBeDefined();
    expect(tools.executeWorkflowLogistics).toBeDefined();
  });

  it('should export wrapStepExecutor from workflow-project-tools', async () => {
    const { wrapStepExecutor } = await import('@/lib/ai/tools/workflow-project-tools');
    expect(typeof wrapStepExecutor).toBe('function');
  });
});

// ─────────────────────────────────────────────
// getAvailableItems: risk_report + logistics_report
// ─────────────────────────────────────────────
describe('getAvailableItems', () => {
  it('should include risk_report as available when risk_assessment step is complete', () => {
    const workflow: Parameters<typeof getAvailableItems>[0] = {
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: {},
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'risk_assessment', status: 'complete' }],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 0,
      updatedAt: 0,
    };
    const items = getAvailableItems(workflow);
    const riskItem = items.find(i => i.type === 'risk_report');
    expect(riskItem).toBeDefined();
    expect(riskItem?.available).toBe(true);
  });

  it('should include logistics_report as available when logistics step is complete', () => {
    const workflow: Parameters<typeof getAvailableItems>[0] = {
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: {},
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'logistics', status: 'complete' }],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 0,
      updatedAt: 0,
    };
    const items = getAvailableItems(workflow);
    const logItem = items.find(i => i.type === 'logistics_report');
    expect(logItem).toBeDefined();
    expect(logItem?.available).toBe(true);
  });

  it('should mark risk_report unavailable when step is not complete', () => {
    const workflow: Parameters<typeof getAvailableItems>[0] = {
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: {},
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'risk_assessment', status: 'ready' }],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 0,
      updatedAt: 0,
    };
    const items = getAvailableItems(workflow);
    const riskItem = items.find(i => i.type === 'risk_report');
    expect(riskItem?.available).toBe(false);
  });
});

// ─────────────────────────────────────────────
// Compiler: risk_report and logistics_report handling
// ─────────────────────────────────────────────
describe('compiler risk_report', () => {
  it('should include riskAssessment in manifest when risk_report item is available', async () => {
    // Mock fflate zipSync to capture files
    vi.doMock('fflate', () => ({
      zipSync: vi.fn((files: Record<string, Uint8Array>) => {
        capturedFiles = { ...files };
        return new Uint8Array([0]);
      }),
      strToU8: (s: string) => new TextEncoder().encode(s),
    }));

    // Mock @react-pdf/renderer
    vi.doMock('@react-pdf/renderer', () => ({
      pdf: () => ({ toBlob: async () => new Blob(['test']) }),
    }));

    let capturedFiles: Record<string, Uint8Array> = {};

    const { compilePackageBlob } = await import('@/lib/design-package/compiler');

    const riskParams = { chemistry: 'vrla', systemVoltage: 125, overallRisk: 'medium' };
    const result = await compilePackageBlob(
      {
        workflowId: 'wf-test',
        projectType: 'substation',
        requirements: null,
        sizingResult: null,
        spatialResult: null,
        quoteRequestId: null,
        steps: [{ step: 'risk_assessment', status: 'complete', input_params: riskParams }],
        availableItems: [{ type: 'risk_report', available: true, label: 'Risk Report' }],
      },
      ['risk_report'],
    );

    expect(result.blob).toBeDefined();
    // Check manifest contains riskAssessment
    const manifestBytes = capturedFiles['manifest.json'];
    if (manifestBytes) {
      const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
      expect(manifest.riskAssessment).toEqual(riskParams);
    }
  });
});

describe('compiler logistics_report', () => {
  let capturedFiles: Record<string, Uint8Array> = {};

  beforeEach(() => {
    capturedFiles = {};
    vi.resetModules();

    vi.doMock('fflate', () => ({
      zipSync: vi.fn((files: Record<string, Uint8Array>) => {
        capturedFiles = { ...files };
        return new Uint8Array([0]);
      }),
      strToU8: (s: string) => new TextEncoder().encode(s),
    }));

    vi.doMock('@react-pdf/renderer', () => ({
      pdf: () => ({ toBlob: async () => new Blob(['pdf-bytes']) }),
    }));

    vi.doMock('@/components/tools/LogisticsReportPDF', () => ({
      default: () => null,
    }));

    // Also mock React.createElement for the dynamic import path
    vi.doMock('react', async () => {
      const actual = await vi.importActual<typeof import('react')>('react');
      return { ...actual, createElement: actual.createElement };
    });
  });

  it('should generate logistics-report.pdf when logistics step has input_params', async () => {
    const { compilePackageBlob } = await import('@/lib/design-package/compiler');

    const logisticsResult = {
      hazmatClassification: { chemistry: 'VRLA', unNumber: 'UN2800' },
      containerization: { containersNeeded: 2, totalWeightKg: 120 },
      landedCost: { totalCost: 5000, transportMode: 'sea' },
    };

    const result = await compilePackageBlob(
      {
        workflowId: 'wf-test',
        projectType: 'substation',
        requirements: null,
        sizingResult: null,
        spatialResult: null,
        quoteRequestId: null,
        steps: [{ step: 'logistics', status: 'complete', input_params: logisticsResult }],
        availableItems: [{ type: 'logistics_report', available: true, label: 'Logistics Report' }],
      },
      ['logistics_report'],
    );

    expect(result.blob).toBeDefined();
    expect(capturedFiles['logistics-report.pdf']).toBeDefined();
  });

  it('should skip logistics PDF when step has no input_params', async () => {
    const { compilePackageBlob } = await import('@/lib/design-package/compiler');

    const result = await compilePackageBlob(
      {
        workflowId: 'wf-test',
        projectType: 'substation',
        requirements: null,
        sizingResult: null,
        spatialResult: null,
        quoteRequestId: null,
        steps: [{ step: 'logistics', status: 'complete' }],
        availableItems: [{ type: 'logistics_report', available: true, label: 'Logistics Report' }],
      },
      ['logistics_report'],
    );

    expect(result.blob).toBeDefined();
    expect(capturedFiles['logistics-report.pdf']).toBeUndefined();
  });
});
