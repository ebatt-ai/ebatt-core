/**
 * EBATT-539 Sprint 5: Confirm & Save to Project ends the review of the uploads it
 * cites (T5-1 … T5-7). Auth, the writer and confirmFiledUploads are mocked for the
 * route cases; T5-6 exercises the real confirmFiledUploads against a D1 mock.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/project-context/requirements", () => ({ writeProjectRequirements: vi.fn() }));
vi.mock("@/lib/project-documents/queries", () => ({ confirmFiledUploads: vi.fn(async () => 0) }));

import { POST } from "@/app/api/v1/projects/[id]/requirements/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { writeProjectRequirements } from "@/lib/project-context/requirements";
import { confirmFiledUploads } from "@/lib/project-documents/queries";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockWrite = writeProjectRequirements as ReturnType<typeof vi.fn>;
const mockConfirm = confirmFiledUploads as ReturnType<typeof vi.fn>;
const mockDb = {} as any;
const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const WRITE_RESULT = { project: { id: "proj-1" }, saved: ["systemVoltageV"] };

const authOk = (): unknown => ({
  success: true,
  context: { userId: "user-1", email: "t@ebatt.ai", tenantId: "ebatt", role: "user", authMethod: "session", rateLimitTier: "free" },
  tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
});

function post(body: unknown): Promise<Response> {
  const req = new NextRequest("http://localhost/api/v1/projects/proj-1/requirements", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ id: "proj-1" }) });
}

/** The ids argument of the single confirmFiledUploads call. */
function confirmedIds(): string[] {
  expect(mockConfirm).toHaveBeenCalledTimes(1);
  return mockConfirm.mock.calls[0][1] as string[];
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[CF_CONTEXT] = { env: { DB: mockDb } };
  mockAuth.mockResolvedValue(authOk());
  mockWrite.mockResolvedValue(WRITE_RESULT);
});

describe("POST /api/v1/projects/[id]/requirements — confirm cited uploads (EBATT-539)", () => {
  it("T5-1: should confirm the upload cited by source and return the writer's result unchanged", async () => {
    const res = await post({ values: { systemVoltageV: 108 }, source: "spec:up-1" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.result).toEqual({ project: WRITE_RESULT.project, saved: WRITE_RESULT.saved });
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(mockConfirm).toHaveBeenCalledWith(mockDb, ["up-1"], "proj-1", "user-1");
  });

  it("T5-2: should deduplicate ids cited by source and fieldSources", async () => {
    await post({
      values: { backupTimeMinutes: 480, redundancy: "N+1" },
      source: "spec:up-1",
      fieldSources: { backupTimeMinutes: "spec:up-2", redundancy: "spec:up-1" },
    });
    expect([...confirmedIds()].sort()).toEqual(["up-1", "up-2"]);
  });

  it("T5-3: should pass no ids when the write cites no spec source", async () => {
    await post({ values: { systemVoltageV: 108 }, source: "user" });
    expect(confirmedIds()).toEqual([]);
  });

  it("T5-4: should still return 200 and log when confirming the uploads fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockConfirm.mockRejectedValueOnce(new Error("D1 busy"));
    const res = await post({ values: { systemVoltageV: 108 }, source: "spec:up-1" });
    expect(res.status).toBe(200);
    expect((await res.json()).result).toEqual({ project: WRITE_RESULT.project, saved: WRITE_RESULT.saved });
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(spy.mock.calls[0][0] as string);
    expect(logged.event).toBe("requirements_upload_confirm_error");
    expect(logged.error).toBe("D1 busy");
    spy.mockRestore();
  });

  it("T5-5: should return 404 and confirm nothing when the project is not the caller's", async () => {
    mockWrite.mockResolvedValue(null);
    const res = await post({ values: { systemVoltageV: 108 }, source: "spec:up-1" });
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Project not found");
    expect(mockConfirm).not.toHaveBeenCalled();
  });

  it("T5-7: should ignore calculator sources and keep only spec ids", async () => {
    await post({
      values: { systemVoltageV: 108, backupTimeMinutes: 480 },
      source: "calculator:ieee485",
      fieldSources: { backupTimeMinutes: "spec:up-3" },
    });
    expect(confirmedIds()).toEqual(["up-3"]);
  });
});

describe("confirmFiledUploads SQL (EBATT-539, real function)", () => {
  it("T5-6: should bind ids, user and project and only move filed uploads in review", async () => {
    const { confirmFiledUploads: real } = await vi.importActual<
      typeof import("@/lib/project-documents/queries")
    >("@/lib/project-documents/queries");
    const bind = vi.fn(() => ({ run: vi.fn(async () => ({ meta: { changes: 2 } })) }));
    const prepare = vi.fn((_sql: string) => ({ bind }));
    const db = { prepare } as any;

    await expect(real(db, ["up-1", "up-2"], "p1", "user-1")).resolves.toBe(2);
    expect(bind).toHaveBeenCalledWith("up-1", "up-2", "user-1", "p1");
    const sql = prepare.mock.calls[0][0];
    expect(sql).toContain("IN (?, ?)");
    expect(sql).toContain("user_id = ?");
    expect(sql).toContain("project_id = ?");
    expect(sql).toContain("status = 'review'");
    expect(sql).toContain("SET status = 'confirmed'");

    await expect(real(db, [], "p1", "user-1")).resolves.toBe(0);
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});
