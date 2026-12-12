import { describe, it, expect, vi } from "vitest";
import {
  buildMatchCriteriaFromQuote,
  matchManufacturersForQuote,
  getActiveManufacturerProfiles,
  vendorTypesForRfqScope,
} from "@/lib/quotes/matching";
import type { MatchCriteria } from "@/lib/quotes/matching";

// --- D1 mock helpers ---

function createMockDb(rows: Record<string, unknown>[] = []) {
  const mockAll = vi.fn().mockResolvedValue({ results: rows });
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: vi.fn(),
    all: mockAll,
    run: vi.fn(),
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  };

  return { db, mockAll };
}

// --- Test data ---

function makeProfile(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    manufacturer_id: 10,
    manufacturer_name: "EverExceed",
    regions_served: '["north_america","europe"]',
    chemistries_offered: '["VRLA","LiFePO4"]',
    min_capacity_ah: 50,
    max_capacity_ah: 500,
    voltage_ranges: "[48,110,125]",
    typical_lead_time_days: 21,
    certifications: '["UL","CE"]',
    notes: null,
    vendor_type: "battery",
    ...overrides,
  };
}

// --- Tests ---

describe("getActiveManufacturerProfiles", () => {
  it("should query for active, RFQ-accepting profiles", async () => {
    const { db } = createMockDb([makeProfile()]);

    const profiles = await getActiveManufacturerProfiles(db as never);
    expect(profiles).toHaveLength(1);
    expect(profiles[0].manufacturer_name).toBe("EverExceed");

    // Verify SQL includes the correct WHERE clause
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain("accepts_rfq = 1");
    expect(sql).toContain("profile_status = 'active'");
  });

  it("should return empty array when no profiles exist", async () => {
    const { db } = createMockDb([]);

    const profiles = await getActiveManufacturerProfiles(db as never);
    expect(profiles).toHaveLength(0);
  });
});

describe("matchManufacturersForQuote", () => {
  it("should return empty matches with totalCandidates=0 when no profiles exist", async () => {
    const { db } = createMockDb([]);

    const result = await matchManufacturersForQuote(db as never, {});
    expect(result.matches).toHaveLength(0);
    expect(result.totalCandidates).toBe(0);
    // EBATT-773 case 9 (amendment 4): nothing was applied, and the line says so without the old
    // "returning all active manufacturers" wording.
    expect(result.filtersSummary).toBe(
      "No matching criteria applied. Add chemistry, voltage or capacity to rank vendors.",
    );
    expect(result.filtersSummary).not.toContain("No filters applied");
    expect(result.criteriaApplied).toEqual([]);
  });

  it("should match a profile with matching chemistry", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      chemistry: "VRLA",
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].manufacturerName).toBe("EverExceed");
    expect(result.matches[0].matchReasons).toContain("Offers VRLA chemistry");
  });

  it("should exclude profile when chemistry does not match", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      chemistry: "NiCd",
    });
    expect(result.matches).toHaveLength(0);
    expect(result.totalCandidates).toBe(1);
  });

  it("should match when profile regions include requested region", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      deliveryRegion: "europe",
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].matchReasons).toContain("Serves europe");
  });

  it("should exclude when profile does not serve requested region", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      deliveryRegion: "africa",
    });
    expect(result.matches).toHaveLength(0);
  });

  it("should match when profile regions is empty (serves all)", async () => {
    const { db } = createMockDb([
      makeProfile({ regions_served: "[]" }),
    ]);

    const result = await matchManufacturersForQuote(db as never, {
      deliveryRegion: "africa",
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].matchReasons).toContain("Serves all regions");
  });

  it("should match when capacity is within range", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      minCapacityAh: 200,
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].matchReasons).toContain(
      "Capacity within manufacturer range",
    );
  });

  it("should exclude when capacity exceeds max", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      minCapacityAh: 600,
    });
    expect(result.matches).toHaveLength(0);
  });

  it("should exclude when capacity below min", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      minCapacityAh: 30,
    });
    expect(result.matches).toHaveLength(0);
  });

  it("should match when capacity bounds are null (no restriction)", async () => {
    const { db } = createMockDb([
      makeProfile({ min_capacity_ah: null, max_capacity_ah: null }),
    ]);

    const result = await matchManufacturersForQuote(db as never, {
      minCapacityAh: 999,
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].concerns).toContain("Capacity range not confirmed");
  });

  it("should add concern when capacity near upper limit", async () => {
    const { db } = createMockDb([makeProfile({ max_capacity_ah: 500 })]);

    const result = await matchManufacturersForQuote(db as never, {
      minCapacityAh: 480,
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].concerns).toContain(
      "Requested capacity near upper limit",
    );
    expect(result.matches[0].relevanceScore).toBeLessThan(1.0);
  });

  it("should sort multiple profiles by relevanceScore descending", async () => {
    const { db } = createMockDb([
      makeProfile({
        id: 1,
        manufacturer_id: 10,
        manufacturer_name: "EverExceed",
        chemistries_offered: '["VRLA"]',
        regions_served: "[]",
      }),
      makeProfile({
        id: 2,
        manufacturer_id: 20,
        manufacturer_name: "Saft",
        chemistries_offered: '["VRLA"]',
        regions_served: '["europe"]',
      }),
    ]);

    const result = await matchManufacturersForQuote(db as never, {
      chemistry: "VRLA",
      deliveryRegion: "europe",
    });
    expect(result.matches).toHaveLength(2);
    // Saft has exact region match (score 1.0), EverExceed has empty region (score 0.95)
    expect(result.matches[0].manufacturerName).toBe("Saft");
    expect(result.matches[1].manufacturerName).toBe("EverExceed");
    expect(result.matches[0].relevanceScore ?? -1).toBeGreaterThan(
      result.matches[1].relevanceScore ?? -1,
    );
  });

  it("should handle malformed JSON in chemistries_offered gracefully", async () => {
    const { db } = createMockDb([
      makeProfile({ chemistries_offered: "not-json" }),
    ]);

    // With no chemistry filter, the profile passes (no chemistry check)
    const result = await matchManufacturersForQuote(db as never, {});
    expect(result.matches).toHaveLength(1);
  });

  it("should exclude when malformed chemistry JSON and chemistry filter applied", async () => {
    const { db } = createMockDb([
      makeProfile({ chemistries_offered: "not-json" }),
    ]);

    // Chemistry filter checks an empty parsed array — length 0 means no offering, so doesn't match
    const result = await matchManufacturersForQuote(db as never, {
      chemistry: "VRLA",
    });
    // Empty chemistries array with chemistry filter → profile has no offerings → gets "Chemistry not specified" path
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].concerns).toContain("Chemistry offering not confirmed");
  });

  it("should include voltage mismatch as concern, not exclusion", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, {
      systemVoltage: 220,
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].concerns[0]).toContain("220V not in listed voltage ranges");
  });

  it("should build correct filtersSummary", async () => {
    const { db } = createMockDb([]);

    const result = await matchManufacturersForQuote(db as never, {
      chemistry: "VRLA",
      systemVoltage: 48,
      minCapacityAh: 200,
      deliveryRegion: "europe",
      quantity: 5,
    });
    expect(result.filtersSummary).toContain("chemistry=VRLA");
    expect(result.filtersSummary).toContain("voltage=48V");
    expect(result.filtersSummary).toContain("capacity≥200Ah");
    expect(result.filtersSummary).toContain("region=europe");
    expect(result.filtersSummary).toContain("qty=5");
  });

  // --- Vendor-type scope filter (EBATT-325 Sprint 2) ---

  it("should exclude a dc_system vendor from a battery-scope RFQ", async () => {
    const { db } = createMockDb([makeProfile({ vendor_type: "dc_system" })]);

    const result = await matchManufacturersForQuote(db as never, {
      vendorTypes: ["battery", "both"],
    });
    expect(result.matches).toHaveLength(0);
    expect(result.totalCandidates).toBe(1);
  });

  it("should include a both vendor in a battery-scope RFQ", async () => {
    const { db } = createMockDb([makeProfile({ vendor_type: "both" })]);

    const result = await matchManufacturersForQuote(db as never, {
      vendorTypes: ["battery", "both"],
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].matchReasons).toContain(
      "Vendor type 'both' matches RFQ scope",
    );
  });

  it("should include a battery vendor in a battery-scope RFQ", async () => {
    const { db } = createMockDb([makeProfile({ vendor_type: "battery" })]);

    const result = await matchManufacturersForQuote(db as never, {
      vendorTypes: ["battery", "both"],
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].matchReasons).toContain(
      "Vendor type 'battery' matches RFQ scope",
    );
  });

  it("should treat a null vendor_type as battery and include it", async () => {
    const { db } = createMockDb([makeProfile({ vendor_type: null })]);

    const result = await matchManufacturersForQuote(db as never, {
      vendorTypes: ["battery", "both"],
    });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].matchReasons).toContain(
      "Vendor type 'battery' matches RFQ scope",
    );
  });

  it("should apply no vendor-type exclusion when vendorTypes is absent (back-compat)", async () => {
    const { db } = createMockDb([makeProfile({ vendor_type: "dc_system" })]);

    const result = await matchManufacturersForQuote(db as never, {});
    expect(result.matches).toHaveLength(1);
  });
});

describe("buildMatchCriteriaFromQuote", () => {
  const baseQuote = {
    chemistry: null as string | null,
    systemVoltage: null as number | null,
    minCapacityAh: null as number | null,
    deliveryRegion: null as string | null,
    quantity: null as number | null,
    sourceType: "ieee485_calculator",
  };

  it("should map dcsc_configurator to the dc_system scope", () => {
    const criteria = buildMatchCriteriaFromQuote({
      ...baseQuote,
      sourceType: "dcsc_configurator",
    });
    expect(criteria.vendorTypes).toEqual(["dc_system", "both"]);
  });

  it("should map ieee485_calculator and manual to the battery scope", () => {
    expect(
      buildMatchCriteriaFromQuote({
        ...baseQuote,
        sourceType: "ieee485_calculator",
      }).vendorTypes,
    ).toEqual(["battery", "both"]);
    expect(
      buildMatchCriteriaFromQuote({ ...baseQuote, sourceType: "manual" })
        .vendorTypes,
    ).toEqual(["battery", "both"]);
  });

  it("should treat 'any' and null chemistry as no chemistry filter", () => {
    const any = buildMatchCriteriaFromQuote({
      ...baseQuote,
      chemistry: "any",
    });
    expect("chemistry" in any).toBe(false);

    const nullChem = buildMatchCriteriaFromQuote({
      ...baseQuote,
      chemistry: null,
    });
    expect("chemistry" in nullChem).toBe(false);

    const vrla = buildMatchCriteriaFromQuote({
      ...baseQuote,
      chemistry: "VRLA",
    });
    expect(vrla.chemistry).toBe("VRLA");
  });

  it("should omit every unset numeric/region field", () => {
    const criteria = buildMatchCriteriaFromQuote(baseQuote);
    expect(criteria).toEqual({ vendorTypes: ["battery", "both"] });
  });

  it("should build the full criteria for an IEEE 485 quote", () => {
    const criteria = buildMatchCriteriaFromQuote({
      chemistry: "LiFePO4",
      systemVoltage: 48,
      minCapacityAh: 200,
      deliveryRegion: "north_america",
      quantity: 2,
      sourceType: "ieee485_calculator",
    });
    expect(criteria).toEqual({
      chemistry: "LiFePO4",
      systemVoltage: 48,
      minCapacityAh: 200,
      deliveryRegion: "north_america",
      quantity: 2,
      vendorTypes: ["battery", "both"],
    });
  });

  it("should scope matcher results by the built criteria", async () => {
    const profiles = [
      makeProfile({
        id: 1,
        manufacturer_id: 10,
        manufacturer_name: "A Battery Vendor",
        vendor_type: "battery",
      }),
      makeProfile({
        id: 2,
        manufacturer_id: 11,
        manufacturer_name: "B DcSystem Vendor",
        vendor_type: "dc_system",
      }),
      makeProfile({
        id: 3,
        manufacturer_id: 12,
        manufacturer_name: "C Both Vendor",
        vendor_type: "both",
      }),
    ];
    const quoteFields = {
      chemistry: "VRLA",
      systemVoltage: 48,
      minCapacityAh: 200,
      deliveryRegion: "north_america",
      quantity: 1,
    };

    const batteryDb = createMockDb(profiles);
    const battery = await matchManufacturersForQuote(
      batteryDb.db as never,
      buildMatchCriteriaFromQuote({
        ...quoteFields,
        sourceType: "ieee485_calculator",
      }),
    );
    expect(battery.matches.map((m) => m.manufacturerId)).toEqual([10, 12]);

    const dcscDb = createMockDb(profiles);
    const dcsc = await matchManufacturersForQuote(
      dcscDb.db as never,
      buildMatchCriteriaFromQuote({
        ...quoteFields,
        sourceType: "dcsc_configurator",
      }),
    );
    expect(dcsc.matches.map((m) => m.manufacturerId)).toEqual([11, 12]);

    const equipmentDb = createMockDb(profiles);
    const equipment = await matchManufacturersForQuote(
      equipmentDb.db as never,
      buildMatchCriteriaFromQuote({
        ...quoteFields,
        sourceType: "equipment_rack",
      }),
    );
    expect(equipment.matches.map((m) => m.manufacturerId)).toEqual([11, 12]);
  });
});

describe("vendorTypesForRfqScope", () => {
  it("should map a battery calculator source to the battery scope", () => {
    expect(vendorTypesForRfqScope("ieee485_calculator")).toEqual([
      "battery",
      "both",
    ]);
  });

  it("should map the dcsc_configurator source to the dc_system scope", () => {
    expect(vendorTypesForRfqScope("dcsc_configurator")).toEqual([
      "dc_system",
      "both",
    ]);
  });

  it("should map the equipment_rack source to the dc_system scope (EBATT-666 A4)", () => {
    expect(vendorTypesForRfqScope("equipment_rack")).toEqual([
      "dc_system",
      "both",
    ]);
  });

  it("should map an unknown/manual source to the default battery scope", () => {
    expect(vendorTypesForRfqScope("manual")).toEqual(["battery", "both"]);
  });

  it("should carry the equipment_rack scope through buildMatchCriteriaFromQuote", () => {
    const criteria = buildMatchCriteriaFromQuote({
      chemistry: null,
      systemVoltage: null,
      minCapacityAh: null,
      deliveryRegion: null,
      quantity: null,
      sourceType: "equipment_rack",
    });
    expect(criteria.vendorTypes).toEqual(["dc_system", "both"]);
  });
});

// EBATT-773 (OD-4): no percentage unless chemistry, voltage or capacity ranked the vendors.
describe("EBATT-773 unranked matching", () => {
  const VENDOR_TYPE_ONLY_LINE =
    "Matched on vendor type only. Add chemistry, voltage or capacity to rank vendors.";
  const REGION_ONLY_LINE =
    "Matched on delivery region only. Add chemistry, voltage or capacity to rank vendors.";
  const IN_SCOPE = [
    makeProfile({ id: 1, manufacturer_id: 11, manufacturer_name: "Zeta" }),
    makeProfile({ id: 2, manufacturer_id: 12, manufacturer_name: "Alpha", vendor_type: "both" }),
    makeProfile({ id: 3, manufacturer_id: 13, manufacturer_name: "Mid" }),
  ];
  const VENDOR_TYPE_ONLY: MatchCriteria = { vendorTypes: ["battery", "both"] };

  it("5: should return relevanceScore null for every match, sorted by name, with vendor type only", async () => {
    const { db } = createMockDb(IN_SCOPE);

    const result = await matchManufacturersForQuote(db as never, VENDOR_TYPE_ONLY);

    expect(result.matches).toHaveLength(3);
    expect(result.matches.map((m) => m.relevanceScore)).toEqual([null, null, null]);
    expect(result.matches.map((m) => m.manufacturerName)).toEqual(["Alpha", "Mid", "Zeta"]);
    expect(result.criteriaApplied).toEqual(["vendorType"]);
    expect(result.filtersSummary).toBe(VENDOR_TYPE_ONLY_LINE);
  });

  it("6: should return relevanceScore null with only deliveryRegion set and still exclude a vendor outside it", async () => {
    const { db } = createMockDb([
      makeProfile({ id: 1, manufacturer_id: 11, manufacturer_name: "Euro", regions_served: '["europe"]' }),
      makeProfile({ id: 2, manufacturer_id: 12, manufacturer_name: "Afro", regions_served: '["africa"]' }),
    ]);

    const result = await matchManufacturersForQuote(db as never, { deliveryRegion: "europe" });

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].manufacturerName).toBe("Euro");
    expect(result.matches[0].relevanceScore).toBeNull();
    expect(result.criteriaApplied).toEqual(["deliveryRegion"]);
    expect(result.filtersSummary).toBe(REGION_ONLY_LINE);
  });

  it("7: should return a numeric relevanceScore and report chemistry when chemistry is set", async () => {
    const { db } = createMockDb([makeProfile()]);

    const result = await matchManufacturersForQuote(db as never, { chemistry: "VRLA" });

    expect(typeof result.matches[0].relevanceScore).toBe("number");
    expect(result.criteriaApplied).toContain("chemistry");
    expect(result.filtersSummary).toBe("Filtered by: chemistry=VRLA");
  });

  it("8: should return a numeric relevanceScore when only systemVoltage or only minCapacityAh is set", async () => {
    const voltage = await matchManufacturersForQuote(createMockDb([makeProfile()]).db as never, {
      systemVoltage: 48,
    });
    const capacity = await matchManufacturersForQuote(createMockDb([makeProfile()]).db as never, {
      minCapacityAh: 200,
    });

    expect(typeof voltage.matches[0].relevanceScore).toBe("number");
    expect(voltage.criteriaApplied).toEqual(["systemVoltage"]);
    expect(typeof capacity.matches[0].relevanceScore).toBe("number");
    expect(capacity.criteriaApplied).toEqual(["minCapacityAh"]);
  });

  it("10: should return the same in-scope manufacturer ids with vendor type only (inclusion unchanged)", async () => {
    const { db } = createMockDb([
      ...IN_SCOPE,
      makeProfile({ id: 4, manufacturer_id: 14, manufacturer_name: "DC Co", vendor_type: "dc_system" }),
    ]);

    const result = await matchManufacturersForQuote(db as never, VENDOR_TYPE_ONLY);

    expect(result.totalCandidates).toBe(4);
    expect(result.matches.map((m) => m.manufacturerId).sort((a, b) => a - b)).toEqual([11, 12, 13]);
  });
});
