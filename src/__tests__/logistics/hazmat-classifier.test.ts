/**
 * Tests for hazmat classification engine (EBATT-042 Phase 1).
 * Covers: chemistry→UN mapping, packing groups, lithium sections,
 * label requirements, advisory generation, edge cases.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

import {
  classifyHazmat,
  getDocumentsForMode,
  getTransportRestriction,
} from '@/lib/logistics/hazmat-classifier';
import type { HazmatInput } from '@/lib/logistics/types';

// ===== Chemistry → UN Number Mapping =====

describe('classifyHazmat — UN number assignment', () => {
  it('should classify VRLA as UN2800', () => {
    const result = classifyHazmat({ chemistry: 'VRLA' });
    expect(result.unNumber).toBe('UN2800');
    expect(result.properShippingName).toBe('Batteries, wet, non-spillable');
  });

  it('should classify VLA as UN2794', () => {
    const result = classifyHazmat({ chemistry: 'VLA' });
    expect(result.unNumber).toBe('UN2794');
    expect(result.properShippingName).toBe('Batteries, wet, filled with acid');
  });

  it('should classify NiCd as UN2795', () => {
    const result = classifyHazmat({ chemistry: 'NiCd' });
    expect(result.unNumber).toBe('UN2795');
    expect(result.properShippingName).toBe('Batteries, wet, filled with alkali');
  });

  it('should classify LiFePO4 standalone as UN3480', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4' });
    expect(result.unNumber).toBe('UN3480');
    expect(result.properShippingName).toBe('Lithium ion batteries');
  });

  it('should classify Li-ion NMC standalone as UN3480', () => {
    const result = classifyHazmat({ chemistry: 'Li-ion NMC' });
    expect(result.unNumber).toBe('UN3480');
  });

  it('should classify Li-ion NCA standalone as UN3480', () => {
    const result = classifyHazmat({ chemistry: 'Li-ion NCA' });
    expect(result.unNumber).toBe('UN3480');
  });

  it('should classify LTO standalone as UN3480', () => {
    const result = classifyHazmat({ chemistry: 'LTO' });
    expect(result.unNumber).toBe('UN3480');
  });

  it('should classify LiFePO4 packed_with_equipment as UN3481', () => {
    const result = classifyHazmat({
      chemistry: 'LiFePO4',
      packingType: 'packed_with_equipment',
    });
    expect(result.unNumber).toBe('UN3481');
    expect(result.properShippingName).toBe(
      'Lithium ion batteries packed with equipment'
    );
  });

  it('should classify LiFePO4 contained_in_equipment as UN3481', () => {
    const result = classifyHazmat({
      chemistry: 'LiFePO4',
      packingType: 'contained_in_equipment',
    });
    expect(result.unNumber).toBe('UN3481');
    expect(result.properShippingName).toBe(
      'Lithium ion batteries contained in equipment'
    );
  });
});

// ===== Hazard Class + Packing Group =====

describe('classifyHazmat — hazard class and packing group', () => {
  it('should assign Class 8, PG III for VRLA', () => {
    const result = classifyHazmat({ chemistry: 'VRLA' });
    expect(result.hazardClass).toBe('8');
    expect(result.packingGroup).toBe('III');
  });

  it('should assign Class 8, PG III for VLA', () => {
    const result = classifyHazmat({ chemistry: 'VLA' });
    expect(result.hazardClass).toBe('8');
    expect(result.packingGroup).toBe('III');
  });

  it('should assign Class 9, no packing group for lithium', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4' });
    expect(result.hazardClass).toBe('9');
    expect(result.packingGroup).toBeNull();
  });

  it('should assign Class 8, PG III for NiCd', () => {
    const result = classifyHazmat({ chemistry: 'NiCd' });
    expect(result.hazardClass).toBe('8');
    expect(result.packingGroup).toBe('III');
  });
});

// ===== Required Labels =====

describe('classifyHazmat — required labels', () => {
  it('should include Class 8 corrosive label for VRLA', () => {
    const result = classifyHazmat({ chemistry: 'VRLA' });
    expect(result.requiredLabels).toContain('Class 8 Corrosive label');
    expect(result.requiredLabels).toContain('UN number marking');
  });

  it('should include Class 9 and lithium handling label for LiFePO4', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4' });
    expect(result.requiredLabels).toContain('Class 9 Miscellaneous label');
    expect(result.requiredLabels).toContain('Lithium battery handling label');
  });
});

// ===== Lithium Section Classification =====

describe('classifyHazmat — lithium watt-hour sections', () => {
  it('should classify as Section II when wattHours <= 100', () => {
    const result = classifyHazmat({
      chemistry: 'LiFePO4',
      wattHours: 50,
    });
    expect(result.lithiumSection).toBe('section_II');
  });

  it('should classify as Section II at exactly 100 Wh', () => {
    const result = classifyHazmat({
      chemistry: 'LiFePO4',
      wattHours: 100,
    });
    expect(result.lithiumSection).toBe('section_II');
  });

  it('should classify as Section I when wattHours > 100', () => {
    const result = classifyHazmat({
      chemistry: 'LiFePO4',
      wattHours: 200,
    });
    expect(result.lithiumSection).toBe('section_I');
  });

  it('should default to Section I when wattHours not provided', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4' });
    expect(result.lithiumSection).toBe('section_I');
  });

  it('should not set lithiumSection for non-lithium chemistries', () => {
    const result = classifyHazmat({ chemistry: 'VRLA' });
    expect(result.lithiumSection).toBeUndefined();
  });
});

// ===== Advisories =====

describe('classifyHazmat — advisory generation', () => {
  it('should advise on Section II eligibility when wattHours provided below threshold', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4', wattHours: 50 });
    expect(result.advisories.some((a) => a.includes('Section II'))).toBe(true);
  });

  it('should advise to provide Wh when missing for lithium', () => {
    const result = classifyHazmat({ chemistry: 'Li-ion NMC' });
    expect(
      result.advisories.some((a) => a.includes('Watt-hours not provided'))
    ).toBe(true);
  });

  it('should advise SoC limit for air transport for lithium', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4' });
    expect(
      result.advisories.some((a) => a.includes('State of Charge'))
    ).toBe(true);
  });

  it('should advise upright shipping for VLA', () => {
    const result = classifyHazmat({ chemistry: 'VLA' });
    expect(
      result.advisories.some((a) => a.includes('shipped upright'))
    ).toBe(true);
  });

  it('should advise SP238 certification for VRLA', () => {
    const result = classifyHazmat({ chemistry: 'VRLA' });
    expect(
      result.advisories.some((a) => a.includes('SP238'))
    ).toBe(true);
  });

  it('should advise segregation for NiCd', () => {
    const result = classifyHazmat({ chemistry: 'NiCd' });
    expect(
      result.advisories.some((a) => a.includes('Segregation'))
    ).toBe(true);
  });
});

// ===== Transport Restrictions =====

describe('classifyHazmat — transport restrictions', () => {
  it('should include sea, road, air restrictions for Class 8', () => {
    const result = classifyHazmat({ chemistry: 'VRLA' });
    expect(result.transportRestrictions.sea).toBeTruthy();
    expect(result.transportRestrictions.road).toBeTruthy();
    expect(result.transportRestrictions.air).toBeTruthy();
  });

  it('should include sea, road, air restrictions for Class 9', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4' });
    expect(result.transportRestrictions.sea).toBeTruthy();
    expect(result.transportRestrictions.road).toBeTruthy();
    expect(result.transportRestrictions.air).toBeTruthy();
  });
});

// ===== Special Provisions =====

describe('classifyHazmat — special provisions', () => {
  it('should include SP238 for VRLA', () => {
    const result = classifyHazmat({ chemistry: 'VRLA' });
    expect(result.specialProvisions).toContain('SP238');
  });

  it('should include SP188 for lithium standalone', () => {
    const result = classifyHazmat({ chemistry: 'LiFePO4' });
    expect(result.specialProvisions).toContain('SP188');
  });

  it('should include SP360 for lithium packed with equipment', () => {
    const result = classifyHazmat({
      chemistry: 'LiFePO4',
      packingType: 'packed_with_equipment',
    });
    expect(result.specialProvisions).toContain('SP360');
  });
});

// ===== Error Handling =====

describe('classifyHazmat — error cases', () => {
  it('should throw for unknown chemistry', () => {
    expect(() =>
      classifyHazmat({ chemistry: 'UNKNOWN' as HazmatInput['chemistry'] })
    ).toThrow('Unknown chemistry');
  });
});

// ===== Helper Functions =====

describe('getDocumentsForMode', () => {
  it('should return sea documents', () => {
    const docs = getDocumentsForMode('sea');
    expect(docs).toContain('IMDG Dangerous Goods Declaration');
  });

  it('should return air documents', () => {
    const docs = getDocumentsForMode('air');
    expect(docs).toContain(
      "Shipper's Declaration for Dangerous Goods (IATA DGR)"
    );
  });

  it('should return road documents', () => {
    const docs = getDocumentsForMode('road');
    expect(docs).toContain('ADR Transport Document');
  });
});

describe('getTransportRestriction', () => {
  it('should return Class 8 sea restriction', () => {
    const restriction = getTransportRestriction('8', 'sea');
    expect(restriction).toContain('Class 8');
  });

  it('should return Class 9 air restriction about Section II', () => {
    const restriction = getTransportRestriction('9', 'air');
    expect(restriction).toContain('Section II');
  });
});
