/**
 * Route-level tests for GET /api/v1/dc-systems/export (EBATT-717 Sprint 2, spec §5 case 10).
 * Mock boundary (the import-route.test.ts / cabinets import-export-routes.test.ts precedent):
 * mock @/lib/api/auth-middleware (drive 401 + role ctx), PARTIAL-mock @/lib/dc-systems/custodian-read
 * (loadCustodianState only, keeping the real custodianRowsToCsv so the CSV assertions are
 * meaningful); requirePlatformRole / response run REAL. NOT a Runtime Acceptance check — vitest
 * mocks the Workers boundary; the §8.A probe is sprint 6.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { PublisherState } from "@/lib/dc-systems/publisher-diff";
import type { DcSystemRow } from "@/lib/dc-systems/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/dc-systems/custodian-read", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dc-systems/custodian-read")>(
    "@/lib/dc-systems/custodian-read",
  );
  return { ...actual, loadCustodianState: vi.fn() };
});

import { GET } from "@/app/api/v1/dc-systems/export/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { loadCustodianState } from "@/lib/dc-systems/custodian-read";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const mockAuth = vi.mocked(authenticateRequest);
const mockLoad = vi.mocked(loadCustodianState);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const TENANT = {
  id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
  stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
};

function authAs(role: UserRole, userId: string, isOperatorStaff = true): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session", userId, email: "admin@ebatt.ai",
      tenantId: "ebatt", role, rateLimitTier: "enterprise",
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff,
      },
    },
    tenant: TENANT,
  });
}

function authFail(status: 401 | 403 | 429 = 401): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: "Authentication required",
    status,
  });
}

const ROW: DcSystemRow = {
  id: 12956,
  battery_voltage: 108,
  charger_amps: 198,
  battery_capacity_amp_hours: 750,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 1800,
  charger_enclosure_depth_mm: 600,
  charger_enclosure_description: "Floor-standing - IP 42-44",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 600,
  battery_enclosure_description: "Floor-standing - IP42-44",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 40,
  vendor_description: "Eaton",
  country_of_origin: "Australia",
  origin_lat_lng: "-33.921010, 151.184037",
  total_price: 38500,
  currency_type: "AUD",
  review_status: "unreviewed",
  data_vintage: "2019-2020",
  created_at: "2026-01-01 00:00:00",
  publisher_org_id: "org_ebatt",
  manufacturer_id: null,
  system_code: "EBATT-DCSC-12956",
  version: 1,
  status: "published",
  published_at: "2026-01-01 00:00:00",
  superseded_by: null,
  weight_kg: null,
  heat_output_w: null,
  battery_chemistry: null,
  battery_model: null,
  charger_model: null,
  market_countries: null,
  price_minor: 3_850_000,
  row_version: 1,
};

const STATE: PublisherState = {
  live: [ROW],
  maxVersionByCode: new Map([["EBATT-DCSC-12956", 1]]),
  hasPublication: true,
};

const EXPORT_URL = "http://localhost/api/v1/dc-systems/export";

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockLoad.mockResolvedValue(STATE);
});

afterEach(() => {
  clearCfContext();
});

describe("GET /api/v1/dc-systems/export", () => {
  it("E1: returns 401 when unauthenticated", async () => {
    authFail(401);
    const res = await GET(new NextRequest(EXPORT_URL));
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("E2: a non-operator admin gets 403 and the custodian state is never read", async () => {
    authAs("admin", "u-kereru-admin", false);
    const res = await GET(new NextRequest(EXPORT_URL));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("E3: an operator admin gets the CSV attachment and no write is issued", async () => {
    authAs("admin", "u-operator");
    const res = await GET(new NextRequest(EXPORT_URL));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="dc-systems-custodian.csv"');
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.text();
    expect(body.split("\n")[0]).toBe(
      "id,system_code,version,battery_voltage,charger_amps,battery_capacity_amp_hours," +
        "charger_enclosure_height_mm,charger_enclosure_width_mm,charger_enclosure_depth_mm," +
        "charger_enclosure_description,battery_enclosure_height_mm,battery_enclosure_width_mm," +
        "battery_enclosure_depth_mm,battery_enclosure_description,charger_input_supply," +
        "charger_input_mcb_poles_count,charger_input_mcb_poles_rating,vendor_description," +
        "country_of_origin,total_price,currency_type,origin_lat_lng," +
        "capacity_rate_hours,end_cell_voltage,capacity_ref_temp_c,review_status,data_vintage",
    );
    expect(body).toContain('12956,EBATT-DCSC-12956,1,108,198,750,');
    expect(body).toContain('"-33.921010, 151.184037"');
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(mockLoad).toHaveBeenCalledWith(mockDb);
    expect(mockDb.prepare).not.toHaveBeenCalled();
    expect(mockDb.batch).not.toHaveBeenCalled();
  });

  it("E4: a missing DB binding returns 503 before authentication", async () => {
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };
    const res = await GET(new NextRequest(EXPORT_URL));
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockLoad).not.toHaveBeenCalled();
  });
});
