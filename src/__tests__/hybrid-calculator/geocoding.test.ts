/**
 * Geocoding — Nominatim client tests.
 * BUG-FIX-29.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { geocodeAddress } from '@/lib/hybrid-calculator/geocoding';

describe('geocodeAddress', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns parsed results for valid Nominatim response', async () => {
    const nominatimResponse = [
      {
        lat: '-1.2920659',
        lon: '36.8219462',
        display_name: 'Nairobi, Nairobi County, Kenya',
      },
      {
        lat: '-1.3001',
        lon: '36.7846',
        display_name: 'Nairobi Central, Nairobi, Kenya',
      },
    ];

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(nominatimResponse),
    }));

    const results = await geocodeAddress('Nairobi, Kenya');
    expect(results).not.toBeNull();
    expect(results).toHaveLength(2);
    expect(results![0].lat).toBeCloseTo(-1.292, 3);
    expect(results![0].lng).toBeCloseTo(36.822, 3);
    expect(results![0].displayName).toBe('Nairobi, Nairobi County, Kenya');
  });

  it('returns empty array for no results', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve([]),
    }));

    const results = await geocodeAddress('xyznonexistent123');
    expect(results).toEqual([]);
  });

  it('returns null on network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

    const results = await geocodeAddress('Nairobi');
    expect(results).toBeNull();
  });

  it('returns null on non-ok response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    }));

    const results = await geocodeAddress('Nairobi');
    expect(results).toBeNull();
  });

  it('returns null on invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.reject(new Error('invalid json')),
    }));

    const results = await geocodeAddress('Nairobi');
    expect(results).toBeNull();
  });

  it('filters out results with non-numeric coordinates', async () => {
    const response = [
      { lat: 'abc', lon: '36.82', display_name: 'Bad' },
      { lat: '-1.29', lon: '36.82', display_name: 'Good' },
    ];

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(response),
    }));

    const results = await geocodeAddress('test');
    expect(results).toHaveLength(1);
    expect(results![0].displayName).toBe('Good');
  });

  it('sends correct User-Agent header', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve([]),
    });
    vi.stubGlobal('fetch', mockFetch);

    await geocodeAddress('test');

    expect(mockFetch).toHaveBeenCalledOnce();
    const callArgs = mockFetch.mock.calls[0];
    expect(callArgs[1].headers['User-Agent']).toBe('ebatt.ai/1.0 (contact: contact@ebatt.ai)');
  });

  it('encodes query in URL', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve([]),
    });
    vi.stubGlobal('fetch', mockFetch);

    await geocodeAddress('New York, USA');

    const url = mockFetch.mock.calls[0][0] as string;
    expect(url).toContain('New%20York%2C%20USA');
  });
});
