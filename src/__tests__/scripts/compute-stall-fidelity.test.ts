/**
 * EBATT-387 Sprint 1 — the six cases spec §5 Sprint 1 enumerates for
 * `computeFidelityRatio` / `isTransferable`. Direct module import, no `tsx`
 * shell-out and no filesystem; the guarded `main()` keeps the import pure.
 *
 * The ms literals in cases 1-2 are the eight figures in EBATT-387 §2.3a (row 4:
 * 161 676 ms / 169.357 s vs 103 980 ms / 106.590 s; row 6: 56 430 ms / 59.206 s
 * vs 31 286 ms / 33.763 s). They are INPUTS quoted from the spec, not new
 * measurements — no artifact was re-parsed to obtain them.
 */
import { describe, expect, it } from "vitest";
import {
  FIDELITY_BAND_MAX,
  FIDELITY_BAND_MIN,
  computeFidelityRatio,
  isTransferable,
} from "../../../scripts/compute-stall-fidelity";

describe("computeFidelityRatio", () => {
  it("case 1: reproduces §2.3a's row-4 F of 0.978 and is transferable", () => {
    const f = computeFidelityRatio({
      replicaBlockedMs: 161676,
      replicaElapsedMs: 169357,
      rowBlockedMs: 103980,
      rowElapsedMs: 106590,
    });
    expect(f).not.toBeNull();
    expect(Math.abs((f as number) - 0.978)).toBeLessThanOrEqual(0.005);
    expect(isTransferable(f)).toBe(true);
  });

  it("case 2: reproduces §2.3a's row-6 F of 1.029 and is transferable", () => {
    const f = computeFidelityRatio({
      replicaBlockedMs: 56430,
      replicaElapsedMs: 59206,
      rowBlockedMs: 31286,
      rowElapsedMs: 33763,
    });
    expect(f).not.toBeNull();
    expect(Math.abs((f as number) - 1.029)).toBeLessThanOrEqual(0.005);
    expect(isTransferable(f)).toBe(true);
  });

  it("case 3: returns null when rowElapsedMs is 0", () => {
    const input = { replicaBlockedMs: 161676, replicaElapsedMs: 169357, rowBlockedMs: 103980 };
    expect(computeFidelityRatio({ ...input, rowElapsedMs: 0 })).toBeNull();
  });

  it("case 4: returns 0 — NOT null — when replicaBlockedMs is 0, and 0 is not transferable", () => {
    const f = computeFidelityRatio({
      replicaBlockedMs: 0,
      replicaElapsedMs: 169357,
      rowBlockedMs: 103980,
      rowElapsedMs: 106590,
    });
    expect(f).toBe(0);
    expect(f).not.toBeNull();
    expect(isTransferable(f)).toBe(false);
  });
});

describe("isTransferable — the band is inclusive at both edges", () => {
  it("case 5: exactly 0.5 and exactly 2.0 are transferable, via the ratio and directly", () => {
    // 500 ms·s⁻¹ replica against 1000 ms·s⁻¹ row → exactly 0.5, and the inverse → 2.0.
    const lower = computeFidelityRatio({ replicaBlockedMs: 500, replicaElapsedMs: 1000, rowBlockedMs: 1000, rowElapsedMs: 1000 });
    const upper = computeFidelityRatio({ replicaBlockedMs: 1000, replicaElapsedMs: 1000, rowBlockedMs: 500, rowElapsedMs: 1000 });
    expect(lower).toBe(FIDELITY_BAND_MIN);
    expect(upper).toBe(FIDELITY_BAND_MAX);
    expect(isTransferable(lower)).toBe(true);
    expect(isTransferable(upper)).toBe(true);
    // Literal ratios too, so a float round-trip cannot make the edge assertion vacuous.
    expect(isTransferable(0.5)).toBe(true);
    expect(isTransferable(2.0)).toBe(true);
  });

  it("case 6: 0.4999 and 2.0001 are not transferable", () => {
    expect(isTransferable(0.4999)).toBe(false);
    expect(isTransferable(2.0001)).toBe(false);
    expect(isTransferable(null)).toBe(false);
  });
});
