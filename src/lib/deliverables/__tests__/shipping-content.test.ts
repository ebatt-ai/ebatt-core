import { describe, it, expect } from 'vitest';
import type { HazmatClassification, ContainerLoadResult } from '@/lib/logistics/types';
import {
  buildShippingContext,
  getDGDeclarationContent,
  getSDSContent,
  getCommercialInvoiceContent,
  getPackingListContent,
  type ShippingDocumentContext,
} from '../shipping-content';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function makeHazmat(overrides: Partial<HazmatClassification> = {}): HazmatClassification {
  return {
    unNumber: 'UN2800',
    properShippingName: 'Batteries, wet, non-spillable',
    hazardClass: '8',
    packingGroup: 'III',
    requiredLabels: ['Corrosive (Class 8)'],
    requiredDocuments: ['DG Declaration', 'SDS'],
    transportRestrictions: { sea: 'IMDG Class 8', road: 'ADR Class 8', air: 'IATA PI872' },
    specialProvisions: ['SP238'],
    ...overrides,
  };
}

function makeContainerization(overrides: Partial<ContainerLoadResult> = {}): ContainerLoadResult {
  return {
    containerType: '20ft',
    batteriesPerPallet: 24,
    stackingLevels: 2,
    palletsRequired: 5,
    containersRequired: 1,
    totalBatteriesLoaded: 120,
    volumeUtilizationPercent: 72.5,
    weightUtilizationPercent: 68.0,
    palletsPerContainer: 10,
    wastedCapacity: 0,
    ...overrides,
  };
}

function makeContext(overrides: Partial<ShippingDocumentContext> = {}): ShippingDocumentContext {
  return {
    batteryModel: 'EnerSys PowerSafe 12V100',
    chemistry: 'vrla',
    chemistryName: 'VRLA (Valve-Regulated Lead-Acid)',
    quantity: 120,
    weightKg: 35,
    totalWeightKg: 4200,
    dimensions: { lengthMm: 330, widthMm: 171, heightMm: 214 },
    hazmat: {
      unNumber: 'UN2800',
      properShippingName: 'Batteries, wet, non-spillable',
      hazardClass: '8',
      packingGroup: 'III',
      requiredLabels: ['Corrosive (Class 8)'],
      requiredDocuments: ['DG Declaration', 'SDS'],
      specialProvisions: ['SP238'],
    },
    containerization: {
      containerType: '20ft',
      containersRequired: 1,
      batteriesPerPallet: 24,
      palletsRequired: 5,
      totalBatteriesLoaded: 120,
      volumeUtilizationPercent: 72.5,
      weightUtilizationPercent: 68.0,
    },
    hsCode: '8507.20',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// buildShippingContext
// ---------------------------------------------------------------------------

describe('buildShippingContext', () => {
  it('builds context from requirements, sizing, and logistics data', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'VRLA', batteryModel: 'TestBatt 100', batteryWeightKg: 35 },
      sizingResult: { cellsInSeries: 60 },
      logisticsResult: { hazmat: makeHazmat(), containerization: makeContainerization() },
    });
    expect(ctx.chemistry).toBe('vrla');
    expect(ctx.batteryModel).toBe('TestBatt 100');
    expect(ctx.quantity).toBe(60);
    expect(ctx.weightKg).toBe(35);
    expect(ctx.totalWeightKg).toBe(2100);
    expect(ctx.hsCode).toBe('8507.20');
    expect(ctx.hazmat.unNumber).toBe('UN2800');
    expect(ctx.containerization.containerType).toBe('20ft');
  });

  it('derives correct HS code for lithium', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'LiFePO4' },
      sizingResult: null,
      logisticsResult: {
        hazmat: makeHazmat({ unNumber: 'UN3480', hazardClass: '9', packingGroup: null }),
        containerization: makeContainerization(),
      },
    });
    expect(ctx.hsCode).toBe('8507.60');
    expect(ctx.chemistry).toBe('lithium');
  });

  it('derives correct HS code for NiCd', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'NiCd' },
      sizingResult: null,
      logisticsResult: {
        hazmat: makeHazmat({ unNumber: 'UN2795' }),
        containerization: makeContainerization(),
      },
    });
    expect(ctx.hsCode).toBe('8507.30');
  });

  it('derives HS 8507.20 for VLA (stationary lead-acid)', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'VLA' },
      sizingResult: null,
      logisticsResult: {
        hazmat: makeHazmat({ unNumber: 'UN2794' }),
        containerization: makeContainerization(),
      },
    });
    expect(ctx.hsCode).toBe('8507.20');
  });

  it('includes quote data when provided', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'vrla' },
      sizingResult: null,
      logisticsResult: { hazmat: makeHazmat(), containerization: makeContainerization() },
      quoteResponse: {
        manufacturerName: 'EverExceed',
        manufacturerCountry: 'China',
        unitPriceAmount: 150,
        unitPriceCurrency: 'USD',
        totalPriceAmount: 18000,
      },
    });
    expect(ctx.quote?.manufacturerName).toBe('EverExceed');
    expect(ctx.quote?.unitPrice).toBe(150);
    expect(ctx.quote?.totalPrice).toBe(18000);
  });

  it('works without quote data', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'vrla' },
      sizingResult: null,
      logisticsResult: { hazmat: makeHazmat(), containerization: makeContainerization() },
    });
    expect(ctx.quote).toBeUndefined();
  });

  it('includes delivery location when provided', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'vrla' },
      sizingResult: null,
      logisticsResult: { hazmat: makeHazmat(), containerization: makeContainerization() },
      deliveryCountry: 'Germany',
      deliveryCity: 'Munich',
    });
    expect(ctx.deliveryCountry).toBe('Germany');
    expect(ctx.deliveryCity).toBe('Munich');
  });

  it('extracts battery dimensions when present', () => {
    const ctx = buildShippingContext({
      requirements: { chemistry: 'vrla', batteryDimensions: { lengthMm: 330, widthMm: 171, heightMm: 214 } },
      sizingResult: null,
      logisticsResult: { hazmat: makeHazmat(), containerization: makeContainerization() },
    });
    expect(ctx.dimensions).toEqual({ lengthMm: 330, widthMm: 171, heightMm: 214 });
  });

  it('defaults to vrla when chemistry is null', () => {
    const ctx = buildShippingContext({
      requirements: null,
      sizingResult: null,
      logisticsResult: { hazmat: makeHazmat(), containerization: makeContainerization() },
    });
    expect(ctx.chemistry).toBe('vrla');
    expect(ctx.hsCode).toBe('8507.20');
  });
});

// ---------------------------------------------------------------------------
// getDGDeclarationContent
// ---------------------------------------------------------------------------

describe('getDGDeclarationContent', () => {
  it('returns correct UN number for VRLA', () => {
    const content = getDGDeclarationContent(makeContext());
    expect(content.goods.unNumber).toBe('UN2800');
    expect(content.goods.classOrDivision).toBe('8');
    expect(content.goods.packingGroup).toBe('III');
  });

  it('returns correct UN number for VLA (UN2794)', () => {
    const ctx = makeContext({
      chemistry: 'vla',
      hazmat: { ...makeContext().hazmat, unNumber: 'UN2794', properShippingName: 'Batteries, wet, filled with acid' },
    });
    const content = getDGDeclarationContent(ctx);
    expect(content.goods.unNumber).toBe('UN2794');
  });

  it('includes lithium battery note for LiFePO4', () => {
    const ctx = makeContext({
      chemistry: 'lithium',
      hazmat: { ...makeContext().hazmat, unNumber: 'UN3480', hazardClass: '9', packingGroup: null },
    });
    const content = getDGDeclarationContent(ctx);
    expect(content.lithiumBatteryNote).not.toBeNull();
    expect(content.lithiumBatteryNote).toContain('UN 38.3');
  });

  it('omits lithium battery note for lead-acid', () => {
    const content = getDGDeclarationContent(makeContext());
    expect(content.lithiumBatteryNote).toBeNull();
  });

  it('uses manufacturer from quote data as shipper', () => {
    const ctx = makeContext({
      quote: {
        manufacturerName: 'EverExceed',
        manufacturerCountry: 'China',
        unitPrice: 150,
        currency: 'USD',
        totalPrice: 18000,
        shippingMethod: null,
        shippingCost: null,
        paymentTerms: null,
        leadTimeDays: 30,
      },
    });
    const content = getDGDeclarationContent(ctx);
    expect(content.shipper.name).toBe('EverExceed');
  });

  it('uses placeholder shipper when no quote data', () => {
    const content = getDGDeclarationContent(makeContext());
    expect(content.shipper.name).toContain('to be completed');
  });

  it('includes total gross weight', () => {
    const content = getDGDeclarationContent(makeContext());
    expect(content.goods.totalGrossWeight).toContain('4200');
  });

  it('includes standard IMDG declaration text', () => {
    const content = getDGDeclarationContent(makeContext());
    expect(content.declarationText).toContain('proper shipping name');
    expect(content.declarationText.length).toBeGreaterThan(50);
  });

  it('includes special provisions when present', () => {
    const content = getDGDeclarationContent(makeContext());
    expect(content.additionalInfo.some((i) => i.includes('SP238'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// getSDSContent
// ---------------------------------------------------------------------------

describe('getSDSContent', () => {
  it('returns exactly 16 GHS sections', () => {
    const sds = getSDSContent('vrla');
    expect(sds.sections).toHaveLength(16);
    sds.sections.forEach((s, i) => {
      expect(s.number).toBe(i + 1);
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.content.length).toBeGreaterThan(0);
    });
  });

  it.each(['vrla', 'vla', 'lithium', 'nicad'] as const)('returns 16 sections for %s', (chem) => {
    const sds = getSDSContent(chem);
    expect(sds.sections).toHaveLength(16);
  });

  it('includes template disclaimer', () => {
    const sds = getSDSContent('vrla');
    expect(sds.disclaimer).toContain('TEMPLATE');
    expect(sds.disclaimer).toContain('NOT A MANUFACTURER-CERTIFIED SDS');
  });

  it('section 16 contains template warning', () => {
    const sds = getSDSContent('lithium');
    const section16 = sds.sections.find((s) => s.number === 16);
    expect(section16?.content.some((c) => c.includes('TEMPLATE'))).toBe(true);
  });

  it('VRLA section 2 includes corrosive hazard statements', () => {
    const sds = getSDSContent('vrla');
    const section2 = sds.sections.find((s) => s.number === 2)!;
    const joined = section2.content.join(' ');
    expect(joined).toContain('H314');
    expect(joined.toLowerCase()).toContain('sulfuric acid');
  });

  it('LiFePO4 section 5 warns against water for fire', () => {
    const sds = getSDSContent('lithium');
    const section5 = sds.sections.find((s) => s.number === 5)!;
    const joined = section5.content.join(' ').toLowerCase();
    expect(joined).toContain('water');
  });

  it('NiCd section 11 mentions cadmium carcinogen', () => {
    const sds = getSDSContent('nicad');
    const section11 = sds.sections.find((s) => s.number === 11)!;
    const joined = section11.content.join(' ').toLowerCase();
    expect(joined).toContain('cadmium');
    expect(joined).toContain('carcinogen');
  });

  it('includes correct HS code in section 1', () => {
    const sds = getSDSContent('lithium');
    const section1 = sds.sections.find((s) => s.number === 1)!;
    expect(section1.content.some((c) => c.includes('8507.60'))).toBe(true);
  });

  it('prints HS 8507.20 for VRLA in sections 1 and 14', () => {
    const sds = getSDSContent('VRLA');
    for (const n of [1, 14]) {
      const section = sds.sections.find((s) => s.number === n)!;
      expect(section.content).toContain('HS Code: 8507.20');
    }
    expect(JSON.stringify(sds.sections)).not.toContain('8507.10');
  });
});

// ---------------------------------------------------------------------------
// getCommercialInvoiceContent
// ---------------------------------------------------------------------------

describe('getCommercialInvoiceContent', () => {
  it('includes HS code from context', () => {
    const content = getCommercialInvoiceContent(makeContext());
    expect(content.items[0].hsCode).toBe('8507.20');
  });

  it('uses TBD pricing when no quote data', () => {
    const content = getCommercialInvoiceContent(makeContext());
    expect(content.items[0].unitPrice).toBe('TBD');
    expect(content.totalInvoiceValue).toBe('TBD');
  });

  it('uses actual pricing when quote data exists', () => {
    const ctx = makeContext({
      quote: {
        manufacturerName: 'EverExceed',
        manufacturerCountry: 'China',
        unitPrice: 150,
        currency: 'USD',
        totalPrice: 18000,
        shippingMethod: 'Sea Freight',
        shippingCost: 2500,
        paymentTerms: 'Net 30',
        leadTimeDays: 45,
      },
    });
    const content = getCommercialInvoiceContent(ctx);
    expect(content.items[0].unitPrice).toBe('USD 150.00');
    expect(content.totalInvoiceValue).toBe('USD 18000.00');
    expect(content.seller.name).toBe('EverExceed');
  });

  it('includes delivery location in buyer address', () => {
    const ctx = makeContext({ deliveryCountry: 'Germany', deliveryCity: 'Munich' });
    const content = getCommercialInvoiceContent(ctx);
    expect(content.buyer.address).toContain('Munich');
    expect(content.buyer.address).toContain('Germany');
  });

  it('includes declaration text', () => {
    const content = getCommercialInvoiceContent(makeContext());
    expect(content.declarationText.length).toBeGreaterThan(20);
  });

  it('includes battery description with chemistry name', () => {
    const content = getCommercialInvoiceContent(makeContext());
    expect(content.items[0].description).toContain('VRLA');
  });
});

// ---------------------------------------------------------------------------
// getPackingListContent
// ---------------------------------------------------------------------------

describe('getPackingListContent', () => {
  it('includes battery dimensions in item description', () => {
    const content = getPackingListContent(makeContext());
    expect(content.items[0].individualDimensions).toContain('330');
    expect(content.items[0].individualDimensions).toContain('171');
    expect(content.items[0].individualDimensions).toContain('214');
  });

  it('uses placeholder when dimensions missing', () => {
    const ctx = makeContext({ dimensions: undefined });
    const content = getPackingListContent(ctx);
    expect(content.items[0].individualDimensions).toContain('to be completed');
  });

  it('includes container info when containers > 0', () => {
    const content = getPackingListContent(makeContext());
    expect(content.containerInfo).not.toBeNull();
    expect(content.containerInfo?.containerType).toBe('20ft');
    expect(content.containerInfo?.containerQuantity).toBe(1);
  });

  it('sets containerInfo null when containersRequired is 0', () => {
    const ctx = makeContext({
      containerization: { ...makeContext().containerization, containersRequired: 0 },
    });
    const content = getPackingListContent(ctx);
    expect(content.containerInfo).toBeNull();
  });

  it('includes hazmat labels from context', () => {
    const content = getPackingListContent(makeContext());
    expect(content.hazmatLabels).toContain('Corrosive (Class 8)');
  });

  it('includes UN number in special markings', () => {
    const content = getPackingListContent(makeContext());
    expect(content.specialMarkings.some((m) => m.includes('UN2800'))).toBe(true);
  });

  it('includes corrosive marking for Class 8', () => {
    const content = getPackingListContent(makeContext());
    expect(content.specialMarkings.some((m) => m.includes('CORROSIVE'))).toBe(true);
  });

  it('includes lithium handling label for LiFePO4', () => {
    const ctx = makeContext({
      chemistry: 'lithium',
      hazmat: { ...makeContext().hazmat, unNumber: 'UN3480', hazardClass: '9' },
    });
    const content = getPackingListContent(ctx);
    expect(content.specialMarkings.some((m) => m.includes('LITHIUM BATTERY'))).toBe(true);
  });

  it('calculates gross weight with packing overhead', () => {
    const content = getPackingListContent(makeContext());
    // 4200 * 1.1 = 4620
    expect(content.items[0].totalGrossWeightKg).toBeGreaterThan(content.items[0].totalNetWeightKg);
    expect(content.totals.totalGrossWeightKg).toBe(4620);
  });

  it('includes orientation arrows in special markings', () => {
    const content = getPackingListContent(makeContext());
    expect(content.specialMarkings.some((m) => m.includes('ORIENTATION'))).toBe(true);
  });
});
