/**
 * EBATT-897 Sprint 1: `/api/credits/use` resolves the site's waiver for a submission PDF only and
 * still refuses on `ebatt`; `/api/credits/balance` reports `creditsWaived` additively.
 *
 * `getCurrentUser`, the manager and `resolveTenant` are mocked; `tenantSiteSettings` (and so the
 * real `creditsWaivedForRequest`) runs, so the route wiring is what is under test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  useCreditForPDF: vi.fn(),
  getCreditBalance: vi.fn(),
  resolveTenant: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/credits/manager", () => ({
  useCreditForPDF: mocks.useCreditForPDF,
  getCreditBalance: mocks.getCreditBalance,
}));
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenant: mocks.resolveTenant,
}));

import { POST as usePost } from "@/app/api/credits/use/route";
import { GET as balanceGet } from "@/app/api/credits/balance/route";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";

const WAIVED = { ...DEFAULT_SITE_SETTINGS, creditsWaived: true };
const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const ENV = { DB: {}, AI_CACHE: {} };

function setEnv(): void {
  (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: ENV };
}
function clearEnv(): void {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
}

function useRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("https://example.test/api/credits/use", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const SUBMISSION = {
  pdfTier: "submission",
  calculatorType: "ieee485",
  calculationHash: "ra-bs-waive-0001",
};

const BALANCE = {
  user_id: "u_waived",
  total_credits: 0,
  free_credits: 0,
  purchased_credits: 0,
  used_credits: 0,
  expired_credits: 0,
  next_expiry_date: "2026-12-31",
};

beforeEach(() => {
  mocks.getCurrentUser.mockReset().mockResolvedValue({ user: { id: "u_waived" } });
  mocks.useCreditForPDF.mockReset();
  mocks.getCreditBalance.mockReset().mockResolvedValue(BALANCE);
  mocks.resolveTenant.mockReset();
  setEnv();
});

afterEach(() => {
  clearEnv();
  vi.restoreAllMocks();
});

describe("POST /api/credits/use", () => {
  it("should record a waived submission at 0 credits with the waived message", async () => {
    mocks.resolveTenant.mockResolvedValue({ id: "ra-bs-waive", siteSettings: WAIVED });
    mocks.useCreditForPDF.mockResolvedValue({
      success: true,
      credits_deducted: 0,
      remaining_balance: Infinity,
    });

    const response = await usePost(useRequest(SUBMISSION));
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.credits_deducted).toBe(0);
    expect(body.message).toBe(
      "Submission PDF download recorded (no credits deducted on this site)",
    );
    expect(mocks.useCreditForPDF).toHaveBeenCalledWith(
      "u_waived",
      "submission",
      "ieee485",
      "ra-bs-waive-0001",
      expect.anything(),
      expect.anything(),
      { waived: true },
    );
  });

  it("should not resolve the tenant for a draft and pass waived false", async () => {
    mocks.useCreditForPDF.mockResolvedValue({
      success: true,
      credits_deducted: 0,
      remaining_balance: Infinity,
    });

    const response = await usePost(useRequest({ ...SUBMISSION, pdfTier: "draft" }));
    expect(response.status).toBe(200);
    expect(mocks.resolveTenant).not.toHaveBeenCalled();
    expect(mocks.useCreditForPDF).toHaveBeenCalledWith(
      "u_waived",
      "draft",
      "ieee485",
      "ra-bs-waive-0001",
      expect.anything(),
      expect.anything(),
      { waived: false },
    );
  });

  it("should keep the 400 refusal on ebatt even with a hand-written waived setting", async () => {
    mocks.resolveTenant.mockResolvedValue({ id: "ebatt", siteSettings: WAIVED });
    mocks.useCreditForPDF.mockResolvedValue({
      success: false,
      credits_deducted: 0,
      remaining_balance: 0,
      error: "Insufficient credits",
    });

    const response = await usePost(useRequest(SUBMISSION));
    expect(response.status).toBe(400);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.error).toBe("Insufficient credits");
    expect(mocks.useCreditForPDF).toHaveBeenCalledWith(
      "u_waived",
      "submission",
      "ieee485",
      "ra-bs-waive-0001",
      expect.anything(),
      expect.anything(),
      { waived: false },
    );
  });
});

describe("GET /api/credits/balance", () => {
  function balanceRequest(): NextRequest {
    return new NextRequest("https://example.test/api/credits/balance");
  }

  it("should report the waiver true on a waived tenant, false on ebatt and on a lookup failure", async () => {
    mocks.resolveTenant.mockResolvedValue({ id: "ra-bs-waive", siteSettings: WAIVED });
    let body = (await (await balanceGet(balanceRequest())).json()) as {
      balance: { creditsWaived: boolean };
    };
    expect(body.balance.creditsWaived).toBe(true);

    mocks.resolveTenant.mockResolvedValue({ id: "ebatt", siteSettings: WAIVED });
    body = (await (await balanceGet(balanceRequest())).json()) as {
      balance: { creditsWaived: boolean };
    };
    expect(body.balance.creditsWaived).toBe(false);

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.resolveTenant.mockRejectedValue(new Error("lookup failed"));
    body = (await (await balanceGet(balanceRequest())).json()) as {
      balance: { creditsWaived: boolean };
    };
    expect(body.balance.creditsWaived).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("should leave the five existing balance fields unchanged", async () => {
    mocks.resolveTenant.mockResolvedValue({ id: "ra-bs-waive", siteSettings: WAIVED });

    const response = await balanceGet(balanceRequest());
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      balance: Record<string, unknown>;
    };
    expect(body.balance).toEqual({
      total_credits: 0,
      free_credits: 0,
      purchased_credits: 0,
      used_credits: 0,
      next_expiry_date: "2026-12-31",
      creditsWaived: true,
    });
  });
});
