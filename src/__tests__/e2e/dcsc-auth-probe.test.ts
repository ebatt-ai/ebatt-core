/**
 * EBATT-368 Sprint 5 — the auth-probe instrumentation, proven without a browser.
 *
 * Sprint 5's entire deliverable is one number reaching one CI artifact:
 * `authCheckServed=<n>` in the failure of rows 11/18. If the counting handler
 * miscounts, or the prefix never reaches `error.stack` (which is what
 * Playwright's reporters actually print), the sprint ships nothing and the miss
 * is only visible ~25 minutes later, in a run nobody can shorten. That is too
 * long a feedback loop for the mechanism everything else rests on, so it is
 * pinned here instead.
 *
 * Same precedent as `dcsc-gate-state.test.ts`: the fixture under test imports
 * `@playwright/test` type-only, so vitest can load it (a VALUE import would
 * break collection — `dcsc-gate-state.ts` header, `runtime-diagnostics.ts:12-18`).
 */
import type { Page } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";

import {
  AUTH_OK_BODY,
  type AuthProbeLog,
  authProbeSummary,
  installAuthCheckCounter,
  withAuthProbeDiagnostics,
} from "../../../e2e/fixtures/dcsc-auth-probe";

type RouteHandler = (route: { fulfill: (opts: unknown) => unknown }) => unknown;
type FailedHandler = (request: { url: () => string }) => void;

/** The two Page members the fixture touches, and nothing else. */
interface FakePage {
  routes: Map<string, RouteHandler>;
  failedHandlers: FailedHandler[];
  fulfilled: unknown[];
}

function fakePage(): { page: Page; state: FakePage } {
  const state: FakePage = { routes: new Map(), failedHandlers: [], fulfilled: [] };
  const page = {
    route: (glob: string, handler: RouteHandler) => {
      state.routes.set(glob, handler);
      return Promise.resolve();
    },
    on: (event: string, handler: FailedHandler) => {
      if (event === "requestfailed") state.failedHandlers.push(handler);
    },
    // Structural stand-in for the two members used; the cast is narrower than
    // `any` and keeps the fixture's real `Page` signature under test.
  } as unknown as Page;
  return { page, state };
}

/** Drives the registered handler once, capturing what it fulfilled. */
async function serveOnce(state: FakePage): Promise<void> {
  const handler = state.routes.get("**/api/auth/check");
  if (!handler) throw new Error("no **/api/auth/check handler was registered");
  await handler({
    fulfill: (opts: unknown) => {
      state.fulfilled.push(opts);
      return undefined;
    },
  });
}

describe("dcsc-auth-probe — EBATT-368 Sprint 5 instrumentation", () => {
  it("serves the byte-identical stub body it replaced", async () => {
    // The measurement is only interpretable while the response stays exactly
    // what the failing runs served (plan §4 Phase 1). This is that guarantee.
    expect(AUTH_OK_BODY).toBe(
      '{"authenticated":true,"user":{"id":"e2e-user","email":"e2e@example.com","role":"user"}}',
    );

    const { page, state } = fakePage();
    await installAuthCheckCounter(page);
    await serveOnce(state);

    expect(state.fulfilled).toEqual([
      { status: 200, contentType: "application/json", body: AUTH_OK_BODY },
    ]);
  });

  it("counts every fulfil and stamps only the first", async () => {
    const { page, state } = fakePage();
    const log = await installAuthCheckCounter(page);
    expect(log).toEqual({ served: 0, failed: 0, firstServedAt: null });

    await serveOnce(state);
    const first = log.firstServedAt;
    await serveOnce(state);
    await serveOnce(state);

    // 3 is the reading that would confirm the retry path (plan §4 Phase 1).
    expect(log.served).toBe(3);
    expect(typeof first).toBe("number");
    expect(log.firstServedAt).toBe(first); // stamped once, not per request
  });

  it("counts requestfailed only for the auth URL", async () => {
    const { page, state } = fakePage();
    const log = await installAuthCheckCounter(page);

    for (const url of [
      "https://preview.example/api/auth/check",
      "https://preview.example/api/v1/dc-systems/recommend",
    ]) {
      state.failedHandlers.forEach((h) => h({ url: () => url }));
    }

    expect(log.failed).toBe(1);
  });

  it("renders the summary line Sprint 6 reads, including the never case", () => {
    expect(authProbeSummary({ served: 0, failed: 0, firstServedAt: null })).toBe(
      "authCheckServed=0 authCheckFailed=0 firstServedAt=never",
    );
    expect(authProbeSummary({ served: 2, failed: 1, firstServedAt: 42 })).toBe(
      "authCheckServed=2 authCheckFailed=1 firstServedAt=42",
    );
  });

  it("passes a successful assertion's value through untouched", async () => {
    const log = { served: 1, failed: 0, firstServedAt: 5 };
    await expect(
      withAuthProbeDiagnostics(log, () => Promise.resolve("ok")),
    ).resolves.toBe("ok");
  });

  it("reads the counter at FAILURE time, not at call time", async () => {
    // The reason this is a wrapper and not an `expect(locator, message)` string:
    // the counter must reflect retries that land DURING the 10 s assertion. If
    // this ever regresses to an eager read it reports served=1 forever, and the
    // whole measurement silently becomes a constant.
    const log = { served: 1, failed: 0, firstServedAt: 5 };
    const failing = async (): Promise<never> => {
      log.served = 3; // a retry lands mid-assertion
      throw new Error("gate closed");
    };

    await expect(withAuthProbeDiagnostics(log, failing)).rejects.toThrow(
      /authCheckServed=3/,
    );
  });

  it("prefixes both message and stack, and rethrows the original error object", async () => {
    // Playwright's reporters print `error.stack` when present and fall back to
    // `error.message` only when it is absent, so prefixing message alone would
    // be invisible in the report. Identity matters too: the rethrown object must
    // still be the matcher error, or its location/snippet fields are lost.
    const log = { served: 2, failed: 0, firstServedAt: 12 };
    const original = new Error("expected count 0, received 1");
    original.stack = "Error: expected count 0, received 1\n    at gate.spec.ts:1:1";

    const caught = await withAuthProbeDiagnostics(log, () =>
      Promise.reject(original),
    ).catch((e: unknown) => e);

    expect(caught).toBe(original); // same object — matcher fields survive
    expect(original.message).toBe(
      "authCheckServed=2 authCheckFailed=0 firstServedAt=12\nexpected count 0, received 1",
    );
    expect(original.stack?.startsWith("authCheckServed=2 authCheckFailed=0 firstServedAt=12\n")).toBe(true);
    expect(original.stack).toContain("at gate.spec.ts:1:1");
  });

  it("wraps a non-Error throw rather than losing the counts", async () => {
    const log = { served: 1, failed: 0, firstServedAt: 5 };
    const caught = await withAuthProbeDiagnostics(log, () =>
      Promise.reject("a bare string"),
    ).catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe(
      "authCheckServed=1 authCheckFailed=0 firstServedAt=5\na bare string",
    );
  });

  it("never throws from the handler path itself", async () => {
    // The instrument must not become a new failure mode for the rows it
    // measures: a diagnostic that throws would replace the evidence.
    const { page, state } = fakePage();
    await installAuthCheckCounter(page);
    const spy = vi.fn();
    await expect(serveOnce(state).then(spy)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledOnce();
  });
});

/**
 * A page whose only exercised member is `evaluate`, plus a call counter so the
 * "never read on the success path" case can be non-vacuous.
 */
function evaluatingPage(evaluate: () => Promise<boolean>): {
  page: Page;
  calls: () => number;
} {
  let calls = 0;
  const page = {
    evaluate: () => {
      calls += 1;
      return evaluate();
    },
  } as unknown as Page;
  return { page, calls: () => calls };
}

describe("dcsc-auth-probe — EBATT-368 Sprint 6 swControlled discriminator", () => {
  it("omits swControlled entirely when the observation was not attempted", () => {
    // Sprint 5's line must stay byte-identical when no page is supplied, so
    // artifacts from the two sprints remain directly comparable.
    expect(authProbeSummary({ served: 1, failed: 0, firstServedAt: 5 })).toBe(
      "authCheckServed=1 authCheckFailed=0 firstServedAt=5",
    );
  });

  it("folds a measured reading into the same single line", () => {
    expect(
      authProbeSummary({
        served: 1,
        failed: 0,
        firstServedAt: 5,
        swControlled: false,
      }),
    ).toBe("authCheckServed=1 authCheckFailed=0 firstServedAt=5 swControlled=false");
    expect(
      authProbeSummary({
        served: 2,
        failed: 0,
        firstServedAt: 12,
        swControlled: true,
      }),
    ).toBe("authCheckServed=2 authCheckFailed=0 firstServedAt=12 swControlled=true");
  });

  it("distinguishes 'could not tell' from 'no SW controlled the page'", () => {
    // `unknown` must never render as `false`: the second is the claim Sprint 6
    // has to earn, and collapsing them would let the fix self-certify.
    expect(
      authProbeSummary({
        served: 1,
        failed: 0,
        firstServedAt: 5,
        swControlled: null,
      }),
    ).toBe("authCheckServed=1 authCheckFailed=0 firstServedAt=5 swControlled=unknown");
  });

  it("reads the SW state at failure time and reports it", async () => {
    const { page, calls } = evaluatingPage(() => Promise.resolve(false));
    const log: AuthProbeLog = { served: 1, failed: 0, firstServedAt: 5 };

    const caught = await withAuthProbeDiagnostics(
      log,
      () => Promise.reject(new Error("gate closed")),
      page,
    ).catch((e: unknown) => e as Error);

    expect(calls()).toBe(1);
    expect(log.swControlled).toBe(false);
    expect(caught.message).toContain("swControlled=false");
  });

  it("never reads on the success path", async () => {
    // The observation is a failure-time diagnostic. Reading it on every passing
    // assertion would add a browser round-trip to the whole green suite.
    const { page, calls } = evaluatingPage(() => Promise.resolve(true));
    const log: AuthProbeLog = { served: 1, failed: 0, firstServedAt: 5 };

    await expect(
      withAuthProbeDiagnostics(log, () => Promise.resolve("ok"), page),
    ).resolves.toBe("ok");
    expect(calls()).toBe(0);
    expect(log.swControlled).toBeUndefined();
  });

  it("swallows a failed read and still rethrows the original assertion error", async () => {
    // A diagnostic must never replace the failure it is describing.
    const { page } = evaluatingPage(() => Promise.reject(new Error("page closed")));
    const log = { served: 1, failed: 0, firstServedAt: 5 };
    const original = new Error("gate closed");

    const caught = await withAuthProbeDiagnostics(
      log,
      () => Promise.reject(original),
      page,
    ).catch((e: unknown) => e);

    expect(caught).toBe(original); // identity preserved — matcher fields survive
    expect(original.message).toContain("swControlled=unknown");
  });

  it("bounds a hung read so the diagnostic cannot stall the report", async () => {
    vi.useFakeTimers();
    try {
      const { page } = evaluatingPage(() => new Promise<boolean>(() => {}));
      const log = { served: 1, failed: 0, firstServedAt: 5 };

      const pending = withAuthProbeDiagnostics(
        log,
        () => Promise.reject(new Error("gate closed")),
        page,
      ).catch((e: unknown) => e as Error);

      await vi.advanceTimersByTimeAsync(2_000);
      const caught = await pending;

      expect(caught.message).toContain("swControlled=unknown");
      expect(caught.message).toContain("gate closed");
    } finally {
      vi.useRealTimers();
    }
  });
});
