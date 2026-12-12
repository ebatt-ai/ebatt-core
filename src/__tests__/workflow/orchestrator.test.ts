import { describe, it, expect, vi, beforeEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { WorkflowRow, WorkflowPhase } from "@/lib/workflow/types";

// Mock D1 queries
vi.mock("@/lib/workflow/queries", () => ({
  createWorkflow: vi.fn(),
  getWorkflow: vi.fn(),
  getProject: vi.fn(),
  updateWorkflowPhase: vi.fn(),
  recordPhaseHistory: vi.fn(),
  getPhaseHistory: vi.fn(),
  createApproval: vi.fn(),
  updateApproval: vi.fn(),
  getPendingApprovals: vi.fn(),
}));

// Mock phase executors
vi.mock("@/lib/workflow/phase-executors", () => ({
  executeLoadProfile: vi.fn(),
  executeIEEE485Calc: vi.fn(),
  executeBatterySelect: vi.fn(),
  executeSpatialLayout: vi.fn(),
  executeVentilation: vi.fn(),
  executeDocumentation: vi.fn(),
}));

import {
  createWorkflow,
  getWorkflow,
  getProject,
  updateWorkflowPhase,
  recordPhaseHistory,
  getPhaseHistory,
  createApproval,
  updateApproval,
  getPendingApprovals,
} from "@/lib/workflow/queries";
import {
  executeLoadProfile,
  executeIEEE485Calc,
} from "@/lib/workflow/phase-executors";
import { WorkflowOrchestrator } from "@/lib/workflow/orchestrator";

const mockDb = {} as D1Database;
const TENANT_ID = "ebatt";

function makeWorkflow(overrides: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf_test123",
    project_id: "proj_test456",
    tenant_id: TENANT_ID,
    user_id: "user_abc",
    status: "active",
    current_phase: "load-profile" as WorkflowPhase,
    started_at: null,
    completed_at: null,
    created_at: "2026-02-24T00:00:00Z",
    updated_at: "2026-02-24T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(recordPhaseHistory).mockResolvedValue(undefined);
  vi.mocked(updateWorkflowPhase).mockResolvedValue(undefined);
  // Default: getPhaseHistory returns empty (executePhase reads actual phase status)
  vi.mocked(getPhaseHistory).mockResolvedValue([]);
  // Default: getProject returns a project with default settings
  vi.mocked(getProject).mockResolvedValue({
    id: "proj_test456",
    tenant_id: TENANT_ID,
    user_id: "user_abc",
    name: "Test Project",
    description: null,
    application_type: null,
    system_voltage: 48,
    status: "active",
    created_at: "2026-02-24T00:00:00Z",
    updated_at: "2026-02-24T00:00:00Z",
  });
});

describe("WorkflowOrchestrator", () => {
  describe("startWorkflow", () => {
    it("should create workflow and record initial history", async () => {
      const wf = makeWorkflow();
      vi.mocked(createWorkflow).mockResolvedValue(wf);

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.startWorkflow("proj_test456", "user_abc");

      expect(result).toEqual(wf);
      expect(createWorkflow).toHaveBeenCalledWith(mockDb, {
        projectId: "proj_test456",
        tenantId: TENANT_ID,
        userId: "user_abc",
      });
      expect(recordPhaseHistory).toHaveBeenCalledWith(mockDb, expect.objectContaining({
        phase: "load-profile",
        fromStatus: "none",
        toStatus: "pending",
      }));
    });
  });

  describe("getWorkflowStatus", () => {
    it("should return workflow with history", async () => {
      const wf = makeWorkflow();
      vi.mocked(getWorkflow).mockResolvedValue(wf);
      vi.mocked(getPhaseHistory).mockResolvedValue([]);

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const status = await orch.getWorkflowStatus("wf_test123");

      expect(status).toBeDefined();
      expect(status!.workflow).toEqual(wf);
      expect(status!.currentPhase).toBe("load-profile");
      expect(status!.history).toEqual([]);
    });

    it("should return null for missing workflow", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(null);
      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const status = await orch.getWorkflowStatus("wf_missing");
      expect(status).toBeNull();
    });
  });

  describe("executePhase", () => {
    it("should execute load-profile phase and record history", async () => {
      const wf = makeWorkflow({ current_phase: "load-profile" });
      vi.mocked(getWorkflow).mockResolvedValue(wf);
      vi.mocked(executeLoadProfile).mockResolvedValue({
        success: true,
        data: { loads: [] },
      });

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.executePhase("wf_test123", {
        loads: [{ name: "UPS", powerWatts: 5000, durationMinutes: 60, priority: 1 }],
        ambientTemperatureC: 25,
        designAutonomyMinutes: 60,
        agingFactor: 1.25,
        designMargin: 0.1,
      });

      expect(result.success).toBe(true);
      expect(executeLoadProfile).toHaveBeenCalledOnce();
      expect(recordPhaseHistory).toHaveBeenCalled();
      expect(updateWorkflowPhase).toHaveBeenCalled();
    });

    it("should return error for missing workflow", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(null);
      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.executePhase("wf_missing");
      expect(result.success).toBe(false);
      expect(result.error).toContain("not found");
    });

    it("should return error for failed workflow", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(makeWorkflow({ status: "failed" }));
      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.executePhase("wf_test123");
      expect(result.success).toBe(false);
      expect(result.error).toContain("failed state");
    });

    it("should record failure when executor fails", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(makeWorkflow({ current_phase: "ieee485-calc" }));
      vi.mocked(executeIEEE485Calc).mockResolvedValue({
        success: false,
        error: "Engine crashed",
      });

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.executePhase("wf_test123");

      expect(result.success).toBe(false);
      // Should record failed transition
      expect(recordPhaseHistory).toHaveBeenCalledWith(mockDb, expect.objectContaining({
        toStatus: "failed",
        reason: "Engine crashed",
      }));
    });
  });

  describe("advanceToNextPhase", () => {
    it("should advance from completed phase to next", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(
        makeWorkflow({ current_phase: "load-profile" }),
      );

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.advanceToNextPhase("wf_test123", "user_abc");

      expect(result.success).toBe(true);
      expect(result.newPhase).toBe("ieee485-calc");
      expect(updateWorkflowPhase).toHaveBeenCalledWith(
        mockDb,
        "wf_test123",
        TENANT_ID,
        "ieee485-calc",
        "active",
      );
    });

    it("should return error for missing workflow", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(null);
      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.advanceToNextPhase("wf_missing", "user_abc");
      expect(result.success).toBe(false);
      expect(result.error).toContain("not found");
    });
  });

  describe("requestApproval", () => {
    it("should create approval and record history", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(
        makeWorkflow({ current_phase: "ieee485-calc" }),
      );
      vi.mocked(createApproval).mockResolvedValue({
        id: "appr_123",
        workflow_id: "wf_test123",
        tenant_id: TENANT_ID,
        phase: "ieee485-calc",
        requested_by: "user_abc",
        reviewed_by: null,
        status: "pending",
        comments: null,
        requested_at: "",
        reviewed_at: null,
        expires_at: null,
      });

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.requestApproval("wf_test123", "user_abc");

      expect(result.success).toBe(true);
      expect(createApproval).toHaveBeenCalledWith(mockDb, expect.objectContaining({
        phase: "ieee485-calc",
        requestedBy: "user_abc",
      }));
    });

    it("should reject approval request for non-approval phase", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(
        makeWorkflow({ current_phase: "load-profile" }),
      );

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.requestApproval("wf_test123", "user_abc");

      expect(result.success).toBe(false);
      expect(result.error).toContain("does not require approval");
    });
  });

  describe("processApproval", () => {
    it("should approve and record history", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(
        makeWorkflow({ current_phase: "ieee485-calc" }),
      );
      vi.mocked(getPendingApprovals).mockResolvedValue([{
        id: "appr_123",
        workflow_id: "wf_test123",
        tenant_id: TENANT_ID,
        phase: "ieee485-calc",
        requested_by: "user_abc",
        reviewed_by: null,
        status: "pending",
        comments: null,
        requested_at: "",
        reviewed_at: null,
        expires_at: null,
      }]);
      vi.mocked(updateApproval).mockResolvedValue(undefined);

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.processApproval(
        "wf_test123",
        "reviewer_xyz",
        "approve",
        "Looks good",
      );

      expect(result.success).toBe(true);
      expect(updateApproval).toHaveBeenCalledWith(
        mockDb,
        "appr_123",
        TENANT_ID,
        expect.objectContaining({ status: "approved", reviewedBy: "reviewer_xyz" }),
      );
      expect(recordPhaseHistory).toHaveBeenCalledWith(mockDb, expect.objectContaining({
        fromStatus: "review",
        toStatus: "approved",
      }));
    });

    it("should reject and revert to in-progress", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(
        makeWorkflow({ current_phase: "ieee485-calc" }),
      );
      vi.mocked(getPendingApprovals).mockResolvedValue([{
        id: "appr_123",
        workflow_id: "wf_test123",
        tenant_id: TENANT_ID,
        phase: "ieee485-calc",
        requested_by: "user_abc",
        reviewed_by: null,
        status: "pending",
        comments: null,
        requested_at: "",
        reviewed_at: null,
        expires_at: null,
      }]);
      vi.mocked(updateApproval).mockResolvedValue(undefined);

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.processApproval(
        "wf_test123",
        "reviewer_xyz",
        "reject",
        "Needs revision",
      );

      expect(result.success).toBe(true);
      expect(recordPhaseHistory).toHaveBeenCalledWith(mockDb, expect.objectContaining({
        fromStatus: "review",
        toStatus: "in-progress",
        reason: "Needs revision",
      }));
    });

    it("should return error when no pending approvals", async () => {
      vi.mocked(getWorkflow).mockResolvedValue(
        makeWorkflow({ current_phase: "ieee485-calc" }),
      );
      vi.mocked(getPendingApprovals).mockResolvedValue([]);

      const orch = new WorkflowOrchestrator({ db: mockDb, tenantId: TENANT_ID });
      const result = await orch.processApproval("wf_test123", "reviewer", "approve");

      expect(result.success).toBe(false);
      expect(result.error).toContain("No pending approvals");
    });
  });
});
