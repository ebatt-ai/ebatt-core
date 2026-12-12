/**
 * CYC-1 Battery Call — Unit Tests (EBATT-944 Sprint 2)
 *
 * `server-only` is stubbed so the REAL `sizeRaps` runs. The module owns only
 * the mapping and the unit projections, so these cases pin the body (amendment
 * 3), the projection arithmetic and the error boundaries — never the absolute
 * amp-hour figure, which the preset profile and the design temperature own.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  buildQuickDesignCycBody,
  sizeQuickDesignBattery,
  sizeQuickDesignBatteries,
  type QuickDesignCycOptions,
} from '@/lib/hybrid-calculator/auto-sizer/cyc-battery';
import {
  buildScenarioBases,
  SCENARIO_ORDER,
  type QuickDesignScenarioBasis,
} from '@/lib/hybrid-calculator/auto-sizer/scenario-bases';
import { BUDGET_SCENARIOS } from '@/lib/hybrid-calculator/auto-sizer/sizing-rules';
import type { QuickDesignInput } from '@/lib/hybrid-calculator/auto-sizer/types';
import { RAPS_DEFAULTS } from '@/lib/calculations/shared/raps-defaults';
import { sizeRaps } from '@/lib/calculations/server/raps/size-raps';

const LOCATION = { latitude: -1.29, longitude: 36.82, country: 'KE' };
const DESIGN_MARGIN_NOTE =
  'No design margin applied (ADR-078: none by default; enter designMargin to add one).';

function makeInput(overrides: Partial<QuickDesignInput> = {}): QuickDesignInput {
  return {
    applicationId: 'telecom',
    size: 'medium',
    location: LOCATION,
    autonomyHours: 12,
    budgetPreference: 'balanced',
    ...overrides,
  };
}

function balancedBasis(): QuickDesignScenarioBasis {
  return buildScenarioBases(makeInput()).bases[1];
}

const LITHIUM_OPTIONS: QuickDesignCycOptions = {
  chemistry: 'lithium',
  cycling: {
    maxDepthOfDischarge: 0.6,
    dailyDepthOfDischargeLimit: 0.6,
    cycleLife: {
      cycles: 4000,
      rateC: 1,
      temperatureC: 25,
      depthOfDischarge: 0.8,
      endOfHealthFraction: 0.8,
    },
    designLifeYears: 10,
  },
};

const LEAD_ACID_OPTIONS: QuickDesignCycOptions = {
  chemistry: 'vrla',
  cycling: {
    maxDepthOfDischarge: 0.5,
    dailyDepthOfDischargeLimit: 0.5,
    ratedAh100h: 1200,
  },
};

describe('buildQuickDesignCycBody', () => {
  it('should declare the lithium CYC-1 body and omit the entered-only depths', () => {
    const body = buildQuickDesignCycBody(balancedBasis());

    expect(body.chemistry).toBe('lithium');
    expect(body.lithium?.cellChemistry).toBe('LFP');
    expect(body.dailyDepthOfDischargeLimit).toBe(RAPS_DEFAULTS.lithiumUsableFraction);
    expect('maxDepthOfDischarge' in body).toBe(false);
    expect('usableFraction' in (body.lithium ?? {})).toBe(false);
  });

  it('should scale every positive step by the battery share', () => {
    const basis = balancedBasis();
    const body = buildQuickDesignCycBody(basis);
    const share = (basis.autonomyHours * basis.autonomyFraction) / 24;
    const expected = basis.scaledSummerLoads
      .map((kw) => kw * 1000 * Math.min(share, 1))
      .filter((watts) => watts > 0);

    expect(body.dailyLoad.map((step) => step.watts)).toEqual(expected);
    expect(body.daysOfAutonomy).toBe(1);
  });

  it('should leave the steps unscaled and ask for 1.2 days at share 1.2', () => {
    const basis = buildScenarioBases(makeInput({ autonomyHours: 24 })).bases[2];
    const body = buildQuickDesignCycBody(basis);
    const unscaled = basis.scaledSummerLoads
      .map((kw) => kw * 1000)
      .filter((watts) => watts > 0);

    expect(body.dailyLoad.map((step) => step.watts)).toEqual(unscaled);
    expect(body.daysOfAutonomy).toBe(1.2);
  });

  it('should halve the steps and ask for 1 day at share 0.5', () => {
    const body = buildQuickDesignCycBody(balancedBasis());
    const unscaled = balancedBasis().scaledSummerLoads
      .map((kw) => kw * 1000)
      .filter((watts) => watts > 0);

    expect(body.dailyLoad.map((step) => step.watts)).toEqual(unscaled.map((w) => w / 2));
    expect(body.daysOfAutonomy).toBe(1);
  });

  it('should throw the exact message when every summer step is zero', () => {
    const basis = balancedBasis();
    const empty = { ...basis, scaledSummerLoads: Array<number>(24).fill(0) };

    expect(() => buildQuickDesignCycBody(empty)).toThrow(
      'daily load is empty: the quick design has no positive load step',
    );
  });
});

describe('sizeQuickDesignBattery', () => {
  it('should copy the CYC-1 method identity and a known governing check', () => {
    const battery = sizeQuickDesignBattery(balancedBasis());

    expect(battery.methodVersion).toBe('CYC-1');
    expect(battery.standard).toBe('AS/NZS 4509.2:2010');
    expect(['energy-storage', 'daily-depth', 'surge', 'current']).toContain(
      battery.governingCheck,
    );
  });

  it('should project kWh, the 100 Ah rack count and the six-decimal socMin', () => {
    const basis = balancedBasis();
    const battery = sizeQuickDesignBattery(basis);

    expect(battery.batteryKWh).toBeCloseTo(
      (battery.installedAh * battery.systemVoltage) / 1000,
      9,
    );
    expect(battery.nBatt).toBe(Math.max(1, Math.ceil(battery.installedAh / 100)));
    expect(battery.socMin).toBe(0.2);
    expect(battery.batteryShare).toBe(
      (basis.autonomyHours * basis.autonomyFraction) / 24,
    );
  });

  it('should source installedAh from the same body a direct sizeRaps call sizes', () => {
    const basis = balancedBasis();
    const direct = sizeRaps(buildQuickDesignCycBody(basis));

    expect(sizeQuickDesignBattery(basis).installedAh).toBe(direct.installedAh);
  });

  it('should carry the no-design-margin sentence from the CYC-1 result', () => {
    const battery = sizeQuickDesignBattery(balancedBasis());

    expect(battery.designMarginNote).toBe(DESIGN_MARGIN_NOTE);
  });

  it('should throw the engine refusal above the maximum discharge temperature', () => {
    const basis = { ...balancedBasis(), designTemperatureC: 60 };

    expect(() => sizeQuickDesignBattery(basis)).toThrow(
      'Temperature 60 °C is above the maximum discharge temperature 55 °C',
    );
  });
});

describe('CYC-1 cycling options (EBATT-952)', () => {
  it('should carry entered depths, cycle life and design life on a lithium body', () => {
    const body = buildQuickDesignCycBody(balancedBasis(), LITHIUM_OPTIONS);

    expect(body.chemistry).toBe('lithium');
    expect(body.maxDepthOfDischarge).toBe(0.6);
    expect(body.dailyDepthOfDischargeLimit).toBe(0.6);
    expect(body.cycleLife).toEqual(LITHIUM_OPTIONS.cycling!.cycleLife);
    expect(body.designLifeYears).toBe(10);
    expect(body.lithium?.cellChemistry).toBe('LFP');
    expect('ratedAh100h' in body).toBe(false);
  });

  it('should declare a lead-acid body with the 100-hour capacity and no lithium key', () => {
    const body = buildQuickDesignCycBody(balancedBasis(), LEAD_ACID_OPTIONS);

    expect(body.chemistry).toBe('vrla');
    expect('lithium' in body).toBe(false);
    expect(body.ratedAh100h).toBe(1200);
  });

  it('should refuse a lead-acid body with no daily depth', () => {
    expect(() =>
      buildQuickDesignCycBody(balancedBasis(), {
        chemistry: 'vrla',
        cycling: { maxDepthOfDischarge: 0.5, ratedAh100h: 1200 },
      }),
    ).toThrow('dailyDepthOfDischargeLimit is required for lead-acid');
  });

  it('should let sizeRaps refuse a lead-acid body with no maximum depth', () => {
    expect(() =>
      sizeQuickDesignBattery(balancedBasis(), {
        chemistry: 'vrla',
        cycling: { dailyDepthOfDischargeLimit: 0.5, ratedAh100h: 1200 },
      }),
    ).toThrow('maxDepthOfDischarge is required for lead-acid');
  });

  it('should let sizeRaps refuse a lead-acid body with no 100-hour capacity', () => {
    expect(() =>
      sizeQuickDesignBattery(balancedBasis(), {
        chemistry: 'vrla',
        cycling: { maxDepthOfDischarge: 0.5, dailyDepthOfDischargeLimit: 0.5 },
      }),
    ).toThrow('no 100-hour capacity: cycling duty cannot be sized');
  });

  it('should refuse a lithium body that carries a 100-hour capacity', () => {
    expect(() =>
      buildQuickDesignCycBody(balancedBasis(), {
        chemistry: 'lithium',
        cycling: { ...LITHIUM_OPTIONS.cycling!, ratedAh100h: 1200 },
      }),
    ).toThrow('ratedAh100h is lead-acid only.');
  });

  it('should project chemistry, autonomy, the 100-hour basis and the full result', () => {
    const basis = balancedBasis();

    const lithium = sizeQuickDesignBattery(basis, LITHIUM_OPTIONS);
    expect(lithium.chemistry).toBe('lithium');
    expect(lithium.autonomyHours).toBe(12);
    expect(lithium.ratedAh100h).toBeNull();
    expect(lithium.cycling).toEqual(
      sizeRaps(buildQuickDesignCycBody(basis, LITHIUM_OPTIONS)),
    );
    expect(lithium.nBatt).toBe(Math.max(1, Math.ceil(lithium.installedAh / 100)));

    const leadAcid = sizeQuickDesignBattery(basis, LEAD_ACID_OPTIONS);
    expect(leadAcid.chemistry).toBe('vrla');
    expect(leadAcid.autonomyHours).toBe(12);
    expect(leadAcid.ratedAh100h).toBe(1200);
    expect(leadAcid.nBatt).toBe(leadAcid.cycling?.parallelStrings);
    expect(leadAcid.installedAh).toBe(
      (leadAcid.cycling?.parallelStrings ?? 0) * 1200,
    );
  });

  it('should keep the no-options body and projection identical to EBATT-944', () => {
    const basis = balancedBasis();
    const share = (basis.autonomyHours * basis.autonomyFraction) / 24;
    const body = buildQuickDesignCycBody(basis);

    expect(body.chemistry).toBe('lithium');
    expect(body.dailyDepthOfDischargeLimit).toBe(RAPS_DEFAULTS.lithiumUsableFraction);
    expect('maxDepthOfDischarge' in body).toBe(false);
    expect('cycleLife' in body).toBe(false);
    expect('designLifeYears' in body).toBe(false);
    expect(body.lithium).toEqual({ cellChemistry: 'LFP' });
    expect(body.daysOfAutonomy).toBe(1);
    expect(body.dailyLoad).toEqual(
      basis.scaledSummerLoads
        .map((kw, hour) => ({
          startMinute: hour * 60,
          endMinute: (hour + 1) * 60,
          watts: kw * 1000 * Math.min(share, 1),
        }))
        .filter((step) => step.watts > 0),
    );

    const battery = sizeQuickDesignBattery(basis);
    expect(battery.chemistry).toBe('lithium');
    expect(battery.autonomyHours).toBe(12);
    expect(battery.ratedAh100h).toBeNull();
    expect(battery.nBatt).toBe(Math.max(1, Math.ceil(battery.installedAh / 100)));
    expect(battery.socMin).toBe(0.2);
  });
});

describe('sizeQuickDesignBatteries', () => {
  it('should return the three budget batteries in scenario order', () => {
    const batteries = sizeQuickDesignBatteries(makeInput());

    expect(batteries).toHaveLength(3);
    expect(batteries.map((b) => b.batteryShare)).toEqual(
      SCENARIO_ORDER.map(
        (preference) => (12 * BUDGET_SCENARIOS[preference].batteryAutonomyFraction) / 24,
      ),
    );
    batteries.forEach((battery, index) => {
      expect(battery.batteryShare).toBeCloseTo([0.4, 0.5, 0.6][index], 12);
    });
  });

  it('should order economy below balanced below premium at autonomy 12', () => {
    const batteries = sizeQuickDesignBatteries(makeInput());

    expect(batteries[0].installedAh).toBeLessThan(batteries[1].installedAh);
    expect(batteries[1].installedAh).toBeLessThan(batteries[2].installedAh);
  });

  it('should stamp the no-design-margin sentence on all three scenarios', () => {
    const batteries = sizeQuickDesignBatteries(makeInput());

    for (const battery of batteries) {
      expect(battery.designMarginNote).toBe(DESIGN_MARGIN_NOTE);
    }
  });
});
