/**
 * EBATT-375 Sprint 2 — contract proof for `e2e/fixtures/deadline-probe.ts`
 * (spec §5 Sprint 2, the 7 declared cases plus the idempotency guard the plan
 * marks blocking, R3).
 *
 * House pattern: `src/__tests__/e2e/fps-probe-wait.test.ts`. The fake mocks the
 * external dependency (`Page`), never the unit under test, and reaches the real
 * functions via an `as unknown as Page` cast (all of `Page` is not
 * implementable). `evaluate` really runs the in-page callback against stubbed
 * globals — `window`, `requestAnimationFrame`, `setInterval`, `performance` —
 * so the sampler's install/reset/read path is exercised, not simulated.
 *
 * Nothing here depends on wall-clock: `elapsedMs` varies run to run, so only
 * time-INDEPENDENT fields are asserted, plus "no NaN/Infinity anywhere".
 *
 * Collection under vitest is itself part of the proof: a VALUE import of
 * `@playwright/test` in the module under test would break it outright.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";

import {
  DEADLINE_MARKER,
  DEADLINE_SIDECAR_SUFFIX,
  LAG_SAMPLE_CAP,
  LAG_SAMPLER_WINDOW_KEY,
  deadlineSink,
  formatDeadlineMarker,
  measureDeadline,
  readLagSampler,
  startLagSampler,
  summarizeDrift,
  writeDeadlineSidecar,
  type DeadlineRecord,
  type DeadlineSidecar,
} from "../../../e2e/fixtures/deadline-probe";
import { DIAGNOSTICS_DIR } from "../../../e2e/fixtures/runtime-diagnostics";

const BODY_ERROR = new Error(
  "TimeoutError: page.waitForResponse: Timeout 2000ms exceeded",
);
const EVALUATE_ERROR = new Error("Target page has been closed");

interface FakeLagState {
  drifts: number[];
  paints: number;
  last: number;
  reset(): void;
}

interface FakePage {
  page: Page;
  /** The stubbed in-page `window`; the sampler installs its state here. */
  windowStub: Record<string, FakeLagState | undefined>;
  /** How many times the in-page code called `requestAnimationFrame` — a second
   *  rAF loop would double-count `paints` (plan R3). */
  rafCalls: () => number;
  /** Fire the callback the sampler handed to `setInterval`, with the browser
   *  globals re-stubbed so it reads the same monotonic fake clock the install
   *  did. No-op before `startLagSampler`. */
  tickInterval: (times?: number) => void;
}

/** A `Page` whose `evaluate` runs the real in-page callback against stubbed
 *  browser globals, restoring them in a `finally` as the donor test does. */
function makePage(opts: { evaluateRejects?: boolean } = {}): FakePage {
  const windowStub: Record<string, FakeLagState | undefined> = {};
  let rafCalls = 0;
  let clock = 0;
  let intervalCb: (() => void) | null = null;
  const withGlobals = <T,>(run: () => T): T => {
    const globals = globalThis as unknown as Record<string, unknown>;
    const previous = {
      window: globals.window,
      requestAnimationFrame: globals.requestAnimationFrame,
      setInterval: globals.setInterval,
      performance: globals.performance,
    };
    globals.window = windowStub;
    globals.requestAnimationFrame = (): number => {
      rafCalls += 1;
      return 0;
    };
    // Captured, not discarded: the callback IS the drift producer under test.
    globals.setInterval = (callback: () => void): number => {
      intervalCb = callback;
      return 0;
    };
    globals.performance = {
      now: (): number => {
        clock += 1;
        return clock;
      },
    };
    try {
      return run();
    } finally {
      Object.assign(globals, previous);
    }
  };
  const page = {
    evaluate: async (fn: (arg: never) => unknown, arg: never): Promise<unknown> => {
      if (opts.evaluateRejects) throw EVALUATE_ERROR;
      return withGlobals(() => fn(arg));
    },
  } as unknown as Page;
  return {
    page,
    windowStub,
    rafCalls: () => rafCalls,
    tickInterval: (times = 1): void =>
      withGlobals(() => {
        for (let i = 0; i < times; i += 1) intervalCb?.();
      }),
  };
}

/** Resolve `measureDeadline` to its thrown value (or null if it did not throw). */
async function thrownBy(page: Page, body: () => Promise<unknown>): Promise<unknown> {
  return measureDeadline(page, "row1.autoRefreshResponse", 2_000, body)
    .then(() => null)
    .catch((err: unknown) => err);
}

describe("deadline-probe", () => {
  beforeEach(() => deadlineSink.reset("unit"));
  afterEach(() => vi.restoreAllMocks());

  // Case 1 — the met path.
  it("returns the body's value and records outcome=met when the body resolves", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { page } = makePage();
    const value = await measureDeadline(page, "row1.autoRefreshResponse", 2_000, async () => "ok");
    expect(value).toBe("ok");
    expect(deadlineSink.records).toHaveLength(1);
    const record = deadlineSink.records[0];
    expect(record.outcome).toBe("met");
    expect(record.label).toBe("row1.autoRefreshResponse");
    expect(record.budgetMs).toBe(2_000);
    expect(Number.isFinite(record.elapsedMs)).toBe(true);
    expect(record.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  // Case 2 — LOAD-BEARING. The regression guard against a future edit that
  // "helpfully" swallows the rejection to turn a red row green. CI can never
  // observe this: a swallowed rejection looks exactly like a passing test.
  it("re-throws the ORIGINAL error and records outcome=expired when the body rejects", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { page } = makePage();
    const thrown = await thrownBy(page, async () => {
      throw BODY_ERROR;
    });
    expect(thrown).toBe(BODY_ERROR); // identity, not message
    expect(deadlineSink.records).toHaveLength(1);
    expect(deadlineSink.records[0].outcome).toBe("expired");
  });

  // Case 3 — exactly one record and one marker line per call, on BOTH paths.
  it("publishes exactly one record and one marker line on each path", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { page } = makePage();
    await measureDeadline(page, "row4.commitChip", 3_000, async () => 1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(deadlineSink.records).toHaveLength(1);

    await thrownBy(page, async () => {
      throw BODY_ERROR;
    });
    expect(log).toHaveBeenCalledTimes(2);
    expect(deadlineSink.records).toHaveLength(2);
    expect(String(log.mock.calls[1][0])).toContain("outcome=expired");
  });

  // Case 4 — a page-closed evaluate failure must not mask the caller's error.
  it("zeroes the lag summary when evaluate rejects, without masking the caller's error", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { page } = makePage({ evaluateRejects: true });
    await expect(readLagSampler(page)).resolves.toEqual({
      driftMaxMs: 0,
      driftP95Ms: 0,
      paints: 0,
      samples: 0,
      p95Basis: "max", // EBATT-381: 0 samples is below the floor of 20.
    });

    const thrown = await thrownBy(page, async () => {
      throw BODY_ERROR;
    });
    expect(thrown).toBe(BODY_ERROR); // the evaluate failure did NOT replace it
    expect(deadlineSink.records[0].lag.samples).toBe(0);
  });

  // Case 5 — degenerate input never yields NaN or Infinity.
  it("summarizeDrift is total: zeros for empty input, no NaN/Infinity for degenerate input", () => {
    expect(summarizeDrift([], 0)).toEqual({
      driftMaxMs: 0,
      driftP95Ms: 0,
      paints: 0,
      samples: 0,
      p95Basis: "max",
    });
    const inputs: readonly number[][] = [
      [],
      [0],
      [4.25],
      [-1, -50],
      [Number.NaN, 3],
      [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
      [Number.MAX_VALUE, 1],
    ];
    const paintValues = [0, -3, Number.NaN, Number.POSITIVE_INFINITY, 9.7];
    for (const samples of inputs) {
      for (const paints of paintValues) {
        const summary = summarizeDrift(samples, paints);
        // EBATT-381: the totality guarantee is scoped to the NUMERIC fields —
        // `p95Basis` is a string label, and `Number.isFinite("max")` is false.
        // Narrowed rather than deleted: this loop IS the guard that
        // `deadline-probe.ts:112-114` names, and it must keep covering every
        // numeric field a future edit adds.
        const { p95Basis, ...numeric } = summary;
        for (const field of Object.values(numeric)) {
          expect(Number.isFinite(field)).toBe(true);
        }
        expect(p95Basis === "p95" || p95Basis === "max").toBe(true);
        expect(summary.paints).toBeGreaterThanOrEqual(0);
        expect(summary.samples).toBeGreaterThanOrEqual(0);
      }
    }
    // NaN/Infinity are dropped, negatives are dropped, 9.7 paints floors to 9.
    expect(summarizeDrift([Number.NaN, 3], 9.7)).toEqual({
      driftMaxMs: 3,
      driftP95Ms: 3,
      paints: 9,
      samples: 1,
      p95Basis: "max", // 1 sample: driftP95Ms IS driftMaxMs, and says so.
    });
  });

  // Case 6 — p95 by nearest rank, hand-checked: ceil(0.95 × 20) − 1 = 18 ⇒ sorted[18] = 19.
  it("computes p95 by nearest rank against a hand-checked fixture", () => {
    const samples = Array.from({ length: 20 }, (_, i) => 20 - i); // 20..1, unsorted
    expect(summarizeDrift(samples, 7)).toEqual({
      driftMaxMs: 20,
      driftP95Ms: 19,
      paints: 7,
      samples: 20,
      // EBATT-381: n = 20 is the FIRST n at which p95 is not the maximum, which
      // is exactly why 19 !== 20 above. This is the one case in this file that
      // earns the "p95" label.
      p95Basis: "p95",
    });
  });

  // Case 7 — the marker format Sprint 6 parses.
  it("formats a marker line with the pinned key set and no NaN/Infinity", () => {
    const line = formatDeadlineMarker("auto-update", {
      label: "row1.autoRefreshResponse",
      budgetMs: 2_000,
      elapsedMs: Number.NaN,
      outcome: "expired",
      lag: summarizeDrift([1.24, 88.6], 4),
    });
    expect(line.startsWith(DEADLINE_MARKER)).toBe(true);
    for (const key of [
      "spec=auto-update",
      "label=row1.autoRefreshResponse",
      "budgetMs=",
      "elapsedMs=",
      "outcome=expired",
      "paints=4",
      "driftP95Ms=88.6",
      "driftMaxMs=88.6",
      "samples=2",
      "p95Basis=max",
    ]) {
      expect(line).toContain(key);
    }
    expect(line).not.toMatch(/NaN|Infinity/);
    // EBATT-381: the new key is APPENDED, never inserted. Sprint 6 parses these
    // lines out of the job log, so position — not just presence — is pinned.
    expect(line.indexOf("p95Basis=")).toBeGreaterThan(line.indexOf("samples="));
    expect(line.endsWith("p95Basis=max")).toBe(true);
  });

  // Case 8 (plan R3, blocking) — a second install would double-count `paints`.
  it("startLagSampler is idempotent: a second call resets instead of re-installing", async () => {
    const { page, windowStub, rafCalls } = makePage();
    await startLagSampler(page);
    expect(rafCalls()).toBe(1);
    const installed = windowStub[LAG_SAMPLER_WINDOW_KEY];
    expect(installed).toBeDefined();

    installed!.paints = 12;
    installed!.drifts.push(7);
    await startLagSampler(page);
    expect(rafCalls()).toBe(1); // no second rAF loop
    expect(windowStub[LAG_SAMPLER_WINDOW_KEY]).toBe(installed); // same state object
    expect(installed!.paints).toBe(0); // reset() ran
    expect(installed!.drifts).toEqual([]);

    // And the read path drains what the sampler collected, then resets it.
    installed!.paints = 5;
    installed!.drifts.push(10, 20);
    await expect(readLagSampler(page)).resolves.toEqual({
      driftMaxMs: 20,
      driftP95Ms: 20,
      paints: 5,
      samples: 2,
      // 2 samples: driftP95Ms === driftMaxMs above is the floor's whole point.
      p95Basis: "max",
    });
    expect(installed!.paints).toBe(0);
    expect(installed!.drifts).toEqual([]);
  });

  // Case 9 (Sprint 2 review, blocking) — the in-page drift PRODUCER, the only
  // code that creates a sample and so the sole origin of spec §2.4's L_p95 and
  // L_max. Unobservable in CI for the same reason as case 2: a systematically
  // wrong drift looks exactly like a right one in every artefact Sprint 6
  // downloads, and a wrong L_p95 flips a row between C3 and C4 at the
  // pre-committed 250 ms threshold. Pinned here on hand-checked arithmetic.
  it("records drift as actual minus expected, clamped at 0 for an on-time or early tick", async () => {
    const { page, windowStub, tickInterval } = makePage();
    await startLagSampler(page);
    const state = windowStub[LAG_SAMPLER_WINDOW_KEY]!;

    // The fake clock advances 1 ms per performance.now(), so each tick lands
    // ~49 ms EARLY against the 50 ms period: 1 − 50 = −49, clamped to 0.
    // Never a negative — a negative would deflate p95 toward the C1 verdict.
    tickInterval(3);
    expect(state.drifts).toEqual([0, 0, 0]);

    // A LATE tick. The fake clock is a counter, not a wall clock, so "the
    // previous sample was taken 200 ms ago" is expressed by rewinding `last`.
    // drift = (last + 1) − (last − 200) − 50 = 151, hand-checked: this is the
    // assertion an inverted subtraction or a dropped `− intervalMs` fails.
    state.last -= 200;
    tickInterval();
    expect(state.drifts).toEqual([0, 0, 0, 151]);

    // Every sample the producer emits stays finite and non-negative, which is
    // what summarizeDrift's filter assumes about its input.
    expect(state.drifts.every((d) => Number.isFinite(d) && d >= 0)).toBe(true);
  });

  // Case 10 (Sprint 2 review, blocking) — LAG_SAMPLE_CAP. Without the bound an
  // unbounded array grows inside a 30 000 ms stray wait, the exact leak the
  // constant exists to prevent; the window must keep advancing regardless, or
  // the first post-cap sample would absorb the whole capped span.
  it("stops appending drift samples at LAG_SAMPLE_CAP while the window keeps advancing", async () => {
    const { page, windowStub, tickInterval } = makePage();
    await startLagSampler(page);
    const state = windowStub[LAG_SAMPLER_WINDOW_KEY]!;

    tickInterval(LAG_SAMPLE_CAP + 25);
    expect(state.drifts).toHaveLength(LAG_SAMPLE_CAP);

    const lastAtCap = state.last;
    tickInterval(5);
    expect(state.drifts).toHaveLength(LAG_SAMPLE_CAP); // still capped
    expect(state.last).toBeGreaterThan(lastAtCap); // but `last` still advances
  });
});

/**
 * Cases 11-13 (EBATT-375 Sprint 3) — the WRITE PATH, against a real temp
 * filesystem, exactly as `e2e/fixtures/runtime-diagnostics.test.ts:139-151`
 * drives `writeDiagnostics`. This is the whole reason the sidecar writer lives in
 * the pure module rather than in `deadline-probe.fixture.ts`: a write failure in
 * CI yields an EMPTY artifact, which spec §8.A A1 calls indistinguishable from
 * not attaching at all, and a writer inside a `.fixture.ts` can never be reached
 * by vitest.
 */
describe("writeDeadlineSidecar (real filesystem)", () => {
  let sandbox: string;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    sandbox = mkdtempSync(join(tmpdir(), "ebatt375-"));
    process.chdir(sandbox);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(sandbox, { recursive: true, force: true });
  });

  const recordOf = (label: string): DeadlineRecord => ({
    label,
    budgetMs: 2_000,
    elapsedMs: 2_004,
    outcome: "expired",
    // samples: 39 >= MIN_HONEST_P95_SAMPLES, so this figure is a genuine p95 —
    // and 12.5 !== 88.6 is what that looks like.
    lag: {
      driftMaxMs: 88.6,
      driftP95Ms: 12.5,
      paints: 41,
      samples: 39,
      p95Basis: "p95",
    },
  });

  const readSidecars = (): { name: string; parsed: DeadlineSidecar }[] =>
    readdirSync(join(sandbox, DIAGNOSTICS_DIR)).map((name) => ({
      name,
      parsed: JSON.parse(
        readFileSync(join(sandbox, DIAGNOSTICS_DIR, name), "utf-8"),
      ) as DeadlineSidecar,
    }));

  // Case 11 — directory creation plus a lossless round-trip.
  it("creates the diagnostics directory when absent and round-trips the sidecar", () => {
    const sidecar: DeadlineSidecar = {
      specFile: "e2e/design-studio/auto-update.runtime.spec.ts",
      testTitle: "[S4-A] auto-update R1–R4 against the live Worker runtime",
      records: [recordOf("row1.autoRefreshResponse")],
    };

    writeDeadlineSidecar(sidecar);

    const written = readSidecars();
    expect(written).toHaveLength(1);
    expect(written[0].name.endsWith(DEADLINE_SIDECAR_SUFFIX)).toBe(true);
    // Deep equality covers specFile, the byte-verbatim testTitle and every
    // DeadlineRecord field including the nested LagSummary — the fields spec
    // §2.4's C1-C4 classification consumes.
    expect(written[0].parsed).toEqual(sidecar);
  });

  // Case 12 — an empty sidecar is still written. "Opted in but never reached the
  // deadline" and "never opted in" are different findings; only an unconditional
  // write lets Sprint 6 tell them apart.
  it("writes a sidecar even when no record was collected", () => {
    writeDeadlineSidecar({
      specFile: "e2e/design-studio/drag-edit.runtime.spec.ts",
      testTitle: "[S6-G1..G5] drag moves a unit",
      records: [],
    });

    const written = readSidecars();
    expect(written).toHaveLength(1);
    expect(written[0].parsed.records).toEqual([]);
  });

  // Case 13 — byte fidelity, mirroring runtime-diagnostics.test.ts:177-178. Two
  // titles differing only in whitespace must not silently overwrite each other.
  it("does not collide [§8.A #3] with [§8.A#3] and keeps testTitle byte-verbatim", () => {
    const spaced = "[§8.A #3] x";
    const unspaced = "[§8.A#3] x";

    writeDeadlineSidecar({ specFile: "e2e/a.runtime.spec.ts", testTitle: spaced, records: [] });
    writeDeadlineSidecar({ specFile: "e2e/a.runtime.spec.ts", testTitle: unspaced, records: [] });

    const written = readSidecars();
    expect(written).toHaveLength(2);
    expect(written.map((w) => w.parsed.testTitle).sort()).toEqual(
      [unspaced, spaced].sort(),
    );
  });
});
