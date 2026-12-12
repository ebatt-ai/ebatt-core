/**
 * EBATT-923 Sprint 6 — GET /api/v1/projects/[id]/readiness (spec §5 Sprint 6, cases 1–8).
 *
 * Auth, the project lookup and the evaluator are mocked; `projectScope`, `apiSuccess` and
 * `apiError` stay real so case 4 pins the exact scope argument and case 5 pins the envelope.
 * The evaluator's own behaviour is covered by missing.test.ts; this file proves the door.
 */
vi.mock("server-only", () => ({}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { projectScope } from "@/lib/data/project-scope";
import type { ProjectContext } from "@/lib/project-context/types";
import type { ActorContext } from "@/lib/orgs/actor-context";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGet = vi.fn();
vi.mock("@/lib/project-context/queries", () => ({
  getProjectContext: (...args: unknown[]) => mockGet(...args),
}));

const mockEval = vi.fn();
vi.mock("@/lib/ai/readiness/missing", () => ({
  evaluateReadiness: (...args: unknown[]) => mockEval(...args),
}));

const CF_KEY = Symbol.for("__cloudflare-context__");
const PROJECT_ID = "project-x";

const ACTOR = {
  org: { id: "org-x", slug: "x", kind: "business", name: "X" },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
} as unknown as ActorContext;

const AUTH_CONTEXT = {
  authMethod: "session",
  userId: "user-1",
  email: "user-1@example.com",
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
  actor: ACTOR,
};

function authAs(): void {
  mockAuth.mockResolvedValue({ success: true, context: AUTH_CONTEXT });
}

const PROJECT = { id: PROJECT_ID, name: "Readiness fixture" } as unknown as ProjectContext;

function request(id = PROJECT_ID): NextRequest {
  return new NextRequest(`http://localhost/api/v1/projects/${id}/readiness`);
}

async function call(id = PROJECT_ID): Promise<Response> {
  const { GET } = await import("@/app/api/v1/projects/[id]/readiness/route");
  return GET(request(id), { params: Promise.resolve({ id }) });
}

function setEnv(env: Record<string, unknown>): void {
  (globalThis as Record<symbol, unknown>)[CF_KEY] = { env };
}

beforeEach(() => {
  vi.clearAllMocks();
  setEnv({ DB: {} });
  authAs();
  mockGet.mockResolvedValue(PROJECT);
  mockEval.mockReturnValue({ ready: false, method: "ieee485", chemistry: "vrla", missing: [] });
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_KEY];
  vi.restoreAllMocks();
});

describe("GET /api/v1/projects/[id]/readiness", () => {
  it("1: should answer 401 authentication_error without a session", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      status: 401,
      error: "Authentication required — please sign in",
    });

    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(401);
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("authentication_error");
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockEval).not.toHaveBeenCalled();
  });

  it("2: should answer 503 internal_error without a DB binding, before auth", async () => {
    setEnv({});

    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(json.error.type).toBe("internal_error");
    expect(json.error.message).toBe("Service temporarily unavailable");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("3: should answer 404 with the shipped body for an unknown project", async () => {
    mockGet.mockResolvedValue(null);

    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("internal_error");
    expect(json.error.message).toBe("Project not found");
    expect(json.metadata.apiVersion).toBe("1.0.0");
    expect(typeof json.metadata.requestId).toBe("string");
    expect(mockEval).not.toHaveBeenCalled();
  });

  it("4: should scope another org's project to the same 404 and pass projectScope(auth.context)", async () => {
    mockGet.mockResolvedValue(null);

    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json).toEqual({
      success: false,
      error: { type: "internal_error", message: "Project not found" },
      metadata: { apiVersion: "1.0.0", requestId: expect.any(String) },
    });
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith({}, PROJECT_ID, projectScope(AUTH_CONTEXT));
  });

  it("5: should answer the 200 envelope with exactly the four result keys", async () => {
    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.metadata.standard).toBe("EBATT-923");
    expect(json.metadata.apiVersion).toBe("1.0.0");
    expect(Object.keys(json.result).sort()).toEqual(["chemistry", "method", "missing", "ready"]);
  });

  it("6: should return the evaluator's result unchanged", async () => {
    const sentinel = {
      ready: true,
      method: "lfp1",
      chemistry: "lithium",
      missing: [],
      unmodelled: { note: "sentinel" },
    };
    mockEval.mockReturnValue(sentinel);

    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.result).toEqual(sentinel);
    expect(mockEval).toHaveBeenCalledWith(PROJECT);
  });

  it("7: should log project_readiness_error with the request id and answer 500 when the lookup throws", async () => {
    mockGet.mockRejectedValue(new Error("boom"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error.type).toBe("internal_error");
    expect(json.error.message).toBe("An unexpected error occurred");
    expect(errorSpy).toHaveBeenCalledTimes(1);

    const logged = JSON.parse(String(errorSpy.mock.calls[0][0]));
    expect(logged).toMatchObject({ event: "project_readiness_error", error: "boom" });
    expect(logged.requestId).toBe(json.metadata.requestId);
  });

  it("8: should pass a null chemistry and method through unchanged", async () => {
    mockEval.mockReturnValue({
      ready: false,
      method: null,
      chemistry: null,
      missing: [{ key: "batteryType", unit: null, question: "q", defaultable: false }],
    });

    const res = await call();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.result.method).toBeNull();
    expect(json.result.chemistry).toBeNull();
    expect(json.result.missing).toHaveLength(1);
  });
});
