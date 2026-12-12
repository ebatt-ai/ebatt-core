// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 1 — the /admin-interviews page server gate (spec §4.2, tests 1-7).
 *
 * The page is invoked directly, as `admin-catalogue-review/__tests__/page-gate.test.tsx` does:
 * `redirect()` and `notFound()` throw in Next, so the stubs throw too and a denied case cannot
 * pass by falling through. The REAL `requirePlatformRole` and `getCloudflareEnv` run; the tenant,
 * session, actor helpers and `next/headers` are stubbed. The cookie-store read count is asserted,
 * because the host gate must decide before any cookie is read (D1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";
const SESSION_COOKIE = "728-cookie";
const LOGIN = "/auth/login?returnTo=%2Fadmin-interviews";
/** Identity-checked: the page must pass the binding object it found. */
const DB_SENTINEL = Object.freeze({});

const mocks = vi.hoisted(() => ({
  host: "ebatt.ai",
  tenantId: "ebatt",
  cookieValue: undefined as string | undefined,
  cookieReads: 0,
  redirectCalls: [] as string[],
  getSession: vi.fn(),
  resolveTenantFromHost: vi.fn(),
  loadActorContext: vi.fn(),
  aiReleased: false,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
    throw new Error(`NEXT_REDIRECT: ${url}`);
  },
  notFound: (): never => {
    const err = new Error(NOT_FOUND_DIGEST) as Error & { digest?: string };
    err.digest = NOT_FOUND_DIGEST;
    throw err;
  },
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
  cookies: async () => {
    mocks.cookieReads += 1;
    return {
      get: (_name: string) =>
        mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
    };
  },
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenantFromHost: (...args: unknown[]) => mocks.resolveTenantFromHost(...args),
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: (...args: unknown[]) => mocks.getSession(...args),
}));

vi.mock("@/lib/orgs/actor-context", () => ({
  loadActorContext: (...args: unknown[]) => mocks.loadActorContext(...args),
}));

vi.mock("@/components/admin-interviews/ConsoleClient", async () => {
  const React = await import("react");
  return {
    default: (props: { canWriteGate: boolean; aiModeReleased: boolean; viewerUserId: string }) =>
      React.createElement("div", {
        "data-testid": "console-client",
        "data-can-write-gate": String(props.canWriteGate),
        "data-ai-mode-released": String(props.aiModeReleased),
        "data-viewer-user-id": props.viewerUserId,
      }),
  };
});

vi.mock("@/lib/interviews/ai/chat-access", () => ({
  get INTERVIEW_AI_MODE_RELEASED() {
    return mocks.aiReleased;
  },
}));

import InterviewConsolePage, { dynamic, metadata } from "@/app/admin-interviews/page";

const OPERATOR_ACTOR = { isOperatorStaff: true };
const NOT_OPERATOR_ACTOR = { isOperatorStaff: false };

function setCloudflareEnv(env: Record<string, unknown>): void {
  (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT] = { env };
}

function sessionOf(role: string): void {
  mocks.cookieValue = SESSION_COOKIE;
  mocks.getSession.mockResolvedValue({
    user: { id: "page-user-1", role },
    session: {},
    tenantId: "ebatt",
  });
}

function useHomeHost(): void {
  mocks.host = "ebatt.ai";
  mocks.tenantId = "ebatt";
}

function useTenantHost(): void {
  mocks.host = "kereru.example";
  mocks.tenantId = "kereru";
}

beforeEach(() => {
  mocks.host = "ebatt.ai";
  mocks.tenantId = "ebatt";
  mocks.cookieValue = undefined;
  mocks.cookieReads = 0;
  mocks.redirectCalls.length = 0;
  mocks.getSession.mockReset();
  mocks.resolveTenantFromHost.mockReset();
  mocks.resolveTenantFromHost.mockImplementation(async () => ({ id: mocks.tenantId }));
  mocks.loadActorContext.mockReset();
  mocks.loadActorContext.mockResolvedValue(OPERATOR_ACTOR);
  mocks.aiReleased = false;
  setCloudflareEnv({ DB: DB_SENTINEL });
});

afterEach(() => {
  cleanup();
  delete (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT];
});

describe("EBATT-728 /admin-interviews page — server-side gate", () => {
  it("should 404 a tenant host without reading the cookie store or the session", async () => {
    useTenantHost();
    await expect(InterviewConsolePage()).rejects.toThrow(NOT_FOUND_DIGEST);
    expect(mocks.cookieReads).toBe(0);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should 404 a tenant host even when a session cookie is present, not redirect", async () => {
    useTenantHost();
    mocks.cookieValue = SESSION_COOKIE;
    await expect(InterviewConsolePage()).rejects.toThrow(NOT_FOUND_DIGEST);
    expect(mocks.cookieReads).toBe(0);
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should redirect an anonymous home-host caller to login with returnTo", async () => {
    useHomeHost();
    await expect(InterviewConsolePage()).rejects.toThrow(`NEXT_REDIRECT: ${LOGIN}`);
    expect(mocks.redirectCalls).toEqual([LOGIN]);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("should redirect when getSession cannot resolve the cookie, passing the resolved tenant", async () => {
    useHomeHost();
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue(null);
    await expect(InterviewConsolePage()).rejects.toThrow(`NEXT_REDIRECT: ${LOGIN}`);
    expect(mocks.redirectCalls).toEqual([LOGIN]);
    expect(mocks.getSession).toHaveBeenCalledTimes(1);
    expect(mocks.getSession.mock.calls[0][0]).toBe(SESSION_COOKIE);
    expect(mocks.getSession.mock.calls[0][1].DB).toBe(DB_SENTINEL);
    expect(mocks.getSession.mock.calls[0][2]).toBe("ebatt");
  });

  it("should 404 an admin outside the operator organisation (the real platform guard runs)", async () => {
    useHomeHost();
    sessionOf("admin");
    mocks.loadActorContext.mockResolvedValue(NOT_OPERATOR_ACTOR);
    await expect(InterviewConsolePage()).rejects.toThrow(NOT_FOUND_DIGEST);
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should 404 a role below admin even with operator membership", async () => {
    useHomeHost();
    sessionOf("user");
    await expect(InterviewConsolePage()).rejects.toThrow(NOT_FOUND_DIGEST);
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should render the heading for an operator admin and an operator super_admin", async () => {
    useHomeHost();
    sessionOf("admin");
    render(await InterviewConsolePage());
    expect(screen.getByRole("heading", { level: 1, name: "Interview console" })).toBeInTheDocument();
    expect(document.querySelector("main")).not.toBeNull();
    expect(document.querySelector("main")).toHaveClass("interview-surface");
    cleanup();

    mocks.redirectCalls.length = 0;
    sessionOf("super_admin");
    render(await InterviewConsolePage());
    expect(screen.getByRole("heading", { level: 1, name: "Interview console" })).toBeInTheDocument();
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should pass canWriteGate true for an operator super_admin and false for an operator admin", async () => {
    useHomeHost();
    sessionOf("super_admin");
    render(await InterviewConsolePage());
    expect(screen.getByTestId("console-client")).toHaveAttribute("data-can-write-gate", "true");
    cleanup();

    sessionOf("admin");
    render(await InterviewConsolePage());
    expect(screen.getByTestId("console-client")).toHaveAttribute("data-can-write-gate", "false");
  });

  it("should pass the server's AI release flag to the console client (A2)", async () => {
    useHomeHost();
    sessionOf("admin");
    mocks.aiReleased = false;
    render(await InterviewConsolePage());
    expect(screen.getByTestId("console-client")).toHaveAttribute("data-ai-mode-released", "false");
    cleanup();

    mocks.aiReleased = true;
    render(await InterviewConsolePage());
    expect(screen.getByTestId("console-client")).toHaveAttribute("data-ai-mode-released", "true");
  });

  it("should pass the session user's id as viewerUserId (A10)", async () => {
    useHomeHost();
    for (const role of ["admin", "super_admin"]) {
      sessionOf(role);
      render(await InterviewConsolePage());
      expect(screen.getByTestId("console-client")).toHaveAttribute("data-viewer-user-id", "page-user-1");
      cleanup();
    }
  });

  it("should replace the Sprint 1 subtitle with the console client and keep the heading", async () => {
    useHomeHost();
    sessionOf("admin");
    render(await InterviewConsolePage());
    expect(screen.queryByText("Cohorts, launch gates and invitations.")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Interview console" })).toBeInTheDocument();
    expect(screen.getByTestId("console-client")).toBeInTheDocument();
  });

  it("should be force-dynamic and noindex", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("should fail closed when the DB binding is missing", async () => {
    useHomeHost();
    setCloudflareEnv({});
    await expect(InterviewConsolePage()).rejects.toThrow(/DB binding missing/);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });
});
