import { describe, it, expect, vi, beforeEach } from "vitest";
import { createQuoteTools } from "@/lib/ai/tools/quote-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";
import { TOOL_DATA_FAILURE_SENTENCE } from "@/lib/ai/tool-failure";
import type {
  QuoteRequestDbRow,
  QuoteResponseDbRow,
  QuoteRequestRow,
} from "@/lib/quotes/queries";

// --- D1 mock helpers ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

function createMockEnv(db: ReturnType<typeof createMockDb>["db"]): AIEnv {
  return {
    ANTHROPIC_API_KEY: "test-key",
    DB: db as unknown as AIEnv["DB"],
  };
}

// --- Test data ---

const TEST_USER_ID = "user-abc-123";
const TEST_QUOTE_ID = "quote-xyz-789";

/** EBATT-766: the four sizing premises an ieee485_calculator RFQ must carry (sizing-premises.ts). */
const IEEE485_PREMISES = {
  loadProfile: [
    { id: 1, type: "dc" as const, power: 5, startTime: 0, endTime: 120, duration: 120 },
  ],
  durationMinutes: 120,
  endVoltagePerCell: 1.75,
  temperatureC: 25,
};

// --- EBATT-637 ownership fixtures ---
const FOREIGN_ID = "44444444-4444-4444-8444-444444444444";
const ACTIVE_ID = "55555555-5555-4555-8555-555555555555";
const OWN_OTHER_ID = "66666666-6666-4666-8666-666666666666";
/** The ownership predicate literal added in EBATT-637 (src/lib/doc-register/ownership.ts:30). */
const OWNERSHIP_SQL = "FROM project_contexts pc WHERE pc.id = ? AND pc.tenant_id = ? AND (pc.user_id = ?)";
/**
 * createQuoteRequest binds 22 params; project_id stays index 18, org_id is index 19 and the
 * EBATT-679 standard-system id/version are 20-21 (src/lib/quotes/queries.ts).
 */
const INSERT_BIND_ARITY = 22;
const INSERT_PROJECT_ID_INDEX = 18;

function prepareSqls(db: ReturnType<typeof createMockDb>): string[] {
  return db.db.prepare.mock.calls.map((call) => String(call[0]));
}

function insertBindArgs(db: ReturnType<typeof createMockDb>): unknown[] | undefined {
  return db.mockBind.mock.calls.find((args) => args.length === INSERT_BIND_ARITY);
}

/** Helper to call tool execute — asserts it's defined (AI SDK types execute as optional). */
function executeQuoteTool(
  tools: ReturnType<typeof createQuoteTools>,
  input: Parameters<NonNullable<(typeof tools)["generateQuoteRequest"]["execute"]>>[0],
) {
  const execute = tools.generateQuoteRequest.execute!;
  return execute(input, { toolCallId: "test", messages: [], abortSignal: new AbortController().signal });
}

function makeDbRow(overrides: Partial<QuoteRequestDbRow> = {}): QuoteRequestDbRow {
  return {
    id: TEST_QUOTE_ID,
    user_id: TEST_USER_ID,
    buyer_name: null,
    buyer_company: null,
    title: "IEEE 485 Battery Quote — 125V VRLA System",
    source_type: "ieee485_calculator",
    source_data_json: '{"calculationType":"ieee485","systemVoltage":125}',
    chemistry: "VRLA",
    system_voltage: 125,
    min_capacity_ah: 200,
    quantity: 1,
    cells_per_string: 60,
    application_type: null,
    delivery_region: null,
    delivery_country: null,
    delivery_city: null,
    required_by_date: null,
    urgency: "standard",
    requirements_text: null,
    design_constraints_json: null,
    status: "draft",
    sent_at: null,
    expires_at: null,
    response_count: 0,
    accepted_response_id: null,
    accepted_at: null,
    created_at: 1709600000,
    updated_at: 1709600000,
    project_id: null,
    org_id: null,
    site_id: null,
    standard_system_id: null,
    standard_system_version: null,
    ...overrides,
  };
}

describe("createQuoteTools", () => {
  let db: ReturnType<typeof createMockDb>;
  let env: AIEnv;

  beforeEach(() => {
    vi.clearAllMocks();
    db = createMockDb();
    env = createMockEnv(db.db);
  });

  it("returns a tool set with generateQuoteRequest", () => {
    const tools = createQuoteTools(env, testActor(TEST_USER_ID));
    expect(tools).toHaveProperty("generateQuoteRequest");
    expect(tools.generateQuoteRequest).toBeDefined();
  });

  describe("generateQuoteRequest", () => {
    it("creates draft quote from IEEE 485 source data", async () => {
      const row = makeDbRow({
        chemistry: "VRLA",
        system_voltage: 125,
        min_capacity_ah: 200,
        cells_per_string: 60,
      });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "ieee485_calculator",
        sourceData: {
          calculationType: "ieee485",
          systemVoltage: 125,
          requiredCapacityAh: 200,
          cellsPerString: 60,
          chemistry: "VRLA",
          temperatureFactor: 1.0,
          agingFactor: 1.25,
          designMarginFactor: 1.1,
          ...IEEE485_PREMISES,
        },
      });

      expect(result).toHaveProperty("quote");
      expect(result).not.toHaveProperty("error");
      if ("quote" in result) {
        expect(result.quote.status).toBe("draft");
        expect(result.quote.chemistry).toBe("VRLA");
        expect(result.quote.systemVoltage).toBe(125);
        expect(result.quote.minCapacityAh).toBe(200);
        expect(result.quote.cellsPerString).toBe(60);
        expect(result.message).toContain("created successfully");
      }
    });

    it("creates draft quote from H2 venting source data", async () => {
      const row = makeDbRow({
        title: "H2 Venting Quote — VRLA Battery Room",
        source_type: "h2_venting_calculator",
        chemistry: "VRLA",
        system_voltage: null,
        min_capacity_ah: null,
        cells_per_string: null,
        design_constraints_json: '{"roomVolume":50,"chargingCurrent":10,"ventilationRequirement":5,"safetyDistance":1}',
      });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "h2_venting_calculator",
        sourceData: {
          calculationType: "h2_venting",
          roomVolume: 50,
          batteryChemistry: "VRLA",
          chargingCurrent: 10,
          ventilationRequirement: 5,
          safetyDistance: 1,
        },
      });

      expect(result).toHaveProperty("quote");
      if ("quote" in result) {
        expect(result.quote.sourceType).toBe("h2_venting_calculator");
        expect(result.quote.chemistry).toBe("VRLA");
      }
    });

    it("creates draft quote from AI design source data", async () => {
      const row = makeDbRow({
        title: "AI Design Session — Battery Quote Request",
        source_type: "ai_design",
        chemistry: "LiFePO4",
        requirements_text: "Need a 48V LiFePO4 system for telecom application",
      });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "ai_design",
        sourceData: {
          calculationType: "ai_design",
          conversationSummary: "Need a 48V LiFePO4 system for telecom application",
          extractedRequirements: { chemistry: "LiFePO4", voltage: 48 },
        },
      });

      expect(result).toHaveProperty("quote");
      if ("quote" in result) {
        expect(result.quote.sourceType).toBe("ai_design");
        expect(result.quote.chemistry).toBe("LiFePO4");
      }
    });

    it("creates draft quote from manual source data", async () => {
      const row = makeDbRow({
        title: "Battery Quote Request — manual",
        source_type: "manual",
        chemistry: null,
        system_voltage: null,
        min_capacity_ah: null,
        cells_per_string: null,
      });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
      });

      expect(result).toHaveProperty("quote");
      if ("quote" in result) {
        expect(result.quote.status).toBe("draft");
        expect(result.quote.sourceType).toBe("manual");
      }
    });

    it("uses provided title instead of auto-generating", async () => {
      const row = makeDbRow({ title: "My Custom Quote Title" });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "ieee485_calculator",
        sourceData: {
          calculationType: "ieee485",
          systemVoltage: 48,
          requiredCapacityAh: 100,
          cellsPerString: 24,
          chemistry: "VRLA",
          temperatureFactor: 1.0,
          agingFactor: 1.25,
          designMarginFactor: 1.1,
          ...IEEE485_PREMISES,
        },
        title: "My Custom Quote Title",
      });

      // Verify the title passed to createQuoteRequest
      const insertCall = db.db.prepare.mock.calls[0][0] as string;
      expect(insertCall).toContain("INSERT INTO quote_requests");
      // The third bind param is title (after id and userId)
      const bindArgs = db.mockBind.mock.calls[0];
      expect(bindArgs[2]).toBe("My Custom Quote Title");
    });

    it("serializes source data as JSON string", async () => {
      const sourceData = {
        calculationType: "ieee485" as const,
        systemVoltage: 125,
        requiredCapacityAh: 200,
        cellsPerString: 60,
        chemistry: "VRLA",
        temperatureFactor: 1.0,
        agingFactor: 1.25,
        designMarginFactor: 1.1,
        ...IEEE485_PREMISES,
      };

      const row = makeDbRow({
        source_data_json: JSON.stringify(sourceData),
      });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      await executeQuoteTool(tools, {
        sourceType: "ieee485_calculator",
        sourceData,
      });

      // The 5th bind arg is sourceDataJson
      const bindArgs = db.mockBind.mock.calls[0];
      const storedJson = bindArgs[4] as string;
      expect(storedJson).toBeTruthy();
      const parsed = JSON.parse(storedJson);
      expect(parsed.systemVoltage).toBe(125);
      expect(parsed.calculationType).toBe("ieee485");
    });

    it("passes optional fields through correctly", async () => {
      const row = makeDbRow({
        delivery_region: "europe",
        urgency: "urgent",
        quantity: 5,
      });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "ieee485_calculator",
        sourceData: {
          calculationType: "ieee485",
          systemVoltage: 48,
          requiredCapacityAh: 100,
          cellsPerString: 24,
          chemistry: "VRLA",
          temperatureFactor: 1.0,
          agingFactor: 1.25,
          designMarginFactor: 1.1,
          ...IEEE485_PREMISES,
        },
        deliveryRegion: "europe",
        urgency: "urgent",
        quantity: 5,
        deliveryCountry: "Germany",
      });

      expect(result).toHaveProperty("quote");
      if ("quote" in result) {
        expect(result.quote.deliveryRegion).toBe("europe");
        expect(result.quote.urgency).toBe("urgent");
        expect(result.quote.quantity).toBe(5);
      }
    });

    it("returns error object instead of throwing on DB failure", async () => {
      db.mockRun.mockRejectedValue(new Error("D1 connection failed"));

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
      });

      expect(result).toHaveProperty("error");
      if ("error" in result) {
        // EBATT-983: a data-layer failure carries eBatt's sentence, never the raw
        // D1/provider text (#1125).
        expect(result.error).toBe(TOOL_DATA_FAILURE_SENTENCE);
        expect(result.error).not.toContain("D1 connection failed");
      }
    });

    it("maps NiCd chemistry correctly from IEEE 485 source", async () => {
      const row = makeDbRow({ chemistry: "NiCd" });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      await executeQuoteTool(tools, {
        sourceType: "ieee485_calculator",
        sourceData: {
          calculationType: "ieee485",
          systemVoltage: 125,
          requiredCapacityAh: 200,
          cellsPerString: 92,
          chemistry: "NiCd",
          temperatureFactor: 1.0,
          agingFactor: 1.25,
          designMarginFactor: 1.1,
          ...IEEE485_PREMISES,
        },
      });

      // Chemistry bind param is the 6th arg
      const bindArgs = db.mockBind.mock.calls[0];
      expect(bindArgs[5]).toBe("NiCd");
    });

    it("maps LiFePO4 chemistry from h2_venting source", async () => {
      const row = makeDbRow({ chemistry: "LiFePO4" });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      await executeQuoteTool(tools, {
        sourceType: "h2_venting_calculator",
        sourceData: {
          calculationType: "h2_venting",
          roomVolume: 50,
          batteryChemistry: "LiFePO4",
          chargingCurrent: 10,
          ventilationRequirement: 5,
          safetyDistance: 1,
        },
      });

      const bindArgs = db.mockBind.mock.calls[0];
      expect(bindArgs[5]).toBe("LiFePO4");
    });

    describe("IEEE 485 RFQ field coverage (BUG-FIX-48)", () => {
      it("persists all 8 required IEEE 485 RFQ fields in source_data_json", async () => {
        const sourceData = {
          calculationType: "ieee485" as const,
          systemVoltage: 125,
          requiredCapacityAh: 200,
          cellsPerString: 60,
          chemistry: "VRLA",
          temperatureFactor: 1.0,
          agingFactor: 1.25,
          designMarginFactor: 1.1,
          loadProfile: [
            { id: 1, type: "dc" as const, power: 5, startTime: 0, endTime: 120, duration: 120 },
          ],
          // BUG-FIX-48: new RFQ fields
          durationMinutes: 120,
          endVoltagePerCell: 1.75,
          designLifeYears: 20,
          temperatureC: 25,
          applicationType: "substation",
        };

        const row = makeDbRow({
          source_data_json: JSON.stringify(sourceData),
          application_type: "substation",
        });
        db.mockRun.mockResolvedValue({ success: true });
        db.mockFirst.mockResolvedValue(row);

        const tools = createQuoteTools(env, testActor(TEST_USER_ID));
        await executeQuoteTool(tools, {
          sourceType: "ieee485_calculator",
          sourceData,
        });

        // 5th bind arg is sourceDataJson (same pattern as line 287 above).
        const bindArgs = db.mockBind.mock.calls[0];
        const storedJson = bindArgs[4] as string;
        expect(storedJson).toBeTruthy();
        const parsed = JSON.parse(storedJson);

        // All 8 RFQ fields round-trip — without the schema extension Zod
        // would strip the new keys and these assertions would fail.
        expect(parsed.systemVoltage).toBe(125);
        expect(parsed.loadProfile).toEqual([
          { id: 1, type: "dc", power: 5, startTime: 0, endTime: 120, duration: 120 },
        ]);
        expect(parsed.durationMinutes).toBe(120);
        expect(parsed.endVoltagePerCell).toBe(1.75);
        expect(parsed.chemistry).toBe("VRLA");
        expect(parsed.designLifeYears).toBe(20);
        expect(parsed.temperatureC).toBe(25);
        expect(parsed.applicationType).toBe("substation");
      });

      it("threads applicationType into quote_requests.application_type column", async () => {
        const row = makeDbRow({ application_type: "telecom" });
        db.mockRun.mockResolvedValue({ success: true });
        db.mockFirst.mockResolvedValue(row);

        const tools = createQuoteTools(env, testActor(TEST_USER_ID));
        await executeQuoteTool(tools, {
          sourceType: "ieee485_calculator",
          sourceData: {
            calculationType: "ieee485",
            systemVoltage: 48,
            requiredCapacityAh: 100,
            cellsPerString: 24,
            chemistry: "VRLA",
            temperatureFactor: 1.0,
            agingFactor: 1.25,
            designMarginFactor: 1.1,
            ...IEEE485_PREMISES,
            applicationType: "telecom",
          },
        });

        // application_type is bind arg index 10 per createQuoteRequest in
        // src/lib/quotes/queries.ts (after id, userId, title, sourceType,
        // sourceDataJson, chemistry, systemVoltage, minCapacityAh, quantity,
        // cellsPerString → applicationType).
        const bindArgs = db.mockBind.mock.calls[0];
        expect(bindArgs[10]).toBe("telecom");
      });
    });

    describe("sizing premises (EBATT-766)", () => {
      it("should refuse an ieee485_calculator RFQ with an empty loadProfile before any DB call", async () => {
        const tools = createQuoteTools(env, testActor(TEST_USER_ID));
        const result = await executeQuoteTool(tools, {
          sourceType: "ieee485_calculator",
          sourceData: {
            calculationType: "ieee485",
            systemVoltage: 125,
            chemistry: "VRLA",
            temperatureFactor: 1.0,
            agingFactor: 1.25,
            designMarginFactor: 1.1,
            ...IEEE485_PREMISES,
            loadProfile: [],
          },
        });

        expect(result).toHaveProperty("error");
        if ("error" in result) {
          expect(
            result.error.startsWith(
              "Sizing premises missing or invalid for a ieee485_calculator RFQ: loadProfile",
            ),
          ).toBe(true);
        }
        expect(db.db.prepare).not.toHaveBeenCalled();
        expect(db.mockBind).not.toHaveBeenCalled();
        expect(db.mockRun).not.toHaveBeenCalled();
      });

      it("should refuse a dcsc_configurator RFQ whose sourceData is manual", async () => {
        const tools = createQuoteTools(env, testActor(TEST_USER_ID));
        const result = await executeQuoteTool(tools, {
          sourceType: "dcsc_configurator",
          sourceData: { calculationType: "manual" },
        });

        expect(result).toHaveProperty("error");
        if ("error" in result) {
          expect(result.error).toContain(
            "Sizing premises missing or invalid for a dcsc_configurator RFQ: calculationType",
          );
          expect(result.error).toContain("Use sourceType ai_design or manual");
        }
        expect(db.mockRun).not.toHaveBeenCalled();
      });

      it("should create a manual RFQ with the same sourceData", async () => {
        db.mockRun.mockResolvedValue({ success: true });
        db.mockFirst.mockResolvedValue(makeDbRow({ source_type: "manual" }));

        const tools = createQuoteTools(env, testActor(TEST_USER_ID));
        const result = await executeQuoteTool(tools, {
          sourceType: "manual",
          sourceData: { calculationType: "manual" },
        });

        expect(result).toHaveProperty("quote");
        expect(result).not.toHaveProperty("error");
        expect(db.mockRun).toHaveBeenCalled();
      });
    });

    it("uses conversationSummary as requirementsText for ai_design source", async () => {
      const row = makeDbRow({
        source_type: "ai_design",
        requirements_text: "Need a reliable UPS battery for data center",
      });
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(row);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      await executeQuoteTool(tools, {
        sourceType: "ai_design",
        sourceData: {
          calculationType: "ai_design",
          conversationSummary: "Need a reliable UPS battery for data center",
          extractedRequirements: {},
        },
      });

      // requirementsText is bind arg index 16 (0-based)
      const bindArgs = db.mockBind.mock.calls[0];
      expect(bindArgs[16]).toBe("Need a reliable UPS battery for data center");
    });

    // --- EBATT-637: a model-supplied projectId is a caller-supplied id ---

    it("refuses a foreign projectId and writes nothing", async () => {
      db.mockFirst.mockResolvedValue(null);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID));
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
        projectId: FOREIGN_ID,
      });

      expect(result).toEqual({ error: "Project not found", projectId: FOREIGN_ID });
      expect(db.mockRun).not.toHaveBeenCalled();
      // Only the ownership SELECT reached the binding; no INSERT was attempted.
      expect(db.db.prepare).toHaveBeenCalledTimes(1);
      expect(db.mockBind.mock.calls[0]).toEqual([FOREIGN_ID, "ebatt", TEST_USER_ID]);
    });

    it("refuses a foreign projectId even when a valid active project exists (no fallback)", async () => {
      db.mockFirst.mockResolvedValue(null);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID), ACTIVE_ID);
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
        projectId: FOREIGN_ID,
      });

      expect(result).toEqual({ error: "Project not found", projectId: FOREIGN_ID });
      expect(db.mockRun).not.toHaveBeenCalled();
      // The naive "fall back to activeProjectId" fix would bind ACTIVE_ID here.
      expect(db.mockBind.mock.calls.some((args) => args.includes(ACTIVE_ID))).toBe(false);
    });

    it("accepts an owned projectId that is not the active project", async () => {
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(makeDbRow({ project_id: OWN_OTHER_ID }));

      const tools = createQuoteTools(env, testActor(TEST_USER_ID), ACTIVE_ID);
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
        projectId: OWN_OTHER_ID,
      });

      expect(result).toHaveProperty("quote");
      if ("quote" in result) {
        expect(result.quote.projectId).toBe(OWN_OTHER_ID);
        expect(result.message).toContain(`/projects/${OWN_OTHER_ID}`);
        expect("projectRecord" in result).toBe(false);
      }
      const insert = insertBindArgs(db);
      expect(insert).toBeDefined();
      expect(insert![INSERT_PROJECT_ID_INDEX]).toBe(OWN_OTHER_ID);
    });

    it("keeps the active project when no projectId is supplied (no ownership SELECT)", async () => {
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(makeDbRow({ project_id: ACTIVE_ID }));

      const tools = createQuoteTools(env, testActor(TEST_USER_ID), ACTIVE_ID);
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
      });

      expect(result).toHaveProperty("quote");
      if ("quote" in result) {
        expect(result.message).toContain("attached to project");
        expect(result.message).toContain(`/projects/${ACTIVE_ID}`);
      }
      // loadProjectRecord also prepares, so assert the property, not a prepare count.
      expect(prepareSqls(db).some((sql) => sql.includes(OWNERSHIP_SQL))).toBe(false);
      const insert = insertBindArgs(db);
      expect(insert).toBeDefined();
      expect(insert![INSERT_PROJECT_ID_INDEX]).toBe(ACTIVE_ID);
    });

    it("treats projectId: null as absent, not as a denial", async () => {
      db.mockRun.mockResolvedValue({ success: true });
      db.mockFirst.mockResolvedValue(makeDbRow({ project_id: ACTIVE_ID }));

      const tools = createQuoteTools(env, testActor(TEST_USER_ID), ACTIVE_ID);
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
        projectId: null,
      });

      expect(result).toHaveProperty("quote");
      if ("quote" in result) {
        expect(result.message).toContain("attached to project");
        expect(result.message).toContain(`/projects/${ACTIVE_ID}`);
      }
      expect(prepareSqls(db).some((sql) => sql.includes(OWNERSHIP_SQL))).toBe(false);
      const insert = insertBindArgs(db);
      expect(insert).toBeDefined();
      expect(insert![INSERT_PROJECT_ID_INDEX]).toBe(ACTIVE_ID);
    });

    it("verifies the supplied projectId under the tenant passed to the factory", async () => {
      db.mockFirst.mockResolvedValue(null);

      const tools = createQuoteTools(env, testActor(TEST_USER_ID, "acme"), null);
      const result = await executeQuoteTool(tools, {
        sourceType: "manual",
        sourceData: { calculationType: "manual" },
        projectId: FOREIGN_ID,
      });

      expect(result).toEqual({ error: "Project not found", projectId: FOREIGN_ID });
      expect(db.mockBind.mock.calls[0]).toEqual([FOREIGN_ID, "acme", TEST_USER_ID]);
    });
  });
});

describe("Sprint 2 deferred fixes", () => {
  it("QuoteRequestDbRow is exported from queries.ts", async () => {
    const mod = await import("@/lib/quotes/queries");
    // If the type is exported, we can check that the mapping function uses it
    expect(mod.mapQuoteRequestRow).toBeDefined();
    expect(typeof mod.mapQuoteRequestRow).toBe("function");
  });

  it("QuoteResponseDbRow is exported from queries.ts", async () => {
    const mod = await import("@/lib/quotes/queries");
    expect(mod.mapQuoteResponseRow).toBeDefined();
    expect(typeof mod.mapQuoteResponseRow).toBe("function");
  });

  it("mapQuoteResponseRow correctly maps meets_spec boolean", async () => {
    const { mapQuoteResponseRow } = await import("@/lib/quotes/queries");
    const row: QuoteResponseDbRow = {
      id: "resp-1",
      quote_request_id: "quote-1",
      manufacturer_id: 1,
      manufacturer_name: "Test Mfg",
      offered_model_name: "Model A",
      offered_chemistry: "VRLA",
      offered_capacity_ah: 100,
      offered_voltage: 12,
      unit_price_amount: 500,
      unit_price_currency: "USD",
      total_price_amount: null,
      quantity_offered: 1,
      lead_time_days: 14,
      shipping_cost_amount: null,
      shipping_cost_currency: null,
      shipping_method: null,
      incoterm: null,
      origin_country: null,
      warranty_years: 5,
      warranty_terms: null,
      payment_terms: null,
      valid_until: null,
      conditions_text: null,
      meets_spec: 1,
      compliance_notes: null,
      battery_snapshot_json: "{}",
      status: "submitted",
      submitted_at: null,
      created_at: 1709600000,
    };

    const mapped = mapQuoteResponseRow(row);
    expect(mapped.meetsSpec).toBe(true);
  });
});
