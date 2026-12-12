/**
 * EBATT-715 Sprint 5 (spec §5 Sprint 5 tests 1–4, plan S5.5 P4): the batteries CSV import states and
 * clears the DV-3 rating basis, and a partly-stated basis is refused as a header set.
 *
 * Tests 2–4 run the real `importBatteries` (so the header rule and the write path are both exercised)
 * against real `node:sqlite` through `createReviewDb()` (EBATT-711 harness, migrations 0102 + 0103's
 * battery triggers). The harness seeds manufacturer 1 (Eltek), so the CSV names Eltek. Basis values
 * stay at ≤4 decimals (A3) and every line restates the whole nameplate (A6), so a basis change is the
 * only attested change the lapse trigger can see.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  batteryImportRowSchema,
  missingRatingBasisHeaders,
  RATING_BASIS_HEADERS,
} from "@/lib/import-export/schemas";
import { importBatteries } from "@/lib/import-export/import-engine";
import {
  createReviewDb,
  markBatteryVerified,
  rowsOf,
} from "@/lib/catalogue-review/__tests__/review-sqlite-harness";

type Row = Record<string, unknown>;

const BASE_COLUMNS = [
  "manufacturer",
  "model_name",
  "chemistry",
  "nominal_voltage",
  "cell_count",
  "nominal_capacity_ah",
  "length_mm",
  "width_mm",
  "height_mm",
  "product_range",
  "weight_kg",
  "design_life_years",
] as const;

const NAMEPLATE: Record<string, string> = {
  manufacturer: "Eltek",
  model_name: "EB715-BASIS",
  chemistry: "VRLA",
  nominal_voltage: "12",
  cell_count: "6",
  nominal_capacity_ah: "100",
  length_mm: "407",
  width_mm: "173",
  height_mm: "210",
  product_range: "EB715 range",
  weight_kg: "8.5",
  design_life_years: "20",
};

/** One CSV whose base columns are fixed; `extraHeaders`/`extraValues` append the basis or a decoy. */
function buildCsv(
  extraHeaders: readonly string[] = [],
  extraValues: readonly string[] = [],
  overrides: Record<string, string> = {},
): string {
  const value = BASE_COLUMNS.map(
    (column) => ({ ...NAMEPLATE, ...overrides })[column],
  ).join(",");
  return `${[...BASE_COLUMNS, ...extraHeaders].join(",")}\n${[value, ...extraValues].join(",")}\n`;
}

function batteryCount(db: SqliteDb): number {
  return Number(rowsOf(db, "SELECT COUNT(*) AS n FROM batteries")[0].n);
}

function batteryByModel(db: SqliteDb, modelName: string): Row | undefined {
  return rowsOf(db, "SELECT * FROM batteries WHERE model_name = ?", modelName)[0];
}

function productOf(db: SqliteDb, batteryId: number): Row | undefined {
  return rowsOf(db, "SELECT * FROM products WHERE id = ?", `prd_bat_${batteryId}`)[0];
}

function lapseCount(db: SqliteDb, batteryId: number): number {
  return Number(
    rowsOf(
      db,
      "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? AND action = 'lapse'",
      String(batteryId),
    )[0].n,
  );
}

describe("batteryImportRowSchema — the DV-3 basis cells", () => {
  it("parses the three stated cells to numbers", () => {
    const result = batteryImportRowSchema.safeParse({
      ...NAMEPLATE,
      capacity_rate_hours: "10",
      end_cell_voltage: "1.80",
      capacity_ref_temp_c: "25",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.capacity_rate_hours).toBe(10);
    expect(result.data.end_cell_voltage).toBe(1.8);
    expect(result.data.capacity_ref_temp_c).toBe(25);
  });

  it("maps empty cells to null and absent columns to undefined", () => {
    const empty = batteryImportRowSchema.safeParse({
      ...NAMEPLATE,
      capacity_rate_hours: "",
      end_cell_voltage: "",
      capacity_ref_temp_c: "",
    });
    expect(empty.success).toBe(true);
    if (empty.success) {
      expect(empty.data.capacity_rate_hours).toBeNull();
      expect(empty.data.end_cell_voltage).toBeNull();
      expect(empty.data.capacity_ref_temp_c).toBeNull();
    }

    const absent = batteryImportRowSchema.safeParse({ ...NAMEPLATE });
    expect(absent.success).toBe(true);
    if (absent.success) {
      expect(absent.data.capacity_rate_hours).toBeUndefined();
      expect(absent.data.end_cell_voltage).toBeUndefined();
      expect(absent.data.capacity_ref_temp_c).toBeUndefined();
    }
  });

  it("refuses a cell outside its DV-3 range, naming the field", () => {
    const cases = [
      { field: "capacity_rate_hours", value: "0", message: "capacity_rate_hours must be above 0" },
      { field: "end_cell_voltage", value: "0.5", message: "end_cell_voltage must be at least 0.8" },
      { field: "capacity_ref_temp_c", value: "75", message: "capacity_ref_temp_c must be at least -40" },
    ] as const;

    for (const { field, value, message } of cases) {
      const result = batteryImportRowSchema.safeParse({ ...NAMEPLATE, [field]: value });
      expect(result.success).toBe(false);
      if (result.success) continue;
      expect(result.error.issues[0]?.path).toEqual([field]);
      expect(result.error.issues[0]?.message).toContain(message);
    }
  });

  it("refuses one number with two empty cells (all three or none)", () => {
    const result = batteryImportRowSchema.safeParse({
      ...NAMEPLATE,
      capacity_rate_hours: "10",
      end_cell_voltage: "",
      capacity_ref_temp_c: "",
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues).toHaveLength(2);
    expect(result.error.issues.map((issue) => issue.path.join(".")).sort()).toEqual([
      "capacity_ref_temp_c",
      "end_cell_voltage",
    ]);
    for (const issue of result.error.issues) {
      expect(issue.message).toBe(
        "a rating basis states all three of rate, end voltage and temperature",
      );
    }
  });
});

describe("importBatteries — the basis header set", () => {
  let db: SqliteDb;
  let d1: D1Database;

  beforeEach(() => {
    ({ db, d1 } = createReviewDb());
  });

  afterEach(() => {
    db.close();
  });

  it("names the missing columns for one or two, and none for zero or all three", () => {
    expect(missingRatingBasisHeaders([])).toEqual([]);
    expect(missingRatingBasisHeaders([...RATING_BASIS_HEADERS])).toEqual([]);
    expect(
      missingRatingBasisHeaders(["capacity_rate_hours", "end_cell_voltage"]),
    ).toEqual(["capacity_ref_temp_c"]);
  });

  it("refuses a two-basis-column file naming the third and writes nothing", async () => {
    const before = batteryCount(db);

    const result = await importBatteries(
      d1,
      buildCsv(["capacity_rate_hours", "end_cell_voltage"], ["10", "1.8"]),
      "ebatt",
    );

    expect(result.imported).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(0);
    expect(result.errors[0].message).toContain(
      "Rating basis columns come as a set; missing: capacity_ref_temp_c",
    );
    expect(batteryCount(db)).toBe(before);
  });

  it("answers the required-header rule first when both are broken", async () => {
    const csv =
      "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah," +
      "length_mm,width_mm,capacity_rate_hours\n" +
      "Eltek,EB715-SHORT,VRLA,12,6,100,407,173,10\n";

    const result = await importBatteries(d1, csv, "ebatt");

    expect(result.errors[0].message).toContain("Missing required headers:");
    expect(result.errors[0].message).not.toContain("Rating basis columns");
  });
});

describe("importBatteries — stated, kept, cleared and lapsed basis (real SQLite)", () => {
  let db: SqliteDb;
  let d1: D1Database;

  beforeEach(() => {
    ({ db, d1 } = createReviewDb());
  });

  afterEach(() => {
    db.close();
  });

  it("stores, keeps on absent headers, clears on empty cells, and lapses once on a change", async () => {
    const stated = await importBatteries(
      d1,
      buildCsv(RATING_BASIS_HEADERS, ["10", "1.8", "25"]),
      "ebatt",
    );
    expect(stated.errors).toEqual([]);
    expect(stated.imported).toBe(1);

    const created = batteryByModel(db, "EB715-BASIS");
    expect(created?.capacity_rate_hours).toBe(10);
    expect(created?.end_cell_voltage).toBe(1.8);
    expect(created?.capacity_ref_temp_c).toBe(25);
    const id = Number(created?.id);

    // A file without the basis headers leaves the stored basis alone.
    const absent = await importBatteries(d1, buildCsv(), "ebatt");
    expect(absent.errors).toEqual([]);
    expect(absent.updated).toBe(1);
    expect(batteryByModel(db, "EB715-BASIS")?.capacity_rate_hours).toBe(10);

    // Three empty cells clear it.
    const cleared = await importBatteries(
      d1,
      buildCsv(RATING_BASIS_HEADERS, ["", "", ""]),
      "ebatt",
    );
    expect(cleared.updated).toBe(1);
    const clearedRow = batteryByModel(db, "EB715-BASIS");
    expect(clearedRow?.capacity_rate_hours).toBeNull();
    expect(clearedRow?.end_cell_voltage).toBeNull();
    expect(clearedRow?.capacity_ref_temp_c).toBeNull();

    // Restore the basis, verify the battery, then change the rate: one lapse record.
    await importBatteries(d1, buildCsv(RATING_BASIS_HEADERS, ["10", "1.8", "25"]), "ebatt");
    markBatteryVerified(db, id);
    const lapsesBefore = lapseCount(db, id);

    const changed = await importBatteries(
      d1,
      buildCsv(RATING_BASIS_HEADERS, ["12", "1.8", "25"]),
      "ebatt",
    );
    expect(changed.errors).toEqual([]);
    expect(changed.updated).toBe(1);

    expect(lapseCount(db, id)).toBe(lapsesBefore + 1);
    const lapse = rowsOf(
      db,
      "SELECT * FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? AND action = 'lapse'",
      String(id),
    )[0];
    expect(lapse.status_before).toBe("verified");
    expect(lapse.status_after).toBe("unreviewed");
    expect(batteryByModel(db, "EB715-BASIS")?.review_status).toBe("unreviewed");
    expect(productOf(db, id)?.review_status).toBe("unreviewed");
    expect(batteryByModel(db, "EB715-BASIS")?.capacity_rate_hours).toBe(12);
  });

  it("ignores a review_status column: a new battery and its product enter unreviewed", async () => {
    const result = await importBatteries(
      d1,
      buildCsv(["review_status"], ["verified"], { model_name: "EB715-RS" }),
      "ebatt",
    );

    expect(result.errors).toEqual([]);
    expect(result.imported).toBe(1);

    const row = batteryByModel(db, "EB715-RS");
    const id = Number(row?.id);
    expect(row?.review_status).toBe("unreviewed");

    const product = productOf(db, id);
    expect(product).toBeDefined();
    expect(product?.review_status).toBe("unreviewed");
  });
});
