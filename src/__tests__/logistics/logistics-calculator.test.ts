/**
 * Tests for logistics calculator orchestrator (EBATT-042 Sprint 3 Phase 2).
 * Verifies: full pipeline with landed cost, partial pipeline without,
 * chemistry threading, parameter mapping between engines, error propagation.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import { calculateLogistics } from '@/lib/logistics/logistics-calculator';
import type { LogisticsCalculateInput } from '@/lib/logistics/schemas';

/** Base input shared across tests — VRLA, moderate dimensions. */
const BASE_INPUT: LogisticsCalculateInput = {
  chemistry: 'VRLA',
  batteryDimensions: { lengthMm: 350, widthMm: 175, heightMm: 275 },
  batteryWeightKg: 30,
  quantity: 100,
  palletType: 'EUR',
  transportMode: 'sea',
};

/** Full input with all 4 landed cost params. */
const FULL_INPUT: LogisticsCalculateInput = {
  ...BASE_INPUT,
  originCountry: 'CN',
  destinationCountry: 'US',
  baseFreightUsd: 3500,
  cifValueUsd: 50000,
};

describe('calculateLogistics — full pipeline', () => {
  it('should return all 3 sections when landed cost params provided', () => {
    const result = calculateLogistics(FULL_INPUT);

    expect(result.hazmat).toBeDefined();
    expect(result.containerization).toBeDefined();
    expect(result.landedCost).toBeDefined();
  });

  it('should return hazmat classification with correct UN number for VRLA', () => {
    const result = calculateLogistics(FULL_INPUT);

    expect(result.hazmat.unNumber).toBe('UN2800');
    expect(result.hazmat.hazardClass).toBe('8');
  });

  it('should return containerization with containers required', () => {
    const result = calculateLogistics(FULL_INPUT);

    expect(result.containerization.containersRequired).toBeGreaterThanOrEqual(1);
    expect(result.containerization.totalBatteriesLoaded).toBeLessThanOrEqual(
      FULL_INPUT.quantity
    );
  });

  it('should compute landed cost with correct HS code for VRLA', () => {
    const result = calculateLogistics(FULL_INPUT);

    expect(result.landedCost).toBeDefined();
    expect(result.landedCost!.hsCode).toBe('8507.20');
    expect(result.landedCost!.currency).toBe('USD');
    expect(result.landedCost!.totalLandedCostUsd).toBeGreaterThan(0);
  });

  it('should have 9 line items in landed cost breakdown (goods value + 8 charges, #2376)', () => {
    const result = calculateLogistics(FULL_INPUT);

    expect(result.landedCost!.lineItems).toHaveLength(9);
  });

  it('should compute landed cost from a goodsValueUsd anchor alone (EBATT-809)', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      baseFreightUsd: 3000,
      goodsValueUsd: 90450,
    });

    expect(result.landedCost).toBeDefined();
    const goods = result.landedCost!.lineItems.find((li) => li.component === 'Goods Value');
    expect(goods?.amount).toBe(90450);
    const duty = result.landedCost!.lineItems.find((li) => li.component === 'Import Duty');
    // 3.5% of the goods value: the US valuation basis is FOB.
    expect(duty?.amount).toBe(3165.75);
  });
});

describe('calculateLogistics — partial pipeline (no landed cost)', () => {
  it('should return 2 sections when landed cost params omitted', () => {
    const result = calculateLogistics(BASE_INPUT);

    expect(result.hazmat).toBeDefined();
    expect(result.containerization).toBeDefined();
    expect(result.landedCost).toBeUndefined();
  });

  it('should skip landed cost when only originCountry provided', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
    });

    expect(result.landedCost).toBeUndefined();
  });

  it('should skip landed cost when baseFreightUsd missing', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      cifValueUsd: 50000,
    });

    expect(result.landedCost).toBeUndefined();
  });

  it('should skip landed cost when neither valuation anchor is supplied', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      baseFreightUsd: 3500,
    });

    expect(result.landedCost).toBeUndefined();
  });
});

describe('calculateLogistics — chemistry threading', () => {
  it('should thread LiFePO4 through all 3 engines', () => {
    const input: LogisticsCalculateInput = {
      ...FULL_INPUT,
      chemistry: 'LiFePO4',
    };
    const result = calculateLogistics(input);

    // Hazmat: LiFePO4 is lithium → UN3480
    expect(result.hazmat.unNumber).toBe('UN3480');
    expect(result.hazmat.hazardClass).toBe('9');

    // Landed cost: LiFePO4 → HS 8507.60
    expect(result.landedCost!.hsCode).toBe('8507.60');
  });

  it('should thread NiCd through hazmat and containerization', () => {
    const input: LogisticsCalculateInput = {
      ...FULL_INPUT,
      chemistry: 'NiCd',
    };
    const result = calculateLogistics(input);

    expect(result.hazmat.unNumber).toBe('UN2795');
    expect(result.hazmat.hazardClass).toBe('8');
    expect(result.containerization.containersRequired).toBeGreaterThanOrEqual(1);
    expect(result.landedCost!.hsCode).toBe('8507.30');
  });
});

describe('calculateLogistics — parameter mapping', () => {
  it('should map containersRequired to landed cost containerCount', () => {
    const result = calculateLogistics(FULL_INPUT);

    // Terminal handling scales with container count
    const terminalItem = result.landedCost!.lineItems.find(
      (li) => li.component === 'Terminal Handling'
    );
    expect(terminalItem).toBeDefined();
    // Terminal = (350 + 450) * containerCount
    const expectedTerminal =
      800 * result.containerization.containersRequired;
    expect(terminalItem!.amount).toBe(expectedTerminal);
  });

  it('should map hazardClass to landed cost hazmatClass', () => {
    const result = calculateLogistics(FULL_INPUT);

    // VRLA → hazardClass '8' → Class 8 surcharge ($150/container)
    const hazmatItem = result.landedCost!.lineItems.find(
      (li) => li.component === 'Hazmat Surcharge'
    );
    expect(hazmatItem).toBeDefined();
    expect(hazmatItem!.description).toContain('Class 8');
  });

  it('should map lithium hazardClass 9 to landed cost surcharge', () => {
    const input: LogisticsCalculateInput = {
      ...FULL_INPUT,
      chemistry: 'LiFePO4',
    };
    const result = calculateLogistics(input);

    const hazmatItem = result.landedCost!.lineItems.find(
      (li) => li.component === 'Hazmat Surcharge'
    );
    expect(hazmatItem).toBeDefined();
    expect(hazmatItem!.description).toContain('Class 9');
  });
});

describe('calculateLogistics — error propagation', () => {
  it('should throw when battery exceeds pallet size', () => {
    const oversized: LogisticsCalculateInput = {
      ...BASE_INPUT,
      batteryDimensions: { lengthMm: 2000, widthMm: 2000, heightMm: 2000 },
    };

    expect(() => calculateLogistics(oversized)).toThrow(
      'Battery dimensions exceed pallet size'
    );
  });
});

describe('calculateLogistics — quote-currency goods anchor (EBATT-810 case 8)', () => {
  it('should convert an NZD goodsValueAmount to USD and carry fxConversion', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      baseFreightUsd: 3000,
      goodsValueAmount: 100000,
      goodsValueCurrency: 'NZD',
    });

    const goods = result.landedCost!.lineItems.find((li) => li.component === 'Goods Value');
    expect(goods?.amount).toBe(54479.8);
    expect(goods?.description).toContain('goods value converted from NZD 100000.00');
    expect(goods?.description).toContain('2026-11-23');
    expect(result.fxConversion?.date).toBe('2026-11-23');
    expect(result.fxConversion?.usdPerUnit).toBe(0.544798);
    expect(result.fxConversion?.amount).toBe(100000);
  });

  it('should not attach fxConversion to an existing USD goodsValueUsd anchor', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      baseFreightUsd: 3000,
      goodsValueUsd: 90450,
    });

    expect(result.fxConversion).toBeUndefined();
  });

  it('should pass a USD goodsValueAmount through with no conversion note or fxConversion', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      baseFreightUsd: 3000,
      goodsValueAmount: 5,
      goodsValueCurrency: 'USD',
    });

    const goods = result.landedCost!.lineItems.find((li) => li.component === 'Goods Value');
    expect(goods?.amount).toBe(5);
    expect(goods?.description).not.toContain('converted from');
    expect(result.fxConversion).toBeUndefined();
  });
});

describe('calculateLogistics — goods anchor without freight (EBATT-814)', () => {
  it('should return a partial landed cost when a goods anchor has no freight', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      goodsValueUsd: 2000,
    });

    expect(result.landedCost).toBeDefined();
    expect(result.landedCost!.estimateComplete).toBe(false);
    expect(result.landedCost!.totalLandedCostUsd).toBeNull();
    expect(result.landedCost!.estimatedSubtotalUsd).toBe(3170);

    const goods = result.landedCost!.lineItems.find((li) => li.component === 'Goods Value');
    expect(goods?.amount).toBe(2000);

    const freight = result.landedCost!.lineItems.find((li) => li.component === 'Base Freight');
    expect(freight?.amount).toBeNull();
  });

  it('should convert a non-USD goods anchor with no freight and keep the FX note', () => {
    const result = calculateLogistics({
      ...BASE_INPUT,
      originCountry: 'CN',
      destinationCountry: 'US',
      goodsValueAmount: 100000,
      goodsValueCurrency: 'NZD',
    });

    expect(result.landedCost).toBeDefined();
    expect(result.landedCost!.estimateComplete).toBe(false);

    const goods = result.landedCost!.lineItems.find((li) => li.component === 'Goods Value');
    expect(goods?.amount).toBe(54479.8);
    expect(goods?.description).toContain('goods value converted from NZD 100000.00');
    expect(goods?.description).toContain('2026-11-23');
    expect(result.fxConversion?.date).toBe('2026-11-23');
  });

  it('should append an engine-only goods value note without disturbing the arithmetic', () => {
    const result = calculateLogistics(
      {
        ...BASE_INPUT,
        originCountry: 'CN',
        destinationCountry: 'US',
        goodsValueUsd: 2000,
        baseFreightUsd: 3000,
      },
      { goodsValueNote: 'priced FOB' }
    );

    expect(result.landedCost).toBeDefined();
    expect(result.landedCost!.estimateComplete).toBe(true);

    const goods = result.landedCost!.lineItems.find((li) => li.component === 'Goods Value');
    expect(goods?.description).toContain('priced FOB');
  });
});
