/**
 * EBATT-649 — HS 8507.20 (stationary lead-acid) and "(indicative)" duty labels.
 *
 * Cases 1-6 from the spec. Amendment A1 keeps case 1 non-vacuous by also
 * asserting an AU rate: `getImportDutyRate` now returns `null` for an absent row
 * (EBATT-BUGFIX-3441), so the AU value remains the proof the 8507.20 row exists.
 *
 * Amendment A5: these live here rather than in landed-cost.test.ts (463 lines)
 * so that file only carries re-pins of its existing VRLA expectations.
 *
 * EBATT-BUGFIX-1824: the old "8507.20 copies 8507.10" case asserted the defect
 * itself. It is replaced by a 33-cell table test pinning 8507.20/30/60 for all
 * 11 supported countries.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import {
  getImportDutyRate,
  SUPPORTED_COUNTRIES,
  RATE_SOURCED,
  INDICATIVE_LABEL,
  isDutyRateSourced,
  formatDutyRate,
} from '@/lib/logistics/hs-codes';
import type { SupportedCountry } from '@/lib/logistics/hs-codes';
import { calculateLandedCost } from '@/lib/logistics/landed-cost';
import type { LandedCostInput } from '@/lib/logistics/types';

const LEAD_ACID = '8507.20';

function makeInput(overrides: Partial<LandedCostInput>): LandedCostInput {
  return {
    baseFreightUsd: 3000,
    cifValueUsd: 50000,
    originCountry: 'CN',
    destinationCountry: 'AU',
    chemistry: 'VRLA',
    containerCount: 1,
    hazmatClass: '8',
    ...overrides,
  };
}

function dutyDescription(result: ReturnType<typeof calculateLandedCost>): string {
  const item = result.lineItems.find((li) => li.component === 'Import Duty');
  return item?.description ?? '';
}

describe('HS 8507.20 duty table (EBATT-649)', () => {
  it('should apply 0% duty to HS 8507.20 into NZ (Free)', () => {
    expect(getImportDutyRate(LEAD_ACID, 'NZ')).toBe(0);
    // A1: the absent row also returns 0, so this AU value is what fails on main.
    expect(getImportDutyRate(LEAD_ACID, 'AU')).toBe(5);
  });

  /** All 33 duty cells of the three accumulators' rows, checked 2026-12-12 (spec table). */
  const DUTY_TABLE: Record<string, Record<SupportedCountry, number>> = {
    '8507.20': { US: 3.5, EU: 3.7, UK: 2, CN: 10, JP: 0, KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0 },
    '8507.30': { US: 2.5, EU: 2.6, UK: 0, CN: 10, JP: 0, KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0 },
    '8507.60': { US: 3.4, EU: 2.7, UK: 2, CN: 10, JP: 0, KR: 8, IN: 15, AU: 5, SG: 0, AE: 5, NZ: 0 },
  };

  it('should pin all 33 duty cells of the 8507.20/30/60 rows (EBATT-BUGFIX-1824)', () => {
    let cells = 0;
    for (const [hsCode, row] of Object.entries(DUTY_TABLE)) {
      for (const country of SUPPORTED_COUNTRIES) {
        expect(getImportDutyRate(hsCode, country), `${hsCode} ${country}`).toBe(row[country]);
        cells += 1;
      }
    }
    expect(cells).toBe(33);
  });
});

describe('RATE_SOURCED and formatDutyRate (EBATT-649)', () => {
  it('should mark only NZ as rate-sourced', () => {
    expect(RATE_SOURCED.NZ).toBe(true);
    for (const country of SUPPORTED_COUNTRIES) {
      if (country === 'NZ') continue;
      expect(RATE_SOURCED[country]).toBe(false);
    }
    expect(Object.keys(RATE_SOURCED).sort()).toEqual([...SUPPORTED_COUNTRIES].sort());
  });

  it('should treat unknown, unsupported and missing countries as not sourced', () => {
    expect(isDutyRateSourced('BR')).toBe(false);
    expect(isDutyRateSourced('ZZ')).toBe(false);
    expect(isDutyRateSourced(undefined)).toBe(false);
    expect(isDutyRateSourced('NZ')).toBe(true);
  });

  it('should format duty rates with the indicative label unless sourced', () => {
    expect(INDICATIVE_LABEL).toBe(' (indicative)');
    expect(formatDutyRate(5, 'AU')).toBe('5% (indicative)');
    expect(formatDutyRate(0, 'NZ')).toBe('0%');
    expect(formatDutyRate(3.4, undefined)).toBe('3.4% (indicative)');
  });

  it('should label the AU rate indicative, mark the AU/NZ basis indicative, and leave unsupported descriptions unlabelled', () => {
    const au = calculateLandedCost(makeInput({ destinationCountry: 'AU' }));
    expect(dutyDescription(au)).toBe('5% (indicative) on CIF value (HS 8507.20, AU) (basis indicative)');
    const auDuty = au.lineItems.find((li) => li.component === 'Import Duty');
    expect(auDuty?.amount).toBe(2500);

    const nzLithium = calculateLandedCost(
      makeInput({ destinationCountry: 'NZ', chemistry: 'LiFePO4', hazmatClass: '9' }),
    );
    expect(dutyDescription(nzLithium)).toBe('0% on CIF value (HS 8507.60, NZ) (basis indicative)');

    const br = calculateLandedCost(makeInput({ destinationCountry: 'BR' }));
    expect(dutyDescription(br)).toContain('Not available');
    expect(dutyDescription(br)).not.toContain('(indicative)');
  });
});
