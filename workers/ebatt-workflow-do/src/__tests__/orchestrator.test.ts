import { describe, it, expect, beforeEach } from "vitest";
import { WorkflowOrchestratorDO } from "../workflow-orchestrator-do";
import { PHASE_ORDER } from "../types";
import type { WorkflowState } from "../types";

// --- Mock DurableObjectState ---

class MockStorage {
  private data = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.data.get(key) as T | undefined;
  }

  async put(key: string, value: unknown): Promise<void> {
    this.data.set(key, value);
  }

  async delete(key: string): Promise<boolean> {
    return this.data.delete(key);
  }
}

function createMockState(): DurableObjectState {
  const storage = new MockStorage();
  return { storage } as unknown as DurableObjectState;
}

function createMockEnv(): { WORKFLOW_ORCHESTRATOR: DurableObjectNamespace } {
  return { WORKFLOW_ORCHESTRATOR: {} as DurableObjectNamespace };
}

// --- Helpers ---

const VALID_CREATE_BODY = {
  workflowId: "wf-001",
  projectId: "proj-001",
  tenantId: "ebatt",
  userId: "user-001",
};

function makeRequest(
  method: string,
  path: string,
  body?: unknown,
): Request {
  const opts: RequestInit = { method };
  if (body) {
    opts.body = JSON.stringify(body);
    opts.headers = { "Content-Type": "application/json" };
  }
  return new Request(`https://do.example.com${path}`, opts);
}

async function parseJson(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

// --- Tests ---

describe("WorkflowOrchestratorDO", () => {
  let doInstance: WorkflowOrchestratorDO;

  beforeEach(() => {
    doInstance = new WorkflowOrchestratorDO(createMockState(), createMockEnv());
  });

  describe("POST /workflow/create", () => {
    it("should create workflow with valid input", async () => {
      const request = makeRequest("POST", "/workflow/create", VALID_CREATE_BODY);
      const response = await doInstance.fetch(request);
      const body = await parseJson(response);

      expect(response.status).toBe(201);
      expect(body.success).toBe(true);

      const workflow = body.workflow as WorkflowState;
      expect(workflow.workflowId).toBe("wf-001");
      expect(workflow.projectId).toBe("proj-001");
      expect(workflow.tenantId).toBe("ebatt");
      expect(workflow.userId).toBe("user-001");
      expect(workflow.status).toBe("created");
    });

    it("should initialize all 6 phases as pending", async () => {
      const request = makeRequest("POST", "/workflow/create", VALID_CREATE_BODY);
      const response = await doInstance.fetch(request);
      const body = await parseJson(response);

      const workflow = body.workflow as WorkflowState;
      for (const phase of PHASE_ORDER) {
        expect(workflow.phases[phase].status).toBe("pending");
        expect(workflow.phases[phase].phase).toBe(phase);
      }
    });

    it("should set currentPhase to load-profile", async () => {
      const request = makeRequest("POST", "/workflow/create", VALID_CREATE_BODY);
      const response = await doInstance.fetch(request);
      const body = await parseJson(response);

      const workflow = body.workflow as WorkflowState;
      expect(workflow.currentPhase).toBe("load-profile");
    });

    it("should reject duplicate workflow creation with 409", async () => {
      // First create
      const req1 = makeRequest("POST", "/workflow/create", VALID_CREATE_BODY);
      await doInstance.fetch(req1);

      // Second create — same DO instance
      const req2 = makeRequest("POST", "/workflow/create", {
        ...VALID_CREATE_BODY,
        workflowId: "wf-002",
      });
      const response = await doInstance.fetch(req2);
      const body = await parseJson(response);

      expect(response.status).toBe(409);
      expect(body.error).toContain("already exists");
    });

    it("should reject missing required fields with 400", async () => {
      const request = makeRequest("POST", "/workflow/create", {
        workflowId: "wf-001",
        // missing projectId, tenantId, userId
      });
      const response = await doInstance.fetch(request);
      const body = await parseJson(response);

      expect(response.status).toBe(400);
      expect(body.error).toContain("Missing required fields");
    });

    it("should reject invalid JSON body with 400", async () => {
      const request = new Request(
        "https://do.example.com/workflow/create",
        { method: "POST", body: "not-json" },
      );
      const response = await doInstance.fetch(request);

      expect(response.status).toBe(400);
    });

    it("should set createdAt and updatedAt timestamps", async () => {
      const request = makeRequest("POST", "/workflow/create", VALID_CREATE_BODY);
      const response = await doInstance.fetch(request);
      const body = await parseJson(response);

      const workflow = body.workflow as WorkflowState;
      expect(workflow.createdAt).toBeDefined();
      expect(workflow.updatedAt).toBeDefined();
      // Timestamps should be valid ISO strings
      expect(new Date(workflow.createdAt).toISOString()).toBe(workflow.createdAt);
      expect(workflow.createdAt).toBe(workflow.updatedAt);
    });
  });

  describe("GET /workflow/status", () => {
    it("should return 404 when no workflow exists", async () => {
      const request = makeRequest("GET", "/workflow/status");
      const response = await doInstance.fetch(request);
      const body = await parseJson(response);

      expect(response.status).toBe(404);
      expect(body.error).toContain("No workflow found");
    });

    it("should return workflow state after creation", async () => {
      // Create first
      const createReq = makeRequest("POST", "/workflow/create", VALID_CREATE_BODY);
      await doInstance.fetch(createReq);

      // Then get status
      const statusReq = makeRequest("GET", "/workflow/status");
      const response = await doInstance.fetch(statusReq);
      const body = await parseJson(response);

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);

      const workflow = body.workflow as WorkflowState;
      expect(workflow.workflowId).toBe("wf-001");
      expect(workflow.status).toBe("created");
    });
  });

  describe("GET /health", () => {
    it("should return ok", async () => {
      const request = makeRequest("GET", "/health");
      const response = await doInstance.fetch(request);
      const body = await parseJson(response);

      expect(response.status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.timestamp).toBeDefined();
    });
  });

  describe("unknown routes", () => {
    it("should return 404 for unrecognized paths", async () => {
      const request = makeRequest("GET", "/unknown/path");
      const response = await doInstance.fetch(request);

      expect(response.status).toBe(404);
    });
  });
});

describe("PHASE_ORDER", () => {
  it("should have exactly 6 phases", () => {
    expect(PHASE_ORDER).toHaveLength(6);
  });

  it("should be in correct sequence", () => {
    expect(PHASE_ORDER[0]).toBe("load-profile");
    expect(PHASE_ORDER[1]).toBe("ieee485-calc");
    expect(PHASE_ORDER[2]).toBe("battery-select");
    expect(PHASE_ORDER[3]).toBe("spatial-layout");
    expect(PHASE_ORDER[4]).toBe("ventilation");
    expect(PHASE_ORDER[5]).toBe("documentation");
  });
});
