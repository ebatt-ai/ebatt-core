/**
 * EBATT-372 Sprint 2 — contract proof for `awaitProbeDone` (spec §5 Sprint 2
 * case 3: "Assert the re-throw"). CI cannot observe that property: a swallowed
 * timeout looks exactly like a probe that passed, and rows 3/5 stay RED for a
 * further sprint. Asserted here against a fake `Page` — the
 * `dcsc-probe-gate-marker.test.ts` house pattern. The fake mocks the external
 * dependency, never the unit under test, and reaches the real `awaitProbeDone`
 * via an `as unknown as Page` cast (all of `Page` is not implementable).
 * `evaluate` really runs the in-page callback against a stubbed `window`, so its
 * `?? 0` / `?? "unknown"` fallbacks are exercised, not simulated. Nothing here
 * depends on wall-clock: `elapsedMs` varies, so only time-INDEPENDENT fields are
 * asserted, plus "no NaN/Infinity anywhere".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Page } from "@playwright/test";

import { awaitProbeDone } from "../../../e2e/fixtures/fps-probe-wait";
import { FPS_PROBE_WINDOW_KEY } from "../../lib/3d/fps-probe";

type Handle = { framesRendered?: number; renderer?: string } | undefined;

const TIMEOUT_ERROR = new Error(
  "TimeoutError: page.waitForFunction: Timeout 180000ms exceeded",
);

function makePage(opts: {
  waitRejects?: boolean;
  handle?: Handle;
  evaluateRejects?: boolean;
}): Page {
  return {
    waitForFunction: async () => {
      if (opts.waitRejects) throw TIMEOUT_ERROR;
      return undefined;
    },
    evaluate: async (fn: (key: string) => unknown, key: string) => {
      if (opts.evaluateRejects) throw new Error("Target page has been closed");
      const globals = globalThis as unknown as Record<string, unknown>;
      const previous = globals.window;
      globals.window = { [FPS_PROBE_WINDOW_KEY]: opts.handle };
      try {
        return fn(key);
      } finally {
        globals.window = previous;
      }
    },
  } as unknown as Page;
}

/** Resolve `awaitProbeDone` to its thrown value (or null if it did not throw). */
async function thrownBy(page: Page, probe: string): Promise<unknown> {
  return awaitProbeDone(page, "fps-baseline", probe, 180_000)
    .then(() => null)
    .catch((err: unknown) => err);
}

describe("awaitProbeDone", () => {
  afterEach(() => vi.restoreAllMocks());

  it("emits exactly one done marker when the probe completes", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const page = makePage({ handle: { framesRendered: 600, renderer: "SwiftShader" } });
    await awaitProbeDone(page, "fps-baseline", "engineering", 180_000);
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("[FPS_THROUGHPUT] spec=fps-baseline probe=engineering");
    expect(line).toContain("outcome=done");
    expect(line).toContain("framesRendered=600/600");
    expect(line).toContain('renderer="SwiftShader"');
  });

  // LOAD-BEARING: the regression guard against a future edit that "helpfully"
  // swallows the timeout to turn a red row green.
  it("re-throws the ORIGINAL error after reporting a timeout marker", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const thrown = await thrownBy(
      makePage({ waitRejects: true, handle: { framesRendered: 214 } }),
      "engineering",
    );
    expect(thrown).toBe(TIMEOUT_ERROR); // identity, not just shape
    expect(String(thrown)).toMatch(/Timeout 180000ms exceeded/);
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("outcome=timeout");
    expect(line).toContain("framesRendered=214/600");
    expect(line).toContain('renderer="unknown"'); // omitted ⇒ in-page fallback
  });

  it("reports zeros, not NaN, when the handle is missing its fields", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await awaitProbeDone(makePage({ handle: undefined }), "fps-baseline", "presentation", 180_000);
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("framesRendered=0/600");
    expect(line).toContain("fps=0.000");
    expect(line).toContain('renderer="unknown"');
    expect(line).not.toMatch(/NaN|Infinity/);
  });

  it("still propagates the wait error when evaluate itself fails", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    // The evaluate failure must NOT mask the real timeout.
    const thrown = await thrownBy(makePage({ waitRejects: true, evaluateRejects: true }), "engineering");
    expect(thrown).toBe(TIMEOUT_ERROR);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("framesRendered=0/600");
  });
});
