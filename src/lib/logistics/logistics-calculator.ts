/**
 * Logistics Calculator Orchestrator (EBATT-042 Sprint 3 Phase 2)
 *
 * Chains all 3 logistics engines:
 *   1. classifyHazmat → HazmatResult
 *   2. calculateContainerLoad → ContainerLoadResult
 *   3. calculateLandedCost → LandedCostBreakdown (conditional)
 *
 * Landed cost is computed when originCountry, destinationCountry and exactly one valuation anchor
 * are present: cifValueUsd (a caller-stated CIF, which also requires baseFreightUsd), goodsValueUsd
 * (from an accepted quote reply), or goodsValueAmount in a quote currency (converted at the dated
 * ECB rate, EBATT-810). A goods anchor may omit freight: the lines that depend on it are then
 * reported as not estimated and the total is null, never zero (EBATT-814).
 */
import 'server-only';

import type { LogisticsCalculateInput } from './schemas';
import type { LogisticsResult } from './types';
import { classifyHazmat } from './hazmat-classifier';
import { calculateContainerLoad } from './containerizer';
import { calculateLandedCost } from './landed-cost';
import {
  conversionNote,
  convertQuoteAmount,
  isQuoteCurrency,
  type FxConversion,
  type QuoteCurrency,
} from './fx-rates';

export interface LogisticsResultWithConversion extends LogisticsResult {
  /** Present only when the goods value was supplied in a non-USD quote currency. */
  fxConversion?: FxConversion;
}

export interface LandedCostOptions {
  /**
   * Engine-only provenance note appended to the Goods Value line (e.g.
   * 'priced FOB; goods value converted from NZD …'). The route schema never
   * carries it: a caller cannot inject a claim into a rendered line.
   */
  goodsValueNote?: string;
}

/**
 * Determine whether the landed-cost parameters and one valuation anchor are present.
 */
function hasLandedCostParams(
  input: LogisticsCalculateInput
): input is LogisticsCalculateInput & {
  originCountry: string;
  destinationCountry: string;
  cifValueUsd?: number;
  goodsValueUsd?: number;
  goodsValueAmount?: number;
  goodsValueCurrency?: QuoteCurrency;
} {
  if (input.originCountry == null || input.destinationCountry == null) return false;
  // A goods anchor (an accepted reply) stands alone: freight is optional and,
  // when absent, reported as not estimated. A CIF anchor still needs a freight
  // figure, because its goods line is derived by subtracting freight.
  return (
    input.goodsValueUsd != null ||
    input.goodsValueAmount != null ||
    (input.cifValueUsd != null && input.baseFreightUsd != null)
  );
}

interface ResolvedGoodsAnchor {
  goodsValueUsd?: number;
  goodsValueNote?: string;
  fxConversion?: FxConversion;
}

/**
 * The goods-value anchor in USD. An amount in a quote currency is converted at the dated ECB rate;
 * a USD amount passes through unchanged, so an existing caller's result is unchanged. The caller's
 * engine-only note (`extraNote`) is preserved on every path, ahead of any FX provenance.
 */
function resolveGoodsAnchor(
  input: LogisticsCalculateInput,
  extraNote: string | undefined,
): ResolvedGoodsAnchor {
  const join = (...parts: (string | undefined)[]): string | undefined =>
    parts.filter((p): p is string => Boolean(p)).join('; ') || undefined;

  if (input.goodsValueAmount == null) {
    // A USD goods anchor passes through; only the caller's note is added.
    return { goodsValueUsd: input.goodsValueUsd, goodsValueNote: extraNote };
  }
  const currency = input.goodsValueCurrency;
  if (currency == null) {
    // The route schema rejects this; a direct engine caller gets a named error, never a silent USD.
    throw new Error('goodsValueAmount requires goodsValueCurrency');
  }
  if (!isQuoteCurrency(currency)) {
    // A JS/direct caller can bypass Zod. Without this, an unknown key yields
    // undefined × amount = NaN and the engine returns a NaN Goods Value instead of refusing.
    throw new Error(`goodsValueAmount has an unrecognised currency ${String(currency)}`);
  }
  const conversion = convertQuoteAmount(input.goodsValueAmount, currency);
  const fxNote =
    conversion.currency === 'USD' ? undefined : conversionNote(conversion, 'goods value');
  if (conversion.currency === 'USD') {
    return { goodsValueUsd: conversion.usdAmount, goodsValueNote: join(extraNote) };
  }
  return {
    goodsValueUsd: conversion.usdAmount,
    goodsValueNote: join(extraNote, fxNote),
    fxConversion: conversion,
  };
}

/**
 * Run the full logistics calculation pipeline.
 *
 * @param input - Validated logistics input (battery specs + optional cost params)
 * @param options - Engine-only provenance threaded onto the Goods Value line
 * @returns Combined result from hazmat, containerization, and optional landed cost
 */
export function calculateLogistics(
  input: LogisticsCalculateInput,
  options?: LandedCostOptions,
): LogisticsResultWithConversion {
  // 1. Hazmat classification
  const hazmat = classifyHazmat({
    chemistry: input.chemistry,
    packingType: input.packingType,
    wattHours: input.wattHours,
  });

  // 2. Containerization
  const containerization = calculateContainerLoad(
    {
      batteryDimensions: input.batteryDimensions,
      batteryWeightKg: input.batteryWeightKg,
      quantity: input.quantity,
      containerType: input.containerType,
      palletType: input.palletType,
    },
    input.chemistry
  );

  // 3. Landed cost (conditional — only when all cost params and one anchor are provided)
  if (!hasLandedCostParams(input)) {
    return { hazmat, containerization };
  }

  const anchor = resolveGoodsAnchor(input, options?.goodsValueNote);

  const landedCost = calculateLandedCost({
    baseFreightUsd: input.baseFreightUsd,
    cifValueUsd: input.cifValueUsd,
    goodsValueUsd: anchor.goodsValueUsd,
    goodsValueNote: anchor.goodsValueNote,
    originCountry: input.originCountry,
    destinationCountry: input.destinationCountry,
    chemistry: input.chemistry,
    containerCount: containerization.containersRequired,
    hazmatClass: hazmat.hazardClass,
  });

  return {
    hazmat,
    containerization,
    landedCost,
    ...(anchor.fxConversion ? { fxConversion: anchor.fxConversion } : {}),
  };
}
