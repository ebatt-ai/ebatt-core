/**
 * EBATT-213 Sprint 2 — project_id wiring in generateQuoteRequest tool.
 * TDD: written BEFORE implementation. Expected RED on first run.
 *
 * Covers plan §8 Sprint 2 acceptance matrix:
 *  1. should write project_id when input carries projectId
 *  2. should write project_id when the closure has an active project and input omits projectId
 *  3. should write NULL project_id when both are absent
 *  4. should return a message mentioning /projects/{id} when attached
 *  5. should return a message mentioning /quotes (unattached) when not
 *
 * EBATT-542 Sprint 4 (cases 6-9): an RFQ on the chat's own project is filled from the
 * saved record. getProjectContext is mocked (null by default).
 *
 * EBATT-637: a supplied projectId is ownership-verified first, so in case 1 (the only
 * case that supplies one) the first bind call is the ownership SELECT, not the INSERT.
 * Select the INSERT bind call by its shape (19 args) instead of by index.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetProjectContext = vi.fn();
vi.mock("@/lib/project-context/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context/queries")>()),
  getProjectContext: (...args: unknown[]) => mockGetProjectContext(...args),
}));

import { createQuoteTools } from "@/lib/ai/tools/quote-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";
import type { ProjectContext } from "@/lib/project-context/types";

// --- D1 mock helpers ---

const CLOSURE_PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const INPUT_PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const TEST_USER_ID = "user-abc-123";
const TEST_QUOTE_ID = "quote-xyz-789";

function createMockEnv() {
  const mockFirst = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    run: mockRun,
    all: vi.fn().mockResolvedValue({ results: [], success: true }),
  };

  mockBind.mockReturnValue(statement);
  mockRun.mockResolvedValue({ success: true });

  const env: AIEnv = {
    ANTHROPIC_API_KEY: "test-key",
    DB: {
      prepare: vi.fn().mockReturnValue(statement),
      batch: vi.fn(),
      dump: vi.fn(),
      exec: vi.fn(),
    } as unknown as AIEnv["DB"],
  };

  return { env, mockFirst, mockBind, mockRun };
}

const BASE_IEEE485_SOURCE = {
  calculationType: "ieee485" as const,
  systemVoltage: 48,
  chemistry: "VRLA" as const,
  requiredCapacityAh: 200,
  cellsPerString: 24,
  temperatureFactor: 1.0,
  agingFactor: 1.25,
  designMarginFactor: 1.1,
  // EBATT-766: the four required sizing premises of the ieee485 branch.
  loadProfile: [
    { id: 1, type: "dc" as const, power: 5, startTime: 0, endTime: 120, duration: 120 },
  ],
  durationMinutes: 120,
  endVoltagePerCell: 1.75,
  temperatureC: 25,
};

function makeDbRow(projectId: string | null) {
  return {
    id: TEST_QUOTE_ID,
    user_id: TEST_USER_ID,
    title: "IEEE 485 Battery Quote — 48V VRLA System",
    source_type: "ieee485_calculator",
    source_data_json: JSON.stringify(BASE_IEEE485_SOURCE),
    chemistry: "VRLA",
    system_voltage: 48,
    min_capacity_ah: 200,
    quantity: 1,
    cells_per_string: 24,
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
    created_at: 1709654400,
    updated_at: 1709654400,
    project_id: projectId,
  };
}

const EXECUTE_CTX = {
  toolCallId: "tc-1",
  messages: [],
  abortSignal: new AbortController().signal,
};

describe("generateQuoteRequest — project_id wiring (EBATT-213 Sprint 2)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockGetProjectContext.mockReset().mockResolvedValue(null);
  });

  it("should write project_id when input carries projectId", async () => {
    const { env, mockFirst, mockBind } = createMockEnv();
    mockFirst.mockResolvedValue(makeDbRow(INPUT_PROJECT_ID));

    // Closure has no active project; projectId comes from input.
    const tools = createQuoteTools(env, testActor(TEST_USER_ID), null);
    const execute = tools.generateQuoteRequest.execute!;

    await execute(
      {
        sourceType: "ieee485_calculator",
        sourceData: BASE_IEEE485_SOURCE,
        projectId: INPUT_PROJECT_ID,
      },
      EXECUTE_CTX,
    );

    // EBATT-637: the ownership SELECT is bind call 0; the INSERT binds 22 params
    // (EBATT-681 added org_id after project_id, EBATT-679 the standard-system id/version
    // after org_id) and project_id stays at index 18.
    const insertBindArgs = mockBind.mock.calls.find((args) => args.length === 22)!;
    expect(insertBindArgs).toBeDefined();
    expect(insertBindArgs[18]).toBe(INPUT_PROJECT_ID);
    expect(insertBindArgs).not.toContain(CLOSURE_PROJECT_ID);
  });

  it("should write project_id when the closure has an active project and input omits projectId", async () => {
    const { env, mockFirst, mockBind } = createMockEnv();
    mockFirst.mockResolvedValue(makeDbRow(CLOSURE_PROJECT_ID));

    const tools = createQuoteTools(env, testActor(TEST_USER_ID), CLOSURE_PROJECT_ID);
    const execute = tools.generateQuoteRequest.execute!;

    await execute(
      {
        sourceType: "ieee485_calculator",
        sourceData: BASE_IEEE485_SOURCE,
      },
      EXECUTE_CTX,
    );

    // EBATT-962: loadProjectRecord now reads documented loads first, so the INSERT is
    // the bind call with 22 args (see case 1), not necessarily calls[0].
    const insertBindArgs = mockBind.mock.calls.find((args) => args.length === 22);
    expect(insertBindArgs).toBeDefined();
    expect(insertBindArgs).toContain(CLOSURE_PROJECT_ID);
  });

  it("should write NULL project_id when both input and closure are absent", async () => {
    const { env, mockFirst, mockBind } = createMockEnv();
    mockFirst.mockResolvedValue(makeDbRow(null));

    const tools = createQuoteTools(env, testActor(TEST_USER_ID), null);
    const execute = tools.generateQuoteRequest.execute!;

    await execute(
      {
        sourceType: "ieee485_calculator",
        sourceData: BASE_IEEE485_SOURCE,
      },
      EXECUTE_CTX,
    );

    const insertBindArgs = mockBind.mock.calls.find((args) => args.length === 22)!;
    // project_id slot is null (confirm via not including stray UUIDs)
    expect(insertBindArgs).toContain(null);
    expect(insertBindArgs).not.toContain(CLOSURE_PROJECT_ID);
    expect(insertBindArgs).not.toContain(INPUT_PROJECT_ID);
  });

  it("should return a message mentioning /projects/{id} when attached", async () => {
    const { env, mockFirst } = createMockEnv();
    mockFirst.mockResolvedValue(makeDbRow(CLOSURE_PROJECT_ID));

    const tools = createQuoteTools(env, testActor(TEST_USER_ID), CLOSURE_PROJECT_ID);
    const execute = tools.generateQuoteRequest.execute!;

    const result = await execute(
      {
        sourceType: "ieee485_calculator",
        sourceData: BASE_IEEE485_SOURCE,
      },
      EXECUTE_CTX,
    );

    const ok = result as { message: string };
    expect(ok.message).toContain(`/projects/${CLOSURE_PROJECT_ID}`);
    expect(ok.message.toLowerCase()).toContain("attached");
  });

  it("should return a message mentioning /quotes (unattached) when no project is present", async () => {
    const { env, mockFirst } = createMockEnv();
    mockFirst.mockResolvedValue(makeDbRow(null));

    const tools = createQuoteTools(env, testActor(TEST_USER_ID), null);
    const execute = tools.generateQuoteRequest.execute!;

    const result = await execute(
      {
        sourceType: "ieee485_calculator",
        sourceData: BASE_IEEE485_SOURCE,
      },
      EXECUTE_CTX,
    );

    const ok = result as { message: string };
    expect(ok.message).not.toContain("/projects/");
    // Unattached success message retains existing "review and submit" language
    expect(ok.message.toLowerCase()).toMatch(/review|submit|manufacturers/);
  });
});

// --- EBATT-542 Sprint 4: fill from the chat's own project ---

const ZR108_PC = {
  id: CLOSURE_PROJECT_ID, stage: 9, name: "ZR-108", application: "substation", systemVoltageV: 108,
  chemistryPreference: "VRLA", ieee485Result: { requiredCellCapacity: 320, cellsInSeries: 54 },
  h2VentResult: { hydrogenProduction: 0.0118 },
} as unknown as ProjectContext;
const AI_DESIGN_INPUT = {
  sourceType: "ai_design" as const,
  sourceData: { calculationType: "ai_design" as const, conversationSummary: "J11", extractedRequirements: {} },
  quantity: 18,
};
// INSERT bind order (quotes/queries.ts createQuoteRequest).
const BIND = { chemistry: 5, systemVoltage: 6, minCapacityAh: 7, cellsPerString: 9, applicationType: 10 };
type QuoteResult = { projectRecord?: { ieee485Result: string; h2VentResult: string; filledFromProject: string[] } };

async function runQuote(input: Record<string, unknown>, activeProjectId: string | null) {
  const { env, mockFirst, mockBind } = createMockEnv();
  mockFirst.mockResolvedValue(makeDbRow(activeProjectId));
  const execute = createQuoteTools(env, testActor(TEST_USER_ID), activeProjectId).generateQuoteRequest.execute!;
  const result = (await execute(input as Parameters<typeof execute>[0], EXECUTE_CTX)) as QuoteResult;
  // EBATT-962: loadProjectRecord binds its documented-loads read (2 args) before the
  // INSERT; select the INSERT by the 22-arg shape createQuoteRequest binds (see case 1).
  const insert = mockBind.mock.calls.find((args) => args.length === 22) as unknown[];
  return { env, result, insert };
}

describe("generateQuoteRequest — fill from the chat's project (EBATT-542 Sprint 4)", () => {
  beforeEach(() => {
    mockGetProjectContext.mockReset().mockResolvedValue(null);
  });

  it("should fill the RFQ from the chat's project and report both results filed", async () => {
    mockGetProjectContext.mockResolvedValue(ZR108_PC);
    const { env, result, insert } = await runQuote(AI_DESIGN_INPUT, CLOSURE_PROJECT_ID);
    expect(mockGetProjectContext).toHaveBeenCalledWith(env.DB, CLOSURE_PROJECT_ID, TEST_USER_ID);
    expect(insert[BIND.systemVoltage]).toBe(108);
    expect(insert[BIND.minCapacityAh]).toBe(320);
    expect(insert[BIND.cellsPerString]).toBe(54);
    expect(insert[BIND.chemistry]).toBe("VRLA");
    expect(insert[BIND.applicationType]).toBe("substation");
    expect(result.projectRecord).toEqual({
      ieee485Result: "filed", h2VentResult: "filed",
      filledFromProject: ["systemVoltage", "minCapacityAh", "cellsPerString", "chemistry", "applicationType"],
    });
  });

  it("should keep a source voltage over the project's", async () => {
    mockGetProjectContext.mockResolvedValue(ZR108_PC);
    const input = { sourceType: "ieee485_calculator", sourceData: { ...BASE_IEEE485_SOURCE, systemVoltage: 110 } };
    const { result, insert } = await runQuote(input, CLOSURE_PROJECT_ID);
    expect(insert[BIND.systemVoltage]).toBe(110);
    expect(insert[BIND.minCapacityAh]).toBe(200);
    expect(insert[BIND.cellsPerString]).toBe(24);
    expect(result.projectRecord?.filledFromProject).toEqual(["applicationType"]);
  });

  it("should not read another project", async () => {
    mockGetProjectContext.mockResolvedValue(ZR108_PC);
    const { result } = await runQuote({ ...AI_DESIGN_INPUT, projectId: INPUT_PROJECT_ID }, CLOSURE_PROJECT_ID);
    expect(mockGetProjectContext).not.toHaveBeenCalled();
    expect("projectRecord" in result).toBe(false);
  });

  it("should report an unfiled IEEE result and leave capacity and cells empty", async () => {
    mockGetProjectContext.mockResolvedValue({ ...ZR108_PC, ieee485Result: null });
    const { result, insert } = await runQuote(AI_DESIGN_INPUT, CLOSURE_PROJECT_ID);
    expect(result.projectRecord?.ieee485Result).toBe("not filed");
    expect(result.projectRecord?.h2VentResult).toBe("filed");
    expect(insert[BIND.minCapacityAh]).toBeNull();
    expect(insert[BIND.cellsPerString]).toBeNull();
  });
});
