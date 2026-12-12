/**
 * EBATT-810 — the dated ECB FX table for the six quote currencies (K2.3).
 *
 * Pinned figures use `toBe`, never `toBeCloseTo` (operator amendment 2): the rates are constants
 * and a cent of drift is a defect, not noise.
 */
import { describe, it, expect } from 'vitest';

import {
  ECB_UNITS_PER_EUR,
  FX_RATES_DATE,
  FX_RATES_SOURCE,
  QUOTE_CURRENCIES,
  conversionNote,
  convertQuoteAmount,
  isQuoteCurrency,
} from '@/lib/logistics/fx-rates';
import { PRICE_CURRENCIES } from '@/lib/quotes/response-schemas';

describe('convertQuoteAmount — the dated rate table (EBATT-810 case 1)', () => {
  it('should convert 100000 NZD to USD at the 2026-11-23 rate', () => {
    const conversion = convertQuoteAmount(100000, 'NZD');
    expect(conversion.currency).toBe('NZD');
    expect(conversion.amount).toBe(100000);
    expect(conversion.usdPerUnit).toBe(0.544798);
    expect(conversion.usdAmount).toBe(54479.8);
    expect(conversion.date).toBe('2026-11-23');
    expect(conversion.source).toBe(FX_RATES_SOURCE);
  });
});

describe('convertQuoteAmount — every quote currency (EBATT-810 case 2)', () => {
  const CASES = [
    { currency: 'EUR', usdPerUnit: 1.0939, usdAmount: 109390 },
    { currency: 'GBP', usdPerUnit: 1.307351, usdAmount: 130735.12 },
    { currency: 'AUD', usdPerUnit: 0.661686, usdAmount: 66168.64 },
    { currency: 'CNY', usdPerUnit: 0.150045, usdAmount: 15004.46 },
    { currency: 'USD', usdPerUnit: 1, usdAmount: 100000 },
  ] as const;

  it.each(CASES)('should convert 100000 $currency at $usdPerUnit USD', (testCase) => {
    const conversion = convertQuoteAmount(100000, testCase.currency);
    expect(conversion.usdPerUnit).toBe(testCase.usdPerUnit);
    expect(conversion.usdAmount).toBe(testCase.usdAmount);
  });
});

describe('conversionNote (EBATT-810 case 3, operator amendment 1)', () => {
  it('should name the goods value, the currency, the amount, the rate and the dated source', () => {
    const note = conversionNote(convertQuoteAmount(100000, 'NZD'), 'goods value');
    expect(note).toBe(
      'goods value converted from NZD 100000.00 at 1 NZD = 0.544798 USD (European Central Bank euro foreign exchange reference rates, 2026-11-23; cross rate derived from the published EUR rates, shown to 6 places; the USD amount uses the unrounded rate)'
    );
  });

  it('should label a CIF anchor with "CIF value"', () => {
    const note = conversionNote(convertQuoteAmount(100000, 'NZD'), 'CIF value');
    expect(note.startsWith('CIF value converted from NZD 100000.00')).toBe(true);
  });
});

describe('the currency set (EBATT-810 case 4)', () => {
  it('should carry exactly the six quote currencies', () => {
    expect(Object.keys(ECB_UNITS_PER_EUR).sort()).toEqual([...QUOTE_CURRENCIES].sort());
    expect(FX_RATES_DATE).toBe('2026-11-23');
  });

  it('should recognise only the six quote currencies', () => {
    expect(isQuoteCurrency('NZD')).toBe(true);
    expect(isQuoteCurrency('USD')).toBe(true);
    expect(isQuoteCurrency('JPY')).toBe(false);
    expect(isQuoteCurrency('XYZ')).toBe(false);
  });

  it('should stay identical to the quote writes\u2019 PRICE_CURRENCIES (drift guard)', () => {
    expect([...QUOTE_CURRENCIES]).toEqual([...PRICE_CURRENCIES]);
  });
});
