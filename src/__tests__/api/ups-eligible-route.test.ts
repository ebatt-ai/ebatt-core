/**
 * GET /api/v1/batteries/ups-eligible — route boundary (EBATT-950 Sprint 1).
 *
 * Auth, visibility and the catalogue read are mocked; each case drives the real
 * route through the envelope. The anon cookie is the contract that makes the
 * following sizing POST spend the same free-use budget, so it is asserted
 * directly on the response headers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
}));
vi.mock("@/lib/batteries/visibility", () => ({
  batteryVisibilityForTenantId: vi.fn(),
}));
vi.mock("@/lib/batteries/ups-eligible", () => ({
  listUpsEligibleProducts: vi.fn(),
}));

import { GET } from "@/app/api/v1/batteries/ups-eligible/route";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { batteryVisibilityForTenantId } from "@/lib/batteries/visibility";
import { listUpsEligibleProducts } from "@/lib/batteries/ups-eligible";
import type { UpsEligibleProduct } from "@/lib/batteries/ups-eligible";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockVisibility = batteryVisibilityForTenantId as ReturnType<typeof vi.fn>;
const mockList = listUpsEligibleProducts as ReturnType<typeof vi.fn>;

const URL_ = "https://ebatt.ai/api/v1/batteries/ups-eligible";
const ANON_COOKIE =
  "ebatt_anon_sid=33333333-4444-4555-8666-777777777777; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000";
const VISIBILITY = { tenantId: "ebatt", scope: "tenant_plus_global" };

const PRODUCTS: UpsEligibleProduct[] = [
  {
    id: 950001,
    manufacturer_name: "RA950 Labs",
    model_name: "RA950-LFP-230",
    chemistry: "LiFePO4",
    nominal_voltage: 51.2,
    nominal_capacity_ah: 230,
    cells_in_series: 16,
  },
];

interface Envelope {
  success: boolean;
  result?: { products?: UpsEligibleProduct[] };
  metadata?: { standard?: string };
  error?: { type: string; message?: string };
}

function sessionAuth(): unknown {
  return {
    success: true,
    anon: false,
    context: { authMethod: "session", tenantId: "ebatt" },
  };
}

function anonAuth(): unknown {
  return {
    success: true,
    anon: true,
    context: { authMethod: "anon", tenantId: "ebatt", anonId: "anon-1" },
    anonCookieToSet: ANON_COOKIE,
  };
}

async function get(): Promise<{ status: number; data: Envelope; headers: Headers }> {
  const res = await GET(new NextRequest(URL_));
  return { status: res.status, data: (await res.json()) as Envelope, headers: res.headers };
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: { prepare: vi.fn() } },
  };
  mockAuth.mockResolvedValue(sessionAuth());
  mockVisibility.mockResolvedValue(VISIBILITY);
  mockList.mockResolvedValue(PRODUCTS);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/v1/batteries/ups-eligible", () => {
  it("case 1: a session GET returns the module's products under the EBATT-950 envelope", async () => {
    const { status, data } = await get();
    expect(status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result?.products).toEqual(PRODUCTS);
    expect(data.metadata?.standard).toBe("EBATT-950");
    expect(mockVisibility).toHaveBeenCalledWith("ebatt", expect.anything());
  });

  it("case 2: an anon GET carries the minted anon cookie", async () => {
    mockAuth.mockResolvedValue(anonAuth());
    const { status, headers } = await get();
    expect(status).toBe(200);
    expect(headers.get("Set-Cookie")).toBe(ANON_COOKIE);
  });

  it("case 3: an unbound DB returns 503 before auth runs", async () => {
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };
    const { status, data } = await get();
    expect(status).toBe(503);
    expect(data.error?.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("case 4: a hard auth failure returns the auth status and never reads the catalogue", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "forbidden", status: 403 });
    const { status, data } = await get();
    expect(status).toBe(403);
    expect(data.error?.type).toBe("authentication_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("case 5: a catalogue read throw becomes a 500 and logs ups_eligible_products_error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockList.mockRejectedValue(new Error("db down"));

    const { status, data } = await get();
    expect(status).toBe(500);
    expect(data.error?.type).toBe("internal_error");
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(spy.mock.calls[0][0] as string) as { event?: string };
    expect(logged.event).toBe("ups_eligible_products_error");
  });

  it("case 6: the response carries the envelope's no-store cache headers", async () => {
    const { headers } = await get();
    expect(headers.get("Cache-Control")).toContain("no-store");
  });
});
