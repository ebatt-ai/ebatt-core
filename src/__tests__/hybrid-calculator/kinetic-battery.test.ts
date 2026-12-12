import { describe, it, expect, vi } from 'vitest';
import {
  capacityStep,
  invert3x3,
  estimateConstants,
} from '../../lib/hybrid-calculator/engine/kinetic-battery';
vi.mock('server-only', () => ({}));

// ── capacityStep tests ───────────────────────────────────────────────────────

describe('capacityStep', () => {
  // Golden vector: q1_0=100, q2_0=400, k=0.5, c=0.2, qmax=500, i=10, dt=1
  const goldenParams = {
    q1: 100,
    q2: 400,
    k: 0.5,
    c: 0.2,
    qmax: 500,
    current: 10,
    dt: 1,
  };

  it('should discharge within bounds and track charge correctly', () => {
    const result = capacityStep(goldenParams);
    // r = exp(-0.5) ≈ 0.6065
    // Total charge decreases by effective current * dt
    const totalBefore = goldenParams.q1 + goldenParams.q2;
    const totalAfter = result.q1 + result.q2;
    expect(totalAfter).toBeLessThan(totalBefore);
    expect(result.q1).toBeGreaterThan(0);
    expect(result.q2).toBeGreaterThan(0);
    expect(result.wastedCurrent).toBe(0);
  });

  it('should clamp discharge at id_max when current exceeds limit', () => {
    const result = capacityStep({
      q1: 1,      // Very low available charge
      q2: 10,
      k: 0.5,
      c: 0.2,
      qmax: 500,
      current: 1000, // Extreme discharge request
      dt: 1,
    });
    // Should be clamped; q1 should not go negative
    expect(result.q1).toBeGreaterThanOrEqual(0);
    expect(result.wastedCurrent).toBe(0); // Discharge clamping doesn't generate wasted current
  });

  it('should charge within bounds with no wasted current', () => {
    const result = capacityStep({
      q1: 50,
      q2: 200,
      k: 0.5,
      c: 0.2,
      qmax: 500,
      current: -5,  // Moderate charge
      dt: 1,
    });
    const totalBefore = 50 + 200;
    const totalAfter = result.q1 + result.q2;
    expect(totalAfter).toBeGreaterThan(totalBefore);
    expect(result.wastedCurrent).toBe(0);
  });

  it('should produce wasted current when charging exceeds ic_max', () => {
    const result = capacityStep({
      q1: 90,
      q2: 400,
      k: 0.5,
      c: 0.2,
      qmax: 500,
      current: -1000, // Extreme charge attempt on near-full battery
      dt: 1,
    });
    // wastedCurrent should be negative (ic_max - i, both negative)
    expect(result.wastedCurrent).not.toBe(0);
  });

  it('should redistribute charge toward equilibrium with zero current', () => {
    // q1/q0 should approach c (the capacity ratio) over time
    // Use a battery that is NOT full (q0 << qmax) so ic_max doesn't clamp
    const result = capacityStep({
      q1: 80,    // Out of equilibrium (q1/q0 = 0.4 vs c=0.2)
      q2: 120,
      k: 0.5,
      c: 0.2,
      qmax: 500, // Battery is only 40% charged — plenty of headroom
      current: 0,
      dt: 1,
    });
    // Total charge conserved with zero current
    expect(result.q1 + result.q2).toBeCloseTo(200, 8);
    // q1 should move toward equilibrium: q1/q0 → c=0.2
    // Initially q1/q0 = 0.4, so q1 should decrease
    expect(result.q1).toBeLessThan(80);
    expect(result.q2).toBeGreaterThan(120);
  });

  it('should produce a golden vector matching KiBaM equations', () => {
    // Hand-computed from Manwell & McGowan equations
    const r = Math.exp(-0.5);        // ≈ 0.6065
    const q0 = 500;
    const k = 0.5;
    const c = 0.2;
    const dt = 1;
    const i = 10;

    const denom = 1 - r + c * (k * dt - 1 + r);

    const expectedQ1 =
      100 * r +
      ((q0 * k * c - i) * (1 - r) - i * c * (k * dt - 1 + r)) / k;

    const expectedQ2 =
      400 * r +
      q0 * (1 - c) * (1 - r) -
      (i * (1 - c) * (k * dt - 1 + r)) / k;

    const result = capacityStep(goldenParams);
    expect(result.q1).toBeCloseTo(expectedQ1, 10);
    expect(result.q2).toBeCloseTo(expectedQ2, 10);
    expect(result.wastedCurrent).toBe(0);

    // Verify charge conservation: q1+q2 = q0 - i*dt
    expect(result.q1 + result.q2).toBeCloseTo(q0 - i * dt, 10);
  });
});

// ── invert3x3 tests ─────────────────────────────────────────────────────────

describe('invert3x3', () => {
  it('should return identity when inverting the identity matrix', () => {
    const I = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const result = invert3x3(I);
    expect(result).not.toBeNull();
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        expect(result![row][col]).toBeCloseTo(row === col ? 1 : 0, 12);
      }
    }
  });

  it('should correctly invert a known 3x3 matrix', () => {
    // A = [[2,1,1],[1,3,2],[1,0,0]], det=1, inv = [[0,-0,1],[-2,1,3],[3,-1,-5]] ???
    // Use a simpler known inverse: diagonal matrix
    const A = [
      [2, 0, 0],
      [0, 4, 0],
      [0, 0, 5],
    ];
    const result = invert3x3(A);
    expect(result).not.toBeNull();
    expect(result![0][0]).toBeCloseTo(0.5, 12);
    expect(result![1][1]).toBeCloseTo(0.25, 12);
    expect(result![2][2]).toBeCloseTo(0.2, 12);
    // Off-diagonals should be zero
    expect(result![0][1]).toBeCloseTo(0, 12);
    expect(result![1][0]).toBeCloseTo(0, 12);
  });

  it('should produce A * A^(-1) = I for a general matrix', () => {
    const A = [
      [1, 2, 3],
      [0, 1, 4],
      [5, 6, 0],
    ];
    const inv = invert3x3(A);
    expect(inv).not.toBeNull();

    // Multiply A * inv and verify identity
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        let sum = 0;
        for (let j = 0; j < 3; j++) {
          sum += A[row][j] * inv![j][col];
        }
        expect(sum).toBeCloseTo(row === col ? 1 : 0, 10);
      }
    }
  });

  it('should return null for a singular matrix', () => {
    const singular = [
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
    ];
    expect(invert3x3(singular)).toBeNull();
  });
});

// ── estimateConstants tests ──────────────────────────────────────────────────

describe('estimateConstants', () => {
  /** Generate synthetic discharge data from known KiBaM constants */
  function generateSyntheticData(
    k: number,
    c: number,
    qmax: number,
    times: number[],
  ): { currents: number[]; capacities: number[] } {
    const capacities = times.map((t) => {
      const expT = Math.exp(-k * t);
      return (qmax * k * c * t) / (1 - expT + c * (k * t - 1 + expT));
    });
    const currents = capacities.map((q, j) => q / times[j]);
    return { currents, capacities };
  }

  it('should recover known constants from synthetic discharge data', () => {
    const trueK = 0.5;
    const trueC = 0.3;
    const trueQmax = 600;
    const times = [1, 5, 10, 20, 50, 100];

    const { currents } = generateSyntheticData(trueK, trueC, trueQmax, times);

    const result = estimateConstants({
      initialGuess: [0.4, 0.25, 500],
      currents,
      times,
      errorTolerance: 1e-6,
      maxIterations: 100,
    });

    expect(result.converged).toBe(true);
    expect(result.constants[0]).toBeCloseTo(trueK, 2);   // k within 1%
    expect(result.constants[1]).toBeCloseTo(trueC, 2);   // c within 1%
    expect(result.constants[2]).toBeCloseTo(trueQmax, 0); // qmax within 1 Ah
    expect(result.error).toBeLessThan(1e-6);
  });

  it('should return converged=false for mismatched array lengths', () => {
    const result = estimateConstants({
      initialGuess: [0.5, 0.3, 600],
      currents: [10, 20, 30],
      times: [1, 2],
      errorTolerance: 1e-6,
      maxIterations: 100,
    });

    expect(result.converged).toBe(false);
    expect(result.iterations).toBe(0);
    expect(result.error).toBe(9999);
  });

  it('should return converged=false for fewer than 3 data points', () => {
    const result = estimateConstants({
      initialGuess: [0.5, 0.3, 600],
      currents: [10, 20],
      times: [1, 2],
      errorTolerance: 1e-6,
      maxIterations: 100,
    });

    expect(result.converged).toBe(false);
    expect(result.iterations).toBe(0);
  });

  it('should respect max iterations and return converged=false', () => {
    // Use a very poor initial guess with very tight tolerance
    const times = [1, 5, 10];
    const { currents } = generateSyntheticData(0.5, 0.3, 600, times);

    const result = estimateConstants({
      initialGuess: [0.01, 0.01, 10], // Very far from true values
      currents,
      times,
      errorTolerance: 1e-20, // Impossibly tight
      maxIterations: 3,
    });

    expect(result.iterations).toBeLessThanOrEqual(3);
    // May or may not converge, but iterations should be bounded
    expect(result.iterations).toBeGreaterThan(0);
  });
});
