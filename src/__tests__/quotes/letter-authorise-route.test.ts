/**
 * EBATT-870 Sprint 5 — POST /api/v1/quotes/[id]/letter/authorise.
 *
 * `authenticateRequest`, the loader, the letter store and the two accept cores are mocked; the
 * authorise core and the `loi@1` renderer are real, so the hash each success posts is the hash the
 * core rebuilds from the same stored context. The switch is read per test. Case 14 crosses the
 * Sprint 4 preview route and this route on one context to pin the defaulted name, default end
 * date and P07 order agreeing (Sprint 4 review L1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { LetterContext } from "@/lib/quotes/letter-of-intent";
import {
  defaultOrder,
  hashLetterText,
  renderLetterOfIntent,
  type LetterChoices,
} from "@/lib/quotes/letter-of-intent";
import { TYPICAL_ORDER_OF_DOCUMENTS } from "@/lib/legal/order-of-documents";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  );
  return {
    authenticateRequest: (...args: unknown[]) => mockAuth(...args),
    requestTenant: actual.requestTenant,
  };
});

const mockLoad = vi.fn();
vi.mock("@/lib/quotes/letter-data", () => ({
  loadLetterContext: (...args: unknown[]) => mockLoad(...args),
}));

const mockGetLetter = vi.fn();
const mockInsertStatement = vi.fn();
let capturedLetter: Record<string, unknown> | null = null;
vi.mock("@/lib/quotes/letter-store", () => ({
  getLetterByQuote: (...args: unknown[]) => mockGetLetter(...args),
  letterInsertStatement: (...args: unknown[]) => mockInsertStatement(...args),
}));

const mockResolveVendor = vi.fn();
const mockResolveEmail = vi.fn();
vi.mock("@/lib/quotes/letter-release", () => ({
  resolveVendorForAccept: (...args: unknown[]) => mockResolveVendor(...args),
  resolveVendorEmail: (...args: unknown[]) => mockResolveEmail(...args),
}));

const mockLegacyAccept = vi.fn();
vi.mock("@/lib/quotes/acceptance-queries", () => ({
  acceptQuoteResponse: (...args: unknown[]) => mockLegacyAccept(...args),
}));

const mockGenericAccept = vi.fn();
vi.mock("@/lib/ee-bridge/quotes", () => ({
  acceptGenericQuote: (...args: unknown[]) => mockGenericAccept(...args),
}));

// EBATT-874 Sprint 6: stub the notification tail so this route test never reaches the real sender.
const mockNotify = vi.fn();
const mockAlert = vi.fn();
vi.mock("@/lib/quotes/letter-email", () => ({
  sendAuthorisedLetterNotices: (...args: unknown[]) => mockNotify(...args),
  alertVendorEmailMissing: (...args: unknown[]) => mockAlert(...args),
}));

// EBATT-878 Sprint 3: stub the losing-bidder notice so the real module never runs on `mockDb`.
const mockBidder = vi.fn();
vi.mock("@/lib/quotes/letter-bidder-notice", () => ({
  sendLosingBidderNotices: (...args: unknown[]) => mockBidder(...args),
}));

const mockDb = { prepare: vi.fn() };
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const RESPONSE_ID = "resp-legacy-1";
const LEGACY_PROJECT = "project-legacy-1";
const LEGACY_ACCEPTED_AT = 1_700_000_000;
const LEGACY_ACCEPT_RESULT = {
  acceptedResponse: {
    id: RESPONSE_ID,
    quoteRequestId: LEGACY_ID,
    manufacturerName: "EverExceed",
    status: "accepted",
  },
  rejectedCount: 1,
  poNumber: "EB-PO-11111111",
  quoteStatus: "completed",
  projectId: LEGACY_PROJECT,
  acceptedAt: LEGACY_ACCEPTED_AT,
};
const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];

const ACTOR = {
  org: { id: "org_u_buyer", slug: "u-buyer", kind: "personal", name: "Buyer" },
  membershipRole: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

const ORDER = defaultOrder();

const BASE_CONTEXT = {
  buyerNameDefault: "Ada Buyer",
  buyerCompany: "Buyer Co",
  buyerEmail: "buyer@example.test",
  supplierCompany: "EverExceed",
  projectTitle: "Battery purchase",
  deliveryTo: "Perth, Australia",
  quoteReference: "resp-legacy-1",
  quoteDate: "2026-11-15",
  letterDate: "2026-12-03",
  currency: "AUD",
  goods: [
    { description: "VRLA 12V 100Ah", quantity: 10, unitPrice: 150, lineTotal: 1500 },
  ],
  total: 1500,
  leadTimeDays: 14,
  incoterm: "DAP",
};

function legacyContext(): LetterContext {
  return { ...BASE_CONTEXT, quoteId: LEGACY_ID, responseId: RESPONSE_ID };
}

function genericContext(): LetterContext {
  return { ...BASE_CONTEXT, quoteId: Q_ID, responseId: null };
}

const DECISIONS: LetterChoices = {
  endDate: "2027-01-02",
  order: ORDER,
  signatoryName: "Ada Buyer",
  signatoryTitle: "Procurement Lead",
  buyerAddress: "",
  buyerPhone: "",
};

async function bodyFor(
  context: LetterContext,
  overrides: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const bodySha256 = await hashLetterText(renderLetterOfIntent(context, DECISIONS));
  return {
    ...(context.responseId !== null ? { responseId: context.responseId } : {}),
    bodySha256,
    signatoryName: DECISIONS.signatoryName,
    signatoryTitle: DECISIONS.signatoryTitle,
    authorityConfirmed: true,
    endDate: DECISIONS.endDate,
    order: DECISIONS.order,
    ...overrides,
  };
}

function authSuccess(userId: string) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: "buyer@example.test",
      tenantId: "kereru",
      role: "user",
      rateLimitTier: "free",
      actor: ACTOR,
    },
    tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
  };
}

function authFailure(status: 401 | 403 | 429 = 401) {
  return { success: false, error: "Authentication required", status };
}

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
}

async function callRoute(id: string, body: unknown = {}): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/letter/authorise/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/letter/authorise`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

async function callRouteRaw(id: string, raw: string): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/letter/authorise/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/letter/authorise`, {
    method: "POST",
    body: raw,
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  setSwitch("true");
  capturedLetter = null;
  mockAuth.mockResolvedValue(authSuccess("u_buyer"));
  mockLoad.mockResolvedValue({ ok: true, context: genericContext() });
  mockGetLetter.mockImplementation(async () =>
    capturedLetter === null ? null : { ...capturedLetter },
  );
  mockInsertStatement.mockImplementation((_db: unknown, letter: Record<string, unknown>) => {
    capturedLetter = letter;
    return { sentinel: true };
  });
  mockResolveVendor.mockResolvedValue({
    ok: true,
    vendor: { kind: "manufacturer", ref: "1", orgId: null },
  });
  mockResolveEmail.mockResolvedValue("vendor@example.test");
  mockNotify.mockResolvedValue({ vendorSent: true, buyerSent: true });
  mockAlert.mockResolvedValue(true);
  mockBidder.mockResolvedValue({ sent: 0, skipped: 0 });
  mockLegacyAccept.mockImplementation(async (...args: unknown[]) => {
    (args[6] as (token: number) => unknown[])(1_700_000_000);
    return { result: LEGACY_ACCEPT_RESULT, error: null };
  });
  mockGenericAccept.mockImplementation(async (...args: unknown[]) => {
    (args[5] as (token: string) => unknown[])("2026-12-03 00:00:00");
    return { ok: true, view: {}, acceptedAt: "2026-12-03 00:00:00" };
  });
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
});

afterEach(() => {
  setSwitch(originalSwitch);
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("POST /api/v1/quotes/[id]/letter/authorise", () => {
  it("should answer 404 before auth, loader or accept when the switch is off", async () => {
    setSwitch(undefined);
    mockAuth.mockResolvedValue(authFailure());

    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.message).toBe("Not found");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockLoad).not.toHaveBeenCalled();
    expect(mockGenericAccept).not.toHaveBeenCalled();
  });

  it("should pass an unauthenticated request through as 401 and never load", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("should refuse a non-JSON body before loading", async () => {
    const res = await callRouteRaw(Q_ID, "not-json");

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid JSON in request body");
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("should refuse blank signatory fields and an unticked authority before loading", async () => {
    const valid = await bodyFor(genericContext());
    const cases: Record<string, unknown>[] = [
      { ...valid, signatoryName: "   " },
      { ...valid, signatoryTitle: "" },
      { ...valid, authorityConfirmed: false },
      { ...valid, authorityConfirmed: undefined },
    ];

    for (const body of cases) {
      const res = await callRoute(Q_ID, body);
      expect(res.status, JSON.stringify(body.signatoryName)).toBe(400);
      const payload = await res.json();
      expect(payload.success).toBe(false);
    }
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("should refuse a legacy id without responseId before loading", async () => {
    const body = await bodyFor(legacyContext());
    delete body.responseId;

    const res = await callRoute(LEGACY_ID, body);

    expect(res.status).toBe(400);
    const payload = await res.json();
    expect(payload.error.message).toBe("responseId is required");
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("should map each loader refusal to the preview route's status and message", async () => {
    const cases = [
      {
        error: "not_owner",
        status: 403,
        type: "authorization_error",
        message: "You do not have permission to read this letter",
      },
      { error: "not_found", status: 404, type: "validation_error", message: "Letter not found" },
      { error: "not_buyer", status: 404, type: "validation_error", message: "Letter not found" },
      {
        error: "response_not_found",
        status: 404,
        type: "validation_error",
        message: "Letter not found",
      },
      {
        error: "invalid_state",
        status: 409,
        type: "validation_error",
        message: "This quote cannot be accepted",
      },
    ] as const;

    for (const item of cases) {
      mockLoad.mockResolvedValue({ ok: false, error: item.error });
      const res = await callRoute(LEGACY_ID, await bodyFor(legacyContext()));
      const payload = await res.json();
      expect(res.status, item.error).toBe(item.status);
      expect(payload.error.type, item.error).toBe(item.type);
      expect(payload.error.message, item.error).toBe(item.message);
    }
    expect(mockLegacyAccept).not.toHaveBeenCalled();
  });

  it("should refuse a stale displayed hash with code stale_letter and no accept", async () => {
    const body = await bodyFor(genericContext(), { bodySha256: "0".repeat(64) });

    const res = await callRoute(Q_ID, body);

    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error.details.code).toBe("stale_letter");
    expect(payload.error.message).toBe("The letter has changed. Please read it again.");
    expect(mockGenericAccept).not.toHaveBeenCalled();
  });

  it("should refuse a second authorise without calling the accept", async () => {
    mockGetLetter.mockResolvedValue({ id: "existing-letter", quoteId: Q_ID });

    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error.details.code).toBe("already_authorised");
    expect(payload.success).toBe(false);
    expect(mockGenericAccept).not.toHaveBeenCalled();
  });

  it("should surface a legacy accept refusal and never store a letter", async () => {
    mockLoad.mockResolvedValue({ ok: true, context: legacyContext() });
    mockLegacyAccept.mockResolvedValue({ result: null, error: "already_accepted" });

    const res = await callRoute(LEGACY_ID, await bodyFor(legacyContext()));

    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error.message).toBe("A response has already been accepted for this quote");
    expect(payload.success).toBe(false);
    expect(mockInsertStatement).not.toHaveBeenCalled();
  });

  it("should surface a q_ accept refusal and never store a letter", async () => {
    mockGenericAccept.mockResolvedValue({ ok: false, error: "not_firm" });

    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error.message).toBe("This quote is not firm");
    expect(payload.success).toBe(false);
    expect(mockInsertStatement).not.toHaveBeenCalled();
  });

  it("should answer 409 vendor_email_missing before the accept when the supplier has no contact", async () => {
    mockResolveEmail.mockResolvedValue(null);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.success).toBe(false);
    expect(payload.error.details.code).toBe("vendor_email_missing");
    expect(payload.error.message).toBe(
      "This supplier has no email contact, so the letter cannot be sent. The quote has not been accepted.",
    );
    expect(mockGenericAccept).not.toHaveBeenCalled();
    expect(mockInsertStatement).not.toHaveBeenCalled();
    expect(mockAlert).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0][0])).toContain("letter_vendor_email_missing");
  });

  it("should answer 404 when the winning vendor cannot be resolved", async () => {
    mockResolveVendor.mockResolvedValue({ ok: false, error: "not_found" });

    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Supplier not found");
    expect(mockGenericAccept).not.toHaveBeenCalled();
  });

  it("should accept and store a legacy letter with the response id and tenant", async () => {
    mockLoad.mockResolvedValue({ ok: true, context: legacyContext() });
    const body = await bodyFor(legacyContext());

    const res = await callRoute(LEGACY_ID, body);

    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.success).toBe(true);
    expect(payload.result).toMatchObject({
      templateVersion: "loi@1",
      bodySha256: body.bodySha256,
    });
    expect(payload.result.letterId).toBe(capturedLetter!.id);
    expect(typeof payload.result.authorisedAt).toBe("string");
    expect(mockLegacyAccept).toHaveBeenCalledTimes(1);
    expect(mockLegacyAccept).toHaveBeenCalledWith(
      mockDb,
      LEGACY_ID,
      RESPONSE_ID,
      "u_buyer",
      undefined,
      "kereru",
      expect.any(Function),
    );
    expect(mockInsertStatement).toHaveBeenCalledTimes(1);
    expect(mockInsertStatement).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        quoteId: LEGACY_ID,
        responseId: RESPONSE_ID,
        templateVersion: "loi@1",
        signatoryName: "Ada Buyer",
        signatoryTitle: "Procurement Lead",
        authorityConfirmed: true,
        consentTextVersion: "loi-authority@1",
        bodySha256: body.bodySha256,
      }),
      1_700_000_000,
    );
  });

  it("should add exactly the legacy accept fields to a legacy success body", async () => {
    mockLoad.mockResolvedValue({ ok: true, context: legacyContext() });

    const res = await callRoute(LEGACY_ID, await bodyFor(legacyContext()));

    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(Object.keys(payload.result).sort()).toEqual([
      "acceptedAt",
      "acceptedResponse",
      "authorisedAt",
      "bodySha256",
      "letterId",
      "projectId",
      "templateVersion",
    ]);
    expect(payload.result.acceptedResponse).toEqual(LEGACY_ACCEPT_RESULT.acceptedResponse);
    expect(payload.result.projectId).toBe(LEGACY_PROJECT);
    expect(payload.result.acceptedAt).toBe(LEGACY_ACCEPTED_AT);
    expect(payload.result).not.toHaveProperty("poNumber");
    expect(payload.result).not.toHaveProperty("rejectedCount");
    expect(payload.result).not.toHaveProperty("quoteStatus");
  });

  it("should keep a q_ success body free of the legacy accept fields", async () => {
    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(Object.keys(payload.result).sort()).toEqual([
      "authorisedAt",
      "bodySha256",
      "letterId",
      "templateVersion",
    ]);
    expect(payload.result).not.toHaveProperty("acceptedResponse");
    expect(payload.result).not.toHaveProperty("projectId");
    expect(payload.result).not.toHaveProperty("acceptedAt");
  });

  it("should accept and store a q_ letter with no response id", async () => {
    const body = await bodyFor(genericContext());

    const res = await callRoute(Q_ID, body);

    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.success).toBe(true);
    expect(mockGenericAccept).toHaveBeenCalledTimes(1);
    expect(mockGenericAccept).toHaveBeenCalledWith(
      mockDb,
      Q_ID,
      ACTOR,
      { userId: "u_buyer", tenantId: "kereru" },
      undefined,
      expect.any(Function),
    );
    expect(mockInsertStatement).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ quoteId: Q_ID, responseId: null }),
      "2026-12-03 00:00:00",
    );
  });

  it("should map letter_not_stored to 500 when the read-back row is another writer's", async () => {
    mockGetLetter
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "other-letter", quoteId: Q_ID });

    const res = await callRoute(Q_ID, await bodyFor(genericContext()));

    expect(res.status).toBe(500);
    const payload = await res.json();
    expect(payload.success).toBe(false);
    expect(payload.error.type).toBe("internal_error");
  });

  it("should return 500 and log only the quote id when the insert fails after the accept", async () => {
    mockLoad.mockResolvedValue({ ok: true, context: legacyContext() });
    mockLegacyAccept.mockRejectedValue(new Error("insert failed"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callRoute(LEGACY_ID, await bodyFor(legacyContext()));

    expect(res.status).toBe(500);
    const payload = await res.json();
    expect(payload.success).toBe(false);
    expect(mockLegacyAccept).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    const logged = String(log.mock.calls[0][0]);
    expect(logged).toContain("letter_authorise_error");
    expect(logged).toContain(LEGACY_ID);
    expect(logged).not.toContain("LETTER OF INTENT");
    expect(logged).not.toContain("Ada Buyer");
    expect(logged).not.toContain("buyer@example.test");
  });

  it("should agree with the preview route on the defaulted name, date and order", async () => {
    const preview = await import("@/app/api/v1/quotes/[id]/letter/route");
    const previewReq = new NextRequest(`https://kereru.example/api/v1/quotes/${Q_ID}/letter`, {
      method: "POST",
      body: JSON.stringify({ signatoryTitle: "Buyer" }),
    });
    const previewRes = await preview.POST(previewReq, { params: Promise.resolve({ id: Q_ID }) });
    expect(previewRes.status).toBe(200);
    const previewBody = await previewRes.json();
    const letter = previewBody.result.letter;

    const res = await callRoute(Q_ID, {
      bodySha256: letter.bodySha256,
      signatoryName: letter.signatoryName,
      signatoryTitle: letter.signatoryTitle,
      authorityConfirmed: true,
      endDate: letter.endDate,
      order: letter.order.map((entry: { rank: number }) => entry.rank),
    });

    expect(res.status).toBe(200);
    expect(letter.signatoryName).toBe(BASE_CONTEXT.buyerNameDefault);
    expect(letter.endDate).toBe("2027-01-02");
    expect(letter.order.map((entry: { rank: number }) => entry.rank)).toEqual(
      TYPICAL_ORDER_OF_DOCUMENTS.ranks.map((rank) => rank.rank),
    );
  });
});
