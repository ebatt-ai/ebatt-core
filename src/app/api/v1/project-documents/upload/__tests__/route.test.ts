/**
 * Route-level tests for POST /api/v1/project-documents/upload — CSV load-list
 * branch (EBATT-264, Sprint 2). Verifies the deterministic CSV path returns a
 * strict proposedLoadPatch WITHOUT persisting (no createUploadRecord) or
 * invoking AI extraction, and that the existing non-CSV path is unaffected.
 *
 * EBATT-290 Sprint 3: also verifies the non-CSV path delegates background
 * extraction to the durable, dual-writing lib (runExtractionInBackground) exactly
 * once and returns immediately with status 'extracting' (non-blocking).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/project-documents/queries", () => ({
  createUploadRecord: vi.fn(),
  countRecentUploads: vi.fn(),
  updateUploadStatus: vi.fn(),
}));

vi.mock("@/lib/project-documents/extraction-engine", () => ({
  extractProjectParameters: vi.fn(),
  isExtractionError: vi.fn(() => false),
  isDatasheetRouting: vi.fn(() => false),
}));

vi.mock("@/lib/ai/tools/datasheet-tools", () => ({
  extractBatterySpecs: vi.fn(),
}));

// EBATT-290 Sprint 3: the upload route now delegates background extraction to the
// durable, dual-writing lib. Mock it so the route test never invokes the real
// lib. LOAD-BEARING: the factory MUST return a Promise — the route chains
// `.catch(...)` on the call result, so a `vi.fn()` returning `undefined` would
// throw "Cannot read properties of undefined (reading 'catch')" on every
// non-CSV (apiKey) test.
vi.mock("@/lib/doc-register/extraction-bg", () => ({
  runExtractionInBackground: vi.fn(() => Promise.resolve()),
}));

// EBATT-925 Sprint 3: the route calls the page-text intake after filing. Mock it
// so this suite never loads the store's dynamic `unpdf` import.
vi.mock("@/lib/project-documents/page-text/page-text-store", () => ({
  runPageTextIntake: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  createUploadRecord,
  countRecentUploads,
} from "@/lib/project-documents/queries";
import { extractProjectParameters } from "@/lib/project-documents/extraction-engine";
import { runExtractionInBackground } from "@/lib/doc-register/extraction-bg";
import { runPageTextIntake } from "@/lib/project-documents/page-text/page-text-store";

const mockAuth = vi.mocked(authenticateRequest);
const mockCreateUpload = vi.mocked(createUploadRecord);
const mockCountRecent = vi.mocked(countRecentUploads);
const mockExtract = vi.mocked(extractProjectParameters);
const mockRunExtraction = vi.mocked(runExtractionInBackground);
const mockIntake = vi.mocked(runPageTextIntake);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

// The route's in-memory rate limiter is a module-level Map keyed by userId and
// persists across tests; give each test a fresh userId so the 5/hour cap (which
// CSV uploads also consume) never bleeds between cases.
let userCounter = 0;

beforeEach(() => {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
  vi.clearAllMocks();
  userCounter += 1;
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: `user-${userCounter}`,
      email: "test@example.com",
      tenantId: "ebatt",
      rateLimitTier: "free",
      role: "user",
    },
  } as any);
  mockCountRecent.mockResolvedValue(0);
  mockCreateUpload.mockResolvedValue("upload-1");
  // Re-arm after clearAllMocks so the lib mock keeps returning a Promise (the
  // route chains `.catch(...)` on it). See the vi.mock factory comment above.
  mockRunExtraction.mockResolvedValue(undefined);
});

afterEach(() => {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const URL = "https://ebatt.ai/api/v1/project-documents/upload";

function uploadRequest(
  file: File,
  fields: Record<string, string> = {},
): NextRequest {
  const fd = new FormData();
  fd.append("file", file);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return new NextRequest(URL, { method: "POST", body: fd });
}

function csvFile(text: string): File {
  return new File([text], "loads.csv", { type: "text/csv" });
}

describe("POST /api/v1/project-documents/upload — CSV branch (EBATT-264)", () => {
  let POST: typeof import("../route").POST;

  beforeEach(async () => {
    POST = (await import("../route")).POST;
  });

  it("parses a kW CSV → 200 loadStatus 'ok' with strict steps, no persistence/AI", async () => {
    const csv =
      "name,type,rating,duration\nInverter,continuous,4kW,30\nLighting,continuous,500W,60";
    const res = await POST(uploadRequest(csvFile(csv)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.status).toBe("parsed");
    expect(body.result.loadStatus).toBe("ok");
    expect(body.result.proposedLoadPatch.loadProfile.presetId).toBeNull();

    const steps = body.result.proposedLoadPatch.loadProfile.steps;
    expect(steps.length).toBeGreaterThanOrEqual(2);
    // Strict patch boundary: every step is exactly {durationMinutes, loadKw, label}.
    for (const step of steps) {
      expect(Object.keys(step).sort()).toEqual([
        "durationMinutes",
        "label",
        "loadKw",
      ]);
      expect(step).not.toHaveProperty("source");
    }

    // CSV short-circuits before persistence and AI extraction.
    expect(mockCreateUpload).not.toHaveBeenCalled();
    expect(mockExtract).not.toHaveBeenCalled();
  });

  it("amp-only CSV without system_voltage_v → 200 loadStatus 'needsVoltage'", async () => {
    const csv = "name,type,rating,duration\nPump,continuous,10A,30";
    const res = await POST(uploadRequest(csvFile(csv)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.loadStatus).toBe("needsVoltage");
    expect(body.result.ampsOnlyCount).toBeGreaterThan(0);
  });

  it("amp-only CSV WITH system_voltage_v converts → 200 loadStatus 'ok'", async () => {
    const csv = "name,type,rating,duration\nPump,continuous,10A,30";
    const res = await POST(uploadRequest(csvFile(csv), { system_voltage_v: "48" }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.loadStatus).toBe("ok");
    const steps = body.result.proposedLoadPatch.loadProfile.steps;
    // 10A * 48V / 1000 = 0.48kW
    expect(steps[0].loadKw).toBeCloseTo(0.48, 5);
  });

  it("header-only CSV → 200 loadStatus 'empty', no proposedLoadPatch", async () => {
    const res = await POST(uploadRequest(csvFile("name,type,rating,duration")));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.loadStatus).toBe("empty");
    expect(body.result.proposedLoadPatch).toBeUndefined();
  });

  it("CSV over the 2MB cap → 400 validation_error", async () => {
    const big = "name,type,rating,duration\n" + "x".repeat(2 * 1024 * 1024 + 1);
    const res = await POST(uploadRequest(csvFile(big)));
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
    expect(mockCreateUpload).not.toHaveBeenCalled();
  });

  it("regression: a non-CSV (PDF) upload still creates a record (existing path)", async () => {
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "doc.pdf", {
      type: "application/pdf",
    });
    const res = await POST(uploadRequest(pdf));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.uploadId).toBe("upload-1");
    expect(mockCreateUpload).toHaveBeenCalledTimes(1);
  });

  it("EBATT-290: non-CSV (PDF) with apiKey invokes the durable extraction lib once (non-blocking), status 'extracting'", async () => {
    // Force the apiKey branch deterministically (scoped to this test).
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");

    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "doc.pdf", {
      type: "application/pdf",
    });
    const res = await POST(uploadRequest(pdf));
    const body = await res.json();

    // Route returns immediately (does not await the background task).
    expect(res.status).toBe(200);
    expect(body.result.status).toBe("extracting");

    // Single source of truth: exactly one delegation to the ported lib, with the
    // object-param shape carrying the upload identity.
    expect(mockRunExtraction).toHaveBeenCalledTimes(1);
    expect(mockRunExtraction).toHaveBeenCalledWith(
      expect.objectContaining({
        uploadId: "upload-1",
        fileType: "pdf",
        filename: "doc.pdf",
      }),
    );
  });

  it("EBATT-925: a PDF upload calls runPageTextIntake once with the upload identity", async () => {
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "doc.pdf", {
      type: "application/pdf",
    });
    const res = await POST(uploadRequest(pdf));

    expect(res.status).toBe(200);
    expect(mockIntake).toHaveBeenCalledTimes(1);
    expect(mockIntake).toHaveBeenCalledWith(
      mockDb,
      "upload-1",
      "ebatt",
      expect.any(ArrayBuffer),
      "pdf",
    );
  });

  it("EBATT-925: a CSV upload does not call runPageTextIntake", async () => {
    const res = await POST(uploadRequest(csvFile("name,type,rating,duration")));

    expect(res.status).toBe(200);
    expect(mockIntake).not.toHaveBeenCalled();
  });
});
