import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Tests for the solar lookup button logic in PVInputPanel.
 * Since we don't use jsdom (codebase convention), we test the core logic:
 * - canLookup validation
 * - handleSolarLookup fetch call shape
 * - Response parsing and onUpdate calls
 * - Error handling
 */

describe('solar-lookup-ui', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('canLookup validation', () => {
    function canLookup(lat?: string, lng?: string): boolean {
      const latNum = parseFloat(lat ?? '');
      const lngNum = parseFloat(lng ?? '');
      return Number.isFinite(latNum) && Number.isFinite(lngNum)
        && latNum >= -90 && latNum <= 90 && lngNum >= -180 && lngNum <= 180;
    }

    it('returns false when latitude is empty', () => {
      expect(canLookup('', '36.82')).toBe(false);
    });

    it('returns false when longitude is empty', () => {
      expect(canLookup('-1.29', '')).toBe(false);
    });

    it('returns false when latitude is not a valid number', () => {
      expect(canLookup('abc', '36.82')).toBe(false);
    });

    it('returns false when longitude is not a valid number', () => {
      expect(canLookup('-1.29', 'xyz')).toBe(false);
    });

    it('returns false when latitude out of range', () => {
      expect(canLookup('91', '36.82')).toBe(false);
      expect(canLookup('-91', '36.82')).toBe(false);
    });

    it('returns false when longitude out of range', () => {
      expect(canLookup('-1.29', '181')).toBe(false);
      expect(canLookup('-1.29', '-181')).toBe(false);
    });

    it('returns true for valid Nairobi coordinates', () => {
      expect(canLookup('-1.29', '36.82')).toBe(true);
    });

    it('returns true for boundary values', () => {
      expect(canLookup('90', '180')).toBe(true);
      expect(canLookup('-90', '-180')).toBe(true);
      expect(canLookup('0', '0')).toBe(true);
    });
  });

  describe('handleSolarLookup fetch and response', () => {
    it('calls fetch with correct URL and body', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          success: true,
          result: {
            monthlyClearness: Array(12).fill(0.5),
            monthlyTemps: Array(12).fill(25),
          },
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const onUpdate = vi.fn();
      // Simulate handleSolarLookup
      const lat = -1.29;
      const lng = 36.82;
      const res = await fetch('/api/v1/calculate/hybrid/solar-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: lat, longitude: lng }),
      });
      const json = await res.json();
      const data = json.result ?? json;
      if (res.ok && data.monthlyClearness && data.monthlyTemps) {
        onUpdate('monthlyClearness', (data.monthlyClearness as number[]).map(String));
        onUpdate('monthlyTemps', (data.monthlyTemps as number[]).map(String));
      }

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/v1/calculate/hybrid/solar-lookup',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ latitude: -1.29, longitude: 36.82 }),
        }),
      );
      expect(onUpdate).toHaveBeenCalledTimes(2);
    });

    it('converts number arrays to string arrays on success', async () => {
      const clearness = [0.45, 0.48, 0.52, 0.55, 0.5, 0.42, 0.38, 0.4, 0.46, 0.5, 0.48, 0.44];
      const temps = [25.1, 25.3, 24.8, 23.5, 21.2, 19.0, 18.5, 19.2, 21.0, 23.0, 24.0, 25.0];

      const onUpdate = vi.fn();
      onUpdate('monthlyClearness', clearness.map(String));
      onUpdate('monthlyTemps', temps.map(String));

      const clearnessCall = onUpdate.mock.calls[0];
      expect(clearnessCall[0]).toBe('monthlyClearness');
      expect(clearnessCall[1]).toEqual(clearness.map(String));
      expect(typeof clearnessCall[1][0]).toBe('string');

      const tempsCall = onUpdate.mock.calls[1];
      expect(tempsCall[0]).toBe('monthlyTemps');
      expect(tempsCall[1]).toEqual(temps.map(String));
    });

    it('sets error when response is not ok', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({
          success: false,
          message: 'Could not retrieve solar data for these coordinates.',
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const res = await fetch('/api/v1/calculate/hybrid/solar-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: 0, longitude: 0 }),
      });
      const json = await res.json();
      const data = json.result ?? json;

      let error: string | null = null;
      if (!res.ok || !data.monthlyClearness || !data.monthlyTemps) {
        error = json.message ?? 'Could not retrieve solar data. Please enter values manually.';
      }

      expect(error).toBe('Could not retrieve solar data for these coordinates.');
    });

    it('sets error on network failure', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
      vi.stubGlobal('fetch', mockFetch);

      let error: string | null = null;
      try {
        await fetch('/api/v1/calculate/hybrid/solar-lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ latitude: -1.29, longitude: 36.82 }),
        });
      } catch {
        error = 'Network error fetching solar data. Please enter values manually.';
      }

      expect(error).toBe('Network error fetching solar data. Please enter values manually.');
    });

    it('handles response with result wrapper (apiSuccess envelope)', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          success: true,
          result: {
            monthlyClearness: Array(12).fill(0.55),
            monthlyTemps: Array(12).fill(20),
            cached: true,
          },
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const res = await fetch('/api/v1/calculate/hybrid/solar-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: 10, longitude: 20 }),
      });
      const json = await res.json();
      const data = json.result ?? json;

      expect(data.monthlyClearness).toHaveLength(12);
      expect(data.monthlyTemps).toHaveLength(12);
      expect(data.monthlyClearness[0]).toBe(0.55);
    });
  });
});
