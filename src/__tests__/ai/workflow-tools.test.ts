/**
 * Tests for AI workflow tool definitions.
 * Tests Zod schema validation and execute functions.
 * Mocks the WorkflowOrchestrator and createProject to test tool logic in isolation.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock calculation engine (imported transitively via tool registry)
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

// Mock battery queries (imported transitively via battery-tools)
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: vi.fn(),
}));

// Mock cache — passthrough
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

// Mock ai tool helper
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

// Hoisted mock functions (available inside vi.mock factories)
const {
  mockStartWorkflow,
  mockExecutePhase,
  mockAdvanceToNextPhase,
  mockRequestApproval,
  mockGetWorkflowStatus,
  mockCreateProject,
  mockOrchestratorCtor,
  mockVerifyWorkflowProjectOwnership,
} = vi.hoisted(() => ({
  mockStartWorkflow: vi.fn(),
  mockExecutePhase: vi.fn(),
  mockAdvanceToNextPhase: vi.fn(),
  mockRequestApproval: vi.fn(),
  mockGetWorkflowStatus: vi.fn(),
  mockCreateProject: vi.fn(),
  mockOrchestratorCtor: vi.fn(),
  mockVerifyWorkflowProjectOwnership: vi.fn(),
}));

// Mock orchestrator — use real class so `new` works
vi.mock("@/lib/workflow/orchestrator", () => ({
  WorkflowOrchestrator: class MockOrchestrator {
    constructor(config: unknown) {
      mockOrchestratorCtor(config);
    }
    startWorkflow = mockStartWorkflow;
    executePhase = mockExecutePhase;
    advanceToNextPhase = mockAdvanceToNextPhase;
    requestApproval = mockRequestApproval;
    getWorkflowStatus = mockGetWorkflowStatus;
  },
}));

// Mock createProject
vi.mock("@/lib/workflow/queries", () => ({
  createProject: (...args: unknown[]) => mockCreateProject(...args),
}));

// Mock the EBATT-508 Sprint 3 ownership gate; each describe sets its verdict
vi.mock("@/lib/doc-register/ownership", () => ({
  verifyWorkflowProjectOwnership: (...args: unknown[]) =>
    mockVerifyWorkflowProjectOwnership(...args),
}));

import { createWorkflowTools } from "@/lib/ai/tools/workflow-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockDB = { prepare: vi.fn() } as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

describe("createWorkflowTools", () => {
  let tools: ReturnType<typeof createWorkflowTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyWorkflowProjectOwnership.mockResolvedValue(true);
    tools = createWorkflowTools(mockEnv, testActor("u-1", "t-1"));
  });

  it("should return 8 workflow tools", () => {
    const toolNames = Object.keys(tools);
    expect(toolNames).toHaveLength(8);
    expect(toolNames).toContain("initiateBatteryDesign");
    expect(toolNames).toContain("submitLoadProfile");
    expect(toolNames).toContain("runIEEE485Calculation");
    expect(toolNames).toContain("searchBatteryOptions");
    expect(toolNames).toContain("generateSpatialLayout");
    expect(toolNames).toContain("calculateVentilation");
    expect(toolNames).toContain("requestPhaseApproval");
    expect(toolNames).toContain("generateDeliverables");
  });

  describe("initiateBatteryDesign", () => {
    it("should have correct description", () => {
      expect((tools.initiateBatteryDesign as any).description).toContain("new battery system design project");
    });

    it("should create project and start workflow on success", async () => {
      mockCreateProject.mockResolvedValue({ id: "proj-1", name: "Test Project" });
      mockStartWorkflow.mockResolvedValue({ id: "wf-1" });

      const result = await (tools.initiateBatteryDesign as any).execute({
        name: "Test Project",
        applicationType: "substation",
        systemVoltage: 125,
      });

      expect(result.projectId).toBe("proj-1");
      expect(result.workflowId).toBe("wf-1");
      expect(result.name).toBe("Test Project");
      expect(result.applicationType).toBe("substation");
      expect(result.systemVoltage).toBe(125);
      expect(result.currentPhase).toBe("load-profile");
      expect(result.status).toBe("created");
      expect(result.message).toContain("submit a load profile");
    });

    it("should return error on failure", async () => {
      mockCreateProject.mockRejectedValue(new Error("DB error"));

      const result = await (tools.initiateBatteryDesign as any).execute({
        name: "Test",
      });

      expect(result.error).toContain("Failed to create project");
      expect(result.error).toContain("DB error");
    });

    it("should default applicationType and systemVoltage when not provided", async () => {
      mockCreateProject.mockResolvedValue({ id: "proj-2", name: "Minimal" });
      mockStartWorkflow.mockResolvedValue({ id: "wf-2" });

      const result = await (tools.initiateBatteryDesign as any).execute({
        name: "Minimal",
      });

      expect(result.applicationType).toBe("not specified");
      expect(result.systemVoltage).toBe("not specified");
    });
  });

  describe("submitLoadProfile", () => {
    it("should have correct description", () => {
      expect((tools.submitLoadProfile as any).description).toContain("DC load profile");
    });

    it("should submit load profile on success", async () => {
      mockExecutePhase.mockResolvedValue({ success: true });

      const result = await (tools.submitLoadProfile as any).execute({
        workflowId: "wf-1",
        loads: [
          { name: "Emergency Lighting", powerWatts: 500, durationMinutes: 60, priority: 1 },
          { name: "SCADA", powerWatts: 200, durationMinutes: 120, priority: 1 },
        ],
        ambientTemperatureC: 25,
        designAutonomyMinutes: 120,
      });

      expect(result.phase).toBe("load-profile");
      expect(result.status).toBe("completed");
      expect(result.totalLoads).toBe(2);
      expect(result.totalPowerW).toBe(700);
      expect(result.maxDurationMin).toBe(120);
      expect(result.temperature).toBe(25);
      expect(result.autonomy).toBe(120);
      expect(result.message).toContain("runIEEE485Calculation");
    });

    it("should return error when phase fails", async () => {
      mockExecutePhase.mockResolvedValue({ success: false, error: "Invalid loads" });

      const result = await (tools.submitLoadProfile as any).execute({
        workflowId: "wf-1",
        loads: [{ name: "X", powerWatts: 100, durationMinutes: 30, priority: 1 }],
        ambientTemperatureC: 25,
        designAutonomyMinutes: 60,
      });

      expect(result.error).toContain("Invalid loads");
    });

    it("should use default agingFactor and designMargin", async () => {
      mockExecutePhase.mockResolvedValue({ success: true });

      await (tools.submitLoadProfile as any).execute({
        workflowId: "wf-1",
        loads: [{ name: "Load", powerWatts: 100, durationMinutes: 30, priority: 1 }],
        ambientTemperatureC: 25,
        designAutonomyMinutes: 60,
      });

      expect(mockExecutePhase).toHaveBeenCalledWith("wf-1", expect.objectContaining({
        agingFactor: 1.25,
        designMargin: 0.1,
      }));
    });
  });

  describe("runIEEE485Calculation", () => {
    it("should have correct description", () => {
      expect((tools.runIEEE485Calculation as any).description).toContain("IEEE 485");
    });

    it("should advance and execute on success", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true, newPhase: "ieee485-calc" });
      mockExecutePhase.mockResolvedValue({
        success: true,
        data: {
          requiredCellCapacity: 245,
          cellsInSeries: 62,
          stringCapacity: 200,
          // EBATT-434: was 24800 — a WATT-hour value the engine cannot emit,
          // because engine-ieee485.ts:338 already divides by 1000. This
          // fixture's own siblings fix the intended system: cellsInSeries 62 at
          // the VRLA 2.0 V/cell nominal is a ~124 V bank, and
          // 200 Ah × 124 V = 24 800 Wh = 24.8 kWh. Asserting the new
          // unit-bearing key against 24800 would pin the exact convention this
          // test exists to prevent.
          energyCapacity: 24.8,
          peakCurrent: 150,
          warnings: [],
          complianceNotes: ["IEEE 485-2020 compliant"],
        },
      });

      const result = await (tools.runIEEE485Calculation as any).execute({ workflowId: "wf-1" });

      expect(result.phase).toBe("ieee485-calc");
      expect(result.status).toBe("completed");
      expect(result.requiredCellCapacity).toBe(245);
      expect(result.cellsInSeries).toBe(62);
      expect(result.requiresApproval).toBe(true);
      expect(result.message).toContain("requires approval");

      // EBATT-434 (#790): the payload key carries the unit, mirroring the
      // precedent at calculation-tools.test.ts:119.
      expect(result).toHaveProperty("energyCapacityKwh", 24.8);
      // Regression pin: without this, a re-added duplicate bare key passes.
      expect(result).not.toHaveProperty("energyCapacity");
      // Sibling integrity — EBATT-434 renames exactly one key. `stringCapacity`
      // and `peakCurrent` are recorded as out of scope by spec §2.5.
      expect(result).toHaveProperty("stringCapacity", 200);
      expect(result).toHaveProperty("peakCurrent", 150);
    });

    it("should return error when advance fails", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: false, error: "Previous phase not complete" });

      const result = await (tools.runIEEE485Calculation as any).execute({ workflowId: "wf-1" });

      expect(result.error).toContain("Previous phase not complete");
    });

    it("should return error when execute fails", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true });
      mockExecutePhase.mockResolvedValue({ success: false, error: "Calculation error" });

      const result = await (tools.runIEEE485Calculation as any).execute({ workflowId: "wf-1" });

      expect(result.error).toContain("Calculation error");
    });
  });

  describe("searchBatteryOptions", () => {
    it("should have correct description", () => {
      expect((tools.searchBatteryOptions as any).description).toContain("battery-select");
    });

    it("should advance and execute with recommendation", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true });
      mockExecutePhase.mockResolvedValue({
        success: true,
        data: {
          recommendation: {
            battery: { model: "EV2-200", manufacturer_name: "EverExceed", chemistry: "VRLA", nominal_voltage: 2, capacity_ah: 200 },
            score: { composite: 85 },
            configuration: { cellsInSeries: 62, stringsInParallel: 2 },
          },
          alternatives: [{ battery: { model: "EV2-300" } }],
        },
      });

      const result = await (tools.searchBatteryOptions as any).execute({
        workflowId: "wf-1",
        applicationType: "substation",
      });

      expect(result.phase).toBe("battery-select");
      expect(result.recommendation.model).toBe("EV2-200");
      expect(result.recommendation.compositeScore).toBe(85);
      expect(result.alternativeCount).toBe(1);
      expect(result.requiresApproval).toBe(true);
    });
  });

  describe("generateSpatialLayout", () => {
    it("should have correct description", () => {
      expect((tools.generateSpatialLayout as any).description).toContain("spatial layout");
    });

    it("should advance and execute with room dimensions", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true });
      mockExecutePhase.mockResolvedValue({
        success: true,
        data: {
          bestCandidate: {
            arrangement: "DOUBLE_ROW",
            rackCount: 12,
            scores: { composite: 78, spaceUtilization: 65, compliance: 90 },
            violations: [],
          },
          candidates: [{ id: "1" }, { id: "2" }],
          roomAnalysis: { aspectRatio: 1.5 },
        },
      });

      const result = await (tools.generateSpatialLayout as any).execute({
        workflowId: "wf-1",
        roomLength: 10,
        roomWidth: 8,
        roomHeight: 3,
      });

      expect(result.phase).toBe("spatial-layout");
      expect(result.bestLayout.arrangement).toBe("DOUBLE_ROW");
      expect(result.bestLayout.rackCount).toBe(12);
      expect(result.alternativeCount).toBe(1);
    });
  });

  describe("calculateVentilation", () => {
    it("should have correct description", () => {
      expect((tools.calculateVentilation as any).description).toContain("EN 50272-2");
    });

    it("should advance and execute on success", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true });
      mockExecutePhase.mockResolvedValue({
        success: true,
        data: {
          hydrogenProduction: { rate: 0.05 },
          ventilationFlow: { m3PerHour: 12.5 },
          apertureAreaStandard: 0.08,
          equivalentDiameter: 320,
          airChangesPerHour: 2.1,
          recommendations: ["Install forced ventilation"],
          complianceNotes: ["EN 50272-2 compliant"],
          note: "VRLA battery room",
        },
      });

      const result = await (tools.calculateVentilation as any).execute({ workflowId: "wf-1" });

      expect(result.phase).toBe("ventilation");
      expect(result.ventilationFlow).toEqual({ m3PerHour: 12.5 });
      expect(result.airChangesPerHour).toBe(2.1);
      expect(result.isLithium).toBe(false);
    });

    it("should detect LiFePO4 from note field", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true });
      mockExecutePhase.mockResolvedValue({
        success: true,
        data: { note: "LiFePO4 does not require hydrogen venting" },
      });

      const result = await (tools.calculateVentilation as any).execute({ workflowId: "wf-1" });
      expect(result.isLithium).toBe(true);
    });
  });

  describe("requestPhaseApproval", () => {
    it("should have correct description", () => {
      expect((tools.requestPhaseApproval as any).description).toContain("human approval");
    });

    it("should request approval for current phase", async () => {
      mockGetWorkflowStatus.mockResolvedValue({ currentPhase: "ieee485-calc" });
      mockRequestApproval.mockResolvedValue({ success: true });

      const result = await (tools.requestPhaseApproval as any).execute({
        workflowId: "wf-1",
        comments: "Please review the sizing calculation",
      });

      expect(result.phase).toBe("ieee485-calc");
      expect(result.status).toBe("review");
      expect(result.comments).toBe("Please review the sizing calculation");
      expect(result.message).toContain("ieee485-calc");
    });

    it("should return error when workflow not found", async () => {
      mockGetWorkflowStatus.mockResolvedValue(null);

      const result = await (tools.requestPhaseApproval as any).execute({ workflowId: "wf-999" });
      expect(result.error).toBe("Workflow not found");
    });

    it("should return error when approval fails", async () => {
      mockGetWorkflowStatus.mockResolvedValue({ currentPhase: "battery-select" });
      mockRequestApproval.mockResolvedValue({ success: false, error: "Phase not in completed state" });

      const result = await (tools.requestPhaseApproval as any).execute({ workflowId: "wf-1" });
      expect(result.error).toContain("Phase not in completed state");
    });
  });

  describe("generateDeliverables", () => {
    it("should have correct description", () => {
      expect((tools.generateDeliverables as any).description).toContain("documentation package");
    });

    it("should advance and generate docs on success", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true });
      mockExecutePhase.mockResolvedValue({
        success: true,
        data: {
          generatedAt: "2026-02-24T06:00:00Z",
          phases: { "load-profile": {}, "ieee485-calc": {}, "battery-select": {} },
          complianceNotes: ["IEEE 485-2020", "EN 50272-2"],
          warnings: [],
        },
      });

      const result = await (tools.generateDeliverables as any).execute({ workflowId: "wf-1" });

      expect(result.phase).toBe("documentation");
      expect(result.status).toBe("completed");
      expect(result.generatedAt).toBe("2026-02-24T06:00:00Z");
      expect(result.phasesIncluded).toEqual(["load-profile", "ieee485-calc", "battery-select"]);
      expect(result.complianceNoteCount).toBe(2);
      expect(result.warningCount).toBe(0);
      expect(result.workflowComplete).toBe(true);
    });

    it("should return error when advance fails", async () => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: false, error: "Ventilation not complete" });

      const result = await (tools.generateDeliverables as any).execute({ workflowId: "wf-1" });
      expect(result.error).toContain("Ventilation not complete");
    });
  });
});

describe("EBATT-508 Sprint 2 — caller identity", () => {
  let tools: ReturnType<typeof createWorkflowTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyWorkflowProjectOwnership.mockResolvedValue(true);
    tools = createWorkflowTools(mockEnv, testActor("u-1", "t-1"));
    mockCreateProject.mockResolvedValue({ id: "proj-1", name: "P" });
    mockStartWorkflow.mockResolvedValue({ id: "wf-1" });
  });

  it("EBATT-508 T9: initiateBatteryDesign creates the project under the caller's userId and tenantId", async () => {
    await (tools.initiateBatteryDesign as any).execute({ name: "P" });

    expect(mockCreateProject).toHaveBeenCalledWith(
      mockDB,
      expect.objectContaining({ tenantId: "t-1", userId: "u-1", name: "P" }),
    );
    const params = mockCreateProject.mock.calls[0][1] as { userId: string };
    expect(params.userId).not.toBe("ai-assistant");
  });

  it("EBATT-508 T10: initiateBatteryDesign starts the workflow as the caller", async () => {
    await (tools.initiateBatteryDesign as any).execute({ name: "P" });

    expect(mockStartWorkflow).toHaveBeenCalledWith("proj-1", "u-1");
    expect(mockStartWorkflow).not.toHaveBeenCalledWith(
      expect.anything(),
      "ai-assistant",
    );
  });

  it("EBATT-508 T10b: the orchestrator is built with the caller's tenantId", async () => {
    await (tools.initiateBatteryDesign as any).execute({ name: "P" });

    expect(mockOrchestratorCtor).toHaveBeenCalledWith(
      expect.objectContaining({ db: mockDB, tenantId: "t-1" }),
    );
  });

  it.each([
    ["undefined", undefined],
    ["empty string (chat route anonymous branch)", ""],
  ])(
    "EBATT-508 T11/T11b: initiateBatteryDesign returns authRequired and writes nothing when userId is %s",
    async (_label, anonUserId) => {
      const anonTools = createWorkflowTools(mockEnv, testActor(anonUserId));

      const result = await (anonTools.initiateBatteryDesign as any).execute({
        name: "P",
      });

      expect(result.authRequired).toBe(true);
      expect(result.blockedAction).toBe("start a new battery design");
      expect(mockCreateProject).not.toHaveBeenCalled();
      expect(mockStartWorkflow).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["runIEEE485Calculation", { workflowId: "wf-1" }, mockAdvanceToNextPhase],
    ["searchBatteryOptions", { workflowId: "wf-1" }, mockAdvanceToNextPhase],
    [
      "generateSpatialLayout",
      { workflowId: "wf-1", roomLength: 10, roomWidth: 8, roomHeight: 3 },
      mockAdvanceToNextPhase,
    ],
    ["calculateVentilation", { workflowId: "wf-1" }, mockAdvanceToNextPhase],
    ["generateDeliverables", { workflowId: "wf-1" }, mockAdvanceToNextPhase],
    ["requestPhaseApproval", { workflowId: "wf-1" }, mockRequestApproval],
  ] as const)(
    "EBATT-508 T12: %s records the caller as actor",
    async (toolName, input, actorMock) => {
      mockAdvanceToNextPhase.mockResolvedValue({ success: true });
      mockRequestApproval.mockResolvedValue({ success: true });
      mockExecutePhase.mockResolvedValue({ success: true, data: {} });
      mockGetWorkflowStatus.mockResolvedValue({ currentPhase: "ieee485-calc" });

      await (tools[toolName] as any).execute(input);

      expect(actorMock).toHaveBeenCalledWith("wf-1", "u-1");
      expect(actorMock).not.toHaveBeenCalledWith(
        expect.anything(),
        "ai-assistant",
      );
    },
  );
});

describe("EBATT-508 Sprint 3 — ownership gate", () => {
  let tools: ReturnType<typeof createWorkflowTools>;

  const loadProfileInput = {
    loads: [{ name: "Relay", powerWatts: 500, durationMinutes: 60, priority: 1 }],
    ambientTemperatureC: 25,
    designAutonomyMinutes: 60,
  };

  const notFound = { error: "Workflow not found", workflowId: "wf-x" };

  const gatedTools = [
    ["submitLoadProfile", { workflowId: "wf-x", ...loadProfileInput }],
    ["runIEEE485Calculation", { workflowId: "wf-x" }],
    ["searchBatteryOptions", { workflowId: "wf-x" }],
    [
      "generateSpatialLayout",
      { workflowId: "wf-x", roomLength: 10, roomWidth: 8, roomHeight: 3 },
    ],
    ["calculateVentilation", { workflowId: "wf-x" }],
    ["requestPhaseApproval", { workflowId: "wf-x" }],
    ["generateDeliverables", { workflowId: "wf-x" }],
  ] as const;

  const expectNoOrchestratorCall = (): void => {
    expect(mockOrchestratorCtor).not.toHaveBeenCalled();
    expect(mockExecutePhase).not.toHaveBeenCalled();
    expect(mockAdvanceToNextPhase).not.toHaveBeenCalled();
    expect(mockRequestApproval).not.toHaveBeenCalled();
    expect(mockGetWorkflowStatus).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyWorkflowProjectOwnership.mockResolvedValue(true);
    tools = createWorkflowTools(mockEnv, testActor("u-1", "t-1"));
  });

  it("EBATT-508 T14: the owner passes the gate, checked as (db, tenantId, workflowId, userId)", async () => {
    mockExecutePhase.mockResolvedValue({ success: true });

    const result = await (tools.submitLoadProfile as any).execute({
      workflowId: "wf-1",
      ...loadProfileInput,
    });

    expect(mockVerifyWorkflowProjectOwnership).toHaveBeenCalledTimes(1);
    expect(mockVerifyWorkflowProjectOwnership).toHaveBeenCalledWith(
      mockDB,
      "t-1",
      "wf-1",
      "u-1",
    );
    expect(mockExecutePhase).toHaveBeenCalled();
    expect(result.status).toBe("completed");
  });

  it("EBATT-508 T15: a non-owner gets 'Workflow not found' and nothing is executed", async () => {
    mockVerifyWorkflowProjectOwnership.mockResolvedValue(false);

    const result = await (tools.submitLoadProfile as any).execute({
      workflowId: "wf-x",
      ...loadProfileInput,
    });

    expect(result).toEqual(notFound);
    expect(mockOrchestratorCtor).not.toHaveBeenCalled();
    expect(mockExecutePhase).not.toHaveBeenCalled();
  });

  it.each([
    ["undefined", undefined],
    ["empty string (chat route anonymous branch)", ""],
  ])(
    "EBATT-508 T16: with userId %s a workflow tool returns authRequired and touches nothing",
    async (_label, anonUserId) => {
      const anonTools = createWorkflowTools(mockEnv, testActor(anonUserId));

      const result = await (anonTools.runIEEE485Calculation as any).execute({
        workflowId: "wf-1",
      });

      expect(result.authRequired).toBe(true);
      expect(result.blockedAction).toBe("run an IEEE 485 calculation");
      expect(mockVerifyWorkflowProjectOwnership).not.toHaveBeenCalled();
      expectNoOrchestratorCall();
    },
  );

  it.each(gatedTools)(
    "EBATT-508 T17: %s denies an unowned workflow before any orchestrator call",
    async (toolName, input) => {
      mockVerifyWorkflowProjectOwnership.mockResolvedValue(false);

      const result = await (tools[toolName] as any).execute(input);

      expect(result).toEqual(notFound);
      expectNoOrchestratorCall();
    },
  );

  it("EBATT-508 T17 guard: every workflowId tool has a row in the deny table", () => {
    const covered = [...gatedTools.map(([name]) => name), "initiateBatteryDesign"];
    expect([...covered].sort()).toEqual(Object.keys(tools).sort());
  });

  it("EBATT-508 T18: a missing workflow and an unowned workflow return the same value", async () => {
    mockVerifyWorkflowProjectOwnership.mockResolvedValue(false);

    // Case A: exists but owned by someone else — the orchestrator would succeed
    mockAdvanceToNextPhase.mockResolvedValue({ success: true });
    mockExecutePhase.mockResolvedValue({ success: true, data: {} });
    mockGetWorkflowStatus.mockResolvedValue({ currentPhase: "load-profile" });
    const resultA = await (tools.runIEEE485Calculation as any).execute({
      workflowId: "wf-x",
    });

    // Case B: never created — the orchestrator's own error would name the id
    mockAdvanceToNextPhase.mockResolvedValue({
      success: false,
      error: "Workflow wf-x not found",
    });
    mockGetWorkflowStatus.mockResolvedValue(null);
    const resultB = await (tools.runIEEE485Calculation as any).execute({
      workflowId: "wf-x",
    });

    expect(resultA).toEqual(resultB);
    expect(resultA).toEqual(notFound);
    expect(JSON.stringify(resultA)).not.toContain("Workflow wf-x not found");
    expect(JSON.stringify(resultB)).not.toContain("Workflow wf-x not found");
  });
});
