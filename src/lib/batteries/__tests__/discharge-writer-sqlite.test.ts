/**
 * EBATT-715 Sprint 4 (spec §5 tests 1–3 and 5): the discharge-table replace lapses a review only when
 * the table actually changes.
 *
 * Real `node:sqlite` through `createReviewDb()` (EBATT-711 harness), which applies migrations 0102
 * and 0103's battery triggers; the discharge set is attested by descriptors/batteries.ts. Every float
 * stays at ≤4 decimals for a clean node:sqlite round trip; record counts are deltas against a
 * baseline read, never literals.
 *
 * Test 5's split (plan D5): the duplicate-pair rollback is proved at `replaceDischargeRates` level
 * and again through `importDischargeRates`'s error rows; whether an enforcing validation rule would
 * have rejected the same file first is not a property this file leans on (validation is off by
 * default, so the write path is what is exercised).
 *
 * EBATT-764 (#833) tests 1–3: the replace refuses a DR-SYN-001 derived series (constant delivered Ah)
 * before any statement, and still writes a measured series and a two-point (`unknown`) one.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { importDischargeRates } from "@/lib/import-export/import-engine";
import { upsertBattery } from "../catalogue-writer";
import {
  CatalogueRateQualityError,
  CATALOGUE_RATE_WATTS_CAUSE,
  DISCHARGE_LAPSE_NOTE,
  SyntheticDischargeSeriesError,
  replaceDischargeRates,
  type DischargeRateWrite,
} from "../discharge-writer";
import {
  createReviewDb,
  markBatteryVerified,
  rowsOf,
} from "../../catalogue-review/__tests__/review-sqlite-harness";

type Row = Record<string, unknown>;

const BASE = {
  tenant_id: "ebatt",
  manufacturer_id: 1,
  model_name: "EB715-DISCHARGE",
  product_range: "EB715 range",
  chemistry: "VRLA",
  nominal_voltage: 2,
  cell_count: 1,
  nominal_capacity_ah: 100,
  weight_kg: 8.5,
  length_mm: 171,
  width_mm: 111,
  height_mm: 330,
  design_life_years: 20,
} as const;

const RATES: DischargeRateWrite[] = [
  { end_voltage_vpc: 1.85, duration_minutes: 60, amps: 52.5 },
  { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 30.25 },
  { end_voltage_vpc: 1.75, duration_minutes: 240, amps: 16.5 },
];

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createReviewDb());
});

afterEach(() => {
  db.close();
});

/** Sort helper matching the SELECT below, so table equality is order-independent. */
function sorted(rates: readonly DischargeRateWrite[]): DischargeRateWrite[] {
  return [...rates].sort(
    (a, b) =>
      b.end_voltage_vpc - a.end_voltage_vpc || a.duration_minutes - b.duration_minutes,
  );
}

function storedRates(id: number): Row[] {
  return rowsOf(
    db,
    "SELECT end_voltage_vpc, duration_minutes, amps FROM discharge_rates " +
      "WHERE battery_id = ? ORDER BY end_voltage_vpc DESC, duration_minutes ASC",
    id,
  );
}

function batteryRow(id: number): Row {
  return rowsOf(db, "SELECT * FROM batteries WHERE id = ?", id)[0];
}

function batteryStatus(id: number): string {
  return batteryRow(id).review_status as string;
}

function productStatus(id: number): string {
  return rowsOf(db, "SELECT review_status FROM products WHERE id = ?", `prd_bat_${id}`)[0]
    .review_status as string;
}

function countRecords(id: number): number {
  return Number(
    rowsOf(
      db,
      "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ?",
      String(id),
    )[0].n,
  );
}

function countLapses(id: number): number {
  return Number(
    rowsOf(
      db,
      "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? AND action = 'lapse'",
      String(id),
    )[0].n,
  );
}

function latestLapse(id: number): Row {
  return rowsOf(
    db,
    "SELECT * FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? ORDER BY id DESC LIMIT 1",
    String(id),
  )[0];
}

/** A verified battery (one review record, row and product raised) with `rates` stored. */
async function seedVerifiedBattery(
  modelName: string = BASE.model_name,
  rates: readonly DischargeRateWrite[] = RATES,
): Promise<number> {
  const { id } = await upsertBattery(d1, { ...BASE, model_name: modelName });
  await d1.batch(
    rates.map((r) =>
      d1
        .prepare(
          "INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)",
        )
        .bind(id, r.end_voltage_vpc, r.duration_minutes, r.amps),
    ),
  );
  markBatteryVerified(db, id);
  return id;
}

function csvOf(modelName: string, rates: readonly DischargeRateWrite[]): string {
  return [
    "model_name,end_voltage_vpc,duration_minutes,amps",
    ...rates.map(
      (r) => `${modelName},${r.end_voltage_vpc},${r.duration_minutes},${r.amps}`,
    ),
    "",
  ].join("\n");
}

describe("EBATT-715 discharge-table replace (real SQLite)", () => {
  it("test 1: the same tuples in another order keep the battery and product verified", async () => {
    const id = await seedVerifiedBattery();
    const recordsBefore = countRecords(id);
    const lapsesBefore = countLapses(id);

    await replaceDischargeRates(d1, id, [RATES[2], RATES[0], RATES[1]]);

    expect(batteryStatus(id)).toBe("verified");
    expect(productStatus(id)).toBe("verified");
    expect(countRecords(id)).toBe(recordsBefore);
    expect(countLapses(id)).toBe(lapsesBefore);
    expect(storedRates(id)).toEqual(sorted(RATES));
  });

  it("test 2: one changed amps value lapses the review once and stores the new table", async () => {
    const id = await seedVerifiedBattery();
    const lapsesBefore = countLapses(id);
    const changed = RATES.map((r) =>
      r.end_voltage_vpc === 1.8 ? { ...r, amps: 31.25 } : r,
    );

    await replaceDischargeRates(d1, id, changed);

    expect(batteryStatus(id)).toBe("unreviewed");
    expect(productStatus(id)).toBe("unreviewed");
    expect(countLapses(id)).toBe(lapsesBefore + 1);
    const record = latestLapse(id);
    expect(record.action).toBe("lapse");
    expect(record.note).toBe(DISCHARGE_LAPSE_NOTE);
    expect(record.status_before).toBe("verified");
    expect(record.status_after).toBe("unreviewed");
    expect(Number(batteryRow(id).last_review_id)).toBe(Number(record.id));
    expect(storedRates(id)).toEqual(sorted(changed));
  });

  it("test 3: on an unreviewed battery a changed table writes no record", async () => {
    const { id } = await upsertBattery(d1, { ...BASE, model_name: "EB715-UNREVIEWED" });
    await d1.batch(
      RATES.map((r) =>
        d1
          .prepare(
            "INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)",
          )
          .bind(id, r.end_voltage_vpc, r.duration_minutes, r.amps),
      ),
    );
    expect(countRecords(id)).toBe(0);

    await replaceDischargeRates(d1, id, [RATES[0], RATES[1]]);

    expect(batteryStatus(id)).toBe("unreviewed");
    expect(productStatus(id)).toBe("unreviewed");
    expect(countRecords(id)).toBe(0);
    expect(storedRates(id)).toEqual(sorted([RATES[0], RATES[1]]));
  });
});

describe("EBATT-715 importDischargeRates through the replace (real SQLite)", () => {
  const MODEL = "EB715-IMPORT";

  it("test 5: an unchanged CSV keeps the battery verified with no new record", async () => {
    const id = await seedVerifiedBattery(MODEL);
    const recordsBefore = countRecords(id);

    const result = await importDischargeRates(d1, csvOf(MODEL, RATES), "ebatt");

    expect(result.imported).toBe(3);
    expect(result.errors).toHaveLength(0);
    expect(batteryStatus(id)).toBe("verified");
    expect(countRecords(id)).toBe(recordsBefore);
    expect(storedRates(id)).toEqual(sorted(RATES));
  });

  it("test 5: a changed current lapses the battery once", async () => {
    const id = await seedVerifiedBattery(MODEL);
    const lapsesBefore = countLapses(id);
    const changed = RATES.map((r) =>
      r.amps === 52.5 ? { ...r, amps: 53.5 } : r,
    );

    const result = await importDischargeRates(d1, csvOf(MODEL, changed), "ebatt");

    expect(result.imported).toBe(3);
    expect(batteryStatus(id)).toBe("unreviewed");
    expect(countLapses(id)).toBe(lapsesBefore + 1);
    expect(storedRates(id)).toEqual(sorted(changed));
  });

  it("test 5: a repeated (voltage, minutes) pair rolls the whole replace back", async () => {
    const id = await seedVerifiedBattery();
    const recordsBefore = countRecords(id);

    await expect(
      replaceDischargeRates(d1, id, [RATES[0], { ...RATES[0], amps: 50 }]),
    ).rejects.toThrow(/UNIQUE constraint failed/);

    expect(storedRates(id)).toEqual(sorted(RATES));
    expect(batteryStatus(id)).toBe("verified");
    expect(productStatus(id)).toBe("verified");
    expect(countRecords(id)).toBe(recordsBefore);
  });

  it("test 5: the import reports the model's rows when the replace rolls back", async () => {
    const id = await seedVerifiedBattery(MODEL);
    const recordsBefore = countRecords(id);
    const duplicateCsv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      `${MODEL},1.85,60,52.5`,
      `${MODEL},1.85,60,50`,
      "",
    ].join("\n");

    const result = await importDischargeRates(d1, duplicateCsv, "ebatt");

    expect(result.imported).toBe(0);
    expect(result.errors.map((e) => e.row)).toEqual([2, 3]);
    expect(
      result.errors.some((e) => /constraint|UNIQUE/i.test(e.message)),
    ).toBe(true);
    expect(storedRates(id)).toEqual(sorted(RATES));
    expect(batteryStatus(id)).toBe("verified");
    expect(productStatus(id)).toBe("verified");
    expect(countRecords(id)).toBe(recordsBefore);
  });
});

/** C/t fill-in: 100 Ah delivered at every duration, so the spread is 0 and the verdict is `derived`. */
const DERIVED: DischargeRateWrite[] = [
  { end_voltage_vpc: 1.8, duration_minutes: 60, amps: 100 },
  { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 50 },
  { end_voltage_vpc: 1.8, duration_minutes: 240, amps: 25 },
  { end_voltage_vpc: 1.8, duration_minutes: 480, amps: 12.5 },
];

/** Delivered Ah 85, 94, 104, 112: rising with a spread of about 0.27, so the verdict is `measured`. */
const MEASURED: DischargeRateWrite[] = [
  { end_voltage_vpc: 1.8, duration_minutes: 60, amps: 85 },
  { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 47 },
  { end_voltage_vpc: 1.8, duration_minutes: 240, amps: 26 },
  { end_voltage_vpc: 1.8, duration_minutes: 480, amps: 14 },
];

describe("EBATT-764 DR-SYN-001 in replaceDischargeRates (real SQLite)", () => {
  it("test 1: should refuse a derived series and leave the stored table and records unchanged", async () => {
    const id = await seedVerifiedBattery();
    const recordsBefore = countRecords(id);

    const error: unknown = await replaceDischargeRates(d1, id, DERIVED).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SyntheticDischargeSeriesError);
    const message = (error as Error).message;
    expect(message).toMatch(/DR-SYN-001/);
    expect(message).toContain("1.8V/cell");
    expect(storedRates(id)).toEqual(sorted(RATES));
    expect(batteryStatus(id)).toBe("verified");
    expect(countRecords(id)).toBe(recordsBefore);
  });

  it("test 2: should write a measured series", async () => {
    const id = await seedVerifiedBattery();

    await replaceDischargeRates(d1, id, MEASURED);

    expect(storedRates(id)).toEqual(sorted(MEASURED));
  });

  it("test 3: should write a two-point series, whose verdict is unknown", async () => {
    const id = await seedVerifiedBattery();
    const twoPoint = DERIVED.slice(0, 2);

    await replaceDischargeRates(d1, id, twoPoint);

    expect(storedRates(id)).toEqual(sorted(twoPoint));
  });
});

/** A battery with `rates` stored and no review record; chemistry and capacity are explicit. */
async function seedBattery(
  modelName: string,
  chemistry: string,
  capacityAh: number,
  rates: readonly DischargeRateWrite[],
): Promise<number> {
  const { id } = await upsertBattery(d1, {
    ...BASE,
    model_name: modelName,
    chemistry,
    nominal_capacity_ah: capacityAh,
  });
  await d1.batch(
    rates.map((r) =>
      d1
        .prepare(
          "INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)",
        )
        .bind(id, r.end_voltage_vpc, r.duration_minutes, r.amps),
    ),
  );
  return id;
}

describe("EBATT-994 catalogue-rate refusal in replaceDischargeRates (real SQLite)", () => {
  const STORED_LOW: DischargeRateWrite[] = [{ end_voltage_vpc: 1.8, duration_minutes: 600, amps: 9.5 }];

  it("test 3: should refuse a VRLA 1.9x series and leave the stored table byte-identical", async () => {
    const id = await seedBattery("EB994-WATTS", "VRLA", 100, STORED_LOW);
    const before = storedRates(id);

    const error: unknown = await replaceDischargeRates(d1, id, [
      { end_voltage_vpc: 1.8, duration_minutes: 600, amps: 19 },
    ]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CatalogueRateQualityError);
    expect((error as CatalogueRateQualityError).code).toBe(
      "catalogue_rate_exceeds_rated_capacity",
    );
    const message = (error as Error).message;
    expect(message).toContain("EB994-WATTS");
    expect(message).toContain("190.0 Ah");
    expect(message).toContain("100 Ah");
    expect(message).toContain("600 min");
    expect(message).toContain("watts per cell");
    expect(message).toContain(CATALOGUE_RATE_WATTS_CAUSE);
    expect(storedRates(id)).toEqual(before);
  });

  it("test 4: should write a 1.15x series", async () => {
    const id = await seedBattery("EB994-CLEAN", "VRLA", 100, STORED_LOW);
    const accepted: DischargeRateWrite[] = [{ end_voltage_vpc: 1.8, duration_minutes: 600, amps: 11.5 }];

    await replaceDischargeRates(d1, id, accepted);

    expect(storedRates(id)).toEqual(sorted(accepted));
  });

  it("test 5: should never refuse a NiCd series, whatever the implied Ah", async () => {
    const id = await seedBattery("EB994-NICD", "NiCd", 100, STORED_LOW);
    const nickel: DischargeRateWrite[] = [{ end_voltage_vpc: 1.8, duration_minutes: 600, amps: 20 }];

    await replaceDischargeRates(d1, id, nickel);

    expect(storedRates(id)).toEqual(sorted(nickel));
  });

  it("test 6: should judge VLA like VRLA", async () => {
    const id = await seedBattery("EB994-VLA", "VLA", 100, STORED_LOW);
    const before = storedRates(id);

    await expect(
      replaceDischargeRates(d1, id, [{ end_voltage_vpc: 1.8, duration_minutes: 600, amps: 20 }]),
    ).rejects.toBeInstanceOf(CatalogueRateQualityError);

    expect(storedRates(id)).toEqual(before);
  });

  it("test 14: should report the refusal through importDischargeRates and write no rows", async () => {
    const id = await seedBattery("EB994-IMPORT", "VRLA", 100, STORED_LOW);
    const before = storedRates(id);
    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "EB994-IMPORT,1.8,600,19",
      "",
    ].join("\n");

    const result = await importDischargeRates(d1, csv, "ebatt");

    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(2);
    expect(result.errors[0].message).toContain("190.0 Ah");
    expect(result.errors[0].message).toContain("watts per cell");
    expect(storedRates(id)).toEqual(before);
  });
});
