/**
 * EBATT-874 Sprint 5 — GET /api/v1/quotes/[id]/letter/status.
 *
 * Auth, the quote view and the status module are mocked; the route's env, auth ordering, buyer
 * ownership checks and envelope are real. The route has no switch check after EBATT-878 amendment
 * 1: the stored letter is the discriminator, so a signed-in off-state caller with a letter reads
 * 200 and one with no letter still reads 404. A `q_` quote admits only `viewer === "buyer"`; a
 * legacy RFQ mirrors the P04 creator predicate through `orgScope("qr", userId)`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockView = vi.fn();
vi.mock("@/lib/quotes/quote-view", () => ({
  getQuoteViewForActor: (...args: unknown[]) => mockView(...args),
}));

const mockStatus = vi.fn();
vi.mock("@/lib/quotes/letter-vendor-view", () => ({
  getBuyerLetterStatus: (...args: unknown[]) => mockStatus(...args),
}));

const firstMock = vi.fn();
const bindMock = vi.fn(() => ({ first: firstMock }));
const prepareMock = vi.fn((_sql: string) => ({ bind: bindMock }));
const mockDb = { prepare: prepareMock };

const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];

const ACTOR = { org: { id: "org_buyer" }, membershipRole: "member", canSeeCost: false };
const AUTH_OK = {
  success: true,
  context: { userId: "u1", actor: ACTOR, tenantId: "t1" },
  tenant: { id: "t1" },
};

const STATUS = {
  letterId: "letter-1",
  authorisedAt: "2026-12-03T10:00:00.000Z",
  vendorAgreedAt: null,
  vendorEmail: "pending",
  vendorEmailAttempts: 0,
  reminderSentAt: null,
  lapsed: false,
  agreedByName: null,
  agreedByTitle: null,
};

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
}

async function callGet(id: string): Promise<Response> {
  const { GET } = await import("@/app/api/v1/quotes/[id]/letter/status/route");
  const req = new NextRequest(`https://kereru.example/api/v1/quotes/${id}/letter/status`);
  return GET(req, { params: Promise.resolve({ id }) });
}

function setCloudflareContext(): void {
  (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
}

beforeEach(() => {
  setSwitch("true");
  setCloudflareContext();
  mockAuth.mockResolvedValue(AUTH_OK);
  mockView.mockResolvedValue({ viewer: "buyer", status: "accepted" });
  mockStatus.mockResolvedValue(STATUS);
  firstMock.mockResolvedValue({ owned: 1 });
});

afterEach(() => {
  setSwitch(originalSwitch);
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("GET /api/v1/quotes/[id]/letter/status", () => {
  it("should return a stored letter to the owner while the switch is off", async () => {
    setSwitch(undefined);

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(200);
    expect((await res.json()).result.status).toEqual(STATUS);
    expect(mockAuth).toHaveBeenCalled();
    expect(mockStatus).toHaveBeenCalledWith(mockDb, LEGACY_ID);
  });

  it("should answer 404 for a quote with no letter while the switch is off", async () => {
    setSwitch(undefined);
    mockStatus.mockResolvedValue(null);

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Not found");
    expect(mockStatus).toHaveBeenCalledWith(mockDb, LEGACY_ID);
  });

  it("should answer 401 to an anonymous caller before reading the status while the switch is off", async () => {
    setSwitch("false");
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
    expect(mockStatus).not.toHaveBeenCalled();
  });

  it("should answer 503 before auth when the DB binding is missing", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("should map an anonymous caller to 401 and never read the status", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(mockStatus).not.toHaveBeenCalled();
  });

  it("should return the status to the q_ buyer with the EBATT-874 standard", async () => {
    const res = await callGet(Q_ID);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.status).toEqual(STATUS);
    expect(body.metadata.standard).toBe("EBATT-874");
    expect(mockView).toHaveBeenCalledWith(mockDb, Q_ID, ACTOR);
    expect(mockStatus).toHaveBeenCalledWith(mockDb, Q_ID);
    expect(prepareMock).not.toHaveBeenCalled();
  });

  it("should answer 404 to a q_ seller or stranger and never read the status", async () => {
    for (const viewer of ["seller", null]) {
      mockView.mockResolvedValue(viewer === null ? null : { viewer, status: "accepted" });

      const res = await callGet(Q_ID);

      expect(res.status).toBe(404);
      expect((await res.json()).error.message).toBe("Not found");
    }
    expect(mockStatus).not.toHaveBeenCalled();
  });

  it("should return the status to a legacy owner through the creator predicate", async () => {
    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(200);
    expect((await res.json()).result.status).toEqual(STATUS);
    expect(mockView).not.toHaveBeenCalled();
    expect(prepareMock).toHaveBeenCalledTimes(1);
    const sql = String(prepareMock.mock.calls[0][0]);
    expect(sql).toContain("quote_requests");
    expect(sql).toContain("qr.user_id = ?");
    expect(bindMock).toHaveBeenCalledWith("u1", LEGACY_ID);
    expect(mockStatus).toHaveBeenCalledWith(mockDb, LEGACY_ID);
  });

  it("should answer 404 to a legacy non-owner and never read the status", async () => {
    firstMock.mockResolvedValue(null);

    const res = await callGet(LEGACY_ID);

    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Not found");
    expect(mockStatus).not.toHaveBeenCalled();
  });

  it("should answer 404 when the quote has no letter", async () => {
    mockStatus.mockResolvedValue(null);

    const res = await callGet(Q_ID);

    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Not found");
  });
});
