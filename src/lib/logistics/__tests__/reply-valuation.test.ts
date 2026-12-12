/**
 * EBATT-809 — the pure reply → landed-cost valuation mapper (K2.2) and its engine hand-off.
 *
 * The mapper itself is not `server-only`; case 9 calls the engine, so the guard is mocked here.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { deriveReplyValuation, type ReplyPricing } from '@/lib/logistics/reply-valuation';
import { calculateLandedCost } from '@/lib/logistics/landed-cost';
import { conversionNote, convertQuoteAmount } from '@/lib/logistics/fx-rates';

const FOB_REPLY: ReplyPricing = {
  unitPriceAmount: 904.5,
  unitPriceCurrency: 'USD',
  quantityOffered: 100,
  incoterm: 'FOB',
};

/** The ok result, or a thrown error naming the refusal — keeps each case's assertions typed. */
function okResult(reply: ReplyPricing) {
  const result = deriveReplyValuation(reply);
  if (!result.ok) throw new Error(`expected an anchor, got refusal: ${result.reason}`);
  return result;
}

/** The refusal reason, or a thrown error when an anchor was returned. */
function refusal(reply: ReplyPricing): string {
  const result = deriveReplyValuation(reply);
  if (result.ok) throw new Error('expected a refusal, got an anchor');
  return result.reason;
}

describe('deriveReplyValuation — goods-only terms (EBATT-809 Sprint 2 case 1)', () => {
  it('should anchor a FOB reply on the goods value with its provenance note', () => {
    const result = okResult(FOB_REPLY);
    expect(result.goodsValueUsd).toBe(90450);
    expect(result.cifValueUsd).toBeUndefined();
    expect(result.incoterm).toBe('FOB');
    expect(result.incotermLabel).toBe('FOB');
    expect(result.assumedIncoterm).toBe(false);
    expect(result.goodsValueNote).toBe('priced FOB');
  });

  it('should treat EXW, FCA and FAS as goods-only anchors (case 3)', () => {
    for (const incoterm of ['EXW', 'FCA', 'FAS'] as const) {
      const result = okResult({ ...FOB_REPLY, incoterm });
      expect(result.goodsValueUsd, incoterm).toBe(90450);
      expect(result.cifValueUsd, incoterm).toBeUndefined();
      expect(result.goodsValueNote, incoterm).toBe(`priced ${incoterm}`);
    }
  });
});

describe('deriveReplyValuation — CIF-inclusive terms (EBATT-809 Sprint 2 case 2)', () => {
  it('should anchor a CIF reply on the CIF value, not the goods value', () => {
    const result = okResult({ ...FOB_REPLY, incoterm: 'CIF' });
    expect(result.cifValueUsd).toBe(90450);
    expect(result.goodsValueUsd).toBeUndefined();
    expect(result.incotermLabel).toBe('CIF');
    expect(result.goodsValueNote).toBeUndefined();
  });

  it('should treat CIP as a CIF anchor (case 3)', () => {
    const result = okResult({ ...FOB_REPLY, incoterm: 'CIP' });
    expect(result.cifValueUsd).toBe(90450);
    expect(result.goodsValueUsd).toBeUndefined();
  });
});

describe('deriveReplyValuation — refusals (EBATT-809 Sprint 2 cases 4–7)', () => {
  it('should refuse the terms that mix goods with freight, insurance or duty', () => {
    for (const incoterm of ['CFR', 'CPT', 'DAP', 'DPU', 'DDP'] as const) {
      const reason = refusal({ ...FOB_REPLY, incoterm });
      expect(reason, incoterm).toContain(incoterm);
      expect(reason, incoterm).toContain('cannot separate them');
    }
  });

  it('should treat a NULL term as the OD-6 assumed FOB anchor (case 5)', () => {
    const result = okResult({ ...FOB_REPLY, incoterm: null });
    expect(result.goodsValueUsd).toBe(90450);
    expect(result.cifValueUsd).toBeUndefined();
    expect(result.incoterm).toBeNull();
    expect(result.incotermLabel).toBe('FOB (assumed)');
    expect(result.assumedIncoterm).toBe(true);
    expect(result.goodsValueNote).toBe('priced FOB (assumed): the reply stated no Incoterm');
  });

  it('should refuse an unrecognised term (case 7)', () => {
    const reason = refusal({ ...FOB_REPLY, incoterm: 'XYZ' });
    expect(reason).toContain('XYZ');
  });

  it('should refuse a price and quantity that do not give a positive total', () => {
    const reason = refusal({ ...FOB_REPLY, quantityOffered: 0 });
    expect(reason).toContain('positive total');
  });
});

describe('deriveReplyValuation — money rounding (EBATT-809 Sprint 2 case 8)', () => {
  it('should round price × quantity to cents', () => {
    const result = okResult({
      unitPriceAmount: 12.345,
      unitPriceCurrency: 'USD',
      quantityOffered: 3,
      incoterm: 'FOB',
    });
    expect(result.goodsValueUsd).toBe(37.04);
  });
});

describe('deriveReplyValuation → calculateLandedCost (EBATT-809 amendment 1)', () => {
  it('should carry the assumed-term note into the Goods Value description (case 9)', () => {
    const reply = okResult({ ...FOB_REPLY, incoterm: null });
    expect(reply.goodsValueUsd).toBeDefined();

    const breakdown = calculateLandedCost({
      baseFreightUsd: 8000,
      goodsValueUsd: reply.goodsValueUsd,
      goodsValueNote: reply.goodsValueNote,
      originCountry: 'CN',
      destinationCountry: 'US',
      chemistry: 'VRLA',
      containerCount: 1,
      hazmatClass: '8',
    });

    const goods = breakdown.lineItems.find((li) => li.component === 'Goods Value');
    expect(goods?.amount).toBe(90450);
    expect(goods?.description).toContain('FOB (assumed)');
    expect(goods?.description).toContain('priced FOB (assumed): the reply stated no Incoterm');
  });
});

describe('deriveReplyValuation — non-USD conversion (EBATT-810 cases 5–7)', () => {
  it('should convert an NZD FOB reply at the dated ECB rate and carry the note (case 5)', () => {
    const result = okResult({ ...FOB_REPLY, unitPriceCurrency: 'NZD' });
    expect(result.goodsValueUsd).toBe(49276.98);
    expect(result.cifValueUsd).toBeUndefined();
    expect(result.goodsValueNote).toBe(
      'priced FOB; ' + conversionNote(convertQuoteAmount(90450, 'NZD'), 'goods value')
    );
    expect(result.goodsValueNote).toContain('goods value converted from NZD 90450.00');
    expect(result.goodsValueNote).toContain('2026-11-23');
    expect(result.fxConversion?.currency).toBe('NZD');
    expect(result.fxConversion?.usdAmount).toBe(49276.98);
    expect(result.fxConversion?.usdPerUnit).toBe(0.544798);
    expect(result.fxConversion?.date).toBe('2026-11-23');
  });

  it('should convert a NULL-term NZD reply as an assumed FOB anchor (case 5)', () => {
    const result = okResult({ ...FOB_REPLY, unitPriceCurrency: 'NZD', incoterm: null });
    expect(result.goodsValueUsd).toBe(49276.98);
    expect(result.goodsValueNote).toBe(
      'priced FOB (assumed): the reply stated no Incoterm; ' +
        conversionNote(convertQuoteAmount(90450, 'NZD'), 'goods value')
    );
    expect(result.fxConversion?.currency).toBe('NZD');
  });

  it('should convert an NZD CIF reply onto the CIF value with a "CIF value" note (case 6)', () => {
    const cif = okResult({ ...FOB_REPLY, unitPriceCurrency: 'NZD', incoterm: 'CIF' });
    expect(cif.cifValueUsd).toBe(49276.98);
    expect(cif.goodsValueUsd).toBeUndefined();
    expect(cif.goodsValueNote?.startsWith('CIF value converted from NZD 90450.00')).toBe(true);
    expect(cif.goodsValueNote).toContain('2026-11-23');
    expect(cif.fxConversion?.currency).toBe('NZD');

    const cip = okResult({ ...FOB_REPLY, unitPriceCurrency: 'NZD', incoterm: 'CIP' });
    expect(cip.cifValueUsd).toBe(49276.98);
    expect(cip.goodsValueNote?.startsWith('CIF value converted from NZD 90450.00')).toBe(true);
    expect(cip.fxConversion?.currency).toBe('NZD');
  });

  it('should leave every USD result unchanged and without fxConversion (case 7)', () => {
    const fob = okResult({ ...FOB_REPLY, unitPriceCurrency: 'USD', incoterm: 'FOB' });
    expect(fob.goodsValueUsd).toBe(90450);
    expect(fob.goodsValueNote).toBe('priced FOB');
    expect(fob.fxConversion).toBeUndefined();

    const assumed = okResult({ ...FOB_REPLY, unitPriceCurrency: 'USD', incoterm: null });
    expect(assumed.goodsValueUsd).toBe(90450);
    expect(assumed.goodsValueNote).toBe('priced FOB (assumed): the reply stated no Incoterm');
    expect(assumed.fxConversion).toBeUndefined();

    const cif = okResult({ ...FOB_REPLY, unitPriceCurrency: 'USD', incoterm: 'CIF' });
    expect(cif.cifValueUsd).toBe(90450);
    expect(cif.goodsValueNote).toBeUndefined();
    expect(cif.fxConversion).toBeUndefined();
  });

  it('should refuse a currency outside the six, naming the supported set (case 7)', () => {
    const reason = refusal({ ...FOB_REPLY, unitPriceCurrency: 'JPY' });
    expect(reason).toContain('JPY');
    expect(reason).toContain('only the six ECB quote currencies');
    expect(reason).toContain('USD, EUR, GBP, CNY, AUD, NZD');
    expect(reason).not.toContain('K2.3');
  });
});
