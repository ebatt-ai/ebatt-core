import { describe, it, expect } from "vitest";
import {
  DELIVERY_REGIONS,
  QUOTE_CHEMISTRIES,
  BATTERY_CHEMISTRIES_STRICT,
  QUOTE_SOURCE_TYPES,
  VENDOR_TYPES,
  QUOTE_STATUSES,
  QUOTE_URGENCIES,
  PRICE_CURRENCIES,
  MANUFACTURER_PROFILE_STATUSES,
  MANUFACTURER_USER_ROLES,
  MANUFACTURER_ACCOUNT_STATUSES,
  QUOTE_RESPONSE_STATUSES,
  QUOTE_MANUFACTURER_STATUSES,
  regionsServedSchema,
  chemistriesOfferedSchema,
  voltageRangesSchema,
  certificationsSchema,
  designConstraintsSchema,
  batterySnapshotSchema,
  createManufacturerProfileSchema,
  updateManufacturerProfileSchema,
  createManufacturerUserSchema,
  createQuoteRequestSchema,
  updateQuoteRequestSchema,
  quoteListQuerySchema,
  createQuoteResponseSchema,
  adminManufacturerListQuerySchema,
  adminQuoteListQuerySchema,
  adminCreateManufacturerSchema,
  updateProfileStatusSchema,
  adminUpdateManufacturerSchema,
  manufacturerLoginSchema,
  declineRfqSchema,
} from "@/lib/quotes/schemas";
import { INCOTERMS } from "@/lib/quotes/incoterms";

// --- Enum constant tests ---

describe("enum constants", () => {
  it("should have 6 delivery regions", () => {
    expect(DELIVERY_REGIONS).toHaveLength(6);
    expect(DELIVERY_REGIONS).toContain("north_america");
    expect(DELIVERY_REGIONS).toContain("africa");
  });

  it("should have 5 quote chemistries (4 + any)", () => {
    expect(QUOTE_CHEMISTRIES).toHaveLength(5);
    expect(QUOTE_CHEMISTRIES).toContain("any");
  });

  it("should have 4 strict battery chemistries", () => {
    expect(BATTERY_CHEMISTRIES_STRICT).toHaveLength(4);
    expect(BATTERY_CHEMISTRIES_STRICT).not.toContain("any");
  });

  it("should have 7 source types", () => {
    expect(QUOTE_SOURCE_TYPES).toHaveLength(7);
    expect(QUOTE_SOURCE_TYPES).toContain("ieee485_calculator");
    expect(QUOTE_SOURCE_TYPES).toContain("h2_venting_calculator");
    expect(QUOTE_SOURCE_TYPES).toContain("hybrid_calculator");
    // EBATT-336 added the DC System Configurator as an RFQ source.
    expect(QUOTE_SOURCE_TYPES).toContain("dcsc_configurator");
    // EBATT-666 added the equipment rack RFQ source.
    expect(QUOTE_SOURCE_TYPES).toContain("equipment_rack");
    expect(QUOTE_SOURCE_TYPES.filter((type) => type === "equipment_rack")).toHaveLength(1);
  });

  it("should have 3 vendor types (EBATT-325)", () => {
    expect(VENDOR_TYPES).toHaveLength(3);
    expect(VENDOR_TYPES).toContain("battery");
    expect(VENDOR_TYPES).toContain("dc_system");
    expect(VENDOR_TYPES).toContain("both");
  });

  it("should have 7 quote statuses", () => {
    expect(QUOTE_STATUSES).toHaveLength(7);
    expect(QUOTE_STATUSES).toContain("draft");
    expect(QUOTE_STATUSES).toContain("expired");
  });

  it("should have 3 urgency levels", () => {
    expect(QUOTE_URGENCIES).toHaveLength(3);
  });

  it("should have 6 currencies", () => {
    expect(PRICE_CURRENCIES).toHaveLength(6);
    expect(PRICE_CURRENCIES).toContain("USD");
    expect(PRICE_CURRENCIES).toContain("CNY");
  });

  it("should have 3 manufacturer profile statuses", () => {
    expect(MANUFACTURER_PROFILE_STATUSES).toHaveLength(3);
  });

  it("should have 3 manufacturer user roles", () => {
    expect(MANUFACTURER_USER_ROLES).toHaveLength(3);
    expect(MANUFACTURER_USER_ROLES).toContain("sales_rep");
  });

  it("should have 3 manufacturer account statuses", () => {
    expect(MANUFACTURER_ACCOUNT_STATUSES).toHaveLength(3);
  });

  it("should have 6 quote response statuses", () => {
    expect(QUOTE_RESPONSE_STATUSES).toHaveLength(6);
  });

  it("should have 6 quote-manufacturer junction statuses", () => {
    expect(QUOTE_MANUFACTURER_STATUSES).toHaveLength(6);
  });
});

// --- JSON column schema tests ---

describe("regionsServedSchema", () => {
  it("should accept valid regions array", () => {
    const result = regionsServedSchema.safeParse([
      "north_america",
      "europe",
    ]);
    expect(result.success).toBe(true);
  });

  it("should accept empty array", () => {
    const result = regionsServedSchema.safeParse([]);
    expect(result.success).toBe(true);
  });

  it("should reject invalid region", () => {
    const result = regionsServedSchema.safeParse(["antarctica"]);
    expect(result.success).toBe(false);
  });

  it("should accept all 6 regions", () => {
    const result = regionsServedSchema.safeParse([...DELIVERY_REGIONS]);
    expect(result.success).toBe(true);
  });
});

describe("chemistriesOfferedSchema", () => {
  it("should accept valid chemistries", () => {
    const result = chemistriesOfferedSchema.safeParse(["VRLA", "LiFePO4"]);
    expect(result.success).toBe(true);
  });

  it("should reject 'any' (only strict chemistries)", () => {
    const result = chemistriesOfferedSchema.safeParse(["any"]);
    expect(result.success).toBe(false);
  });

  it("should reject invalid chemistry", () => {
    const result = chemistriesOfferedSchema.safeParse(["Lead-Acid"]);
    expect(result.success).toBe(false);
  });
});

describe("voltageRangesSchema", () => {
  it("should accept valid voltage array", () => {
    const result = voltageRangesSchema.safeParse([12, 24, 48, 110, 220]);
    expect(result.success).toBe(true);
  });

  it("should reject negative voltages", () => {
    const result = voltageRangesSchema.safeParse([-12]);
    expect(result.success).toBe(false);
  });

  it("should reject non-integer voltages", () => {
    const result = voltageRangesSchema.safeParse([12.5]);
    expect(result.success).toBe(false);
  });
});

describe("certificationsSchema", () => {
  it("should accept string array", () => {
    const result = certificationsSchema.safeParse(["UL", "IEC 60896"]);
    expect(result.success).toBe(true);
  });

  it("should accept empty array", () => {
    const result = certificationsSchema.safeParse([]);
    expect(result.success).toBe(true);
  });
});

describe("designConstraintsSchema", () => {
  it("should accept valid constraints", () => {
    const result = designConstraintsSchema.safeParse({
      spatial: { maxHeight: 2000 },
      environmental: { maxTemp: 40 },
    });
    expect(result.success).toBe(true);
  });

  it("should accept empty object", () => {
    const result = designConstraintsSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should accept partial constraints", () => {
    const result = designConstraintsSchema.safeParse({
      seismic: { zone: 4 },
    });
    expect(result.success).toBe(true);
  });
});

describe("batterySnapshotSchema", () => {
  const validSnapshot = {
    modelName: "EX12-100",
    manufacturer: "EverExceed",
    chemistry: "VRLA",
    nominalVoltage: 12,
    nominalCapacityAh: 100,
    snapshotTimestamp: 1709568000,
  };

  it("should accept valid minimal snapshot", () => {
    const result = batterySnapshotSchema.safeParse(validSnapshot);
    expect(result.success).toBe(true);
  });

  it("should accept snapshot with optional fields", () => {
    const result = batterySnapshotSchema.safeParse({
      ...validSnapshot,
      id: 42,
      weightKg: 32.5,
      dimensions: { lengthMm: 330, widthMm: 175, heightMm: 215 },
      designLifeYears: 15,
    });
    expect(result.success).toBe(true);
  });

  it("should reject snapshot missing modelName", () => {
    const { modelName, ...rest } = validSnapshot;
    const result = batterySnapshotSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("should reject snapshot missing snapshotTimestamp", () => {
    const { snapshotTimestamp, ...rest } = validSnapshot;
    const result = batterySnapshotSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});

// --- Manufacturer profile schemas ---

describe("createManufacturerProfileSchema", () => {
  it("should accept valid profile with defaults", () => {
    const result = createManufacturerProfileSchema.safeParse({
      manufacturerId: 1,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.regionsServed).toEqual([]);
      expect(result.data.chemistriesOffered).toEqual([]);
      expect(result.data.acceptsRfq).toBe(true);
    }
  });

  it("should accept fully populated profile", () => {
    const result = createManufacturerProfileSchema.safeParse({
      manufacturerId: 1,
      regionsServed: ["north_america", "europe"],
      chemistriesOffered: ["VRLA", "LiFePO4"],
      minOrderValueUsd: 5000,
      typicalLeadTimeDays: 30,
      acceptsRfq: true,
      maxCapacityAh: 3000,
      minCapacityAh: 10,
      voltageRanges: [12, 24, 48],
      certifications: ["UL", "IEC 60896"],
      notes: "Premier manufacturer",
    });
    expect(result.success).toBe(true);
  });

  it("should reject missing manufacturerId", () => {
    const result = createManufacturerProfileSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("should reject non-positive manufacturerId", () => {
    const result = createManufacturerProfileSchema.safeParse({
      manufacturerId: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject notes exceeding max length", () => {
    const result = createManufacturerProfileSchema.safeParse({
      manufacturerId: 1,
      notes: "x".repeat(2001),
    });
    expect(result.success).toBe(false);
  });
});

describe("updateManufacturerProfileSchema", () => {
  it("should accept partial update", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      acceptsRfq: false,
    });
    expect(result.success).toBe(true);
  });

  it("should accept empty update", () => {
    const result = updateManufacturerProfileSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should not accept manufacturerId in update", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      manufacturerId: 2,
    });
    // manufacturerId is omitted from update schema — extra keys are stripped
    expect(result.success).toBe(true);
    if (result.success) {
      expect("manufacturerId" in result.data).toBe(false);
    }
  });

  it("should accept a valid vendorType (EBATT-325)", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      vendorType: "dc_system",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.vendorType).toBe("dc_system");
    }
  });

  it("should reject an invalid vendorType (EBATT-325)", () => {
    const result = updateManufacturerProfileSchema.safeParse({
      vendorType: "charger",
    });
    expect(result.success).toBe(false);
  });
});

// --- Manufacturer user schemas ---

describe("createManufacturerUserSchema", () => {
  it("should accept valid user", () => {
    const result = createManufacturerUserSchema.safeParse({
      manufacturerId: 1,
      email: "sales@everexceed.com",
      firstName: "John",
      lastName: "Doe",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.role).toBe("sales_rep");
    }
  });

  it("should accept user with explicit role", () => {
    const result = createManufacturerUserSchema.safeParse({
      manufacturerId: 1,
      email: "admin@example.com",
      role: "admin",
    });
    expect(result.success).toBe(true);
  });

  it("should reject invalid email", () => {
    const result = createManufacturerUserSchema.safeParse({
      manufacturerId: 1,
      email: "not-an-email",
    });
    expect(result.success).toBe(false);
  });

  it("should reject missing manufacturerId", () => {
    const result = createManufacturerUserSchema.safeParse({
      email: "sales@test.com",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid role", () => {
    const result = createManufacturerUserSchema.safeParse({
      manufacturerId: 1,
      email: "test@test.com",
      role: "manager",
    });
    expect(result.success).toBe(false);
  });
});

// --- Quote request schemas ---

describe("createQuoteRequestSchema", () => {
  const validQuote = {
    title: "48V VRLA Battery System for Telecom",
    sourceType: "ieee485_calculator" as const,
  };

  it("should accept minimal quote request", () => {
    const result = createQuoteRequestSchema.safeParse(validQuote);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.quantity).toBe(1);
      expect(result.data.urgency).toBe("standard");
    }
  });

  it("should accept an equipment_rack source with a sourceDataJson string (EBATT-666)", () => {
    const result = createQuoteRequestSchema.safeParse({
      title: "Equipment rack RFQ",
      sourceType: "equipment_rack",
      sourceDataJson: '{"version":1,"projectId":null,"sceneRackId":"el_1","profileId":"pf_1","lines":[]}',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sourceType).toBe("equipment_rack");
      expect(result.data.sourceDataJson).toContain('"version":1');
    }
  });

  it("should accept fully populated quote request", () => {
    const result = createQuoteRequestSchema.safeParse({
      ...validQuote,
      sourceDataJson: '{"systemVoltage": 48}',
      chemistry: "VRLA",
      systemVoltage: 48,
      minCapacityAh: 200,
      quantity: 10,
      cellsPerString: 24,
      applicationType: "telecom",
      deliveryRegion: "north_america",
      deliveryCountry: "US",
      deliveryCity: "Dallas",
      requiredByDate: "2026-06-01",
      urgency: "urgent",
      requirementsText: "IEEE 485 compliant, 15-year design life",
      designConstraintsJson: '{"spatial": {"maxHeight": 2000}}',
    });
    expect(result.success).toBe(true);
  });

  it("should accept 'any' chemistry", () => {
    const result = createQuoteRequestSchema.safeParse({
      ...validQuote,
      chemistry: "any",
    });
    expect(result.success).toBe(true);
  });

  it("should reject missing title", () => {
    const result = createQuoteRequestSchema.safeParse({
      sourceType: "manual",
    });
    expect(result.success).toBe(false);
  });

  it("should reject missing sourceType", () => {
    const result = createQuoteRequestSchema.safeParse({
      title: "Test",
    });
    expect(result.success).toBe(false);
  });

  it("should reject empty title", () => {
    const result = createQuoteRequestSchema.safeParse({
      title: "",
      sourceType: "manual",
    });
    expect(result.success).toBe(false);
  });

  it("should reject title exceeding 200 chars", () => {
    const result = createQuoteRequestSchema.safeParse({
      title: "x".repeat(201),
      sourceType: "manual",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid sourceType", () => {
    const result = createQuoteRequestSchema.safeParse({
      title: "Test",
      sourceType: "unknown",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid chemistry", () => {
    const result = createQuoteRequestSchema.safeParse({
      ...validQuote,
      chemistry: "Lead-Acid",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid delivery region", () => {
    const result = createQuoteRequestSchema.safeParse({
      ...validQuote,
      deliveryRegion: "antarctica",
    });
    expect(result.success).toBe(false);
  });

  it("should reject zero quantity", () => {
    const result = createQuoteRequestSchema.safeParse({
      ...validQuote,
      quantity: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject negative systemVoltage", () => {
    const result = createQuoteRequestSchema.safeParse({
      ...validQuote,
      systemVoltage: -48,
    });
    expect(result.success).toBe(false);
  });

  it("should reject requirements text exceeding 5000 chars", () => {
    const result = createQuoteRequestSchema.safeParse({
      ...validQuote,
      requirementsText: "x".repeat(5001),
    });
    expect(result.success).toBe(false);
  });

  it("should accept all valid source types", () => {
    for (const st of QUOTE_SOURCE_TYPES) {
      const result = createQuoteRequestSchema.safeParse({
        title: "Test",
        sourceType: st,
      });
      expect(result.success).toBe(true);
    }
  });

  it("should accept all valid urgency levels", () => {
    for (const u of QUOTE_URGENCIES) {
      const result = createQuoteRequestSchema.safeParse({
        ...validQuote,
        urgency: u,
      });
      expect(result.success).toBe(true);
    }
  });

  // EBATT-679: the client may name a standard system by id; the server resolves its version.
  it.each([5, null])("should accept standardSystemId %s", (standardSystemId) => {
    const result = createQuoteRequestSchema.safeParse({ ...validQuote, standardSystemId });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.standardSystemId).toBe(standardSystemId);
  });

  it("should accept an absent standardSystemId", () => {
    const result = createQuoteRequestSchema.safeParse(validQuote);
    expect(result.success).toBe(true);
    if (result.success) expect("standardSystemId" in result.data).toBe(false);
  });

  it.each([0, -1, 1.5, "5"])("should reject standardSystemId %s", (standardSystemId) => {
    const result = createQuoteRequestSchema.safeParse({ ...validQuote, standardSystemId });
    expect(result.success).toBe(false);
  });

  it("should strip a client-sent standardSystemVersion", () => {
    const result = createQuoteRequestSchema.safeParse({ ...validQuote, standardSystemVersion: 3 });
    expect(result.success).toBe(true);
    if (result.success) expect("standardSystemVersion" in result.data).toBe(false);
  });
});

describe("updateQuoteRequestSchema", () => {
  it("should accept partial update", () => {
    const result = updateQuoteRequestSchema.safeParse({
      title: "Updated Title",
      quantity: 5,
    });
    expect(result.success).toBe(true);
  });

  it("should accept empty update", () => {
    const result = updateQuoteRequestSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should not allow sourceType in update (immutable)", () => {
    const result = updateQuoteRequestSchema.safeParse({
      sourceType: "manual",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect("sourceType" in result.data).toBe(false);
    }
  });

  it("should not allow standardSystemId in update (EBATT-679: set at create only)", () => {
    const result = updateQuoteRequestSchema.safeParse({ standardSystemId: 5 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect("standardSystemId" in result.data).toBe(false);
    }
  });

  it("should not allow sourceDataJson in update (immutable)", () => {
    const result = updateQuoteRequestSchema.safeParse({
      sourceDataJson: "{}",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect("sourceDataJson" in result.data).toBe(false);
    }
  });
});

describe("quoteListQuerySchema", () => {
  it("should accept empty query (uses defaults)", () => {
    const result = quoteListQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.limit).toBe(20);
    }
  });

  it("should accept valid status filter", () => {
    const result = quoteListQuerySchema.safeParse({ status: "draft" });
    expect(result.success).toBe(true);
  });

  it("should reject invalid status", () => {
    const result = quoteListQuerySchema.safeParse({ status: "invalid" });
    expect(result.success).toBe(false);
  });

  it("should coerce string page to number", () => {
    const result = quoteListQuerySchema.safeParse({ page: "3" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(3);
    }
  });

  it("should reject page < 1", () => {
    const result = quoteListQuerySchema.safeParse({ page: 0 });
    expect(result.success).toBe(false);
  });

  it("should reject limit > 100", () => {
    const result = quoteListQuerySchema.safeParse({ limit: 101 });
    expect(result.success).toBe(false);
  });
});

// --- Quote response schemas ---

describe("createQuoteResponseSchema", () => {
  const validResponse = {
    offeredModelName: "EX12-200",
    offeredChemistry: "VRLA",
    offeredCapacityAh: 200,
    offeredVoltage: 12,
    unitPriceAmount: 450,
    quantityOffered: 10,
    leadTimeDays: 30,
    incoterm: "CIF",
    originCountry: "CN",
  };

  it("should accept valid minimal response", () => {
    const result = createQuoteResponseSchema.safeParse(validResponse);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.unitPriceCurrency).toBe("USD");
    }
  });

  it("should accept fully populated response", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      unitPriceCurrency: "EUR",
      shippingCostAmount: 500,
      shippingCostCurrency: "EUR",
      shippingMethod: "FOB Shanghai",
      warrantyYears: 5,
      warrantyTerms: "Full replacement warranty",
      paymentTerms: "Net 30",
      validUntil: 1712188800,
      conditionsText: "Subject to stock availability",
      meetsSpec: true,
      complianceNotes: "IEEE 485 compliant, UL listed",
      batteryId: 42,
    });
    expect(result.success).toBe(true);
  });

  it("should reject missing required fields", () => {
    const result = createQuoteResponseSchema.safeParse({
      offeredModelName: "EX12-200",
    });
    expect(result.success).toBe(false);
  });

  it("should reject zero unitPriceAmount", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      unitPriceAmount: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject negative unitPriceAmount", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      unitPriceAmount: -100,
    });
    expect(result.success).toBe(false);
  });

  it("should reject zero quantityOffered", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      quantityOffered: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject zero leadTimeDays", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      leadTimeDays: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid currency", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      unitPriceCurrency: "JPY",
    });
    expect(result.success).toBe(false);
  });

  it("should accept all valid currencies", () => {
    for (const c of PRICE_CURRENCIES) {
      const result = createQuoteResponseSchema.safeParse({
        ...validResponse,
        unitPriceCurrency: c,
      });
      expect(result.success).toBe(true);
    }
  });

  it("should reject warranty terms exceeding max length", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      warrantyTerms: "x".repeat(2001),
    });
    expect(result.success).toBe(false);
  });

  it("should reject a response with no incoterm", () => {
    const { incoterm: _incoterm, ...withoutIncoterm } = validResponse;
    const result = createQuoteResponseSchema.safeParse(withoutIncoterm);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join("."))).toContain("incoterm");
    }
  });

  it("should reject a response with no originCountry", () => {
    const { originCountry: _originCountry, ...withoutOrigin } = validResponse;
    const result = createQuoteResponseSchema.safeParse(withoutOrigin);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join("."))).toContain("originCountry");
    }
  });

  it("should reject a lower-case originCountry", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      originCountry: "cn",
    });
    expect(result.success).toBe(false);
  });

  it("should reject a three-letter originCountry", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      originCountry: "CHN",
    });
    expect(result.success).toBe(false);
  });

  it("should reject an unknown incoterm", () => {
    const result = createQuoteResponseSchema.safeParse({
      ...validResponse,
      incoterm: "XYZ",
    });
    expect(result.success).toBe(false);
  });

  it("should accept every Incoterm 2020 code", () => {
    for (const term of INCOTERMS) {
      const result = createQuoteResponseSchema.safeParse({
        ...validResponse,
        incoterm: term,
      });
      expect(result.success).toBe(true);
    }
  });
});

// --- Admin schemas ---

describe("adminManufacturerListQuerySchema", () => {
  it("should accept empty query", () => {
    const result = adminManufacturerListQuerySchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should accept valid status filter", () => {
    for (const s of MANUFACTURER_PROFILE_STATUSES) {
      const result = adminManufacturerListQuerySchema.safeParse({ status: s });
      expect(result.success).toBe(true);
    }
  });
});

describe("adminCreateManufacturerSchema", () => {
  it("should accept valid manufacturer creation", () => {
    const result = adminCreateManufacturerSchema.safeParse({
      manufacturerId: 1,
      email: "sales@everexceed.com",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.regionsServed).toEqual([]);
    }
  });

  it("should reject missing email", () => {
    const result = adminCreateManufacturerSchema.safeParse({
      manufacturerId: 1,
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid email", () => {
    const result = adminCreateManufacturerSchema.safeParse({
      manufacturerId: 1,
      email: "not-email",
    });
    expect(result.success).toBe(false);
  });
});

describe("updateProfileStatusSchema", () => {
  it("should accept valid statuses", () => {
    for (const s of MANUFACTURER_PROFILE_STATUSES) {
      const result = updateProfileStatusSchema.safeParse({ profileStatus: s });
      expect(result.success).toBe(true);
    }
  });

  it("should reject invalid status", () => {
    const result = updateProfileStatusSchema.safeParse({
      profileStatus: "banned",
    });
    expect(result.success).toBe(false);
  });
});

describe("adminUpdateManufacturerSchema (EBATT-325)", () => {
  it("should accept a vendorType-only update", () => {
    const result = adminUpdateManufacturerSchema.safeParse({
      vendorType: "both",
    });
    expect(result.success).toBe(true);
  });

  it("should accept a profileStatus-only update", () => {
    const result = adminUpdateManufacturerSchema.safeParse({
      profileStatus: "active",
    });
    expect(result.success).toBe(true);
  });

  it("should accept both profileStatus and vendorType", () => {
    const result = adminUpdateManufacturerSchema.safeParse({
      profileStatus: "suspended",
      vendorType: "dc_system",
    });
    expect(result.success).toBe(true);
  });

  it("should reject an empty object (at least one field required)", () => {
    const result = adminUpdateManufacturerSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("should reject an invalid vendorType", () => {
    const result = adminUpdateManufacturerSchema.safeParse({
      vendorType: "charger",
    });
    expect(result.success).toBe(false);
  });
});

// --- Auth schemas ---

describe("manufacturerLoginSchema", () => {
  it("should accept valid email", () => {
    const result = manufacturerLoginSchema.safeParse({
      email: "sales@everexceed.com",
    });
    expect(result.success).toBe(true);
  });

  it("should reject invalid email", () => {
    const result = manufacturerLoginSchema.safeParse({ email: "bad" });
    expect(result.success).toBe(false);
  });

  it("should reject missing email", () => {
    const result = manufacturerLoginSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

// --- Decline schema ---

describe("declineRfqSchema", () => {
  it("should accept with reason", () => {
    const result = declineRfqSchema.safeParse({
      reason: "Cannot fulfill this order",
    });
    expect(result.success).toBe(true);
  });

  it("should accept without reason", () => {
    const result = declineRfqSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should reject reason exceeding max length", () => {
    const result = declineRfqSchema.safeParse({
      reason: "x".repeat(1001),
    });
    expect(result.success).toBe(false);
  });
});
