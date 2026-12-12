/**
 * EBATT-965 Sprint 3: GET/PUT /api/v1/batteries/[id]/current-map (SPEC §4.5, cases 8–13).
 *
 * `authenticateRequest`, `getBatteryById`, the reader and the writer are mocked at the boundary;
 * the real `requestTenant`, `requirePlatformRole`, response envelope, `CurrentMapWriteError` class
 * and `validateCurrentMapWrite` run, so the route's guards, mapping and validator are under test.
 * The writer module is spread from the real one so the route's `instanceof` mapping sees the
 * shipped class (R15).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  getBatteryById: vi.fn(),
  getBatteryCurrentMap: vi.fn(),
  writeCurrentMap: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth-middleware")>()),
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/batteries/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batteries/queries")>()),
  getBatteryById: mocks.getBatteryById,
}));
vi.mock("@/lib/batteries/current-map-read", () => ({ getBatteryCurrentMap: mocks.getBatteryCurrentMap }));
vi.mock("@/lib/batteries/current-map-writer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batteries/current-map-writer")>()),
  writeCurrentMap: mocks.writeCurrentMap,
}));

import { GET, PUT } from "@/app/api/v1/batteries/[id]/current-map/route";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { CurrentMapWriteError } from "@/lib/batteries/current-map-writer";
import {
  validateCurrentMapWrite,
  type CurrentMapCell,
  type CurrentMapWrite,
} from "@/lib/batteries/current-map-schemas";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const FAKE_DB = { prepare: vi.fn() } as unknown;
const URL = (id: string): string => `https://ebatt.ai/api/v1/batteries/${id}/current-map`;

const TENANT = {
  id: "ebatt", name: "eBatt", domain: "ebatt.ai", displayName: "eBatt",
  fromEmail: "no-reply@ebatt.ai", replyToEmail: "reply@ebatt.ai",
  corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai",
  stripeProductPrefix: "ebatt", sourceSite: "ebatt",
};

const OPERATOR = {
  authMethod: "session", userId: "u-op-965", email: "op965@e2e.invalid", tenantId: "ebatt",
  role: "admin", rateLimitTier: "enterprise", actor: { isOperatorStaff: true },
};
const NON_OPERATOR = { ...OPERATOR, actor: { isOperatorStaff: false } };
const API_KEY_OPERATOR = { ...OPERATOR, authMethod: "api_key" };

const CELLS: CurrentMapCell[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 60, short_time_a: 150, short_time_seconds: 10 },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
  { temperature_c: 25, state_of_charge_pct: 20, continuous_a: 80, short_time_a: 200, short_time_seconds: 10 },
  { temperature_c: 25, state_of_charge_pct: 80, continuous_a: 120, short_time_a: null, short_time_seconds: null },
];

interface Body {
  success: boolean;
  result?: { battery_id?: number; canEdit?: boolean; cells?: CurrentMapCell[] };
  error?: { type: string; message: string };
  metadata?: { standard?: string };
}

const json = async (response: Response): Promise<Body> => (await response.json()) as Body;

const authSuccess = (context: Record<string, unknown>): Record<string, unknown> => ({
  success: true, context, tenant: TENANT,
});

const get = (id = "42"): NextRequest => new NextRequest(URL(id));

const put = (body: unknown, headers: Record<string, string> = {}, id = "42"): NextRequest =>
  new NextRequest(URL(id), {
    method: "PUT",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const call = (handler: typeof GET, request: NextRequest, id = "42"): Promise<Response> =>
  handler(request, { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: { DB: FAKE_DB } };
  mocks.authenticateRequest.mockResolvedValue(authSuccess(OPERATOR));
  mocks.getBatteryById.mockResolvedValue({ battery: {}, discharge_rates: {} });
  mocks.getBatteryCurrentMap.mockResolvedValue(CELLS);
  mocks.writeCurrentMap.mockImplementation(async (_db: unknown, write: CurrentMapWrite) => {
    validateCurrentMapWrite(write);
    return { cells: write.cells.length };
  });
});

afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("GET /api/v1/batteries/[id]/current-map", () => {
  it("case 8: an operator session reads the cells with canEdit true", async () => {
    const response = await call(GET, get());

    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.result?.battery_id).toBe(42);
    expect(body.result?.canEdit).toBe(true);
    expect(body.result?.cells).toEqual(CELLS);
    expect(body.metadata?.standard).toBe("EBATT-965");
    expect(mocks.getBatteryById).toHaveBeenCalledWith(
      FAKE_DB, { tenantId: "ebatt", scope: "tenant_plus_global" }, 42,
    );
    expect(mocks.getBatteryCurrentMap).toHaveBeenCalledWith(FAKE_DB, 42);
  });

  it("case 8: a signed-in non-operator reads with canEdit false", async () => {
    mocks.authenticateRequest.mockResolvedValue(authSuccess(NON_OPERATOR));

    const response = await call(GET, get());

    expect(response.status).toBe(200);
    expect((await json(response)).result?.canEdit).toBe(false);
  });

  it("case 8: an API-key operator reads with canEdit false (session-only half)", async () => {
    mocks.authenticateRequest.mockResolvedValue(authSuccess(API_KEY_OPERATOR));

    const response = await call(GET, get());

    expect(response.status).toBe(200);
    expect((await json(response)).result?.canEdit).toBe(false);
  });

  it("case 8: an empty reader result is an empty map", async () => {
    mocks.getBatteryCurrentMap.mockResolvedValueOnce([]);

    const response = await call(GET, get());

    expect(response.status).toBe(200);
    expect((await json(response)).result?.cells).toEqual([]);
  });

  it("case 9: an invisible battery is 404 and the reader is never called", async () => {
    mocks.getBatteryById.mockResolvedValueOnce(null);

    const response = await call(GET, get());

    expect(response.status).toBe(404);
    expect((await json(response)).error?.message).toBe("Battery not found");
    expect(mocks.getBatteryCurrentMap).not.toHaveBeenCalled();
  });

  it("case 9: an invalid id is 400 before the battery lookup", async () => {
    const response = await call(GET, get("abc"), "abc");

    expect(response.status).toBe(400);
    expect((await json(response)).error?.message).toBe("Invalid battery ID");
    expect(mocks.getBatteryById).not.toHaveBeenCalled();
  });

  it("case 9: an unauthenticated request is 401 and reaches no store read", async () => {
    mocks.authenticateRequest.mockResolvedValueOnce({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await call(GET, get());

    expect(response.status).toBe(401);
    expect((await json(response)).error?.type).toBe("authentication_error");
    expect(mocks.getBatteryById).not.toHaveBeenCalled();
    expect(mocks.getBatteryCurrentMap).not.toHaveBeenCalled();
  });

  it("case 9: a missing DB binding answers 503", async () => {
    (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: {} };

    const response = await call(GET, get());

    expect(response.status).toBe(503);
    const body = await json(response);
    expect(body.error?.type).toBe("internal_error");
    expect(body.error?.message).toBe("Service temporarily unavailable");
  });
});

describe("PUT /api/v1/batteries/[id]/current-map", () => {
  it("case 10: an operator session saves the whole map and echoes the read-back", async () => {
    const response = await call(PUT, put({ cells: CELLS }));

    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.result?.canEdit).toBe(true);
    expect(body.result?.cells).toEqual(CELLS);
    expect(body.metadata?.standard).toBe("EBATT-965");
    expect(mocks.writeCurrentMap).toHaveBeenCalledTimes(1);
    expect(mocks.writeCurrentMap).toHaveBeenCalledWith(FAKE_DB, { batteryId: 42, cells: CELLS });
    expect(mocks.getBatteryCurrentMap).toHaveBeenCalledWith(FAKE_DB, 42);
  });

  it("case 11: a signed-in non-operator is 403 and the writer never runs", async () => {
    mocks.authenticateRequest.mockResolvedValue(authSuccess(NON_OPERATOR));

    const response = await call(PUT, put({ cells: CELLS }));

    expect(response.status).toBe(403);
    expect((await json(response)).error?.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mocks.writeCurrentMap).not.toHaveBeenCalled();
  });

  it("case 11: an API-key operator is 403 with the session-only message", async () => {
    mocks.authenticateRequest.mockResolvedValue(authSuccess(API_KEY_OPERATOR));

    const response = await call(PUT, put({ cells: CELLS }));

    expect(response.status).toBe(403);
    expect((await json(response)).error?.message).toBe(
      "Saving a current map needs a signed-in operator session; API keys are refused.",
    );
    expect(mocks.writeCurrentMap).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid JSON", "{not json", {}, "Send { cells: [...] }"],
    ["no cells array", "{}", {}, "Send { cells: [...] }"],
    ["oversize content-length", { cells: CELLS }, { "content-length": "262145" }, "The current map body is too large"],
    ["non-numeric content-length", { cells: CELLS }, { "content-length": "abc" }, "The current map body is too large"],
  ])("case 12: %s is 400 and never calls the writer", async (_name, body, headers, message) => {
    const response = await call(PUT, put(body, headers));

    expect(response.status).toBe(400);
    expect((await json(response)).error?.message).toBe(message);
    expect(mocks.writeCurrentMap).not.toHaveBeenCalled();
  });

  it("case 12: the real validator refuses SoC 110 and names the column", async () => {
    const invalid = [{ ...CELLS[0], state_of_charge_pct: 110 }];

    const response = await call(PUT, put({ cells: invalid }));

    expect(response.status).toBe(400);
    expect((await json(response)).error?.message).toContain("state_of_charge_pct");
    expect(mocks.getBatteryCurrentMap).not.toHaveBeenCalled();
  });

  it("case 12: a writer 'missing' reason maps to 404 and 'chemistry' to 400", async () => {
    mocks.writeCurrentMap.mockRejectedValueOnce(
      new CurrentMapWriteError("battery 42 does not exist", "missing"),
    );
    let response = await call(PUT, put({ cells: CELLS }));
    expect(response.status).toBe(404);
    expect((await json(response)).error?.message).toBe("battery 42 does not exist");

    mocks.writeCurrentMap.mockRejectedValueOnce(
      new CurrentMapWriteError("battery 42 has chemistry VRLA; only LiFePO4 modules store a current map", "chemistry"),
    );
    response = await call(PUT, put({ cells: CELLS }));
    expect(response.status).toBe(400);
    expect((await json(response)).error?.message).toContain("chemistry VRLA");
  });

  it("case 12: an invisible battery is 404 and an invalid id is 400 before the writer", async () => {
    mocks.getBatteryById.mockResolvedValueOnce(null);
    let response = await call(PUT, put({ cells: CELLS }));
    expect(response.status).toBe(404);
    expect((await json(response)).error?.message).toBe("Battery not found");

    response = await call(PUT, put({ cells: CELLS }, {}, "abc"), "abc");
    expect(response.status).toBe(400);
    expect((await json(response)).error?.message).toBe("Invalid battery ID");
    expect(mocks.writeCurrentMap).not.toHaveBeenCalled();
  });
});
