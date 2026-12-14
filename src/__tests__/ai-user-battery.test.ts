/**
 * Tests for user battery AI tool + chat card (EBATT-048 Sprint 2).
 * Covers: tool creation, card helpers, system prompt, ToolResultCard wiring.
 */
import { describe, it, expect, vi } from "vitest";
import {
  getConfidenceColor,
  formatConfidence,
  getManufacturerName,
} from "../components/ai/cards/user-battery-cards";
import type {
  UserBatteryExtractionOutput,
  UserBatteryListOutput,
} from "../components/ai/cards/user-battery-cards";
// EBATT-571 (#1289): these modules load here, while vitest collects the file,
// where no case budget applies. They used to load inside the first case that
// imported each one, against that case's 5 s budget. The file never reset its
// module registry, so each module was already one instance for the whole file
// (toolRateMap included); only the moment of loading moves.
import * as userBatteryToolsMod from "../lib/ai/tools/user-battery-tools";
import { BATTERY_ASSISTANT_PROMPT } from "../lib/ai/system-prompts";
import { TOOL_DISPLAY_NAMES, getToolCard } from "../components/ai/ToolResultCard";
import { TOOL_DATA_FAILURE_SENTENCE } from "../lib/ai/tool-failure";
import { failureSentence } from "../lib/project-documents/extraction-failure";

// EBATT-983: the engine is mocked so the tool's own failure branches can be
// driven without a model turn. The default keeps t1-t10 on their existing path.
const mockExtractBatterySpecs = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/tools/datasheet-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tools/datasheet-tools")>()),
  extractBatterySpecs: mockExtractBatterySpecs,
}));

const { createUserBatteryTools } = userBatteryToolsMod;

mockExtractBatterySpecs.mockResolvedValue({
  success: false,
  code: "unknown",
  error: "unavailable",
});

/** The AI SDK's 401 shape; `extractionFailureCode` reads `statusCode` by shape. */
function providerAuthError(): Error {
  return Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
}

// --- Card helper function tests ---

describe("getConfidenceColor", () => {
  it("should return ok token for high confidence (>=0.8)", () => {
    expect(getConfidenceColor(0.8)).toBe("text-[--ok]");
    expect(getConfidenceColor(0.95)).toBe("text-[--ok]");
    expect(getConfidenceColor(1.0)).toBe("text-[--ok]");
  });

  it("should return warn token for medium confidence (0.5-0.79)", () => {
    expect(getConfidenceColor(0.5)).toBe("text-[--warn]");
    expect(getConfidenceColor(0.7)).toBe("text-[--warn]");
    expect(getConfidenceColor(0.79)).toBe("text-[--warn]");
  });

  it("should return fault token for low confidence (<0.5)", () => {
    expect(getConfidenceColor(0.0)).toBe("text-[--fault]");
    expect(getConfidenceColor(0.3)).toBe("text-[--fault]");
    expect(getConfidenceColor(0.49)).toBe("text-[--fault]");
  });
});

describe("formatConfidence", () => {
  it("should format as percentage", () => {
    expect(formatConfidence(0.95)).toBe("95%");
    expect(formatConfidence(0.5)).toBe("50%");
    expect(formatConfidence(1.0)).toBe("100%");
    expect(formatConfidence(0.0)).toBe("0%");
  });

  it("should round to nearest integer", () => {
    expect(formatConfidence(0.856)).toBe("86%");
    expect(formatConfidence(0.123)).toBe("12%");
  });
});

// --- getManufacturerName tests ---

describe("getManufacturerName", () => {
  it("should extract name from object", () => {
    expect(getManufacturerName({ name: "EverExceed" })).toBe("EverExceed");
  });

  it("should return string directly", () => {
    expect(getManufacturerName("EverExceed")).toBe("EverExceed");
  });

  it("should return Unknown for null", () => {
    expect(getManufacturerName(null)).toBe("Unknown");
  });

  it("should return Unknown for undefined", () => {
    expect(getManufacturerName(undefined)).toBe("Unknown");
  });
});

// --- Output shape tests ---

describe("UserBatteryExtractionOutput shape", () => {
  it("should match expected structure", () => {
    const output: UserBatteryExtractionOutput = {
      extractionId: "ext-001",
      manufacturer: { name: "EverExceed" },
      batteries: [
        {
          model_name: "EV 12V100",
          chemistry: "VRLA",
          nominal_voltage: 12,
          nominal_capacity_ah: 100,
        },
      ],
      dischargeRates: [
        {
          model_name: "EV 12V100",
          end_voltage_vpc: 1.75,
          duration_minutes: 60,
          amps: 85.5,
        },
      ],
      confidence: 0.92,
      warnings: [],
      message: "Extracted 1 battery model(s).",
    };

    expect(output.extractionId).toBe("ext-001");
    expect(output.batteries).toHaveLength(1);
    expect(output.dischargeRates).toHaveLength(1);
    expect(output.confidence).toBe(0.92);
  });

  it("should support optional battery fields", () => {
    const battery = {
      model_name: "Test",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      weight_kg: 32.5,
      length_mm: 330,
      width_mm: 173,
      height_mm: 220,
      design_life_years: 12,
      product_range: "EV Series",
      cell_count: 6,
    };

    expect(battery.weight_kg).toBe(32.5);
    expect(battery.cell_count).toBe(6);
  });

  it("should support warnings array", () => {
    const output: UserBatteryExtractionOutput = {
      extractionId: "ext-002",
      manufacturer: { name: "Unknown" },
      batteries: [],
      dischargeRates: [],
      confidence: 0.3,
      warnings: ["Table partially cut off", "Assumed weight in kg"],
      message: "Extracted 0 battery model(s).",
    };

    expect(output.warnings).toHaveLength(2);
    expect(output.warnings[0]).toContain("cut off");
  });
});

describe("UserBatteryListOutput shape", () => {
  it("should match expected structure for empty list", () => {
    const output: UserBatteryListOutput = {
      batteries: [],
      total: 0,
      message: "You haven't uploaded any batteries yet.",
    };

    expect(output.batteries).toHaveLength(0);
    expect(output.total).toBe(0);
  });

  it("should match expected structure with batteries", () => {
    const output: UserBatteryListOutput = {
      batteries: [
        {
          id: "bat-001",
          manufacturer: "EverExceed",
          modelName: "EV 12V100",
          chemistry: "VRLA",
          nominalVoltage: 12,
          capacityAh: 100,
          createdAt: 1709827200,
        },
      ],
      total: 1,
      message: "You have 1 uploaded battery model(s).",
    };

    expect(output.batteries).toHaveLength(1);
    expect(output.batteries[0].modelName).toBe("EV 12V100");
  });
});

// --- AI tool creation tests ---

describe("createUserBatteryTools", () => {
  it("should return extractUserBatteryData and listUserBatteries tools", async () => {
    const mockEnv = {
      ANTHROPIC_API_KEY: "test-key",
      DB: {} as any,
    };

    const tools = createUserBatteryTools(mockEnv, "user-123");

    expect(tools).toHaveProperty("extractUserBatteryData");
    expect(tools).toHaveProperty("listUserBatteries");
  });

  it("should create tools with correct descriptions", async () => {
    const tools = createUserBatteryTools(
      { ANTHROPIC_API_KEY: "test", DB: {} as any },
      "user-123",
    );

    // Tools should have descriptions (tool metadata)
    expect(tools.extractUserBatteryData).toBeDefined();
    expect(tools.listUserBatteries).toBeDefined();
  });
});

// --- System prompt tests ---

describe("System prompt user battery guidance", () => {
  it("should include user battery upload section", async () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("User Battery Upload");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("extractUserBatteryData");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("listUserBatteries");
  });

  it("should mention rate limit and battery limit", async () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("50 batteries");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("3 extractions per hour");
  });
});

// --- ToolResultCard wiring tests ---

describe("ToolResultCard wiring for user battery tools", () => {
  it("should have extractUserBatteryData in TOOL_DISPLAY_NAMES", async () => {
    expect(TOOL_DISPLAY_NAMES.extractUserBatteryData).toBe("Extracting battery data from PDF");
    expect(TOOL_DISPLAY_NAMES.listUserBatteries).toBe("Loading your batteries");
  });

  it("should route extractUserBatteryData to UserBatteryExtractionCard", async () => {
    const mockOutput: UserBatteryExtractionOutput = {
      extractionId: "ext-001",
      manufacturer: { name: "Test" },
      batteries: [],
      dischargeRates: [],
      confidence: 0.8,
      warnings: [],
      message: "Test",
    };

    const card = getToolCard("extractUserBatteryData", mockOutput);
    // Should not be GenericCard or ErrorCard
    expect(card).toBeDefined();
    expect(card.type).not.toBe("div"); // Basic check that it's a component, not raw div
  });

  it("should route listUserBatteries to UserBatteryListCard", async () => {
    const mockOutput: UserBatteryListOutput = {
      batteries: [],
      total: 0,
      message: "No batteries",
    };

    const card = getToolCard("listUserBatteries", mockOutput);
    expect(card).toBeDefined();
  });
});

// --- Chat route wiring test ---

describe("Chat route user battery tools wiring", () => {
  it("should import createUserBatteryTools", async () => {
    // Verify the import exists (build-time check via module resolution)
    const mod = userBatteryToolsMod;
    expect(typeof mod.createUserBatteryTools).toBe("function");
  });
});

// --- EBATT-063: R2 direct fetch tests ---

describe("extractUserBatteryData R2 fetch (EBATT-063)", () => {
  // Each test uses a unique userId to avoid rate limiter interference
  let testCounter = 0;
  function uniqueUserId(): string {
    return `ebatt063-user-${++testCounter}`;
  }

  // Helper: create mock env with R2 bucket and flexible D1
  // The mockDB handles both getUserBatteryCount (COUNT query) and upload lookup queries
  function createMockEnv(overrides?: Partial<{
    PROJECT_DOCS: unknown;
    uploadRow: { r2_key: string; filename: string } | null;
  }>) {
    const mockR2Object = {
      arrayBuffer: vi.fn().mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer), // %PDF
    };
    const mockR2Bucket = {
      get: vi.fn().mockResolvedValue(mockR2Object),
    };
    const uploadRow = overrides && "uploadRow" in overrides
      ? overrides.uploadRow
      : { r2_key: "project-docs/user/abc.pdf", filename: "datasheet.pdf" };

    const mockDB = {
      prepare: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes("COUNT")) {
          // getUserBatteryCount query
          return {
            bind: vi.fn().mockReturnValue({
              first: vi.fn().mockResolvedValue({ "COUNT(*)": 0 }),
              run: vi.fn().mockResolvedValue({}),
            }),
          };
        }
        // project_document_uploads lookup
        return {
          bind: vi.fn().mockReturnValue({
            first: vi.fn().mockResolvedValue(uploadRow),
            run: vi.fn().mockResolvedValue({}),
          }),
        };
      }),
    };

    return {
      env: {
        ANTHROPIC_API_KEY: "test-key",
        DB: mockDB,
        PROJECT_DOCS: overrides && "PROJECT_DOCS" in overrides ? overrides.PROJECT_DOCS : mockR2Bucket,
      } as any,
      mockR2Bucket,
      mockR2Object,
      mockDB,
    };
  }

  // Helper to call execute without TS complaining about possibly undefined
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function executeExtract(tools: any, input: any, callId: string) {
    return tools.extractUserBatteryData.execute(
      input,
      { toolCallId: callId, messages: [], abortSignal: undefined }
    ) as Promise<{ error: string } | Record<string, unknown>>;
  }

  it("should reject when neither uploadId nor r2Key provided", async () => {
    const { env } = createMockEnv();
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(tools, { manufacturerHint: "Test" }, "t1");
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("Provide either uploadId or r2Key");
  });

  it("should reject when PROJECT_DOCS R2 binding is missing", async () => {
    const { env } = createMockEnv({ PROJECT_DOCS: undefined });
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(tools, { uploadId: "upload-1" }, "t2");
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("R2 storage not available");
  });

  it("should reject when uploadId not found in D1 (wrong user or non-existent)", async () => {
    const { env } = createMockEnv({ uploadRow: null });
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(tools, { uploadId: "nonexistent-id" }, "t3");
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("Upload not found or access denied");
  });

  it("should reject when R2 object not found", async () => {
    const mockR2Bucket = { get: vi.fn().mockResolvedValue(null) };
    const { env } = createMockEnv({ PROJECT_DOCS: mockR2Bucket });
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(tools, { uploadId: "upload-1" }, "t4");
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("PDF file not found in storage");
  });

  it("should reject when R2 object is empty (0 bytes)", async () => {
    const mockR2Object = {
      arrayBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
    };
    const mockR2Bucket = { get: vi.fn().mockResolvedValue(mockR2Object) };
    const { env } = createMockEnv({ PROJECT_DOCS: mockR2Bucket });
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(tools, { uploadId: "upload-1" }, "t5");
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("PDF file is empty");
  });

  it("should reject when file content is HTML instead of PDF", async () => {
    const htmlBytes = new TextEncoder().encode("<!DOCTYPE html><html><body>403 Forbidden</body></html>");
    const mockR2Object = {
      arrayBuffer: vi.fn().mockResolvedValue(htmlBytes.buffer),
    };
    const mockR2Bucket = { get: vi.fn().mockResolvedValue(mockR2Object) };
    const { env } = createMockEnv({ PROJECT_DOCS: mockR2Bucket });
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(tools, { uploadId: "upload-1" }, "t6");
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("File content is HTML, not a valid PDF");
  });

  it("should resolve r2Key from uploadId via D1 lookup with ownership check", async () => {
    const { env, mockDB } = createMockEnv();
    const tools = createUserBatteryTools(env, uniqueUserId());
    // Execute will fail at extractBatterySpecs (not mocked), but we can verify D1 was queried
    await executeExtract(tools, { uploadId: "upload-1" }, "t7");
    // D1 prepare should have been called with ownership query
    const prepareCallArgs = mockDB.prepare.mock.calls.map((c: any[]) => c[0] as string);
    const hasUploadQuery = prepareCallArgs.some(
      (sql: string) => sql.includes("project_document_uploads") && sql.includes("user_id")
    );
    expect(hasUploadQuery).toBe(true);
  });

  // Replaces the old t8 ("no D1 upload lookup"), which pinned the #2182 bug.
  it("should fetch an r2Key the caller owns after a D1 ownership lookup (#2182)", async () => {
    const userId = uniqueUserId();
    const ownKey = `project-docs/${userId}/own.pdf`;
    const { env, mockR2Bucket, mockDB } = createMockEnv({
      uploadRow: { r2_key: ownKey, filename: "own.pdf" },
    });
    await executeExtract(createUserBatteryTools(env, userId), { r2Key: ownKey }, "t8");
    expect(mockR2Bucket.get).toHaveBeenCalledWith(ownKey);
    const sqls = mockDB.prepare.mock.calls.map((c: any[]) => c[0] as string);
    const idx = sqls.findIndex(
      (s) => s.includes("project_document_uploads") && s.includes("r2_key = ?") && s.includes("user_id = ?")
    );
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(mockDB.prepare.mock.results[idx].value.bind).toHaveBeenCalledWith(ownKey, userId);
  });

  it("should deny another user's project-docs r2Key without reading R2 (#2182)", async () => {
    const { env, mockR2Bucket } = createMockEnv({ uploadRow: null });
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(
      tools,
      { r2Key: "project-docs/other-user-999/9f1c2d3e-0000-4000-8000-000000000001.pdf" },
      "t9"
    );
    expect(result).toEqual({ error: "Upload not found or access denied." });
    expect(mockR2Bucket.get).not.toHaveBeenCalled();
  });

  it("should deny an interview-artefacts r2Key without reading R2 (#2182)", async () => {
    const { env, mockR2Bucket } = createMockEnv({ uploadRow: null });
    const tools = createUserBatteryTools(env, uniqueUserId());
    const result = await executeExtract(
      tools,
      {
        r2Key:
          "interview-artefacts/7a0e0000-0000-4000-8000-000000000001/7a0e0000-0000-4000-8000-000000000002",
      },
      "t10"
    );
    expect(result).toEqual({ error: "Upload not found or access denied." });
    expect(mockR2Bucket.get).not.toHaveBeenCalled();
  });

  it("returns eBatt's sentence for the engine's code, not its error text (EBATT-983)", async () => {
    mockExtractBatterySpecs.mockResolvedValueOnce({
      success: false,
      code: "provider_auth",
      error: "invalid x-api-key",
    });
    const { env } = createMockEnv();
    const tools = createUserBatteryTools(env, uniqueUserId());

    const result = await executeExtract(tools, { uploadId: "upload-1" }, "t11");

    expect(result).toEqual({ error: failureSentence("provider_auth") });
    expect(JSON.stringify(result)).not.toContain("x-api-key");
  });

  it("returns the data sentence when the engine throws (EBATT-983)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockExtractBatterySpecs.mockRejectedValueOnce(providerAuthError());
    const { env } = createMockEnv();
    const tools = createUserBatteryTools(env, uniqueUserId());

    const result = await executeExtract(tools, { uploadId: "upload-1" }, "t12");

    expect(result).toEqual({ error: TOOL_DATA_FAILURE_SENTENCE });
    expect(JSON.stringify(result)).not.toContain("x-api-key");
    const lines = spy.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        event: "ai_tool_error",
        tool: "extractUserBatteryData",
        kind: "data",
        code: "data_operation",
      }),
    );
    spy.mockRestore();
  });

  it("returns the data sentence when listUserBatteries hits a D1 error (EBATT-983)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const env = {
      ANTHROPIC_API_KEY: "test-key",
      DB: {
        prepare: vi.fn(() => {
          throw providerAuthError();
        }),
      },
    } as any;
    const tools = createUserBatteryTools(env, uniqueUserId()) as any;

    const result = await tools.listUserBatteries.execute({});

    expect(result).toEqual({ error: TOOL_DATA_FAILURE_SENTENCE });
    expect(JSON.stringify(result)).not.toContain("x-api-key");
    const lines = spy.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        event: "ai_tool_error",
        tool: "listUserBatteries",
        kind: "data",
        code: "data_operation",
      }),
    );
    spy.mockRestore();
  });
});
