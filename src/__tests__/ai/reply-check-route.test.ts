/**
 * EBATT-924 Sprint 3 — POST /api/v1/admin/ai/reply-check: auth, stored-turn path,
 * dry run and the response envelope.
 *
 * Only the three D1-facing collaborators are mocked (`authenticateRequest`, the
 * stored-turn loader and `getProjectContext`); `requirePlatformRole`, `checkReply`,
 * `projectScope` and the envelope run for real. The loader's real SQL is proven by
 * the §8.A probe (scripts/verify-assistant-reply-check.ts), not here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { projectScope } from "@/lib/data/project-scope";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  loadStoredTurnForCheck: vi.fn(),
  loadRecordForStoredTurn: vi.fn(),
  getProjectContext: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/ai/reply-check/turn", () => ({
  loadStoredTurnForCheck: hoisted.loadStoredTurnForCheck,
  loadRecordForStoredTurn: hoisted.loadRecordForStoredTurn,
}));

vi.mock("@/lib/project-context/queries", () => ({
  getProjectContext: hoisted.getProjectContext,
}));

import * as route from "@/app/api/v1/admin/ai/reply-check/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/ai/reply-check";
const DB = { prepare: vi.fn() };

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

const plainUser = {
  ...adminOperator,
  role: "user" as const,
  actor: { ...operatorActor, isOperatorStaff: false },
};

const nonOperatorAdmin = {
  ...adminOperator,
  actor: { ...operatorActor, isOperatorStaff: false },
};

const EXCLUDED_OUTPUT = {
  excluded: {
    totalCount: 1,
    byCause: { discharge_data_absent: 1 },
    sample: [{
      manufacturer: "EverExceed", modelName: "TS-LFP300AHA",
      cause: "discharge_data_absent", reason: "No published discharge rows at 2.8 V/cell.",
    }],
    modelNames: ["TS-LFP300AHA"],
  },
};

interface StoredTurn {
  messageId: string;
  threadId: string;
  turnIndex: number;
  text: string;
  toolResults: Array<{ toolName: string; input: unknown; output: unknown }>;
  modelId: string | null;
  projectContextId: string;
  userId: string;
  userText: string;
}

const storedTurn = (overrides: Partial<StoredTurn> = {}): StoredTurn => ({
  messageId: "msg-1",
  threadId: "thread-1",
  turnIndex: 0,
  text: "I recommend the TS-LFP300AHA.",
  toolResults: [{ toolName: "recommendBatteries", input: {}, output: EXCLUDED_OUTPUT }],
  modelId: "model-1",
  projectContextId: "project-1",
  userId: "u-target",
  userText: "",
  ...overrides,
});

interface ErrorBody {
  success: false;
  error: { type: string; message: string };
  metadata: { requestId: string };
  result?: unknown;
}

interface SuccessBody {
  success: true;
  result: {
    violations: Array<{ kind: string; match: string; sentence: string }>;
    modelId: string | null;
    recordAvailable: boolean;
  };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> =>
  (await response.json()) as SuccessBody;

const postRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const authenticate = (context: Record<string, unknown> = adminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context });
};

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.loadStoredTurnForCheck.mockReset();
  hoisted.loadRecordForStoredTurn.mockReset();
  hoisted.getProjectContext.mockReset();
  authenticate();
  hoisted.loadRecordForStoredTurn.mockResolvedValue(null);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("POST /api/v1/admin/ai/reply-check (EBATT-924 Sprint 3)", () => {
  it("flags a recommended excluded model on a stored turn", async () => {
    hoisted.loadStoredTurnForCheck.mockResolvedValue(storedTurn());
    const response = await route.POST(postRequest({ messageId: "msg-1" }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.success).toBe(true);
    expect(body.result.violations[0].kind).toBe("excluded_recommended");
    expect(body.result.violations[0].match).toBe("TS-LFP300AHA");
    expect(body.result.modelId).toBe("model-1");
    expect(body.result.recordAvailable).toBe(false);
    expect(body.metadata.standard).toBe("EBATT-924");
    expect(hoisted.loadStoredTurnForCheck).toHaveBeenCalledWith(DB, "msg-1");
  });

  it("returns no violation for a clean stored turn", async () => {
    hoisted.loadStoredTurnForCheck.mockResolvedValue(storedTurn({
      text: "No battery met the published-discharge requirement; see the excluded list.",
    }));
    const response = await route.POST(postRequest({ messageId: "msg-clean" }));

    expect(response.status).toBe(200);
    expect((await successBody(response)).result.violations).toEqual([]);
  });

  it("flags IEEE 485 on a stored lithium turn", async () => {
    hoisted.loadStoredTurnForCheck.mockResolvedValue(storedTurn({
      text: "## IEEE 485 (LFP-1) Sizing Result",
      toolResults: [{
        toolName: "recommendBatteries",
        input: {},
        output: { requiredCapacityAh: 227, lithiumSizing: { methodVersion: "LFP-1" } },
      }],
    }));
    const response = await route.POST(postRequest({ messageId: "msg-lith" }));

    expect(response.status).toBe(200);
    const { violations } = (await successBody(response)).result;
    expect(violations.some((v) => v.kind === "method_misnamed")).toBe(true);
  });

  it("refuses a non-operator admin, a plain user and an anonymous caller", async () => {
    authenticate(nonOperatorAdmin);
    const nonOperator = await route.POST(postRequest({ messageId: "msg-1" }));
    expect(nonOperator.status).toBe(403);
    const nonOperatorBody = await errorBody(nonOperator);
    expect(nonOperatorBody.error.type).toBe("authorization_error");
    expect(nonOperatorBody.error.message).toBe(OPERATOR_ONLY_ERROR);

    authenticate(plainUser);
    const belowFloor = await route.POST(postRequest({ messageId: "msg-1" }));
    expect(belowFloor.status).toBe(403);
    expect((await errorBody(belowFloor)).error.message).toContain("requires admin role");

    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const anonymous = await route.POST(postRequest({ messageId: "msg-1" }));
    expect(anonymous.status).toBe(401);
    expect((await errorBody(anonymous)).error.type).toBe("authentication_error");
    expect(hoisted.loadStoredTurnForCheck).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown, user-row or tool-row message id", async () => {
    hoisted.loadStoredTurnForCheck.mockResolvedValue(null);
    for (const messageId of ["msg-unknown", "msg-user", "msg-tool"]) {
      const response = await route.POST(postRequest({ messageId }));
      expect(response.status, messageId).toBe(404);
      const body = await errorBody(response);
      expect(body.error.type).toBe("validation_error");
      expect(body.error.message).toBe("Message not found");
      expect(body.result).toBeUndefined();
    }
  });

  it("still reports the text violation when the project record cannot be read", async () => {
    hoisted.loadStoredTurnForCheck.mockResolvedValue(storedTurn());
    hoisted.loadRecordForStoredTurn.mockResolvedValue(null);
    const response = await route.POST(postRequest({ messageId: "msg-1" }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.recordAvailable).toBe(false);
    expect(body.result.violations[0].kind).toBe("excluded_recommended");
  });

  it("runs a dry run below the required capacity without reading a stored turn", async () => {
    const response = await route.POST(postRequest({
      text: "I recommend the 200 Ah unit.",
      toolResults: [{
        toolName: "recommendBatteries",
        input: {},
        output: { requiredCapacityAh: 227, recommendations: [{ capacityAh: 200 }] },
      }],
    }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.result.violations[0].kind).toBe("below_requirement");
    expect(body.result.modelId).toBeNull();
    expect(body.result.recordAvailable).toBe(false);
    expect(hoisted.loadStoredTurnForCheck).not.toHaveBeenCalled();
  });

  it("404s a dry-run project outside the caller's scope and passes a scope, not a user id", async () => {
    hoisted.getProjectContext.mockResolvedValue(null);
    const response = await route.POST(postRequest({
      text: "I recommend the 200 Ah unit.",
      toolResults: [],
      projectId: "p-other",
    }));

    expect(response.status).toBe(404);
    expect((await errorBody(response)).error.message).toBe("Project not found");
    expect(hoisted.getProjectContext).toHaveBeenCalledWith(DB, "p-other", projectScope(adminOperator));
    expect(hoisted.loadStoredTurnForCheck).not.toHaveBeenCalled();
  });

  it("rejects a body that is neither shape without reading a turn", async () => {
    const response = await route.POST(postRequest({ nope: true }));

    expect(response.status).toBe(400);
    expect((await errorBody(response)).error.type).toBe("validation_error");
    expect(hoisted.loadStoredTurnForCheck).not.toHaveBeenCalled();
  });

  it("answers 503 when the CF context has no DB and 404 on GET", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: {} };
    const unavailable = await route.POST(postRequest({ messageId: "msg-1" }));
    expect(unavailable.status).toBe(503);
    expect((await errorBody(unavailable)).error.type).toBe("internal_error");

    const get = await route.GET();
    expect(get.status).toBe(404);
    expect((await errorBody(get)).error.type).toBe("validation_error");
  });
});
