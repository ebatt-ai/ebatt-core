/**
 * EBATT-383 Sprint 3 — contract proof for `e2e/fixtures/stall-bucket-recorder.ts`
 * (spec §5 Sprint 3's six declared cases S3-1..S3-6, plus S3-4b added by the Sprint-3 plan).
 *
 * The recorder is driven against a HAND-WRITTEN fake `CDPSession`, so no browser is needed —
 * which is what makes this tier testable at all in a container with no launchable browser
 * (`docs/test-plans/EBATT-381-local-reproduction.md` §2). No such fake existed anywhere in
 * this repo before this sprint, so the harness below is authored rather than borrowed; that
 * is the whole reason this file is larger than its sibling guards.
 *
 * WHAT A FAKE CANNOT PROVE, said plainly so nobody reads more out of a green run than is
 * there. These cases prove how the recorder behaves against a session that answers the way
 * the protocol declaration says it will. They prove NOTHING about real Chromium: not that
 * any category is granted, not the batch volume, not the timing. The first observation of
 * the CDP wire is Sprint 4's CI run. The mitigation for the classic mock hazard — a fake
 * that resolves everything proves only that nothing threw — is that S3-1, S3-3 and S3-5
 * drive FAILURE paths (a rejecting `newCDPSession`, `Tracing.getCategories`, `Tracing.start`,
 * `Tracing.end` and `detach`; empty and directive-only grants), and that S3-4/S3-4b assert
 * parity against an INDEPENDENT reducer fold rather than against a recorded expectation.
 *
 * Nothing here depends on wall-clock, and there is no timer anywhere: the fake's
 * `Tracing.end` fires `Tracing.tracingComplete` synchronously before it resolves. That is
 * both what makes the drain deterministic and what PINS spec §4.2 clause 5 — the recorder
 * must subscribe to `tracingComplete` BEFORE it sends `Tracing.end`, because at the moment
 * the fake fires the event, a recorder that subscribed afterwards has no handler registered.
 * Consequence worth knowing in advance: breaking that ordering makes the drain HANG rather
 * than fail cleanly (measured: moving the subscription after the send times out 6 of these
 * 21 cases and leaves the other 15 green), so a timeout in this file should be read as a
 * subscribe/send ordering defect first and as a reducer defect second.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

import {
  DRAIN_TIMEOUT_MS,
  REQUESTED_CATEGORIES,
  createStallBucketRecorder,
} from "../../../e2e/fixtures/stall-bucket-recorder";
import {
  TRACE_BUFFER_KB,
  createStallBucketReducer,
  type StallBucketTotals,
  type TraceEvent,
} from "../../../e2e/fixtures/stall-bucket";

// ---------------------------------------------------------------------------------------
// The fake CDPSession harness
// ---------------------------------------------------------------------------------------

interface SentCall {
  method: string;
  params?: unknown;
}

interface FakeOptions {
  /** The `Tracing.getCategories` reply. */
  categories?: readonly string[];
  /** Protocol methods whose `send` rejects. */
  rejectMethods?: readonly string[];
  /** `page.context().newCDPSession(page)` rejects. */
  rejectAttach?: boolean;
  /** `session.detach()` rejects. */
  rejectDetach?: boolean;
  /** `dataLossOccurred` carried by the synthetic `Tracing.tracingComplete`. */
  dataLossOccurred?: boolean;
  /** `Tracing.end` resolves normally but emits NO `Tracing.tracingComplete` — the hang shape
   *  the Sprint-4 reviewer predicted and run `30981359834` is attributed to. Default off, so
   *  every case written before Sprint 5b is byte-unaffected. */
  silentComplete?: boolean;
  /** Protocol methods whose `send` is RECORDED and then returns a never-settling promise —
   *  the second hang shape, a `Tracing.end` that never answers at all. Distinct from
   *  `rejectMethods`, which settles. */
  hangMethods?: readonly string[];
}

interface FakeSession {
  /** Every `send`, in order — the subject of S3-2's and S3-3's assertions. */
  readonly sent: SentCall[];
  detachCalls: number;
  /** Test-side trigger for events the browser would push. */
  emit(event: string, payload: unknown): void;
}

type FakeHandler = (payload: unknown) => void;

function createFakeSession(options: FakeOptions = {}): FakeSession {
  const sent: SentCall[] = [];
  const rejecting = new Set(options.rejectMethods ?? []);
  const hanging = new Set(options.hangMethods ?? []);
  const persistent = new Map<string, FakeHandler[]>();
  const oneShot = new Map<string, FakeHandler[]>();

  const emit = (event: string, payload: unknown): void => {
    for (const handler of persistent.get(event) ?? []) handler(payload);
    // Drained before dispatch so a `once` handler fires at most once even if its own
    // invocation emits the same event again.
    const pending = oneShot.get(event) ?? [];
    oneShot.set(event, []);
    for (const handler of pending) handler(payload);
  };

  const session = {
    sent,
    detachCalls: 0,
    emit,
    send: async (method: string, params?: unknown): Promise<unknown> => {
      // Recorded BEFORE the rejection branch: "did the recorder send Tracing.end even
      // though it rejected" is exactly what S3-5 asks.
      sent.push({ method, params });
      if (rejecting.has(method)) throw new Error(`fake: ${method} rejected`);
      // Recorded above, then never answers. The recorder must not be left waiting on this.
      if (hanging.has(method)) return new Promise<never>(() => {});
      if (method === "Tracing.getCategories") {
        return { categories: [...(options.categories ?? [])] };
      }
      if (method === "Tracing.end" && !options.silentComplete) {
        // Synchronous, before this promise resolves — see the file docblock.
        emit("Tracing.tracingComplete", {
          dataLossOccurred: options.dataLossOccurred ?? false,
        });
      }
      return {};
    },
    on: (event: string, handler: FakeHandler): void => {
      persistent.set(event, [...(persistent.get(event) ?? []), handler]);
    },
    once: (event: string, handler: FakeHandler): void => {
      oneShot.set(event, [...(oneShot.get(event) ?? []), handler]);
    },
    detach: async (): Promise<void> => {
      session.detachCalls += 1;
      if (options.rejectDetach) throw new Error("fake: detach rejected");
    },
  };
  return session;
}

/** A `Page` whose only reachable member is the one the recorder uses. The cast is legitimate
 *  here and only here: this is a test double, and a real `Page` is unconstructible without a
 *  browser. Everything the recorder actually exercises is real code. */
function fakePageFor(session: FakeSession, options: FakeOptions = {}): Page {
  return {
    context: () => ({
      newCDPSession: async () => {
        if (options.rejectAttach) throw new Error("fake: newCDPSession rejected");
        return session;
      },
    }),
  } as unknown as Page;
}

/** The categories a cooperative Chromium is pretended to know. Deliberately includes a name
 *  the recorder never asks for (`blink`) and omits two it does (`viz`, `cc`), so S3-1 proves
 *  an INTERSECTION rather than a pass-through in either direction. This is a fixture, not a
 *  claim: which categories a real Chromium grants is UNVERIFIED here and is Sprint 4's
 *  observation. */
const KNOWN_CATEGORIES = [
  "blink",
  "cc",
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-v8.gc",
  "gpu",
  "toplevel",
  "v8.execute",
];

// ---------------------------------------------------------------------------------------
// The trace fixture, in both wire shapes
// ---------------------------------------------------------------------------------------

/**
 * Three batches on two processes, with a GC slice NESTED inside a script slice. The nesting
 * is the point: it makes a dropped batch visible (a bucket collapses to 0) and a double-fold
 * visible (`totalMs` doubles), neither of which a flat single-slice fixture would catch.
 *
 * Self-time arithmetic, stated so a future edit can tell a regression from an intended
 * change: `RunTask` spans 1,000–11,000 µs and `V8.GCScavenger` spans 3,000–7,000 µs strictly
 * inside it, so 4,000 µs is debited from script and credited to gc — 6 ms script, 4 ms gc,
 * plus a 6 ms gpu slice on a second process. The tests below assert this against an
 * independent fold rather than against these figures, so the figures being wrong here would
 * be a comment defect, not a silent test defect.
 */
const NUMERIC_BATCHES: readonly TraceEvent[][] = [
  [
    { ph: "M", name: "process_name", pid: 7, tid: 1, args: { name: "Renderer" } },
    { ph: "X", cat: "toplevel", name: "RunTask", ts: 1_000, dur: 10_000, pid: 7, tid: 1 },
  ],
  [
    {
      ph: "X",
      cat: "disabled-by-default-v8.gc",
      name: "V8.GCScavenger",
      ts: 3_000,
      dur: 4_000,
      pid: 7,
      tid: 1,
    },
  ],
  [{ ph: "X", cat: "gpu", name: "GpuRasterize", ts: 50_000, dur: 6_000, pid: 8, tid: 2 }],
];

/** The same three batches with every numeric field expressed as a STRING — the shape
 *  `protocol.d.ts` actually declares for `Tracing.dataCollected` (`{ [key: string]: string }[]`),
 *  as opposed to the numeric shape a real Chromium is understood to send. `args` stays an
 *  object because it is a nested structure in either reading. */
const STRING_BATCHES: readonly TraceEvent[][] = NUMERIC_BATCHES.map((batch) =>
  batch.map((event) => {
    const restated: Record<string, unknown> = { ...event };
    for (const field of ["ts", "dur", "pid", "tid"]) {
      if (restated[field] !== undefined) restated[field] = String(restated[field]);
    }
    return restated as TraceEvent;
  }),
);

/** Fold the batches with a reducer this file constructs itself. S3-4's expectation is
 *  therefore derived from the SAME reducer the recorder uses but through a path the recorder
 *  never touches — a recorded literal would only prove the recorder still agrees with
 *  whatever it did the day the test was written. */
function directFold(
  batches: readonly TraceEvent[][],
  dataLossOccurred: boolean,
): StallBucketTotals {
  const reducer = createStallBucketReducer();
  for (const batch of batches) reducer.ingest(batch);
  return reducer.snapshot(dataLossOccurred);
}

/** Drive a full record → emit → stop cycle and return what the recorder published. */
async function recordBatches(
  session: FakeSession,
  page: Page,
  batches: readonly TraceEvent[][],
): Promise<StallBucketTotals> {
  const recorder = createStallBucketRecorder(page);
  const granted = await recorder.preflight();
  expect(await recorder.start(granted)).toBe(true);
  for (const batch of batches) session.emit("Tracing.dataCollected", { value: batch });
  return recorder.stop();
}

const methodsOf = (session: FakeSession): string[] => session.sent.map((call) => call.method);

// The recorder reports protocol failures on `console.error` by contract. Silenced so a
// deliberate failure path does not look like a broken run, and asserted on where the report
// itself is the behaviour under test.
const silenceConsoleError = () => vi.spyOn(console, "error").mockImplementation(() => {});
let errorSpy: ReturnType<typeof silenceConsoleError>;
beforeEach(() => {
  errorSpy = silenceConsoleError();
});
afterEach(() => {
  errorSpy.mockRestore();
});

// ---------------------------------------------------------------------------------------
// S3-1 — preflight
// ---------------------------------------------------------------------------------------

describe("preflight (S3-1)", () => {
  it("S3-1: returns the intersection with the runtime reply, in REQUESTED order", async () => {
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const granted = await createStallBucketRecorder(fakePageFor(session)).preflight();

    expect(methodsOf(session)).toEqual(["Tracing.getCategories"]);
    // Every survivor was requested; nothing the reply added leaked in.
    for (const category of granted) {
      expect(REQUESTED_CATEGORIES).toContain(category);
    }
    expect(granted).not.toContain("blink");
    // `viz` and `cc` were requested; only `cc` is known here.
    expect(granted).not.toContain("viz");
    expect(granted).toContain("cc");
    expect(granted).toEqual(
      REQUESTED_CATEGORIES.filter((c) => c === "-*" || KNOWN_CATEGORIES.includes(c)),
    );
  });

  it("S3-1: retains `-*` even though Chromium never lists it", async () => {
    // A filter directive, not a category. Dropping it would silently re-enable the default
    // category set — the set that carries no GC and no GPU category (spec §2.2).
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    expect(await createStallBucketRecorder(fakePageFor(session)).preflight()).toContain("-*");
    expect(KNOWN_CATEGORIES).not.toContain("-*");
  });

  it("S3-1: returns [] and does not throw when newCDPSession rejects", async () => {
    const session = createFakeSession();
    const page = fakePageFor(session, { rejectAttach: true });
    // An unattachable session is a REPORTABLE VERDICT of the item, not an error to raise
    // (spec §4.2 clause 2). It is still printed, because a silent empty grant is
    // indistinguishable from a Chromium that genuinely knows none of these names.
    await expect(createStallBucketRecorder(page).preflight()).resolves.toEqual([]);
    expect(session.sent).toHaveLength(0);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("S3-1: returns [] and does not throw when Tracing.getCategories rejects", async () => {
    const session = createFakeSession({ rejectMethods: ["Tracing.getCategories"] });
    await expect(
      createStallBucketRecorder(fakePageFor(session)).preflight(),
    ).resolves.toEqual([]);
    expect(methodsOf(session)).toEqual(["Tracing.getCategories"]);
    expect(errorSpy).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------
// S3-2 / S3-3 — start
// ---------------------------------------------------------------------------------------

describe("start (S3-2, S3-3)", () => {
  it("S3-2: sends Tracing.start with ReportEvents and the granted list", async () => {
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const recorder = createStallBucketRecorder(fakePageFor(session));
    const granted = await recorder.preflight();
    expect(await recorder.start(granted)).toBe(true);

    expect(methodsOf(session)).toEqual(["Tracing.getCategories", "Tracing.start"]);
    // Asserted on the RECORDED ARGUMENTS, not on a return value: what reaches the browser is
    // the only thing that decides what the trace contains.
    expect(session.sent[1].params).toEqual({
      transferMode: "ReportEvents",
      traceConfig: {
        recordMode: "recordUntilFull",
        traceBufferSizeInKb: TRACE_BUFFER_KB,
        includedCategories: [...granted],
      },
    });
  });

  it("S3-3: returns false and sends nothing for an empty grant", async () => {
    const session = createFakeSession({ categories: [] });
    const recorder = createStallBucketRecorder(fakePageFor(session));
    const granted = await recorder.preflight();
    expect(await recorder.start(granted)).toBe(false);
    expect(methodsOf(session)).toEqual(["Tracing.getCategories"]);
  });

  it("S3-3: returns false and sends nothing for a directive-only grant of ['-*']", async () => {
    // The shape a SUCCESSFUL preflight produces when it matched no real name: non-empty, yet
    // a trace started with it would record nothing while reporting success. Emptiness alone
    // is not a sufficient guard, which is why the recorder tests for a real category.
    const session = createFakeSession({ categories: ["blink"] });
    const recorder = createStallBucketRecorder(fakePageFor(session));
    const granted = await recorder.preflight();
    expect(granted).toEqual(["-*"]);
    expect(await recorder.start(granted)).toBe(false);
    expect(methodsOf(session)).toEqual(["Tracing.getCategories"]);
  });

  it("S3-3: returns false and sends nothing when preflight was never called", async () => {
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const recorder = createStallBucketRecorder(fakePageFor(session));
    // No session has been attached, so there is nothing to send on.
    expect(await recorder.start(["toplevel"])).toBe(false);
    expect(session.sent).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------
// S3-4 / S3-4b — the batches reach the reducer
// ---------------------------------------------------------------------------------------

describe("dataCollected reaches the reducer (S3-4, S3-4b)", () => {
  it("S3-4: stop() returns exactly an independent fold of the same batches", async () => {
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const totals = await recordBatches(session, fakePageFor(session), NUMERIC_BATCHES);

    // `toEqual` over the WHOLE object, so a field added to `StallBucketTotals` later cannot
    // slip past unchecked — `openSlicesPruned` (added in Sprint 2) is compared here by that
    // rule rather than by being named.
    expect(totals).toEqual(directFold(NUMERIC_BATCHES, false));
    // Anchors, so a fold that produced nothing at all cannot pass by matching another
    // fold that also produced nothing.
    expect(totals.totalMs).toBe(16);
    expect(totals.scriptMs).toBe(6);
    expect(totals.gcMs).toBe(4);
    expect(totals.gpuMs).toBe(6);
    expect(totals.eventsSeen).toBe(4);
    expect(totals.dataLossOccurred).toBe(false);
    expect(totals.byProcess).toEqual({ Renderer: 10, "pid:8": 6 });
  });

  it("S3-4: a completed drain publishes the browser's own dataLossOccurred", async () => {
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      dataLossOccurred: true,
    });
    const totals = await recordBatches(session, fakePageFor(session), NUMERIC_BATCHES);
    // Reported, never inferred: the buffer wrapping is the browser's statement about its own
    // trace, and it is carried through unchanged.
    expect(totals.dataLossOccurred).toBe(true);
    expect(totals).toEqual(directFold(NUMERIC_BATCHES, true));
  });

  it("S3-4b: the declared string-typed wire shape folds identically to the numeric one", async () => {
    // `protocol.d.ts` declares `Tracing.dataCollected`'s payload as
    // `{ [key: string]: string }[]`, while a real Chromium is understood to send numbers.
    // The recorder must survive the shape the declaration promises as well as the shape the
    // browser is expected to send, and this is the only case that would catch a coercion
    // defect before Sprint 4's CI run.
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const totals = await recordBatches(session, fakePageFor(session), STRING_BATCHES);

    expect(totals).toEqual(directFold(NUMERIC_BATCHES, false));
    expect(totals.totalMs).toBeGreaterThan(0);
    expect(totals.gcMs).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------
// S3-5 — stop is total, idempotent, and always detaches
// ---------------------------------------------------------------------------------------

describe("stop is total and never leaves a trace running (S3-5)", () => {
  it("S3-5: sends Tracing.end and detaches even when Tracing.end rejects", async () => {
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      rejectMethods: ["Tracing.end"],
    });
    const page = fakePageFor(session);
    const recorder = createStallBucketRecorder(page);
    const granted = await recorder.preflight();
    expect(await recorder.start(granted)).toBe(true);

    const totals = await recorder.stop();
    expect(methodsOf(session)).toEqual([
      "Tracing.getCategories",
      "Tracing.start",
      "Tracing.end",
    ]);
    expect(session.detachCalls).toBe(1);
    // A drain that did not complete leaves batches undelivered, so data IS known to be
    // missing from this reduction. Publishing `false` would assert a clean trace the
    // recorder cannot vouch for; `true` never understates.
    expect(totals.dataLossOccurred).toBe(true);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("S3-5: still returns totals for the batches that did arrive before a failed drain", async () => {
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      rejectMethods: ["Tracing.end"],
    });
    const page = fakePageFor(session);
    const recorder = createStallBucketRecorder(page);
    await recorder.start(await recorder.preflight());
    for (const batch of NUMERIC_BATCHES) {
      session.emit("Tracing.dataCollected", { value: batch });
    }

    // A failure in the teardown must not convert a captured measurement into an uncaptured
    // failure — the whole reason `stop()` returns totals on every path.
    expect(await recorder.stop()).toEqual(directFold(NUMERIC_BATCHES, true));
  });

  it("S3-5: returns all-zero totals and sends nothing when start was never called", async () => {
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const recorder = createStallBucketRecorder(fakePageFor(session));
    await recorder.preflight();

    const totals = await recorder.stop();
    expect(methodsOf(session)).toEqual(["Tracing.getCategories"]);
    // Honestly reporting that nothing was observed. The session is still released.
    expect(totals).toEqual(directFold([], false));
    expect(totals.totalMs).toBe(0);
    expect(session.detachCalls).toBe(1);
  });

  it("S3-5: does not throw and sends nothing when neither preflight nor start ran", async () => {
    const session = createFakeSession();
    const recorder = createStallBucketRecorder(fakePageFor(session));
    await expect(recorder.stop()).resolves.toEqual(directFold([], false));
    expect(session.sent).toHaveLength(0);
    expect(session.detachCalls).toBe(0);
  });

  it("S3-5: a second stop() sends no second Tracing.end and does not detach twice", async () => {
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const page = fakePageFor(session);
    const recorder = createStallBucketRecorder(page);
    await recorder.start(await recorder.preflight());
    session.emit("Tracing.dataCollected", { value: NUMERIC_BATCHES[0] });

    const first = await recorder.stop();
    const second = await recorder.stop();
    expect(methodsOf(session).filter((m) => m === "Tracing.end")).toHaveLength(1);
    expect(session.detachCalls).toBe(1);
    // `snapshot` is a pure read, so re-reading publishes the same totals.
    expect(second).toEqual(first);
  });

  it("S3-5: does not throw when detach() rejects, and still returns totals", async () => {
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      rejectDetach: true,
    });
    const page = fakePageFor(session);
    const recorder = createStallBucketRecorder(page);
    await recorder.start(await recorder.preflight());

    await expect(recorder.stop()).resolves.toEqual(directFold([], false));
    expect(session.detachCalls).toBe(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("S3-5: still sends Tracing.end when Tracing.start itself rejected", async () => {
    // A `Tracing.start` that rejects AFTER the command reached the browser would otherwise
    // leave a trace running, and `playwright.preview.config.ts` runs `workers:1,
    // fullyParallel:false, retries:0` — so it would follow the browser into every later spec
    // in the run (spec §4.2 clause 6). An unnecessary `Tracing.end` merely rejects; a missing
    // one does not.
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      rejectMethods: ["Tracing.start"],
    });
    const page = fakePageFor(session);
    const recorder = createStallBucketRecorder(page);
    expect(await recorder.start(await recorder.preflight())).toBe(false);

    await expect(recorder.stop()).resolves.toBeTruthy();
    expect(methodsOf(session)).toContain("Tracing.end");
    expect(session.detachCalls).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------
// S3-6 — source guards
// ---------------------------------------------------------------------------------------

/**
 * `rawSourceOf`/`executableSourceOf` are REPLICATED from `scene-attribution.test.ts:211-219`
 * rather than imported — module-local there, not exported, exactly as that file records about
 * its own donor. Only BLOCK comments are stripped, because stripping line comments would
 * corrupt `https://` literals; the second assertion below is what closes the gap that leaves.
 */
function rawSourceOf(relPath: string): string {
  const full = resolve(dirname(fileURLToPath(import.meta.url)), "../../../", relPath);
  expect(existsSync(full), `${relPath} is missing — renamed or deleted?`).toBe(true);
  return readFileSync(full, "utf-8");
}

function executableSourceOf(relPath: string): string {
  return rawSourceOf(relPath).replace(/\/\*[\s\S]*?\*\//g, "");
}

const RECORDER = "e2e/fixtures/stall-bucket-recorder.ts";
const PLAYWRIGHT_PACKAGE = "@playwright/test";

describe("vitest-taint guard (S3-6)", () => {
  it("S3-6: the Playwright import is type-only, and there is exactly one of it", () => {
    const executable = executableSourceOf(RECORDER);
    const importLines = executable
      .split("\n")
      .filter((line) => line.includes(PLAYWRIGHT_PACKAGE));
    expect(importLines).toHaveLength(1);
    expect(
      importLines.every((line) => /^import type /.test(line.trim())),
      `${RECORDER} took a VALUE import from the Playwright package — that breaks vitest ` +
        "collection for every file importing it, including this one.",
    ).toBe(true);
    // A bare side-effect import carries no `from` clause and would be matched by neither
    // check above (the W5 gap recorded in `scene-attribution.test.ts`).
    expect(executable).not.toMatch(
      new RegExp(`^\\s*import\\s+["']${PLAYWRIGHT_PACKAGE}["']`, "m"),
    );
  });

  it("S3-6: no line comment names the Playwright package, which would defeat the guard", () => {
    // `executableSourceOf` strips block comments only, so a line comment naming the package
    // survives the strip and is counted as an import line. Asserted explicitly so a future
    // edit that explains the import in the wrong comment style cannot silently defeat the
    // case above by making it fail for a reason nobody expects.
    const offenders = rawSourceOf(RECORDER)
      .split("\n")
      .filter((line) => {
        const comment = line.indexOf("//");
        return comment !== -1 && line.slice(comment).includes(PLAYWRIGHT_PACKAGE);
      });
    expect(offenders).toEqual([]);
  });

  it("S3-6: the buffer ceiling is imported, never restated as a literal", () => {
    // Two writers naming the ceiling separately drift, and the sidecar would then describe a
    // buffer that was never requested.
    const executable = executableSourceOf(RECORDER);
    expect(executable).toContain("TRACE_BUFFER_KB");
    expect(executable).not.toContain(String(TRACE_BUFFER_KB));
    expect(executable).not.toContain("65_536");
  });
});

// ---------------------------------------------------------------------------------------
// S5b — the drain is bounded
// ---------------------------------------------------------------------------------------

/**
 * Sprint 5b. Before this sprint `drain` awaited an unbounded
 * `Promise.all([once(tracingComplete), send(Tracing.end)])`, so a browser that never pushed
 * `Tracing.tracingComplete` left `stop()` permanently unsettled: the probe's `finally` was
 * never reached, no sidecar leg was written, and the run died at Playwright's 300 000 ms
 * per-test budget with §4.4 PC-0 reading `probe-did-not-run` (run `30981359834`, head
 * `69eef7f5`).
 *
 * These six cases drive the REAL shipped `createStallBucketRecorder` against a session that
 * hangs in each of the two ways it can, so they are the in-dispatch analogue of the runtime
 * assertion — the unit under test is not mocked, only the CDP session is. What they still
 * cannot prove: that a real Chromium stops tracing when the drain expires. Nothing here
 * observes the browser, and no assertion below claims to.
 *
 * Fake timers are scoped to THIS describe only, so every real-timer case above is untouched
 * and the file-level `console.error` spy keeps working unchanged.
 */
describe("the drain is bounded (S5b)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Record the three batches, then call `stop()` WITHOUT awaiting it, so the caller can
   *  advance the clock while the drain is in flight.
   *
   *  The pending promise is returned INSIDE an object on purpose: an async function that
   *  returned it bare would adopt its state, so `await startAndStop(...)` would itself wait
   *  for the drain and the hang cases below could never advance a timer. A plain object is
   *  not a thenable and is handed back immediately. */
  async function startAndStop(
    session: FakeSession,
  ): Promise<{ pending: Promise<StallBucketTotals> }> {
    const recorder = createStallBucketRecorder(fakePageFor(session));
    expect(await recorder.start(await recorder.preflight())).toBe(true);
    for (const batch of NUMERIC_BATCHES) {
      session.emit("Tracing.dataCollected", { value: batch });
    }
    return { pending: recorder.stop() };
  }

  it("S5b-1: a Tracing.end that never emits tracingComplete resolves within the bound", async () => {
    // The reviewer-predicted mechanism verbatim: the send settles, the completion event
    // never arrives.
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      silentComplete: true,
    });
    const { pending } = await startAndStop(session);
    await vi.advanceTimersByTimeAsync(DRAIN_TIMEOUT_MS);
    const totals = await pending;

    // The measurement that DID arrive is still published — a truncated reading, not a lost
    // run. `dataLossOccurred` is the existing vocabulary for "batches are known to be
    // missing"; expiry reuses it rather than inventing a field.
    expect(totals).toEqual(directFold(NUMERIC_BATCHES, true));
    expect(totals.dataLossOccurred).toBe(true);
    expect(totals.eventsSeen).toBe(4);
    expect(methodsOf(session)).toContain("Tracing.end");
    // The session is released, which the unbounded drain never reached.
    expect(session.detachCalls).toBe(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("S5b-2: a Tracing.end that never settles at all resolves within the bound", async () => {
    // The second hang shape. `send` is recorded and then returns a promise nobody resolves,
    // so neither leg of the inner `Promise.all` can settle.
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      hangMethods: ["Tracing.end"],
    });
    const { pending } = await startAndStop(session);
    await vi.advanceTimersByTimeAsync(DRAIN_TIMEOUT_MS);
    const totals = await pending;

    expect(totals).toEqual(directFold(NUMERIC_BATCHES, true));
    expect(totals.dataLossOccurred).toBe(true);
    expect(methodsOf(session)).toContain("Tracing.end");
    expect(session.detachCalls).toBe(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("S5b-3: the healthy path does not wait for the timer", async () => {
    // No timer is advanced anywhere in this case. An implementation that AWAITED the timer
    // rather than racing it would hang here instead of failing an assertion — which is the
    // point: this is what proves the bound was added without making the fast path pay for it.
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const { pending } = await startAndStop(session);
    const totals = await pending;

    expect(totals).toEqual(directFold(NUMERIC_BATCHES, false));
    expect(totals.dataLossOccurred).toBe(false);
    expect(session.detachCalls).toBe(1);
  });

  it("S5b-4: a rejecting Tracing.end behaves exactly as it did before the bound", async () => {
    // The pre-existing S3-5 shape, re-driven under fake timers WITHOUT advancing them. If
    // the new timer had become load-bearing on the rejection path this would hang; it must
    // not, because a rejection still wins the race and propagates out of `drain` unchanged.
    const session = createFakeSession({
      categories: KNOWN_CATEGORIES,
      rejectMethods: ["Tracing.end"],
    });
    const recorder = createStallBucketRecorder(fakePageFor(session));
    expect(await recorder.start(await recorder.preflight())).toBe(true);
    const totals = await recorder.stop();

    expect(methodsOf(session)).toEqual([
      "Tracing.getCategories",
      "Tracing.start",
      "Tracing.end",
    ]);
    expect(totals.dataLossOccurred).toBe(true);
    expect(session.detachCalls).toBe(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("S5b-5: the timer does not outlive stop()", async () => {
    // Without `clearTimeout` on the fast path a 45 s timer would hold the Node event loop
    // open and hang this very suite at teardown — the failure the fix must not trade for the
    // one it removes. An uncleared timer leaks silently until then, so it is pinned here.
    const session = createFakeSession({ categories: KNOWN_CATEGORIES });
    const { pending } = await startAndStop(session);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("S5b-6: the drain bound is strictly smaller than the probe budget it protects", () => {
    // A drain cap at or above the per-test budget bounds nothing: the test would die first,
    // which is precisely the failure being fixed. `DRAIN_TIMEOUT_MS` is IMPORTED, never
    // restated as a literal, for the same reason `TRACE_BUFFER_KB` is.
    const probeSource = rawSourceOf(
      "e2e/design-studio/ebatt-383-stall-bucket.runtime.spec.ts",
    );
    const budgets = [...probeSource.matchAll(/test\.setTimeout\(\s*([\d_]+)\s*\)/g)].map(
      (match) => Number(match[1].replace(/_/g, "")),
    );
    // A zero-match read is itself a signal — the probe was renamed, or its budget is no
    // longer expressed as a literal — and must fail loudly rather than pass vacuously.
    expect(
      budgets.length,
      "no test.setTimeout literal found in the probe — this case can no longer " +
        "check the bound against anything and must be repaired, not deleted.",
    ).toBeGreaterThan(0);
    for (const budget of budgets) {
      expect(DRAIN_TIMEOUT_MS).toBeLessThan(budget);
    }
  });
});
