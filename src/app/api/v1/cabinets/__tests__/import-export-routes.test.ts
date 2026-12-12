/**
 * Route-level tests for /api/v1/cabinets/{import,export} (EBATT-295 Sprint 5).
 * Pins the two Sprint-4 routes' auth / rate-limit / validation behaviour with
 * the established vitest route-test mocking pattern (mirrors
 * batteries/__tests__/routes.test.ts + extraction-routes.test.ts).
 *
 * Mock boundary (load-bearing):
 *  - @/lib/api/auth-middleware   -> mock authenticateRequest (drive 401 + role ctx)
 *  - @/lib/cabinets/import-export -> PARTIAL mock: override importCabinets only,
 *    keep the REAL cabinetsToCsv + CABINET_EXPORT_HEADERS (export case 9 asserts
 *    the true header line).
 *  - @/lib/cabinets/queries      -> PARTIAL mock: override listCabinets only.
 *  - @/lib/api/authorization (requireRole), @/lib/api/response (apiError),
 *    @/lib/cabinets/schemas (Zod) are used REAL so the gate/status assertions
 *    are meaningful (deviation from spec §5 one-liner — see plan R3).
 *
 * NOT a Runtime Acceptance check — vitest mocks the Workers boundary. §8.A is a
 * Sprint 6 deliverable (green route mocks != working edge, drawings-500 #304).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { CabinetRow } from "@/lib/cabinets/types";

// --- Mocks (hoisted above imports) ---

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/cabinets/import-export", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/cabinets/import-export")
  >("@/lib/cabinets/import-export");
  return { ...actual, importCabinets: vi.fn() };
});

vi.mock("@/lib/cabinets/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/cabinets/queries")>(
    "@/lib/cabinets/queries",
  );
  return { ...actual, listCabinets: vi.fn() };
});

import { POST } from "@/app/api/v1/cabinets/import/route";
import { GET } from "@/app/api/v1/cabinets/export/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  importCabinets,
  CABINET_EXPORT_HEADERS,
} from "@/lib/cabinets/import-export";
import { listCabinets } from "@/lib/cabinets/queries";

const mockAuth = vi.mocked(authenticateRequest);
const mockImportCabinets = vi.mocked(importCabinets);
const mockListCabinets = vi.mocked(listCabinets);

// --- CF context mock ---

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

// --- Auth helpers ---

const TENANT = {
  id: "ebatt",
  domain: "ebatt.ai",
  corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai",
  name: "eBatt.ai",
  displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>",
  replyToEmail: "support@ebatt.ai",
  stripeProductPrefix: "eBatt.ai",
  sourceSite: "ebatt.ai",
};

function authAs(role: UserRole, userId: string): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: "admin@ebatt.ai",
      tenantId: "ebatt",
      role,
      rateLimitTier: "enterprise",
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff: true,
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

// --- Request builders ---

const IMPORT_URL = "http://localhost/api/v1/cabinets/import";
const EXPORT_URL = "http://localhost/api/v1/cabinets/export";
const SAMPLE_CSV = "name,category,width_mm,height_mm,depth_mm\nA,telecom,600,2000,600";

function multipartReq(csv: string): NextRequest {
  const fd = new FormData();
  fd.append("file", new Blob([csv], { type: "text/csv" }), "cabinets.csv");
  return new NextRequest(IMPORT_URL, { method: "POST", body: fd });
}

function rawReq(csv: string): NextRequest {
  return new NextRequest(IMPORT_URL, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: csv,
  });
}

function exportReq(qs = ""): NextRequest {
  return new NextRequest(`${EXPORT_URL}${qs}`, { method: "GET" });
}

// --- Fixtures ---

const SUCCESS_RESULT = {
  type: "cabinets" as const,
  totalRows: 2,
  imported: 1,
  updated: 1,
  skipped: 0,
  errors: [],
  ignoredReviewStatus: 0,
};

const CABINET_FIXTURE: CabinetRow = {
  id: "cab-telecom-abc123",
  name: "Vertiv NetSure 700",
  category: "telecom",
  width_mm: 600,
  height_mm: 2000,
  depth_mm: 600,
  wall_thickness_mm: 2,
  door_type: "single",
  nema_rating: "NEMA 3R",
  description: "Indicative — from public datasheet family.",
  sort_order: 1,
  created_at: "2026-07-05T00:00:00Z",
  compartments: 1,
  divider_thickness_mm: 0,
  manufacturer_id: null,
  ip_rating: "IP55",
  weight_capacity_per_shelf_kg: 200,
  max_total_load_kg: 800,
  internal_width_mm: 580,
  internal_depth_mm: 580,
  internal_height_mm: 1900,
  plinth_height_mm: 100,
  top_vent_height_mm: 50,
  electronics_height_mm: 0,
  door_config: "single_front",
  mounting_type: "floor_standing",
  is_open_frame: 0,
  tier_count: null,
  tier_spacing_mm: null,
  tier_depth_positions: null,
  seismic_rating: null,
  max_load_per_tier_kg: null,
  frame_material: null,
  frame_weight_kg: null,
  review_status: "unreviewed" as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
});

afterEach(() => {
  clearCfContext();
});

describe("POST /api/v1/cabinets/import", () => {
  it("case 1: returns 401 when unauthenticated", async () => {
    authFail(401);
    const res = await POST(rawReq(SAMPLE_CSV));
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
  });

  it("case 2: returns 403 for a non-admin and never reaches importCabinets", async () => {
    authAs("user", "u-nonadmin");
    const res = await POST(rawReq(SAMPLE_CSV));
    expect(res.status).toBe(403);
    expect((await res.json()).error.type).toBe("authorization_error");
    expect(mockImportCabinets).not.toHaveBeenCalled();
  });

  it("case 3: admin multipart file upload succeeds (200, result passed through)", async () => {
    authAs("admin", "u-admin-multipart");
    mockImportCabinets.mockResolvedValue(SUCCESS_RESULT);
    const res = await POST(multipartReq(SAMPLE_CSV));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.imported).toBe(1);
    expect(body.result.updated).toBe(1);
    expect(mockImportCabinets).toHaveBeenCalledTimes(1);
  });

  it("case 4: admin raw text/csv body succeeds (200)", async () => {
    authAs("admin", "u-admin-raw");
    mockImportCabinets.mockResolvedValue(SUCCESS_RESULT);
    const res = await POST(rawReq(SAMPLE_CSV));
    expect(res.status).toBe(200);
    expect((await res.json()).result.imported).toBe(1);
  });

  it("case 5: 6th import in the window is rate-limited (429)", async () => {
    authAs("admin", "u-ratelimit");
    mockImportCabinets.mockResolvedValue(SUCCESS_RESULT);
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 6; i++) {
      last = await POST(rawReq(SAMPLE_CSV));
      statuses.push(last.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect((await last!.json()).error.type).toBe("rate_limit_exceeded");
  });

  it("case 6: empty body is rejected (400)", async () => {
    authAs("admin", "u-admin-empty");
    const res = await POST(rawReq(""));
    expect(res.status).toBe(400);
    expect((await res.json()).error.type).toBe("validation_error");
    expect(mockImportCabinets).not.toHaveBeenCalled();
  });

  it("case 7: missing CF context returns 503", async () => {
    clearCfContext();
    const res = await POST(rawReq(SAMPLE_CSV));
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
  });
});

describe("GET /api/v1/cabinets/export", () => {
  it("case 8: returns 401 when unauthenticated", async () => {
    authFail(401);
    const res = await GET(exportReq());
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
  });

  it("case 9: authenticated export returns the real CSV contract", async () => {
    authAs("user", "u-export");
    mockListCabinets.mockResolvedValue([CABINET_FIXTURE]);
    const res = await GET(exportReq());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(
      /attachment; filename="ebatt-cabinets-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    const firstLine = (await res.text()).split("\n")[0].replace(/\r$/, "");
    expect(firstLine).toBe(CABINET_EXPORT_HEADERS.join(","));
  });

  it("case 10: valid ?category filters; invalid category is rejected (400)", async () => {
    authAs("user", "u-export-cat");
    mockListCabinets.mockResolvedValue([]);
    const okRes = await GET(exportReq("?category=telecom"));
    expect(okRes.status).toBe(200);
    expect(mockListCabinets).toHaveBeenCalledTimes(1);
    expect(mockListCabinets.mock.calls[0][1]).toBe("telecom");

    mockListCabinets.mockClear();
    const badRes = await GET(exportReq("?category=bogus"));
    expect(badRes.status).toBe(400);
    expect((await badRes.json()).error.type).toBe("validation_error");
    expect(mockListCabinets).not.toHaveBeenCalled();
  });
});
