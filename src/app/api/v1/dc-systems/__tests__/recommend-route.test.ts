/**
 * Characterisation tests for POST /api/v1/dc-systems/recommend (EBATT-677
 * Sprint 1, plan Phase 1.1 / spec test 4). Committed BEFORE the pipeline moves
 * to `@/lib/dc-systems/recommend-service` (A3) and must pass unedited after that
 * extraction: the mock boundary is module-level (`queries`, `engine`,
 * `auth-middleware`) so the same mocks reach the old inline route and the new
 * service, which import the same specifiers.
 *
 * Cases: 503 no DB, 401 auth, 400 invalid JSON, 400 Zod-with-issues, 400
 * DcSystemEngineError, the full 200 payload (keys pinned in order) and the 500
 * envelope + log line on an unexpected throw.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { DcSystemCandidateRow } from "@/lib/dc-systems/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/dc-systems/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dc-systems/queries")>(
    "@/lib/dc-systems/queries",
  );
  return { ...actual, prefilterCandidateDcSystems: vi.fn() };
});
vi.mock("@/lib/calculations/server/dc-system/engine", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/calculations/server/dc-system/engine")
  >("@/lib/calculations/server/dc-system/engine");
  return { ...actual, computeDcSystemDemand: vi.fn(actual.computeDcSystemDemand) };
});

import { POST } from "@/app/api/v1/dc-systems/recommend/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  computeDcSystemDemand,
  DcSystemEngineError,
} from "@/lib/calculations/server/dc-system/engine";
import { prefilterCandidateDcSystems } from "@/lib/dc-systems/queries";

const mockAuth = vi.mocked(authenticateRequest);
const mockPrefilter = vi.mocked(prefilterCandidateDcSystems);
const mockDemand = vi.mocked(computeDcSystemDemand);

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

function authOk(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "u-recommend",
      email: "user@ebatt.example",
      tenantId: "ebatt",
      role: "user" as UserRole,
      rateLimitTier: "pro",
    },
    tenant: TENANT,
  });
}

const RECOMMEND_URL = "http://localhost/api/v1/dc-systems/recommend";

const VALID_BODY = {
  calculation: {
    nominalBatteryVoltage: 48,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 85,
    rechargeRatePercent: 10,
    loads: [
      { isContinuous: true, powerWatts: 1000, durationMinutes: 60 },
      { isContinuous: false, powerWatts: 500, durationMinutes: 10 },
    ],
  },
  landedCostCurrency: "USD",
};

function request(body: unknown = VALID_BODY): NextRequest {
  return new NextRequest(RECOMMEND_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Seeded custodian row shape (0063 + 0090). One fixture has a malformed
 *  origin, so it is skipped by the row mapper and counted. */
function makeCandidateRow(overrides: Partial<DcSystemCandidateRow> = {}): DcSystemCandidateRow {
  return {
    id: 1001,
    battery_voltage: 48,
    charger_amps: 200,
    battery_capacity_amp_hours: 400,
    charger_enclosure_height_mm: 1800,
    charger_enclosure_width_mm: 600,
    charger_enclosure_depth_mm: 600,
    charger_enclosure_description: "Freestanding charger cubicle",
    battery_enclosure_height_mm: 1400,
    battery_enclosure_width_mm: 800,
    battery_enclosure_depth_mm: 700,
    battery_enclosure_description: "Two-tier battery cabinet",
    charger_input_supply: 415,
    charger_input_mcb_poles_count: 3,
    charger_input_mcb_poles_rating: 63,
    vendor_description: "Eltek",
    country_of_origin: "Singapore",
    origin_lat_lng: "1.352100, 103.819800",
    total_price: 1000,
    currency_type: "USD",
    review_status: "unreviewed",
    data_vintage: "2019-2020",
    created_at: "2026-07-09T00:00:00Z",
    publisher_org_id: "org_ebatt",
    manufacturer_id: 15,
    system_code: null,
    version: 1,
    status: "published",
    published_at: "2026-07-09T00:00:00Z",
    superseded_by: null,
    weight_kg: null,
    heat_output_w: null,
    battery_chemistry: null,
    battery_model: null,
    charger_model: null,
    market_countries: null,
    price_minor: 100000,
    row_version: 1,
    publisher_name: "eBatt.ai",
    brand_name: "Eltek",
    ...overrides,
  };
}

const ROWS: DcSystemCandidateRow[] = [
  makeCandidateRow({ id: 1001, total_price: 1000 }),
  makeCandidateRow({
    id: 1002,
    total_price: 2000,
    charger_enclosure_width_mm: 500,
    charger_enclosure_depth_mm: 500,
    battery_enclosure_width_mm: 600,
    battery_enclosure_depth_mm: 500,
  }),
  makeCandidateRow({ id: 1003, total_price: 500, origin_lat_lng: "not-a-coordinate" }),
];

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockPrefilter.mockResolvedValue(ROWS);
});

afterEach(() => {
  clearCfContext();
});

describe("POST /api/v1/dc-systems/recommend (characterisation)", () => {
  it("(a) is a 503 envelope when the D1 binding is absent", async () => {
    clearCfContext();
    const res = await POST(request());
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Service temporarily unavailable");
    expect(mockPrefilter).not.toHaveBeenCalled();
  });

  it("(b) is a 401 and never prefilters when authenticateRequest fails", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const res = await POST(request());
    expect(res.status).toBe(401);
    expect((await res.json()).error.message).toBe("Authentication required");
    expect(mockPrefilter).not.toHaveBeenCalled();
  });

  it("(c) is a 400 'Invalid JSON body' for a non-JSON body", async () => {
    authOk();
    const res = await POST(request("not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Invalid JSON body");
    expect(mockPrefilter).not.toHaveBeenCalled();
  });

  it("(d) is a 400 listing every Zod issue as {path,message}", async () => {
    authOk();
    const res = await POST(request({ calculation: {} }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Invalid DC system recommendation input");
    expect(Array.isArray(body.error.details.issues)).toBe(true);
    expect(body.error.details.issues.length).toBeGreaterThan(0);
    for (const issue of body.error.details.issues) {
      expect(Object.keys(issue).sort()).toEqual(["message", "path"]);
      expect(typeof issue.path).toBe("string");
      expect(typeof issue.message).toBe("string");
    }
    expect(mockPrefilter).not.toHaveBeenCalled();
  });

  it("(e) maps a DcSystemEngineError to a 400 carrying the engine message", async () => {
    authOk();
    mockDemand.mockImplementationOnce(() => {
      throw new DcSystemEngineError("no_continuous_load", "A continuous load is required");
    });
    const res = await POST(request());
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("A continuous load is required");
  });

  it("(f) returns the full 200 payload with keys pinned in order", async () => {
    authOk();
    const res = await POST(request());
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.metadata.standard).toBe("EBATT-006B");
    const result = body.result;

    // Field order is observable: /recommend and the publisher ranking preview
    // stringify this payload (A3 parity).
    expect(Object.keys(result)).toEqual(["requirement", "recommendation", "skippedOriginRows"]);
    expect(Object.keys(result.recommendation)).toEqual([
      "cheapest",
      "smallest",
      "options",
      "candidateCount",
      "deliveryEstimated",
      "deliveryCountry",
    ]);
    expect(result.skippedOriginRows).toBe(1);
    expect(result.recommendation.candidateCount).toBe(2);
    expect(result.recommendation.deliveryEstimated).toBe(false);
    // OD-37: every seeded row is 2019-2020, so cheapest is null and smallest is the
    // least-footprint aged row (1002; 550,000 mm²), price on request. The options are
    // price-on-request entries in DV-1 fit order (equal Ah and charger A, ascending id).
    expect(result.recommendation.cheapest).toBeNull();
    const smallest = result.recommendation.smallest;
    expect(smallest?.system.id).toBe(1002);
    expect(smallest?.dataVintage).toBe("2019-2020");
    expect("priceOnRequest" in (smallest as Record<string, unknown>)).toBe(true);
    for (const key of [
      "estimatedLandedCost",
      "landedCostCurrency",
      "landedCostCurrencyConversion",
      "deliveryCostFactor",
      "priceIndicative",
    ]) {
      expect(Object.keys(smallest as Record<string, unknown>)).not.toContain(key);
    }
    expect(Object.keys(smallest?.system ?? {})).not.toContain("totalPrice");
    expect(Object.keys(smallest?.system ?? {})).not.toContain("currencyType");

    expect(result).toMatchInlineSnapshot(`
      {
        "recommendation": {
          "candidateCount": 2,
          "cheapest": null,
          "deliveryCountry": null,
          "deliveryEstimated": false,
          "options": [
            {
              "brandName": "Eltek",
              "dataVintage": "2019-2020",
              "footprintSqMm": 920000,
              "genericSystemId": "48V.200A.400Ah",
              "priceOnRequest": true,
              "publisherName": "eBatt.ai",
              "publisherOrgId": "org_ebatt",
              "ratingBasis": null,
              "reviewStatus": "unreviewed",
              "surplusBatteryCapacity": 0.8705575980392157,
              "surplusChargingCapacity": 0.8699448529411764,
              "system": {
                "batteryCapacityAmpHours": 400,
                "batteryEnclosureDepthMm": 700,
                "batteryEnclosureDescription": "Two-tier battery cabinet",
                "batteryEnclosureHeightMm": 1400,
                "batteryEnclosureWidthMm": 800,
                "batteryVoltage": 48,
                "chargerAmps": 200,
                "chargerEnclosureDepthMm": 600,
                "chargerEnclosureDescription": "Freestanding charger cubicle",
                "chargerEnclosureHeightMm": 1800,
                "chargerEnclosureWidthMm": 600,
                "chargerInputMcbPolesCount": 3,
                "chargerInputMcbPolesRating": 63,
                "chargerInputSupply": 415,
                "countryOfOrigin": "Singapore",
                "id": 1001,
                "originLatitudeDeg": 1.3521,
                "originLongitudeDeg": 103.8198,
                "vendorDescription": "Eltek",
              },
              "systemVersion": 1,
              "typicalHeatLoadW": 1200,
            },
            {
              "brandName": "Eltek",
              "dataVintage": "2019-2020",
              "footprintSqMm": 550000,
              "genericSystemId": "48V.200A.400Ah",
              "priceOnRequest": true,
              "publisherName": "eBatt.ai",
              "publisherOrgId": "org_ebatt",
              "ratingBasis": null,
              "reviewStatus": "unreviewed",
              "surplusBatteryCapacity": 0.8705575980392157,
              "surplusChargingCapacity": 0.8699448529411764,
              "system": {
                "batteryCapacityAmpHours": 400,
                "batteryEnclosureDepthMm": 500,
                "batteryEnclosureDescription": "Two-tier battery cabinet",
                "batteryEnclosureHeightMm": 1400,
                "batteryEnclosureWidthMm": 600,
                "batteryVoltage": 48,
                "chargerAmps": 200,
                "chargerEnclosureDepthMm": 500,
                "chargerEnclosureDescription": "Freestanding charger cubicle",
                "chargerEnclosureHeightMm": 1800,
                "chargerEnclosureWidthMm": 500,
                "chargerInputMcbPolesCount": 3,
                "chargerInputMcbPolesRating": 63,
                "chargerInputSupply": 415,
                "countryOfOrigin": "Singapore",
                "id": 1002,
                "originLatitudeDeg": 1.3521,
                "originLongitudeDeg": 103.8198,
                "vendorDescription": "Eltek",
              },
              "systemVersion": 1,
              "typicalHeatLoadW": 1200,
            },
          ],
          "smallest": {
            "brandName": "Eltek",
            "dataVintage": "2019-2020",
            "footprintSqMm": 550000,
            "genericSystemId": "48V.200A.400Ah",
            "priceOnRequest": true,
            "publisherName": "eBatt.ai",
            "publisherOrgId": "org_ebatt",
            "ratingBasis": null,
            "reviewStatus": "unreviewed",
            "surplusBatteryCapacity": 0.8705575980392157,
            "surplusChargingCapacity": 0.8699448529411764,
            "system": {
              "batteryCapacityAmpHours": 400,
              "batteryEnclosureDepthMm": 500,
              "batteryEnclosureDescription": "Two-tier battery cabinet",
              "batteryEnclosureHeightMm": 1400,
              "batteryEnclosureWidthMm": 600,
              "batteryVoltage": 48,
              "chargerAmps": 200,
              "chargerEnclosureDepthMm": 500,
              "chargerEnclosureDescription": "Freestanding charger cubicle",
              "chargerEnclosureHeightMm": 1800,
              "chargerEnclosureWidthMm": 500,
              "chargerInputMcbPolesCount": 3,
              "chargerInputMcbPolesRating": 63,
              "chargerInputSupply": 415,
              "countryOfOrigin": "Singapore",
              "id": 1002,
              "originLatitudeDeg": 1.3521,
              "originLongitudeDeg": 103.8198,
              "vendorDescription": "Eltek",
            },
            "systemVersion": 1,
            "typicalHeatLoadW": 1200,
          },
        },
        "requirement": {
          "batteryAgingFactor": 1.25,
          "batteryTemperatureCorrectionFactor": 1,
          "capacityBasisNote": "Design aid only — not the procurement figure. Procure against the IEEE 485 sizing result.",
          "capacityRatingFactor": 1.3,
          "continuousLoadCurrentA": 20.833333333333332,
          "designEnergyDemandWh": 1300,
          "optimumBatteryCapacityAh": 51.77696078431373,
          "optimumChargerContinuousRatingA": 26.011029411764707,
          "totalEnergyDemandWh": 1083.3333333333333,
          "totalLoadWatts": 1500,
          "warnings": [],
        },
        "skippedOriginRows": 1,
      }
    `);
  });

  it("(h) carries the OD-39 rating basis on the payload (EBATT-725)", async () => {
    authOk();
    mockPrefilter.mockResolvedValueOnce([
      makeCandidateRow({
        id: 1001,
        data_vintage: "2026",
        total_price: 1000,
        capacity_rate_hours: 8,
        end_cell_voltage: 1.8,
        capacity_ref_temp_c: 25,
      }),
    ]);
    const res = await POST(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    const recommendation = body.result.recommendation;
    expect(recommendation.cheapest.ratingBasis).toEqual({
      rateHours: 8,
      endCellVoltage: 1.8,
      refTempC: 25,
    });
    expect(recommendation.smallest.ratingBasis).toEqual({
      rateHours: 8,
      endCellVoltage: 1.8,
      refTempC: 25,
    });
    expect(recommendation.options[0].ratingBasis).toEqual({
      rateHours: 8,
      endCellVoltage: 1.8,
      refTempC: 25,
    });
  });

  it("(g) is the 500 envelope plus one dc_system_recommend_error log line on an unexpected throw", async () => {
    authOk();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockPrefilter.mockRejectedValueOnce(new Error("D1 exploded"));
    const res = await POST(request());
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toBe("An unexpected error occurred");
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(errorSpy.mock.calls[0][0] as string);
    expect(logged.event).toBe("dc_system_recommend_error");
    expect(logged.error).toBe("D1 exploded");
    errorSpy.mockRestore();
  });
});
