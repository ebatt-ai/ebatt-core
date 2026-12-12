import { describe, it, expect, vi } from 'vitest';
import { mulberry32 } from '../../lib/hybrid-calculator/engine/prng';
import { aguiarDailyKt, aguiarHourlyKt, trendSequence, aguiarHourlyG0 } from '../../lib/hybrid-calculator/engine/synth-solar';
import { incidentHDKR } from '../../lib/hybrid-calculator/engine/hdkr';
vi.mock('server-only', () => ({}));

describe('aguiarDailyKt', () => {
  it('should return numDays values', () => {
    const rng = mulberry32(42);
    const result = aguiarDailyKt(0.5, 0.5, 30, rng);
    expect(result.length).toBe(30);
  });

  it('should produce values in valid range', () => {
    const rng = mulberry32(42);
    const result = aguiarDailyKt(0.5, 0.5, 30, rng);
    for (const v of result) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('should be deterministic with same seed', () => {
    const r1 = aguiarDailyKt(0.5, 0.5, 10, mulberry32(123));
    const r2 = aguiarDailyKt(0.5, 0.5, 10, mulberry32(123));
    expect(r1).toEqual(r2);
  });
});

describe('aguiarHourlyKt', () => {
  it('should return 24 values', () => {
    const rng = mulberry32(42);
    const result = aguiarHourlyKt(0.5, 172, -30, 10, rng);
    expect(result.length).toBe(24);
  });

  it('should produce values in [0, 1]', () => {
    const rng = mulberry32(42);
    const result = aguiarHourlyKt(0.5, 172, -30, 10, rng);
    for (const v of result) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('should have zero kt for nighttime hours', () => {
    const rng = mulberry32(42);
    // June 21 at 30°S — sunrise is late, sunset is early
    const result = aguiarHourlyKt(0.5, 172, -30, 10, rng);
    // Hours 1-6 and 19-24 should be dark at -30° in June (winter)
    expect(result[0]).toBe(0); // hour 1
    expect(result[23]).toBe(0); // hour 24
  });

  it('should be deterministic with same seed', () => {
    const r1 = aguiarHourlyKt(0.5, 172, -30, 10, mulberry32(99));
    const r2 = aguiarHourlyKt(0.5, 172, -30, 10, mulberry32(99));
    expect(r1).toEqual(r2);
  });
});

describe('trendSequence', () => {
  it('should return 8760 values', () => {
    const result = trendSequence(-30);
    expect(result.length).toBe(8760);
  });

  it('should produce all non-negative values', () => {
    const result = trendSequence(-30);
    for (const v of result) {
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('should have zero irradiance at night and positive at midday', () => {
    const result = trendSequence(0); // equator
    // Day 80 (equinox), hour 1 (midnight) — should be ~0
    const midnight = (79) * 24 + 0; // hour index for day 80, hour 1
    expect(result[midnight]).toBe(0);
    // Day 80, hour 12-13 (near noon) — should be positive
    const noon = (79) * 24 + 11; // hour index for day 80, hour 12
    expect(result[noon]).toBeGreaterThan(0);
  });

  it('should have peak values near solar constant at equator on equinox', () => {
    const result = trendSequence(0);
    // Peak hourly irradiance at equator should be around 1100-1400 W/m²
    const max = Math.max(...result);
    expect(max).toBeGreaterThan(1000);
    expect(max).toBeLessThan(1500);
  });
});

describe('aguiarHourlyG0', () => {
  const monthlyKtm = [0.45, 0.50, 0.55, 0.55, 0.50, 0.45, 0.40, 0.45, 0.50, 0.55, 0.50, 0.45];

  it('should return G0 and kt arrays of length 8760', () => {
    const rng = mulberry32(42);
    const { G0, kt } = aguiarHourlyG0(monthlyKtm, -30, rng);
    expect(G0.length).toBe(8760);
    expect(kt.length).toBe(8760);
  });

  it('should produce non-negative G0 values', () => {
    const rng = mulberry32(42);
    const { G0 } = aguiarHourlyG0(monthlyKtm, -30, rng);
    for (const v of G0) {
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('should produce kt values in [0, 1]', () => {
    const rng = mulberry32(42);
    const { kt } = aguiarHourlyG0(monthlyKtm, -30, rng);
    for (const v of kt) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('should be deterministic with same seed', () => {
    const r1 = aguiarHourlyG0(monthlyKtm, -30, mulberry32(777));
    const r2 = aguiarHourlyG0(monthlyKtm, -30, mulberry32(777));
    expect(r1.G0).toEqual(r2.G0);
    expect(r1.kt).toEqual(r2.kt);
  });
});

describe('incidentHDKR', () => {
  const monthlyKtm = [0.45, 0.50, 0.55, 0.55, 0.50, 0.45, 0.40, 0.45, 0.50, 0.55, 0.50, 0.45];

  it('should return 8760 values', () => {
    const rng = mulberry32(42);
    const { G0, kt } = aguiarHourlyG0(monthlyKtm, -30, rng);
    const Gt = incidentHDKR({ G0, kt, latitude: -30, tilt: 30, azimuth: 0, albedo: 0.2 });
    expect(Gt.length).toBe(8760);
  });

  it('should produce all non-negative values', () => {
    const rng = mulberry32(42);
    const { G0, kt } = aguiarHourlyG0(monthlyKtm, -30, rng);
    const Gt = incidentHDKR({ G0, kt, latitude: -30, tilt: 30, azimuth: 0, albedo: 0.2 });
    for (const v of Gt) {
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('should approximate G0 when tilt=0, azimuth=0, albedo=0', () => {
    const rng = mulberry32(42);
    const { G0, kt } = aguiarHourlyG0(monthlyKtm, -30, rng);
    const Gt = incidentHDKR({ G0, kt, latitude: -30, tilt: 0, azimuth: 0, albedo: 0 });
    // With tilt=0, HDKR should closely approximate horizontal
    let sumG0 = 0;
    let sumGt = 0;
    for (let i = 0; i < 8760; i++) {
      sumG0 += G0[i];
      sumGt += Gt[i];
    }
    // Annual totals should be within 5% of each other
    expect(Math.abs(sumGt - sumG0) / sumG0).toBeLessThan(0.05);
  });

  it('should be deterministic with same seed', () => {
    const r1 = aguiarHourlyG0(monthlyKtm, -30, mulberry32(555));
    const Gt1 = incidentHDKR({ G0: r1.G0, kt: r1.kt, latitude: -30, tilt: 30, azimuth: 0, albedo: 0.2 });
    const r2 = aguiarHourlyG0(monthlyKtm, -30, mulberry32(555));
    const Gt2 = incidentHDKR({ G0: r2.G0, kt: r2.kt, latitude: -30, tilt: 30, azimuth: 0, albedo: 0.2 });
    expect(Gt1).toEqual(Gt2);
  });

  it('should show seasonal redistribution for tilted south-facing panel in southern hemisphere', () => {
    const rng = mulberry32(42);
    const { G0, kt } = aguiarHourlyG0(monthlyKtm, -30, rng);
    const Gt = incidentHDKR({ G0, kt, latitude: -30, tilt: 30, azimuth: 0, albedo: 0.2 });
    // Sum winter (June-August, days 152-243) vs summer (Dec-Feb, days 335-365 + 1-59) irradiance
    let winterSum = 0;
    let summerSum = 0;
    for (let d = 152; d <= 243; d++) {
      for (let h = 0; h < 24; h++) winterSum += Gt[(d - 1) * 24 + h];
    }
    for (let d = 335; d <= 365; d++) {
      for (let h = 0; h < 24; h++) summerSum += Gt[(d - 1) * 24 + h];
    }
    for (let d = 1; d <= 59; d++) {
      for (let h = 0; h < 24; h++) summerSum += Gt[(d - 1) * 24 + h];
    }
    // For a south-facing tilted panel in southern hemisphere, summer > winter
    expect(summerSum).toBeGreaterThan(winterSum);
  });
});
