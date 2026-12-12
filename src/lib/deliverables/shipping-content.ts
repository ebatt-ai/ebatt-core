/**
 * Shipping document content generators (EBATT-054 Sprint 2).
 * Builds context from EBATT-042 logistics data and EBATT-040 quote data,
 * then generates content for DG Declaration, Commercial Invoice, Packing List.
 * SDS content is in sds-content.ts (extracted for quality gate compliance).
 */

import type { HazmatClassification, ContainerLoadResult, LandedCostBreakdown } from '@/lib/logistics/types';
import { mapChemistry } from './chemistry-helpers';

// Re-export SDS content for backward compatibility
export { getSDSContent } from './sds-content';
export type { SDSSection, SDSContent } from './sds-content';

/** Map chemistry to display name. */
function chemistryDisplayName(mapped: string): string {
  switch (mapped) {
    case 'vrla': return 'VRLA (Valve-Regulated Lead-Acid)';
    case 'vla': return 'VLA (Vented Lead-Acid / Flooded)';
    case 'lithium': return 'LiFePO4 (Lithium Iron Phosphate)';
    case 'nicad': return 'NiCd (Nickel-Cadmium)';
    default: return 'VRLA (Valve-Regulated Lead-Acid)';
  }
}

/** Derive HS code from chemistry (WCO HS 2022 heading 8507). */
function deriveHsCode(mapped: string): string {
  switch (mapped) {
    case 'lithium': return '8507.60';
    case 'nicad': return '8507.30';
    default: return '8507.20'; // VRLA, VLA — stationary lead-acid: HS 8507.20 "other lead-acid accumulators" (WCO HS 2022)
  }
}

/** Check if chemistry is lithium-based. */
function isLithium(mapped: string): boolean {
  return mapped === 'lithium';
}

// ---------------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------------

export interface ShippingDocumentContext {
  batteryModel: string;
  chemistry: string;
  chemistryName: string;
  quantity: number;
  weightKg: number;
  totalWeightKg: number;
  dimensions?: { lengthMm: number; widthMm: number; heightMm: number };
  hazmat: {
    unNumber: string;
    properShippingName: string;
    hazardClass: string;
    packingGroup: string | null;
    requiredLabels: string[];
    requiredDocuments: string[];
    specialProvisions: string[];
  };
  containerization: {
    containerType: string;
    containersRequired: number;
    batteriesPerPallet: number;
    palletsRequired: number;
    totalBatteriesLoaded: number;
    volumeUtilizationPercent: number;
    weightUtilizationPercent: number;
  };
  quote?: {
    manufacturerName: string;
    manufacturerCountry: string;
    unitPrice: number;
    currency: string;
    totalPrice: number | null;
    shippingMethod: string | null;
    shippingCost: number | null;
    paymentTerms: string | null;
    leadTimeDays: number;
  };
  deliveryCountry?: string;
  deliveryCity?: string;
  hsCode: string;
}

export interface DGDeclarationContent {
  shipper: { name: string; address: string; contact: string };
  consignee: { name: string; address: string; contact: string };
  transportDocNumber: string;
  goods: {
    unNumber: string;
    properShippingName: string;
    classOrDivision: string;
    packingGroup: string | null;
    numberOfPackages: number;
    netQuantityPerPackage: string;
    totalGrossWeight: string;
  };
  additionalInfo: string[];
  lithiumBatteryNote: string | null;
  declarationText: string;
}

export interface CommercialInvoiceContent {
  seller: { name: string; address: string; taxId: string };
  buyer: { name: string; address: string };
  invoiceNumber: string;
  date: string;
  poReference: string;
  items: {
    description: string;
    hsCode: string;
    quantity: number;
    unitPrice: string;
    totalValue: string;
    currency: string;
    countryOfOrigin: string;
  }[];
  shippingTerms: string;
  subtotal: string;
  totalInvoiceValue: string;
  declarationText: string;
}

export interface PackingListContent {
  shipmentReference: string;
  items: {
    description: string;
    quantity: number;
    individualWeightKg: number;
    individualDimensions: string;
    numberOfPackages: number;
    packageType: string;
    totalGrossWeightKg: number;
    totalNetWeightKg: number;
  }[];
  totals: {
    totalPackages: number;
    totalGrossWeightKg: number;
    totalVolumeM3: number;
  };
  containerInfo: {
    containerType: string;
    containerQuantity: number;
    weightPerContainer: string;
    volumeUtilization: string;
  } | null;
  specialMarkings: string[];
  hazmatLabels: string[];
}

// ---------------------------------------------------------------------------
// Context Builder
// ---------------------------------------------------------------------------

/** Build a ShippingDocumentContext from workflow + logistics + quote data. */
export function buildShippingContext(data: {
  requirements: Record<string, unknown> | null;
  sizingResult: Record<string, unknown> | null;
  logisticsResult: {
    hazmat: HazmatClassification;
    containerization: ContainerLoadResult;
    landedCost?: LandedCostBreakdown;
  };
  quoteResponse?: {
    manufacturerName?: string;
    manufacturerCountry?: string;
    unitPriceAmount?: number;
    unitPriceCurrency?: string;
    totalPriceAmount?: number;
    shippingMethod?: string;
    shippingCostAmount?: number;
    paymentTerms?: string;
    leadTimeDays?: number;
  } | null;
  deliveryCountry?: string;
  deliveryCity?: string;
}): ShippingDocumentContext {
  const req = data.requirements ?? {};
  const sizing = data.sizingResult ?? {};
  const chemStr = String(req.chemistry ?? 'vrla');
  const mapped = mapChemistry(chemStr);

  const weightKg = Number(req.batteryWeightKg ?? req.weightKg ?? sizing.batteryWeightKg ?? 50);
  const quantity = Number(sizing.cellsInSeries ?? req.quantity ?? data.logisticsResult.containerization.totalBatteriesLoaded ?? 1);
  const totalWeightKg = weightKg * quantity;

  let dimensions: ShippingDocumentContext['dimensions'];
  const dims = req.batteryDimensions ?? req.dimensions;
  if (dims && typeof dims === 'object') {
    const d = dims as Record<string, unknown>;
    dimensions = {
      lengthMm: Number(d.lengthMm ?? d.length ?? 0),
      widthMm: Number(d.widthMm ?? d.width ?? 0),
      heightMm: Number(d.heightMm ?? d.height ?? 0),
    };
  }

  const hazmat = data.logisticsResult.hazmat;
  const containerization = data.logisticsResult.containerization;

  let quote: ShippingDocumentContext['quote'];
  if (data.quoteResponse) {
    const q = data.quoteResponse;
    quote = {
      manufacturerName: q.manufacturerName ?? '[Manufacturer]',
      manufacturerCountry: q.manufacturerCountry ?? '[Country]',
      unitPrice: q.unitPriceAmount ?? 0,
      currency: q.unitPriceCurrency ?? 'USD',
      totalPrice: q.totalPriceAmount ?? null,
      shippingMethod: q.shippingMethod ?? null,
      shippingCost: q.shippingCostAmount ?? null,
      paymentTerms: q.paymentTerms ?? null,
      leadTimeDays: q.leadTimeDays ?? 0,
    };
  }

  return {
    batteryModel: String(req.batteryModel ?? req.selectedBatteryModel ?? 'Battery'),
    chemistry: mapped,
    chemistryName: chemistryDisplayName(mapped),
    quantity,
    weightKg,
    totalWeightKg,
    dimensions,
    hazmat: {
      unNumber: hazmat.unNumber,
      properShippingName: hazmat.properShippingName,
      hazardClass: hazmat.hazardClass,
      packingGroup: hazmat.packingGroup,
      requiredLabels: hazmat.requiredLabels,
      requiredDocuments: hazmat.requiredDocuments,
      specialProvisions: hazmat.specialProvisions,
    },
    containerization: {
      containerType: containerization.containerType,
      containersRequired: containerization.containersRequired,
      batteriesPerPallet: containerization.batteriesPerPallet,
      palletsRequired: containerization.palletsRequired,
      totalBatteriesLoaded: containerization.totalBatteriesLoaded,
      volumeUtilizationPercent: containerization.volumeUtilizationPercent,
      weightUtilizationPercent: containerization.weightUtilizationPercent,
    },
    quote,
    deliveryCountry: data.deliveryCountry,
    deliveryCity: data.deliveryCity,
    hsCode: deriveHsCode(mapped),
  };
}

// ---------------------------------------------------------------------------
// DG Declaration Content
// ---------------------------------------------------------------------------

/** Generate Dangerous Goods Declaration content. */
export function getDGDeclarationContent(ctx: ShippingDocumentContext): DGDeclarationContent {
  const shipperName = ctx.quote?.manufacturerName ?? '[Shipper name — to be completed]';
  const shipperCountry = ctx.quote?.manufacturerCountry ?? '[Country]';

  const consigneeLocation = [ctx.deliveryCity, ctx.deliveryCountry].filter(Boolean).join(', ') || '[Consignee location — to be completed]';

  const additionalInfo: string[] = [
    'Emergency contact: [To be completed by shipper]',
    `Battery chemistry: ${ctx.chemistryName}`,
  ];

  if (ctx.hazmat.specialProvisions.length > 0) {
    additionalInfo.push(`Special provisions: ${ctx.hazmat.specialProvisions.join(', ')}`);
  }

  let lithiumBatteryNote: string | null = null;
  if (isLithium(ctx.chemistry)) {
    lithiumBatteryNote = 'Lithium batteries have been tested in accordance with UN Manual of Tests and Criteria, Part III, Sub-section 38.3. UN 38.3 Test Summary document available from manufacturer upon request.';
  }

  return {
    shipper: {
      name: shipperName,
      address: `[Address — to be completed by shipper], ${shipperCountry}`,
      contact: '[Tel/Email — to be completed by shipper]',
    },
    consignee: {
      name: '[Consignee name — to be completed]',
      address: consigneeLocation,
      contact: '[Tel/Email — to be completed]',
    },
    transportDocNumber: `DG-${Date.now().toString(36).toUpperCase()}`,
    goods: {
      unNumber: ctx.hazmat.unNumber,
      properShippingName: ctx.hazmat.properShippingName,
      classOrDivision: ctx.hazmat.hazardClass,
      packingGroup: ctx.hazmat.packingGroup,
      numberOfPackages: ctx.containerization.palletsRequired || 1,
      netQuantityPerPackage: `${ctx.containerization.batteriesPerPallet} batteries × ${ctx.weightKg} kg`,
      totalGrossWeight: `${ctx.totalWeightKg.toFixed(1)} kg`,
    },
    additionalInfo,
    lithiumBatteryNote,
    declarationText: 'I hereby declare that the contents of this consignment are fully and accurately described above by the proper shipping name, and are classified, packaged, marked and labelled/placarded, and are in all respects in proper condition for transport according to applicable international and national governmental regulations.',
  };
}

// ---------------------------------------------------------------------------
// Commercial Invoice Content
// ---------------------------------------------------------------------------

/** Generate Commercial Invoice content. */
export function getCommercialInvoiceContent(ctx: ShippingDocumentContext): CommercialInvoiceContent {
  const hasQuote = !!ctx.quote;
  const sellerName = ctx.quote?.manufacturerName ?? '[Seller name — to be completed]';
  const sellerCountry = ctx.quote?.manufacturerCountry ?? '[Country]';
  const currency = ctx.quote?.currency ?? 'USD';
  const unitPrice = hasQuote ? ctx.quote!.unitPrice : 0;
  const totalValue = hasQuote ? (ctx.quote!.totalPrice ?? unitPrice * ctx.quantity) : 0;

  const consigneeLocation = [ctx.deliveryCity, ctx.deliveryCountry].filter(Boolean).join(', ') || '[Consignee address — to be completed]';

  return {
    seller: {
      name: sellerName,
      address: `[Address — to be completed], ${sellerCountry}`,
      taxId: '[Tax ID / VAT Number — to be completed]',
    },
    buyer: {
      name: '[Buyer name — to be completed]',
      address: consigneeLocation,
    },
    invoiceNumber: `INV-${Date.now().toString(36).toUpperCase()}`,
    date: new Date().toISOString().split('T')[0],
    poReference: '[PO Number — to be completed]',
    items: [
      {
        description: `${ctx.batteryModel} — ${ctx.chemistryName}`,
        hsCode: ctx.hsCode,
        quantity: ctx.quantity,
        unitPrice: hasQuote ? `${currency} ${unitPrice.toFixed(2)}` : 'TBD',
        totalValue: hasQuote ? `${currency} ${totalValue.toFixed(2)}` : 'TBD',
        currency,
        countryOfOrigin: sellerCountry,
      },
    ],
    shippingTerms: ctx.quote?.shippingMethod
      ? `Shipping: ${ctx.quote.shippingMethod} — Incoterms: EXW (verify with supplier)`
      : 'Incoterms: EXW (verify with supplier)',
    subtotal: hasQuote ? `${currency} ${totalValue.toFixed(2)}` : 'TBD',
    totalInvoiceValue: hasQuote ? `${currency} ${totalValue.toFixed(2)}` : 'TBD',
    declarationText: 'We declare that the information on this invoice is true and correct and that the contents and value of this shipment are as stated above.',
  };
}

// ---------------------------------------------------------------------------
// Packing List Content
// ---------------------------------------------------------------------------

/** Generate Packing List content. */
export function getPackingListContent(ctx: ShippingDocumentContext): PackingListContent {
  const dimStr = ctx.dimensions
    ? `${ctx.dimensions.lengthMm} × ${ctx.dimensions.widthMm} × ${ctx.dimensions.heightMm} mm`
    : '[Dimensions — to be completed]';

  // Estimate packing overhead: ~10% added weight for palletization
  const packingOverheadFactor = 1.1;
  const grossWeight = ctx.totalWeightKg * packingOverheadFactor;

  // Estimate volume from battery dimensions if available
  let totalVolumeM3 = 0;
  if (ctx.dimensions) {
    const singleVolumeM3 = (ctx.dimensions.lengthMm * ctx.dimensions.widthMm * ctx.dimensions.heightMm) / 1e9;
    totalVolumeM3 = singleVolumeM3 * ctx.quantity * 1.3; // 30% overhead for palletization
  }

  const specialMarkings = getSpecialMarkings(ctx);
  const hazmatLabels = [...ctx.hazmat.requiredLabels];

  let containerInfo: PackingListContent['containerInfo'] = null;
  if (ctx.containerization.containersRequired > 0) {
    const weightPerContainer = ctx.totalWeightKg / ctx.containerization.containersRequired;
    containerInfo = {
      containerType: ctx.containerization.containerType,
      containerQuantity: ctx.containerization.containersRequired,
      weightPerContainer: `${weightPerContainer.toFixed(1)} kg (batteries only)`,
      volumeUtilization: `${ctx.containerization.volumeUtilizationPercent.toFixed(1)}%`,
    };
  }

  return {
    shipmentReference: `PL-${Date.now().toString(36).toUpperCase()}`,
    items: [
      {
        description: `${ctx.batteryModel} — ${ctx.chemistryName}`,
        quantity: ctx.quantity,
        individualWeightKg: ctx.weightKg,
        individualDimensions: dimStr,
        numberOfPackages: ctx.containerization.palletsRequired || 1,
        packageType: 'Pallet',
        totalGrossWeightKg: Math.round(grossWeight * 10) / 10,
        totalNetWeightKg: ctx.totalWeightKg,
      },
    ],
    totals: {
      totalPackages: ctx.containerization.palletsRequired || 1,
      totalGrossWeightKg: Math.round(grossWeight * 10) / 10,
      totalVolumeM3: Math.round(totalVolumeM3 * 100) / 100,
    },
    containerInfo,
    specialMarkings,
    hazmatLabels,
  };
}

function getSpecialMarkings(ctx: ShippingDocumentContext): string[] {
  const markings: string[] = [
    `UN ${ctx.hazmat.unNumber}`,
    'THIS WAY UP / ORIENTATION ARROWS',
    'HANDLE WITH CARE',
  ];

  if (ctx.hazmat.hazardClass === '8') {
    markings.push('CORROSIVE — Class 8 diamond label');
  } else if (ctx.hazmat.hazardClass === '9') {
    markings.push('MISCELLANEOUS DANGEROUS GOODS — Class 9 diamond label');
  }

  if (isLithium(ctx.chemistry)) {
    markings.push('LITHIUM BATTERY HANDLING LABEL (per IATA/IMDG)');
    markings.push('CAUTION: LITHIUM BATTERIES — DO NOT LOAD OR TRANSPORT IF DAMAGED');
  }

  return markings;
}
