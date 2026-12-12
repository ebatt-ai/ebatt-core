/**
 * EBATT-535 Sprint 3: POST /api/v1/projects/[id]/requirements (T3-1 … T3-8).
 * Auth and the library writer are mocked; RequirementsWriteSchema is the real one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/project-context/requirements", () => ({ writeProjectRequirements: vi.fn() }));
// EBATT-539: the route calls .catch on this, so the mock must return a Promise.
vi.mock("@/lib/project-documents/queries", () => ({ confirmFiledUploads: vi.fn(async () => 0) }));

import { POST } from "@/app/api/v1/projects/[id]/requirements/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { writeProjectRequirements } from "@/lib/project-context/requirements";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockWrite = writeProjectRequirements as ReturnType<typeof vi.fn>;
const mockDb = {} as any;
const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const VALID_BODY = { values: { systemVoltageV: 108, agingFactor: 1.25 }, source: "spec:abc" };
const WRITE_RESULT = { project: { id: "proj-1" }, saved: ["systemVoltageV", "agingFactor"] };
/** One more than the route's WRITE_MAX (30 per minute per user). */
const OVER_LIMIT_REQUESTS = 31;

const authOk = (userId = "user-1"): unknown => ({
  success: true,
  context: { userId, email: "t@ebatt.ai", tenantId: "ebatt", role: "user", authMethod: "session", rateLimitTier: "free" },
  tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
});

function post(body: unknown): Promise<Response> {
  const req = new NextRequest("http://localhost/api/v1/projects/proj-1/requirements", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ id: "proj-1" }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[CF_CONTEXT] = { env: { DB: mockDb } };
  mockAuth.mockResolvedValue(authOk());
});

describe("POST /api/v1/projects/[id]/requirements (EBATT-535)", () => {
  it("T3-1: should return 401 and not write when authentication fails", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const res = await post(VALID_BODY);
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("T3-2: should return 400 Invalid JSON body for a non-JSON body", async () => {
    const res = await post("not json{");
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Invalid JSON body");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("T3-3: should return 400 with zod issues when a value is out of bounds", async () => {
    const res = await post({ values: { agingFactor: 3 }, source: "user" });
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details.issues).toEqual(expect.arrayContaining([expect.any(Object)]));
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("T3-4: should return 404 when the project is missing or not owned", async () => {
    mockWrite.mockResolvedValue(null);
    const res = await post(VALID_BODY);
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Project not found");
  });

  it("T3-5: should return 200 with the writer's project and saved fields", async () => {
    mockWrite.mockResolvedValue(WRITE_RESULT);
    const res = await post(VALID_BODY);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.result.saved).toEqual(WRITE_RESULT.saved);
    expect(body.result.project).toEqual(WRITE_RESULT.project);
    expect(body.metadata.standard).toBe("EBATT-535");
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(mockWrite).toHaveBeenCalledWith(
      mockDb, "proj-1", "user-1", VALID_BODY, expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    );
  });

  it("T3-6: should return 429 on the 31st write in one window", async () => {
    mockAuth.mockResolvedValue(authOk("user-rate-limit"));
    mockWrite.mockResolvedValue(WRITE_RESULT);
    const responses: Response[] = [];
    for (let i = 0; i < OVER_LIMIT_REQUESTS; i++) responses.push(await post(VALID_BODY));
    expect(responses.slice(0, 30).every((r) => r.status === 200)).toBe(true);
    expect(responses[30].status).toBe(429);
    expect((await responses[30].json()).error.type).toBe("rate_limit_exceeded");
  });

  it("T3-7: should return 500 without leaking the internal error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockWrite.mockRejectedValue(new Error("D1 exploded"));
    const res = await post(VALID_BODY);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("D1 exploded");
    spy.mockRestore();
  });

  it("T3-8: should return 503 when the DB binding is missing", async () => {
    (globalThis as any)[CF_CONTEXT] = { env: {} };
    const res = await post(VALID_BODY);
    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
  });
});
