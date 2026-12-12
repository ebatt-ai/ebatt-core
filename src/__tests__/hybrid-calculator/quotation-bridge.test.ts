import { describe, it, expect } from 'vitest';
import {
  estimateAnnualCycles,
  averageDOD,
  buildHybridQuoteTitle,
  serializeHybridSourceData,
} from '@/hooks/useRequestQuote';
import { sourceDataSchema, QUOTE_SOURCE_TYPES } from '@/lib/quotes/schemas';

describe('Hybrid Calculator Quotation Bridge', () => {
  // ── QUOTE_SOURCE_TYPES ──────────────────────────────────────────────────

  it('QUOTE_SOURCE_TYPES includes hybrid_calculator', () => {
    expect(QUOTE_SOURCE_TYPES).toContain('hybrid_calculator');
  });

  // ── estimateAnnualCycles ────────────────────────────────────────────────

  it('estimateAnnualCycles returns 0 for flat 100% SoC', () => {
    const flat = new Array(8760).fill(100);
    expect(estimateAnnualCycles(flat)).toBe(0);
  });

  it('estimateAnnualCycles counts midpoint crossings for oscillating SoC', () => {
    // Pattern: 80, 20, 80, 20, ... → crosses 50% twice per cycle
    const oscillating: number[] = [];
    for (let i = 0; i < 100; i++) {
      oscillating.push(i % 2 === 0 ? 80 : 20);
    }
    // 99 transitions, each crosses 50% → 99 crossings → 99/2 ≈ 50 cycles
    expect(estimateAnnualCycles(oscillating)).toBe(50);
  });

  it('estimateAnnualCycles returns 0 for empty array', () => {
    expect(estimateAnnualCycles([])).toBe(0);
  });

  it('estimateAnnualCycles returns 0 for single-element array', () => {
    expect(estimateAnnualCycles([80])).toBe(0);
  });

  // ── averageDOD ──────────────────────────────────────────────────────────

  it('averageDOD with constant 80% SoC returns 20', () => {
    const soc = new Array(100).fill(80);
    expect(averageDOD(soc)).toBe(20);
  });

  it('averageDOD with constant 100% SoC returns 0', () => {
    const soc = new Array(100).fill(100);
    expect(averageDOD(soc)).toBe(0);
  });

  it('averageDOD returns 0 for empty array', () => {
    expect(averageDOD([])).toBe(0);
  });

  // ── buildHybridQuoteTitle ───────────────────────────────────────────────

  it('buildHybridQuoteTitle formats correctly', () => {
    const title = buildHybridQuoteTitle('PV + Battery + Generator', 800);
    expect(title).toBe('Hybrid Simulation — PV + Battery + Generator 800kWh');
  });

  it('buildHybridQuoteTitle rounds capacity', () => {
    const title = buildHybridQuoteTitle('PV + Battery', 123.7);
    expect(title).toBe('Hybrid Simulation — PV + Battery 124kWh');
  });

  // ── serializeHybridSourceData ───────────────────────────────────────────

  it('serializeHybridSourceData produces valid JSON', () => {
    const json = serializeHybridSourceData({
      topologyId: 4,
      systemVoltage: 48,
      batteryCapacityKwh: 800,
      estimatedAnnualCycles: 365,
      averageDOD: 30,
      pvCapacityKw: 100,
      generatorCapacityKw: 50,
      simulationId: 'sim-123',
      simulationSummary: { totalEnergyDemand: 5000 },
    });
    const parsed = JSON.parse(json);
    expect(parsed.calculationType).toBe('hybrid_calculator');
    expect(parsed.topologyName).toBe('PV + Battery + Generator');
    expect(parsed.batteryCapacityKwh).toBe(800);
  });

  // ── sourceDataSchema round-trip ─────────────────────────────────────────

  it('sourceDataSchema accepts valid hybrid_calculator source data', () => {
    const data = {
      calculationType: 'hybrid_calculator' as const,
      topologyId: 3,
      topologyName: 'PV + Battery',
      systemVoltage: 48,
      batteryCapacityKwh: 500,
      estimatedAnnualCycles: 200,
      averageDOD: 25,
      simulationId: 'abc-123',
      simulationSummary: { totalEnergyDemand: 3000 },
    };
    const result = sourceDataSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('sourceDataSchema accepts hybrid_calculator with optional PV/generator fields', () => {
    const data = {
      calculationType: 'hybrid_calculator' as const,
      topologyId: 4,
      topologyName: 'PV + Battery + Generator',
      systemVoltage: 48,
      batteryCapacityKwh: 800,
      estimatedAnnualCycles: 365,
      averageDOD: 30,
      pvCapacityKw: 100,
      generatorCapacityKw: 50,
      simulationId: 'xyz-456',
      simulationSummary: {},
    };
    const result = sourceDataSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('sourceDataSchema rejects hybrid_calculator with missing required fields', () => {
    const data = {
      calculationType: 'hybrid_calculator' as const,
      topologyId: 3,
      // missing topologyName, systemVoltage, batteryCapacityKwh, etc.
    };
    const result = sourceDataSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it('round-trip: serialize → parse → validate succeeds', () => {
    const json = serializeHybridSourceData({
      topologyId: 3,
      systemVoltage: 48,
      batteryCapacityKwh: 500,
      estimatedAnnualCycles: 200,
      averageDOD: 25,
      simulationId: 'trip-test',
      simulationSummary: { totalEnergyDemand: 3000 },
    });
    const parsed = JSON.parse(json);
    const result = sourceDataSchema.safeParse(parsed);
    expect(result.success).toBe(true);
  });

  // ── existing schema members still work ──────────────────────────────────

  it('sourceDataSchema still accepts ieee485 data', () => {
    const data = {
      calculationType: 'ieee485' as const,
      systemVoltage: 120,
      requiredCapacityAh: 500,
      cellsPerString: 60,
      chemistry: 'VRLA',
      temperatureFactor: 1.11,
      agingFactor: 1.25,
      designMarginFactor: 1.1,
      // EBATT-766: the ieee485 branch requires typed sizing premises.
      loadProfile: [
        { id: 1, type: 'dc' as const, power: 5, startTime: 0, endTime: 120, duration: 120 },
      ],
      durationMinutes: 120,
      endVoltagePerCell: 1.75,
      temperatureC: 25,
    };
    const result = sourceDataSchema.safeParse(data);
    expect(result.success).toBe(true);
  });
});
