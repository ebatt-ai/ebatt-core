/**
 * API route tests for EBATT-023 Sprint 4.
 * Tests route logic: auth, validation, orchestrator calls, response shapes.
 * Mocks: authenticateRequest, D1 queries, WorkflowOrchestrator.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProjectRow } from "@/lib/workflow/types";

// --- Mocks ---

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/workflow/queries", () => ({
  createProject: vi.fn(),
  getProject: vi.fn(),
  getProjectForUser: vi.fn(),
  listProjects: vi.fn(),
  getWorkflowByProject: vi.fn(),
  updateProjectStatus: vi.fn(),
  getPhaseHistory: vi.fn(),
}));

vi.mock("@/lib/workflow/orchestrator", () => ({
  WorkflowOrchestrator: vi.fn().mockImplementation(() => ({
    startWorkflow: vi.fn(),
    getWorkflowStatus: vi.fn(),
    executePhase: vi.fn(),
    advanceToNextPhase: vi.fn(),
    requestApproval: vi.fn(),
    processApproval: vi.fn(),
  })),
}));

// Mock the cloudflare context
const mockDB = {} as D1Database;
(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: mockDB },
};

import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  createProject,
  getProjectForUser,
  listProjects,
  getWorkflowByProject,
  getPhaseHistory,
} from "@/lib/workflow/queries";
import { WorkflowOrchestrator } from "@/lib/workflow/orchestrator";

const mockedAuth = vi.mocked(authenticateRequest);
const mockedCreateProject = vi.mocked(createProject);
const mockedGetProjectForUser = vi.mocked(getProjectForUser);
const mockedListProjects = vi.mocked(listProjects);
const mockedGetWorkflowByProject = vi.mocked(getWorkflowByProject);
const mockedGetPhaseHistory = vi.mocked(getPhaseHistory);

const AUTH_SUCCESS = {
  success: true as const,
  context: {
    authMethod: "session" as const,
    userId: "user_123",
    email: "test@ebatt.ai",
    tenantId: "ebatt",
    rateLimitTier: "free" as const,
    role: "user" as const,
  },
  tenant: {
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
    displayName: "eBatt.ai",
    fromEmail: "reports@ebatt.ai",
    replyToEmail: "support@ebatt.ai",
    corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai",
    stripeProductPrefix: "eBatt.ai",
    sourceSite: "ebatt.ai",
  },
};

const AUTH_FAILURE = {
  success: false as const,
  error: "Authentication required",
  status: 401 as const,
};

function makeRequest(
  url: string,
  opts?: { method?: string; body?: unknown },
): NextRequest {
  const init: RequestInit = { method: opts?.method ?? "GET" };
  if (opts?.body) {
    init.method = "POST";
    init.body = JSON.stringify(opts.body);
    init.headers = { "Content-Type": "application/json" };
  }
  return new NextRequest(new URL(url, "https://ebatt.ai"), init as never);
}

/** Project owned by AUTH_SUCCESS's user — default for the #981 owner gate. */
const OWNED_PROJECT: ProjectRow = {
  id: "proj_1",
  tenant_id: "ebatt",
  user_id: "user_123",
  name: "Owned",
  description: null,
  application_type: null,
  system_voltage: null,
  status: "active",
  created_at: "2026-02-24T00:00:00Z",
  updated_at: "2026-02-24T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetProjectForUser.mockResolvedValue(OWNED_PROJECT);
});

// --- Projects route: POST + GET ---
describe("POST /api/v1/workflow/projects", () => {
  it("should return 401 when unauthenticated", async () => {
    mockedAuth.mockResolvedValue(AUTH_FAILURE);
    const { POST } = await import("@/app/api/v1/workflow/projects/route");
    const res = await POST(makeRequest("https://ebatt.ai/api/v1/workflow/projects", {
      body: { name: "Test Project" },
    }));
    expect(res.status).toBe(401);
  });

  it("should return 400 for invalid body", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    const { POST } = await import("@/app/api/v1/workflow/projects/route");
    const res = await POST(makeRequest("https://ebatt.ai/api/v1/workflow/projects", {
      body: { name: "" }, // min 1 char
    }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
  });

  it("should create project with valid data", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedCreateProject.mockResolvedValue({
      id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      name: "Test Project",
      description: null,
      application_type: "substation",
      system_voltage: 125,
      status: "draft",
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });

    const { POST } = await import("@/app/api/v1/workflow/projects/route");
    const res = await POST(makeRequest("https://ebatt.ai/api/v1/workflow/projects", {
      body: { name: "Test Project", applicationType: "substation", systemVoltage: 125 },
    }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.id).toBe("proj_abc123");
  });
});

describe("GET /api/v1/workflow/projects", () => {
  it("should return 401 when unauthenticated", async () => {
    mockedAuth.mockResolvedValue(AUTH_FAILURE);
    const { GET } = await import("@/app/api/v1/workflow/projects/route");
    const res = await GET(makeRequest("https://ebatt.ai/api/v1/workflow/projects"));
    expect(res.status).toBe(401);
  });

  it("should list projects with pagination", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedListProjects.mockResolvedValue({
      projects: [{
        id: "proj_abc123",
        tenant_id: "ebatt",
        user_id: "user_123",
        name: "Test",
        description: null,
        application_type: null,
        system_voltage: null,
        status: "draft",
        created_at: "2026-02-24T00:00:00Z",
        updated_at: "2026-02-24T00:00:00Z",
      }],
      total: 1,
    });

    const { GET } = await import("@/app/api/v1/workflow/projects/route");
    const res = await GET(makeRequest("https://ebatt.ai/api/v1/workflow/projects?page=1&pageSize=10"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.projects).toHaveLength(1);
    expect(data.result.total).toBe(1);
  });
});

// --- Project detail route: GET ---
describe("GET /api/v1/workflow/projects/:projectId", () => {
  it("should return 404 for missing project", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetProjectForUser.mockResolvedValue(null);

    const { GET } = await import("@/app/api/v1/workflow/projects/[projectId]/route");
    const res = await GET(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_missing"),
      { params: Promise.resolve({ projectId: "proj_missing" }) },
    );
    expect(res.status).toBe(404);
  });

  it("should return project with workflow", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetProjectForUser.mockResolvedValue({
      id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      name: "Test",
      description: null,
      application_type: null,
      system_voltage: 48,
      status: "active",
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });
    mockedGetWorkflowByProject.mockResolvedValue({
      id: "wf_abc123",
      project_id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      status: "active",
      current_phase: "load-profile",
      started_at: null,
      completed_at: null,
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });

    const { GET } = await import("@/app/api/v1/workflow/projects/[projectId]/route");
    const res = await GET(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123"),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.project.id).toBe("proj_abc123");
    expect(data.result.workflow.id).toBe("wf_abc123");
  });
});

// --- Workflow route: POST + GET ---
describe("POST /api/v1/workflow/projects/:projectId/workflow", () => {
  it("should return 404 for missing project", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetProjectForUser.mockResolvedValue(null);

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_missing/workflow", { method: "POST" }),
      { params: Promise.resolve({ projectId: "proj_missing" }) },
    );
    expect(res.status).toBe(404);
  });

  it("should reject if workflow already exists", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetProjectForUser.mockResolvedValue({
      id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      name: "Test",
      description: null,
      application_type: null,
      system_voltage: null,
      status: "active",
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });
    mockedGetWorkflowByProject.mockResolvedValue({
      id: "wf_existing",
      project_id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      status: "active",
      current_phase: "load-profile",
      started_at: null,
      completed_at: null,
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow", { method: "POST" }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.message).toContain("already has an active workflow");
  });
});

describe("GET /api/v1/workflow/projects/:projectId/workflow", () => {
  it("should return 404 if no workflow", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue(null);

    const { GET } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/route");
    const res = await GET(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow"),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(404);
  });
});

// --- Execute route: POST ---
describe("POST /api/v1/workflow/projects/:projectId/workflow/execute", () => {
  it("should return 404 if no workflow", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue(null);

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/execute/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/execute", {
        body: {},
      }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(404);
  });

  it("should validate load-profile input", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue({
      id: "wf_abc123",
      project_id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      status: "active",
      current_phase: "load-profile",
      started_at: null,
      completed_at: null,
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/execute/route");
    // Missing required fields
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/execute", {
        body: { loads: [] }, // empty loads
      }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(400);
  });

  it("should validate spatial-layout input", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue({
      id: "wf_abc123",
      project_id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      status: "active",
      current_phase: "spatial-layout",
      started_at: null,
      completed_at: null,
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/execute/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/execute", {
        body: { length: -1, width: 5, height: 3 }, // negative length
      }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(400);
  });
});

// --- Advance route: POST ---
describe("POST /api/v1/workflow/projects/:projectId/workflow/advance", () => {
  it("should return 401 when unauthenticated", async () => {
    mockedAuth.mockResolvedValue(AUTH_FAILURE);

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/advance/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/advance", { method: "POST" }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(401);
  });

  it("should return 404 if no workflow", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue(null);

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/advance/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/advance", { method: "POST" }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(404);
  });
});

// --- Approve route: POST ---
describe("POST /api/v1/workflow/projects/:projectId/workflow/approve", () => {
  it("should return 404 if no workflow", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue(null);

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/approve/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/approve", {
        body: { action: "request" },
      }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(404);
  });

  it("should validate approval action schema", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue({
      id: "wf_abc123",
      project_id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      status: "active",
      current_phase: "ieee485-calc",
      started_at: null,
      completed_at: null,
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/approve/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/approve", {
        body: { action: "invalid" }, // not 'request' or 'decide'
      }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(400);
  });

  it("should accept valid decide action", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue({
      id: "wf_abc123",
      project_id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      status: "active",
      current_phase: "ieee485-calc",
      started_at: null,
      completed_at: null,
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });

    // Mock the orchestrator processApproval — must use function (not arrow) for constructor
    const mockProcessApproval = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(WorkflowOrchestrator).mockImplementation(function (this: any) {
      this.processApproval = mockProcessApproval;
      return this;
    } as any);

    const { POST } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/approve/route");
    const res = await POST(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/approve", {
        body: { action: "decide", decision: "approve", comments: "LGTM" },
      }),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.approved).toBe(true);
  });
});

// --- History route: GET ---
describe("GET /api/v1/workflow/projects/:projectId/workflow/history", () => {
  it("should return 404 if no workflow", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue(null);

    const { GET } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/history/route");
    const res = await GET(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/history"),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(404);
  });

  it("should return phase history", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedGetWorkflowByProject.mockResolvedValue({
      id: "wf_abc123",
      project_id: "proj_abc123",
      tenant_id: "ebatt",
      user_id: "user_123",
      status: "active",
      current_phase: "ieee485-calc",
      started_at: null,
      completed_at: null,
      created_at: "2026-02-24T00:00:00Z",
      updated_at: "2026-02-24T00:00:00Z",
    });
    mockedGetPhaseHistory.mockResolvedValue([
      {
        id: 1,
        workflow_id: "wf_abc123",
        tenant_id: "ebatt",
        phase: "load-profile",
        from_status: "none",
        to_status: "pending",
        actor: "system",
        reason: "Workflow created",
        created_at: "2026-02-24T00:00:00Z",
      },
    ]);

    const { GET } = await import("@/app/api/v1/workflow/projects/[projectId]/workflow/history/route");
    const res = await GET(
      makeRequest("https://ebatt.ai/api/v1/workflow/projects/proj_abc123/workflow/history"),
      { params: Promise.resolve({ projectId: "proj_abc123" }) },
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.history).toHaveLength(1);
  });
});

// --- Cache-Control header ---
describe("Cache-Control headers", () => {
  it("should have no-store on all responses", async () => {
    mockedAuth.mockResolvedValue(AUTH_SUCCESS);
    mockedListProjects.mockResolvedValue({ projects: [], total: 0 });

    const { GET } = await import("@/app/api/v1/workflow/projects/route");
    const res = await GET(makeRequest("https://ebatt.ai/api/v1/workflow/projects"));
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });
});
