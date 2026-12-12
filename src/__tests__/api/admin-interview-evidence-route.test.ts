/**
 * EBATT-721 Sprint 5 cases 12-15 and A8 (SPEC §4.11, §5 S5; plan §S5-7):
 * GET /api/v1/admin/interviews/evidence. `route-context.ts`, `review-route.ts` and
 * `@/lib/api/response` are NOT mocked, so the real env → home site → cookie session chain, the real
 * envelope and the real `Cache-Control` header are under test; the guard's inputs, the tenant
 * resolver and `loadEvidenceBoard` are mocked. The library is mocked through an async factory that
 * spreads `importOriginal()`, so `OD35_NOTE` and the types stay the shipped ones.
 *
 * A8: `no-store` on the 200 and the 404, the catch line is `{ event, requestId, errorName }` only
 * (the throwing fixture's message holds an address and answer text that must not reach it), and a
 * read logs nothing on success. Fixtures are synthetic (`ra721-*`, A1).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { EvidenceBoard } from "@/lib/interviews/evidence-tally";
import { OD35_NOTE } from "@/lib/interviews/evidence-tally";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  loadEvidenceBoard: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

vi.mock("server-only", () => ({}));

// The real OD35_NOTE and types stay in place; only the loader is the hoisted spy.
vi.mock("@/lib/interviews/evidence-tally", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/interviews/evidence-tally")>()),
  loadEvidenceBoard: hoisted.loadEvidenceBoard,
}));

import * as route from "@/app/api/v1/admin/interviews/evidence/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const EVIDENCE_URL = "https://ebatt.ai/api/v1/admin/interviews/evidence";
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };

const operatorActor = {
  org: null, membershipRole: null, projectAccess: null,
  canSeeCost: false, capabilities: [], isOperatorStaff: true,
};

const superAdminOperator = {
  authMethod: "session" as const,
  userId: "u-ra721-super",
  email: "ra721-operator@ebatt.ai",
  tenantId: "ebatt",
  role: "super_admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: operatorActor,
};

const adminOperator = { ...superAdminOperator, role: "admin" as const };
const plainAdmin = { ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } };
const plainUser = {
  ...adminOperator,
  role: "user" as const,
  actor: { ...operatorActor, isOperatorStaff: false },
};

const BOARD: EvidenceBoard = {
  hypotheses: [{
    hypothesisId: "H5",
    supports: { responses: 1, organisations: ["RA 721 Synthetic Firm"] },
    contradicts: { responses: 0, organisations: [] },
    noEvidence: { responses: 0, organisations: [] },
  }],
  od35: {
    counted: 1, inProduct: 1, operatorEntry: 0, target: 2, guides: ["A3", "A4"],
    responseIds: ["iex-ra721-4"], distinctRespondents: 1, note: OD35_NOTE,
  },
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: EvidenceBoard;
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

const getRequest = (): NextRequest => new NextRequest(EVIDENCE_URL);

let consoleError: MockInstance;
let consoleLog: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenantById.mockReset();
  hoisted.loadEvidenceBoard.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: adminOperator, tenant: HOME_SITE,
  });
  hoisted.loadEvidenceBoard.mockResolvedValue(BOARD);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("GET /api/v1/admin/interviews/evidence (EBATT-721 Sprint 5)", () => {
  it("case 12: an anonymous, API-key or tenant-host caller is refused before the board is read", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await route.GET(getRequest());
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: { ...adminOperator, authMethod: "api_key" }, tenant: HOME_SITE,
    });
    const apiKey = await route.GET(getRequest());
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    hoisted.resolveTenant.mockResolvedValueOnce({ id: "kereru", domain: "kereru.example" });
    const offSite = await route.GET(getRequest());
    expect(offSite.status).toBe(404);
    expect(offSite.headers.get("Cache-Control")).toContain("no-store");
    expect(hoisted.authenticateRequest).toHaveBeenCalledTimes(2);

    expect(hoisted.loadEvidenceBoard).not.toHaveBeenCalled();
  });

  it("case 13: a user role and a non-operator admin are refused; an operator admin reads the board", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainUser, tenant: HOME_SITE,
    });
    const asUser = await route.GET(getRequest());
    expect(asUser.status).toBe(403);
    expect((await errorBody(asUser)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainAdmin, tenant: HOME_SITE,
    });
    const asPlainAdmin = await route.GET(getRequest());
    expect(asPlainAdmin.status).toBe(403);
    expect((await errorBody(asPlainAdmin)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.loadEvidenceBoard).not.toHaveBeenCalled();

    const response = await route.GET(getRequest());

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result).toEqual(BOARD);
    expect(body.metadata.standard).toBe("EBATT-721");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(hoisted.loadEvidenceBoard).toHaveBeenCalledTimes(1);
    expect(hoisted.loadEvidenceBoard).toHaveBeenCalledWith(DB);
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 14 and A8: a library throw is 500 with one keys-only error line, never the message", async () => {
    hoisted.loadEvidenceBoard.mockRejectedValue(
      new Error("ra721 fixture a@e2e.invalid answer text"),
    );

    const response = await route.GET(getRequest());

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("interview_evidence_error");
    expect(parsed.errorName).toBe("Error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 15: the standard, A3's note and an ids-and-counts body with no key or answer text", async () => {
    const response = await route.GET(getRequest());
    const body = await successBody(response);

    expect(body.metadata.standard).toBe("EBATT-721");
    expect(body.result.od35.note).toBe(OD35_NOTE);
    const serialised = JSON.stringify(body);
    expect(serialised).not.toContain("r2Key");
    expect(serialised).not.toContain("answer text");
  });
});
