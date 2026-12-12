/**
 * EBATT-936 Sprint 1 (SPEC §5 case 9): POST /api/v1/admin/ai/tool-dry-run executes the
 * model-free recommendation tool under the operator guard and writes nothing.
 *
 * Only `authenticateRequest` and `getProjectContext` are mocked; `requirePlatformRole`,
 * `projectScope` and the response envelope run for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(() => ({
    requiredCellCapacity: 100, cellsInSeries: 54, stringCapacity: 100, energyCapacity: 1,
    temperatureFactor: 1, agingFactor: 1.25, designMargin: 1.15, peakCurrent: 1, avgCurrent: 1,
    totalDurationHours: 8, warnings: [], complianceNotes: [], lithiumSizing: null,
  })),
}));

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  getProjectContext: vi.fn(),
  patchProjectContext: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));
vi.mock("@/lib/project-context/queries", () => ({
  getProjectContext: hoisted.getProjectContext,
  // EBATT-979 T-979-10: the design factory transitively imports the project-write tools module,
  // which names this export. It is never called by the dry-run route.
  patchProjectContext: hoisted.patchProjectContext,
}));

import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import * as route from "@/app/api/v1/admin/ai/tool-dry-run/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/ai/tool-dry-run";
// The project-lane record load runs the documented-loads query; an empty result is enough here.
// EBATT-981: getUploadById reads one project_document_uploads row through .first.
const UPLOAD_ROW = {
  id: "up-981",
  user_id: "u-op-1",
  workflow_id: null,
  filename: "loads.pdf",
  file_type: "docx",
  r2_key: "ra981/loads.docx",
  file_size_bytes: 1,
  status: "review",
  project_type: "substation",
  extracted_params: JSON.stringify({
    systemVoltage: 110,
    backupDuration: 8,
    complianceStandards: ["IEEE 485"],
    loadSummary: "Standing load, continuous, 2500W, 8h",
  }),
  extraction_confidence: 0.9,
  created_at: 0,
  updated_at: 0,
  project_id: null,
};
const DB = {
  prepare: vi.fn(() => ({
    bind: vi.fn(() => ({
      all: vi.fn(async () => ({ results: [] })),
      first: vi.fn(async () => UPLOAD_ROW),
    })),
  })),
};

const operatorActor = {
  org: null, membershipRole: null, projectAccess: null,
  canSeeCost: false, capabilities: [], isOperatorStaff: true,
};

const adminOperator = {
  authMethod: "session" as const,
  userId: "u-op-1",
  email: "op@example.com",
  tenantId: "ebatt",
  role: "admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: operatorActor,
};

const incompleteProject = {
  id: "p-936",
  stage: 9,
  name: "t",
  application: null,
  loadProfile: { presetId: null, steps: [] },
  standards: [],
  systemVoltageV: 110,
  chemistryPreference: "VRLA",
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: {
    needsInput?: boolean;
    missing?: string[];
    source?: string;
    recommendations?: unknown[];
    context?: string;
    actions?: Array<{ id: string; label: string; message?: string }>;
    loadSource?: string;
    dutyCycle?: Array<{ startTime: number; endTime: number; currentA: number }>;
    merged?: boolean;
    mergedParams?: Record<string, unknown>;
    conflicts?: Array<{
      field: string;
      sources: Array<{ value: unknown; source: string; uploadId: string }>;
    }>;
    // EBATT-979: the applyExtractedLoads proposal.
    proposedPatch?: {
      loadProfile?: {
        presetId: string | null;
        steps: Array<{ durationMinutes: number; loadKw: number; label: string }>;
      };
    };
  };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> =>
  (await response.json()) as SuccessBody;

const postRequest = (body: unknown): NextRequest =>
  new NextRequest(URL_UNDER_TEST, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

const authenticate = (context: Record<string, unknown> = adminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context });
};

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.getProjectContext.mockReset();
  hoisted.patchProjectContext.mockReset();
  hoisted.getProjectContext.mockResolvedValue(incompleteProject);
  authenticate();
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("POST /api/v1/admin/ai/tool-dry-run (EBATT-936)", () => {
  it("returns the tool refusal to an operator-staff admin", async () => {
    const response = await route.POST(postRequest({
      tool: "recommendProjectBatteries",
      projectId: "p-936",
      input: { requirements: {} },
    }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.metadata.standard).toBe("EBATT-936");
    expect(body.result.needsInput).toBe(true);
    expect(body.result.source).toBe("sizing");
    expect(body.result.missing).toEqual(expect.arrayContaining(["loads", "autonomyMinutes"]));
    expect(body.result).not.toHaveProperty("recommendations");
  });

  it("refuses an admin outside the operator organisation with 403", async () => {
    authenticate({ ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } });
    const response = await route.POST(postRequest({ tool: "recommendProjectBatteries" }));

    expect(response.status).toBe(403);
    const body = await errorBody(response);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
  });

  it("answers 401 without authentication", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const response = await route.POST(postRequest({ tool: "recommendProjectBatteries" }));

    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.type).toBe("authentication_error");
  });

  it("executes suggestNextActions and returns the sanitised label", async () => {
    const response = await route.POST(postRequest({
      tool: "suggestNextActions",
      input: {
        context: "analyzeProjectSpec extracted the design values",
        actions: [{
          id: "go",
          label: "Run analyzeProjectSpec with these extracted params",
          message: "Run analyzeProjectSpec with these extracted params",
        }],
      },
    }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.context).toBe("the project specification analysis extracted the design values");
    expect(body.result.actions?.[0]?.label).toBe("Analyse the project specification with these values");
    expect(body.result.actions?.[0]?.message).toBe("Analyse the project specification with these values");
  });

  it("rejects an unknown tool with 422", async () => {
    const response = await route.POST(postRequest({ tool: "analyzeProjectSpec" }));

    expect(response.status).toBe(422);
    expect((await errorBody(response)).error.type).toBe("validation_error");
  });

  it("executes applyExtractedLoads model-free and returns the flattened steps (T-979-9)", async () => {
    const T1_SUMMARY =
      "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479";
    const summaryResponse = await route.POST(postRequest({
      tool: "applyExtractedLoads",
      input: { scheduleText: T1_SUMMARY, systemVoltageV: 108 },
    }));

    expect(summaryResponse.status).toBe(200);
    const summaryBody = await successBody(summaryResponse);
    const summarySteps = summaryBody.result.proposedPatch?.loadProfile?.steps ?? [];
    expect(summarySteps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    [7.9, 2.5, 13.3].forEach((want, i) => {
      expect(Math.abs(summarySteps[i].loadKw - want)).toBeLessThan(1e-6);
    });

    // A different schedule returns different rows (the property #3343 names).
    const contrastResponse = await route.POST(postRequest({
      tool: "applyExtractedLoads",
      input: { scheduleText: "0-60min: 20A; 60-120min: 10A", systemVoltageV: 110 },
    }));
    expect(contrastResponse.status).toBe(200);
    const contrastBody = await successBody(contrastResponse);
    const contrastSteps = contrastBody.result.proposedPatch?.loadProfile?.steps ?? [];
    expect(contrastSteps.map((s) => s.label)).toEqual(["0-60min", "60-120min"]);
    expect(JSON.stringify(contrastSteps)).not.toBe(JSON.stringify(summarySteps));
  });

  it("answers 200 with the plain refusal when applyExtractedLoads cannot build a profile (T-979-9)", async () => {
    const response = await route.POST(postRequest({
      tool: "applyExtractedLoads",
      input: { scheduleText: "Comms, dc, 5kW, 60; broken", systemVoltageV: 480 },
    }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.proposedPatch).toBeUndefined();
    expect(String((body.result as Record<string, unknown>).summary)).toContain("Nothing is proposed.");
  });

  it("executes calculateIEEE485 from a scalar input (EBATT-962 allowlist)", async () => {
    const response = await route.POST(postRequest({
      tool: "calculateIEEE485",
      input: { totalLoadWatts: 2500, autonomyMinutes: 480, systemVoltage: 108, batteryType: "VRLA" },
    }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.loadSource).toBe("scalar");
    expect(body.result.dutyCycle?.length).toBeGreaterThan(0);
  });

  it("sizes a project request from its saved three-step profile (EBATT-962)", async () => {
    hoisted.getProjectContext.mockResolvedValue({
      ...incompleteProject,
      systemVoltageV: 108,
      chemistryPreference: "VRLA",
      backupTimeMinutes: 480,
      temperatureRangeC: { min: 15, max: 30 },
      loadProfile: { presetId: null, steps: [
        { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
        { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
        { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
      ] },
    });
    const response = await route.POST(postRequest({ tool: "calculateIEEE485", projectId: "p-962" }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.loadSource).toBe("profile");
    expect(body.result.dutyCycle?.length).toBe(3);
  });

  it("answers 404 when the project is outside the operator's scope", async () => {
    hoisted.getProjectContext.mockResolvedValue(null);
    const response = await route.POST(postRequest({
      tool: "recommendProjectBatteries",
      projectId: "other-project",
      input: { requirements: {} },
    }));

    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.message).toBe("Project not found");
  });

  it("executes interpretProjectDocument and attributes the previous value (EBATT-981)", async () => {
    const response = await route.POST(postRequest({
      tool: "interpretProjectDocument",
      input: {
        uploadId: "up-981",
        existingContext: { params: { systemVoltage: 108 } },
      },
    }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.merged).toBe(true);
    expect(body.result.conflicts?.[0]?.field).toBe("systemVoltage");
    expect(body.result.conflicts?.[0]?.sources[0]).toEqual({
      value: 108,
      source: "previous extraction",
      uploadId: "previous",
    });
  });

  it("answers 404 to GET", async () => {
    const response = await route.GET();
    expect(response.status).toBe(404);
  });

  it("answers 503 when the CF context has no DB", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: {} };
    const response = await route.POST(postRequest({ tool: "recommendProjectBatteries" }));

    expect(response.status).toBe(503);
    expect((await errorBody(response)).error.type).toBe("internal_error");
  });
});
