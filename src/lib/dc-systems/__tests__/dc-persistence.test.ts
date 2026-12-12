/**
 * EBATT-330 Sprint 2 — pure-function coverage for the DCSC persistence/mapping
 * helpers. All cases are deterministic: timestamps are fixed ISO strings passed
 * in by the caller (the lib never reads the clock), no mocks are needed.
 */
import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  buildDcSystemResult,
  buildDcSystemPatch,
  buildDcReportProps,
  type DcSystemReportProps,
  type DcSystemResultSnapshot,
} from '@/lib/dc-systems/dc-persistence';
import {
  defaultFormState,
  type DcRecommendApiResult,
} from '@/lib/dc-systems/configurator-form';
import type {
  DcPriceOnRequestOptionPayload,
  DcRecommendOptionPayload,
  DcRecommendedSystemPayload,
} from '@/lib/dc-systems/types';
import type { DcSystemNumericOutputs } from '@/lib/calculations/shared/dc-system-types';

const ISO = '2026-07-19T15:00:00.000Z';

const requirement: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2400,
  totalEnergyDemandWh: 4800,
  designEnergyDemandWh: 6600,
  optimumBatteryCapacityAh: 137.5,
  continuousLoadCurrentA: 50,
  optimumChargerContinuousRatingA: 62.5,
};

// F1 fallback (test-file only): the full DcRecommendedSystemPayload is a
// 21-field catalog row plus 9 evaluation fields — unnecessary weight to prove
// pass-through by reference, so we cast a focused literal. Never done in the lib.
const cheapest = {
  genericSystemId: 'gen-cheapest-1',
  estimatedLandedCost: 12345,
  landedCostCurrency: 'USD',
  priceIndicative: true,
} as unknown as DcRecommendedSystemPayload;

function makeResult(
  overrides: Partial<DcRecommendApiResult['recommendation']> = {},
): DcRecommendApiResult {
  return {
    requirement,
    recommendation: {
      cheapest: null,
      smallest: null,
      candidateCount: 7,
      deliveryEstimated: false,
      ...overrides,
    },
    skippedOriginRows: 0,
  };
}

/** EBATT-709: the price keys a price-on-request pick must not carry, at either level. */
const PICK_PRICE_KEYS = [
  'estimatedLandedCost',
  'landedCostCurrency',
  'landedCostCurrencyConversion',
  'deliveryCostFactor',
  'priceIndicative',
] as const;
const SYSTEM_PRICE_KEYS = ['totalPrice', 'currencyType'] as const;

/** A priced pick carrying all seven price keys, before withholding (test-only cast: F1). */
const pricedTwin = {
  system: { id: 12956, batteryVoltage: 108, totalPrice: 38500, currencyType: 'AUD' },
  genericSystemId: 'gen-unpriced-1',
  landedCostCurrencyConversion: 0.65,
  deliveryCostFactor: 1.05,
  estimatedLandedCost: 26280,
  landedCostCurrency: 'USD',
  priceIndicative: true,
} as unknown as DcRecommendedSystemPayload;

/** The unpriced twin: the seven price keys deleted, `priceOnRequest` set, cast once. */
function withoutPriceKeys(priced: DcRecommendedSystemPayload): DcRecommendOptionPayload {
  const out: Record<string, unknown> = { ...priced, priceOnRequest: true };
  for (const key of PICK_PRICE_KEYS) delete out[key];
  const system: Record<string, unknown> = { ...priced.system };
  for (const key of SYSTEM_PRICE_KEYS) delete system[key];
  out.system = system;
  return out as unknown as DcRecommendOptionPayload;
}

const baseSnapshot: DcSystemResultSnapshot = {
  requirement,
  cheapest: null,
  smallest: null,
  candidateCount: 3,
  input: {
    nominalBatteryVoltage: 48,
    depthOfDischargePercent: 85,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    rechargeRatePercent: 10,
  },
  savedAt: ISO,
};

describe('buildDcSystemResult', () => {
  it('copies requirement, flattens .recommendation.*, echoes only the five inputs, sets savedAt', () => {
    const form = defaultFormState();
    const result = makeResult({ cheapest, candidateCount: 7 });

    const snapshot = buildDcSystemResult(form, result, ISO);

    expect(snapshot.requirement).toBe(result.requirement);
    // R2: cheapest/smallest/candidateCount are flattened from `.recommendation`.
    expect(snapshot.cheapest).toBe(cheapest);
    expect(snapshot.smallest).toBeNull();
    expect(snapshot.candidateCount).toBe(7);
    expect(snapshot.savedAt).toBe(ISO);

    expect(snapshot.input).toEqual({
      nominalBatteryVoltage: 48,
      depthOfDischargePercent: 85,
      futureGrowthContingencyPercent: 10,
      designMarginPercent: 10,
      rechargeRatePercent: 10,
    });
    // deliberately NOT echoed into the snapshot input
    expect(snapshot.input).not.toHaveProperty('loads');
    expect(snapshot.input).not.toHaveProperty('batteryTemperatureDegreesC');
    expect(snapshot.input).not.toHaveProperty('deliveryLocationId');
  });

  // EBATT-709 case 2 — the widening's runtime half: an unpriced smallest is copied by
  // identity (the mapper is not the withholder) and carries no price key at either level.
  it('copies an unpriced smallest by identity, leaves cheapest null, no price key at either level', () => {
    const unpriced = withoutPriceKeys(pricedTwin);

    const snapshot = buildDcSystemResult(defaultFormState(), makeResult({ smallest: unpriced }), ISO);

    expect(snapshot.smallest).toBe(unpriced);
    expect(snapshot.cheapest).toBeNull();
    expect(snapshot.smallest).toHaveProperty('priceOnRequest', true);
    for (const key of PICK_PRICE_KEYS) expect(snapshot.smallest).not.toHaveProperty(key);
    for (const key of SYSTEM_PRICE_KEYS) expect(snapshot.smallest?.system).not.toHaveProperty(key);
  });
});

// EBATT-709 — the sprint's only observable effect is the type widening itself. These pins
// are erased at runtime and are what fails if an annotation is narrowed again.
describe('EBATT-709 widened stored/in-flight pick types', () => {
  it('admits the price-on-request variant in every widened slot and keeps cheapest priced in-flight', () => {
    expectTypeOf<DcPriceOnRequestOptionPayload>().toMatchTypeOf<NonNullable<DcSystemResultSnapshot['cheapest']>>();
    expectTypeOf<DcPriceOnRequestOptionPayload>().toMatchTypeOf<NonNullable<DcSystemResultSnapshot['smallest']>>();
    expectTypeOf<DcPriceOnRequestOptionPayload>().toMatchTypeOf<NonNullable<DcSystemReportProps['cheapest']>>();
    expectTypeOf<DcPriceOnRequestOptionPayload>().toMatchTypeOf<NonNullable<DcSystemReportProps['smallest']>>();
    expectTypeOf<DcPriceOnRequestOptionPayload>()
      .toMatchTypeOf<NonNullable<DcRecommendApiResult['recommendation']['smallest']>>();
    // The deliberate asymmetry: the in-flight `cheapest` stays priced (Sprint 6 keeps it priced-only).
    expectTypeOf<DcPriceOnRequestOptionPayload>()
      .not.toMatchTypeOf<NonNullable<DcRecommendApiResult['recommendation']['cheapest']>>();
  });
});

describe('buildDcSystemPatch', () => {
  it('never regresses the stage: priorStage 5 stays 5', () => {
    const patch = buildDcSystemPatch({
      snapshot: baseSnapshot,
      priorStage: 5,
    });
    expect(patch.stage).toBe(5);
  });

  it('advances the stage to 3 when the prior stage is below 3', () => {
    const patch = buildDcSystemPatch({
      snapshot: baseSnapshot,
      priorStage: 1,
    });
    expect(patch.stage).toBe(3);
  });

  it('sends no stageStatuses and threads the snapshot verbatim', () => {
    const patch = buildDcSystemPatch({
      snapshot: baseSnapshot,
      priorStage: 1,
    });
    expect(patch).not.toHaveProperty('stageStatuses');
    // the snapshot is threaded through verbatim
    expect(patch.dcSystemResult).toBe(baseSnapshot);
    expect(patch.stage).toBe(3);
  });
});

describe('buildDcReportProps', () => {
  it('maps metadata (dc_system_configuration/title/timestamps/projectName), copies snapshot fields, pro=false', () => {
    const props = buildDcReportProps(baseSnapshot, {
      projectName: 'Acme Substation',
      generatedAt: ISO,
    });

    expect(props.metadata.reportType).toBe('dc_system_configuration');
    expect(props.metadata.title).toBe('DC System Configuration');
    expect(props.metadata.generatedAt).toBe(ISO);
    expect(props.metadata.projectName).toBe('Acme Substation');
    // DCSC has no pro tier — hard-defaulted, never accepted from meta.
    expect(props.pro).toBe(false);

    expect(props.requirement).toBe(baseSnapshot.requirement);
    expect(props.cheapest).toBeNull();
    expect(props.input).toBe(baseSnapshot.input);
  });

  // EBATT-709 Sprint 4 — claim/effect boundary. The mapper copies the stored pick
  // by reference and keeps its price keys: the read-time price-age rule belongs to
  // the reader (the PDF's pickCostField), so nulling a price here would be a second,
  // unstated rule in a pure mapper.
  it('copies a stored aged pick by identity, price keys intact (the mapper is not the withholder)', () => {
    const agedPick = {
      genericSystemId: 'gen-aged-1',
      estimatedLandedCost: 40425,
      landedCostCurrency: 'AUD',
      dataVintage: '2019-2020',
      priceIndicative: true,
    } as unknown as DcRecommendedSystemPayload;

    const props = buildDcReportProps(
      { ...baseSnapshot, cheapest: agedPick },
      { projectName: 'Acme Substation', generatedAt: ISO },
    );

    expect(props.cheapest).toBe(agedPick);
    expect(props.cheapest).toHaveProperty('estimatedLandedCost', 40425);
    expect(props.cheapest).toHaveProperty('landedCostCurrency', 'AUD');
    expect(props.cheapest).toHaveProperty('dataVintage', '2019-2020');
  });
});

// EBATT-765 (ruling I, #701) — spec §5 cases 11–13. The flag sits at the snapshot's
// TOP level, never inside `input`: the escalation route holds `input` `.strict()`
// (escalation.ts:67-73) and escalate-client.test.ts pins the body's `input` to this echo.
describe('EBATT-765 momentaryLoadPresent', () => {
  const momentaryRow = { id: 2, isContinuous: false, powerWatts: 2000, durationMinutes: 1 } as const;

  it('case 11: should write true when the form holds a momentary row and false with the continuous row only', () => {
    const continuousOnly = defaultFormState();
    const withMomentary = { ...continuousOnly, loads: [...continuousOnly.loads, { ...momentaryRow }] };

    expect(buildDcSystemResult(withMomentary, makeResult(), ISO).momentaryLoadPresent).toBe(true);
    expect(buildDcSystemResult(continuousOnly, makeResult(), ISO).momentaryLoadPresent).toBe(false);
  });

  it('case 12: should leave the five-field input echo unchanged, with no momentaryLoadPresent key', () => {
    const form = defaultFormState();
    const snapshot = buildDcSystemResult({ ...form, loads: [...form.loads, { ...momentaryRow }] }, makeResult(), ISO);

    expect(snapshot.input).toEqual({
      nominalBatteryVoltage: 48,
      depthOfDischargePercent: 85,
      futureGrowthContingencyPercent: 10,
      designMarginPercent: 10,
      rechargeRatePercent: 10,
    });
    expect(snapshot.input).not.toHaveProperty('momentaryLoadPresent');
  });

  it('case 13: should copy true into the report props and read a legacy snapshot without the key as false', () => {
    const meta = { generatedAt: ISO };

    expect(buildDcReportProps({ ...baseSnapshot, momentaryLoadPresent: true }, meta).momentaryLoadPresent).toBe(true);
    // baseSnapshot is a pre-EBATT-765 shape: the key is absent, not false.
    expect(baseSnapshot).not.toHaveProperty('momentaryLoadPresent');
    expect(buildDcReportProps(baseSnapshot, meta).momentaryLoadPresent).toBe(false);
  });
});
