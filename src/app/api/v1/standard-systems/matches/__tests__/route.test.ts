/**
 * EBATT-686 Sprint 3 — GET /api/v1/standard-systems/matches (spec §4.6, plan S3-4 cases 1–6).
 *
 * Mocks auth, getProjectContext and the match service; project-scope and response stay real.
 * The pipeline itself is covered by match-service-sqlite.test.ts and the §8.A probe.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetProject = vi.fn();
vi.mock("@/lib/project-context/queries", () => ({
  getProjectContext: (...args: unknown[]) => mockGetProject(...args),
}));

const mockRun = vi.fn();
vi.mock("@/lib/dc-systems/match-service", () => ({
  runStandardSystemMatch: (...args: unknown[]) => mockRun(...args),
}));

import { GET } from "../route";
import { projectScope } from "@/lib/data/project-scope";

const CF_KEY = Symbol.for("__cloudflare-context__");
const PROJECT_ID = "pc-686";
const URL_BASE = "https://ebatt.ai/api/v1/standard-systems/matches";

const BASE_CONTEXT = {
  authMethod: "session",
  userId: "u-1",
  email: "u-1@ex.com",
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
};

const RESULT = {
  projectId: PROJECT_ID,
  reason: "matched",
  requirement: {
    source: "dcsc",
    nominalBatteryVoltage: 96,
    optimumBatteryCapacityAh: 600,
    optimumChargerContinuousRatingA: 50,
    upperTolerance: 1.25,
  },
  market: "NZ",
  totalMatches: 0,
  matches: [],
  totalNoCommonBasis: 0,
  noCommonBasis: [],
};

function get(query = `?projectId=${PROJECT_ID}`): Promise<Response> {
  return GET(new NextRequest(`${URL_BASE}${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: { DB: {} } };
  mockAuth.mockResolvedValue({ success: true, context: BASE_CONTEXT });
  mockGetProject.mockResolvedValue({ id: PROJECT_ID });
  mockRun.mockResolvedValue(RESULT);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_KEY];
  vi.restoreAllMocks();
});

describe("EBATT-686 standard-system matches route", () => {
  it("1: should answer 401 without a session and never read the project", async () => {
    mockAuth.mockResolvedValueOnce({ success: false, error: "Authentication required", status: 401 });
    const res = await get();
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
    expect(mockGetProject).not.toHaveBeenCalled();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("2: should answer 400 when projectId is missing or longer than 128 characters", async () => {
    for (const query of ["", `?projectId=${"x".repeat(129)}`]) {
      const res = await get(query);
      expect(res.status).toBe(400);
      expect((await res.json()).error.type).toBe("validation_error");
    }
    expect(mockGetProject).not.toHaveBeenCalled();
  });

  it("3: should answer 404 when the scope cannot read the project", async () => {
    mockGetProject.mockResolvedValueOnce(null);
    const res = await get();
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Project not found");
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("4: should return the service result unchanged under standard EBATT-686", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.metadata.standard).toBe("EBATT-686");
    expect(body.result).toEqual(RESULT);
    expect(mockGetProject).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      projectScope(BASE_CONTEXT),
    );
    expect(mockRun).toHaveBeenCalledWith(expect.anything(), { id: PROJECT_ID });
  });

  it("5: should answer 500 and log one standard_system_match_error line when the service throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockRun.mockRejectedValueOnce(new Error("D1 down"));
    const res = await get();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.type).toBe("internal_error");
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(errorSpy.mock.calls[0][0] as string);
    expect(logged.event).toBe("standard_system_match_error");
    expect(logged.requestId).toBe(body.metadata.requestId);
  });

  it("6: should answer 503 without a DB binding and never authenticate", async () => {
    (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: {} };
    const res = await get();
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("13: should pass the IEEE 485 requirement's rating basis through unchanged (EBATT-729)", async () => {
    const withBasis = {
      ...RESULT,
      requirement: {
        source: "ieee485",
        nominalBatteryVoltage: 96,
        optimumBatteryCapacityAh: 600,
        optimumChargerContinuousRatingA: null,
        upperTolerance: 1.25,
        ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
        capacityComputedAtEndVoltage: false,
        anyPeriodAtEndVoltage: false,
      },
      totalMatches: 1,
      matches: [],
    };
    mockRun.mockResolvedValueOnce(withBasis);

    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.requirement).toEqual(withBasis.requirement);
    expect(body.result.totalMatches).toBe(withBasis.totalMatches);
    expect(body.result.matches).toEqual(withBasis.matches);
  });

  it("14: should pass a no-common-basis row through unchanged (EBATT-729 DV-3)", async () => {
    const row = {
      standardSystemId: 7291,
      version: 1,
      publisherOrgId: "org_kereru",
      publisherName: "Kereru Power",
      brandName: null,
      vendorDescription: "Kereru Power 96V 600Ah",
      batteryVoltage: 96,
      batteryCapacityAmpHours: 600,
      chargerAmps: 50,
      reviewStatus: "unreviewed",
      dataVintage: "2025",
      price: null,
      enclosureFit: null,
      differences: [],
      basisMatch: "not_stated",
      ratingBasis: null,
    };
    const listing = { ...RESULT, totalMatches: 0, totalNoCommonBasis: 1, noCommonBasis: [row] };
    mockRun.mockResolvedValueOnce(listing);

    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.totalMatches).toBe(0);
    expect(body.result.totalNoCommonBasis).toBe(1);
    expect(body.result.noCommonBasis).toEqual([row]);
  });
});
