// @vitest-environment jsdom
/**
 * EBATT-368 Sprint 4 — `useAuthCheck` retry semantics (rows 11/18 gate).
 *
 * CI run 30415225549 measured the closed gate disjunct as
 * `auth-unauthenticated`: the DCSC right panel rendered the sign-in CTA while
 * the Header, in the SAME document off the SAME unlimited `**\/api/auth/check`
 * stub, rendered `e2e@example.com`. Two instances of this hook, different
 * outcomes ⇒ the DCSC probe itself failed transiently and `useEffect(…, [])`
 * never retried it.
 *
 * The contract is pinned in BOTH directions because its halves are in tension:
 * cases 4/6 (a non-answer must be retried) are the bug fix; cases 2/3 (an
 * authoritative answer settles at once, with exactly ONE fetch) are what keep
 * the anonymous path — and e2e `[S6-2]` — free of added latency.
 *
 * Deterministic: fake timers, no wall-clock waits, every outcome scripted.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useAuthCheck } from "@/hooks/useAuthCheck";
// Sprint 5: the literal the e2e stub actually serves, imported (not retyped) so
// the browser-free contract below cannot drift from the browser fixture. The
// module's only @playwright/test import is `import type`, so it is safe to pull
// into vitest — same precedent as src/__tests__/e2e/dcsc-gate-state.test.ts:24.
import { AUTH_OK_BODY } from "../../../e2e/fixtures/dcsc-auth-probe";

const USER = { id: "u1", email: "e2e@example.com", role: "user" };
/** Must match RETRY_DELAYS_MS in the hook. */
const RETRY_DELAYS_MS = [250, 750];
/** Total probes the hook issues when every one is a non-answer. */
const FULL_PROBE_BUDGET = RETRY_DELAYS_MS.length + 1;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A 200 whose body is served verbatim — used for the e2e stub's exact bytes
 *  and for the unparseable-body case, where JSON.stringify would defeat both. */
function rawResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Queues one scripted outcome per fetch call, in order. */
function scriptFetch(outcomes: Array<Response | Error>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(() => {
    const next = outcomes.shift();
    if (next === undefined) throw new Error("fetch called more times than scripted");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Advances fake time by `ms` and drains the promise chain inside act(). */
async function flush(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("useAuthCheck — EBATT-368 DCSC gate regression", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("settles authenticated when the probe answers with a complete user", async () => {
    const fetchMock = scriptFetch([jsonResponse({ authenticated: true, user: USER })]);
    const { result } = renderHook(() => useAuthCheck());

    await flush();

    expect(result.current.state).toBe("authenticated");
    expect(result.current.user).toEqual(USER);
    expect(result.current.isAuthenticated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("settles unauthenticated on a 200 anonymous body with exactly one fetch", async () => {
    const fetchMock = scriptFetch([jsonResponse({ authenticated: false, user: null })]);
    const { result } = renderHook(() => useAuthCheck());

    await flush();

    expect(result.current.state).toBe("unauthenticated");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("settles unauthenticated on 401 with exactly one fetch (4xx is an answer)", async () => {
    const fetchMock = scriptFetch([jsonResponse({ error: "unauthorized" }, 401)]);
    const { result } = renderHook(() => useAuthCheck());

    await flush();

    expect(result.current.state).toBe("unauthenticated");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("recovers to authenticated when the first probe rejects (the rows 11/18 bug)", async () => {
    const fetchMock = scriptFetch([
      new Error("network blip"),
      jsonResponse({ authenticated: true, user: USER }),
    ]);
    const { result } = renderHook(() => useAuthCheck());

    await flush();
    // Pre-fix this was already a permanent "unauthenticated"; it must not be.
    expect(result.current.state).toBe("loading");

    await flush(RETRY_DELAYS_MS[0]);

    expect(result.current.state).toBe("authenticated");
    expect(result.current.user).toEqual(USER);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("settles unauthenticated after the bounded retry budget when every probe rejects", async () => {
    const fetchMock = scriptFetch([
      new Error("blip 1"),
      new Error("blip 2"),
      new Error("blip 3"),
    ]);
    const { result } = renderHook(() => useAuthCheck());

    await flush();
    await flush(RETRY_DELAYS_MS[0]);
    await flush(RETRY_DELAYS_MS[1]);

    expect(result.current.state).toBe("unauthenticated");
    // 3 = initial probe + RETRY_DELAYS_MS.length retries. No unbounded loop.
    expect(fetchMock).toHaveBeenCalledTimes(FULL_PROBE_BUDGET);
  });

  it("recovers to authenticated after a 500 (a 5xx is a non-answer, so it retries)", async () => {
    const fetchMock = scriptFetch([
      jsonResponse({ error: "upstream" }, 500),
      jsonResponse({ authenticated: true, user: USER }),
    ]);
    const { result } = renderHook(() => useAuthCheck());

    await flush();
    await flush(RETRY_DELAYS_MS[0]);

    expect(result.current.state).toBe("authenticated");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // Scoped to what a test can observe: the pending retry firing no further
  // fetch. The hook's `cancelled` guard also blocks any post-unmount setState,
  // but React 19 emits no unmounted-update warning, so there is nothing to
  // assert on — claiming it in the title would over-state the coverage.
  it("stops probing after unmount (the pending retry fires no second fetch)", async () => {
    const fetchMock = scriptFetch([new Error("blip 1")]);
    const { unmount } = renderHook(() => useAuthCheck());

    await flush();
    unmount();
    await flush(RETRY_DELAYS_MS[0] + RETRY_DELAYS_MS[1]);

    // Read off the call count, not off a throw: the scripted queue's
    // "called more times than scripted" error would be swallowed by probeAuth's
    // catch (useAuthCheck.ts:67) and returned as a no-answer.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  /**
   * EBATT-368 Sprint 5 — the browser-free half of the rows 11/18 measurement.
   *
   * These cases exist to make the e2e counter ATTRIBUTABLE. Sprint 5 counts how
   * many times the `**\/api/auth/check` stub is served in `[S6-3]`/`[§8.A #2]`;
   * that number only names a branch if the hook's response to each possible
   * input is already known. So: `served == 1` is only "the hook read a good body
   * as unauthenticated" if the first case below holds, and `served >= 3` is only
   * "the probe never got an answer" if the last two hold.
   *
   * The rejecting-fetch limb the plan also asks for is already pinned above
   * (cases 4 and 5) and is deliberately not duplicated here.
   */
  describe("Sprint 5 — the exact e2e stub contract", () => {
    it("settles authenticated for the e2e stub's exact bytes with exactly one fetch", async () => {
      // AUTH_OK_BODY is imported, not retyped: this asserts against the very
      // string the Playwright route handler fulfils. If it ever drifts, this
      // fails rather than silently testing a different payload.
      const fetchMock = scriptFetch([rawResponse(AUTH_OK_BODY)]);
      const { result } = renderHook(() => useAuthCheck());

      await flush();

      expect(result.current.state).toBe("authenticated");
      expect(result.current.user).toEqual({
        id: "e2e-user",
        email: "e2e@example.com",
        role: "user",
      });
      // The load-bearing half: one probe, no retry. So an e2e run measuring
      // `authCheckServed >= 3` cannot be explained by this body.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("treats a 200 with an unparseable body as a non-answer and spends the full retry budget", async () => {
      // `res.ok` is true and the content-type claims JSON, so this reaches
      // `res.json()` (useAuthCheck.ts:59), which rejects into the same catch as
      // a transport failure — indistinguishable from it by request count alone.
      const fetchMock = scriptFetch([
        rawResponse("<!doctype html><html>not json</html>"),
        rawResponse("<!doctype html><html>not json</html>"),
        rawResponse("<!doctype html><html>not json</html>"),
      ]);
      const { result } = renderHook(() => useAuthCheck());

      await flush();
      await flush(RETRY_DELAYS_MS[0]);
      await flush(RETRY_DELAYS_MS[1]);

      expect(result.current.state).toBe("unauthenticated");
      expect(result.current.user).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(FULL_PROBE_BUDGET);
    });

    it("recovers to authenticated when an unparseable 200 is followed by the stub body", async () => {
      const fetchMock = scriptFetch([
        rawResponse(""), // empty body — json() rejects, so it is a non-answer
        rawResponse(AUTH_OK_BODY),
      ]);
      const { result } = renderHook(() => useAuthCheck());

      await flush();
      // Not yet settled: an unparseable body must be retried, never read as
      // "you are signed out".
      expect(result.current.state).toBe("loading");

      await flush(RETRY_DELAYS_MS[0]);

      expect(result.current.state).toBe("authenticated");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
