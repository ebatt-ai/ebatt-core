/**
 * Route tests for POST /api/v1/publisher/standard-systems/upload (EBATT-671
 * Sprint 4, plan T1–T11): auth, the A3 custodian order, the capability guard,
 * mode/hash validation, body bounding (A5), parsing and every outcome mapping.
 * Mock boundary (the import-route.test.ts precedent): authenticateRequest and
 * runPublisherUpsert only; the guard, parsers and envelope run for real. Each
 * case uses a distinct userId — the confirm limiter is module-level state.
 * Green mocks are not edge evidence: the Tester runs the 401 smoke on a real
 * preview (drawings-500 class, #304).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/dc-systems/publisher-upsert", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dc-systems/publisher-upsert")>(
    "@/lib/dc-systems/publisher-upsert",
  );
  return { ...actual, runPublisherUpsert: vi.fn() };
});

import { POST } from "@/app/api/v1/publisher/standard-systems/upload/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  runPublisherUpsert,
  type PublisherUpsertOutcome,
  type PublisherUpsertResult,
} from "@/lib/dc-systems/publisher-upsert";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockUpsert = vi.mocked(runPublisherUpsert);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: mockDb } };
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

const KERERU = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };
const CUSTODIAN = { id: OPERATOR_ORG_ID, slug: "ebatt", kind: "operator" as const, name: "eBatt.ai" };

interface AuthOptions {
  userId: string;
  org?: typeof KERERU | typeof CUSTODIAN | null;
  role?: MembershipRole | null;
  capabilities?: Capability[];
  isOperatorStaff?: boolean;
}

function authAs(options: AuthOptions): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: options.userId,
      email: "publisher@kereru.example",
      tenantId: "ebatt",
      role: "user" as UserRole,
      rateLimitTier: "pro",
      actor: {
        org: options.org === undefined ? KERERU : options.org,
        membershipRole: options.role === undefined ? "admin" : options.role,
        projectAccess: "all",
        canSeeCost: false,
        capabilities: options.capabilities ?? ["C1"],
        isOperatorStaff: options.isOperatorStaff ?? false,
      },
    },
    tenant: TENANT,
  });
}

function authFail(status: 401 | 403 | 429 = 401): void {
  mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status });
}

const UPLOAD_URL = "http://localhost/api/v1/publisher/standard-systems/upload";

const CSV_HEADER =
  "system_code,battery_voltage,charger_amps,battery_capacity_amp_hours," +
  "charger_enclosure_height_mm,charger_enclosure_width_mm,charger_enclosure_depth_mm," +
  "charger_enclosure_description,battery_enclosure_height_mm,battery_enclosure_width_mm," +
  "battery_enclosure_depth_mm,battery_enclosure_description,charger_input_supply," +
  "charger_input_mcb_poles_count,charger_input_mcb_poles_rating,vendor_description," +
  "country_of_origin,origin_lat_lng,total_price,currency_type";
const CSV_ROW =
  'PB-1,48,100,200,2100,800,800,Floor-standing,2100,1200,800,Battery cabinet,' +
  '3,3,32,Kereru Power,New Zealand,"1.342051, 103.942513",1000,AUD';
const CSV = `${CSV_HEADER}\n${CSV_ROW}`;

const JSON_ROW = {
  system_code: "PB-1",
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1000,
  currency_type: "AUD",
};

function request(
  qs: string,
  body: string | undefined = CSV,
  contentType = "text/csv",
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`${UPLOAD_URL}${qs}`, {
    method: "POST",
    headers: { "content-type": contentType, ...headers },
    body,
  });
}

const HEX_A = "a".repeat(64);
const HEX_B = "b".repeat(64);

const RESULT: PublisherUpsertResult = {
  mode: "preview",
  orgId: "org_kereru",
  dataVintage: "2026",
  counts: { new: 1, changed: 0, unchanged: 0, withdrawn: 0 },
  diff: { new: [], changed: [], unchanged: [], withdrawn: [] },
  warnings: [],
  firstPublication: true,
  previewHash: HEX_A,
  written: false,
  applied: null,
};

const previewOk = (): PublisherUpsertOutcome => ({ ok: true, result: RESULT });

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
});

afterEach(() => {
  clearCfContext();
});

describe("POST /api/v1/publisher/standard-systems/upload", () => {
  it("T1: refuses unauthenticated, uncapable, viewer and custodian callers without any upsert", async () => {
    authFail(401);
    expect((await POST(request("?mode=preview&data_vintage=2026"))).status).toBe(401);

    authAs({ userId: "u-t1-noc1", capabilities: [] });
    let res = await POST(request("?mode=preview&data_vintage=2026"));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("does not hold capability C1");

    authAs({ userId: "u-t1-viewer", role: "viewer" });
    res = await POST(request("?mode=preview&data_vintage=2026"));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe(
      "This action requires the owner or admin role in Kereru Power.",
    );

    // No C1: the custodian message is then only reachable when the A3 check
    // runs before the capability guard (L1).
    authAs({
      userId: "u-t1-custodian",
      org: CUSTODIAN,
      role: "owner",
      capabilities: [],
      isOperatorStaff: true,
    });
    res = await POST(request("?mode=preview&data_vintage=2026"));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("POST /api/v1/dc-systems/import");

    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("T2: validates mode and the confirm hash", async () => {
    authAs({ userId: "u-t2-mode" });
    let res = await POST(request("?data_vintage=2026"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("mode must be preview or confirm");

    res = await POST(request("?mode=delete&data_vintage=2026"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("mode must be preview or confirm");

    res = await POST(request("?mode=confirm&data_vintage=2026"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("previewHash");

    res = await POST(request(`?mode=confirm&previewHash=${"a".repeat(63)}&data_vintage=2026`));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("previewHash");
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("T3: requires a valid CSV vintage and a non-empty body", async () => {
    authAs({ userId: "u-t3-vintage" });
    let res = await POST(request("?mode=preview"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("data_vintage is required");

    res = await POST(request("?mode=preview&data_vintage=26"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe('data_vintage must be "YYYY" or "YYYY-YYYY"');

    res = await POST(request("?mode=preview&data_vintage=2026", ""));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Request body is empty");
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("T4: refuses a declared and an actual body over 1 MB before parse", async () => {
    authAs({ userId: "u-t4-size" });
    let res = await POST(
      request("?mode=preview&data_vintage=2026", CSV, "text/csv", {
        "content-length": "2000000",
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Upload exceeds 1 MB");

    res = await POST(request("?mode=preview&data_vintage=2026", "x".repeat(1_048_577)));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Upload exceeds 1 MB");
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("T5: a CSV row error is a 400 with details.errors and no upsert", async () => {
    authAs({ userId: "u-t5-csv-error" });
    const res = await POST(request("?mode=preview&data_vintage=2026", "system_code\nPB-1"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Validation failed — nothing written");
    expect(body.error.details.errors.length).toBeGreaterThan(0);
    expect(body.error.details.totalRows).toBe(1);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("T6: validates the JSON body and forwards the body's vintage with scope rows", async () => {
    authAs({ userId: "u-t6-json" });
    let res = await POST(
      request("?mode=preview&data_vintage=1999", JSON.stringify({ row: JSON_ROW }), "application/json"),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("dataVintage is required (YYYY or YYYY-YYYY)");

    res = await POST(request("?mode=preview", "not json", "application/json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Body must be JSON { dataVintage, row }");

    mockUpsert.mockResolvedValueOnce(previewOk());
    res = await POST(
      request(
        "?mode=preview&data_vintage=1999",
        JSON.stringify({ dataVintage: "2025", row: JSON_ROW }),
        "application/json",
      ),
    );
    expect(res.status).toBe(200);
    expect(mockUpsert).toHaveBeenCalledWith(mockDb, {
      orgId: "org_kereru",
      userId: "u-t6-json",
      rows: expect.any(Array),
      scope: "rows",
      dataVintage: "2025",
      mode: "preview",
      previewHash: undefined,
    });
  });

  it("T7: refuses multipart/form-data", async () => {
    authAs({ userId: "u-t7-multipart" });
    const res = await POST(
      request("?mode=preview&data_vintage=2026", CSV, "multipart/form-data; boundary=x"),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("Send text/csv");
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("T8: a stale preview is 409 with the fresh hash", async () => {
    authAs({ userId: "u-t8-stale" });
    mockUpsert.mockResolvedValueOnce({ ok: false, kind: "stale_preview", previewHash: HEX_B });
    const res = await POST(
      request(`?mode=confirm&previewHash=${HEX_A}&data_vintage=2026`),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.previewHash).toBe(HEX_B);
  });

  it("T9: maps forbidden, conflict, incomplete and a throw", async () => {
    authAs({ userId: "u-t9-outcomes" });
    mockUpsert.mockResolvedValueOnce({ ok: false, kind: "forbidden" });
    let res = await POST(request(`?mode=confirm&previewHash=${HEX_A}&data_vintage=2026`));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("nothing written");

    mockUpsert.mockResolvedValueOnce({ ok: false, kind: "conflict", reason: "state" });
    res = await POST(request(`?mode=confirm&previewHash=${HEX_A}&data_vintage=2026`));
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.reason).toBe("state");

    mockUpsert.mockResolvedValueOnce({
      ok: false,
      kind: "incomplete",
      applied: {
        inserted: 1, rewritten: 0, superseded: 0, withdrawn: 0,
        writtenStatus: "pending_review", complete: false,
      },
    });
    res = await POST(request(`?mode=confirm&previewHash=${HEX_A}&data_vintage=2026`));
    expect(res.status).toBe(409);
    const incomplete = await res.json();
    expect(incomplete.error.message).not.toContain("nothing written");
    expect(incomplete.error.details.applied.complete).toBe(false);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockUpsert.mockRejectedValueOnce(new Error("D1 exploded"));
    res = await POST(request(`?mode=confirm&previewHash=${HEX_A}&data_vintage=2026`));
    expect(res.status).toBe(500);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("T10: the 21st confirm by one user is 429 and previews are never limited", async () => {
    const userId = "u-t10-limiter";
    authAs({ userId });
    mockUpsert.mockResolvedValue(previewOk());
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await POST(
        request(`?mode=confirm&previewHash=${HEX_A}&data_vintage=2026`),
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 20)).toEqual(Array(20).fill(200));
    expect(statuses[20]).toBe(429);

    const previewStatuses: number[] = [];
    for (let i = 0; i < 25; i++) {
      const res = await POST(request("?mode=preview&data_vintage=2026"));
      previewStatuses.push(res.status);
    }
    expect(previewStatuses).toEqual(Array(25).fill(200));
  });

  it("T11: a successful CSV preview returns the result with standard EBATT-671", async () => {
    authAs({ userId: "u-t11-csv" });
    mockUpsert.mockResolvedValueOnce(previewOk());
    const res = await POST(request("?mode=preview&data_vintage=2026"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.metadata.standard).toBe("EBATT-671");
    expect(body.result.written).toBe(false);
    expect(mockUpsert).toHaveBeenCalledWith(mockDb, {
      orgId: "org_kereru",
      userId: "u-t11-csv",
      rows: expect.any(Array),
      scope: "range",
      dataVintage: "2026",
      mode: "preview",
      previewHash: undefined,
    });
  });

  it("T12: basis_missing is 400 naming the fields on preview and confirm (EBATT-725)", async () => {
    authAs({ userId: "u-t12-basis" });
    const errors = (
      ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"] as const
    ).map((field) => ({
      row: 1,
      systemCode: "PB-1",
      field,
      message: `${field} is required on a new or changed row (OD-39)`,
    }));
    for (const qs of [
      "?mode=preview&data_vintage=2026",
      `?mode=confirm&previewHash=${HEX_A}&data_vintage=2026`,
    ]) {
      mockUpsert.mockResolvedValueOnce({ ok: false, kind: "basis_missing", errors });
      const res = await POST(request(qs));
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.type).toBe("validation_error");
      for (const field of ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"]) {
        expect(body.error.message).toContain(field);
      }
      expect(body.error.message).toContain("PB-1");
      expect(body.error.message).not.toContain("only part of the confirmed change");
      expect(body.error.details.errors.map((e: { field: string }) => e.field)).toEqual([
        "capacity_rate_hours",
        "end_cell_voltage",
        "capacity_ref_temp_c",
      ]);
    }
  });
});
