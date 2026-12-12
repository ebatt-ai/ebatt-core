/**
 * EBATT-383 Sprint 1 — contract proof for `e2e/fixtures/stall-bucket.ts`
 * (spec §5 Sprint 1's six declared cases, S1-1..S1-6).
 *
 * House pattern: `src/__tests__/e2e/scene-attribution.test.ts`. Nothing here depends on
 * wall-clock; every number asserted on is a literal this file supplies. The sidecar case
 * writes to a REAL filesystem in a `mkdtemp` sandbox rather than to a mock.
 *
 * Collection under vitest is itself part of the proof: the module under test carries no
 * `@playwright/test` import of any kind, so vitest drives it directly. S1-6 asserts that
 * mechanically rather than by assertion-in-prose.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CATEGORY_BUCKETS,
  STALL_BUCKET_MARKER,
  STALL_BUCKET_SIDECAR_SUFFIX,
  TOP_SLICE_CAP,
  bucketOf,
  createStallBucketReducer,
  formatStallBucketMarker,
  writeStallBucketSidecar,
  type StallBucketSidecar,
  type StallBucketTotals,
  type TraceEvent,
} from "../../../e2e/fixtures/stall-bucket";
import { DIAGNOSTICS_DIR } from "../../../e2e/fixtures/runtime-diagnostics";

const ZERO_TOTALS: StallBucketTotals = {
  totalMs: 0,
  scriptMs: 0,
  gcMs: 0,
  rasterMs: 0,
  otherMs: 0,
  gpuMs: 0,
  byProcess: {},
  topSlices: [],
  ignoredEvents: 0,
  eventsSeen: 0,
  dataLossOccurred: false,
  openSlicesPruned: 0,
};

describe("bucketOf (total, precedence-declared classifier)", () => {
  it("S1-1: every CATEGORY_BUCKETS entry classifies to its declared bucket", () => {
    // Iterating the table itself, not a hand-copied list: a future added row cannot
    // escape this case by being forgotten here.
    expect(CATEGORY_BUCKETS.length).toBeGreaterThan(0);
    for (const [category, bucket] of CATEGORY_BUCKETS) {
      expect(bucketOf(category), `${category} must classify as ${bucket}`).toBe(bucket);
    }
  });

  it("S1-2: the TABLE decides precedence, not the slice's own field order", () => {
    // `toplevel` appears in the table AFTER the GC category, so GC wins regardless of
    // where Chromium happens to place it in the comma-joined `cat`.
    expect(bucketOf("toplevel,disabled-by-default-v8.gc")).toBe("gc");
    expect(bucketOf("disabled-by-default-v8.gc,toplevel")).toBe("gc");
    // Mirror: `gpu` outranks `v8.execute` in the table, in either input order.
    expect(bucketOf("v8.execute,gpu")).toBe("gpu");
    expect(bucketOf("gpu,v8.execute")).toBe("gpu");
  });

  it("S1-3: is total — unmatched and malformed input yield `other` and never throw", () => {
    const inputs: unknown[] = ["nonsense-category", "", undefined, null, 42, {}, [], NaN];
    for (const input of inputs) {
      expect(() => bucketOf(input)).not.toThrow();
      expect(bucketOf(input), `${String(input)} must fall through to "other"`).toBe("other");
    }
    // A substring of a table entry is NOT a member of the comma-joined list.
    expect(bucketOf("gpu-rasterization")).toBe("other");
  });
});

describe("formatStallBucketMarker (byte-pinned log line)", () => {
  const SPEC = "ebatt-383-stall-bucket";

  it("S1-4: emits the exact field order and single-space separators Sprint 6 parses", () => {
    const totals: StallBucketTotals = {
      ...ZERO_TOTALS,
      totalMs: 41230,
      scriptMs: 9104,
      gcMs: 1877,
      rasterMs: 6620,
      otherMs: 2520,
      gpuMs: 21109,
      ignoredEvents: 311,
      eventsSeen: 184220,
    };
    const line = formatStallBucketMarker(SPEC, 4, "traced", totals, 9, "exhausted");
    // Byte-exact on purpose: this line IS the artifact grepped out of the CI job log, and
    // `gpuMs` precedes `otherMs` here while `StallBucketTotals` declares them the other
    // way round. A transcription of the interface order would fail exactly here.
    expect(line).toBe(
      `[STALL_BUCKET] spec=${SPEC} row=4 leg=traced totalMs=41230 scriptMs=9104 ` +
        `gcMs=1877 rasterMs=6620 gpuMs=21109 otherMs=2520 events=184220 ignored=311 ` +
        `dataLoss=false grantedCats=9 outcome=exhausted`,
    );
    expect(line.startsWith(STALL_BUCKET_MARKER)).toBe(true);
    expect(line).toBe(line.trim());
    expect(line.split("\n")).toHaveLength(1);
  });

  it("S1-4: renders non-finite numeric fields as 0 — never NaN or Infinity", () => {
    const line = formatStallBucketMarker(
      SPEC,
      6,
      "untraced",
      {
        ...ZERO_TOTALS,
        totalMs: Number.NaN,
        scriptMs: Number.POSITIVE_INFINITY,
        gcMs: Number.NEGATIVE_INFINITY,
        eventsSeen: Number.NaN,
        dataLossOccurred: true,
      },
      Number.NaN,
      "completed",
    );
    expect(line).not.toContain("NaN");
    expect(line).not.toContain("Infinity");
    expect(line).toContain("row=6 leg=untraced totalMs=0 scriptMs=0 gcMs=0");
    expect(line).toContain("dataLoss=true grantedCats=0 outcome=completed");
  });
});

const MODULE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../e2e/fixtures/stall-bucket.ts",
);

describe("vitest-taint guard", () => {
  it("S1-6: carries no @playwright/test import of any kind", () => {
    const source = readFileSync(MODULE_PATH, "utf-8");
    // Match import STATEMENTS only. A bare substring check false-positives on the
    // docblock, which names the module it must not import — the
    // `scene-attribution.test.ts` case 8 idiom.
    const imported = [
      ...source.matchAll(/^\s*import\b[^;]*?from\s+["']([^"']+)["']/gm),
    ].map((m) => m[1]);
    expect(imported).not.toContain("@playwright/test");
    expect(imported.every((m) => m.startsWith("node:") || m.startsWith("."))).toBe(true);
    // Stricter than deadline-probe.ts's erased `import type` — this module is driven by
    // vitest directly, like paint-timeline.ts and scene-attribution.ts.
    expect(source).not.toMatch(/^\s*import\s+type\s[^;]*@playwright\/test/m);
    // W5 (EBATT-381 Sprint 3): a BARE side-effect import carries no `from` clause and is
    // matched by NEITHER pattern above. Sprint 3 of THIS spec puts a Playwright-importing
    // sibling directly beside this module, so the gap stays closed.
    expect(source).not.toMatch(/^\s*import\s+["']@playwright\/test["']/m);
    // DIAGNOSTICS_DIR is imported, never re-derived: a second derivation drifts silently
    // and lands the sidecar outside the uploaded artifact directory (spec §4.1).
    expect(source).not.toContain("e2e-results");
  });
});

describe("writeStallBucketSidecar (real filesystem)", () => {
  let sandbox: string;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    sandbox = mkdtempSync(join(tmpdir(), "ebatt383-"));
    process.chdir(sandbox);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(sandbox, { recursive: true, force: true });
  });

  const sidecarOf = (testTitle: string): StallBucketSidecar => ({
    specFile: "e2e/design-studio/ebatt-383-stall-bucket.runtime.spec.ts",
    testTitle,
    row: 4,
    requestedCategories: CATEGORY_BUCKETS.map(([category]) => category),
    grantedCategories: [],
    traced: ZERO_TOTALS,
    untracedBlockedMs: 0,
    untracedLongTasks: 0,
    untracedElapsedMs: 0,
    tracedBlockedMs: 0,
    tracedLongTasks: 0,
    tracedElapsedMs: 0,
    fidelityRatio: null,
    perturbationRatio: null,
    tracedOutcome: "exhausted",
    untracedOutcome: "exhausted",
  });

  const readAll = (): { name: string; parsed: StallBucketSidecar }[] =>
    readdirSync(join(sandbox, DIAGNOSTICS_DIR)).map((name) => ({
      name,
      parsed: JSON.parse(
        readFileSync(join(sandbox, DIAGNOSTICS_DIR, name), "utf-8"),
      ) as StallBucketSidecar,
    }));

  it("S1-5: creates the diagnostics directory when absent and writes an all-zero traced summary", () => {
    expect(existsSync(join(sandbox, DIAGNOSTICS_DIR))).toBe(false);
    // An absent file is ambiguous between "armed, observed nothing" and "never armed";
    // an empty one is evidence.
    writeStallBucketSidecar(sidecarOf("row 4 observed nothing"));
    const [written] = readAll();
    expect(written.parsed.traced.totalMs).toBe(0);
    expect(written.parsed.traced.topSlices).toEqual([]);
    expect(written.parsed.grantedCategories).toEqual([]);
  });

  it("S1-5: sanitizes the filename only — the JSON body keeps the title byte-verbatim", () => {
    const title = "stall bucket [§8.A #3] — row 4";
    writeStallBucketSidecar(sidecarOf(title));
    const [written] = readAll();
    expect(written.name.endsWith(STALL_BUCKET_SIDECAR_SUFFIX)).toBe(true);
    expect(written.name.slice(0, -STALL_BUCKET_SIDECAR_SUFFIX.length)).toMatch(
      /^[A-Za-z0-9._-]+$/,
    );
    expect(written.parsed.testTitle).toBe(title);
  });
});

/**
 * EBATT-383 Sprint 2 — `createStallBucketReducer`, cases S2-1..S2-8.
 *
 * Times below are in µs, because that is what a Chromium trace event carries; every
 * assertion is in ms, because that is what `StallBucketTotals` declares. Durations are
 * whole multiples of 1000 µs so that the partition identities (S2-4, S2-7) are exercised
 * on the accounting rather than on `safeRound`'s tie-breaking.
 *
 * S2-1 is asserted TWICE, in both arrival orders. That is the point of the case: the spec's
 * sketch and the Sprint 2 plan disagree about which order Chromium emits `ph:"X"` in, the
 * question cannot be settled in a container with no launchable browser, and the reducer is
 * therefore written not to care. Pinning only one order would leave the other untested and
 * the disagreement unresolved.
 */
describe("createStallBucketReducer (streaming self-time fold)", () => {
  const ev = (
    ph: string,
    cat: string,
    name: string,
    ts: number,
    dur: number,
    pid = 1,
    tid = 1,
  ): TraceEvent => ({ ph, cat, name, ts, dur, pid, tid });

  // A 10 ms script parent with a 4 ms GC child strictly inside it. Raw `dur` summing would
  // report 14 ms of stall where the thread was blocked for 10.
  const PARENT = ev("X", "toplevel", "outer", 1_000, 10_000);
  const CHILD = ev("X", "disabled-by-default-v8.gc", "inner", 3_000, 4_000);

  it("S2-1: a nested slice is not double-counted — child arriving FIRST", () => {
    const reducer = createStallBucketReducer();
    // Child-first is the order the Sprint 2 plan §4.1 assumes.
    reducer.ingest([CHILD]);
    reducer.ingest([PARENT]);
    const totals = reducer.snapshot(false);
    expect(totals.totalMs).toBe(10);
    expect(totals.scriptMs).toBe(6);
    expect(totals.gcMs).toBe(4);
  });

  it("S2-1: a nested slice is not double-counted — parent arriving FIRST", () => {
    const reducer = createStallBucketReducer();
    // Parent-first is the order the spec §5 sketch assumes. Same fold, same answer.
    reducer.ingest([PARENT, CHILD]);
    const totals = reducer.snapshot(false);
    expect(totals.totalMs).toBe(10);
    expect(totals.scriptMs).toBe(6);
    expect(totals.gcMs).toBe(4);
  });

  it("S2-1: a three-level nest splits identically under ALL SIX arrival orders", () => {
    // A(0,20ms) ⊃ B(2,12ms) ⊃ C(4,5ms). Self time: A=8, B=7, C=5; total 20.
    // This case is the regression detector for a bug the two-slice fixtures above cannot
    // see: when the MIDDLE slice arrives last, C is already paired with A, and a reducer
    // that refuses to revise that pairing leaves A and B splitting C's time wrongly
    // (A=3, B=12). `totalMs` stays 20 throughout, so only a per-slice assertion catches
    // it — and a wrong bucket split is the one failure this whole instrument exists to
    // rule out.
    const a = ev("X", "toplevel", "A", 0, 20_000);
    const b = ev("X", "toplevel", "B", 2_000, 12_000);
    const c = ev("X", "toplevel", "C", 4_000, 5_000);
    const orders: readonly (readonly TraceEvent[])[] = [
      [a, b, c],
      [a, c, b],
      [b, a, c],
      [b, c, a],
      [c, a, b],
      [c, b, a],
    ];
    for (const order of orders) {
      const reducer = createStallBucketReducer();
      // One event per batch: the fold must survive being split across `dataCollected`
      // callbacks at any boundary, not just at the ones a batch happens to fall on.
      for (const event of order) reducer.ingest([event]);
      const totals = reducer.snapshot(false);
      const label = order.map((e) => e.name).join(",");
      expect(totals.totalMs, label).toBe(20);
      expect(totals.openSlicesPruned, label).toBe(0);
      const selfByName = Object.fromEntries(
        totals.topSlices.map((slice) => [slice.name, slice.selfMs]),
      );
      expect(selfByName, label).toEqual({ A: 8, B: 7, C: 5 });
    }
  });

  it("S2-1: co-extensive slices split identically under ALL SIX arrival orders", () => {
    // The tie the three-level nest above cannot reach: A and C occupy the SAME interval, so
    // interval containment alone cannot say which of them is the outer one. An earlier
    // revision excluded that tie from pairing altogether and credited both in full —
    // totalMs 20 for 10 ms of thread wall time, the exact double-count S2-1 forbids — and
    // then handed X to whichever of the two the arrival order offered first (gc 7/script 10
    // or gc 10/script 7). Both halves are pinned here.
    //
    // Which of A and C ends up the parent is arbitrary: `sliceKey` decides it, so "gc …"
    // sorts before "script …" and the gc slice is the outer one, keeping 0. That number is
    // NOT a claim about Chromium — the trace says nothing about which co-extensive slice
    // encloses the other. It is a claim that the answer does not depend on arrival order,
    // which is what the reducer's docblock asserts and all this instrument needs.
    const a = ev("X", "toplevel", "A", 0, 10_000);
    const c = ev("X", "disabled-by-default-v8.gc", "C", 0, 10_000);
    const x = ev("X", "cc", "X", 2_000, 3_000);
    const orders: readonly (readonly TraceEvent[])[] = [
      [a, c, x],
      [a, x, c],
      [c, a, x],
      [c, x, a],
      [x, a, c],
      [x, c, a],
    ];
    for (const order of orders) {
      const reducer = createStallBucketReducer();
      for (const event of order) reducer.ingest([event]);
      const totals = reducer.snapshot(false);
      const label = order.map((e) => e.name).join(",");
      // The outer slice's dur, NOT the sum of the two co-extensive slices.
      expect(totals.totalMs, label).toBe(10);
      expect(totals.openSlicesPruned, label).toBe(0);
      const selfByName = Object.fromEntries(
        totals.topSlices.map((slice) => [slice.name, slice.selfMs]),
      );
      expect(selfByName, label).toEqual({ A: 7, C: 0, X: 3 });
    }
  });

  it("S2-1: two co-extensive slices count once, not twice", () => {
    // The two-slice floor of the case above, kept separate because it is the shape a real
    // trace produces most often: a top-level task and a GC scope reported over exactly the
    // same window. 10 ms of thread time may only ever be reported as 10.
    const reducer = createStallBucketReducer();
    reducer.ingest([ev("X", "toplevel", "outer", 0, 10_000)]);
    reducer.ingest([ev("X", "disabled-by-default-v8.gc", "co-extensive", 0, 10_000)]);
    const totals = reducer.snapshot(false);
    expect(totals.totalMs).toBe(10);
    expect(totals.scriptMs + totals.gcMs).toBe(10);
  });

  it("S2-2: non-overlapping siblings each count in full", () => {
    const reducer = createStallBucketReducer();
    reducer.ingest([
      ev("X", "toplevel", "first", 1_000, 3_000),
      ev("X", "toplevel", "second", 5_000, 2_000),
    ]);
    const totals = reducer.snapshot(false);
    expect(totals.totalMs).toBe(5);
    expect(totals.scriptMs).toBe(5);
  });

  it("S2-3: identical intervals on different (pid, tid) pairs never nest into each other", () => {
    const reducer = createStallBucketReducer();
    // Same ts and same dur three times over. Containment is only ever tested WITHIN a
    // thread, so a key missing either id would fold two of these into one.
    reducer.ingest([
      ev("X", "toplevel", "same", 0, 2_000, 1, 1),
      ev("X", "toplevel", "same", 0, 2_000, 1, 2),
      ev("X", "toplevel", "same", 0, 2_000, 2, 1),
    ]);
    const totals = reducer.snapshot(false);
    expect(totals.totalMs).toBe(6);

    // The same claim carried by DISTINCT nested intervals, so it does not rest on the
    // co-extensive tie-break alone. `outer` spans both inners; `inner-tid` differs from it
    // only in tid and `inner-pid` only in pid, so a pid-only key absorbs the first and a
    // tid-only key absorbs the second — either way 6 ms drops to 5.
    const nested = createStallBucketReducer();
    nested.ingest([
      ev("X", "toplevel", "outer", 0, 4_000, 1, 1),
      ev("X", "toplevel", "inner-tid", 500, 1_000, 1, 2),
      ev("X", "toplevel", "inner-pid", 1_500, 1_000, 2, 1),
    ]);
    expect(nested.snapshot(false).totalMs).toBe(6);
  });

  it("S2-4: process_name metadata labels byProcess; an un-named pid is labelled, not dropped", () => {
    const reducer = createStallBucketReducer();
    reducer.ingest([
      ev("X", "toplevel", "work", 0, 3_000, 1, 1),
      ev("X", "gpu", "draw", 0, 2_000, 7, 1),
    ]);
    // Metadata arrives AFTER the slices it names — the real trace order, since Chromium
    // flushes process metadata at trace end. The label is resolved at snapshot, so this
    // still lands on the right process.
    reducer.ingest([{ ph: "M", name: "process_name", pid: 1, args: { name: "Renderer" } }]);
    const totals = reducer.snapshot(false);
    expect(totals.byProcess).toEqual({ Renderer: 3, "pid:7": 2 });
    const summed = Object.values(totals.byProcess).reduce((a, b) => a + b, 0);
    expect(summed).toBe(totals.totalMs);
  });

  it("S2-5: the cap truncates the listing, never the accounting; snapshot is repeatable", () => {
    const reducer = createStallBucketReducer();
    const overflow = TOP_SLICE_CAP + 5;
    const events: TraceEvent[] = [];
    for (let i = 0; i < overflow; i += 1) {
      // Far enough apart that none can contain another, and each duration distinct so the
      // descending order is strict rather than tie-broken.
      events.push(ev("X", "toplevel", `slice-${i}`, i * 1_000_000, (i + 1) * 1_000));
    }
    // Two batches, so "folds across calls and never retains a batch" is exercised rather
    // than merely asserted in a docblock.
    reducer.ingest(events.slice(0, 10));
    reducer.ingest(events.slice(10));

    const totals = reducer.snapshot(false);
    expect(totals.topSlices).toHaveLength(TOP_SLICE_CAP);
    const selfMs = totals.topSlices.map((s) => s.selfMs);
    expect([...selfMs].sort((a, b) => b - a)).toEqual(selfMs);
    // 1 + 2 + … + 30 ms. The five slices the cap dropped are still inside `totalMs`.
    expect(totals.totalMs).toBe((overflow * (overflow + 1)) / 2);
    expect(selfMs).not.toContain(1);
    // Pure read: a second call returns an equal value and the first is unmutated.
    expect(reducer.snapshot(false)).toEqual(totals);
  });

  it("S2-6: malformed input is total — every element is counted or ignored, never both", () => {
    const reducer = createStallBucketReducer();
    const batch: readonly TraceEvent[] = [
      ev("X", "toplevel", "nan-dur", 0, Number.NaN),
      ev("X", "toplevel", "negative-dur", 0, -5_000),
      { cat: "toplevel", name: "no-phase", ts: 0, dur: 1_000, pid: 1, tid: 1 },
      ev("Q", "toplevel", "unknown-phase", 0, 1_000),
      null as unknown as TraceEvent,
      ev("E", "toplevel", "end-without-begin", 9_000, 0),
      // The two usable ones: a slice and a metadata event.
      ev("X", "toplevel", "good", 0, 1_000),
      { ph: "M", name: "process_name", pid: 1, args: { name: "Renderer" } },
    ];
    expect(() => reducer.ingest(batch)).not.toThrow();
    // An EMPTY batch has no element to classify, so it cannot increment either counter.
    // It must simply be a no-op and must not throw — asserted rather than assumed.
    expect(() => reducer.ingest([])).not.toThrow();

    const totals = reducer.snapshot(false);
    expect(totals.eventsSeen).toBe(batch.length);
    expect(totals.ignoredEvents).toBe(6);
    const counted = 2;
    expect(totals.ignoredEvents + counted).toBe(totals.eventsSeen);
    expect(totals.totalMs).toBe(1);
  });

  it("S2-6: a `B` that never closes is reported as ignored, not as zero work", () => {
    // §4.1 defines `ignoredEvents` by enumeration and names "unclosed `B`" in it. Without
    // this an all-`B` trace returns an all-zero summary indistinguishable from an idle
    // thread — a silently uncounted input, which is the one shape this instrument may not
    // produce. The correction lands at snapshot because ingest cannot yet know: the `E` may
    // be in a batch not yet delivered.
    const reducer = createStallBucketReducer();
    reducer.ingest([ev("B", "v8.execute", "never-closed", 0, 0, 5, 5)]);
    reducer.ingest([ev("B", "v8.execute", "also-never-closed", 1_000, 0, 5, 5)]);
    // A closed pair on another thread, so the count is the residual and not just the Bs.
    reducer.ingest([
      ev("B", "v8.execute", "closed", 0, 0, 6, 6),
      ev("E", "v8.execute", "closed", 3_000, 0, 6, 6),
    ]);
    const totals = reducer.snapshot(false);
    expect(totals.eventsSeen).toBe(4);
    expect(totals.ignoredEvents).toBe(2);
    expect(totals.totalMs).toBe(3);
    // Still a pure read — the residual is computed, never accumulated into state.
    expect(reducer.snapshot(false)).toEqual(totals);
  });

  it("S2-7: the five buckets sum to totalMs exactly, and no clamp is present", () => {
    const reducer = createStallBucketReducer();
    reducer.ingest([
      ev("X", "disabled-by-default-v8.gc", "collect", 0, 1_000),
      ev("X", "gpu", "draw", 2_000, 2_000),
      ev("X", "cc", "raster", 5_000, 3_000),
      ev("X", "v8.execute", "run", 9_000, 4_000),
      ev("X", "nothing-we-know", "mystery", 14_000, 5_000),
    ]);
    const t = reducer.snapshot(false);
    expect(t.gcMs).toBe(1);
    expect(t.gpuMs).toBe(2);
    expect(t.rasterMs).toBe(3);
    expect(t.scriptMs).toBe(4);
    expect(t.otherMs).toBe(5);
    expect(t.scriptMs + t.gcMs + t.rasterMs + t.gpuMs + t.otherMs).toBe(t.totalMs);
    // Read as source text, the S1-6 idiom — and, like S1-6, matched against CODE only. A
    // bare substring check false-positives on the reducer's own docblock, which names the
    // clamp it must not use in order to explain why. A `Math.max(0, …)` on a derived
    // subtraction hides the bug it appears to prevent (`scene-attribution.ts:161-166`),
    // and here it would also break the partition asserted above.
    const code = readFileSync(MODULE_PATH, "utf-8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
      .join("\n");
    expect(code).not.toContain("Math.max(0");
    // The guard is only meaningful if it can still see real code.
    expect(code).toContain("export function createStallBucketReducer");
  });

  it("S2-8: openSlicesPruned is reported and is 0 on every fixture in this file", () => {
    const reducer = createStallBucketReducer();
    reducer.ingest([PARENT, CHILD]);
    reducer.ingest([
      ev("X", "toplevel", "elsewhere", 0, 2_000, 9, 9),
      ev("B", "v8.execute", "begun", 0, 0, 5, 5),
      ev("E", "v8.execute", "begun", 6_000, 0, 5, 5),
    ]);
    const totals = reducer.snapshot(false);
    // Present in the returned shape, not merely declared on the interface.
    expect(Object.keys(totals)).toContain("openSlicesPruned");
    // Guards §4.2's "expected 0" from being an untested claim: the memory bound is
    // generous enough that nothing lossy happens at this scale.
    expect(totals.openSlicesPruned).toBe(0);
    // Script self time: 6 ms from PARENT (10 ms less its 4 ms GC child) + 2 ms from
    // `elsewhere` + 6 ms from the B/E pair, which folds through the same accounting as
    // an X slice.
    expect(totals.scriptMs).toBe(6 + 2 + 6);
    expect(totals.gcMs).toBe(4);
  });

  it("S2-9: openSlicesPruned is a CEILING on mis-attribution, not a measurement of it", () => {
    // Pins the corrected §4.2 wording. 400 disjoint 5 ms slices spread over 400 s of trace:
    // longer than PRUNE_WINDOW_US, so the recency window evicts most of them — but no slice
    // ever encloses another, so every eviction is of an already-settled record and costs
    // nothing. A non-zero count with EXACT accounting is the whole point: reading the
    // counter as an error rate (which "expected 0" invited) would report a catastrophic
    // instrument failure on a trace that is correct to the millisecond.
    const reducer = createStallBucketReducer();
    reducer.ingest(
      Array.from({ length: 400 }, (_, i) =>
        ev("X", "toplevel", `t${i}`, i * 1_000_000, 5_000, 1, 1),
      ),
    );
    const totals = reducer.snapshot(false);
    expect(totals.openSlicesPruned).toBeGreaterThan(0);
    expect(totals.eventsSeen).toBe(400);
    expect(totals.ignoredEvents).toBe(0);
    expect(totals.totalMs).toBe(2000);
    expect(totals.scriptMs).toBe(2000);
  });

  it("S2-10: the OPEN_SLICE_CAP branch prunes on a trace far SHORTER than PRUNE_WINDOW_US", () => {
    // Companion to S2-9, pinning prune's OTHER trigger. S2-9 covers the recency window; this
    // covers the count bound, which is duration-blind. 5,000 disjoint 50 us slices span
    // 0.5 s — 120x shorter than PRUNE_WINDOW_US — yet the cap alone evicts 5000 - 4096.
    // This is the case that falsifies "expected 0 on a short trace": a real renderer main
    // thread passes 4,096 slices in seconds, so Sprint 4's first live trace will very likely
    // report non-zero here, and that must not be read as the recency window misfiring.
    const reducer = createStallBucketReducer();
    reducer.ingest(
      Array.from({ length: 5_000 }, (_, i) => ev("X", "toplevel", `s${i}`, i * 100, 50, 1, 1)),
    );
    const totals = reducer.snapshot(false);
    expect(totals.openSlicesPruned).toBe(5_000 - 4_096);
    expect(totals.eventsSeen).toBe(5_000);
    expect(totals.ignoredEvents).toBe(0);
    // Accounting stays exact despite the pruning: 5,000 x 50 us = 250 ms, and no slice
    // encloses another, so every eviction is of an already-settled record and costs nothing.
    expect(totals.totalMs).toBe(250);
    expect(totals.scriptMs).toBe(250);

    // Control: the same shape UNDER the cap prunes nothing, isolating the count bound as the
    // cause above rather than anything about the slice geometry or the trace span.
    const under = createStallBucketReducer();
    under.ingest(
      Array.from({ length: 4_000 }, (_, i) => ev("X", "toplevel", `s${i}`, i * 100, 50, 1, 1)),
    );
    expect(under.snapshot(false).openSlicesPruned).toBe(0);
  });
});
