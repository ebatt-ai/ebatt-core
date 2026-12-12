/**
 * EBATT-726 Sprint 4 (SPEC §4.5, decisions 5, 7 and 9; amendments A1, A3, A8; plan §18.6):
 * GET /api/v1/admin/interviews/export. `route-context.ts`, `review-route.ts`, `@/lib/api/response`,
 * `interviewExportCsv` and `csvAttachment` are NOT mocked, so the real env → home site → cookie
 * session chain, the real envelope, the real CSV headers and the real formula neutraliser are under
 * test. Only the guard's inputs, the tenant resolver, `getCohort` and `loadInterviewExport` are
 * mocked. The export module is mocked through an async factory that spreads `importOriginal()`, so
 * `EXPORT_COLUMNS`, `EXPORT_IDENTITY_COLUMNS`, `MODEL_SUMMARY_NOTE` and `interviewExportCsv` stay
 * the shipped ones.
 *
 * A8: `no-store` on both 200s and both 404s, `nosniff` on the CSV, the audit line is ids and a count
 * only (never an answer or an identity), and the catch line is `{ event, requestId, errorName }`
 * only — the throwing fixture's message holds an address and answer text that must not reach it.
 * No snapshot anywhere (A9). Fixtures are synthetic (`ra726-*`, `@e2e.invalid`).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import {
  EXPORT_COLUMNS, EXPORT_IDENTITY_COLUMNS, MODEL_SUMMARY_NOTE,
  type InterviewExportRecord,
} from "@/lib/interviews/export";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
  getCohort: vi.fn(),
  loadInterviewExport: vi.fn(),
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

// The real cohort types stay in place; only the read is the hoisted spy.
vi.mock("@/lib/interviews/cohort-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/interviews/cohort-queries")>()),
  getCohort: hoisted.getCohort,
}));

// Only the loader is mocked: the real EXPORT_COLUMNS, MODEL_SUMMARY_NOTE and interviewExportCsv stay.
vi.mock("@/lib/interviews/export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/interviews/export")>()),
  loadInterviewExport: hoisted.loadInterviewExport,
}));

import * as route from "@/app/api/v1/admin/interviews/export/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const EXPORT_URL = "https://ebatt.ai/api/v1/admin/interviews/export";
const DB = { prepare: vi.fn() };
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };

const operatorActor = {
  org: null, membershipRole: null, projectAccess: null,
  canSeeCost: false, capabilities: [], isOperatorStaff: true,
};

const superAdminOperator = {
  authMethod: "session" as const,
  userId: "u-ra726-super",
  email: "ra726-operator@ebatt.ai",
  tenantId: "ebatt",
  role: "super_admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: operatorActor,
};

const adminOperator = { ...superAdminOperator, role: "admin" as const };
const superAdminOutsideOperatorOrg = {
  ...superAdminOperator,
  actor: { ...operatorActor, isOperatorStaff: false },
};
const plainUser = {
  ...adminOperator,
  role: "user" as const,
  actor: { ...operatorActor, isOperatorStaff: false },
};

const COHORT = {
  id: "ra726-cohort", kind: "invited" as const, guideId: "A4" as const, name: "RA 726 cohort",
  aiEnabled: false, status: "open" as const, notes: null, createdBy: "u-ra726",
  createdAt: "2026-11-17 07:00:00", updatedAt: "2026-11-17 07:00:00",
};

const ROW: InterviewExportRecord = {
  cohortId: "ra726-cohort", respondentId: "ra726-respondent", respondentSource: "operator_entry",
  channelRole: "installer", sectorsJson: '["solar_hybrid"]', responseId: "ra726-response",
  responseKind: "interview", responseStatus: "complete", completionBasis: "operator_entry",
  guideId: "A4", setVersion: "A4@2", questionId: "A4.03", questionRev: 1,
  disposition: "answered", answerText: "=SUM(A1)", answerSource: "operator_entry",
  structuredJson: null, modelSummaryNotRespondentWords: "RA synthetic summary",
  modelSummaryModel: "ra726-synthetic", answerUpdatedAt: "2026-11-17 08:00:00",
};

const ROW_WITH_IDENTITY: InterviewExportRecord = {
  ...ROW,
  email: "ra726-respondent@e2e.invalid",
  personName: "RA 726 Respondent",
  organisationName: "RA 726 Synthetic Firm",
  roleTitle: "RA synthetic role",
  country: "NZ",
};

const rowsOutcome = (withIdentity = false) => ({
  kind: "rows" as const,
  columns: withIdentity ? [...EXPORT_COLUMNS, ...EXPORT_IDENTITY_COLUMNS] : [...EXPORT_COLUMNS],
  rows: [withIdentity ? ROW_WITH_IDENTITY : ROW],
});

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface ExportSuccessBody {
  success: true;
  result: {
    columns: string[]; rows: InterviewExportRecord[]; rowCount: number;
    includeIdentity: boolean; modelSummaryNote: string;
  };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<ExportSuccessBody> =>
  (await response.json()) as ExportSuccessBody;

const getRequest = (query = ""): NextRequest => new NextRequest(`${EXPORT_URL}${query}`);

let consoleError: MockInstance;
let consoleLog: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenantById.mockReset();
  hoisted.getCohort.mockReset();
  hoisted.loadInterviewExport.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.resolveTenantById.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: superAdminOperator, tenant: HOME_SITE,
  });
  hoisted.getCohort.mockResolvedValue(COHORT);
  hoisted.loadInterviewExport.mockResolvedValue(rowsOutcome());
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("GET /api/v1/admin/interviews/export (EBATT-726 Sprint 4)", () => {
  it("case 1: an anonymous, API-key, tenant-host or under-privileged caller is refused before any read", async () => {
    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await route.GET(getRequest("?cohortId=ra726-cohort"));
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: { ...superAdminOperator, authMethod: "api_key" }, tenant: HOME_SITE,
    });
    const apiKey = await route.GET(getRequest("?cohortId=ra726-cohort"));
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });

    hoisted.resolveTenant.mockResolvedValueOnce({ id: "kereru", domain: "kereru.example" });
    const offSite = await route.GET(getRequest("?cohortId=ra726-cohort"));
    expect(offSite.status).toBe(404);
    expect(offSite.headers.get("Cache-Control")).toContain("no-store");

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: adminOperator, tenant: HOME_SITE,
    });
    const asAdmin = await route.GET(getRequest("?cohortId=ra726-cohort"));
    expect(asAdmin.status).toBe(403);
    expect((await errorBody(asAdmin)).error.message).toBe(
      "This action requires super_admin role. Your current role is admin.",
    );

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: superAdminOutsideOperatorOrg, tenant: HOME_SITE,
    });
    const outsideOperatorOrg = await route.GET(getRequest("?cohortId=ra726-cohort"));
    expect(outsideOperatorOrg.status).toBe(403);
    expect((await errorBody(outsideOperatorOrg)).error.message).toBe(OPERATOR_ONLY_ERROR);

    hoisted.authenticateRequest.mockResolvedValueOnce({
      success: true, context: plainUser, tenant: HOME_SITE,
    });
    const asUser = await route.GET(getRequest("?cohortId=ra726-cohort"));
    expect(asUser.status).toBe(403);

    expect(hoisted.getCohort).not.toHaveBeenCalled();
    expect(hoisted.loadInterviewExport).not.toHaveBeenCalled();
  });

  it("case 2: four malformed queries are 400 invalid_query before the cohort or the loader is read", async () => {
    const urls = ["", "?cohortId=ra726-cohort&format=yaml", "?cohortId=ra726-cohort&includeIdentity=yes",
      "?cohortId=ra726-cohort&page=1"];

    for (const query of urls) {
      const response = await route.GET(getRequest(query));
      expect(response.status).toBe(400);
      expect((await errorBody(response)).error.details?.code).toBe("invalid_query");
      expect(response.headers.get("Cache-Control")).toContain("no-store");
    }

    expect(hoisted.getCohort).not.toHaveBeenCalled();
    expect(hoisted.loadInterviewExport).not.toHaveBeenCalled();
  });

  it("case 3: an unknown cohort is 404 cohort_not_found and the loader is not called", async () => {
    hoisted.getCohort.mockResolvedValueOnce(null);

    const response = await route.GET(getRequest("?cohortId=ra726-cohort"));

    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.details?.code).toBe("cohort_not_found");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(hoisted.loadInterviewExport).not.toHaveBeenCalled();
  });

  it("case 4: the A3 budgets are a 409 export_too_large carrying both limits and no audit line", async () => {
    hoisted.loadInterviewExport.mockResolvedValueOnce({ kind: "too_large", limit: 2000, charLimit: 4_000_000 });

    const response = await route.GET(getRequest("?cohortId=ra726-cohort"));

    expect(response.status).toBe(409);
    const body = await errorBody(response);
    expect(body.error.details?.code).toBe("export_too_large");
    expect(body.error.details?.limit).toBe(2000);
    expect(body.error.details?.charLimit).toBe(4_000_000);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 5: the CSV form is an attachment with no-store, nosniff and the neutralised answer", async () => {
    const response = await route.GET(getRequest("?cohortId=ra726-cohort&format=csv"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="interview-export.csv"');
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const text = await response.text();
    expect(text.split("\r\n")[0]).toBe(EXPORT_COLUMNS.join(","));
    expect(text.split("\r\n")[1]).toContain("'=SUM(A1)");
    expect(text.endsWith("\r\n")).toBe(true);
  });

  it("case 6: the JSON form is the envelope in both identity modes", async () => {
    const response = await route.GET(getRequest("?cohortId=ra726-cohort"));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.metadata.standard).toBe("EBATT-726");
    expect(body.result.rowCount).toBe(1);
    expect(body.result.columns).toEqual([...EXPORT_COLUMNS]);
    expect(body.result.includeIdentity).toBe(false);
    expect(body.result.modelSummaryNote).toBe(MODEL_SUMMARY_NOTE);
    expect(response.headers.get("Cache-Control")).toContain("no-store");

    hoisted.loadInterviewExport.mockResolvedValueOnce(rowsOutcome(true));
    const withIdentity = await route.GET(getRequest("?cohortId=ra726-cohort&includeIdentity=true"));
    const identityBody = await successBody(withIdentity);
    expect(identityBody.result.includeIdentity).toBe(true);
    expect(identityBody.result.columns.slice(-EXPORT_IDENTITY_COLUMNS.length))
      .toEqual([...EXPORT_IDENTITY_COLUMNS]);
    expect(hoisted.loadInterviewExport).toHaveBeenLastCalledWith(
      DB, { cohortId: "ra726-cohort", includeIdentity: true },
    );
  });

  it("case 7: both formats log one keys-only audit line with no answer and no identity", async () => {
    await route.GET(getRequest("?cohortId=ra726-cohort"));
    expect(consoleLog).toHaveBeenCalledTimes(1);
    const jsonLine = consoleLog.mock.calls[0][0] as string;
    const jsonParsed = JSON.parse(jsonLine) as Record<string, unknown>;
    expect(Object.keys(jsonParsed).sort()).toEqual([
      "cohortId", "event", "format", "includeIdentity", "operatorUserId", "requestId", "rowCount",
    ]);
    expect(jsonParsed.event).toBe("interview_export");
    expect(jsonParsed.operatorUserId).toBe(superAdminOperator.userId);
    expect(jsonParsed.rowCount).toBe(1);
    expect(jsonLine).not.toContain("SUM");
    expect(jsonLine).not.toContain("@");

    consoleLog.mockClear();
    await route.GET(getRequest("?cohortId=ra726-cohort&format=csv"));
    expect(consoleLog).toHaveBeenCalledTimes(1);
    const csvParsed = JSON.parse(consoleLog.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(csvParsed.format).toBe("csv");
    expect(csvParsed.rowCount).toBe(1);
  });

  it("case 8: a loader throw is 500 with one keys-only error line, never the message", async () => {
    hoisted.loadInterviewExport.mockRejectedValue(
      new Error("ra726 fixture a@e2e.invalid answer text"),
    );

    const response = await route.GET(getRequest("?cohortId=ra726-cohort"));

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("interview_export_error");
    expect(parsed.errorName).toBe("Error");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 9: the CSV form with includeIdentity carries the email column and the identity cells", async () => {
    hoisted.loadInterviewExport.mockResolvedValueOnce(rowsOutcome(true));

    const response = await route.GET(getRequest("?cohortId=ra726-cohort&format=csv&includeIdentity=true"));
    const text = await response.text();
    const [header, row] = text.split("\r\n");

    expect(response.status).toBe(200);
    expect(header.split(",")).toContain("email");
    expect(row.split(",")).toContain("ra726-respondent@e2e.invalid");
  });

  it("case 10 (LOW-1): the CSV audit line has the same seven keys and no identity", async () => {
    hoisted.loadInterviewExport.mockResolvedValueOnce({
      ...rowsOutcome(true),
      rows: [{ ...ROW_WITH_IDENTITY, email: "ra726-inv-1@e2e.invalid" }],
    });

    const response = await route.GET(getRequest("?cohortId=ra726-cohort&format=csv&includeIdentity=true"));
    expect(response.status).toBe(200);
    await response.text();

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const line = consoleLog.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      "cohortId", "event", "format", "includeIdentity", "operatorUserId", "requestId", "rowCount",
    ]);
    expect(parsed.event).toBe("interview_export");
    expect(parsed.format).toBe("csv");
    expect(parsed.includeIdentity).toBe(true);
    expect(parsed.rowCount).toBe(1);
    expect(line).not.toContain("@");
    expect(line).not.toContain("SUM");
    expect(line).not.toContain("RA synthetic summary");
  });
});
