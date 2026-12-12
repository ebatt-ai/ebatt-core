import { visibilityOf } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { LoadProfile } from "@/lib/workflow/types";

// Mock D1 queries
vi.mock("@/lib/workflow/queries", () => ({
  getLatestDesignResult: vi.fn(),
  recordDesignResult: vi.fn(),
  getAllDesignResults: vi.fn(),
}));

// EBATT-BUGFIX-1531: battery selection resolves the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));
// Mock engines via dynamic import
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));
vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: vi.fn(),
}));
vi.mock("@/lib/spatial/layout-optimizer", () => ({
  optimizeLayout: vi.fn(),
}));
vi.mock("@/lib/calculations/server/engine-h2-venting", () => ({
  calculateHydrogenVenting: vi.fn(),
}));

import {
  getLatestDesignResult,
  recordDesignResult,
  getAllDesignResults,
} from "@/lib/workflow/queries";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { selectBatteries } from "@/lib/batteries/selection-engine";
import { resolveTenantById } from "@/lib/api/tenant";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { calculateHydrogenVenting } from "@/lib/calculations/server/engine-h2-venting";

import {
  executeLoadProfile,
  executeIEEE485Calc,
  executeBatterySelect,
  executeSpatialLayout,
  executeVentilation,
  executeDocumentation,
} from "@/lib/workflow/phase-executors";

const mockDb = {} as D1Database;
const WORKFLOW_ID = "wf_test123";
const TENANT_ID = "ebatt";

const sampleLoadProfile: LoadProfile = {
  loads: [
    { name: "UPS", powerWatts: 5000, durationMinutes: 60, priority: 1 },
    { name: "Lighting", powerWatts: 500, durationMinutes: 120, priority: 2 },
  ],
  ambientTemperatureC: 25,
  designAutonomyMinutes: 120,
  agingFactor: 1.25,
  designMargin: 0.1,
};

const sampleIEEE485Result = {
  requiredCellCapacity: 250,
  cellsInSeries: 24,
  stringCapacity: 250,
  energyCapacity: 12000,
  totalDurationHours: 2,
  peakCurrent: 120,
  avgCurrent: 80,
  warnings: [],
  complianceNotes: ["IEEE 485-2020 compliant"],
};

const sampleSelectionResult = {
  recommendation: {
    battery: {
      id: 1,
      model: "EG-200",
      chemistry: "VRLA",
      capacity_ah: 200,
      width_mm: 200,
      depth_mm: 300,
      height_mm: 250,
    },
    score: { composite: 85 },
    configuration: {
      cellsInSeries: 24,
      stringsInParallel: 2,
      totalUnits: 48,
    },
  },
  alternatives: [],
};

const sampleSpatialResult = {
  candidates: [{ positions: [{ x: 0, y: 0 }], scores: { composite: 90 } }],
  roomAnalysis: { usableArea: 20 },
};

const sampleVentilationResult = {
  hydrogenProduction: 0.05,
  ventilationFlow: 2.5,
  apertureAreaStandard: 0.01,
  equivalentDiameter: 0.12,
  airChangesPerHour: 3,
  recommendations: ["Ensure ventilation openings are unobstructed"],
  complianceNotes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(recordDesignResult).mockResolvedValue({
    id: 1,
    workflow_id: WORKFLOW_ID,
    tenant_id: TENANT_ID,
    phase: "load-profile",
    result_json: "{}",
    version: 1,
    created_at: new Date().toISOString(),
  });
});

describe("executeLoadProfile", () => {
  it("should validate and store load profile input", async () => {
    const result = await executeLoadProfile(mockDb, WORKFLOW_ID, TENANT_ID, sampleLoadProfile);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(sampleLoadProfile);
    expect(recordDesignResult).toHaveBeenCalledWith(mockDb, {
      workflowId: WORKFLOW_ID,
      tenantId: TENANT_ID,
      phase: "load-profile",
      resultJson: sampleLoadProfile,
    });
  });

  it("should reject empty loads array", async () => {
    const result = await executeLoadProfile(mockDb, WORKFLOW_ID, TENANT_ID, {
      ...sampleLoadProfile,
      loads: [],
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("at least one load");
  });
});

describe("executeIEEE485Calc", () => {
  it("should read load-profile, call engine, store result", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue({
      id: 1,
      workflow_id: WORKFLOW_ID,
      tenant_id: TENANT_ID,
      phase: "load-profile",
      result_json: JSON.stringify(sampleLoadProfile),
      version: 1,
      created_at: "",
    });
    vi.mocked(calculateIEEE485BatterySize).mockReturnValue(sampleIEEE485Result as never);

    const result = await executeIEEE485Calc(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(sampleIEEE485Result);
    expect(calculateIEEE485BatterySize).toHaveBeenCalledOnce();
    expect(recordDesignResult).toHaveBeenCalledWith(mockDb, {
      workflowId: WORKFLOW_ID,
      tenantId: TENANT_ID,
      phase: "ieee485-calc",
      resultJson: sampleIEEE485Result,
    });
  });

  it("should return error when load-profile result missing", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue(null);
    const result = await executeIEEE485Calc(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("No load-profile result");
  });

  it("should return error when engine returns null", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue({
      id: 1,
      workflow_id: WORKFLOW_ID,
      tenant_id: TENANT_ID,
      phase: "load-profile",
      result_json: JSON.stringify(sampleLoadProfile),
      version: 1,
      created_at: "",
    });
    vi.mocked(calculateIEEE485BatterySize).mockReturnValue(null);
    const result = await executeIEEE485Calc(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("returned null");
  });
});

describe("executeBatterySelect", () => {
  it("should read ieee485 result, call selection engine, store result", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue({
      id: 2,
      workflow_id: WORKFLOW_ID,
      tenant_id: TENANT_ID,
      phase: "ieee485-calc",
      result_json: JSON.stringify(sampleIEEE485Result),
      version: 1,
      created_at: "",
    });
    vi.mocked(selectBatteries).mockResolvedValue(sampleSelectionResult as never);

    const result = await executeBatterySelect(mockDb, WORKFLOW_ID, TENANT_ID, {
      applicationType: "substation",
    });
    expect(result.success).toBe(true);
    expect(selectBatteries).toHaveBeenCalledWith(mockDb, visibilityOf(TENANT_ID), expect.objectContaining({
      requiredCapacityAh: 250,
      systemVoltage: 48,
      chemistry: "VRLA",
      applicationType: "substation",
    }));
  });

  it("EBATT-BUGFIX-1531: should select from the kereru tenant's catalog_scope, resolved by tenant id", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue({
      id: 2,
      workflow_id: WORKFLOW_ID,
      tenant_id: "kereru",
      phase: "ieee485-calc",
      result_json: JSON.stringify(sampleIEEE485Result),
      version: 1,
      created_at: "",
    });
    vi.mocked(selectBatteries).mockResolvedValue(sampleSelectionResult as never);

    await executeBatterySelect(mockDb, WORKFLOW_ID, "kereru");

    expect(resolveTenantById).toHaveBeenCalledWith("kereru", { DB: mockDb });
    expect(selectBatteries).toHaveBeenCalledWith(
      mockDb,
      { tenantId: "kereru", scope: "tenant_plus_global" },
      expect.objectContaining({ requiredCapacityAh: 250 }),
    );
  });

  it("should return error when ieee485 result missing", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue(null);
    const result = await executeBatterySelect(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("No ieee485-calc result");
  });
});

describe("executeSpatialLayout", () => {
  it("should read battery result, call layout optimizer, store result", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue({
      id: 3,
      workflow_id: WORKFLOW_ID,
      tenant_id: TENANT_ID,
      phase: "battery-select",
      result_json: JSON.stringify(sampleSelectionResult),
      version: 1,
      created_at: "",
    });
    vi.mocked(optimizeLayout).mockReturnValue(sampleSpatialResult as never);

    const room = { length: 6, width: 4, height: 3 };
    const result = await executeSpatialLayout(mockDb, WORKFLOW_ID, TENANT_ID, room);
    expect(result.success).toBe(true);
    expect(optimizeLayout).toHaveBeenCalledWith(expect.objectContaining({
      room,
      batteryWidth: 0.2, // 200mm / 1000
      batteryDepth: 0.3, // 300mm / 1000
      batteryHeight: 0.25, // 250mm / 1000
      batteryCount: 48,
      systemVoltage: 48,
    }));
  });

  it("should return error when battery-select result missing", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue(null);
    const result = await executeSpatialLayout(mockDb, WORKFLOW_ID, TENANT_ID, {
      length: 6, width: 4, height: 3,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("No battery-select result");
  });
});

describe("executeVentilation", () => {
  it("should read battery + spatial results, call H2 engine, store result", async () => {
    vi.mocked(getLatestDesignResult)
      .mockResolvedValueOnce({
        id: 3,
        workflow_id: WORKFLOW_ID,
        tenant_id: TENANT_ID,
        phase: "battery-select",
        result_json: JSON.stringify(sampleSelectionResult),
        version: 1,
        created_at: "",
      })
      .mockResolvedValueOnce({
        id: 4,
        workflow_id: WORKFLOW_ID,
        tenant_id: TENANT_ID,
        phase: "spatial-layout",
        result_json: JSON.stringify(sampleSpatialResult),
        version: 1,
        created_at: "",
      });
    vi.mocked(calculateHydrogenVenting).mockReturnValue(sampleVentilationResult as never);

    const result = await executeVentilation(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(true);
    expect(calculateHydrogenVenting).toHaveBeenCalledWith(expect.objectContaining({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: 48, // 24 * 2
      capacityC10: 200,
    }));
  });

  it("should return error when battery-select result missing", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue(null);
    const result = await executeVentilation(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("No battery-select result");
  });

  it("should return error when spatial-layout result missing", async () => {
    vi.mocked(getLatestDesignResult)
      .mockResolvedValueOnce({
        id: 3,
        workflow_id: WORKFLOW_ID,
        tenant_id: TENANT_ID,
        phase: "battery-select",
        result_json: JSON.stringify(sampleSelectionResult),
        version: 1,
        created_at: "",
      })
      .mockResolvedValueOnce(null);
    const result = await executeVentilation(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("No spatial-layout result");
  });
});

describe("executeDocumentation", () => {
  it("should aggregate all prior phase results into summary", async () => {
    vi.mocked(getAllDesignResults).mockResolvedValue([
      {
        id: 1, workflow_id: WORKFLOW_ID, tenant_id: TENANT_ID,
        phase: "load-profile", result_json: JSON.stringify(sampleLoadProfile),
        version: 1, created_at: "",
      },
      {
        id: 2, workflow_id: WORKFLOW_ID, tenant_id: TENANT_ID,
        phase: "ieee485-calc", result_json: JSON.stringify(sampleIEEE485Result),
        version: 1, created_at: "",
      },
      {
        id: 3, workflow_id: WORKFLOW_ID, tenant_id: TENANT_ID,
        phase: "battery-select", result_json: JSON.stringify(sampleSelectionResult),
        version: 1, created_at: "",
      },
    ]);

    const result = await executeDocumentation(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(true);
    const data = result.data as {
      workflowId: string;
      phases: Record<string, unknown>;
      complianceNotes: string[];
    };
    expect(data.workflowId).toBe(WORKFLOW_ID);
    expect(data.phases["load-profile"]).toBeDefined();
    expect(data.phases["ieee485-calc"]).toBeDefined();
    expect(data.phases["battery-select"]).toBeDefined();
    expect(data.complianceNotes).toContain("IEEE 485-2020 compliant");
  });

  it("should return error when no design results exist", async () => {
    vi.mocked(getAllDesignResults).mockResolvedValue([]);
    const result = await executeDocumentation(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("No design results");
  });
});

describe("error handling", () => {
  it("should catch engine throw and return error result", async () => {
    vi.mocked(getLatestDesignResult).mockResolvedValue({
      id: 1,
      workflow_id: WORKFLOW_ID,
      tenant_id: TENANT_ID,
      phase: "load-profile",
      result_json: JSON.stringify(sampleLoadProfile),
      version: 1,
      created_at: "",
    });
    vi.mocked(calculateIEEE485BatterySize).mockImplementation(() => {
      throw new Error("Engine crashed");
    });

    const result = await executeIEEE485Calc(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("Engine crashed");
  });

  it("should catch D1 query failure and return error result", async () => {
    vi.mocked(getLatestDesignResult).mockRejectedValue(new Error("D1 timeout"));
    const result = await executeIEEE485Calc(mockDb, WORKFLOW_ID, TENANT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toContain("D1 timeout");
  });
});
