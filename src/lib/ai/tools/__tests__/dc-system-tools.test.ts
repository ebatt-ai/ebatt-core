/**
 * EBATT-307 Sprint 1: configureDcSystem AI tool unit tests.
 * The DC engine is deliberately NOT mocked (plan D2); the D1 read is mocked
 * at the prepare().bind().all() chain level (plan D1), so the real
 * prefilterCandidateDcSystems + mapDcSystemRowToCatalogInput run too.
 * Fixture headroom: CALCULATION computes ≈701 Ah / ≈116 A against the real
 * tables; rows carry 20,000 Ah / 2,000 A so ranking, not filtering, decides.
 * Only the server-only shim is module-mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { DcSystemCandidateRow } from "@/lib/dc-systems/types";
import { generateCacheKey, hashString } from "../../cache";
import { createDcSystemTools, CONFIGURE_DC_SYSTEM_CACHE_NAME } from "../dc-system-tools";
import { runDcSystemRecommendation } from "@/lib/dc-systems/recommend-service";
import type { AIEnv } from "../../provider";

vi.mock("server-only", () => ({}));

// EBATT-698 §5 case 3: pass-through mock so the service still runs for real,
// while cases 3 and 4 can inspect the pipeline call the tool now makes.
vi.mock("@/lib/dc-systems/recommend-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dc-systems/recommend-service")>();
  return { ...actual, runDcSystemRecommendation: vi.fn(actual.runDcSystemRecommendation) };
});

beforeEach(() => {
  // Clear calls only — never reset, which would drop the real implementation.
  vi.mocked(runDcSystemRecommendation).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

const execOpts = {
  toolCallId: "call-1",
  messages: [] as never[],
  abortSignal: undefined as unknown as AbortSignal,
};

/** §8.A probe-shaped input — 108 V, 5 kW/300 min continuous + 8 kW/1 min. */
const CALCULATION = {
  nominalBatteryVoltage: 108,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: 10,
  batteryTemperatureDegreesC: -5,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
  loads: [
    { isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
    { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
  ],
};

// execute is called directly (no SDK schema parse), so the .default("USD")
// never applies — the currency is passed explicitly.
const BASE_PARAMS = { calculation: CALCULATION, landedCostCurrency: "USD" as const };

/** Seeded-shape dc_systems row + its joined publisher/brand (Sprint 2 prefilter
 *  columns); defaults win "smallest" (920,000 mm²). */
function makeDcRow(overrides: Partial<DcSystemCandidateRow> = {}): DcSystemCandidateRow {
  return {
    id: 1,
    battery_voltage: 108,
    charger_amps: 2000,
    battery_capacity_amp_hours: 20000,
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
    vendor_description: "Eaton",
    country_of_origin: "Singapore",
    origin_lat_lng: "1.352100, 103.819800",
    total_price: 50000,
    currency_type: "USD",
    review_status: "unreviewed",
    data_vintage: "2019-2020",
    created_at: "2026-07-09T00:00:00Z",
    publisher_org_id: "org_ebatt",
    manufacturer_id: 16,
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
    price_minor: 5000000,
    row_version: 1,
    publisher_name: "eBatt.ai",
    brand_name: "Eaton",
    ...overrides,
  };
}

/** AI_CACHE undefined → getCached short-circuits straight to the fetcher. */
function makeEnv(rows: DcSystemCandidateRow[], aiCache?: AIEnv["AI_CACHE"]): AIEnv {
  const db = {
    prepare: vi.fn(() => ({
      bind: vi.fn(() => ({
        all: vi.fn(async () => ({ results: rows })),
      })),
    })),
  };
  return {
    ANTHROPIC_API_KEY: "test-key",
    DB: db as unknown as AIEnv["DB"],
    AI_CACHE: aiCache,
  } as AIEnv;
}

/** EBATT-698 §5 case 5: routes the market SQL to `rows` so the shared
 *  service's country prefilter (json_each) sees the catalogue. The SQL itself
 *  is proven on real SQLite by
 *  src/lib/dc-systems/__tests__/market-queries-sqlite.test.ts; this stub only
 *  routes its outcome. */
function makeMarketEnv(rows: DcSystemCandidateRow[]): AIEnv {
  const listsCountry = (row: DcSystemCandidateRow, country: string): boolean => {
    if (row.market_countries === null) return true; // NULL = offered everywhere
    try {
      return (JSON.parse(row.market_countries) as string[]).includes(country);
    } catch {
      return false;
    }
  };
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn((...binds: unknown[]) => ({
        all: vi.fn(async () => ({
          results: sql.includes("json_each")
            ? rows.filter((row) => listsCountry(row, String(binds[binds.length - 1])))
            : rows,
        })),
      })),
    })),
  };
  return {
    ANTHROPIC_API_KEY: "test-key",
    DB: db as unknown as AIEnv["DB"],
    AI_CACHE: undefined,
  } as AIEnv;
}

/** Assertion view of the §4.2 output — only the fields tests touch. */
interface RecView {
  system: { id: number }; priceIndicative: boolean; reviewStatus: string; dataVintage: string;
  publisherOrgId: string; publisherName: string; brandName: string | null; systemVersion: number;
  ratingBasis: { rateHours: number; endCellVoltage: number; refTempC: number } | null;
}
/** EBATT-698: an option is either a priced recommendation or a price-on-request row. */
interface OptionView {
  system: { id: number; totalPrice?: number; currencyType?: string };
  priceOnRequest?: boolean;
}
interface ToolResult {
  requirement: { optimumBatteryCapacityAh: number; optimumChargerContinuousRatingA: number };
  recommendation: {
    cheapest: RecView | null;
    smallest: RecView | null;
    candidateCount: number;
    deliveryEstimated: boolean;
    options: OptionView[];
    deliveryCountry: string | null;
  };
  skippedOriginRows: number;
  error?: string;
}

async function runTool(env: AIEnv, params: typeof BASE_PARAMS & { deliveryLocationId?: string; deliveryCountry?: string } = BASE_PARAMS): Promise<ToolResult> {
  const tools = createDcSystemTools(env);
  return (await tools.configureDcSystem.execute!(params, execOpts)) as unknown as ToolResult;
}

describe("configureDcSystem tool (EBATT-307 Sprint 1)", () => {
  it("should run the real engine over 2 rows and decorate cheapest/smallest with gate fields", async () => {
    // OD-37 pins this case to a pre-age clock: a 2019-2020 vintage is fresh through 2022, so
    // both rows stay priced and every assertion below keeps its original intent.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2022-12-31T23:59:59.999Z"));
    // AUD row: cheapest at any positive FX rate (1,000 AUD vs 50,000 USD),
    // never smallest (2,200,000 mm² vs 920,000), distinct gate fields.
    const cheapAud = makeDcRow({
      id: 2, total_price: 1000, currency_type: "AUD",
      charger_enclosure_width_mm: 1000, charger_enclosure_depth_mm: 1000,
      battery_enclosure_width_mm: 1200, battery_enclosure_depth_mm: 1000,
      review_status: "verified", data_vintage: "2024",
      publisher_org_id: "org_kereru", publisher_name: "Kereru Power",
      brand_name: null, version: 2,
      capacity_rate_hours: 8, end_cell_voltage: 1.8, capacity_ref_temp_c: 25,
    });
    const result = await runTool(makeEnv([makeDcRow(), cheapAud]));

    expect(result.error).toBeUndefined();
    expect(result.requirement.optimumBatteryCapacityAh).toBeGreaterThan(0);
    expect(result.requirement.optimumChargerContinuousRatingA).toBeGreaterThan(0);
    expect(result.recommendation.candidateCount).toBe(2);
    expect(result.recommendation.deliveryEstimated).toBe(false);
    expect(result.skippedOriginRows).toBe(0);
    const { cheapest, smallest } = result.recommendation;
    expect(cheapest!.system.id).toBe(2);
    expect(cheapest!.reviewStatus).toBe("verified");
    expect(cheapest!.dataVintage).toBe("2024");
    expect(cheapest!.priceIndicative).toBe(true);
    expect(smallest!.system.id).toBe(1);
    expect(smallest!.reviewStatus).toBe("unreviewed");
    expect(smallest!.dataVintage).toBe("2019-2020");
    expect(smallest!.priceIndicative).toBe(true);
    expect(cheapest!.publisherOrgId).toBe("org_kereru");
    expect(cheapest!.publisherName).toBe("Kereru Power");
    expect(cheapest!.brandName).toBeNull();
    expect(cheapest!.systemVersion).toBe(2);
    expect(cheapest!.ratingBasis).toEqual({ rateHours: 8, endCellVoltage: 1.8, refTempC: 25 });
    expect(smallest!.ratingBasis).toBeNull();
    expect(smallest!.publisherOrgId).toBe("org_ebatt");
    expect(smallest!.publisherName).toBe("eBatt.ai");
    expect(smallest!.brandName).toBe("Eaton");
    expect(smallest!.systemVersion).toBe(1);
  });

  it("should return a zero-candidate result (not an error) for an empty prefilter", async () => {
    const result = await runTool(makeEnv([]));

    expect(result.recommendation.candidateCount).toBe(0);
    expect(result.recommendation.cheapest).toBeNull();
    expect(result.recommendation.smallest).toBeNull();
    expect("error" in result).toBe(false);
  });

  it("should exclude and count a row with malformed origin_lat_lng", async () => {
    const result = await runTool(
      makeEnv([makeDcRow(), makeDcRow({ id: 3, origin_lat_lng: "not-coords" })]),
    );

    expect(result.error).toBeUndefined();
    expect(result.skippedOriginRows).toBe(1);
    expect(result.recommendation.candidateCount).toBe(1);
  });

  // EBATT-698 case 4: supersedes the old delivery-location test (its subject now
  // reaches the shared service's country path). The deliveryEstimated assertions
  // are kept; operator amendment 4 pins the location→country default.
  it("should default the country to the delivery location's and let an explicit country win", async () => {
    const mocked = vi.mocked(runDcSystemRecommendation);

    const withDelivery = await runTool(makeEnv([makeDcRow()]), {
      ...BASE_PARAMS,
      deliveryLocationId: "nz-auckland",
    });
    expect(withDelivery.error).toBeUndefined();
    expect(withDelivery.recommendation.deliveryEstimated).toBe(true);
    expect(mocked).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        deliveryCountry: "NZ",
        delivery: { latitudeDeg: -36.8485, longitudeDeg: 174.7633 },
      }),
    );

    const explicitCountry = await runTool(makeEnv([makeDcRow()]), {
      ...BASE_PARAMS,
      deliveryLocationId: "nz-auckland",
      deliveryCountry: "AU",
    });
    expect(explicitCountry.error).toBeUndefined();
    expect(mocked).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ deliveryCountry: "AU" }),
    );

    const withoutDelivery = await runTool(makeEnv([makeDcRow()]));
    expect(withoutDelivery.error).toBeUndefined();
    expect(withoutDelivery.recommendation.deliveryEstimated).toBe(false);
    expect(mocked).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ deliveryCountry: undefined }),
    );
    expect(withoutDelivery.recommendation.deliveryCountry).toBeNull();
  });

  it("should not serve a pre-670 cache entry whose shape lacks the publisher fields", async () => {
    const store = new Map<string, unknown>();
    const kv = {
      get: vi.fn(async (key: string) => (store.has(key) ? store.get(key) : null)),
      put: vi.fn(async (key: string, value: string) => {
        store.set(key, JSON.parse(value));
      }),
    };

    // The key the tool used before EBATT-698, after getCached's shortening.
    const oldKey = generateCacheKey("configureDcSystem:v670", BASE_PARAMS);
    // Mirror cache.ts shortenKeyIfNeeded(): the tool prefix keeps the namespace.
    const prefixEnd = oldKey.indexOf(":", "ai:tool:".length);
    const oldEffectiveKey =
      oldKey.length > 400
        ? `${prefixEnd > 0 ? oldKey.slice(0, prefixEnd) : "ai:tool"}:sha256:${await hashString(oldKey)}`
        : oldKey;
    store.set(oldEffectiveKey, { stale: true });

    // OD-37: a current vintage keeps cheapest non-null at the pinned clock.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-14T00:00:00Z"));
    const result = await runTool(
      makeEnv([makeDcRow({ data_vintage: "2026" })], kv as unknown as AIEnv["AI_CACHE"]),
    );

    expect(result.recommendation.cheapest!.publisherName).toBe("eBatt.ai");
    // The tool never reads the pre-698 key at all: a suffixed namespace cannot
    // hit an entry written under the old shape.
    expect(kv.get.mock.calls[0][0]).not.toBe(oldEffectiveKey);
    expect(kv.put).toHaveBeenCalledTimes(1);
    expect(kv.put.mock.calls[0][0]).not.toBe(oldEffectiveKey);
    // EBATT-698 (#1880): the shared service's payload adds options/deliveryCountry.
    expect(CONFIGURE_DC_SYSTEM_CACHE_NAME).toBe("configureDcSystem:v698");
  });

  it("should surface a DcSystemEngineError as { error }, never throw out of execute", async () => {
    const result = await runTool(makeEnv([makeDcRow({ currency_type: "EUR" })]));

    expect(result.error).toBe("Unsupported landed-cost currency conversion: EUR -> USD");
    expect("recommendation" in result).toBe(false);
  });

  // EBATT-698 case 3: the tool now runs the shared /recommend pipeline.
  it("should call runDcSystemRecommendation with the given country", async () => {
    const result = await runTool(makeEnv([makeDcRow()]), {
      ...BASE_PARAMS,
      deliveryCountry: "NZ",
    });

    expect(result.error).toBeUndefined();
    expect(vi.mocked(runDcSystemRecommendation)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runDcSystemRecommendation)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        calculation: CALCULATION,
        landedCostCurrency: "USD",
        deliveryCountry: "NZ",
      }),
    );
  });

  // EBATT-698 case 5: market filter + price-age rule applied through the tool.
  // Date-only fake timers (operator amendment 1): the cache path awaits real
  // promises, so faking every timer can stall it.
  it("should leave a row outside the buyer's market out of the tool result", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-13T00:00:00Z"));

    const rows = [
      makeDcRow({ id: 1 }), // custodian, unrestricted market, 2019-2020 vintage
      makeDcRow({
        id: 2, publisher_org_id: "org_kereru", publisher_name: "Kereru Power",
        brand_name: null, market_countries: '["NZ"]', data_vintage: "2024",
        review_status: "verified",
      }),
      makeDcRow({
        id: 3, publisher_org_id: "org_kereru", publisher_name: "Kereru Power",
        brand_name: null, market_countries: '["AU"]', data_vintage: "2024",
      }),
    ];

    const result = await runTool(makeMarketEnv(rows), {
      ...BASE_PARAMS,
      deliveryCountry: "NZ",
    });
    expect(result.error).toBeUndefined();
    const { cheapest, smallest, options, candidateCount, deliveryCountry } = result.recommendation;

    expect(cheapest!.system.id).toBe(2);
    expect(smallest?.system.id).not.toBe(3);
    const ids = options.map((o) => o.system.id);
    expect(ids).not.toContain(3);
    const withheld = options.find((o) => o.system.id === 1);
    expect(withheld?.priceOnRequest).toBe(true);
    expect("totalPrice" in (withheld!.system as object)).toBe(false);
    expect(candidateCount).toBe(2);
    expect(deliveryCountry).toBe("NZ");

    // OD-37/DV-5: with no country the aged custodian row is still withheld, so the only priced
    // rows are 2 and 3 (they tie on price; the lower id wins) and row 1 is price on request.
    const all = await runTool(makeMarketEnv(rows));
    expect(all.error).toBeUndefined();
    expect(all.recommendation.candidateCount).toBe(3);
    expect(all.recommendation.cheapest!.system.id).toBe(2);
    expect(all.recommendation.options.find((o) => o.system.id === 1)?.priceOnRequest).toBe(true);
  });

  // EBATT-698 case 6: no fixed vintage in the shipped description.
  it("should name no fixed data vintage in the description", () => {
    const { configureDcSystem } = createDcSystemTools(makeEnv([]));
    const description = configureDcSystem.description ?? "";

    expect(description).not.toContain("2019");
    expect(description).not.toMatch(/20\d{2}\s*[–-]\s*20\d{2}/);
    expect(description).toContain("deliveryCountry");
    expect(description).toMatch(/own data vintage and review status/);
    expect(description).toContain("priceOnRequest");
  });

  // EBATT-703 Sprint 3: the description states the null-pick rule and still names
  // no fixed vintage (EBATT-698 case 6 keeps that half).
  it("should state that picks are null when no system has a current price", () => {
    const { configureDcSystem } = createDcSystemTools(makeEnv([]));
    const description = configureDcSystem.description ?? "";
    expect(description).toContain("null when none has one");
    expect(description).toContain("whose price is shown");
    expect(description).not.toMatch(/20\d{2}\s*[–-]\s*20\d{2}/);
    // EBATT-709 case 10: the clause no longer states which rows Smallest is drawn from.
    expect(description).toContain(
      "cheapest is chosen only among systems whose price is shown and is null when none has one.",
    );
    expect(description).toContain("A pick or option that carries priceOnRequest has no price.");
    expect(description).toContain("The options list the systems that fit.");
    expect(description).not.toContain("cheapest and smallest are chosen only among");
  });

  // EBATT-698 case 7: the new input field shares deliveryCountrySchema.
  it("should accept only an upper-case two-letter deliveryCountry", () => {
    const schema = createDcSystemTools(makeEnv([])).configureDcSystem.inputSchema as unknown as {
      safeParse: (value: unknown) => { success: boolean };
    };

    expect(schema.safeParse({ ...BASE_PARAMS, deliveryCountry: "nz" }).success).toBe(false);
    expect(schema.safeParse({ ...BASE_PARAMS, deliveryCountry: "NZL" }).success).toBe(false);
    expect(schema.safeParse({ ...BASE_PARAMS, deliveryCountry: "NZ" }).success).toBe(true);
  });

  // EBATT-698 case 8: the country is part of the cache key.
  it("should key the cache by country", async () => {
    const store = new Map<string, unknown>();
    const kv = {
      get: vi.fn(async (key: string) => (store.has(key) ? store.get(key) : null)),
      put: vi.fn(async (key: string, value: string) => {
        store.set(key, JSON.parse(value));
      }),
    };
    const env = makeEnv([makeDcRow()], kv as unknown as AIEnv["AI_CACHE"]);

    await runTool(env, { ...BASE_PARAMS, deliveryCountry: "NZ" });
    await runTool(env, { ...BASE_PARAMS, deliveryCountry: "AU" });

    expect(kv.put).toHaveBeenCalledTimes(2);
    expect(kv.put.mock.calls[0][0]).not.toBe(kv.put.mock.calls[1][0]);
  });
});
