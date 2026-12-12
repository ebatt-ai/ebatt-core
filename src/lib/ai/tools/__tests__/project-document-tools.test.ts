/**
 * Tests for project document AI tools — error detail surfacing (BUG-FIX-PDF-EXTRACTION Phase 1).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createProjectDocumentTools } from "../project-document-tools";
import type { AIEnv } from "../../provider";
import type { MergedExtractionResult, ProjectDocument } from "@/lib/project-documents/types";
// Deliberately NOT mocked: the loadSteps preview tests exercise the real
// load-bridge parser (pure, no env deps) — the integration is the point.
import type { ParseLoadResult } from "@/lib/project-documents/load-bridge";
import { failureSentence } from "@/lib/project-documents/extraction-failure";

vi.mock("@/lib/project-documents/queries", () => ({
  getUploadById: vi.fn(),
  listUserUploads: vi.fn(),
}));

vi.mock("@/lib/project-documents/extraction-schemas", () => ({
  identifyGaps: vi.fn(() => []),
}));

vi.mock("@/lib/project-documents/merge-engine", () => ({
  mergeExtractionResults: vi.fn(),
}));

vi.mock("@/lib/project-documents/gap-analyzer", () => ({
  analyzeGaps: vi.fn(() => ({
    criticalGaps: [],
    optionalGaps: [],
    completenessPercent: 100,
    canStartWorkflow: true,
  })),
}));

// EBATT-925 Sprint 4: the tool reads stored page text for evidence. Mock it
// hoisted so every existing case stays off D1; cases 8–10 override per test.
vi.mock("@/lib/project-documents/page-text/page-text-store", () => ({
  getPageTexts: vi.fn(),
}));

import { getUploadById } from "@/lib/project-documents/queries";
import { mergeExtractionResults } from "@/lib/project-documents/merge-engine";
import { getPageTexts } from "@/lib/project-documents/page-text/page-text-store";

const mockGetUploadById = vi.mocked(getUploadById);
const mockMergeExtractionResults = vi.mocked(mergeExtractionResults);
const mockGetPageTexts = vi.mocked(getPageTexts);

// Default: no stored pages, so existing cases get no evidence and no console noise.
beforeEach(() => {
  mockGetPageTexts.mockResolvedValue([]);
});

const mockEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: {} as AIEnv["DB"],
  AI_CACHE: {} as AIEnv["AI_CACHE"],
} as AIEnv;

const execOpts = {
  toolCallId: "call-1",
  messages: [] as never[],
  abortSignal: undefined as unknown as AbortSignal,
};

/** Cast execute result to plain record (not async iterable). */
async function execTool(
  tools: ReturnType<typeof createProjectDocumentTools>,
  params: {
    uploadId: string;
    existingContext?: {
      params: Record<string, unknown>;
      sourceMap?: Record<string, { value: unknown; source: string; uploadId: string }>;
      conflicts?: { field: string; sources: { value: unknown; source: string; uploadId: string }[] }[];
      projectTypes?: string[];
    };
  },
): Promise<Record<string, unknown>> {
  const result = await tools.interpretProjectDocument.execute!(params, execOpts);
  return result as Record<string, unknown>;
}

function makeDoc(overrides: Partial<ProjectDocument> = {}): ProjectDocument {
  return {
    id: "upload-123",
    userId: "user-1",
    workflowId: null,
    filename: "test.pdf",
    fileType: "pdf",
    r2Key: "uploads/test.pdf",
    fileSizeBytes: 1024,
    status: "review",
    projectType: "general",
    extractedParams: { voltage: 48 },
    extractionConfidence: 0.85,
    createdAt: 1710000000,
    updatedAt: 1710000000,
    ...overrides,
  };
}

describe("interpretProjectDocument — error status handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns error details with phase and message from extractedParams", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: {
          error: "Claude API timeout after 30s",
          phase: "classification",
        },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result.status).toBe("error");
    expect(result.failurePhase).toBe("classification");
    expect(result.failureMessage).toBe("The document type couldn't be identified");
    expect(result.filename).toBe("test.pdf");
    expect(result.uploadId).toBe("upload-123");
    expect(result.suggestions).toBeDefined();
    expect(Array.isArray(result.suggestions)).toBe(true);
    expect((result.suggestions as string[]).length).toBe(3);
  });

  it("returns extraction phase when extraction fails", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: {
          error: "Rate limit exceeded",
          phase: "extraction",
        },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result.failurePhase).toBe("extraction");
    expect(result.failureMessage).toBe("Parameters couldn't be extracted from this document");
  });

  it("handles null extractedParams on error status gracefully", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: null,
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result.status).toBe("error");
    expect(result.failurePhase).toBe("unknown");
    expect(result.failureMessage).toBe("The extraction failed for an unknown reason");
    expect(result.suggestions).toBeDefined();
  });

  it("handles extractedParams with missing error/phase fields", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: { unrelated: "data" },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result.status).toBe("error");
    expect(result.failurePhase).toBe("unknown");
    expect(result.failureMessage).toBe("The extraction failed for an unknown reason");
  });

  it("includes actionable suggestions in error response", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: { error: "timeout", phase: "classification" },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const suggestions = result.suggestions as string[];
    expect(suggestions).toContain("Use the retryDocumentExtraction tool to retry extraction without re-uploading");
    expect(suggestions).toContain("Enter parameters manually — I can help with a structured form");
    expect(suggestions).toContain("Start from a project template if you know the project type");
  });

  it("does not return stored provider text for the extraction phase", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: { error: "[B] invalid x-api-key", phase: "extraction" },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const serialised = JSON.stringify(result);
    expect(serialised).not.toMatch(/x-api-key/i);
    expect(serialised).not.toMatch(/\[B\]/);
    expect(result.failureMessage).toBe("Parameters couldn't be extracted from this document");
    expect(result.suggestions).toContain("Use the retryDocumentExtraction tool to retry extraction without re-uploading");
  });

  it("returns the engine's own content_prep message as the failure message", async () => {
    const message =
      "This PDF appears to be password-protected or encrypted. Please remove the password protection and re-upload the document.";
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: { error: message, phase: "content_prep" },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result.failurePhase).toBe("content_prep");
    expect(result.failureMessage).toBe(message);
  });

  it("does not return stored text for a routed datasheet error with no phase", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        status: "error",
        extractedParams: { error: "raw", _routedTo: "battery" },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result.failurePhase).toBe("unknown");
    expect(result.failureMessage).toBe("The extraction failed for an unknown reason");
    expect(JSON.stringify(result)).not.toContain("raw");
  });

  /** EBATT-777 (A1): runs the tool over one stored failed row. */
  async function interpretErrorRow(extractedParams: Record<string, unknown>): Promise<Record<string, unknown>> {
    mockGetUploadById.mockResolvedValue(makeDoc({ status: "error", extractedParams }));
    return execTool(createProjectDocumentTools(mockEnv, "user-1"), { uploadId: "upload-123" });
  }

  it("returns the stored code and its sentence, never the stored provider text (EBATT-777)", async () => {
    const result = await interpretErrorRow({ error: "[B] invalid x-api-key", phase: "extraction", code: "provider_auth" });

    expect(result.failureCode).toBe("provider_auth");
    expect(result.failureMessage).toBe(failureSentence("provider_auth"));
    expect(JSON.stringify(result)).not.toMatch(/x-api-key/i);
    expect(JSON.stringify(result)).not.toMatch(/\[B\]/);
  });

  it("treats a stored value that is not a code like a row without one (EBATT-777)", async () => {
    const result = await interpretErrorRow({ error: "raw", phase: "extraction", code: "not_a_code" });

    expect(result).not.toHaveProperty("failureCode");
    expect(result.failureMessage).toBe("Parameters couldn't be extracted from this document");
  });

  it("keeps the engine's content_prep message for a document_unreadable row (EBATT-777)", async () => {
    const message =
      "This PDF appears to be password-protected or encrypted. Please remove the password protection and re-upload the document.";
    const result = await interpretErrorRow({ error: message, phase: "content_prep", code: "document_unreadable" });

    expect(result.failureCode).toBe("document_unreadable");
    expect(result.failureMessage).toBe(message);
  });

  it("returns the code's sentence for a catch-path row with no phase (EBATT-777)", async () => {
    const result = await interpretErrorRow({ error: "x", code: "provider_unavailable" });

    expect(result.failurePhase).toBe("unknown");
    expect(result.failureCode).toBe("provider_unavailable");
    expect(result.failureMessage).toBe(failureSentence("provider_unavailable"));
  });
});

describe("interpretProjectDocument — loadSteps preview (EBATT-249 Sprint 3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("parses loadScheduleSummary with systemVoltage into ok steps", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        projectType: "substation",
        extractedParams: {
          loadScheduleSummary: "0-1min: 350A; 1-60min: 150A",
          systemVoltage: 110,
        },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps).toHaveLength(2);
    expect(loadSteps.steps[0]).toEqual({
      durationMinutes: 1,
      loadKw: 38.5,
      label: "0-1min",
      source: "extracted",
    });
    expect(loadSteps.steps[1].durationMinutes).toBe(59);
    expect(loadSteps.skippedCount).toBe(0);
  });

  it("flattens the T1 schedule into the three sequential steps Confirm writes", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        projectType: "substation",
        extractedParams: {
          loadScheduleSummary: "0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A",
          systemVoltage: 108,
        },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps.map((s) => s.label)).toEqual(["0-1min", "1-479min", "479-480min"]);
    expect(loadSteps.steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(loadSteps.steps[0].loadKw).toBeCloseTo(7.9002);
    expect(loadSteps.steps[1].loadKw).toBeCloseTo(2.5002);
    expect(loadSteps.steps[2].loadKw).toBeCloseTo(13.3002);
    for (const step of loadSteps.steps) expect(step).not.toHaveProperty("startMinute");
  });

  it("falls back to the raw parse for a leading-gap schedule", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        projectType: "substation",
        extractedParams: { loadScheduleSummary: "1-2min: 50A", systemVoltage: 108 },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps).toHaveLength(1);
    expect(loadSteps.steps[0].startMinute).toBe(1);
    expect(loadSteps.steps[0].loadKw).toBeCloseTo(5.4);
  });

  it("surfaces needsVoltage for amp-denominated loadSummary without systemVoltage", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        extractedParams: { loadSummary: "CB tripping, momentary, 200A, 0.1min" },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "needsVoltage" }>;
    expect(loadSteps.status).toBe("needsVoltage");
    expect(loadSteps.ampsOnlyCount).toBe(1);
  });

  it("omits the loadSteps key when no load string is present", async () => {
    mockGetUploadById.mockResolvedValue(makeDoc());

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result.loadSteps).toBeUndefined();
    expect("loadSteps" in result).toBe(false);
  });

  it("attaches loadSteps to the merged-branch result", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({ projectType: "substation", extractedParams: { voltage: 110 } }),
    );
    mockMergeExtractionResults.mockReturnValue({
      params: {
        loadScheduleSummary: "0-1min: 350A; 1-60min: 150A",
        systemVoltage: 110,
      },
      sourceMap: {},
      conflicts: [],
      gaps: [],
      projectTypes: ["substation"],
    } satisfies MergedExtractionResult);

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, {
      uploadId: "upload-123",
      existingContext: { params: { voltage: 24 } },
    });

    expect(result.merged).toBe(true);
    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps).toHaveLength(2);
  });

  it("surfaces skippedCount for duration-less entries (as-built skip rule)", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        extractedParams: {
          loadSummary: "Protection relays, continuous, 5A",
          systemVoltage: 110,
        },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps).toHaveLength(0);
    expect(loadSteps.skippedCount).toBe(1);
  });

  it("prefers loadScheduleSummary over loadSummary when both are present", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        extractedParams: {
          loadScheduleSummary: "0-1min: 350A",
          loadSummary: "Inverter, continuous, 4kW, 30min",
          systemVoltage: 110,
        },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps).toHaveLength(1);
    expect(loadSteps.steps[0].label).toBe("0-1min");
  });

  const T1_971 =
    "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479";
  const T1_971_WRAPPED =
    "0-1min: 2500W standing + 50A (10x5A) trip; 1-479min: 2500W standing; 479-480min: 2500W standing + 100A (10x10A) close";
  const LABELS_971 = ["Standing load + Breaker trip", "Standing load", "Standing load + Breaker close"];

  it("flattens a stored loadSummary into the three sequential steps (EBATT-971)", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        projectType: "substation",
        extractedParams: { loadSummary: T1_971, systemVoltage: 108 },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps.map((s) => s.label)).toEqual(LABELS_971);
    expect(loadSteps.steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(loadSteps.steps[0].loadKw).toBeCloseTo(7.9);
    expect(loadSteps.steps[1].loadKw).toBeCloseTo(2.5);
    expect(loadSteps.steps[2].loadKw).toBeCloseTo(13.3);
    expect(loadSteps.skippedCount).toBe(0);
    for (const step of loadSteps.steps) expect(step).not.toHaveProperty("startMinute");
  });

  it("reports skippedCount 0 when the summary wins over an unreadable schedule (EBATT-971 A4)", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({
        projectType: "substation",
        extractedParams: { loadSummary: T1_971, loadScheduleSummary: T1_971_WRAPPED, systemVoltage: 108 },
      }),
    );

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    const loadSteps = result.loadSteps as Extract<ParseLoadResult, { status: "ok" }>;
    expect(loadSteps.status).toBe("ok");
    expect(loadSteps.steps.map((s) => s.label)).toEqual(LABELS_971);
    expect(loadSteps.skippedCount).toBe(0);
  });
});

describe("interpretProjectDocument — page-text evidence (EBATT-925 Sprint 4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPageTexts.mockResolvedValue([]);
  });

  it("adds verified and not-found evidence entries from the stored pages", async () => {
    mockGetUploadById.mockResolvedValue(
      makeDoc({ extractedParams: { systemVoltage: 108, backupDuration: 8 } }),
    );
    mockGetPageTexts.mockResolvedValue([
      { page: 1, text: "Nominal system voltage: 108 VDC", hasTextLayer: true },
    ]);

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(mockGetPageTexts).toHaveBeenCalledWith(mockEnv.DB, "upload-123");
    const evidence = result.evidence as Record<string, Record<string, unknown>>;
    expect(evidence.systemVoltage).toMatchObject({
      status: "verified",
      page: 1,
      quote: "Nominal system voltage: 108 VDC",
    });
    expect(evidence.backupDuration).toEqual({ status: "not_found" });
    expect(result.params).toEqual({ systemVoltage: 108, backupDuration: 8 });
  });

  it("omits evidence and logs when the page-text read throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGetUploadById.mockResolvedValue(makeDoc({ extractedParams: { systemVoltage: 108 } }));
    mockGetPageTexts.mockRejectedValue(new Error("D1 unavailable"));

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, { uploadId: "upload-123" });

    expect(result).not.toHaveProperty("evidence");
    expect(result.params).toEqual({ systemVoltage: 108 });
    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("page_text_evidence_error");
    errorSpy.mockRestore();
  });

  it("does not attach evidence on the merged path and does not read pages", async () => {
    mockGetUploadById.mockResolvedValue(makeDoc({ extractedParams: { systemVoltage: 108 } }));
    mockMergeExtractionResults.mockReturnValue({
      params: { systemVoltage: 108 },
      sourceMap: {},
      conflicts: [],
      gaps: [],
      projectTypes: ["general"],
    } satisfies MergedExtractionResult);

    const tools = createProjectDocumentTools(mockEnv, "user-1");
    const result = await execTool(tools, {
      uploadId: "upload-123",
      existingContext: { params: { systemVoltage: 108 } },
    });

    expect(result.merged).toBe(true);
    expect(result).not.toHaveProperty("evidence");
    expect(mockGetPageTexts).not.toHaveBeenCalled();
  });
});
