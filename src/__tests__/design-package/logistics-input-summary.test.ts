/**
 * EBATT-653 / EBATT-661 — `buildLogisticsInputSummary()`, the shared summary
 * builder both design-package compilers use for `LogisticsReportPDF`.
 *
 * EBATT-653 T1–T3 pin the destination pass-through. EBATT-661 T2–T5 replace
 * the old literal-pin case: the summary carries only what the stored row holds,
 * `calculationInput` first, with `containerization.totalBatteriesLoaded` as the
 * only legacy quantity source and no `VRLA` / `1` / `sea` / zero-dimension
 * fallbacks.
 */
import { describe, it, expect } from 'vitest';
import { buildLogisticsInputSummary, buildContainerLoadingPlanInput } from '@/lib/design-package/logistics-input-summary';
import { formatDutyRate } from '@/lib/logistics/hs-codes';

/** A real `ContainerLoadResult` (src/lib/logistics/types.ts:98-110). */
function containerization(totalBatteriesLoaded: number) {
  return {
    containerType: '40ft_hc' as const,
    batteriesPerPallet: 24,
    stackingLevels: 3,
    palletsRequired: 2,
    containersRequired: 1,
    totalBatteriesLoaded,
    volumeUtilizationPercent: 12.5,
    weightUtilizationPercent: 30,
    palletsPerContainer: 10,
    wastedCapacity: 4,
  };
}

/** Real `HazmatClassification` keys — no chemistry field exists on it. */
function hazmat() {
  return {
    unNumber: 'UN3480',
    properShippingName: 'Lithium ion batteries',
    hazardClass: '9' as const,
    packingGroup: null,
    requiredLabels: ['Class 9 Lithium Battery'],
    requiredDocuments: ['Dangerous Goods Declaration'],
    transportRestrictions: { sea: 'IMDG', road: 'ADR', air: 'IATA' },
    specialProvisions: ['SP188'],
  };
}

const CALCULATION_INPUT = {
  chemistry: 'LiFePO4',
  batteryWeightKg: 62.5,
  batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
  quantity: 40,
  palletType: 'EUR',
  transportMode: 'sea',
  originCountry: 'CN',
  destinationCountry: 'NZ',
};

describe('buildLogisticsInputSummary (EBATT-653)', () => {
  it('should set destinationCountry from the stored step', () => {
    const summary = buildLogisticsInputSummary({ destinationCountry: 'NZ' });
    expect(summary.destinationCountry).toBe('NZ');
  });

  it('should leave destinationCountry undefined for a pre-EBATT-653 step', () => {
    const summary = buildLogisticsInputSummary({});

    expect(summary.destinationCountry).toBeUndefined();
    // The cautious label stays for a step stored before the destination was persisted.
    expect(formatDutyRate(0, summary.destinationCountry)).toBe('0% (indicative)');
  });

  it('should ignore an empty or non-string stored destination', () => {
    expect(
      buildLogisticsInputSummary({ destinationCountry: '' }).destinationCountry,
    ).toBeUndefined();
    expect(
      buildLogisticsInputSummary({ destinationCountry: 42 }).destinationCountry,
    ).toBeUndefined();
    expect(
      buildLogisticsInputSummary({ destinationCountry: null }).destinationCountry,
    ).toBeUndefined();
  });
});

describe('buildLogisticsInputSummary — stored values only (EBATT-661)', () => {
  // T2: the new-shape row's calculationInput wins over the legacy battery count.
  it('T2: returns the calculationInput values exactly', () => {
    const summary = buildLogisticsInputSummary({
      hazmat: hazmat(),
      containerization: containerization(99),
      destinationCountry: 'NZ',
      calculationInput: CALCULATION_INPUT,
    });

    expect(summary).toEqual({
      chemistry: 'LiFePO4',
      batteryWeightKg: 62.5,
      batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
      quantity: 40,
      transportMode: 'sea',
      originCountry: 'CN',
      destinationCountry: 'NZ',
    });
  });

  // T3: a pre-change row states only its battery count; nothing is invented.
  it('T3: a legacy step returns quantity from totalBatteriesLoaded and nothing else', () => {
    const summary = buildLogisticsInputSummary({
      hazmat: hazmat(),
      containerization: containerization(40),
      destinationCountry: 'NZ',
    });

    expect(summary.quantity).toBe(40);
    expect(summary.destinationCountry).toBe('NZ');
    expect(summary.chemistry).toBeUndefined();
    expect(summary.batteryWeightKg).toBeUndefined();
    expect(summary.batteryDimensions).toBeUndefined();
    expect(summary.transportMode).toBeUndefined();
    expect(summary.originCountry).toBeUndefined();
    // Never the old literals.
    expect(summary.chemistry).not.toBe('VRLA');
    expect(summary.transportMode).not.toBe('sea');
    expect(summary.quantity).not.toBe(1);
  });

  // T4: precedence — calculationInput beats a conflicting legacy battery count.
  it('T4: calculationInput values win over the legacy keys', () => {
    const summary = buildLogisticsInputSummary({
      hazmat: hazmat(),
      containerization: containerization(99),
      destinationCountry: 'NZ',
      calculationInput: CALCULATION_INPUT,
    });

    expect(summary.quantity).toBe(40);
    expect(summary.chemistry).toBe('LiFePO4');
    expect(summary.destinationCountry).toBe('NZ');
  });

  // T5: an empty row has no source for any field.
  it('T5: an empty row returns every field undefined', () => {
    const summary = buildLogisticsInputSummary({});

    expect(summary.chemistry).toBeUndefined();
    expect(summary.batteryWeightKg).toBeUndefined();
    expect(summary.quantity).toBeUndefined();
    expect(summary.batteryDimensions).toBeUndefined();
    expect(summary.transportMode).toBeUndefined();
    expect(summary.originCountry).toBeUndefined();
    expect(summary.destinationCountry).toBeUndefined();
    expect(formatDutyRate(0, summary.destinationCountry)).toBe('0% (indicative)');
  });
});

describe('buildContainerLoadingPlanInput (EBATT-663)', () => {
  const DIMENSIONS = { lengthMm: 600, widthMm: 400, heightMm: 300 };

  function newShapeRow() {
    return {
      hazmat: hazmat(),
      containerization: containerization(40),
      destinationCountry: 'NZ',
      calculationInput: CALCULATION_INPUT,
      estimatedInputs: { weight: false, dimensions: false, quantity: false },
    };
  }

  /** T1: every returned value has a stored source; the layout uses the real dimensions. */
  it('T1: a new-shape step yields its exact values', () => {
    const result = buildContainerLoadingPlanInput(newShapeRow(), {
      projectName: 'Substation Alpha',
      batteryModel: 'PowerSafe SBS 190F',
      chemistry: 'VRLA',
      systemVoltage: 125,
    });

    expect(result.batteryInfo.chemistry).toBe('LiFePO4');
    expect(result.batteryInfo.weightKg).toBe(62.5);
    expect(result.batteryInfo.dimensions).toEqual(DIMENSIONS);
    expect(result.projectSummary.quantity).toBe(40);
    expect(result.containerizationData).toEqual(containerization(40));
    expect(result.containerLayout?.containerType).toBe('40ft_hc');
  });

  /** T2: a pre-EBATT-661 row invents nothing (D2). */
  it('T2: a legacy step with requirements: null invents nothing', () => {
    const result = buildContainerLoadingPlanInput(
      { hazmat: hazmat(), containerization: containerization(40), destinationCountry: 'NZ' },
      null,
    );

    expect(result.batteryInfo.model).toBeUndefined();
    expect(result.batteryInfo.chemistry).toBeUndefined();
    expect(result.batteryInfo.dimensions).toBeUndefined();
    expect(result.batteryInfo.weightKg).toBeUndefined();
    expect(result.projectSummary.projectName).toBeUndefined();
    expect(result.projectSummary.systemVoltage).toBeUndefined();
    expect(result.projectSummary.quantity).toBe(40);
    expect(result.containerLayout).toBeUndefined();

    // Scope the literal check to the two printed objects: the stored
    // containerization legitimately contains 0 and 1.
    const printed = [...Object.values(result.batteryInfo), ...Object.values(result.projectSummary)];
    for (const literal of ['VRLA', 'Unknown', 'Battery Project', 125, 0, 1]) {
      expect(printed).not.toContain(literal);
    }
  });

  /** T3: requirements are an honest source for the user-supplied label values. */
  it('T3: a legacy step takes truthful fields from requirements', () => {
    const result = buildContainerLoadingPlanInput(
      { hazmat: hazmat(), containerization: containerization(40) },
      { projectName: 'Substation Alpha', batteryModel: 'PowerSafe SBS 190F', chemistry: 'VRLA', dcVoltage: 125 },
    );

    expect(result.projectSummary.projectName).toBe('Substation Alpha');
    expect(result.batteryInfo.model).toBe('PowerSafe SBS 190F');
    expect(result.batteryInfo.chemistry).toBe('VRLA');
    expect(result.projectSummary.systemVoltage).toBe(125);
    expect(result.batteryInfo.dimensions).toBeUndefined();
    expect(result.batteryInfo.weightKg).toBeUndefined();
    expect(result.containerLayout).toBeUndefined();
  });

  /** T4: the flags are read from the sibling `estimatedInputs` key (A1). */
  it('T4: stored estimate flags are read, including mixed flags', () => {
    const row = {
      ...newShapeRow(),
      estimatedInputs: { weight: true, dimensions: true, quantity: true },
    };
    const allTrue = buildContainerLoadingPlanInput(row, null);
    expect(allTrue.batteryInfo.weightEstimated).toBe(true);
    expect(allTrue.batteryInfo.dimensionsEstimated).toBe(true);
    expect(allTrue.projectSummary.quantityEstimated).toBe(true);

    const mixed = buildContainerLoadingPlanInput(
      { ...newShapeRow(), estimatedInputs: { weight: true, dimensions: false, quantity: true } },
      null,
    );
    expect(mixed.batteryInfo.weightEstimated).toBe(true);
    expect(mixed.batteryInfo.dimensionsEstimated).toBe(false);
    expect(mixed.projectSummary.quantityEstimated).toBe(true);

    const absent = buildContainerLoadingPlanInput(newShapeRow(), null);
    expect(absent.batteryInfo.weightEstimated).toBe(false);
    expect(absent.batteryInfo.dimensionsEstimated).toBe(false);
    expect(absent.projectSummary.quantityEstimated).toBe(false);
  });

  /** T5: no containerization is guessed, and no pallet type means no layout (A5). */
  it('T5: incomplete or invalid containerization is not guessed', () => {
    const partial = { ...containerization(40), palletsRequired: undefined };
    const rows = [
      { ...newShapeRow(), containerization: undefined },
      { ...newShapeRow(), containerization: 'nope' },
      { ...newShapeRow(), containerization: { ...containerization(40), containerType: '99ft' } },
      { ...newShapeRow(), containerization: partial },
    ];
    for (const row of rows) {
      const result = buildContainerLoadingPlanInput(row, null);
      expect(result.containerizationData).toBeUndefined();
      expect(result.containerLayout).toBeUndefined();
    }

    expect(buildContainerLoadingPlanInput({ containerization: containerization(40) }, null).projectSummary.quantity).toBe(40);
    expect(buildContainerLoadingPlanInput({ containerization: { ...containerization(40), totalBatteriesLoaded: 0 } }, null).projectSummary.quantity).toBeUndefined();

    const noPalletType = buildContainerLoadingPlanInput(
      {
        ...newShapeRow(),
        calculationInput: { ...CALCULATION_INPUT, palletType: undefined },
      },
      null,
    );
    expect(noPalletType.containerizationData).toBeDefined();
    expect(noPalletType.containerLayout).toBeUndefined();
  });

  /** T6: the engine quantity wins over the loaded count. */
  it('T6: calculationInput.quantity wins over the loaded count', () => {
    const result = buildContainerLoadingPlanInput(
      {
        ...newShapeRow(),
        calculationInput: { ...CALCULATION_INPUT, quantity: 50 },
      },
      null,
    );
    expect(result.projectSummary.quantity).toBe(50);
  });

  /** T7: the summary carries `estimated` only when a flag is true. */
  it('T7: the summary carries the flags only when true', () => {
    const withFlag = buildLogisticsInputSummary({
      ...newShapeRow(),
      estimatedInputs: { weight: true, dimensions: false, quantity: false },
    });
    expect(withFlag.estimated).toEqual({ weight: true, dimensions: false, quantity: false });

    const noFlags = buildLogisticsInputSummary(newShapeRow());
    expect(noFlags).not.toHaveProperty('estimated');
  });
});
