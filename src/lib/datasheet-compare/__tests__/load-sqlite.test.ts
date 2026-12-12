/**
 * EBATT-718 Sprint 2, SPEC §5 Sprint 2 case 5: `loadStoredBattery` and `loadReading` against real
 * SQLite (precedent `review-sqlite-harness.ts`). A5: this file builds `datasheet_extractions` itself
 * from migration 0010's CREATE TABLE block; neither shared harness is edited.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReviewDb } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import { attestedColumnNames } from "@/lib/catalogue-review/descriptors";
import { loadReading, loadStoredBattery } from "../load";

const MIGRATION_0010 = join(process.cwd(), "migrations", "0010_datasheet-extractions.sql");

/** A5: the extraction table, built locally from its migration's CREATE TABLE block. */
function applyExtractionsDdl(db: ReturnType<typeof createReviewDb>["db"]): void {
  const source = readFileSync(MIGRATION_0010, "utf-8");
  const start = source.indexOf("CREATE TABLE datasheet_extractions (");
  const end = source.indexOf(") STRICT;", start);
  if (start < 0 || end < 0) throw new Error("datasheet_extractions CREATE TABLE block not found in migration 0010");
  db.exec(source.slice(start, end + ") STRICT;".length));
}

const VALID_READING = JSON.stringify({
  manufacturer: { name: "Enersys" },
  batteries: [
    {
      model_name: "S512/100",
      product_range: "S-series",
      chemistry: "VRLA",
      nominal_voltage: 12,
      cell_count: 6,
      nominal_capacity_ah: 200,
      weight_kg: 60,
      length_mm: 500,
      width_mm: 200,
      height_mm: 250,
      design_life_years: 12,
      source_page: 2,
    },
  ],
  dischargeRates: [{ model_name: "S512/100", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 40, source_page: 2 }],
  confidence: 0.93,
  warnings: [],
  pageCount: 4,
});

function seed(db: ReturnType<typeof createReviewDb>["db"]): void {
  db.exec(`
    INSERT INTO manufacturers (id, name, vendor_type) VALUES (7180000, 'Enersys', 'battery');
    INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
      cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years,
      capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c)
    VALUES (7180001, 7180000, 'S512/100', 'S-series', 'VRLA', 12, 6, 200, 60, 500, 200, 250, 12, 10, 1.8, 25);
    INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES
      (7180001, 1.8, 120, 20),
      (7180001, 1.8, 60, 40),
      (7180001, 1.75, 240, 10),
      (7180001, 1.7, 300, 8),
      (7180001, 1.67, 600, 4),
      (7180001, 1.6, 480, 6);
    INSERT INTO datasheet_extractions (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count,
      extraction_model, extraction_confidence, status, extracted_data_json)
    VALUES
      (7180001, 7180000, 'datasheets/7180001.pdf', 'enersys.pdf', 1024, 4, 'claude', 0.93, 'review', '${VALID_READING}'),
      (7180003, 7180000, 'datasheets/7180003.pdf', 'pending.pdf', 1024, NULL, 'claude', NULL, 'extracting', NULL),
      (7180004, 7180000, 'datasheets/7180004.pdf', 'broken.pdf', 1024, NULL, 'claude', NULL, 'review', '{"'),
      (7180005, 7180000, 'datasheets/7180005.pdf', 'wrong.pdf', 1024, NULL, 'claude', NULL, 'review', '{"manufacturer":{}}');
  `);
}

let sqlite: ReturnType<typeof createReviewDb>;

beforeEach(() => {
  sqlite = createReviewDb();
  applyExtractionsDdl(sqlite.db);
  seed(sqlite.db);
});

afterEach(() => {
  sqlite.db.close();
});

describe("loadStoredBattery", () => {
  it("should return the attested values, the manufacturer name and the table in key order", async () => {
    const stored = await loadStoredBattery(sqlite.d1, 7180001);
    expect(stored).not.toBeNull();
    if (stored === null) throw new Error("expected battery 7180001");

    expect(stored.id).toBe("7180001");
    expect(stored.name).toBe("S512/100");
    expect(stored.manufacturerName).toBe("Enersys");
    expect(Object.keys(stored.attested)).toEqual([...attestedColumnNames("batteries")]);
    expect(stored.attested.nominal_capacity_ah).toBe(200);
    expect(stored.attested.chemistry).toBe("VRLA");
    expect(stored.attested.design_life_years).toBe(12);
    expect(stored.attested.capacity_rate_hours).toBe(10);
    expect(stored.attested.end_cell_voltage).toBe(1.8);
    expect(stored.attested.capacity_ref_temp_c).toBe(25);

    expect(stored.dischargeRates).toEqual([
      { endVoltageVpc: 1.6, durationMinutes: 480, amps: 6 },
      { endVoltageVpc: 1.67, durationMinutes: 600, amps: 4 },
      { endVoltageVpc: 1.7, durationMinutes: 300, amps: 8 },
      { endVoltageVpc: 1.75, durationMinutes: 240, amps: 10 },
      { endVoltageVpc: 1.8, durationMinutes: 60, amps: 40 },
      { endVoltageVpc: 1.8, durationMinutes: 120, amps: 20 },
    ]);
  });

  it("should return null for a missing id", async () => {
    expect(await loadStoredBattery(sqlite.d1, 9999999)).toBeNull();
  });
});

describe("loadReading", () => {
  it("should return the parsed datasheet for a stored reading", async () => {
    const reading = await loadReading(sqlite.d1, 7180001);
    expect(reading.kind).toBe("ok");
    if (reading.kind !== "ok") throw new Error("expected a readable extraction");
    expect(reading.row.id).toBe(7180001);
    expect(reading.row.status).toBe("review");
    expect(reading.datasheet.manufacturer.name).toBe("Enersys");
    expect(reading.datasheet.batteries[0].model_name).toBe("S512/100");
    expect(reading.datasheet.dischargeRates).toHaveLength(1);
  });

  it("should report not_found for a missing id", async () => {
    expect(await loadReading(sqlite.d1, 9999999)).toEqual({ kind: "not_found" });
  });

  it("should report no_reading with the status for NULL stored data", async () => {
    expect(await loadReading(sqlite.d1, 7180003)).toEqual({ kind: "no_reading", status: "extracting" });
  });

  it("should report unreadable for malformed JSON", async () => {
    const reading = await loadReading(sqlite.d1, 7180004);
    expect(reading.kind).toBe("unreadable");
    if (reading.kind !== "unreadable") throw new Error("expected unreadable");
    expect(reading.reason.length).toBeGreaterThan(0);
  });

  it("should report unreadable for a stored reading that fails the schema", async () => {
    const reading = await loadReading(sqlite.d1, 7180005);
    expect(reading.kind).toBe("unreadable");
    if (reading.kind !== "unreadable") throw new Error("expected unreadable");
    expect(reading.reason).toContain("manufacturer");
  });
});
