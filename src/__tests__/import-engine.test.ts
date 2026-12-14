/**
 * Tests for battery import engine (EBATT-009).
 * Covers: full pipeline with mock D1, manufacturer upsert, battery upsert,
 * discharge rate replacement, partial failures, duplicate handling, empty CSV.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";

// Mock the queries module so we can intercept D1 calls
const mockUpsertManufacturer = vi.fn();
const mockUpsertBattery = vi.fn();
const mockGetBatteryByModelName = vi.fn();
// EBATT-715 Sprint 4: the discharge replace is one call per model, not delete + per-rate insert.
const mockReplaceDischargeRates = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  upsertManufacturer: (...args: unknown[]) => mockUpsertManufacturer(...args),
  upsertBattery: (...args: unknown[]) => mockUpsertBattery(...args),
  getBatteryByModelName: (...args: unknown[]) =>
    mockGetBatteryByModelName(...args),
}));

vi.mock("@/lib/batteries/discharge-writer", () => ({
  replaceDischargeRates: (...args: unknown[]) =>
    mockReplaceDischargeRates(...args),
}));

import {
  importBatteries,
  importDischargeRates,
} from "@/lib/import-export/import-engine";
// EBATT-444 Sprint 2: ImportResult.validationResult is a SUMMARY and carries no
// `issues` array, so the spec's literal `ruleId` assertion is made against the
// validator the importer itself calls.
import { validateImportData } from "@/lib/validation/import-validator";

const mockDb = {} as unknown as D1Database;

describe("importBatteries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpsertManufacturer.mockResolvedValue(1);
    mockUpsertBattery.mockResolvedValue({ id: 10, created: true });
  });

  it("should import valid battery rows", async () => {
    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm",
      "TestCo,Model1,VRLA,12.0,6,100,407,173,210",
      "TestCo,Model2,LiFePO4,12.8,4,50,300,150,200",
      "",
    ].join("\n");

    const result = await importBatteries(mockDb, csv, 'ebatt');

    expect(result.type).toBe("batteries");
    expect(result.totalRows).toBe(2);
    expect(result.imported).toBe(2);
    expect(result.updated).toBe(0);
    expect(result.errors).toHaveLength(0);
    expect(mockUpsertManufacturer).toHaveBeenCalledTimes(1); // cached
    expect(mockUpsertBattery).toHaveBeenCalledTimes(2);
  });

  it("should report updated count when battery already exists", async () => {
    mockUpsertBattery.mockResolvedValue({ id: 10, created: false });

    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm",
      "TestCo,ExistingModel,VRLA,12.0,6,100,407,173,210",
      "",
    ].join("\n");

    const result = await importBatteries(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(0);
    expect(result.updated).toBe(1);
  });

  it("should handle partial failures (some valid, some invalid rows)", async () => {
    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm",
      "TestCo,Good,VRLA,12.0,6,100,407,173,210",
      "TestCo,Bad,AGM,12.0,6,100,407,173,210",
      "TestCo,AlsoGood,LiFePO4,12.8,4,50,300,150,200",
      "",
    ].join("\n");

    const result = await importBatteries(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(3); // row 3 (1-indexed, +1 for header)
    expect(result.errors[0].field).toBe("chemistry");
  });

  it("should return error when required headers are missing", async () => {
    const csv = "manufacturer,model_name\nTest,ABC\n";

    const result = await importBatteries(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(0);
    expect(result.errors[0].message).toContain("Missing required headers");
  });

  it("should handle empty CSV (headers only)", async () => {
    const csv =
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm\n";

    const result = await importBatteries(mockDb, csv, 'ebatt');

    expect(result.totalRows).toBe(0);
    expect(result.imported).toBe(0);
    expect(result.errors).toHaveLength(0);
  });

  it("should cache manufacturer lookups (call once per unique name)", async () => {
    mockUpsertManufacturer
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);

    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm",
      "ManufA,M1,VRLA,12.0,6,100,407,173,210",
      "ManufA,M2,VRLA,12.0,6,200,407,173,210",
      "ManufB,M3,VLA,2.0,1,500,300,200,400",
      "",
    ].join("\n");

    const result = await importBatteries(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(3);
    // ManufA called once (cached for M2), ManufB called once
    expect(mockUpsertManufacturer).toHaveBeenCalledTimes(2);
  });

  it("should handle D1 errors gracefully per row", async () => {
    mockUpsertBattery
      .mockResolvedValueOnce({ id: 10, created: true })
      .mockRejectedValueOnce(new Error("D1 constraint violation"));

    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm",
      "TestCo,Works,VRLA,12.0,6,100,407,173,210",
      "TestCo,Fails,VRLA,12.0,6,100,407,173,210",
      "",
    ].join("\n");

    const result = await importBatteries(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toBe("D1 constraint violation");
  });

  it("should pass optional fields to upsertBattery", async () => {
    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm,product_range,weight_kg,design_life_years",
      "TestCo,Model1,VRLA,12.0,6,100,407,173,210,Premium,32.5,12",
      "",
    ].join("\n");

    await importBatteries(mockDb, csv, 'ebatt');

    expect(mockUpsertBattery).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        product_range: "Premium",
        weight_kg: 32.5,
        design_life_years: 12,
      }),
    );
  });

  it("should pass tenant_id through to upsertManufacturer and upsertBattery", async () => {
    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm",
      "TestCo,Model1,VRLA,12.0,6,100,407,173,210",
      "",
    ].join("\n");

    await importBatteries(mockDb, csv, 'atlas');

    expect(mockUpsertManufacturer).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ tenant_id: 'atlas' }),
    );
    expect(mockUpsertBattery).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ tenant_id: 'atlas' }),
    );
  });

  it("should produce independent upsert streams for different tenants (cross-tenant isolation)", async () => {
    const csv = [
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm",
      "TestCo,Model1,VRLA,12.0,6,100,407,173,210",
      "",
    ].join("\n");

    await importBatteries(mockDb, csv, 'ebatt');
    mockUpsertManufacturer.mockResolvedValue(2);
    mockUpsertBattery.mockResolvedValue({ id: 20, created: true });
    await importBatteries(mockDb, csv, 'atlas');

    const mfrCalls = mockUpsertManufacturer.mock.calls;
    expect(mfrCalls[0][1]).toMatchObject({ tenant_id: 'ebatt' });
    expect(mfrCalls[1][1]).toMatchObject({ tenant_id: 'atlas' });

    const batCalls = mockUpsertBattery.mock.calls;
    expect(batCalls[0][1]).toMatchObject({ tenant_id: 'ebatt' });
    expect(batCalls[1][1]).toMatchObject({ tenant_id: 'atlas' });
  });
});

describe("importDischargeRates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // EBATT-408 Sprint 5: the real return shape now carries `chemistry`, which
    // importDischargeRates resolves per distinct model and feeds to
    // DR-EVP-001/DR-EVP-002. Every EODV in this suite is 1.85 or 1.80, both
    // inside VRLA's [1.60, 2.00], so no existing expectation moves.
    mockGetBatteryByModelName.mockResolvedValue({
      id: 10,
      manufacturer_id: 1,
      deactivated: false,
      chemistry: "VRLA",
    });
    mockReplaceDischargeRates.mockResolvedValue(undefined);
  });

  it("should import valid discharge rate rows", async () => {
    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "T12V100A,1.85,60,52.3",
      "T12V100A,1.85,120,30.1",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, 'ebatt');

    expect(result.type).toBe("discharge_rates");
    expect(result.totalRows).toBe(2);
    expect(result.imported).toBe(2);
    expect(result.errors).toHaveLength(0);
  });

  it("should replace each battery's rates in one call", async () => {
    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "T12V100A,1.85,60,52.3",
      "T12V100A,1.80,60,56.7",
      "",
    ].join("\n");

    await importDischargeRates(mockDb, csv, 'ebatt');

    // One call per model, carrying that model's whole set.
    expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
    expect(mockReplaceDischargeRates.mock.calls[0][1]).toBe(10);
    expect(mockReplaceDischargeRates.mock.calls[0][2]).toEqual([
      { rowNum: 2, end_voltage_vpc: 1.85, duration_minutes: 60, amps: 52.3 },
      { rowNum: 3, end_voltage_vpc: 1.8, duration_minutes: 60, amps: 56.7 },
    ]);
  });

  it("should reject rows for batteries not in database", async () => {
    mockGetBatteryByModelName.mockResolvedValue(null);

    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "NonExistent,1.85,60,52.3",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain("not found");
    expect(result.errors[0].field).toBe("model_name");
  });

  it("should return error when required headers are missing", async () => {
    const csv = "model_name,amps\nTest,50\n";

    const result = await importDischargeRates(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain("Missing required headers");
  });

  it("should handle multiple batteries in same CSV", async () => {
    mockGetBatteryByModelName
      .mockResolvedValueOnce({ id: 10, manufacturer_id: 1, deactivated: false, chemistry: "VRLA" })
      .mockResolvedValueOnce({ id: 20, manufacturer_id: 1, deactivated: false, chemistry: "VRLA" });

    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "ModelA,1.85,60,50",
      "ModelB,1.85,60,75",
      "ModelA,1.80,120,25",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(3);
    // One replace call per unique model, carrying that model's rates.
    expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(2);
    const ratesById = new Map(
      mockReplaceDischargeRates.mock.calls.map((call) => [call[1], call[2]]),
    );
    expect(
      (ratesById.get(10) as Array<{ amps: number }>).map((r) => r.amps),
    ).toEqual([50, 25]);
    expect(
      (ratesById.get(20) as Array<{ amps: number }>).map((r) => r.amps),
    ).toEqual([75]);
  });

  it("should handle D1 errors during the replace gracefully", async () => {
    mockReplaceDischargeRates.mockRejectedValue(
      new Error("D1 error"),
    );

    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "T12V100A,1.85,60,52.3",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toBe("D1 error");
  });

  it("should record an EBATT-994 catalogue-rate refusal per submitted row and import nothing", async () => {
    // The writer module is mocked here, so this pins the engine's catch contract: whatever the
    // replace throws becomes one errors[] entry per row of that model. discharge-writer-sqlite.test.ts
    // proves the real refusal through the real writer.
    mockReplaceDischargeRates.mockRejectedValue(
      new Error(
        "Battery 'T12V100A': Published discharge data implies up to 190.0 Ah from a 100 Ah battery " +
          "(1.90× rated) at 600 min. The likely cause is the datasheet's watts per cell stored in the " +
          "amps column; the series was not written.",
      ),
    );

    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "T12V100A,1.8,60,30",
      "T12V100A,1.8,600,19",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, 'ebatt');

    expect(result.type).toBe("discharge_rates");
    expect(result.totalRows).toBe(2);
    expect(result.imported).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.skipped).toBe(2);
    expect(result.errors.map((e) => e.row)).toEqual([2, 3]);
    expect(result.errors.every((e) => e.message.includes("watts per cell"))).toBe(true);
  });

  it("should validate discharge rate values", async () => {
    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "T12V100A,6.0,60,52.3",
      "T12V100A,1.85,60.5,52.3",
      "T12V100A,1.85,60,-10",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, 'ebatt');

    expect(result.imported).toBe(0);
    expect(result.errors.length).toBeGreaterThanOrEqual(3);
  });

  it("should pass tenantId to getBatteryByModelName", async () => {
    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "T12V100A,1.85,60,52.3",
      "",
    ].join("\n");

    await importDischargeRates(mockDb, csv, 'atlas');

    expect(mockGetBatteryByModelName).toHaveBeenCalledWith(mockDb, 'atlas', 'T12V100A');
  });

  // EBATT-408 §2.7 — error-severity rules on the allow-list now BLOCK an
  // insert instead of merely reporting.
  //
  // Every call below passes `{ skipValidation: false }` explicitly. The rest of
  // this suite calls importDischargeRates with no options, which leaves
  // `options?.skipValidation` undefined — validateImportData never runs there,
  // so an enforcement test written without this option asserts nothing while
  // appearing green.
  describe("EBATT-408 enforcement", () => {
    const ENFORCING = { skipValidation: false } as const;

    it("should reject a synthetic C/t model without touching its stored curve", async () => {
      // Delivered Ah is exactly 100 at every duration — DR-SYN-001 fires.
      const csv = [
        "model_name,end_voltage_vpc,duration_minutes,amps",
        "SYN-100,1.85,30,200",
        "SYN-100,1.85,60,100",
        "SYN-100,1.85,120,50",
        "SYN-100,1.85,240,25",
        "",
      ].join("\n");

      const result = await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

      expect(result.imported).toBe(0);
      // The whole point: the existing curve must survive the rejected upload.
      expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
      expect(
        result.errors.some((e) => e.message.includes("[DR-SYN-001]")),
      ).toBe(true);
      expect(result.skipped).toBe(4);
    });

    it("should reject only the synthetic model when a measured one is present", async () => {
      // EBATT-408 Sprint 5: chemistry is now resolved for EVERY distinct model
      // BEFORE validation runs, so getBatteryByModelName IS legitimately called
      // for the model validation is about to reject. Keying the mock on model
      // name (rather than queueing call-ordered values) makes the assertions
      // below independent of how many times, or in what order, it is called.
      mockGetBatteryByModelName.mockImplementation(
        (_db: unknown, _tenant: unknown, name: string) =>
          Promise.resolve(
            name === "SYN-100"
              ? { id: 11, manufacturer_id: 1, deactivated: false, chemistry: "VRLA" }
              : { id: 20, manufacturer_id: 1, deactivated: false, chemistry: "VRLA" },
          ),
      );

      const csv = [
        "model_name,end_voltage_vpc,duration_minutes,amps",
        "SYN-100,1.85,30,200",
        "SYN-100,1.85,60,100",
        "SYN-100,1.85,120,50",
        // Delivered Ah 250 / 300 / 340 — a measured curve.
        "VRLA-A,1.85,30,500",
        "VRLA-A,1.85,60,300",
        "VRLA-A,1.85,120,170",
        "",
      ].join("\n");

      const result = await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

      expect(result.imported).toBe(3);
      expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
      expect(mockReplaceDischargeRates.mock.calls[0][1]).toBe(20);
      expect(mockReplaceDischargeRates.mock.calls[0][2]).toHaveLength(3);
      // The property that matters, asserted directly rather than through the
      // former `getBatteryByModelName was never called for SYN-100` proxy: the
      // rejected model's stored curve is never replaced, and the only replace is
      // the accepted model's.
      expect(mockReplaceDischargeRates).not.toHaveBeenCalledWith(
        mockDb,
        11,
        expect.any(Array),
      );
    });

    it("should NOT block on DR-DUR-001, which stays advisory", async () => {
      // Pins the allow-list decision in
      // docs/plans/EBATT-408-Sprint4-implementation-plan.md §3: 80 of the 88
      // catalogued models carry a row beyond the 480-minute cap, so enforcing
      // DR-DUR-001 would reject the live catalogue on re-import. If a later
      // change makes enforcement blanket, this test fails — deliberately.
      const csv = [
        "model_name,end_voltage_vpc,duration_minutes,amps",
        "LONG-RUN,1.85,60,300",
        "LONG-RUN,1.85,120,170",
        "LONG-RUN,1.85,600,40",
        "",
      ].join("\n");

      const result = await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

      expect(result.imported).toBe(3);
      expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
      // Reported, but not enforced.
      expect(
        result.errors.some((e) => e.message.includes("[DR-DUR-001]")),
      ).toBe(true);
    });

    it("should import a clean measured series unchanged with validation on", async () => {
      const csv = [
        "model_name,end_voltage_vpc,duration_minutes,amps",
        "VRLA-A,1.85,30,500",
        "VRLA-A,1.85,60,300",
        "VRLA-A,1.85,120,170",
        "",
      ].join("\n");

      const result = await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

      expect(result.imported).toBe(3);
      expect(result.totalRows).toBe(3);
      expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
      expect(
        result.errors.some((e) => e.message.includes("[DR-SYN-001]")),
      ).toBe(false);
    });

    // EBATT-408 Sprint 5 — the chemistry-conditional EODV guard, end to end.
    // Chemistry never appears in the CSV: importDischargeRates resolves it from
    // the catalogue (the mock below) before validation runs. That is the wiring
    // under test.
    describe("chemistry-conditional EODV guard", () => {
      /** Catalogue chemistry for every model in the CSV under test. */
      function catalogueChemistry(chemistry: string): void {
        mockGetBatteryByModelName.mockResolvedValue({
          id: 10,
          manufacturer_id: 1,
          deactivated: false,
          chemistry,
        });
      }

      it("rejects a VRLA model whose rows sit at the lithium sentinel", async () => {
        // Delivered Ah 300/340/380 — rising, so DR-SYN-001 stays silent and
        // DR-EVP-001 is the only enforcing rule in play.
        const csv = [
          "model_name,end_voltage_vpc,duration_minutes,amps",
          "VRLA-ZERO,0,60,300",
          "VRLA-ZERO,0,120,170",
          "VRLA-ZERO,0,240,95",
          "",
        ].join("\n");
        catalogueChemistry("VRLA");

        const result = await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

        expect(result.imported).toBe(0);
        expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
        expect(
          result.errors.some((e) => e.message.includes("[DR-EVP-001]")),
        ).toBe(true);
      });

      it("admits a LiFePO4 model at the sentinel — the Question 2 ruling, observable", async () => {
        // Delivered Ah 100/110/120 — a measured shape, so DR-SYN-001 is silent.
        const csv = [
          "model_name,end_voltage_vpc,duration_minutes,amps",
          "LFP-A,0,30,200",
          "LFP-A,0,60,110",
          "LFP-A,0,120,60",
          "",
        ].join("\n");
        catalogueChemistry("LiFePO4");

        const result = await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

        expect(result.imported).toBe(3);
        expect(
          result.errors.some((e) => e.message.includes("[DR-EVP-001]")),
        ).toBe(false);
        expect(
          result.errors.some((e) => e.message.includes("[DR-SYN-001]")),
        ).toBe(false);
      });

      it("rejects a LiFePO4 model at a per-cell end voltage the old range permitted", async () => {
        // discharge-rules.ts's former LiFePO4 range { min: 2.40, max: 3.20 }
        // ACCEPTED 2.5. EODV_POLICY reverses that.
        const csv = [
          "model_name,end_voltage_vpc,duration_minutes,amps",
          "LFP-B,2.5,30,200",
          "LFP-B,2.5,60,110",
          "LFP-B,2.5,120,60",
          "",
        ].join("\n");
        catalogueChemistry("LiFePO4");

        const result = await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

        expect(result.imported).toBe(0);
        expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
        expect(
          result.errors.some((e) => e.message.includes("[DR-EVP-001]")),
        ).toBe(true);
      });

      it("queries the catalogue once per distinct model, not once per row", async () => {
        // SPEC §7: the pre-pass caches into batteryCache and the insert loop
        // reuses it.
        const csv = [
          "model_name,end_voltage_vpc,duration_minutes,amps",
          "VRLA-A,1.85,30,500",
          "VRLA-A,1.85,60,300",
          "VRLA-A,1.85,120,170",
          "",
        ].join("\n");
        catalogueChemistry("VRLA");

        await importDischargeRates(mockDb, csv, 'ebatt', ENFORCING);

        expect(mockGetBatteryByModelName).toHaveBeenCalledTimes(1);
      });
    });
  });

  // EBATT-444 Sprint 2 — DR-MON-002 is reachable from the IMPORTER, not only
  // from the unit test at src/__tests__/validation/discharge-cross-voltage.test.ts.
  // Sprint 1 proved the rule by calling `rule.validate(rows)` directly; these
  // tests drive a CSV through importDischargeRates, the way the admin ingest
  // path is actually driven.
  //
  // Every figure is transcribed from
  // docs/references/BATTERY-VOLTAGE-EVIDENCE-2026-08-25.md §5, not invented.
  describe("EBATT-444 DR-MON-002 through the importer", () => {
    // Load-bearing: `skipValidation` defaults to undefined, and the gate in
    // importDischargeRates is `options?.skipValidation === false`. Omit this and
    // validateImportData never runs — the assertions below would go green while
    // proving nothing.
    const VALIDATING = { skipValidation: false } as const;

    const MODEL = "12TS01050";
    /** Evidence doc §5: durations 5/10/15/30 min then 1,2,3,4,5,6,8,10 h. */
    const OPZS_DURATIONS = [5, 10, 15, 30, 60, 120, 180, 240, 300, 360, 480, 600];
    /** Evidence doc §5: the 1.75 VPC series — and, byte-for-byte, the 1.67 one. */
    const OPZS_175_AMPS = [
      65.0, 56.0, 48.0, 36.0, 26.5, 18.4, 14.0, 11.6, 9.8, 8.6, 7.2, 6.2,
    ];

    type DischargeRow = {
      end_voltage_vpc: number;
      duration_minutes: number;
      amps: number;
    };

    /** Header is byte-exact against REQUIRED_DISCHARGE_HEADERS. */
    function toCsv(rows: DischargeRow[]): string {
      return [
        "model_name,end_voltage_vpc,duration_minutes,amps",
        ...rows.map(
          (r) =>
            `${MODEL},${r.end_voltage_vpc},${r.duration_minutes},${r.amps}`,
        ),
        "",
      ].join("\n");
    }

    /**
     * EBATT-491 — `toCsv` above hardcodes MODEL, so it cannot express the
     * two-model CSV the granularity case needs. Same byte-exact header.
     */
    function toCsvFor(
      groups: Array<{ model: string; rows: DischargeRow[] }>,
    ): string {
      return [
        "model_name,end_voltage_vpc,duration_minutes,amps",
        ...groups.flatMap(({ model, rows }) =>
          rows.map(
            (r) =>
              `${model},${r.end_voltage_vpc},${r.duration_minutes},${r.amps}`,
          ),
        ),
        "",
      ].join("\n");
    }

    /**
     * The measured defect. The 1.67 column is a copy of the 1.75 column, so at
     * 5 min the series reads 1.75 -> 65.0, 1.70 -> 80.0, 1.67 -> 65.0,
     * 1.65 -> 83.0. The doc publishes a full 12-point series only for 1.75 and
     * 1.67; this fixture reflects exactly that.
     */
    function defectiveRows(): DischargeRow[] {
      const rows: DischargeRow[] = [];
      for (const evpc of [1.75, 1.67]) {
        OPZS_DURATIONS.forEach((duration_minutes, i) => {
          rows.push({
            end_voltage_vpc: evpc,
            duration_minutes,
            amps: OPZS_175_AMPS[i],
          });
        });
      }
      rows.push({ end_voltage_vpc: 1.7, duration_minutes: 5, amps: 80.0 });
      rows.push({ end_voltage_vpc: 1.65, duration_minutes: 5, amps: 83.0 });
      return rows;
    }

    /**
     * THE FALSIFIER's fixture: the same shape, but amps rise strictly as end
     * voltage falls and no two columns are identical. Without this a rule that
     * flagged everything would pass the reproduction test.
     */
    function wellFormedRows(): DischargeRow[] {
      const rows: DischargeRow[] = [];
      OPZS_DURATIONS.forEach((duration_minutes, i) => {
        rows.push({
          end_voltage_vpc: 1.75,
          duration_minutes,
          amps: OPZS_175_AMPS[i],
        });
        rows.push({
          end_voltage_vpc: 1.67,
          duration_minutes,
          // 2 dp so the CSV carries no float-formatting noise.
          amps: Number((OPZS_175_AMPS[i] * 1.06).toFixed(2)),
        });
      });
      rows.push({ end_voltage_vpc: 1.7, duration_minutes: 5, amps: 68.0 });
      rows.push({ end_voltage_vpc: 1.65, duration_minutes: 5, amps: 72.0 });
      return rows;
    }

    /** In-memory equivalent of the CSV, for the direct-validator assertion. */
    function defectiveRecords(): Record<string, unknown>[] {
      return defectiveRows().map((r) => ({
        model_name: MODEL,
        chemistry: "VLA",
        ...r,
      }));
    }

    beforeEach(() => {
      // The OPzS block range is flooded lead-acid. EODV_POLICY gives VLA the
      // same {1.60, 2.00} window as VRLA and every fixture end voltage
      // (1.75/1.70/1.67/1.65) sits inside it, so no DR-EVP rule can fire and be
      // mistaken for the DR-MON-002 signal.
      mockGetBatteryByModelName.mockResolvedValue({
        id: 31,
        manufacturer_id: 1,
        deactivated: false,
        chemistry: "VLA",
      });
    });

    it("surfaces DR-MON-002 through the importer's own result", async () => {
      const result = await importDischargeRates(
        mockDb,
        toCsv(defectiveRows()),
        "ebatt",
        VALIDATING,
      );

      expect(result.validationResult?.valid).toBe(false);
      expect(
        result.errors.some((e) => e.message.includes("[DR-MON-002]")),
      ).toBe(true);
    });

    it("leaves DR-MON-002 absent on a well-formed fixture", async () => {
      const result = await importDischargeRates(
        mockDb,
        toCsv(wellFormedRows()),
        "ebatt",
        VALIDATING,
      );

      expect(
        result.errors.some((e) => e.message.includes("[DR-MON-002]")),
      ).toBe(false);
      // EBATT-491 AC5(a): under an enforcing regime "no error reported" and
      // "the data landed" are no longer the same claim, so assert both. A rule
      // that rejected everything would pass the rejection test below and fail
      // here — this is that test's falsifier.
      expect(result.imported).toBeGreaterThan(0);
      expect(mockReplaceDischargeRates).toHaveBeenCalled();
    });

    it("rejects the defective model as a group — DR-MON-002 is enforcing", async () => {
      // EBATT-491 promoted DR-MON-002 (and DR-MON-001) into
      // ENFORCING_DISCHARGE_RULE_IDS, so the defective model now lands in
      // `rejectedModels` and nothing is written for it. This test is the pin on
      // that promotion: it previously asserted the opposite (report-only), and
      // inverting it is the whole point of the spec.
      const result = await importDischargeRates(
        mockDb,
        toCsv(defectiveRows()),
        "ebatt",
        VALIDATING,
      );

      expect(result.imported).toBe(0);
      expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
      // THE load-bearing assertion. The replace runs BEFORE the inserts, and
      // the `continue` at import-engine.ts:422 precedes it — so a rejected
      // model's STORED curve is never destroyed. If this ever goes red the
      // promotion is data-losing.
      expect(
        result.errors.some(
          (e) =>
            e.message.includes("rejected as a group") &&
            e.message.includes(MODEL),
        ),
      ).toBe(true);
    });

    it("rejects only the defective model when a clean one shares the CSV", async () => {
      // EBATT-491 AC5(b) — granularity. The single-model case above cannot
      // distinguish "rejects this model" from "rejects the file".
      //
      // CLEAN-1 is checked against every other enforcing rule so the assertion
      // isolates DR-MON: delivered Ah is 250/300/340 (rising), so DR-SYN-001
      // stays silent; 1.75 sits inside the VLA {1.60, 2.00} EODV window this
      // block's beforeEach establishes, so neither DR-EVP rule fires; a single
      // end-voltage column gives DR-MON-002 nothing to compare; and all
      // durations are <= 480 so DR-DUR-001 is silent (and report-only anyway).
      const CLEAN = "CLEAN-1";

      // The block's beforeEach gives EVERY model battery id 31, which would
      // make the delete-target assertions below meaningless. Key on the name
      // instead (the pattern already used at :402-409).
      mockGetBatteryByModelName.mockImplementation(
        (_db: unknown, _tenant: unknown, name: string) =>
          Promise.resolve({
            id: name === MODEL ? 31 : 32,
            manufacturer_id: 1,
            deactivated: false,
            chemistry: "VLA",
          }),
      );

      const csv = toCsvFor([
        { model: MODEL, rows: defectiveRows() },
        {
          model: CLEAN,
          rows: [
            { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 500 },
            { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 300 },
            { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 170 },
          ],
        },
      ]);

      const result = await importDischargeRates(mockDb, csv, "ebatt", VALIDATING);

      expect(result.imported).toBe(3);
      expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
      // The clean model's curve is replaced; the rejected model's survives.
      expect(mockReplaceDischargeRates.mock.calls[0][1]).toBe(32);
      expect(mockReplaceDischargeRates.mock.calls[0][2]).toHaveLength(3);
      expect(mockReplaceDischargeRates).not.toHaveBeenCalledWith(
        mockDb,
        31,
        expect.any(Array),
      );

      const groupMessages = result.errors
        .map((e) => e.message)
        .filter((m) => m.includes("rejected as a group"));
      expect(groupMessages.some((m) => m.includes(MODEL))).toBe(true);
      expect(groupMessages.some((m) => m.includes(CLEAN))).toBe(false);
    });

    it("back-maps the DR-MON-002 row anchor — the whole file is NOT rejected", async () => {
      // SPEC §2.6's fail-closed guard, pinned rather than trusted. An enforcing
      // issue whose `row` does not resolve to a model sets `rejectedAll` and
      // rejects the entire upload (import-engine.ts:336-344, :351-358).
      // Sub-check B's anchor — "the lowest shared duration on the LOWER
      // end-voltage column" (discharge-rules.ts:469-473) — is a real data row,
      // so `rows[issue.row - 1]` resolves and only the model group is dropped.
      const result = await importDischargeRates(
        mockDb,
        toCsv(defectiveRows()),
        "ebatt",
        VALIDATING,
      );

      expect(
        result.errors.some((e) => /whole file rejected/i.test(e.message)),
      ).toBe(false);
    });

    it("exposes the literal ruleId through validateImportData", async () => {
      // The importer's `validationResult` is a summary — { valid, totalRules,
      // passed, failed, warnings, issueCount, executionTimeMs } — with no
      // `issues` array, so the spec's `ruleId: "DR-MON-002"` wording is asserted
      // against the same validator importDischargeRates calls. `db` is omitted:
      // it is optional and only feeds DR-REF-001's existing-model lookup.
      const result = await validateImportData(
        defectiveRecords(),
        "discharge_rates",
      );

      expect(result.valid).toBe(false);
      expect(result.issues.some((i) => i.ruleId === "DR-MON-002")).toBe(true);
    });
  });
});

/**
 * ebatt-ai/ebatt#947 — "Import successful (0 records processed)", in green,
 * for a 36-row discharge CSV that landed nothing.
 *
 * The parser was NOT the cause (see the quoted-field test below, which pins
 * that). What these tests pin is the reporting: a row that does not land must
 * carry a reason the operator can read, and a group rejection must not be a
 * silent `continue`.
 */
describe("#947 — a row that does not land must say why", () => {
  const VALIDATING = { skipValidation: false } as const;

  /** The real production model name: quoted in CSV, pipe-bearing, 22 chars. */
  const HOPPECKE = "grid | Xtreme VR 12-80";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("imports a QUOTED, pipe-bearing model_name end to end", async () => {
    // DoD #3. The field is quoted because the exporter quotes it; parseCsv must
    // strip the delimiters so the catalogue lookup sees the same 22 characters
    // production stores. A regression here reproduces #947 exactly.
    mockGetBatteryByModelName.mockResolvedValue({
      id: 101,
      manufacturer_id: 7,
      deactivated: false,
      chemistry: "VRLA",
    });

    const durations = [60, 120, 180, 240, 300, 360, 420, 480, 600];
    const amps: Record<number, number[]> = {
      1.75: [65.0, 36.4, 25.6, 19.9, 16.3, 13.8, 12.0, 10.6, 8.7],
      1.8: [63.4, 35.7, 25.2, 19.5, 16.0, 13.6, 11.8, 10.5, 8.6],
      1.85: [60.4, 34.2, 24.2, 18.8, 15.4, 13.1, 11.4, 10.2, 8.3],
      1.9: [55.0, 31.4, 22.3, 17.4, 14.3, 12.2, 10.6, 9.5, 7.8],
    };
    const lines = ["model_name,end_voltage_vpc,duration_minutes,amps"];
    for (const evpc of [1.75, 1.8, 1.85, 1.9]) {
      durations.forEach((d, i) => {
        lines.push(`"${HOPPECKE}",${evpc.toFixed(2)},${d},${amps[evpc][i]}`);
      });
    }
    lines.push("");

    const result = await importDischargeRates(
      mockDb,
      lines.join("\n"),
      "ebatt",
      VALIDATING,
    );

    // The lookup must receive the UNQUOTED name.
    expect(mockGetBatteryByModelName).toHaveBeenCalledWith(
      mockDb,
      "ebatt",
      HOPPECKE,
    );
    expect(result.totalRows).toBe(36);
    expect(result.imported).toBe(36);
    expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
    expect(mockReplaceDischargeRates.mock.calls[0][2]).toHaveLength(36);
  });

  it("names the tenant when the model is not in the catalogue", async () => {
    // Prod has TWO active tenants (ebatt / ethospower) and
    // getBatteryByModelName is tenant-scoped, so "not found" is ambiguous
    // without the tenant. Same file, wrong host = a legitimate miss.
    mockGetBatteryByModelName.mockResolvedValue(null);

    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      `"${HOPPECKE}",1.75,60,65.0`,
      "",
    ].join("\n");

    const result = await importDischargeRates(
      mockDb,
      csv,
      "ethospower",
      VALIDATING,
    );

    expect(result.imported).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain(HOPPECKE);
    expect(result.errors[0].message).toContain("ethospower");
  });

  it("explains the skip for the CLEAN rows of a group-rejected model", async () => {
    // import-engine's group rejection is a bare `continue`: the offending row
    // keeps its [RULE-ID] message, but the model's other rows vanish with
    // nothing said. DR-SYN-001 rejects the whole model here.
    mockGetBatteryByModelName.mockResolvedValue({
      id: 55,
      manufacturer_id: 1,
      deactivated: false,
      chemistry: "VRLA",
    });

    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "SYN-100,1.85,30,200",
      "SYN-100,1.85,60,100",
      "SYN-100,1.85,120,50",
      "SYN-100,1.85,240,25",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, "ebatt", VALIDATING);

    expect(result.imported).toBe(0);
    expect(
      result.errors.some(
        (e) => e.message.includes("SYN-100") && /rejected/i.test(e.message),
      ),
    ).toBe(true);
  });

  it("explains a whole-file rejection when an enforcing rule throws", async () => {
    // engine.ts synthesizes { severity: "error", ruleId, no row } on ANY rule
    // throw or timeout. import-engine back-maps that to no model and sets
    // rejectedAll — so an exception inside DR-SYN-001/DR-EVP-00x silently
    // rejects the entire upload. The comment at the fail-closed branch claims
    // this is unreachable; it is not.
    mockGetBatteryByModelName.mockResolvedValue({
      id: 60,
      manufacturer_id: 1,
      deactivated: false,
      chemistry: "VRLA",
    });

    const { DISCHARGE_RULES } = await import(
      "@/lib/validation/rules/discharge-rules"
    );
    const syn = DISCHARGE_RULES.find((r) => r.id === "DR-SYN-001")!;
    const spy = vi.spyOn(syn, "validate").mockImplementation(() => {
      throw new Error("boom");
    });

    try {
      const csv = [
        "model_name,end_voltage_vpc,duration_minutes,amps",
        "OK-1,1.85,60,50",
        "OK-1,1.85,120,30",
        "OK-1,1.85,240,20",
        "",
      ].join("\n");

      const result = await importDischargeRates(
        mockDb,
        csv,
        "ebatt",
        VALIDATING,
      );

      expect(result.imported).toBe(0);
      expect(
        result.errors.some((e) => /whole file|entire file|all rows/i.test(e.message)),
      ).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("reports every error row as a CSV line number, not a data index", async () => {
    // Validation issues push `issue.row` (1-based over the DATA rows) while Zod
    // and DB errors push `i + 2` (the physical CSV line). The same row was
    // reported under two different numbers. Line 2 is the first data row.
    mockGetBatteryByModelName.mockResolvedValue({
      id: 70,
      manufacturer_id: 1,
      deactivated: false,
      chemistry: "VRLA",
    });

    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "DUR-1,1.85,600,20", // line 2 — DR-DUR-001 (report-only, 480 cap)
      "DUR-1,1.85,120,30",
      "DUR-1,1.85,60,50",
      "",
    ].join("\n");

    const result = await importDischargeRates(mockDb, csv, "ebatt", VALIDATING);

    const dur = result.errors.find((e) => e.message.includes("[DR-DUR-001]"));
    expect(dur).toBeDefined();
    expect(dur!.row).toBe(2);
  });
});
