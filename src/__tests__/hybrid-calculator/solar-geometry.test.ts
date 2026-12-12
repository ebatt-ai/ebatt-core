import { describe, it, expect, vi } from 'vitest';
import { declination, sunriseAngle, eccentricity, digitize } from '../../lib/hybrid-calculator/engine/solar-geometry';
import { MTM_LIB, MTM_STATES, selectMTM } from '../../lib/hybrid-calculator/engine/markov-matrices';
vi.mock('server-only', () => ({}));

describe('solar-geometry', () => {
  describe('declination', () => {
    it('should return ~+0.409 rad on June 21 solstice (day 172)', () => {
      const d = declination(172);
      expect(d).toBeCloseTo(0.4091, 2);
    });

    it('should return ~-0.409 rad on December 21 solstice (day 355)', () => {
      const d = declination(355);
      expect(d).toBeCloseTo(-0.4091, 2);
    });

    it('should return ~0 rad on spring equinox (day 80)', () => {
      const d = declination(80);
      expect(Math.abs(d)).toBeLessThan(0.02);
    });
  });

  describe('sunriseAngle', () => {
    it('should return π/2 at equator on equinox', () => {
      const omega = sunriseAngle(0, 0);
      expect(omega).toBeCloseTo(Math.PI / 2, 5);
    });

    it('should return π for polar day (midnight sun)', () => {
      // Arctic circle in summer: lat=70° N, June 21 declination
      const delta = declination(172);
      const omega = sunriseAngle(delta, 70 * Math.PI / 180);
      expect(omega).toBeCloseTo(Math.PI, 5);
    });

    it('should return 0 for polar night', () => {
      // Arctic in winter: lat=70° N, December 21 declination
      const delta = declination(355);
      const omega = sunriseAngle(delta, 70 * Math.PI / 180);
      expect(omega).toBeCloseTo(0, 5);
    });
  });

  describe('eccentricity', () => {
    it('should return ~1.034 near perihelion (day 3)', () => {
      const e = eccentricity(3);
      expect(e).toBeCloseTo(1.034, 2);
    });

    it('should return ~0.967 near aphelion (day 185)', () => {
      const e = eccentricity(185);
      expect(e).toBeCloseTo(0.967, 2);
    });

    it('should always be in [0.96, 1.04]', () => {
      for (let d = 1; d <= 365; d++) {
        const e = eccentricity(d);
        expect(e).toBeGreaterThan(0.96);
        expect(e).toBeLessThan(1.04);
      }
    });
  });

  describe('digitize', () => {
    const bins = [0.30, 0.35, 0.40];

    it('should return 0 for value below first bin', () => {
      expect(digitize(0.25, bins)).toBe(0);
    });

    it('should return correct bin index within range', () => {
      expect(digitize(0.37, bins)).toBe(2);
    });

    it('should return bins.length for value above last bin', () => {
      expect(digitize(0.50, bins)).toBe(3);
    });

    it('should return next bin for value exactly on boundary', () => {
      // np.digitize: bins[i-1] <= x < bins[i], so 0.30 goes into bin 1
      expect(digitize(0.30, bins)).toBe(1);
    });
  });
});

describe('markov-matrices', () => {
  it('should have 10 matrices', () => {
    expect(MTM_LIB.length).toBe(10);
  });

  it('each matrix should be 10×10', () => {
    for (const mtm of MTM_LIB) {
      expect(mtm.length).toBe(10);
      for (const row of mtm) {
        expect(row.length).toBe(10);
      }
    }
  });

  it('each row should sum to approximately 1.0', () => {
    for (let m = 0; m < MTM_LIB.length; m++) {
      for (let r = 0; r < 10; r++) {
        const sum = MTM_LIB[m][r].reduce((a, b) => a + b, 0);
        expect(sum).toBeCloseTo(1.0, 2);
      }
    }
  });

  it('selectMTM should return correct matrix for Kt <= 0.30', () => {
    const { matrix } = selectMTM(0.25);
    expect(matrix).toBe(MTM_LIB[0]);
  });

  it('selectMTM should return correct matrix for 0.50 < Kt <= 0.55', () => {
    // 0.55 is at the boundary: digitize(0.55, states) = 6 (bins[5]=0.55, not strictly less)
    // So Kt=0.52 is in the 0.50 < Kt <= 0.55 band (index 5)
    const { matrix } = selectMTM(0.52);
    expect(matrix).toBe(MTM_LIB[5]);
  });

  it('selectMTM should return last matrix for Kt > 0.70', () => {
    const { matrix } = selectMTM(0.75);
    expect(matrix).toBe(MTM_LIB[9]);
  });
});
