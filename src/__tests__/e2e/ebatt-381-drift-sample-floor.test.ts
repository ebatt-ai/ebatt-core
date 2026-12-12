/**
 * EBATT-381 Sprint 1 (spec §5 Sprint 1) — the drift sample floor.
 *
 * This file asserts the premise the whole item rests on, rather than asserting
 * ABOUT it. `summarizeDrift`'s nearest-rank index is
 * `Math.min(n - 1, Math.max(0, Math.ceil(0.95 * n) - 1))`, and `clean` is sorted
 * ascending, so for every n from 1 to 19 that index IS `n - 1` and `driftP95Ms`
 * is simply the maximum wearing a p95's name. n = 20 is the first n where it is
 * not. A 150 ms window at LAG_SAMPLE_INTERVAL_MS = 50 yields n <= 3, so every
 * short-window figure this program has published is a maximum.
 *
 * Case 2 is the load-bearing one: if it ever goes red, either the index
 * expression changed or the floor is wrong, and every published drift figure
 * needs re-reading. It is a guard on a MEASUREMENT, not on a feature.
 *
 * Green here is not evidence the instrument works in a browser — only that the
 * arithmetic and the label agree. The instrument's real output is observable
 * only in a CI run (spec §8.A A7).
 */
import { describe, expect, it } from "vitest";

import {
  LAG_SAMPLE_INTERVAL_MS,
  MIN_HONEST_P95_SAMPLES,
  formatDeadlineMarker,
  poolDrift,
  summarizeDrift,
} from "../../../e2e/fixtures/deadline-probe";

/** `n` ascending finite non-negative samples — nothing `summarizeDrift` filters. */
const ascending = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

describe("EBATT-381 Sprint 1 — drift sample floor", () => {
  // Case 1 — the label tracks the floor exactly, at every n on both sides of it.
  it("labels p95Basis 'max' below MIN_HONEST_P95_SAMPLES and 'p95' at or above it", () => {
    for (let n = 0; n < MIN_HONEST_P95_SAMPLES; n += 1) {
      expect(summarizeDrift(ascending(n), 1).p95Basis).toBe("max");
    }
    for (const n of [MIN_HONEST_P95_SAMPLES, MIN_HONEST_P95_SAMPLES + 1, 100]) {
      expect(summarizeDrift(ascending(n), 1).p95Basis).toBe("p95");
    }
  });

  // Case 2 — the item's premise, asserted. For every n in 1..19 the reported
  // "p95" is byte-identical to the maximum. This is why the label exists.
  it("reports driftP95Ms === driftMaxMs for every n from 1 to 19", () => {
    for (let n = 1; n < MIN_HONEST_P95_SAMPLES; n += 1) {
      const summary = summarizeDrift(ascending(n), 1);
      expect(summary.samples).toBe(n);
      expect(summary.driftP95Ms).toBe(summary.driftMaxMs);
      expect(summary.p95Basis).toBe("max");
    }
  });

  // Case 3 — and at n = 20 the two genuinely diverge: ceil(0.95 × 20) − 1 = 18,
  // so sorted[18] = 19 while the max is 20. Hand-checked, not derived in-test.
  it("separates driftP95Ms from driftMaxMs at n = 20", () => {
    const summary = summarizeDrift(ascending(20), 1);
    expect(summary.driftP95Ms).toBe(19);
    expect(summary.driftMaxMs).toBe(20);
    expect(summary.driftP95Ms).not.toBe(summary.driftMaxMs);
    expect(summary.p95Basis).toBe("p95");
  });

  // Case 4 — poolDrift is total on the empty input, like summarizeDrift.
  it("poolDrift([]) returns the all-zero summary labelled 'max'", () => {
    const summary = poolDrift([]);
    expect(summary).toEqual({
      driftMaxMs: 0,
      driftP95Ms: 0,
      paints: 0,
      samples: 0,
      p95Basis: "max",
    });
    const { p95Basis, ...numeric } = summary;
    for (const field of Object.values(numeric)) {
      expect(Number.isFinite(field)).toBe(true);
    }
    expect(p95Basis).toBe("max");
  });

  // Case 5 — pooling is how an honest p95 is reached without adding a single
  // in-page call to the thread under study: 7 windows × 3 samples clears 20.
  // Every value is finite and non-negative, or summarizeDrift's filter would
  // drop it and the count would not be 21.
  it("poolDrift of seven 3-sample windows reaches the floor", () => {
    const windows = Array.from({ length: 7 }, (_, w) => ({
      samples: [w * 3 + 1, w * 3 + 2, w * 3 + 3],
      paints: 2,
    }));
    const summary = poolDrift(windows);
    expect(summary.samples).toBe(21);
    expect(summary.p95Basis).toBe("p95");
    expect(summary.paints).toBe(14);
    expect(summary.driftMaxMs).toBe(21);
  });

  // Case 6 — a FORMAT guard, not a presence guard: the byte-prefix through
  // samples= must be unchanged and p95Basis= must sit after it. Sprint 6 parses
  // these lines out of a job log, so an insertion is a breaking change.
  it("formatDeadlineMarker appends p95Basis= after samples=, prefix byte-unchanged", () => {
    const line = formatDeadlineMarker("auto-update", {
      label: "row1.autoRefreshResponse",
      budgetMs: 2_000,
      elapsedMs: 2_004,
      outcome: "expired",
      lag: summarizeDrift([10, 20], 4),
    });
    const prefix =
      "[DEADLINE] spec=auto-update label=row1.autoRefreshResponse " +
      "outcome=expired budgetMs=2000 elapsedMs=2004 paints=4 " +
      "driftP95Ms=20 driftMaxMs=20 samples=2";
    expect(line).toBe(`${prefix} p95Basis=max`);
    expect(line.indexOf("p95Basis=")).toBeGreaterThan(line.indexOf("samples="));
  });

  // Case 7 — both constants are pinned. Changing either invalidates every drift
  // figure this program has published, so it must be a deliberate act with a
  // failing test in front of it, never a silent edit.
  it("pins LAG_SAMPLE_INTERVAL_MS = 50 and MIN_HONEST_P95_SAMPLES = 20", () => {
    expect(LAG_SAMPLE_INTERVAL_MS).toBe(50);
    expect(MIN_HONEST_P95_SAMPLES).toBe(20);
    // The consequence, stated as arithmetic: a 150 ms window cannot clear the floor.
    expect(Math.floor(150 / LAG_SAMPLE_INTERVAL_MS)).toBeLessThan(MIN_HONEST_P95_SAMPLES);
  });
});
