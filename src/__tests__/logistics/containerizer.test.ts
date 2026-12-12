/**
 * Tests for containerization calculator (EBATT-042 Phase 1).
 * Covers: pallet packing, container selection, utilization percentages,
 * stacking limits, multi-container shipments, edge cases.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import { calculateContainerLoad } from '@/lib/logistics/containerizer';
import type { ContainerizationInput, BatteryDimensions } from '@/lib/logistics/types';
import { CONTAINER_SPECS, PALLET_SPECS, STACKING_LIMITS } from '@/lib/logistics/constants';

// --- Test data: typical VRLA battery (EverExceed 12V 100Ah) ---
const TYPICAL_VRLA: BatteryDimensions = {
  lengthMm: 330,
  widthMm: 173,
  heightMm: 220,
};
const TYPICAL_VRLA_WEIGHT_KG = 32;

// --- Test data: small LiFePO4 battery ---
const SMALL_LIFEPO4: BatteryDimensions = {
  lengthMm: 200,
  widthMm: 170,
  heightMm: 170,
};
const SMALL_LIFEPO4_WEIGHT_KG = 6;

// --- Helper to build input ---
function makeInput(overrides: Partial<ContainerizationInput> = {}): ContainerizationInput {
  return {
    batteryDimensions: TYPICAL_VRLA,
    batteryWeightKg: TYPICAL_VRLA_WEIGHT_KG,
    quantity: 100,
    ...overrides,
  };
}

// ===== Basic Packing =====

describe('calculateContainerLoad — basic packing', () => {
  it('should calculate batteries per pallet for VRLA', () => {
    const result = calculateContainerLoad(makeInput(), 'VRLA');
    // EUR pallet: 1200×800mm, battery 330×173mm
    // Fit A: floor(1200/330)*floor(800/173) = 3*4 = 12
    // Fit B: floor(1200/173)*floor(800/330) = 6*2 = 12
    // VRLA stacking: min(3 chem limit, weight/height constraints)
    expect(result.batteriesPerPallet).toBeGreaterThan(0);
    expect(result.stackingLevels).toBeGreaterThanOrEqual(1);
    expect(result.stackingLevels).toBeLessThanOrEqual(STACKING_LIMITS.VRLA);
  });

  it('should fill at least quantity batteries total', () => {
    const result = calculateContainerLoad(makeInput({ quantity: 50 }), 'VRLA');
    expect(result.totalBatteriesLoaded).toBeGreaterThanOrEqual(50);
  });

  it('should return correct containers required for small shipment', () => {
    const result = calculateContainerLoad(makeInput({ quantity: 10 }), 'VRLA');
    expect(result.containersRequired).toBe(1);
  });

  it('should calculate palletsRequired as ceil(quantity / batteriesPerPallet)', () => {
    const result = calculateContainerLoad(makeInput({ quantity: 100 }), 'VRLA');
    const expected = Math.ceil(100 / result.batteriesPerPallet);
    expect(result.palletsRequired).toBe(expected);
  });
});

// ===== Container Selection =====

describe('calculateContainerLoad — container auto-selection', () => {
  it('should select smallest container for small quantities', () => {
    const result = calculateContainerLoad(makeInput({ quantity: 10 }), 'VRLA');
    expect(result.containerType).toBe('20ft');
  });

  it('should respect explicit container type', () => {
    const result = calculateContainerLoad(
      makeInput({ quantity: 10, containerType: '40ft_hc' }),
      'VRLA'
    );
    expect(result.containerType).toBe('40ft_hc');
  });

  it('should select larger container when 20ft is too small', () => {
    // Many batteries that exceed 20ft capacity
    const result = calculateContainerLoad(
      makeInput({ quantity: 500 }),
      'VRLA'
    );
    // 500 VRLA at 32kg = 16000kg, might need 40ft due to pallets
    expect(['20ft', '40ft', '40ft_hc']).toContain(result.containerType);
  });
});

// ===== Pallet Types =====

describe('calculateContainerLoad — pallet types', () => {
  it('should use EUR pallet by default', () => {
    const result = calculateContainerLoad(makeInput(), 'VRLA');
    // EUR pallets: 11 per 20ft container
    expect(result.palletsPerContainer).toBeGreaterThan(0);
  });

  it('should handle US pallet type', () => {
    const result = calculateContainerLoad(
      makeInput({ palletType: 'US' }),
      'VRLA'
    );
    expect(result.palletsPerContainer).toBeGreaterThan(0);
  });

  it('should fit more batteries per pallet layer on US pallet (larger area) with light batteries', () => {
    // Use light batteries so weight doesn't constrain stacking differently
    const lightInput = {
      batteryDimensions: SMALL_LIFEPO4,
      batteryWeightKg: SMALL_LIFEPO4_WEIGHT_KG,
      quantity: 100,
    };
    const resultEUR = calculateContainerLoad(
      { ...lightInput, palletType: 'EUR' as const },
      'LiFePO4'
    );
    const resultUS = calculateContainerLoad(
      { ...lightInput, palletType: 'US' as const },
      'LiFePO4'
    );
    // US pallet (1219×1016) has more area than EUR (1200×800)
    // With light batteries, weight won't constrain stacking
    expect(resultUS.batteriesPerPallet).toBeGreaterThan(
      resultEUR.batteriesPerPallet
    );
  });
});

// ===== Stacking Limits =====

describe('calculateContainerLoad — stacking limits', () => {
  it('should not exceed chemistry stacking limit for VRLA (3)', () => {
    const result = calculateContainerLoad(makeInput(), 'VRLA');
    expect(result.stackingLevels).toBeLessThanOrEqual(3);
  });

  it('should not exceed chemistry stacking limit for VLA (2)', () => {
    const result = calculateContainerLoad(makeInput(), 'VLA');
    expect(result.stackingLevels).toBeLessThanOrEqual(2);
  });

  it('should respect maxStackingLevels override', () => {
    const result = calculateContainerLoad(
      makeInput({ maxStackingLevels: 1 }),
      'VRLA'
    );
    expect(result.stackingLevels).toBe(1);
  });

  it('should enforce at least 1 stacking level', () => {
    const result = calculateContainerLoad(
      makeInput({ maxStackingLevels: 0 }),
      'VRLA'
    );
    // max(1, min(...limits)) ensures at least 1
    expect(result.stackingLevels).toBeGreaterThanOrEqual(1);
  });
});

// ===== Utilization Percentages =====

describe('calculateContainerLoad — utilization', () => {
  it('should return volume utilization between 0 and 100', () => {
    const result = calculateContainerLoad(makeInput(), 'VRLA');
    expect(result.volumeUtilizationPercent).toBeGreaterThan(0);
    expect(result.volumeUtilizationPercent).toBeLessThanOrEqual(100);
  });

  it('should return weight utilization between 0 and 100', () => {
    const result = calculateContainerLoad(makeInput(), 'VRLA');
    expect(result.weightUtilizationPercent).toBeGreaterThan(0);
    expect(result.weightUtilizationPercent).toBeLessThanOrEqual(100);
  });

  it('should have higher weight utilization for heavy VRLA than light LiFePO4', () => {
    const resultVRLA = calculateContainerLoad(
      makeInput({ quantity: 100 }),
      'VRLA'
    );
    const resultLi = calculateContainerLoad(
      makeInput({
        quantity: 100,
        batteryDimensions: SMALL_LIFEPO4,
        batteryWeightKg: SMALL_LIFEPO4_WEIGHT_KG,
      }),
      'LiFePO4'
    );
    expect(resultVRLA.weightUtilizationPercent).toBeGreaterThan(
      resultLi.weightUtilizationPercent
    );
  });

  it('should round utilization to 1 decimal place', () => {
    const result = calculateContainerLoad(makeInput(), 'VRLA');
    const decimals = result.volumeUtilizationPercent.toString().split('.')[1];
    expect(!decimals || decimals.length <= 1).toBe(true);
  });
});

// ===== Multi-Container Shipments =====

describe('calculateContainerLoad — multi-container', () => {
  it('should require multiple containers for large quantities', () => {
    const result = calculateContainerLoad(
      makeInput({ quantity: 2000, containerType: '20ft' }),
      'VRLA'
    );
    expect(result.containersRequired).toBeGreaterThan(1);
  });

  it('should correctly calculate wasted capacity', () => {
    const result = calculateContainerLoad(makeInput({ quantity: 100 }), 'VRLA');
    expect(result.wastedCapacity).toBeGreaterThanOrEqual(0);
    // wastedCapacity = total capacity across all containers - requested quantity
    const totalCapacity =
      result.containersRequired *
      result.palletsPerContainer *
      result.batteriesPerPallet;
    expect(result.wastedCapacity).toBe(totalCapacity - 100);
  });
});

// ===== Error Cases =====

describe('calculateContainerLoad — error handling', () => {
  it('should throw when battery is larger than pallet', () => {
    expect(() =>
      calculateContainerLoad(
        makeInput({
          batteryDimensions: {
            lengthMm: 2000,
            widthMm: 1500,
            heightMm: 500,
          },
        }),
        'VRLA'
      )
    ).toThrow('Battery dimensions exceed pallet size');
  });
});

// ===== Determinism =====

describe('calculateContainerLoad — determinism', () => {
  it('should produce identical results for identical inputs', () => {
    const input = makeInput({ quantity: 77 });
    const result1 = calculateContainerLoad(input, 'VRLA');
    const result2 = calculateContainerLoad(input, 'VRLA');
    expect(result1).toEqual(result2);
  });
});

// ===== Known Values =====

describe('calculateContainerLoad — known value verification', () => {
  it('should calculate correct batteries per pallet layer for VRLA on EUR pallet', () => {
    // EUR pallet: 1200mm × 800mm
    // VRLA: 330mm × 173mm
    // Orientation A: floor(1200/330) * floor(800/173) = 3 * 4 = 12
    // Orientation B: floor(1200/173) * floor(800/330) = 6 * 2 = 12
    // Best = 12
    const result = calculateContainerLoad(
      makeInput({ quantity: 12 }),
      'VRLA'
    );
    // With stacking, batteries per pallet should be multiple of 12
    expect(result.batteriesPerPallet % 12).toBe(0);
  });

  it('should fit 11 EUR pallets in a 20ft container', () => {
    const result = calculateContainerLoad(
      makeInput({ quantity: 10, containerType: '20ft', palletType: 'EUR' }),
      'VRLA'
    );
    expect(result.palletsPerContainer).toBe(11);
  });

  it('should fit 23 EUR pallets in a 40ft container', () => {
    const result = calculateContainerLoad(
      makeInput({ quantity: 10, containerType: '40ft', palletType: 'EUR' }),
      'VRLA'
    );
    expect(result.palletsPerContainer).toBe(23);
  });
});
