import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  checkExistingResponse,
  lookupBatteryByModelName,
  getBatterySnapshot,
  createQuoteResponse,
  type CreateResponseParams,
} from "@/lib/quotes/response-queries";

// --- D1 mock helpers ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

// --- Test data ---

const TEST_QUOTE_REQUEST_ID = "qr-abc-123";
const TEST_MANUFACTURER_ID = 42;
const TEST_MFR_USER_ID = "mfr-user-001";
const NOW_EPOCH = Math.floor(Date.now() / 1000);

function makeBatteryDbRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 10,
    model_name: "EG-200-12",
    chemistry: "VRLA",
    nominal_voltage: 12,
    nominal_capacity_ah: 200,
    weight_kg: 62.5,
    length_mm: 522,
    width_mm: 240,
    height_mm: 219,
    design_life_years: 12,
    manufacturer_name: "EverExceed",
    ...overrides,
  };
}

function makeResponseDbRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "resp-xyz-789",
    quote_request_id: TEST_QUOTE_REQUEST_ID,
    manufacturer_id: TEST_MANUFACTURER_ID,
    manufacturer_user_id: TEST_MFR_USER_ID,
    manufacturer_name: "EverExceed",
    battery_id: 10,
    battery_snapshot_json: JSON.stringify({ modelName: "EG-200-12", snapshotTimestamp: NOW_EPOCH }),
    offered_model_name: "EG-200-12",
    offered_chemistry: "VRLA",
    offered_capacity_ah: 200,
    offered_voltage: 12,
    unit_price_amount: 185.50,
    unit_price_currency: "USD",
    total_price_amount: 1855.00,
    quantity_offered: 10,
    lead_time_days: 30,
    shipping_cost_amount: null,
    shipping_cost_currency: null,
    shipping_method: null,
    incoterm: null,
    origin_country: null,
    warranty_years: 5,
    warranty_terms: null,
    payment_terms: "Net 30",
    valid_until: null,
    conditions_text: null,
    meets_spec: 1,
    compliance_notes: null,
    status: "submitted",
    submitted_at: NOW_EPOCH,
    created_at: NOW_EPOCH,
    ...overrides,
  };
}

function makeCreateResponseData(): CreateResponseParams["data"] {
  return {
    offeredModelName: "EG-200-12",
    offeredChemistry: "VRLA",
    offeredCapacityAh: 200,
    offeredVoltage: 12,
    unitPriceAmount: 185.50,
    unitPriceCurrency: "USD",
    quantityOffered: 10,
    leadTimeDays: 30,
    incoterm: "CIF",
    originCountry: "CN",
    meetsSpec: true,
    paymentTerms: "Net 30",
    warrantyYears: 5,
  };
}

// --- Tests ---

describe("checkExistingResponse", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should return mapped response when duplicate exists", async () => {
    db.mockFirst.mockResolvedValue(makeResponseDbRow());

    const result = await checkExistingResponse(
      db.db as any,
      TEST_QUOTE_REQUEST_ID,
      TEST_MANUFACTURER_ID,
    );

    expect(result).not.toBeNull();
    expect(result!.id).toBe("resp-xyz-789");
    expect(result!.quoteRequestId).toBe(TEST_QUOTE_REQUEST_ID);
    expect(result!.manufacturerId).toBe(TEST_MANUFACTURER_ID);
    expect(result!.meetsSpec).toBe(true);
  });

  it("should return null when no existing response", async () => {
    db.mockFirst.mockResolvedValue(null);

    const result = await checkExistingResponse(
      db.db as any,
      TEST_QUOTE_REQUEST_ID,
      TEST_MANUFACTURER_ID,
    );

    expect(result).toBeNull();
  });

  it("should bind quoteRequestId and manufacturerId to query", async () => {
    db.mockFirst.mockResolvedValue(null);

    await checkExistingResponse(
      db.db as any,
      TEST_QUOTE_REQUEST_ID,
      TEST_MANUFACTURER_ID,
    );

    expect(db.mockBind).toHaveBeenCalledWith(
      TEST_QUOTE_REQUEST_ID,
      TEST_MANUFACTURER_ID,
    );
  });
});

describe("lookupBatteryByModelName", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should return battery row when model name matches", async () => {
    db.mockFirst.mockResolvedValue(makeBatteryDbRow());

    const result = await lookupBatteryByModelName(db.db as any, "EG-200-12");

    expect(result).not.toBeNull();
    expect(result!.id).toBe(10);
    expect(result!.model_name).toBe("EG-200-12");
    expect(result!.manufacturer_name).toBe("EverExceed");
  });

  it("should return null for unknown model name", async () => {
    db.mockFirst.mockResolvedValue(null);

    const result = await lookupBatteryByModelName(
      db.db as any,
      "UNKNOWN-MODEL-XYZ",
    );

    expect(result).toBeNull();
  });

  it("should select and return the stored deactivated_at flag", async () => {
    db.mockFirst.mockResolvedValue(
      makeBatteryDbRow({ deactivated_at: 1700000000 }),
    );

    const result = await lookupBatteryByModelName(db.db as any, "EBL10");

    expect(result!.deactivated_at).toBe(1700000000);
    const sql = db.db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain("b.deactivated_at");
  });

  it("should leave deactivated_at undefined when the row has no flag", async () => {
    db.mockFirst.mockResolvedValue(makeBatteryDbRow());

    const result = await lookupBatteryByModelName(db.db as any, "EG-200-12");

    expect(result!.deactivated_at).toBeUndefined();
  });
});

describe("getBatterySnapshot", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should return full catalog snapshot when batteryId matches", async () => {
    db.mockFirst.mockResolvedValue(makeBatteryDbRow());

    const snapshot = await getBatterySnapshot(db.db as any, 10, {
      offeredModelName: "EG-200-12",
      offeredChemistry: "VRLA",
      offeredCapacityAh: 200,
      offeredVoltage: 12,
      manufacturerName: "EverExceed",
    });

    expect(snapshot.id).toBe(10);
    expect(snapshot.modelName).toBe("EG-200-12");
    expect(snapshot.manufacturer).toBe("EverExceed");
    expect(snapshot.chemistry).toBe("VRLA");
    expect(snapshot.nominalVoltage).toBe(12);
    expect(snapshot.nominalCapacityAh).toBe(200);
    expect(snapshot.weightKg).toBe(62.5);
    expect(snapshot.dimensions).toEqual({
      lengthMm: 522,
      widthMm: 240,
      heightMm: 219,
    });
    expect(snapshot.designLifeYears).toBe(12);
    expect(snapshot.snapshotTimestamp).toBeGreaterThan(0);
  });

  it("should return submitted-fields snapshot when batteryId is null", async () => {
    const snapshot = await getBatterySnapshot(db.db as any, null, {
      offeredModelName: "Custom-B300",
      offeredChemistry: "LiFePO4",
      offeredCapacityAh: 300,
      offeredVoltage: 48,
      manufacturerName: "Acme Batteries",
    });

    expect(snapshot.id).toBeUndefined();
    expect(snapshot.modelName).toBe("Custom-B300");
    expect(snapshot.manufacturer).toBe("Acme Batteries");
    expect(snapshot.chemistry).toBe("LiFePO4");
    expect(snapshot.nominalVoltage).toBe(48);
    expect(snapshot.nominalCapacityAh).toBe(300);
    expect(snapshot.dimensions).toBeUndefined();
    expect(snapshot.snapshotTimestamp).toBeGreaterThan(0);
    // Should NOT query D1 when batteryId is null
    expect(db.db.prepare).not.toHaveBeenCalled();
  });

  it("should still build the full snapshot for a withdrawn row (refusal cannot leak)", async () => {
    db.mockFirst.mockResolvedValue(
      makeBatteryDbRow({ deactivated_at: 1700000000 }),
    );

    const snapshot = await getBatterySnapshot(db.db as any, 10, {
      offeredModelName: "EG-200-12",
      offeredChemistry: "VRLA",
      offeredCapacityAh: 200,
      offeredVoltage: 12,
      manufacturerName: "EverExceed",
    });

    expect(snapshot.id).toBe(10);
    expect(snapshot.modelName).toBe("EG-200-12");
    expect(snapshot.manufacturer).toBe("EverExceed");
    expect(snapshot.chemistry).toBe("VRLA");
    expect(snapshot.dimensions).toEqual({
      lengthMm: 522,
      widthMm: 240,
      heightMm: 219,
    });
    expect(snapshot.snapshotTimestamp).toBeGreaterThan(0);

    // The snapshot SELECT is not deactivation-filtered: a stored quote keeps rendering.
    const sql = db.db.prepare.mock.calls[0][0] as string;
    expect(sql).not.toContain("deactivated_at");
  });

  it("should fallback to submitted fields when batteryId not found in catalog", async () => {
    db.mockFirst.mockResolvedValue(null);

    const snapshot = await getBatterySnapshot(db.db as any, 9999, {
      offeredModelName: "NonExistent-Model",
      offeredChemistry: "NiCd",
      offeredCapacityAh: 100,
      offeredVoltage: 24,
      manufacturerName: "Unknown Corp",
    });

    expect(snapshot.id).toBeUndefined();
    expect(snapshot.modelName).toBe("NonExistent-Model");
    expect(snapshot.manufacturer).toBe("Unknown Corp");
    expect(snapshot.snapshotTimestamp).toBeGreaterThan(0);
  });
});

describe("createQuoteResponse", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.spyOn(crypto, "randomUUID").mockReturnValue(
      "generated-uuid-001" as `${string}-${string}-${string}-${string}-${string}`,
    );
  });

  it("should insert response with correct total_price_amount", async () => {
    const responseRow = makeResponseDbRow({ id: "generated-uuid-001" });
    // first 3 prepare calls are INSERT/UPDATE/UPDATE (run), 4th is SELECT (first)
    db.mockRun.mockResolvedValue({ meta: { changes: 1 } });
    db.mockFirst.mockResolvedValue(responseRow);

    const params: CreateResponseParams = {
      quoteRequestId: TEST_QUOTE_REQUEST_ID,
      manufacturerId: TEST_MANUFACTURER_ID,
      manufacturerUserId: TEST_MFR_USER_ID,
      data: makeCreateResponseData(),
      totalPriceAmount: 1855.00,
      batteryId: 10,
      batterySnapshotJson: JSON.stringify({ modelName: "EG-200-12" }),
    };

    const result = await createQuoteResponse(db.db as any, params);

    expect(result.id).toBe("generated-uuid-001");
    expect(result.totalPriceAmount).toBe(1855.00);
    expect(result.unitPriceAmount).toBe(185.50);
    expect(result.quantityOffered).toBe(10);
    // Verify 4 prepare calls: INSERT, junction UPDATE, quote UPDATE, SELECT
    expect(db.db.prepare).toHaveBeenCalledTimes(4);
  });

  it("should update junction status to responded", async () => {
    db.mockRun.mockResolvedValue({ meta: { changes: 1 } });
    db.mockFirst.mockResolvedValue(makeResponseDbRow({ id: "generated-uuid-001" }));

    await createQuoteResponse(db.db as any, {
      quoteRequestId: TEST_QUOTE_REQUEST_ID,
      manufacturerId: TEST_MANUFACTURER_ID,
      manufacturerUserId: TEST_MFR_USER_ID,
      data: makeCreateResponseData(),
      totalPriceAmount: 1855.00,
      batteryId: null,
      batterySnapshotJson: "{}",
    });

    // Second prepare call should be the junction UPDATE
    const secondCall = db.db.prepare.mock.calls[1][0] as string;
    expect(secondCall).toContain("UPDATE quote_request_manufacturers");
    expect(secondCall).toContain("status = 'responded'");
  });

  it("should atomically increment response_count and transition status on first response", async () => {
    db.mockRun.mockResolvedValue({ meta: { changes: 1 } });
    db.mockFirst.mockResolvedValue(makeResponseDbRow({ id: "generated-uuid-001" }));

    await createQuoteResponse(db.db as any, {
      quoteRequestId: TEST_QUOTE_REQUEST_ID,
      manufacturerId: TEST_MANUFACTURER_ID,
      manufacturerUserId: TEST_MFR_USER_ID,
      data: makeCreateResponseData(),
      totalPriceAmount: 1855.00,
      batteryId: null,
      batterySnapshotJson: "{}",
    });

    // Third prepare call should be the quote_requests UPDATE
    const thirdCall = db.db.prepare.mock.calls[2][0] as string;
    expect(thirdCall).toContain("response_count = response_count + 1");
    expect(thirdCall).toContain("WHEN response_count = 0 THEN 'responses_received'");
  });

  it("should throw when created response not retrievable", async () => {
    db.mockRun.mockResolvedValue({ meta: { changes: 1 } });
    db.mockFirst.mockResolvedValue(null);

    await expect(
      createQuoteResponse(db.db as any, {
        quoteRequestId: TEST_QUOTE_REQUEST_ID,
        manufacturerId: TEST_MANUFACTURER_ID,
        manufacturerUserId: TEST_MFR_USER_ID,
        data: makeCreateResponseData(),
        totalPriceAmount: 1855.00,
        batteryId: null,
        batterySnapshotJson: "{}",
      }),
    ).rejects.toThrow("Failed to retrieve created quote response");
  });

  it("should convert meetsSpec boolean to integer for D1", async () => {
    db.mockRun.mockResolvedValue({ meta: { changes: 1 } });
    db.mockFirst.mockResolvedValue(makeResponseDbRow({ id: "generated-uuid-001" }));

    const data = makeCreateResponseData();
    data.meetsSpec = true;

    await createQuoteResponse(db.db as any, {
      quoteRequestId: TEST_QUOTE_REQUEST_ID,
      manufacturerId: TEST_MANUFACTURER_ID,
      manufacturerUserId: TEST_MFR_USER_ID,
      data,
      totalPriceAmount: 1855.00,
      batteryId: null,
      batterySnapshotJson: "{}",
    });

    // Check the bind call for the INSERT — meetsSpec (boolean true) should be bound as 1
    const insertBindArgs = db.mockBind.mock.calls[0];
    // 27 placeholders: meetsSpec is the 26th parameter (0-indexed: position 25)
    expect(insertBindArgs).toHaveLength(27);
    expect(insertBindArgs[25]).toBe(1);
  });

  it("should bind incoterm and originCountry immediately after shippingMethod", async () => {
    db.mockRun.mockResolvedValue({ meta: { changes: 1 } });
    db.mockFirst.mockResolvedValue(makeResponseDbRow({ id: "generated-uuid-001" }));

    const data = makeCreateResponseData();
    data.shippingMethod = "Air freight";
    data.incoterm = "CIF";
    data.originCountry = "CN";

    await createQuoteResponse(db.db as any, {
      quoteRequestId: TEST_QUOTE_REQUEST_ID,
      manufacturerId: TEST_MANUFACTURER_ID,
      manufacturerUserId: TEST_MFR_USER_ID,
      data,
      totalPriceAmount: 1855.00,
      batteryId: null,
      batterySnapshotJson: "{}",
    });

    // INSERT columns: shipping_method at 17, incoterm at 18, origin_country at 19.
    const insertBindArgs = db.mockBind.mock.calls[0];
    expect(insertBindArgs[17]).toBe("Air freight");
    expect(insertBindArgs[18]).toBe("CIF");
    expect(insertBindArgs[19]).toBe("CN");
  });
});
