/**
 * Tests for QuoteComparisonReport helper functions and data transformation.
 * Visual @react-pdf rendering is untestable in Vitest (no jsdom support).
 */
import { describe, it, expect } from 'vitest';
import {
  sortByPrice,
  sortByLeadTime,
  formatPriceRange,
  formatRegion,
} from '../components/quotes/QuoteComparisonReport';
import type { QuoteResponse } from '../components/quotes/QuoteResponseList';

function makeResponse(overrides: Partial<QuoteResponse> = {}): QuoteResponse {
  return {
    id: 'resp-1',
    manufacturerName: 'Acme Batteries',
    offeredModelName: 'AB-200',
    offeredChemistry: 'VRLA',
    offeredCapacityAh: 200,
    offeredVoltage: 48,
    unitPriceAmount: 150,
    unitPriceCurrency: 'USD',
    totalPriceAmount: 1500,
    quantityOffered: 10,
    leadTimeDays: 30,
    shippingCostAmount: null,
    shippingCostCurrency: null,
    shippingMethod: null,
    incoterm: null,
    originCountry: null,
    warrantyYears: 2,
    warrantyTerms: null,
    paymentTerms: null,
    validUntil: null,
    conditionsText: null,
    meetsSpec: null,
    complianceNotes: null,
    batterySnapshotJson: '{}',
    status: 'submitted',
    submittedAt: 1700000000,
    createdAt: 1700000000,
    ...overrides,
  };
}

describe('sortByPrice', () => {
  it('sorts responses by totalPriceAmount ascending', () => {
    const responses = [
      makeResponse({ id: 'a', totalPriceAmount: 3000 }),
      makeResponse({ id: 'b', totalPriceAmount: 1000 }),
      makeResponse({ id: 'c', totalPriceAmount: 2000 }),
    ];
    const sorted = sortByPrice(responses);
    expect(sorted.map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });

  it('places null totalPriceAmount at end', () => {
    const responses = [
      makeResponse({ id: 'a', totalPriceAmount: null }),
      makeResponse({ id: 'b', totalPriceAmount: 500 }),
      makeResponse({ id: 'c', totalPriceAmount: null }),
    ];
    const sorted = sortByPrice(responses);
    expect(sorted.map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });

  it('handles single response', () => {
    const responses = [makeResponse({ id: 'only' })];
    const sorted = sortByPrice(responses);
    expect(sorted).toHaveLength(1);
    expect(sorted[0].id).toBe('only');
  });

  it('does not mutate original array', () => {
    const responses = [
      makeResponse({ id: 'a', totalPriceAmount: 2000 }),
      makeResponse({ id: 'b', totalPriceAmount: 1000 }),
    ];
    const original = [...responses];
    sortByPrice(responses);
    expect(responses.map((r) => r.id)).toEqual(original.map((r) => r.id));
  });
});

describe('sortByLeadTime', () => {
  it('sorts responses by leadTimeDays ascending', () => {
    const responses = [
      makeResponse({ id: 'a', leadTimeDays: 60 }),
      makeResponse({ id: 'b', leadTimeDays: 14 }),
      makeResponse({ id: 'c', leadTimeDays: 30 }),
    ];
    const sorted = sortByLeadTime(responses);
    expect(sorted.map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });

  it('handles equal lead times stably', () => {
    const responses = [
      makeResponse({ id: 'a', leadTimeDays: 30 }),
      makeResponse({ id: 'b', leadTimeDays: 30 }),
    ];
    const sorted = sortByLeadTime(responses);
    expect(sorted.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('handles single response', () => {
    const responses = [makeResponse({ id: 'only', leadTimeDays: 7 })];
    const sorted = sortByLeadTime(responses);
    expect(sorted).toHaveLength(1);
    expect(sorted[0].id).toBe('only');
  });
});

describe('formatPriceRange', () => {
  it('returns null for empty responses', () => {
    expect(formatPriceRange([])).toBeNull();
  });

  it('returns null when all responses have null totalPriceAmount', () => {
    const responses = [
      makeResponse({ totalPriceAmount: null }),
      makeResponse({ totalPriceAmount: null }),
    ];
    expect(formatPriceRange(responses)).toBeNull();
  });

  it('returns correct range for single response', () => {
    const responses = [
      makeResponse({ totalPriceAmount: 5000, unitPriceCurrency: 'USD' }),
    ];
    const range = formatPriceRange(responses);
    expect(range).not.toBeNull();
    expect(range!.cheapest).toBe('$5,000.00');
    expect(range!.mostExpensive).toBe('$5,000.00');
    expect(range!.average).toBe('$5,000.00');
    expect(range!.currency).toBe('USD');
  });

  it('returns correct range for multiple responses', () => {
    const responses = [
      makeResponse({ id: 'a', totalPriceAmount: 1000, unitPriceCurrency: 'USD' }),
      makeResponse({ id: 'b', totalPriceAmount: 3000, unitPriceCurrency: 'USD' }),
      makeResponse({ id: 'c', totalPriceAmount: 2000, unitPriceCurrency: 'USD' }),
    ];
    const range = formatPriceRange(responses);
    expect(range).not.toBeNull();
    expect(range!.cheapest).toBe('$1,000.00');
    expect(range!.mostExpensive).toBe('$3,000.00');
    expect(range!.average).toBe('$2,000.00');
  });

  it('uses currency from cheapest response', () => {
    const responses = [
      makeResponse({ totalPriceAmount: 500, unitPriceCurrency: 'EUR' }),
      makeResponse({ totalPriceAmount: 1000, unitPriceCurrency: 'USD' }),
    ];
    const range = formatPriceRange(responses);
    expect(range!.currency).toBe('EUR');
  });

  it('excludes null-price responses from calculations', () => {
    const responses = [
      makeResponse({ totalPriceAmount: 1000, unitPriceCurrency: 'USD' }),
      makeResponse({ totalPriceAmount: null }),
      makeResponse({ totalPriceAmount: 3000, unitPriceCurrency: 'USD' }),
    ];
    const range = formatPriceRange(responses);
    expect(range!.average).toBe('$2,000.00');
  });
});

describe('formatRegion', () => {
  it('converts snake_case to title case', () => {
    expect(formatRegion('north_america')).toBe('North America');
  });

  it('handles single word', () => {
    expect(formatRegion('europe')).toBe('Europe');
  });

  it('returns empty string for null', () => {
    expect(formatRegion(null)).toBe('');
  });

  it('handles already title case input', () => {
    expect(formatRegion('Asia')).toBe('Asia');
  });

  it('handles multiple underscores', () => {
    expect(formatRegion('south_east_asia')).toBe('South East Asia');
  });
});

describe('edge cases', () => {
  it('sortByPrice with all equal prices preserves order', () => {
    const responses = [
      makeResponse({ id: 'a', totalPriceAmount: 1000 }),
      makeResponse({ id: 'b', totalPriceAmount: 1000 }),
      makeResponse({ id: 'c', totalPriceAmount: 1000 }),
    ];
    const sorted = sortByPrice(responses);
    expect(sorted.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('formatPriceRange handles floating point precision', () => {
    const responses = [
      makeResponse({ totalPriceAmount: 1000.33, unitPriceCurrency: 'USD' }),
      makeResponse({ totalPriceAmount: 2000.67, unitPriceCurrency: 'USD' }),
    ];
    const range = formatPriceRange(responses);
    expect(range!.average).toBe('$1,500.50');
  });

  it('sortByPrice with mix of zero and positive prices', () => {
    const responses = [
      makeResponse({ id: 'a', totalPriceAmount: 0 }),
      makeResponse({ id: 'b', totalPriceAmount: 500 }),
    ];
    const sorted = sortByPrice(responses);
    expect(sorted.map((r) => r.id)).toEqual(['a', 'b']);
  });
});
