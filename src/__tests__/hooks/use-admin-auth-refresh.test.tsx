// @vitest-environment jsdom
/**
 * EBATT-841 (#2704): useAdminAuth must re-probe GET /api/auth/check when the pathname changes,
 * because the header is rendered by the root layout and survives App Router client navigation.
 * A sign-in completed by `router.push` from /auth/login or /auth/verify must therefore show the
 * account menu on the next page view, not only after a hard reload.
 *
 * T1-T5 pin the contract from SPEC §5: one probe per pathname per hook instance (no polling, no
 * per-render refetch), and a `cancelled` guard so a response from a page the visitor has left
 * cannot overwrite the new page's answer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act, cleanup } from "@testing-library/react";

let mockPathname = "/auth/login";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

import { useAdminAuth } from "@/hooks/useAdminAuth";

type FetchImpl = (_input: RequestInfo | URL, _init?: RequestInit) => Promise<Response>;

interface AuthBody {
  authenticated: boolean;
  user: { id: string; email: string; role: string } | null;
}

const ANONYMOUS: AuthBody = { authenticated: false, user: null };
const ADMIN: AuthBody = {
  authenticated: true,
  user: { id: "u-admin", email: "admin@example.com", role: "admin" },
};
const BUYER: AuthBody = {
  authenticated: true,
  user: { id: "u-buyer", email: "buyer@example.com", role: "user" },
};

function jsonResponse(status: number, body: AuthBody): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn<FetchImpl>>;

function stubFetch(impl: FetchImpl): void {
  fetchMock = vi.fn<FetchImpl>(impl);
  vi.stubGlobal("fetch", fetchMock);
}

function calls(): number {
  return fetchMock.mock.calls.length;
}

beforeEach(() => {
  mockPathname = "/auth/login";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useAdminAuth — re-probe on pathname change (EBATT-841)", () => {
  it("T1: probes once on mount and settles unauthenticated for an anonymous visitor", async () => {
    stubFetch(async () => jsonResponse(200, ANONYMOUS));

    const { result } = renderHook(() => useAdminAuth());
    expect(result.current.state).toBe("loading");

    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));
    expect(calls()).toBe(1);
    expect(result.current.user).toBeNull();
    expect(result.current.isAdmin).toBe(false);
  });

  it("T2: re-probes when the pathname changes and settles ready on the admin body", async () => {
    let call = 0;
    stubFetch(async () => (++call === 1 ? jsonResponse(200, ANONYMOUS) : jsonResponse(200, ADMIN)));

    const { result, rerender } = renderHook(() => useAdminAuth());
    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));

    mockPathname = "/tools";
    rerender();

    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(calls()).toBe(2);
    expect(result.current.isAdmin).toBe(true);
    expect(result.current.user?.email).toBe("admin@example.com");
  });

  it("T3: does not re-probe when rerendered at the same pathname", async () => {
    stubFetch(async () => jsonResponse(200, ANONYMOUS));

    const { result, rerender } = renderHook(() => useAdminAuth());
    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));
    expect(calls()).toBe(1);

    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    expect(calls()).toBe(1);
  });

  it("T4: a stale anonymous response cannot overwrite the new page's signed-in answer", async () => {
    let resolveFirst!: (value: Response) => void;
    const firstProbe = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    let call = 0;
    stubFetch(() => (++call === 1 ? firstProbe : Promise.resolve(jsonResponse(200, ADMIN))));

    const { result, rerender } = renderHook(() => useAdminAuth());
    expect(calls()).toBe(1);

    mockPathname = "/tools";
    rerender();
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(calls()).toBe(2);

    await act(async () => {
      resolveFirst(jsonResponse(200, ANONYMOUS));
      await Promise.resolve();
    });

    expect(result.current.state).toBe("ready");
    expect(result.current.isAdmin).toBe(true);
  });

  it("T5: a non-admin signed-in user settles forbidden with the user populated", async () => {
    let call = 0;
    stubFetch(async () => (++call === 1 ? jsonResponse(200, ANONYMOUS) : jsonResponse(200, BUYER)));

    const { result, rerender } = renderHook(() => useAdminAuth());
    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));

    mockPathname = "/tools";
    rerender();

    await waitFor(() => expect(result.current.state).toBe("forbidden"));
    expect(result.current.user?.email).toBe("buyer@example.com");
    expect(result.current.isAdmin).toBe(false);
  });
});
