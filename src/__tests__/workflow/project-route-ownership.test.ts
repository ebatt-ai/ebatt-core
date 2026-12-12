/**
 * EBATT-BUGFIX-990 (#981) — owner gate on every legacy workflow REST handler
 * under /api/v1/workflow/projects/[projectId]/**.
 *
 * Every handler must resolve the project through getProjectForUser (tenant AND
 * projects.user_id — the project's OWNER, per the EBATT-508 P11 ruling) before
 * any workflow read, body parse or orchestrator call. Matrix, per handler:
 *   T1. Owner → 2xx, gate called with (DB, id, tenant, owner).
 *   T2. Same-tenant non-owner → 404; no workflow read, no orchestrator, no write.
 *   T3. Other tenant → 404; same no-side-effect assertions.
 *   T4. Absent project → 404; T2/T3/T4 bodies identical apart from requestId.
 *
 * The getProjectForUser mock is ownership-aware: it returns the row only for
 * the exact (id, tenant, owner) triple, so a handler that drops the userId
 * argument (or skips the gate) turns these cases red. getWorkflowByProject
 * resolves a live workflow for every caller, so a passing denial is
 * attributable to the gate rather than to "no workflow found".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProjectRow, WorkflowRow } from "@/lib/workflow/types";

// --- Mocks ---

const orch = vi.hoisted(() => ({
  startWorkflow: vi.fn(),
  getWorkflowStatus: vi.fn(),
  executePhase: vi.fn(),
  advanceToNextPhase: vi.fn(),
  requestApproval: vi.fn(),
  processApproval: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/workflow/queries", () => ({
  getProject: vi.fn(),
  getProjectForUser: vi.fn(),
  getWorkflowByProject: vi.fn(),
  updateProjectStatus: vi.fn(),
  getPhaseHistory: vi.fn(),
}));

vi.mock("@/lib/workflow/orchestrator", () => ({
  WorkflowOrchestrator: vi.fn(function WorkflowOrchestrator() {
    return orch;
  }),
}));

const mockDB = {} as D1Database;
(globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: mockDB },
};

import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  getProject,
  getProjectForUser,
  getWorkflowByProject,
  updateProjectStatus,
  getPhaseHistory,
} from "@/lib/workflow/queries";
import { WorkflowOrchestrator } from "@/lib/workflow/orchestrator";

const mockedAuth = vi.mocked(authenticateRequest);
const mockedGetProject = vi.mocked(getProject);
const mockedGetProjectForUser = vi.mocked(getProjectForUser);
const mockedGetWorkflowByProject = vi.mocked(getWorkflowByProject);
const mockedUpdateProjectStatus = vi.mocked(updateProjectStatus);
const mockedGetPhaseHistory = vi.mocked(getPhaseHistory);
const mockedOrchestrator = vi.mocked(WorkflowOrchestrator);

// --- Fixtures ---

const OWNER_TENANT = "ebatt";
const OWNER_USER = "user_owner";
const OWNED_ID = "proj_owned";
const ABSENT_ID = "proj_absent";

const OWNED_PROJECT: ProjectRow = {
  id: OWNED_ID,
  tenant_id: OWNER_TENANT,
  user_id: OWNER_USER,
  name: "Owned",
  description: null,
  application_type: null,
  system_voltage: 48,
  status: "active",
  created_at: "2026-10-08T00:00:00Z",
  updated_at: "2026-10-08T00:00:00Z",
};

// ieee485-calc takes no execute input, so the owner execute path needs no body.
const LIVE_WORKFLOW: WorkflowRow = {
  id: "wf_owned",
  project_id: OWNED_ID,
  tenant_id: OWNER_TENANT,
  user_id: OWNER_USER,
  status: "active",
  current_phase: "ieee485-calc",
  started_at: "2026-10-08T00:00:00Z",
  completed_at: null,
  created_at: "2026-10-08T00:00:00Z",
  updated_at: "2026-10-08T00:00:00Z",
};

function authAs(userId: string, tenantId: string) {
  return {
    success: true as const,
    context: {
      authMethod: "session" as const,
      userId,
      email: `${userId}@ebatt.ai`,
      tenantId,
      rateLimitTier: "free" as const,
      role: "user" as const,
    },
    tenant: {
      id: tenantId,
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
}

type Handler = (
  req: NextRequest,
  ctx: { params: Promise<{ projectId: string }> },
) => Promise<Response>;

interface HandlerCase {
  name: string;
  load: () => Promise<Handler>;
  method: "GET" | "POST";
  suffix: string;
  body?: unknown;
  /** POST …/workflow starts a workflow, so the owner path needs none existing. */
  startsWorkflow?: boolean;
}

const HANDLERS: HandlerCase[] = [
  { name: "GET [projectId]", method: "GET", suffix: "",
    load: async () => (await import("@/app/api/v1/workflow/projects/[projectId]/route")).GET },
  { name: "POST workflow", method: "POST", suffix: "/workflow", startsWorkflow: true,
    load: async () => (await import("@/app/api/v1/workflow/projects/[projectId]/workflow/route")).POST },
  { name: "GET workflow", method: "GET", suffix: "/workflow",
    load: async () => (await import("@/app/api/v1/workflow/projects/[projectId]/workflow/route")).GET },
  { name: "POST workflow/execute", method: "POST", suffix: "/workflow/execute", body: {},
    load: async () => (await import("@/app/api/v1/workflow/projects/[projectId]/workflow/execute/route")).POST },
  { name: "POST workflow/advance", method: "POST", suffix: "/workflow/advance",
    load: async () => (await import("@/app/api/v1/workflow/projects/[projectId]/workflow/advance/route")).POST },
  { name: "POST workflow/approve", method: "POST", suffix: "/workflow/approve", body: { action: "request" },
    load: async () => (await import("@/app/api/v1/workflow/projects/[projectId]/workflow/approve/route")).POST },
  { name: "GET workflow/history", method: "GET", suffix: "/workflow/history",
    load: async () => (await import("@/app/api/v1/workflow/projects/[projectId]/workflow/history/route")).GET },
];

async function call(h: HandlerCase, projectId: string): Promise<Response> {
  const init: RequestInit = { method: h.method };
  if (h.body !== undefined) {
    init.body = JSON.stringify(h.body);
    init.headers = { "Content-Type": "application/json" };
  }
  const url = new URL(`/api/v1/workflow/projects/${projectId}${h.suffix}`, "https://ebatt.ai");
  const handler = await h.load();
  return handler(new NextRequest(url, init as never), { params: Promise.resolve({ projectId }) });
}

/** Nothing past the owner gate ran: no workflow read, no orchestrator, no write. */
function expectNoSideEffects(): void {
  expect(mockedGetWorkflowByProject).not.toHaveBeenCalled();
  expect(mockedOrchestrator).not.toHaveBeenCalled();
  expect(mockedUpdateProjectStatus).not.toHaveBeenCalled();
  expect(mockedGetPhaseHistory).not.toHaveBeenCalled();
  expect(mockedGetProject).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetProjectForUser.mockImplementation(async (_db, id, tenantId, userId) =>
    id === OWNED_ID && tenantId === OWNER_TENANT && userId === OWNER_USER ? OWNED_PROJECT : null,
  );
  mockedGetWorkflowByProject.mockResolvedValue(LIVE_WORKFLOW);
  mockedUpdateProjectStatus.mockResolvedValue(undefined);
  mockedGetPhaseHistory.mockResolvedValue([]);
  orch.startWorkflow.mockResolvedValue(LIVE_WORKFLOW);
  orch.getWorkflowStatus.mockResolvedValue({ workflow: LIVE_WORKFLOW });
  orch.executePhase.mockResolvedValue({ success: true });
  orch.advanceToNextPhase.mockResolvedValue({ success: true });
  orch.requestApproval.mockResolvedValue({ success: true });
  orch.processApproval.mockResolvedValue({ success: true });
});

describe.each(HANDLERS)("#981 owner gate — $name", (h) => {
  it("T1 — owner gets 2xx and the gate is bound to the authenticated owner", async () => {
    mockedAuth.mockResolvedValue(authAs(OWNER_USER, OWNER_TENANT));
    if (h.startsWorkflow) mockedGetWorkflowByProject.mockResolvedValue(null);

    const res = await call(h, OWNED_ID);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockedGetProjectForUser).toHaveBeenCalledWith(mockDB, OWNED_ID, OWNER_TENANT, OWNER_USER);
  });

  it("T2 — same-tenant non-owner gets 404 with no side effect", async () => {
    mockedAuth.mockResolvedValue(authAs("user_other", OWNER_TENANT));
    const res = await call(h, OWNED_ID);
    expect(res.status).toBe(404);
    expect((await res.json()).success).toBe(false);
    expect(mockedGetProjectForUser).toHaveBeenCalledWith(mockDB, OWNED_ID, OWNER_TENANT, "user_other");
    expectNoSideEffects();
  });

  it("T3 — another tenant gets 404 with no side effect", async () => {
    mockedAuth.mockResolvedValue(authAs(OWNER_USER, "tenant_other"));
    const res = await call(h, OWNED_ID);
    expect(res.status).toBe(404);
    expectNoSideEffects();
  });

  it("T4 — absent project gets 404; non-owner, cross-tenant and absent bodies are identical", async () => {
    mockedAuth.mockResolvedValue(authAs("user_other", OWNER_TENANT));
    const unowned = await call(h, OWNED_ID);
    mockedAuth.mockResolvedValue(authAs(OWNER_USER, "tenant_other"));
    const crossTenant = await call(h, OWNED_ID);
    mockedAuth.mockResolvedValue(authAs(OWNER_USER, OWNER_TENANT));
    const absent = await call(h, ABSENT_ID);

    expect([unowned.status, crossTenant.status, absent.status]).toEqual([404, 404, 404]);
    const bodies = await Promise.all([unowned.json(), crossTenant.json(), absent.json()]);
    for (const b of bodies) delete b.metadata.requestId;
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
    expectNoSideEffects();
  });
});
