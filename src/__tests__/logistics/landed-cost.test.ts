/**
 * Tests for landed cost engine + HS code lookup (EBATT-042 Sprint 3 Phase 1).
 * Covers: HS code mapping, duty rates, VAT/GST rates, full cost calculation,
 * edge cases (zero freight, unknown country, high CIF), and the goods-value
 * line that makes the total a real landed cost (#2376).
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import {
  getHsCode,
  getImportDutyRate,
  getVatGstRate,
  isSupportedCountry,
  SUPPORTED_COUNTRIES,
} from '@/lib/logistics/hs-codes';
import { calculateLandedCost } from '@/lib/logistics/landed-cost';
import type { LandedCostInput, LandedCostLineItem } from '@/lib/logistics/types';

// ===== HS Code Lookup =====

describe('getHsCode — chemistry to HS code mapping', () => {
  it('should map VRLA to 8507.20 (stationary lead-acid)', () => {
    expect(getHsCode('VRLA')).toBe('8507.20');
  });

  it('should map VLA to 8507.20 (stationary lead-acid)', () => {
    expect(getHsCode('VLA')).toBe('8507.20');
  });

  it('should map LiFePO4 to 8507.60 (lithium-ion)', () => {
    expect(getHsCode('LiFePO4')).toBe('8507.60');
  });

  it('should map Li-ion NMC to 8507.60 (lithium-ion)', () => {
    expect(getHsCode('Li-ion NMC')).toBe('8507.60');
  });

  it('should map Li-ion NCA to 8507.60 (lithium-ion)', () => {
    expect(getHsCode('Li-ion NCA')).toBe('8507.60');
  });

  it('should map LTO to 8507.60 (lithium-ion)', () => {
    expect(getHsCode('LTO')).toBe('8507.60');
  });

  it('should map NiCd to 8507.30 (nickel-cadmium)', () => {
    expect(getHsCode('NiCd')).toBe('8507.30');
  });
});

// ===== Import Duty Rates =====

describe('getImportDutyRate — duty rate by HS code + country', () => {
  it('should return 3.4% for lead-acid batteries to US', () => {
    expect(getImportDutyRate('8507.10', 'US')).toBe(3.4);
  });

  it('should return 2.7% for lithium-ion batteries to EU', () => {
    expect(getImportDutyRate('8507.60', 'EU')).toBe(2.7);
  });

  it('should return 10% for NiCd batteries to CN', () => {
    expect(getImportDutyRate('8507.30', 'CN')).toBe(10);
  });

  it('should return 0% for batteries to JP (zero tariff)', () => {
    expect(getImportDutyRate('8507.10', 'JP')).toBe(0);
  });

  it('should return 0% for batteries to SG (zero tariff)', () => {
    expect(getImportDutyRate('8507.60', 'SG')).toBe(0);
  });

  it('should return 15% for batteries to IN (highest rate)', () => {
    expect(getImportDutyRate('8507.10', 'IN')).toBe(15);
  });

  it('should return 0 for unknown country', () => {
    expect(getImportDutyRate('8507.10', 'ZZ')).toBeNull();
  });

  it('should return 0 for unknown HS code', () => {
    expect(getImportDutyRate('9999.99', 'US')).toBeNull();
  });
});

// ===== VAT/GST Rates =====

describe('getVatGstRate — tax rate by destination country', () => {
  it('should return 0% for US (no federal VAT)', () => {
    expect(getVatGstRate('US')).toBe(0);
  });

  it('should return 21% for EU (average VAT)', () => {
    expect(getVatGstRate('EU')).toBe(21);
  });

  it('should return 20% for UK', () => {
    expect(getVatGstRate('UK')).toBe(20);
  });

  it('should return 13% for CN', () => {
    expect(getVatGstRate('CN')).toBe(13);
  });

  it('should return 18% for IN (GST)', () => {
    expect(getVatGstRate('IN')).toBe(18);
  });

  it('should return 9% for SG (GST)', () => {
    expect(getVatGstRate('SG')).toBe(9);
  });

  it('should return 0 for unknown country', () => {
    expect(getVatGstRate('ZZ')).toBeNull();
  });
});

// ===== Supported Countries =====

describe('isSupportedCountry', () => {
  it('should return true for every supported country', () => {
    for (const country of SUPPORTED_COUNTRIES) {
      expect(isSupportedCountry(country)).toBe(true);
    }
  });

  it('should return false for unsupported country', () => {
    expect(isSupportedCountry('BR')).toBe(false);
    expect(isSupportedCountry('ZZ')).toBe(false);
  });
});

// ===== NZ Rate Tables (EBATT-643) =====

describe('NZ rate tables (EBATT-643)', () => {
  it('should apply 5% duty to HS 8507.10 into NZ', () => {
    expect(getImportDutyRate('8507.10', 'NZ')).toBe(5);
  });

  it('should apply 0% duty to HS 8507.30 into NZ (Free)', () => {
    expect(getImportDutyRate('8507.30', 'NZ')).toBe(0);
  });

  it('should apply 0% duty to HS 8507.60 into NZ (Free)', () => {
    expect(getImportDutyRate('8507.60', 'NZ')).toBe(0);
  });

  it('should apply 15% GST for NZ', () => {
    expect(getVatGstRate('NZ')).toBe(15);
  });

  it('should treat NZ as a supported country', () => {
    expect(isSupportedCountry('NZ')).toBe(true);
    expect(SUPPORTED_COUNTRIES).toContain('NZ');
  });

  it('should leave AU rates unchanged', () => {
    expect(getImportDutyRate('8507.10', 'AU')).toBe(5);
    expect(getVatGstRate('AU')).toBe(10);
  });
});

// ===== NZ Landed Cost (EBATT-643) =====

describe('calculateLandedCost — NZ destination (EBATT-643)', () => {
  it('should apply 0% duty (Free, HS 8507.20) and 15% GST for VRLA into NZ', () => {
    const input: LandedCostInput = {
      baseFreightUsd: 3000,
      cifValueUsd: 50000,
      originCountry: 'CN',
      destinationCountry: 'NZ',
      chemistry: 'VRLA',
      containerCount: 1,
      hazmatClass: '8',
    };
    const result = calculateLandedCost(input);
    expect(result.hsCode).toBe('8507.20');
    expect(result.dutyRatePercent).toBe(0);
    expect(result.taxRatePercent).toBe(15);

    const dutyItem = result.lineItems.find(li => li.component === 'Import Duty');
    expect(dutyItem).toBeDefined();
    expect(dutyItem!.amount).toBe(0); // 50000 * 0
    expect(dutyItem!.description).toBe('0% on CIF value (HS 8507.20, NZ) (basis indicative)');

    const vatItem = result.lineItems.find(li => li.component === 'VAT/GST');
    expect(vatItem).toBeDefined();
    expect(vatItem!.amount).toBe(7500); // (50000 + 0) * 0.15
    expect(vatItem!.description).toBe('15% on CIF + duty (NZ)');

    expect(dutyItem!.description).not.toContain('not available');
    expect(vatItem!.description).not.toContain('not available');
  });

  it('should apply 0% duty and 15% GST for LiFePO4 into NZ', () => {
    const input: LandedCostInput = {
      baseFreightUsd: 3000,
      cifValueUsd: 100000,
      originCountry: 'CN',
      destinationCountry: 'NZ',
      chemistry: 'LiFePO4',
      containerCount: 1,
      hazmatClass: '9',
    };
    const result = calculateLandedCost(input);
    expect(result.hsCode).toBe('8507.60');
    expect(result.dutyRatePercent).toBe(0);
    expect(result.taxRatePercent).toBe(15);

    const dutyItem = result.lineItems.find(li => li.component === 'Import Duty');
    expect(dutyItem).toBeDefined();
    expect(dutyItem!.amount).toBe(0);
    expect(dutyItem!.description).toBe('0% on CIF value (HS 8507.60, NZ) (basis indicative)');

    const vatItem = result.lineItems.find(li => li.component === 'VAT/GST');
    expect(vatItem).toBeDefined();
    expect(vatItem!.amount).toBe(15000); // 100000 * 0.15

    expect(dutyItem!.description).not.toContain('not available');
    expect(vatItem!.description).not.toContain('not available');
  });

  it('should apply 15% GST for NiCd into NZ', () => {
    const input: LandedCostInput = {
      baseFreightUsd: 3000,
      cifValueUsd: 10000,
      originCountry: 'CN',
      destinationCountry: 'NZ',
      chemistry: 'NiCd',
      containerCount: 1,
      hazmatClass: '8',
    };
    const result = calculateLandedCost(input);
    expect(result.hsCode).toBe('8507.30');
    expect(result.dutyRatePercent).toBe(0);
    expect(result.taxRatePercent).toBe(15);

    const dutyItem = result.lineItems.find(li => li.component === 'Import Duty');
    expect(dutyItem).toBeDefined();
    expect(dutyItem!.amount).toBe(0);

    const vatItem = result.lineItems.find(li => li.component === 'VAT/GST');
    expect(vatItem).toBeDefined();
    expect(vatItem!.amount).toBe(1500); // 10000 * 0.15

    expect(dutyItem!.description).not.toContain('not available');
    expect(vatItem!.description).not.toContain('not available');
  });
});

// ===== Full Landed Cost Calculation =====

describe('calculateLandedCost — full cost breakdown', () => {
  const baseInput: LandedCostInput = {
    baseFreightUsd: 3000,
    cifValueUsd: 50000,
    originCountry: 'CN',
    destinationCountry: 'US',
    chemistry: 'VRLA',
    containerCount: 1,
    hazmatClass: '8',
  };

  it('should return 9 line items for a standard shipment (goods value + 8 charges, #2376)', () => {
    const result = calculateLandedCost(baseInput);
    expect(result.lineItems).toHaveLength(9);
  });

  it('should include correct HS code for VRLA', () => {
    const result = calculateLandedCost(baseInput);
    expect(result.hsCode).toBe('8507.20');
  });

  it('should charge US duty of 3.5% on the FOB goods value (EBATT-809)', () => {
    const result = calculateLandedCost(baseInput);
    expect(result.dutyRatePercent).toBe(3.5);
    // CIF 50000 less freight 3000, fuel 450 and insurance 175 = goods 46375; duty 3.5% of 46375.
    const goodsItem = result.lineItems.find(li => li.component === 'Goods Value');
    expect(goodsItem!.amount).toBe(46375);
    const dutyItem = result.lineItems.find(li => li.component === 'Import Duty');
    expect(dutyItem).toBeDefined();
    expect(dutyItem!.amount).toBe(1623.13);
    expect(dutyItem!.description).toBe('3.5% (indicative) on FOB value (HS 8507.20, US)');
  });

  it('should apply 0% VAT for US destination, still described on CIF + duty', () => {
    const result = calculateLandedCost(baseInput);
    expect(result.taxRatePercent).toBe(0);
    const vatItem = result.lineItems.find(li => li.component === 'VAT/GST');
    expect(vatItem).toBeDefined();
    expect(vatItem!.amount).toBe(0);
    expect(vatItem!.description).toBe('0% (indicative) on CIF + duty (US)');
  });

  it('should calculate fuel surcharge as 15% of base freight', () => {
    const result = calculateLandedCost(baseInput);
    const fuelItem = result.lineItems.find(li => li.component === 'Fuel Surcharge');
    expect(fuelItem).toBeDefined();
    expect(fuelItem!.amount).toBe(450); // 3000 * 0.15
  });

  it('should calculate marine insurance as 0.35% of CIF', () => {
    const result = calculateLandedCost(baseInput);
    const insuranceItem = result.lineItems.find(li => li.component === 'Marine Insurance');
    expect(insuranceItem).toBeDefined();
    expect(insuranceItem!.amount).toBe(175); // 50000 * 0.0035
  });

  it('should calculate terminal handling per container', () => {
    const result = calculateLandedCost(baseInput);
    const thcItem = result.lineItems.find(li => li.component === 'Terminal Handling');
    expect(thcItem).toBeDefined();
    expect(thcItem!.amount).toBe(800); // (350 + 450) * 1
  });

  it('should include customs clearance flat fee', () => {
    const result = calculateLandedCost(baseInput);
    const ccItem = result.lineItems.find(li => li.component === 'Customs Clearance');
    expect(ccItem).toBeDefined();
    expect(ccItem!.amount).toBe(150);
    expect(ccItem!.description).toBe('Flat fee per shipment (indicative)');
  });

  it('should apply Class 8 hazmat surcharge for VRLA', () => {
    const result = calculateLandedCost(baseInput);
    const hazItem = result.lineItems.find(li => li.component === 'Hazmat Surcharge');
    expect(hazItem).toBeDefined();
    expect(hazItem!.amount).toBe(150); // $150/container * 1 for Class 8
  });

  it('should sum all line items correctly', () => {
    const result = calculateLandedCost(baseInput);
    const manualSum = result.lineItems.reduce((s, li) => s + (li.amount ?? 0), 0);
    expect(result.totalLandedCostUsd).toBe(Math.round(manualSum * 100) / 100);
  });

  it('should return currency as USD', () => {
    const result = calculateLandedCost(baseInput);
    expect(result.currency).toBe('USD');
  });

  it('should include disclaimer text', () => {
    const result = calculateLandedCost(baseInput);
    expect(result.disclaimer).toContain('Estimates based on');
    expect(result.disclaimer).toContain('freight forwarder');
  });
});

// ===== LiFePO4 to EU =====

describe('calculateLandedCost — LiFePO4 CN→EU', () => {
  const euInput: LandedCostInput = {
    baseFreightUsd: 5000,
    cifValueUsd: 100000,
    originCountry: 'CN',
    destinationCountry: 'EU',
    chemistry: 'LiFePO4',
    containerCount: 2,
    hazmatClass: '9',
  };

  it('should use HS 8507.60 for LiFePO4', () => {
    const result = calculateLandedCost(euInput);
    expect(result.hsCode).toBe('8507.60');
  });

  it('should apply EU duty rate of 2.7%', () => {
    const result = calculateLandedCost(euInput);
    expect(result.dutyRatePercent).toBe(2.7);
  });

  it('should apply 21% VAT on CIF + duty', () => {
    const result = calculateLandedCost(euInput);
    expect(result.taxRatePercent).toBe(21);
    const vatItem = result.lineItems.find(li => li.component === 'VAT/GST');
    // CIF=100000, duty=100000*0.027=2700, taxable=102700, VAT=102700*0.21=21567
    expect(vatItem!.amount).toBe(21567);
  });

  it('should apply Class 9 hazmat surcharge for lithium', () => {
    const result = calculateLandedCost(euInput);
    const hazItem = result.lineItems.find(li => li.component === 'Hazmat Surcharge');
    expect(hazItem!.amount).toBe(400); // $200/container * 2
  });

  it('should scale terminal handling for 2 containers', () => {
    const result = calculateLandedCost(euInput);
    const thcItem = result.lineItems.find(li => li.component === 'Terminal Handling');
    expect(thcItem!.amount).toBe(1600); // (350 + 450) * 2
  });

  it('should produce total greater than base freight', () => {
    const result = calculateLandedCost(euInput);
    expect(result.totalLandedCostUsd).toBeGreaterThan(euInput.baseFreightUsd!);
  });
});

// ===== Edge Cases =====

describe('calculateLandedCost — edge cases', () => {
  it('should handle zero base freight', () => {
    const input: LandedCostInput = {
      baseFreightUsd: 0,
      cifValueUsd: 10000,
      originCountry: 'CN',
      destinationCountry: 'JP',
      chemistry: 'NiCd',
      containerCount: 1,
      hazmatClass: '8',
    };
    const result = calculateLandedCost(input);
    const byName = (c: string) => result.lineItems.find(li => li.component === c);
    expect(byName('Base Freight')!.amount).toBe(0);
    expect(byName('Fuel Surcharge')!.amount).toBe(0); // 15% of 0
    expect(byName('Goods Value')!.amount).toBe(9965); // 10000 - 0 - 0 - 35 insurance (#2376)
    expect(result.totalLandedCostUsd).toBeGreaterThan(0); // Other charges still apply
  });

  it('should leave duty and tax unavailable for an unknown destination country', () => {
    const input: LandedCostInput = {
      baseFreightUsd: 2000,
      cifValueUsd: 30000,
      originCountry: 'CN',
      destinationCountry: 'BR',
      chemistry: 'VRLA',
      containerCount: 1,
      hazmatClass: '8',
    };
    const result = calculateLandedCost(input);
    // The numeric fields record 0; every display surface decides "not available" from the country.
    expect(result.dutyRatePercent).toBe(0);
    expect(result.taxRatePercent).toBe(0);
    const dutyItem = result.lineItems.find(li => li.component === 'Import Duty');
    expect(dutyItem!.amount).toBeNull();
    expect(dutyItem!.description).toContain('Not available');
    expect(dutyItem!.description).not.toContain('basis indicative');
    const vatItem = result.lineItems.find(li => li.component === 'VAT/GST');
    expect(vatItem!.amount).toBeNull();
    expect(vatItem!.description).toContain('Not available');
    expect(result.totalLandedCostUsd).toBeNull();
    expect(Number.isFinite(result.estimatedSubtotalUsd)).toBe(true);
  });

  it('should handle very high CIF value without overflow', () => {
    const input: LandedCostInput = {
      baseFreightUsd: 50000,
      cifValueUsd: 5000000,
      originCountry: 'CN',
      destinationCountry: 'IN',
      chemistry: 'Li-ion NMC',
      containerCount: 10,
      hazmatClass: '9',
    };
    const result = calculateLandedCost(input);
    expect(result.totalLandedCostUsd).toBeGreaterThan(input.cifValueUsd! * 0.1);
    expect(Number.isFinite(result.totalLandedCostUsd!)).toBe(true);
  });

  it('should round all amounts to 2 decimal places', () => {
    const input: LandedCostInput = {
      baseFreightUsd: 3333,
      cifValueUsd: 77777,
      originCountry: 'CN',
      destinationCountry: 'AU',
      chemistry: 'LTO',
      containerCount: 3,
      hazmatClass: '9',
    };
    const result = calculateLandedCost(input);
    for (const item of result.lineItems) {
      const decimals = (item.amount!.toString().split('.')[1] || '').length;
      expect(decimals).toBeLessThanOrEqual(2);
    }
  });
});

// ===== Total includes goods value (#2376) =====

/** Components that make up the CIF value; their amounts must sum to CIF exactly. */
const CIF_PARTS = ['Goods Value', 'Base Freight', 'Fuel Surcharge', 'Marine Insurance'];

/** Import-side charges added on top of CIF. */
const CHARGES_ON_TOP_OF_CIF = [
  'Import Duty',
  'VAT/GST',
  'Terminal Handling',
  'Customs Clearance',
  'Hazmat Surcharge',
];

// Only used on complete anchors, so the non-null assertion is sound.
function amountOf(lineItems: LandedCostLineItem[], component: string): number {
  const item = lineItems.find(li => li.component === component);
  expect(item, `line item ${component}`).toBeDefined();
  return item!.amount!;
}

function sumOf(lineItems: LandedCostLineItem[], components: string[]): number {
  const sum = components.reduce((s, c) => s + amountOf(lineItems, c), 0);
  return Math.round(sum * 100) / 100;
}

describe('calculateLandedCost — total includes goods value (#2376)', () => {
  const input: LandedCostInput = {
    baseFreightUsd: 8000,
    cifValueUsd: 100000,
    originCountry: 'CN',
    destinationCountry: 'US',
    chemistry: 'VRLA',
    containerCount: 1,
    hazmatClass: '8',
  };

  it('should put a Goods Value line first: CIF less freight, fuel surcharge and insurance', () => {
    const result = calculateLandedCost(input);
    expect(result.lineItems[0].component).toBe('Goods Value');
    expect(result.lineItems[0].amount).toBe(90450); // 100000 - 8000 - 1200 - 350
  });

  it('should count CIF once: goods + freight + fuel surcharge + insurance equals CIF', () => {
    const result = calculateLandedCost(input);
    expect(sumOf(result.lineItems, CIF_PARTS)).toBe(input.cifValueUsd!);
  });

  it('should total CIF plus duty, VAT/GST, terminal handling, customs and hazmat', () => {
    const result = calculateLandedCost(input);
    // 100000 CIF + 3165.75 duty (3.5% of goods 90450) + 0 VAT + 800 THC + 150 customs + 150 hazmat
    expect(result.totalLandedCostUsd).toBe(104265.75);
    expect(result.totalLandedCostUsd).toBe(
      input.cifValueUsd! + sumOf(result.lineItems, CHARGES_ON_TOP_OF_CIF)
    );
    expect(result.totalLandedCostUsd).toBeGreaterThan(input.cifValueUsd!);
  });

  it('should list each component exactly once', () => {
    const result = calculateLandedCost(input);
    const names = result.lineItems.map(li => li.component);
    expect(names).toHaveLength(9);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual([...CIF_PARTS, ...CHARGES_ON_TOP_OF_CIF].sort());
  });

  it('should make the CIF parts sum to CIF exactly when amounts round to cents', () => {
    const rounding: LandedCostInput = {
      baseFreightUsd: 3333,
      cifValueUsd: 77777,
      originCountry: 'CN',
      destinationCountry: 'AU',
      chemistry: 'LTO',
      containerCount: 3,
      hazmatClass: '9',
    };
    const result = calculateLandedCost(rounding);
    expect(sumOf(result.lineItems, CIF_PARTS)).toBe(rounding.cifValueUsd);
  });

  it('should clamp goods value to 0 and say so when CIF is below freight + insurance', () => {
    const result = calculateLandedCost({ ...input, cifValueUsd: 5000 });
    const goods = result.lineItems.find(li => li.component === 'Goods Value');
    expect(goods!.amount).toBe(0);
    expect(goods!.description).toContain('Check the CIF figure');
    // The US duty base is the clamped goods value, so it is 0 too.
    expect(result.lineItems.find(li => li.component === 'Import Duty')!.amount).toBe(0);
    const others = result.lineItems.filter(li => li.component !== 'Goods Value');
    expect(others).toHaveLength(8);
    const othersSum = Math.round(others.reduce((s, li) => s + (li.amount ?? 0), 0) * 100) / 100;
    expect(result.totalLandedCostUsd).toBe(othersSum);
  });
});

// ===== Per-country valuation basis (EBATT-809) =====

describe('calculateLandedCost — per-country valuation basis (EBATT-809)', () => {
  type Breakdown = ReturnType<typeof calculateLandedCost>;

  function landed(input: LandedCostInput): {
    result: Breakdown;
    byName: (component: string) => Breakdown['lineItems'][number];
  } {
    const result = calculateLandedCost(input);
    return {
      result,
      byName: (component: string) => {
        const item = result.lineItems.find(li => li.component === component);
        expect(item, `line item ${component}`).toBeDefined();
        return item!;
      },
    };
  }

  it('should charge AU duty on CIF and label the basis indicative', () => {
    const { byName } = landed({
      baseFreightUsd: 3000,
      cifValueUsd: 50000,
      originCountry: 'CN',
      destinationCountry: 'AU',
      chemistry: 'VRLA',
      containerCount: 1,
      hazmatClass: '8',
    });
    expect(byName('Import Duty').amount).toBe(2500);
    expect(byName('Import Duty').description).toBe(
      '5% (indicative) on CIF value (HS 8507.20, AU) (basis indicative)'
    );
  });

  it('should derive the CIF from a goods anchor and charge US duty on the goods value', () => {
    const { byName, result } = landed({
      baseFreightUsd: 8000,
      goodsValueUsd: 90450,
      originCountry: 'CN',
      destinationCountry: 'US',
      chemistry: 'VRLA',
      containerCount: 1,
      hazmatClass: '8',
    });
    expect(byName('Goods Value').amount).toBe(90450);
    expect(byName('Goods Value').description).toBe(
      'Goods value as supplied; CIF = goods + base freight + fuel surcharge + marine insurance'
    );
    expect(byName('Fuel Surcharge').amount).toBe(1200);
    expect(byName('Marine Insurance').amount).toBe(350);
    expect(
      byName('Goods Value').amount! +
        byName('Base Freight').amount! +
        byName('Fuel Surcharge').amount! +
        byName('Marine Insurance').amount!
    ).toBe(100000);
    expect(byName('Import Duty').amount).toBe(3165.75);
    expect(byName('Import Duty').description).toBe(
      '3.5% (indicative) on FOB value (HS 8507.20, US)'
    );
    expect(result.totalLandedCostUsd).toBe(104265.75);
  });

  it('should charge EU duty on the derived CIF, so the bases differ by freight + fuel + insurance', () => {
    const common = {
      baseFreightUsd: 8000,
      goodsValueUsd: 90450,
      originCountry: 'CN',
      chemistry: 'VRLA' as const,
      containerCount: 1,
      hazmatClass: '8' as const,
    };
    const us = landed({ ...common, destinationCountry: 'US' });
    const eu = landed({ ...common, destinationCountry: 'EU' });
    expect(eu.byName('Import Duty').amount).toBe(3700);
    expect(eu.byName('Import Duty').description).toBe(
      '3.7% (indicative) on CIF value (HS 8507.20, EU) (basis indicative)'
    );
    const derivedBase = (amount: number, ratePercent: number): number =>
      Math.round((amount / (ratePercent / 100)) * 100) / 100;
    const usBase = derivedBase(us.byName('Import Duty').amount!, us.result.dutyRatePercent);
    const euBase = derivedBase(eu.byName('Import Duty').amount!, eu.result.dutyRatePercent);
    expect(usBase).toBe(90450);
    expect(euBase).toBe(100000);
    expect(euBase - usBase).toBe(9550);
    expect(8000 + 1200 + 350).toBe(9550);
  });

  it('should append a goods-value note verbatim, and only when it is set', () => {
    const base = {
      baseFreightUsd: 8000,
      goodsValueUsd: 90450,
      originCountry: 'CN',
      destinationCountry: 'US',
      chemistry: 'VRLA' as const,
      containerCount: 1,
      hazmatClass: '8' as const,
    };
    const noted = landed({ ...base, goodsValueNote: 'priced FOB' });
    expect(noted.byName('Goods Value').description).toBe(
      'Goods value as supplied; CIF = goods + base freight + fuel surcharge + marine insurance; priced FOB'
    );
    const plain = landed(base);
    expect(plain.byName('Goods Value').description).not.toContain('priced FOB');
  });

  it('should throw when neither valuation anchor is supplied', () => {
    expect(() =>
      calculateLandedCost({
        baseFreightUsd: 8000,
        originCountry: 'CN',
        destinationCountry: 'US',
        chemistry: 'VRLA',
        containerCount: 1,
        hazmatClass: '8',
      })
    ).toThrow(/requires cifValueUsd or goodsValueUsd/);
  });
});
