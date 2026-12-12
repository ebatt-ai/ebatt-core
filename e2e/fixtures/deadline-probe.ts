/**
 * EBATT-375 Sprint 2 (spec §4.2) — axis 2: the deadline / main-thread-lag
 * instrument core.
 *
 * EBATT-375 ships a MEASUREMENT, not a fix. Four registry rows and both
 * `ebatt-306-dc-send` strays expire a deadline for unknown reasons. This module
 * wraps one such deadline, times it, and records how the main thread behaved
 * inside the window (`paints` = the `P_n` of spec §2.4, `driftP95Ms` = its
 * `L_p95`) so Sprint 6 can classify each row against the rule pre-committed in
 * spec §2.4 instead of by assertion. It ships NO consumer: Sprint 3's
 * `deadline-probe.fixture.ts` is its first caller.
 *
 * Three house rules in `.claude/rules/quality-gates.md` look violated here and
 * are not. All three are deliberate; none may be "tidied" away:
 *
 * 1. `console.log` — the ban targets PRODUCTION code. This is Playwright test
 *    infrastructure under `e2e/`, never bundled into a Worker, and the marker
 *    line it prints IS the deliverable Sprint 6 greps out of the CI job log
 *    (`fps-probe-wait.ts:12-15` precedent).
 * 2. The bare `catch {}` around every `page.evaluate` — swallowing an evaluate
 *    failure is REQUIRED so a closed/crashed page reports zeros instead of
 *    masking the real failure re-thrown by `measureDeadline`. A read failure
 *    must never convert a captured failure into an uncaptured one.
 * 3. Module-level mutable state (`deadlineSink`) — safe ONLY because
 *    `playwright.preview.config.ts` sets `workers: 1` (:46),
 *    `fullyParallel: false` (:43) and `retries: 0` (:45), so instrumented tests
 *    run sequentially in one process and Sprint 3's fixture brackets each test
 *    with `reset()`/`drain()`. This stops being true the moment someone raises
 *    `workers` — change the channel then, do not keep the assumption.
 *
 * The import form is `import type` rather than `import { type Page }`: a VALUE
 * import of `@playwright/test` breaks vitest collection (`fps-probe-wait.ts:21-26`,
 * `auth-redirect.ts:19`), and `src/__tests__/e2e/deadline-probe.test.ts` drives
 * this module from vitest. `Page` is used only as a type, so behaviour is
 * identical.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Page } from "@playwright/test"; // type-only ⇒ erased; safe under vitest (node)

// EBATT-375 Sprint 3 (spec §4.3): the directory and the basename digest are
// IMPORTED from EBATT-354's pure module, never re-derived here. Re-deriving
// either would let the two writers drift apart silently — a sidecar landing
// outside the uploaded artifact directory, or a basename that collides where
// `sanitizeReportFilename`'s byte-verbatim digest does not
// (runtime-diagnostics.ts:114-135). Spec §7.3 forbids MODIFYING that module;
// importing from it is exactly what §4.3 prescribes.
import { DIAGNOSTICS_DIR, sanitizeReportFilename } from "./runtime-diagnostics";

/** Grep anchor for the per-deadline line in a CI job log (mirrors FPS_THROUGHPUT_MARKER). */
export const DEADLINE_MARKER = "[DEADLINE]";

/** Poll period of the in-page drift sampler. Drift = actual − expected interval. */
export const LAG_SAMPLE_INTERVAL_MS = 50;

/** Bound on the in-page drift array (≈250 s at 50 ms). An unbounded array inside
 *  a 30 000 ms stray wait is a real leak. */
export const LAG_SAMPLE_CAP = 5000;

/** Window key the in-page sampler installs itself under (mirrors FPS_PROBE_WINDOW_KEY). */
export const LAG_SAMPLER_WINDOW_KEY = "__EBATT_DEADLINE_LAG__";

/**
 * EBATT-381 Sprint 1 (spec §4.2) — the smallest sample count at which nearest-rank
 * p95 is not simply the maximum.
 * `p95Index = Math.min(n - 1, Math.max(0, Math.ceil(0.95 * n) - 1))` yields
 * `n - 1` for every n from 1 to 19; n = 20 is the first n where it does not.
 * A 150 ms window at LAG_SAMPLE_INTERVAL_MS = 50 yields n <= 3, so short-window
 * readings are ALWAYS maxima and must be labelled as such.
 */
export const MIN_HONEST_P95_SAMPLES = 20;

/** What `driftP95Ms` actually is for this summary. Never inferred by a reader. */
export type P95Basis = "p95" | "max";

export interface LagSummary {
  /** Main-thread timer drift, ms. */
  driftMaxMs: number;
  driftP95Ms: number;
  /** rAF callbacks observed inside the window — the `P_n` of spec §2.4. */
  paints: number;
  /** Samples actually taken; 0 means the sampler never armed (report, do not infer). */
  samples: number;
  /** "p95" only when samples >= MIN_HONEST_P95_SAMPLES; "max" otherwise. */
  p95Basis: P95Basis;
}

export interface DeadlineRecord {
  /** Stable id, e.g. "row1.autoRefreshResponse". Never a line number. */
  label: string;
  /** The budget as authored, ms — the `B` of spec §2.4. */
  budgetMs: number;
  /** Elapsed to satisfaction or expiry, ms — the `E` of spec §2.4. */
  elapsedMs: number;
  outcome: "met" | "expired";
  lag: LagSummary;
}

/** Hand-off channel to Sprint 3's sidecar writer. Additive to spec §4.2, which
 *  declares the API but not how a record reaches the fixture. */
export interface DeadlineSink {
  /** Spec label stamped into every marker line; Sprint 3's fixture sets it per test. */
  spec: string;
  /** Records collected since the last reset, in call order. */
  records: DeadlineRecord[];
  /** Begin a fresh collection window (fixture setup). */
  reset(spec: string): void;
  /** Return a copy of the records and clear the buffer (fixture teardown). */
  drain(): DeadlineRecord[];
}

export const deadlineSink: DeadlineSink = {
  spec: "unknown",
  records: [],
  reset(spec: string): void {
    this.spec = spec;
    this.records = [];
  },
  drain(): DeadlineRecord[] {
    const drained = [...this.records];
    this.records = [];
    return drained;
  },
};

/** Round to 1 decimal, falling back to the input when scaling would overflow to
 *  Infinity — no NUMERIC field of a LagSummary may ever be NaN or Infinity.
 *  (`p95Basis` is a string label, so the sentence is scoped to the numbers.) */
function round1(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Number.isFinite(rounded) ? rounded : value;
}

function safeRound(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** Pure: p95 by nearest-rank, max, both zero-safe. Never throws, never NaN/Infinity. */
export function summarizeDrift(
  samples: readonly number[],
  paints: number,
): LagSummary {
  const clean = samples
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  const n = clean.length;
  const p95Index = Math.min(n - 1, Math.max(0, Math.ceil(0.95 * n) - 1));
  return {
    driftMaxMs: n === 0 ? 0 : round1(clean[n - 1]),
    driftP95Ms: n === 0 ? 0 : round1(clean[p95Index]),
    paints: Number.isFinite(paints) && paints > 0 ? Math.floor(paints) : 0,
    samples: n,
    p95Basis: n >= MIN_HONEST_P95_SAMPLES ? "p95" : "max",
  };
}

/**
 * EBATT-381 Sprint 1 (spec §4.2) — pool several windows' raw samples into one
 * summary so a real p95 becomes reachable without touching the thread under
 * study (plan §7 DP 8 arm (b)). `paints` sums; the caller states the pooling
 * scope in the field NAME it publishes under, never in prose.
 *
 * Each window's `paints` is floored BEFORE the sum so one non-finite `paints`
 * cannot poison the total into NaN ahead of `summarizeDrift`'s own clamp; the
 * resulting double-floor is idempotent and intentional. Sample filtering is
 * delegated, so pooled samples get exactly the finite/non-negative filter
 * unpooled ones do.
 *
 * The append is an explicit loop rather than `pooled.push(...w.samples)`:
 * LAG_SAMPLE_CAP is 5000 PER WINDOW and the window count is unbounded, so a
 * spread-apply is an argument-count risk at the tail for no benefit.
 */
export function poolDrift(
  windows: readonly { samples: readonly number[]; paints: number }[],
): LagSummary {
  const pooled: number[] = [];
  let paints = 0;
  for (const window of windows) {
    for (const sample of window.samples) {
      pooled.push(sample);
    }
    paints +=
      Number.isFinite(window.paints) && window.paints > 0
        ? Math.floor(window.paints)
        : 0;
  }
  return summarizeDrift(pooled, paints);
}

/** Pure: one machine-readable log line. Format is load-bearing (unit-pinned) —
 *  Sprint 6 parses these lines out of the job log. EBATT-381 Sprint 1 APPENDS
 *  `p95Basis=` after `samples=`; the preceding key order is never reordered, and
 *  a new key only ever goes on the end. `p95Basis`'s values ("p95"/"max") are
 *  single whitespace-free tokens, so they need no escaping. */
export function formatDeadlineMarker(spec: string, record: DeadlineRecord): string {
  return (
    `${DEADLINE_MARKER} spec=${spec} label=${record.label} ` +
    `outcome=${record.outcome} ` +
    `budgetMs=${safeRound(record.budgetMs)} ` +
    `elapsedMs=${safeRound(record.elapsedMs)} ` +
    `paints=${record.lag.paints} ` +
    `driftP95Ms=${record.lag.driftP95Ms} ` +
    `driftMaxMs=${record.lag.driftMaxMs} ` +
    `samples=${record.lag.samples} ` +
    `p95Basis=${record.lag.p95Basis}`
  );
}

interface LagState {
  drifts: number[];
  paints: number;
  last: number;
  reset(): void;
}

/** Install the in-page sampler (rAF counter + setInterval drift probe) under
 *  LAG_SAMPLER_WINDOW_KEY. Idempotent: a second call resets the existing state
 *  rather than installing a second rAF loop, which would double-count `paints`
 *  and silently corrupt the C1/C3 discriminator of spec §2.4. A navigation wipes
 *  `window`, so the next call re-installs. */
export async function startLagSampler(page: Page): Promise<void> {
  try {
    await page.evaluate(
      ({ key, intervalMs, cap }: { key: string; intervalMs: number; cap: number }) => {
        const store = window as unknown as Record<string, LagState | undefined>;
        const existing = store[key];
        if (existing) {
          existing.reset();
          return;
        }
        const state: LagState = {
          drifts: [],
          paints: 0,
          last: performance.now(),
          reset(): void {
            this.drifts = [];
            this.paints = 0;
            this.last = performance.now();
          },
        };
        store[key] = state;
        const tick = (): void => {
          state.paints += 1;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        setInterval(() => {
          const now = performance.now();
          if (state.drifts.length < cap) {
            state.drifts.push(Math.max(0, now - state.last - intervalMs));
          }
          state.last = now;
        }, intervalMs);
      },
      {
        key: LAG_SAMPLER_WINDOW_KEY,
        intervalMs: LAG_SAMPLE_INTERVAL_MS,
        cap: LAG_SAMPLE_CAP,
      },
    );
  } catch {
    // Page closed/crashed: an install failure must never convert a captured
    // failure into an uncaptured one. readLagSampler reports zeros instead.
  }
}

/** Read and reset the sampler. Returns a zeroed LagSummary if the page closed or
 *  the sampler never armed — reported, never inferred from. */
export async function readLagSampler(page: Page): Promise<LagSummary> {
  try {
    const snapshot = await page.evaluate((key: string) => {
      const store = window as unknown as Record<string, LagState | undefined>;
      const state = store[key];
      const drifts = state ? [...state.drifts] : [];
      const paints = state ? state.paints : 0;
      state?.reset();
      return { drifts, paints };
    }, LAG_SAMPLER_WINDOW_KEY);
    return summarizeDrift(snapshot.drifts, snapshot.paints);
  } catch {
    // Page closed/crashed: zeros, so the caller's real error survives intact.
    return summarizeDrift([], 0);
  }
}

/** Build the record, park it on the sink and emit exactly one marker line.
 *  Called on BOTH the met and the expired path — never zero, never twice. */
async function publish(
  page: Page,
  label: string,
  budgetMs: number,
  elapsedMs: number,
  outcome: DeadlineRecord["outcome"],
): Promise<void> {
  const lag = await readLagSampler(page);
  const record: DeadlineRecord = { label, budgetMs, elapsedMs, outcome, lag };
  deadlineSink.records.push(record);
  console.log(formatDeadlineMarker(deadlineSink.spec, record));
}

/**
 * Wrap one deadline. Runs `body`, times it, captures lag, and returns the record
 * via `deadlineSink`.
 *
 * LOAD-BEARING: `body`'s rejection is RE-THROWN after the record is built. This
 * helper exists to make a failure measurable, NEVER to make it pass — the exact
 * contract `fps-probe-wait.ts:38-41` states. A swallowed rejection would turn a
 * red row green while the product is broken, which is the dishonesty this
 * program exists to remove. CI cannot observe this property (a swallowed
 * rejection is indistinguishable from a passing test), so it is pinned by
 * `src/__tests__/e2e/deadline-probe.test.ts` on error IDENTITY.
 */
export async function measureDeadline<T>(
  page: Page,
  label: string,
  budgetMs: number,
  body: () => Promise<T>,
): Promise<T> {
  await startLagSampler(page);
  const startedAt = Date.now();
  try {
    const value = await body();
    await publish(page, label, budgetMs, Date.now() - startedAt, "met");
    return value;
  } catch (err) {
    await publish(page, label, budgetMs, Date.now() - startedAt, "expired");
    throw err; // LOAD-BEARING: the row stays RED. See the block comment above.
  }
}

/** Suffix distinguishing a deadline sidecar from EBATT-354's DiagnosticReport in
 *  the same directory. Sprint 6 globs on it. */
export const DEADLINE_SIDECAR_SUFFIX = ".deadlines.json";

export interface DeadlineSidecar {
  /** Repo-relative, matching the `specFile` form the EBATT-347 registry joins on. */
  specFile: string;
  /** BYTE-VERBATIM test title — never normalized (runtime-diagnostics.ts:114-124). */
  testTitle: string;
  records: DeadlineRecord[];
}

/**
 * Flush one sidecar to `<DIAGNOSTICS_DIR>/<sanitized-title>.deadlines.json`.
 *
 * Lives in this pure module, not in Sprint 3's `deadline-probe.fixture.ts`, for
 * the reason EBATT-354 split `writeDiagnostics` out the same way
 * (`runtime-diagnostics.ts:10-23`): a writer inside a `.fixture.ts` value-imports
 * `@playwright/test` transitively and can therefore never be driven by vitest, so
 * a silent write failure would only surface three sprints downstream. Spec §8.A A1
 * calls an empty artifact "indistinguishable from not attaching" — that is the
 * failure mode `src/__tests__/e2e/deadline-probe.test.ts` cases 11-13 close.
 *
 * Two properties are load-bearing:
 *
 * 1. The directory is created when absent, mirroring `writeDiagnostics:166-170` —
 *    a sidecar can be written before Playwright's JSON reporter creates it.
 * 2. The write is UNCONDITIONAL, including `records: []`. An empty array is
 *    evidence ("the test opted in but never reached the wrapped deadline"); an
 *    ABSENT file is ambiguous between that and "the spec never opted in", and
 *    Sprint 6 can only tell them apart if we always write.
 *
 * No cap and no truncation: row 4 emits at most 5 records and row 8 (Sprint 4)
 * at most ~8, so there is no `MAX_EVENTS_PER_REPORT`-class size risk to bound.
 * An invented cap would need its own truncation marker to stay honest.
 */
export function writeDeadlineSidecar(sidecar: DeadlineSidecar): void {
  const dir = resolve(process.cwd(), DIAGNOSTICS_DIR);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const target = join(
    dir,
    `${sanitizeReportFilename(sidecar.testTitle)}${DEADLINE_SIDECAR_SUFFIX}`,
  );
  writeFileSync(target, JSON.stringify(sidecar, null, 2), "utf-8");
}
