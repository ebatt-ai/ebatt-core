/**
 * Landed Cost Estimation Engine (EBATT-042 Sprint 3)
 *
 * Calculates total landed cost for international battery shipments.
 * Line items: goods value (supplied by the caller, or CIF less freight, fuel
 * surcharge and insurance), base freight, fuel surcharge, marine insurance,
 * import duty (on the destination's CIF or FOB valuation basis, see
 * valuation-basis.ts — EBATT-809), VAT/GST, terminal handling, customs
 * clearance, hazmat surcharge.
 *
 * Total = CIF value + import duty + VAT/GST + terminal handling + customs
 * clearance + hazmat surcharge; freight, fuel surcharge and insurance are
 * shown as the parts of CIF they are (#2376). When the caller supplies no
 * freight figure, the lines that depend on it are "not estimated" (amount
 * null) and the total is null — never a $0.00 that hides the gap.
 *
 * All amounts in USD. Rates are estimates — see disclaimer.
 */
import 'server-only';

import type { LandedCostBreakdown, LandedCostInput, LandedCostLineItem } from './types';
import {
  formatDutyRate,
  formatVatRate,
  getHsCode,
  getImportDutyRate,
  getVatGstRate,
  INDICATIVE_LABEL,
  resolveDestination,
} from './hs-codes';
import {
  getValuationBasis,
  VALUATION_BASIS_INDICATIVE_LABEL,
  type ValuationBasis,
} from './valuation-basis';

/** Fuel surcharge as fraction of base freight. */
const FUEL_SURCHARGE_RATE = 0.15;

/** Marine insurance as fraction of CIF value. */
const MARINE_INSURANCE_RATE = 0.0035;

/** Terminal handling charge at origin, per container (USD). */
const TERMINAL_HANDLING_ORIGIN_USD = 350;

/** Terminal handling charge at destination, per container (USD). */
const TERMINAL_HANDLING_DEST_USD = 450;

/** Customs clearance flat fee per shipment (USD). */
const CUSTOMS_CLEARANCE_USD = 150;

/** Hazmat surcharge per container for Class 9 lithium (USD). */
const HAZMAT_SURCHARGE_CLASS_9_USD = 200;

/** Hazmat surcharge per container for Class 8 corrosive (USD). */
const HAZMAT_SURCHARGE_CLASS_8_USD = 150;

const DISCLAIMER =
  'Estimates based on average industry rates as of 2026. Actual costs vary by carrier, port, and trade agreements. Consult your freight forwarder for binding quotes.';

/**
 * Round to 2 decimal places for currency display.
 */
function roundUsd(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** Floor for the derived goods value when CIF is smaller than its freight + insurance parts. */
const MIN_GOODS_VALUE_USD = 0;

/** Appended to a charge line whose value depends on freight that was not supplied. */
const NOT_ESTIMATED_NO_FREIGHT = ' — not estimated (no freight figure)';

/** Base Freight's description when the caller supplied no freight figure (never "$0.00"). */
const FREIGHT_NOT_ESTIMATED_DESCRIPTION =
  'Freight not estimated — supply a freight quote to complete the landed cost';

/** The line text for a destination whose rate we do not have (binding behaviour 3). */
function notAvailableDescription(country: string): string {
  return `Not available for ${country}. Consult a customs broker.`;
}

interface ValuationAnchor {
  goodsAmount: number;
  /** null when the goods anchor has no freight figure to derive CIF from. */
  cifAmount: number | null;
  /** null when freight is unknown. */
  insurance: number | null;
  goodsDescription: string;
}

/** The CIF and marine insurance a goods anchor implies. Both null when freight is unknown. */
function deriveCifFromGoods(
  goodsAmount: number,
  freight: number | null,
  fuel: number | null,
): { cifAmount: number | null; insurance: number | null } {
  if (freight == null || fuel == null) {
    return { cifAmount: null, insurance: null };
  }
  const insurance = roundUsd(
    ((goodsAmount + freight + fuel) * MARINE_INSURANCE_RATE) / (1 - MARINE_INSURANCE_RATE),
  );
  return { cifAmount: roundUsd(goodsAmount + freight + fuel + insurance), insurance };
}

/** The goods value a CIF anchor implies. Requires freight (a named error otherwise). */
function deriveGoodsFromCif(
  cifValueUsd: number,
  freight: number | null,
  fuel: number | null,
): ValuationAnchor {
  if (freight == null) {
    // Defensive: the gate never calls this without freight for a CIF anchor.
    throw new Error('a CIF anchor requires baseFreightUsd to derive the goods value');
  }
  const cifAmount = roundUsd(cifValueUsd);
  const insurance = roundUsd(cifAmount * MARINE_INSURANCE_RATE);
  const fuelSurcharge = fuel ?? roundUsd(freight * FUEL_SURCHARGE_RATE);
  return {
    goodsAmount: roundUsd(cifAmount - freight - fuelSurcharge - insurance),
    cifAmount,
    insurance,
    goodsDescription:
      'CIF value less base freight, fuel surcharge and marine insurance (the CIF is assumed to include the fuel surcharge)',
  };
}

function resolveValuationAnchor(
  input: LandedCostInput,
  freight: number | null,
  fuel: number | null,
): ValuationAnchor {
  if (input.goodsValueUsd != null) {
    // Goods-value anchor (an accepted reply): derive the CIF the parts add up to.
    const goodsAmount = roundUsd(input.goodsValueUsd);
    const { cifAmount, insurance } = deriveCifFromGoods(goodsAmount, freight, fuel);
    return {
      goodsAmount,
      cifAmount,
      insurance,
      goodsDescription:
        'Goods value as supplied; CIF = goods + base freight + fuel surcharge + marine insurance' +
        (cifAmount == null ? ' — freight, fuel surcharge and marine insurance not estimated' : ''),
    };
  }
  if (input.cifValueUsd != null) {
    // CIF anchor (#2376): the existing behaviour, with the assumption stated in the text.
    return deriveGoodsFromCif(input.cifValueUsd, freight, fuel);
  }
  throw new Error('calculateLandedCost requires cifValueUsd or goodsValueUsd');
}

/**
 * Calculate the full landed cost breakdown for a battery shipment.
 *
 * The caller supplies exactly one valuation anchor: a CIF figure, or the goods value (from an
 * accepted quote reply, with an optional provenance note). The engine derives the other.
 * Freight is optional: without it the lines that depend on it are not estimated.
 *
 * @param input - Optional freight, one valuation anchor, countries, chemistry, container count, hazmat class
 * @returns Itemized cost breakdown with total (null when a line is not estimated)
 */
export function calculateLandedCost(input: LandedCostInput): LandedCostBreakdown {
  const {
    baseFreightUsd,
    goodsValueNote,
    destinationCountry,
    chemistry,
    containerCount,
    hazmatClass,
  } = input;

  const freight = baseFreightUsd != null ? roundUsd(baseFreightUsd) : null;
  const fuelSurcharge = freight != null ? roundUsd(freight * FUEL_SURCHARGE_RATE) : null;

  const anchor = resolveValuationAnchor(input, freight, fuelSurcharge);
  let goodsAmount = anchor.goodsAmount;
  let goodsDescription = anchor.goodsDescription;
  const { cifAmount, insurance } = anchor;

  if (goodsAmount < MIN_GOODS_VALUE_USD) {
    goodsAmount = MIN_GOODS_VALUE_USD;
    goodsDescription =
      'Set to $0: the CIF value entered is less than base freight + fuel surcharge + marine insurance. Check the CIF figure.';
  }

  // Amendment 1: a direct caller's provenance note is appended to the Goods Value line only.
  if (typeof goodsValueNote === 'string' && goodsValueNote.length > 0) {
    goodsDescription = `${goodsDescription}; ${goodsValueNote}`;
  }

  const lineItems: LandedCostLineItem[] = [
    { component: 'Goods Value', amount: goodsAmount, description: goodsDescription },
    {
      component: 'Base Freight',
      amount: freight,
      description:
        freight == null
          ? FREIGHT_NOT_ESTIMATED_DESCRIPTION
          : 'Ocean/air freight cost (part of CIF value)',
    },
    {
      component: 'Fuel Surcharge',
      amount: fuelSurcharge,
      description: `${FUEL_SURCHARGE_RATE * 100}% of base freight (industry average BAF; assumed outside the base freight and inside the CIF value)${
        fuelSurcharge == null ? NOT_ESTIMATED_NO_FREIGHT : ''
      }`,
    },
    {
      component: 'Marine Insurance',
      amount: insurance,
      description: `Estimated at ${MARINE_INSURANCE_RATE * 100}% of CIF value (part of CIF value)${
        insurance == null ? NOT_ESTIMATED_NO_FREIGHT : ''
      }`,
    },
  ];

  // 4. Import duty — the destination's valuation basis decides the base (K2.2).
  const hsCode = getHsCode(chemistry);
  const destination = resolveDestination(destinationCountry);
  const dutyRate = getImportDutyRate(hsCode, destinationCountry); // number | null
  // The valuation basis is a property of the destination's tariff, so GB uses UK's
  // and a member state uses EU's — not the raw code, which has no basis row.
  const valuation = getValuationBasis(destination.duty ?? undefined);
  const dutyBasis: ValuationBasis = valuation?.basis ?? 'CIF';
  // A genuine 0% rate is provably 0 for any base; a missing rate is null, never 0.
  const dutyBaseAmount = dutyBasis === 'FOB' ? goodsAmount : cifAmount;
  const dutyAmount =
    dutyRate === null
      ? null
      : dutyRate === 0
        ? 0
        : dutyBaseAmount != null
          ? roundUsd(dutyBaseAmount * (dutyRate / 100))
          : null;
  const basisLabel =
    valuation !== null && !valuation.sourced ? VALUATION_BASIS_INDICATIVE_LABEL : '';
  const dutyDescription =
    dutyRate === null
      ? notAvailableDescription(destinationCountry)
      : `${formatDutyRate(dutyRate, destinationCountry)} on ${dutyBasis} value (HS ${hsCode}, ${destinationCountry})${basisLabel}${
          dutyAmount == null ? NOT_ESTIMATED_NO_FREIGHT : ''
        }`;
  lineItems.push({
    component: 'Import Duty',
    amount: dutyAmount,
    description: dutyDescription,
  });

  // 5. VAT/GST — charged on CIF + duty; the rate carries the indicative label unless cited (K2.4).
  const taxRate = getVatGstRate(destinationCountry); // number | null
  const taxAmount =
    taxRate === null || dutyAmount === null
      ? null
      : taxRate === 0
        ? 0
        : cifAmount != null
          ? roundUsd((cifAmount + dutyAmount) * (taxRate / 100))
          : null;
  const taxDescription =
    taxRate === null
      ? notAvailableDescription(destinationCountry)
      : `${formatVatRate(taxRate, destinationCountry)} on CIF + duty (${destinationCountry})${
          taxAmount == null
            ? dutyRate === null
              ? ' — duty not available'
              : NOT_ESTIMATED_NO_FREIGHT
            : ''
        }`;
  lineItems.push({
    component: 'VAT/GST',
    amount: taxAmount,
    description: taxDescription,
  });

  // 6. Terminal handling
  const terminalHandling =
    containerCount * (TERMINAL_HANDLING_ORIGIN_USD + TERMINAL_HANDLING_DEST_USD);
  lineItems.push({
    component: 'Terminal Handling',
    amount: roundUsd(terminalHandling),
    description: `$${TERMINAL_HANDLING_ORIGIN_USD}/container origin + $${TERMINAL_HANDLING_DEST_USD}/container destination × ${containerCount}`,
  });

  // 7. Customs clearance — a flat, uncited estimate for every destination (K2.4).
  lineItems.push({
    component: 'Customs Clearance',
    amount: roundUsd(CUSTOMS_CLEARANCE_USD),
    description: `Flat fee per shipment${INDICATIVE_LABEL}`,
  });

  // 8. Hazmat surcharge
  const hazmatPerContainer =
    hazmatClass === '9' ? HAZMAT_SURCHARGE_CLASS_9_USD : HAZMAT_SURCHARGE_CLASS_8_USD;
  const hazmatTotal = containerCount * hazmatPerContainer;
  lineItems.push({
    component: 'Hazmat Surcharge',
    amount: roundUsd(hazmatTotal),
    description: `Class ${hazmatClass} — $${hazmatPerContainer}/container × ${containerCount}`,
  });

  const notEstimated = lineItems.filter((li) => li.amount == null).map((li) => li.component);
  const estimateComplete = notEstimated.length === 0;
  const estimatedSubtotalUsd = roundUsd(
    lineItems.reduce((sum, item) => sum + (item.amount ?? 0), 0)
  );
  const totalLandedCostUsd = estimateComplete ? estimatedSubtotalUsd : null;

  return {
    lineItems,
    totalLandedCostUsd,
    estimatedSubtotalUsd,
    estimateComplete,
    notEstimated,
    currency: 'USD',
    hsCode,
    // Requirement 3 allows these to stay numeric: an unavailable rate records 0 here and
    // every display surface decides "not available" from the resolved country
    // (hs-codes.formatDutyRate / formatVatRate), never from this number.
    dutyRatePercent: dutyRate ?? 0,
    taxRatePercent: taxRate ?? 0,
    disclaimer: DISCLAIMER,
  };
}
