/**
 * EBATT-718 Sprint 2, SPEC §5 Sprint 2 cases 6–8: GET /api/v1/admin/catalogue/battery-compare.
 *
 * The route, `load.ts`, the real in-memory SQLite adapter and the extraction schemas stay real; only
 * `authenticateRequest` is mocked, so case 8's SELECT-only assertion covers the three statements the
 * request actually prepares. A5: this file builds `datasheet_extractions` itself from migration
 * 0010's CREATE TABLE block; neither shared harness is edited.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));

import { GET } from "../route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { createReviewDb } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import type { BatteryComparison } from "@/lib/datasheet-compare/types";

const mockAuth = vi.mocked(authenticateRequest);

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;
const URL_UNDER_TEST = "http://localhost/api/v1/admin/catalogue/battery-compare";
const MIGRATION_0010 = join(process.cwd(), "migrations", "0010_datasheet-extractions.sql");

/** A5: the extraction table, built locally from its migration's CREATE TABLE block. */
function applyExtractionsDdl(db: ReturnType<typeof createReviewDb>["db"]): void {
  const source = readFileSync(MIGRATION_0010, "utf-8");
  const start = source.indexOf("CREATE TABLE datasheet_extractions (");
  const end = source.indexOf(") STRICT;", start);
  if (start < 0 || end < 0) throw new Error("datasheet_extractions CREATE TABLE block not found in migration 0010");
  db.exec(source.slice(start, end + ") STRICT;".length));
}

function cfEnv(env: Record<string, unknown>): void {
  cfGlobal[CF_CONTEXT] = { env };
}

type AuthOptions = {
  role?: "user" | "admin";
  authMethod?: "session" | "api_key";
  operator?: "yes" | "no" | "absent";
};

function authResult(options: AuthOptions = {}): AuthResult {
  const { role = "admin", authMethod = "session", operator = "yes" } = options;
  return {
    success: true,
    context: {
      authMethod,
      userId: "u-op",
      email: "op@example.test",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      ...(operator === "yes" ? { actor: { isOperatorStaff: true } } : operator === "no" ? { actor: { isOperatorStaff: false } } : {}),
    },
    tenant: { id: "ebatt" },
  } as unknown as AuthResult;
}

function request(query: string): NextRequest {
  return new NextRequest(`${URL_UNDER_TEST}${query}`);
}

interface EnvelopeBody {
  success: boolean;
  result?: BatteryComparison;
  error: { type: string; message: string; details?: { issues?: Array<{ path: string; message: string }>; models?: string[] } };
  metadata?: { standard?: string };
}

function bodyOf(response: Response): Promise<EnvelopeBody> {
  return response.json() as Promise<EnvelopeBody>;
}

function readingJson(model: string): string {
  return JSON.stringify({
    manufacturer: { name: "Enersys" },
    batteries: [
      {
        model_name: model,
        product_range: "S-series",
        chemistry: "VRLA",
        nominal_voltage: 12,
        cell_count: 6,
        nominal_capacity_ah: 200,
        weight_kg: 60,
        length_mm: 500,
        width_mm: 200,
        height_mm: 250,
        source_page: 2,
      },
    ],
    dischargeRates: [
      { model_name: model, end_voltage_vpc: 1.8, duration_minutes: 60, amps: model === "S512/100" ? 42 : 5, source_page: 2 },
      { model_name: model, end_voltage_vpc: 1.8, duration_minutes: 120, amps: 20, source_page: 2 },
      { model_name: model, end_voltage_vpc: 1.8, duration_minutes: 180, amps: 13, source_page: 2 },
      { model_name: model, end_voltage_vpc: 1.75, duration_minutes: 240, amps: 10, source_page: 2 },
      { model_name: model, end_voltage_vpc: 1.7, duration_minutes: 300, amps: 8, source_page: 2 },
      { model_name: model, end_voltage_vpc: 1.67, duration_minutes: 600, amps: 4, source_page: 2 },
    ],
    confidence: 0.9,
    warnings: [],
    pageCount: 4,
  });
}

function seed(db: ReturnType<typeof createReviewDb>["db"]): void {
  const valid = readingJson("S512/100");
  db.exec(`
    INSERT INTO manufacturers (id, name, vendor_type) VALUES (7180000, 'Enersys', 'battery');
    INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
      cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years,
      capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c)
    VALUES (7180001, 7180000, 'S512/100', 'S-series', 'VRLA', 12, 6, 200, 60, 500, 200, 250, 12, 10, 1.8, 25);
    INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES
      (7180001, 1.8, 60, 40),
      (7180001, 1.8, 120, 20),
      (7180001, 1.8, 180, 13),
      (7180001, 1.75, 240, 10),
      (7180001, 1.7, 300, 8),
      (7180001, 1.67, 600, 4);
    INSERT INTO datasheet_extractions (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count,
      extraction_model, extraction_confidence, status, extracted_data_json)
    VALUES
      (7180001, 7180000, 'datasheets/7180001.pdf', 'enersys.pdf', 1024, 4, 'claude', 0.9, 'review', '${valid}'),
      (7180003, 7180000, 'datasheets/7180003.pdf', 'pending.pdf', 1024, NULL, 'claude', NULL, 'extracting', NULL),
      (7180004, 7180000, 'datasheets/7180004.pdf', 'broken.pdf', 1024, NULL, 'claude', NULL, 'review', '{"'),
      (7180005, 7180000, 'datasheets/7180005.pdf', 'wrong.pdf', 1024, NULL, 'claude', NULL, 'review', '{"manufacturer":{}}'),
      (7180006, 7180000, 'datasheets/7180006.pdf', 'other.pdf', 1024, 4, 'claude', 0.9, 'review', '${readingJson("Other Model")}');
  `);
}

let sqlite: ReturnType<typeof createReviewDb>;

beforeEach(() => {
  sqlite = createReviewDb();
  applyExtractionsDdl(sqlite.db);
  seed(sqlite.db);
  sqlite.issued.length = 0;
  mockAuth.mockResolvedValue(authResult());
  cfEnv({ DB: sqlite.d1 });
});

afterEach(() => {
  sqlite.db.close();
  delete cfGlobal[CF_CONTEXT];
  vi.clearAllMocks();
});

describe("GET /api/v1/admin/catalogue/battery-compare — refusals", () => {
  it("should answer 503 when the CF context or DB binding is missing", async () => {
    delete cfGlobal[CF_CONTEXT];
    expect((await GET(request("?batteryId=7180001&extractionId=7180001"))).status).toBe(503);

    cfEnv({});
    const noDb = await GET(request("?batteryId=7180001&extractionId=7180001"));
    expect(noDb.status).toBe(503);
    expect((await bodyOf(noDb)).error.type).toBe("internal_error");
    expect(sqlite.issued).toEqual([]);
  });

  it("should return the authentication error on a 401", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await GET(request("?batteryId=7180001&extractionId=7180001"));
    expect(response.status).toBe(401);
    expect((await bodyOf(response)).error.type).toBe("authentication_error");
    expect(sqlite.issued).toEqual([]);
  });

  it("should refuse a role user, a non-operator admin and an API-key admin", async () => {
    mockAuth.mockResolvedValue(authResult({ role: "user" }));
    expect((await GET(request("?batteryId=7180001&extractionId=7180001"))).status).toBe(403);

    for (const operator of ["absent", "no"] as const) {
      mockAuth.mockResolvedValue(authResult({ operator }));
      const response = await GET(request("?batteryId=7180001&extractionId=7180001"));
      expect(response.status).toBe(403);
      expect((await bodyOf(response)).error.message).toBe(OPERATOR_ONLY_ERROR);
    }

    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key" }));
    const apiKey = await GET(request("?batteryId=7180001&extractionId=7180001"));
    expect(apiKey.status).toBe(403);
    expect((await bodyOf(apiKey)).error.message).toContain("signed-in operator session");
    expect(sqlite.issued).toEqual([]);
  });

  it("should answer 400 with issues for every malformed query", async () => {
    for (const query of ["?batteryId=01&extractionId=1", "?batteryId=1&extractionId=0", "?batteryId=1&extractionId=1&extra=1"]) {
      const response = await GET(request(query));
      expect(response.status).toBe(400);
      const body = await bodyOf(response);
      expect(body.error.type).toBe("validation_error");
      expect(body.error.message).toBe("Invalid battery comparison query");
      expect(body.error.details?.issues?.length ?? 0).toBeGreaterThan(0);
    }
    expect(sqlite.issued).toEqual([]);
  });
});

describe("GET /api/v1/admin/catalogue/battery-compare — outcomes", () => {
  it("should answer 404 for an unknown battery and an unknown extraction", async () => {
    const noBattery = await GET(request("?batteryId=9999999&extractionId=7180001"));
    expect(noBattery.status).toBe(404);
    expect((await bodyOf(noBattery)).error.message).toBe("Battery not found");

    const noExtraction = await GET(request("?batteryId=7180001&extractionId=9999999"));
    expect(noExtraction.status).toBe(404);
    expect((await bodyOf(noExtraction)).error.message).toBe("Extraction not found");
  });

  it("should answer 409 when the extraction has no machine reading", async () => {
    const response = await GET(request("?batteryId=7180001&extractionId=7180003"));
    expect(response.status).toBe(409);
    expect((await bodyOf(response)).error.message).toBe("Extraction 7180003 has no machine reading (status extracting)");
  });

  it("should answer 422 for a malformed and for a schema-mismatched stored reading", async () => {
    for (const extractionId of [7180004, 7180005]) {
      const response = await GET(request(`?batteryId=7180001&extractionId=${extractionId}`));
      expect(response.status).toBe(422);
      expect((await bodyOf(response)).error.message).toContain(
        `Extraction ${extractionId}'s stored reading does not match the extraction schema: `,
      );
    }
  });

  it("should answer 422 with the reading's model list when no single model matches", async () => {
    const response = await GET(request("?batteryId=7180001&extractionId=7180006"));
    expect(response.status).toBe(422);
    const body = await bodyOf(response);
    expect(body.error.message).toBe("The machine reading has no single model named S512/100");
    expect(body.error.details?.models).toEqual(["Other Model"]);
  });

  it("should return the full comparison", async () => {
    const response = await GET(request("?batteryId=7180001&extractionId=7180001"));
    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    const comparison = body.result;
    if (comparison === undefined) throw new Error("expected a comparison result");

    expect(comparison.summary).toBe("1 difference found by the machine reading; 4 values it did not read");
    expect(comparison.label).toBe("Machine-read from the datasheet and unverified");
    expect(comparison.extractedModel).toBe("S512/100");
    expect(comparison.counts.fields).toEqual({ differs: 0, missing: 4, extractedOnly: 0, equal: 11 });
    expect(comparison.counts.cells).toEqual({ differs: 1, missing: 0, extractedOnly: 0, equal: 5 });
    expect(comparison.cells[0].verdict).toBe("differs");
    expect(comparison.cells[0].storedAmps).toBe(40);
    expect(comparison.cells[0].extractedAmps).toBe(42);
    expect(comparison.fields.slice(0, 4).map((field) => field.verdict)).toEqual(["missing", "missing", "missing", "missing"]);
    expect(comparison.fields.slice(0, 4).map((field) => field.column)).toEqual([
      "design_life_years",
      "capacity_rate_hours",
      "end_cell_voltage",
      "capacity_ref_temp_c",
    ]);
    expect(body.metadata?.standard).toBe("EBATT-718");
  });

  it("should prepare only SELECT statements on the 200 path", async () => {
    sqlite.issued.length = 0;
    const response = await GET(request("?batteryId=7180001&extractionId=7180001"));
    expect(response.status).toBe(200);
    expect(sqlite.issued).toHaveLength(3);
    for (const sql of sqlite.issued) {
      expect(sql.trim().toUpperCase().startsWith("SELECT")).toBe(true);
    }
  });
});
