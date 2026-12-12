/**
 * Tests for admin review queue API route (EBATT-029D Sprint 4).
 * 8 tests: auth (401, 403), empty results, transmittals shape, RFIs shape,
 * approvals shape, sort order, counts match.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

vi.mock("@/lib/api/authorization", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/authorization")>(
    "@/lib/api/authorization",
  );
  return actual;
});

vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));

// Mock D1 queries
const mockAll = vi.fn();
const mockStatement = { all: mockAll, bind: vi.fn() };
const mockDb = {
  prepare: vi.fn().mockReturnValue(mockStatement),
  batch: vi.fn(),
  dump: vi.fn(),
  exec: vi.fn(),
};

// Inject D1 via globalThis
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
});

function authSuccess(
  role: string = "admin",
  isOperatorStaff = true,
) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "user-001",
      email: "admin@ebatt.ai",
      tenantId: "ebatt",
      role,
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff,
      },
    },
  };
}

function authFail() {
  return {
    success: false,
    error: "Not authenticated",
    status: 401,
  };
}

function emptyD1Result() {
  return {
    results: [],
    success: true,
    meta: { duration: 0, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
  };
}

async function callGet(): Promise<Response> {
  const { GET } = await import(
    "@/app/api/v1/admin/review-queue/route"
  );
  const req = new NextRequest("https://ebatt.ai/api/v1/admin/review-queue");
  return GET(req);
}

describe("GET /api/v1/admin/review-queue", () => {
  it("should return 401 for unauthenticated requests", async () => {
    mockAuth.mockResolvedValueOnce(authFail());
    const res = await callGet();
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it("should return 403 for non-admin users", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess("user"));
    const res = await callGet();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authorization_error");
  });

  it("should refuse a kereru-home admin with the operator-only message", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess("admin", false));
    const res = await callGet();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockDb.prepare).not.toHaveBeenCalled();
  });

  it("should return empty arrays when no pending items", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess());
    mockAll
      .mockResolvedValueOnce(emptyD1Result())
      .mockResolvedValueOnce(emptyD1Result())
      .mockResolvedValueOnce(emptyD1Result());

    const res = await callGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.items).toHaveLength(0);
    expect(body.result.counts).toEqual({
      transmittals: 0,
      rfis: 0,
      approvals: 0,
    });
  });

  it("should return pending transmittal acks with correct shape", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess());
    mockAll
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          {
            id: "tx-001",
            transmittal_no: "T-001",
            subject: "Review package",
            issued_at: 1712400000,
            project_id: "proj-001",
          },
        ],
      })
      .mockResolvedValueOnce(emptyD1Result())
      .mockResolvedValueOnce(emptyD1Result());

    const res = await callGet();
    const body = await res.json();
    expect(body.result.items).toHaveLength(1);
    const item = body.result.items[0];
    expect(item.type).toBe("transmittal");
    expect(item.id).toBe("tx-001");
    expect(item.reference).toBe("T-001");
    expect(item.title).toBe("Review package");
    expect(item.status).toBe("PENDING_ACK");
    expect(item.projectId).toBe("proj-001");
    expect(item.createdAt).toBe(1712400000);
  });

  it("should return open RFIs with correct shape", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess());
    mockAll
      .mockResolvedValueOnce(emptyD1Result())
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          {
            id: "rfi-001",
            rfi_no: "RFI-001",
            title: "Clarify battery specs",
            status: "OPEN",
            raised_at: 1712300000,
            project_id: "proj-002",
          },
        ],
      })
      .mockResolvedValueOnce(emptyD1Result());

    const res = await callGet();
    const body = await res.json();
    expect(body.result.items).toHaveLength(1);
    const item = body.result.items[0];
    expect(item.type).toBe("rfi");
    expect(item.id).toBe("rfi-001");
    expect(item.reference).toBe("RFI-001");
    expect(item.title).toBe("Clarify battery specs");
    expect(item.status).toBe("OPEN");
    expect(item.projectId).toBe("proj-002");
  });

  it("should return IFA documents with correct shape", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess());
    mockAll
      .mockResolvedValueOnce(emptyD1Result())
      .mockResolvedValueOnce(emptyD1Result())
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          {
            id: "doc-001",
            doc_number: "DOC-0001",
            title: "Battery sizing report",
            current_status: "S2",
            updated_at: 1712200000,
            project_id: "proj-003",
          },
        ],
      });

    const res = await callGet();
    const body = await res.json();
    expect(body.result.items).toHaveLength(1);
    const item = body.result.items[0];
    expect(item.type).toBe("approval");
    expect(item.id).toBe("doc-001");
    expect(item.reference).toBe("DOC-0001");
    expect(item.status).toBe("S2");
    expect(item.projectId).toBe("proj-003");
  });

  it("should sort items by createdAt descending", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess());
    mockAll
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          { id: "tx-1", transmittal_no: "T-1", subject: "Old", issued_at: 1000, project_id: "p1" },
        ],
      })
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          { id: "rfi-1", rfi_no: "R-1", title: "Newest", status: "OPEN", raised_at: 3000, project_id: "p2" },
        ],
      })
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          { id: "doc-1", doc_number: "D-1", title: "Middle", current_status: "S2", updated_at: 2000, project_id: "p3" },
        ],
      });

    const res = await callGet();
    const body = await res.json();
    expect(body.result.items).toHaveLength(3);
    expect(body.result.items[0].id).toBe("rfi-1");
    expect(body.result.items[1].id).toBe("doc-1");
    expect(body.result.items[2].id).toBe("tx-1");
  });

  it("should have counts matching array lengths", async () => {
    mockAuth.mockResolvedValueOnce(authSuccess());
    mockAll
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          { id: "tx-1", transmittal_no: "T-1", subject: "A", issued_at: 100, project_id: "p1" },
          { id: "tx-2", transmittal_no: "T-2", subject: "B", issued_at: 200, project_id: "p1" },
        ],
      })
      .mockResolvedValueOnce({
        ...emptyD1Result(),
        results: [
          { id: "rfi-1", rfi_no: "R-1", title: "C", status: "OPEN", raised_at: 300, project_id: "p2" },
        ],
      })
      .mockResolvedValueOnce(emptyD1Result());

    const res = await callGet();
    const body = await res.json();
    expect(body.result.counts.transmittals).toBe(2);
    expect(body.result.counts.rfis).toBe(1);
    expect(body.result.counts.approvals).toBe(0);
    expect(body.result.items).toHaveLength(3);
  });
});
