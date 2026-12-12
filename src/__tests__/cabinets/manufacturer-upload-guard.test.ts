/**
 * EBATT-297 Sprint 5 — manufacturer-upload open-frame rejection guard
 * (spec §5 S5, plan Phase 2 cases 1-5).
 *
 * Route-level tests through the REAL parseCabinetCsv Zod chain (incl. the
 * Sprint-4 .superRefine gate) with auth + pending-queries mocked. Each case
 * uses a DISTINCT manufacturerUserId: the route's rate limiter is a
 * module-scoped Map (3/hour per id) and vitest does not reset module state
 * between cases in a file.
 *
 * NOT a Runtime Acceptance check — §8.A is scripts/verify-rack-catalog-runtime.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: vi.fn(),
}));
vi.mock("@/lib/cabinets/pending-queries", () => ({
  insertPendingCabinet: vi.fn(),
}));

import { POST } from "@/app/api/v1/manufacturer/cabinets/upload/route";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { insertPendingCabinet } from "@/lib/cabinets/pending-queries";

const mockAuth = vi.mocked(authenticateManufacturerRequest);
const mockInsert = vi.mocked(insertPendingCabinet);

const cfKey = Symbol.for("__cloudflare-context__") as unknown as string;
const originalCtx = (globalThis as Record<string, unknown>)[cfKey];

function authAs(manufacturerUserId: string): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      manufacturerId: 1,
      manufacturerUserId,
      email: "guard-test@vendor.example",
      role: "admin",
      sessionId: "sess-guard-test",
    },
  });
}

function upload(csv: string): Promise<Response> {
  return POST(
    new NextRequest("http://localhost/api/v1/manufacturer/cabinets/upload", {
      method: "POST",
      body: csv,
      headers: { "content-type": "text/csv" },
    }),
  );
}

const RACK_HEADERS =
  "name,category,width_mm,height_mm,depth_mm,is_open_frame,tier_count,tier_spacing_mm,tier_depth_positions,max_load_per_tier_kg,frame_weight_kg";
const ENCLOSED_ROW = "Test Enclosed,telecom,600,2000,600,,,,,,";
const VALID_RACK_ROW =
  'Test Rack 2T,substation,2000,1200,500,1,2,400,"[1,1]",1800,90';

describe("POST /api/v1/manufacturer/cabinets/upload — open-frame guard (EBATT-297 S5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as Record<string, unknown>)[cfKey] = { env: { DB: {} } };
    mockInsert.mockResolvedValue("pending-test-id");
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>)[cfKey] = originalCtx;
  });

  it("case 1: mixed file — enclosed row imports, rack row becomes a per-row error", async () => {
    authAs("mfr-user-guard-1");
    const res = await upload(
      [RACK_HEADERS, ENCLOSED_ROW, VALID_RACK_ROW].join("\n"),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.imported).toBe(1);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockInsert.mock.calls[0][1].name).toBe("Test Enclosed");
    expect(data.result.errors).toHaveLength(1);
    expect(data.result.errors[0]).toMatchObject({
      row: 2,
      field: "is_open_frame",
    });
    expect(data.result.errors[0].message).toContain(
      "rack submissions are not yet supported",
    );
  });

  it("case 2: all-racks file → 422, nothing staged", async () => {
    authAs("mfr-user-guard-2");
    const res = await upload([RACK_HEADERS, VALID_RACK_ROW].join("\n"));
    const data = await res.json();

    expect(res.status).toBe(422);
    expect(data.error.type).toBe("validation_error");
    expect(data.error.message).toBe("All rows failed validation");
    expect(mockInsert).not.toHaveBeenCalled();
    expect(data.error.details.errors[0].field).toBe("is_open_frame");
  });

  it("case 3: enclosed-only EBATT-295-era file (no rack columns) imports unchanged", async () => {
    authAs("mfr-user-guard-3");
    const res = await upload(
      [
        "name,category,width_mm,height_mm,depth_mm",
        "Enclosed A,telecom,600,2000,600",
        "Enclosed B,substation,800,2100,600",
      ].join("\n"),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.imported).toBe(2);
    expect(data.result.errors).toHaveLength(0);
    expect(mockInsert).toHaveBeenCalledTimes(2);
  });

  it("case 4: row-number reconstruction — Zod error row 1, guard error row 2", async () => {
    authAs("mfr-user-guard-4");
    const res = await upload(
      [
        RACK_HEADERS,
        "Bad Width,telecom,10,2000,600,,,,,,",
        VALID_RACK_ROW,
      ].join("\n"),
    );
    const data = await res.json();

    // enclosed rows empty + errors present → 422 path, not 200
    expect(res.status).toBe(422);
    expect(mockInsert).not.toHaveBeenCalled();
    const errors = data.error.details.errors as Array<{
      row: number;
      field: string;
      message: string;
    }>;
    const zodError = errors.find((e) => e.field === "width_mm");
    expect(zodError?.row).toBe(1);
    const guardError = errors.find((e) => e.field === "is_open_frame");
    expect(guardError?.row).toBe(2);
    expect(guardError?.message).toContain(
      "rack submissions are not yet supported",
    );
  });

  it("case 5: malformed rack row is rejected by the superRefine gate, not the guard", async () => {
    authAs("mfr-user-guard-5");
    const res = await upload(
      [RACK_HEADERS, 'Malformed Rack,substation,2000,1200,500,1,,400,,1800,90'].join(
        "\n",
      ),
    );
    const data = await res.json();

    expect(res.status).toBe(422);
    expect(mockInsert).not.toHaveBeenCalled();
    const errors = data.error.details.errors as Array<{
      row: number;
      field: string;
      message: string;
    }>;
    const refineError = errors.find((e) => e.field === "tier_count");
    expect(refineError?.message).toContain("required when is_open_frame=1");
    expect(
      errors.some((e) => e.message.includes("rack submissions are not yet supported")),
    ).toBe(false);
  });
});
