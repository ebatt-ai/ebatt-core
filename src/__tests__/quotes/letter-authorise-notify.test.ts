/**
 * EBATT-874 Sprint 6 — the authorise route's notification tail and R-3 alert.
 *
 * The accept cores, loader and store are mocked; the route's own code is real. `sendResendEmail`
 * is never reached because the email module is mocked, so the file proves the route calls the
 * notify/alert functions with the resolved contacts and that their outcome never changes the
 * response status.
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

const mockGenericAccept = vi.fn();
vi.mock("@/lib/ee-bridge/quotes", () => ({
  acceptGenericQuote: (...args: unknown[]) => mockGenericAccept(...args),
}));

const mockNotify = vi.fn();
const mockAlert = vi.fn();
vi.mock("@/lib/quotes/letter-email", () => ({
  sendAuthorisedLetterNotices: (...args: unknown[]) => mockNotify(...args),
  alertVendorEmailMissing: (...args: unknown[]) => mockAlert(...args),
}));

// EBATT-878 Sprint 3: the losing-bidder notice tail; the real module never runs in this route test.
const mockBidder = vi.fn();
vi.mock("@/lib/quotes/letter-bidder-notice", () => ({
  sendLosingBidderNotices: (...args: unknown[]) => mockBidder(...args),
}));

const mockDb = { prepare: vi.fn() };
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];
const ORDER = defaultOrder();

const CONTEXT: LetterContext = {
  quoteId: Q_ID,
  responseId: null,
  buyerNameDefault: "Ada Buyer",
  buyerCompany: "Buyer Co",
  buyerEmail: "buyer@example.test",
  supplierCompany: "EverExceed",
  projectTitle: "Battery purchase",
  deliveryTo: "Perth, Australia",
  quoteReference: "q-ref",
  quoteDate: "2026-11-15",
  letterDate: "2026-12-03",
  currency: "AUD",
  goods: [{ description: "VRLA 12V 100Ah", quantity: 10, unitPrice: 150, lineTotal: 1500 }],
  total: 1500,
  leadTimeDays: 14,
  incoterm: "DAP",
};

const DECISIONS: LetterChoices = {
  endDate: "2027-01-02",
  order: ORDER,
  signatoryName: "Ada Buyer",
  signatoryTitle: "Procurement Lead",
  buyerAddress: "",
  buyerPhone: "",
};

async function body(): Promise<Record<string, unknown>> {
  const bodySha256 = await hashLetterText(renderLetterOfIntent(CONTEXT, DECISIONS));
  return {
    bodySha256,
    signatoryName: DECISIONS.signatoryName,
    signatoryTitle: DECISIONS.signatoryTitle,
    authorityConfirmed: true,
    endDate: DECISIONS.endDate,
    order: DECISIONS.order,
  };
}

function authSuccess() {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "u_buyer",
      email: "buyer@example.test",
      tenantId: "kereru",
      role: "user",
      rateLimitTier: "free",
      actor: {
        org: { id: "org_buyer", slug: "buyer", kind: "personal", name: "Buyer" },
        membershipRole: "owner",
        projectAccess: "all",
        canSeeCost: true,
        capabilities: [],
        isOperatorStaff: false,
      },
    },
    tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
  };
}

async function callRoute(requestBody: unknown): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/letter/authorise/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${Q_ID}/letter/authorise`, {
    method: "POST",
    body: JSON.stringify(requestBody),
  });
  return POST(req, { params: Promise.resolve({ id: Q_ID }) });
}

beforeEach(() => {
  process.env[SWITCH] = "true";
  capturedLetter = null;
  mockAuth.mockResolvedValue(authSuccess());
  mockLoad.mockResolvedValue({ ok: true, context: CONTEXT });
  mockGetLetter.mockImplementation(async () =>
    capturedLetter === null ? null : { ...capturedLetter },
  );
  mockInsertStatement.mockImplementation((_db: unknown, letter: Record<string, unknown>) => {
    capturedLetter = letter;
    return { sentinel: true };
  });
  mockResolveVendor.mockResolvedValue({
    ok: true,
    vendor: { kind: "org", ref: "org_seller", orgId: "org_seller" },
  });
  mockResolveEmail.mockResolvedValue("vendor@example.test");
  mockGenericAccept.mockImplementation(async (...args: unknown[]) => {
    (args[5] as (token: string) => unknown[])("2026-12-03 00:00:00");
    return { ok: true, view: {}, acceptedAt: "2026-12-03 00:00:00" };
  });
  mockNotify.mockResolvedValue({ vendorSent: true, buyerSent: true });
  mockAlert.mockResolvedValue(true);
  mockBidder.mockResolvedValue({ sent: 2, skipped: 1 });
  (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb, RESEND_API_KEY: "route-key", RESEND_API_BASE: "http://127.0.0.1:9" },
  };
});

afterEach(() => {
  if (originalSwitch === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = originalSwitch;
  delete (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("authorise route notifications", () => {
  it("should notify the resolved vendor and the buyer after a successful accept", async () => {
    const res = await callRoute(await body());

    expect(res.status).toBe(200);
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify).toHaveBeenCalledWith(mockDb, Q_ID, "vendor@example.test", "buyer@example.test", {
      RESEND_API_KEY: "route-key",
      apiBase: "http://127.0.0.1:9",
    });
  });

  it("should still answer 200 with the letter when the notification throws", async () => {
    mockNotify.mockRejectedValue(new Error("provider down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callRoute(await body());

    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.success).toBe(true);
    expect(payload.result.templateVersion).toBe("loi@1");
    expect(String(log.mock.calls[0][0])).toContain("letter_authorise_notify_failed");
  });

  it("should send the losing-bidder notices after the winner and buyer notices", async () => {
    const res = await callRoute(await body());

    expect(res.status).toBe(200);
    expect(mockBidder).toHaveBeenCalledTimes(1);
    expect(mockBidder).toHaveBeenCalledWith(mockDb, Q_ID, {
      RESEND_API_KEY: "route-key",
      apiBase: "http://127.0.0.1:9",
    });
  });

  it("should still answer 200 when the losing-bidder notice throws", async () => {
    mockBidder.mockRejectedValue(new Error("boom"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callRoute(await body());

    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(String(log.mock.calls.at(-1)?.[0])).toContain("letter_losing_bidder_notice_failed");
  });

  it("should alert the operator on R-3 and still answer 409 vendor_email_missing", async () => {
    mockResolveEmail.mockResolvedValue(null);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callRoute(await body());

    expect(res.status).toBe(409);
    const payload = await res.json();
    expect(payload.error.details.code).toBe("vendor_email_missing");
    expect(mockAlert).toHaveBeenCalledWith(Q_ID, {
      RESEND_API_KEY: "route-key",
      apiBase: "http://127.0.0.1:9",
    });
    expect(mockGenericAccept).not.toHaveBeenCalled();
    expect(mockNotify).not.toHaveBeenCalled();
    expect(mockBidder).not.toHaveBeenCalled();
  });
});
