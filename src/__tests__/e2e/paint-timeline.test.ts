/**
 * EBATT-378 Sprint 2 — contract proof for `e2e/fixtures/paint-timeline.ts`
 * (spec §5 Sprint 1's ten declared cases C1–C10, which Sprint 2 implements).
 *
 * House pattern: `src/__tests__/e2e/deadline-probe.test.ts`. Externals are
 * stubbed (`window`, `requestAnimationFrame`), never the unit under test — the
 * init script's source really executes, so its install/idempotence/cap path is
 * exercised rather than simulated, and the sidecar cases write to a REAL
 * filesystem in a `mkdtemp` sandbox rather than to a mock.
 *
 * Nothing here depends on wall-clock: every timestamp asserted on is a literal
 * this file supplies. `Date.now()` inside the recorder is only ever counted,
 * never compared.
 *
 * Collection under vitest is itself part of the proof: the module under test
 * carries no `@playwright/test` import of any kind, so vitest drives it directly.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PAINT_MARKER,
  PAINT_SIDECAR_SUFFIX,
  PAINT_TIMELINE_CAP,
  PAINT_TIMELINE_WINDOW_KEY,
  attributePaints,
  buildPaintTimelineScript,
  formatPaintMarker,
  writePaintSidecar,
  type PaintSidecar,
  type PaintWindow,
  type PaintWindowRecord,
} from "../../../e2e/fixtures/paint-timeline";
import { DIAGNOSTICS_DIR } from "../../../e2e/fixtures/runtime-diagnostics";

const WINDOW: PaintWindow = {
  label: "row6-gap",
  startedAtMs: 100,
  endedAtMs: 200,
};
const BUDGETS = new Map<string, number>([["row6-gap", 150]]);

const finiteEverywhere = (record: PaintWindowRecord): boolean =>
  Object.values(record).every(
    (value) => typeof value !== "number" || Number.isFinite(value),
  );

describe("attributePaints (pure attribution)", () => {
  it("C1: counts both bounds inclusively — a boundary paint belongs to the window", () => {
    const [record] = attributePaints(
      [99, 100, 150, 200, 201],
      [WINDOW],
      BUDGETS,
      false,
    );
    // Inclusive by design (module :141-144): over-counting by at most one is the
    // conservative direction for Rule G2. Do NOT relax this to half-open.
    expect(record.paints).toBe(3);
    expect(record.budgetMs).toBe(150);
    expect(record.elapsedMs).toBe(100);
  });

  it("C2: an empty window yields integer 0 paints, and an unbudgeted label yields budgetMs 0", () => {
    const [record] = attributePaints(
      [10, 20, 300],
      [WINDOW],
      new Map<string, number>(),
      false,
    );
    expect(record.paints).toBe(0);
    expect(Number.isInteger(record.paints)).toBe(true);
    expect(record.budgetMs).toBe(0);
    expect(finiteEverywhere(record)).toBe(true);
  });

  it("C3: is order-independent and does not mutate the caller's timeline", () => {
    const unsorted = [200, 99, 150, 100];
    const untouched = [...unsorted];
    const fromUnsorted = attributePaints(unsorted, [WINDOW], BUDGETS, false);
    const fromSorted = attributePaints(
      [99, 100, 150, 200],
      [WINDOW],
      BUDGETS,
      false,
    );
    expect(fromUnsorted).toEqual(fromSorted);
    expect(fromUnsorted[0].paints).toBe(3);
    // `.filter()` returns a new array before `.sort()`, so the caller keeps its order.
    expect(unsorted).toEqual(untouched);
  });

  it("C4: drops NaN and ±Infinity before they can reach a count", () => {
    const [record] = attributePaints(
      [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 150],
      [WINDOW],
      BUDGETS,
      false,
    );
    expect(record.paints).toBe(1);
    expect(finiteEverywhere(record)).toBe(true);
  });

  it("C5: propagates `truncated` to every record, in both states", () => {
    const windows: PaintWindow[] = [
      WINDOW,
      { label: "row8-gap", startedAtMs: 300, endedAtMs: 400 },
    ];
    const truncated = attributePaints([150, 350], windows, BUDGETS, true);
    const intact = attributePaints([150, 350], windows, BUDGETS, false);
    expect(truncated.map((r) => r.truncated)).toEqual([true, true]);
    expect(intact.map((r) => r.truncated)).toEqual([false, false]);
  });
});

describe("formatPaintMarker (byte-pinned log line)", () => {
  const record: PaintWindowRecord = {
    label: "row6-gap",
    startedAtMs: 1_700_000_000_000,
    endedAtMs: 1_700_000_000_150,
    budgetMs: 150,
    elapsedMs: 150,
    paints: 4,
    truncated: false,
  };
  const SPEC = "e2e/design-studio/measure-tool.runtime.spec.ts";

  it("C6: emits the exact field order and single-space separators Sprint 6 parses", () => {
    // Byte-exact on purpose: this line IS the deliverable spec §8.A A9 greps out
    // of the CI job log. Field order and spacing are load-bearing.
    expect(formatPaintMarker(SPEC, record)).toBe(
      `[PAINT_WINDOW] spec=${SPEC} label=row6-gap budgetMs=150 elapsedMs=150 ` +
        `paints=4 truncated=false startedAtMs=1700000000000 endedAtMs=1700000000150`,
    );
    expect(formatPaintMarker(SPEC, record).startsWith(PAINT_MARKER)).toBe(true);
    expect(formatPaintMarker(SPEC, record)).not.toMatch(/\s$/);
  });

  it("C6: renders non-finite numeric fields as 0 — never NaN or Infinity", () => {
    const line = formatPaintMarker(SPEC, {
      ...record,
      budgetMs: Number.NaN,
      elapsedMs: Number.POSITIVE_INFINITY,
      startedAtMs: Number.NEGATIVE_INFINITY,
      endedAtMs: Number.NaN,
    });
    expect(line).not.toContain("NaN");
    expect(line).not.toContain("Infinity");
    expect(line).toContain("budgetMs=0 elapsedMs=0 ");
    expect(line).toContain("startedAtMs=0 endedAtMs=0");
  });
});

describe("writePaintSidecar (real filesystem)", () => {
  let sandbox: string;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    sandbox = mkdtempSync(join(tmpdir(), "ebatt378-"));
    process.chdir(sandbox);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(sandbox, { recursive: true, force: true });
  });

  const sidecarOf = (testTitle: string, records: PaintWindowRecord[]): PaintSidecar => ({
    specFile: "e2e/design-studio/measure-tool.runtime.spec.ts",
    testTitle,
    timeline: [100, 150, 200],
    records,
  });

  const readAll = (): { name: string; parsed: PaintSidecar }[] =>
    readdirSync(join(sandbox, DIAGNOSTICS_DIR)).map((name) => ({
      name,
      parsed: JSON.parse(
        readFileSync(join(sandbox, DIAGNOSTICS_DIR, name), "utf-8"),
      ) as PaintSidecar,
    }));

  it("C7: creates the diagnostics directory when it is absent", () => {
    expect(existsSync(join(sandbox, DIAGNOSTICS_DIR))).toBe(false);
    writePaintSidecar(sidecarOf("row 6 gap", []));
    expect(existsSync(join(sandbox, DIAGNOSTICS_DIR))).toBe(true);
    expect(readAll()).toHaveLength(1);
  });

  it("C8: writes unconditionally — an empty `records` array still produces a file", () => {
    // An absent file is ambiguous between "opted in, never reached a window" and
    // "never opted in"; an empty one is evidence.
    writePaintSidecar(sidecarOf("row 6 never reached a window", []));
    const [written] = readAll();
    expect(written.parsed.records).toEqual([]);
    expect(written.parsed.timeline).toEqual([100, 150, 200]);
  });

  it("C9: sanitizes the filename only — the JSON body keeps the title byte-verbatim", () => {
    const title = "measure tool [§8.A #3] — row 6";
    writePaintSidecar(sidecarOf(title, []));
    const [written] = readAll();
    expect(written.name.endsWith(PAINT_SIDECAR_SUFFIX)).toBe(true);
    expect(
      written.name.slice(0, -PAINT_SIDECAR_SUFFIX.length),
    ).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(written.parsed.testTitle).toBe(title);
  });

  it("C9: titles differing by a single space get distinct filenames (digest property)", () => {
    writePaintSidecar(sidecarOf("measure tool [§8.A #3]", []));
    writePaintSidecar(sidecarOf("measure tool [§8.A#3]", []));
    const names = readAll().map((entry) => entry.name);
    expect(new Set(names).size).toBe(2);
  });
});

interface TimelineState {
  stamps: number[];
  truncated: boolean;
}

interface RafHarness {
  raf: (callback: () => void) => number;
  calls: () => number;
  drain: (ticks: number) => void;
}

function makeRafHarness(): RafHarness {
  const queue: Array<() => void> = [];
  let calls = 0;
  return {
    raf: (callback) => {
      calls += 1;
      queue.push(callback);
      return calls;
    },
    calls: () => calls,
    drain: (ticks) => {
      for (let i = 0; i < ticks; i += 1) {
        queue.shift()?.();
      }
    },
  };
}

/**
 * Run `body` with `window`/`requestAnimationFrame` stubbed, restoring them in a
 * `finally` so a failing assertion cannot leak globals into sibling files. The
 * stubs stay installed for the WHOLE body, not just the install call: `tick`
 * reschedules itself by resolving the free `requestAnimationFrame` identifier in
 * global scope at call time, exactly as it does in a browser where rAF is
 * permanently present. `body` receives a `run(source)` that executes the script's
 * source the way `page.addInitScript` does — free identifiers resolved globally.
 */
function withPageGlobals(
  windowStub: Record<string, TimelineState | undefined>,
  raf: ((callback: () => void) => number) | undefined,
  body: (run: (source: string) => void) => void,
): void {
  const globals = globalThis as unknown as Record<string, unknown>;
  const hadWindow = "window" in globals;
  const previousWindow = globals.window;
  const hadRaf = "requestAnimationFrame" in globals;
  const previousRaf = globals.requestAnimationFrame;
  globals.window = windowStub;
  if (raf) globals.requestAnimationFrame = raf;
  else delete globals.requestAnimationFrame;
  try {
    body((source) => {
      new Function(source)();
    });
  } finally {
    if (hadWindow) globals.window = previousWindow;
    else delete globals.window;
    if (hadRaf) globals.requestAnimationFrame = previousRaf;
    else delete globals.requestAnimationFrame;
  }
}

describe("buildPaintTimelineScript (in-page recorder source)", () => {
  it("C10: embeds both arguments and parses as valid JavaScript", () => {
    const source = buildPaintTimelineScript("__K__", 7);
    expect(source).toContain('var KEY = "__K__";');
    expect(source).toContain("var CAP = 7;");
    // A syntax error here would ship silently into `addInitScript`.
    expect(() => new Function(source)).not.toThrow();
    expect(() =>
      new Function(
        buildPaintTimelineScript(PAINT_TIMELINE_WINDOW_KEY, PAINT_TIMELINE_CAP),
      ),
    ).not.toThrow();
  });

  it("C10: installs an inert state instead of throwing where rAF is absent", () => {
    const windowStub: Record<string, TimelineState | undefined> = {};
    expect(() =>
      withPageGlobals(windowStub, undefined, (run) =>
        run(buildPaintTimelineScript("__K__", 7)),
      ),
    ).not.toThrow();
    expect(windowStub.__K__).toEqual({ stamps: [], truncated: false });
  });

  it("C10: is idempotent — a second install starts no second rAF chain", () => {
    const source = buildPaintTimelineScript("__K__", 7);
    const harness = makeRafHarness();
    const windowStub: Record<string, TimelineState | undefined> = {};
    withPageGlobals(windowStub, harness.raf, (run) => {
      run(source);
      expect(harness.calls()).toBe(1);
      harness.drain(2);
      const callsAfterChain = harness.calls();
      run(source);
      // Two chains in one window would double-count every paint.
      expect(harness.calls()).toBe(callsAfterChain);
      expect(windowStub.__K__?.stamps).toHaveLength(2);
    });
  });

  it("C10: stops recording at the cap while continuing to reschedule, and `truncated` is one-way", () => {
    const harness = makeRafHarness();
    const windowStub: Record<string, TimelineState | undefined> = {};
    withPageGlobals(windowStub, harness.raf, (run) => {
      run(buildPaintTimelineScript("__K__", 3));
      harness.drain(5);
      expect(windowStub.__K__?.stamps).toHaveLength(3);
      expect(windowStub.__K__?.truncated).toBe(true);
      // 1 initial schedule + one reschedule per tick: the chain never stops.
      expect(harness.calls()).toBe(6);
      harness.drain(2);
      expect(windowStub.__K__?.stamps).toHaveLength(3);
      expect(windowStub.__K__?.truncated).toBe(true);
    });
  });
});
