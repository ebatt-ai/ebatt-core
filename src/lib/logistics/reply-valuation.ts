/**
 * Map a quote reply's price and Incoterm to a landed-cost valuation anchor (EBATT-809, K2.2).
 *
 * The engine models two price compositions: goods-only (EXW/FCA/FAS/FOB) and CIF-inclusive
 * (CIF/CIP). A price on any other term mixes freight, insurance or duty with the goods and is
 * refused with a reason, never split by estimate. A NULL term is the OD-6 legacy row: treated as
 * FOB for the arithmetic and reported as assumed. A price in any of the six quote currencies
 * converts at the dated ECB table (EBATT-810, K2.3) and carries the rate's date; a currency
 * outside the six is refused.
 */
import { ASSUMED_INCOTERM_LABEL, isIncoterm, type Incoterm } from '@/lib/quotes/incoterms';
import {
  conversionNote,
  convertQuoteAmount,
  isQuoteCurrency,
  type FxConversion,
} from './fx-rates';

const GOODS_ONLY_TERMS = new Set<string>(['EXW', 'FCA', 'FAS', 'FOB']);
const CIF_INCLUSIVE_TERMS = new Set<string>(['CIF', 'CIP']);

export interface ReplyPricing {
  unitPriceAmount: number;
  unitPriceCurrency: string;
  quantityOffered: number;
  /** NULL on a reply written before migration 0108 (OD-6). */
  incoterm: string | null;
}

export type ReplyValuation =
  | {
      ok: true;
      goodsValueUsd?: number;
      cifValueUsd?: number;
      incoterm: Incoterm | null;
      incotermLabel: string;
      assumedIncoterm: boolean;
      /**
       * Provenance note for the Goods Value line (amendment 1). A goods anchor always carries
       * one; a USD CIF anchor carries none. For a non-USD price it also carries the FX
       * provenance, and on a CIF anchor that note alone is set, labelled 'CIF value …'.
       */
      goodsValueNote?: string;
      /** Present when the reply's currency is not USD. */
      fxConversion?: FxConversion;
    }
  | { ok: false; reason: string };

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

export function deriveReplyValuation(reply: ReplyPricing): ReplyValuation {
  const currency = reply.unitPriceCurrency;
  if (!isQuoteCurrency(currency)) {
    return {
      ok: false,
      reason: `the reply is priced in ${currency}; only the six ECB quote currencies (USD, EUR, GBP, CNY, AUD, NZD) can be converted`,
    };
  }
  const quotedTotal = roundMoney(reply.unitPriceAmount * reply.quantityOffered);
  if (!Number.isFinite(quotedTotal) || quotedTotal <= 0) {
    return { ok: false, reason: 'the reply price and quantity do not give a positive total' };
  }
  const conversion = convertQuoteAmount(quotedTotal, currency);
  const converted = conversion.currency !== 'USD';
  const fxNote = converted ? conversionNote(conversion, 'goods value') : undefined;
  // `usdPerUnit`/`usdAmount` are already rounded by convertQuoteAmount; do not round again.
  const usdTotal = conversion.usdAmount;
  const joinNote = (...parts: (string | undefined)[]): string | undefined =>
    parts.filter((part): part is string => Boolean(part)).join('; ') || undefined;

  if (reply.incoterm === null) {
    return {
      ok: true,
      goodsValueUsd: usdTotal,
      incoterm: null,
      incotermLabel: ASSUMED_INCOTERM_LABEL,
      assumedIncoterm: true,
      goodsValueNote: joinNote('priced FOB (assumed): the reply stated no Incoterm', fxNote),
      ...(converted ? { fxConversion: conversion } : {}),
    };
  }
  if (!isIncoterm(reply.incoterm)) {
    return { ok: false, reason: `unrecognised Incoterm ${reply.incoterm}` };
  }
  if (GOODS_ONLY_TERMS.has(reply.incoterm)) {
    return {
      ok: true,
      goodsValueUsd: usdTotal,
      incoterm: reply.incoterm,
      incotermLabel: reply.incoterm,
      assumedIncoterm: false,
      goodsValueNote: joinNote(`priced ${reply.incoterm}`, fxNote),
      ...(converted ? { fxConversion: conversion } : {}),
    };
  }
  if (CIF_INCLUSIVE_TERMS.has(reply.incoterm)) {
    return {
      ok: true,
      cifValueUsd: usdTotal,
      incoterm: reply.incoterm,
      incotermLabel: reply.incoterm,
      assumedIncoterm: false,
      ...(converted ? { goodsValueNote: conversionNote(conversion, 'CIF value') } : {}),
      ...(converted ? { fxConversion: conversion } : {}),
    };
  }
  return {
    ok: false,
    reason: `a ${reply.incoterm} price mixes goods with freight, insurance or duty; the engine cannot separate them without the seller's breakdown — supply the goods value and base freight instead`,
  };
}
