/**
 * EBATT-710 Sprint 5, SPEC:566-576 cases 8-13: GET /api/v1/admin/interviews/bank with mocked auth
 * and tenant; the bank content is the real module. Mocks follow src/__tests__/api/admin-interview-cohorts-route.test.ts; the
 * tenant mock must export DEFAULT_TENANT_ID because route-context.ts imports it, and server-only is
 * stubbed because the operator view imports content/question-tags.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

vi.mock("server-only", () => ({}));

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/interviews/bank";
const DB = { prepare: vi.fn() };

const operatorContext = {
  authMethod: "session" as const,
  userId: "u-op-1",
  email: "op@example.com",
  tenantId: "ebatt",
  role: "admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: {
    org: null, membershipRole: null, projectAccess: null,
    canSeeCost: false, capabilities: [], isOperatorStaff: true,
  },
};

const nonOperatorContext = {
  ...operatorContext,
  actor: { ...operatorContext.actor, isOperatorStaff: false },
};

const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };

let GET: (request: NextRequest) => Promise<Response>;

const getRequest = (query: string): NextRequest => new NextRequest(`${URL_UNDER_TEST}?${query}`);

const signedIn = (context: Record<string, unknown>): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context, tenant: HOME_SITE });
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
}
interface SuccessBody {
  success: true;
  result: Record<string, unknown>;
  metadata: { standard: string };
}
interface BankQuestion {
  id: string;
  order: number;
  rev: number;
  text: string;
  core: boolean;
  tags?: readonly string[];
}
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;
const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const questionsOf = (body: SuccessBody): BankQuestion[] => body.result.questions as BankQuestion[];

const A4_CURRENT_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06", "A4.07",
  "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];
const A4_PINNED_IDS = ["A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06", "A4.07", "CC.01"];

beforeEach(async () => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  const route = await import("@/app/api/v1/admin/interviews/bank/route");
  GET = route.GET;
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("GET /api/v1/admin/interviews/bank (EBATT-710)", () => {
  it("8: the operator admin reads A4@2 with tags, goals and the set's content status", async () => {
    signedIn(operatorContext);
    const response = await GET(getRequest("guide=A4"));
    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.metadata.standard).toBe("EBATT-710");
    expect(body.result.version).toBe("A4@2");
    expect(body.result.currentVersion).toBe("A4@2");
    expect(body.result.view).toBe("operator");
    expect(body.result.contentStatus).toBe("draft");
    expect(body.result.goalHypotheses).toEqual(["H5", "H9"]);
    const questions = questionsOf(body);
    expect(questions.map((q) => q.id)).toEqual(A4_CURRENT_IDS);
    expect(questions.find((q) => q.id === "A4.08")?.tags).toEqual(["H15"]);
    expect(questions.find((q) => q.id === "A4.01")?.tags).toEqual([]);
  });

  it("9: a pinned version and the respondent view carry the same order without tags", async () => {
    signedIn(operatorContext);
    const pinned = await successBody(await GET(getRequest("guide=A4&version=A4@1")));
    expect(pinned.result.version).toBe("A4@1");
    expect(pinned.result.currentVersion).toBe("A4@2");
    expect(questionsOf(pinned).map((q) => q.id)).toEqual(A4_PINNED_IDS);

    const operator = await successBody(await GET(getRequest("guide=A4")));
    const respondent = await successBody(await GET(getRequest("guide=A4&view=respondent")));
    expect(respondent.result.view).toBe("respondent");
    expect(respondent.result).not.toHaveProperty("goalHypotheses");
    expect(respondent.result).not.toHaveProperty("currentVersion");
    const respondentQuestions = questionsOf(respondent);
    expect(respondentQuestions.map((q) => q.id)).toEqual(A4_CURRENT_IDS);
    expect(respondentQuestions.map((q) => q.text)).toEqual(questionsOf(operator).map((q) => q.text));
    for (const question of respondentQuestions) {
      expect(question).not.toHaveProperty("tags");
    }
  });

  it("10: rejects bad queries with validation errors and 404 bank_version_not_found", async () => {
    signedIn(operatorContext);
    const unknownGuide = await GET(getRequest("guide=A9"));
    expect(unknownGuide.status).toBe(400);
    expect((await errorBody(unknownGuide)).error.type).toBe("validation_error");

    const otherGuide = await GET(getRequest("guide=A4&version=A1@1"));
    expect(otherGuide.status).toBe(400);
    expect((await errorBody(otherGuide)).error.details).toEqual({ code: "version_guide_mismatch" });

    const futureVersion = await GET(getRequest("guide=A4&version=A4@3"));
    expect(futureVersion.status).toBe(404);
    expect((await errorBody(futureVersion)).error.details).toEqual({ code: "bank_version_not_found" });

    const registrationGuide = await GET(getRequest("guide=NS"));
    expect(registrationGuide.status).toBe(404);
    expect((await errorBody(registrationGuide)).error.details).toEqual({ code: "bank_version_not_found" });

    const unknownKey = await GET(getRequest("guide=A4&cachebust=1"));
    expect(unknownKey.status).toBe(400);
    expect((await errorBody(unknownKey)).error.type).toBe("validation_error");
  });

  it("11: refuses a signed-out caller before validation and an API key with session_required", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await GET(getRequest("guide=A4"));
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");

    const anonymousBadQuery = await GET(getRequest("guide=A9"));
    expect(anonymousBadQuery.status).toBe(401);

    signedIn({ ...operatorContext, authMethod: "api_key" });
    const apiKey = await GET(getRequest("guide=A4"));
    expect(apiKey.status).toBe(403);
    expect((await errorBody(apiKey)).error.details).toEqual({ code: "session_required" });
  });

  it("12: refuses an admin outside the operator organisation and a plain user", async () => {
    signedIn(nonOperatorContext);
    const outsider = await GET(getRequest("guide=A4"));
    expect(outsider.status).toBe(403);
    expect((await errorBody(outsider)).error.message).toBe(OPERATOR_ONLY_ERROR);

    signedIn({ ...operatorContext, role: "user" });
    const plainUser = await GET(getRequest("guide=A4"));
    expect(plainUser.status).toBe(403);
    expect((await errorBody(plainUser)).error.type).toBe("authorization_error");
  });

  it("13: returns 404 off the home site before authenticating", async () => {
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    const response = await GET(getRequest("guide=A4"));
    expect(response.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
  });
});
