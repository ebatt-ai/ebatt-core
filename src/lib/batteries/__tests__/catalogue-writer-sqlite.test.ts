/**
 * EBATT-715 Sprint 2 (spec §5 tests 1–5): the battery catalogue writers keep `products` in step in
 * the same db.batch, and the read API carries `review_status` / the DV-3 rating basis.
 *
 * Real `node:sqlite` through `createReviewDb()` (EBATT-711 harness), which applies migrations 0102
 * and 0103's battery triggers. That harness seeds no battery, so each case inserts its own on
 * manufacturer 1 (Eltek). Every float stays at ≤4 decimals for a clean node:sqlite round trip.
 * Record counts are asserted as deltas from a baseline read, never as literals.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { setBatteryDeactivated, upsertBattery } from "../catalogue-writer";
import { getBatteryById } from "../queries";
import { batteryRowSchema } from "../schemas";
import { createReviewDb, markBatteryVerified, rowsOf } from "../../catalogue-review/__tests__/review-sqlite-harness";

type Row = Record<string, unknown>;

const EBATT = { tenantId: "ebatt", scope: "tenant_plus_global" } as const;

const BASE = {
  tenant_id: "ebatt",
  manufacturer_id: 1,
  model_name: "EB715-BASE",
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

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createReviewDb());
});

afterEach(() => {
  db.close();
});

function batteryRow(id: number): Row | undefined {
  return rowsOf(db, "SELECT * FROM batteries WHERE id = ?", id)[0];
}

function productOf(id: number): Row | undefined {
  return rowsOf(db, "SELECT * FROM products WHERE id = ?", `prd_bat_${id}`)[0];
}

function maxBatteryId(): number {
  return Number(rowsOf(db, "SELECT MAX(id) AS id FROM batteries")[0].id);
}

function countLapses(id: number): number {
  return Number(rowsOf(
    db,
    "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? AND action = 'lapse'",
    String(id),
  )[0].n);
}

describe("EBATT-715 upsertBattery — one batch with the registry statements", () => {
  it("insert returns created:true with the RETURNING id and its brand + product in the same batch", async () => {
    const result = await upsertBattery(d1, { ...BASE });

    expect(result.created).toBe(true);
    expect(result.id).toBe(maxBatteryId());
    expect(batteryRow(result.id)?.review_status).toBe("unreviewed");

    const brand = rowsOf(db, "SELECT id FROM brands WHERE id = 'brd_1'");
    expect(brand).toHaveLength(1);

    const product = productOf(result.id);
    expect(product).toBeDefined();
    expect(product?.review_status).toBe("unreviewed");
    expect(product?.visibility).toBe("public");
    expect(product?.owner_org_id).toBeNull();
  });

  it("a tenant other than ebatt creates an org_private product owned by the tenant's org", async () => {
    const result = await upsertBattery(d1, { ...BASE, tenant_id: "kereru", model_name: "EB715-PB" });

    const product = productOf(result.id);
    expect(product?.review_status).toBe("unreviewed");
    expect(product?.visibility).toBe("org_private");
    expect(product?.owner_org_id).toBe("org_kereru");
  });

  it("an update of a verified battery that changes height_mm lapses it and refreshes the product", async () => {
    const { id } = await upsertBattery(d1, { ...BASE });
    markBatteryVerified(db, id);
    expect(batteryRow(id)?.review_status).toBe("verified");
    const lapsesBefore = countLapses(id);

    const result = await upsertBattery(d1, { ...BASE, height_mm: 331 });

    expect(result).toEqual({ id, created: false });
    expect(batteryRow(id)?.review_status).toBe("unreviewed");
    expect(productOf(id)?.review_status).toBe("unreviewed");
    expect(countLapses(id)).toBe(lapsesBefore + 1);
  });

  it("an update with every attested value equal to the stored row leaves it verified with no record", async () => {
    const { id } = await upsertBattery(d1, { ...BASE });
    markBatteryVerified(db, id);
    const lapsesBefore = countLapses(id);

    const result = await upsertBattery(d1, { ...BASE });

    expect(result).toEqual({ id, created: false });
    expect(batteryRow(id)?.review_status).toBe("verified");
    expect(productOf(id)?.review_status).toBe("verified");
    expect(countLapses(id)).toBe(lapsesBefore);
  });
});

describe("EBATT-715 upsertBattery — the DV-3 rating basis", () => {
  it("stores the three values when given on insert", async () => {
    const { id } = await upsertBattery(d1, {
      ...BASE,
      rating_basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 },
    });

    const row = batteryRow(id);
    expect(row?.capacity_rate_hours).toBe(10);
    expect(row?.end_cell_voltage).toBe(1.8);
    expect(row?.capacity_ref_temp_c).toBe(25);
  });

  it("an update without rating_basis leaves the stored basis, and three nulls clear it", async () => {
    const { id } = await upsertBattery(d1, {
      ...BASE,
      rating_basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 },
    });

    await upsertBattery(d1, { ...BASE, height_mm: 331 });
    expect(batteryRow(id)?.capacity_rate_hours).toBe(10);

    await upsertBattery(d1, {
      ...BASE,
      height_mm: 331,
      rating_basis: { capacity_rate_hours: null, end_cell_voltage: null, capacity_ref_temp_c: null },
    });
    const cleared = batteryRow(id);
    expect(cleared?.capacity_rate_hours).toBeNull();
    expect(cleared?.end_cell_voltage).toBeNull();
    expect(cleared?.capacity_ref_temp_c).toBeNull();
  });
});

describe("EBATT-715 setBatteryDeactivated — one batch with the product sync", () => {
  it("deactivate returns changes:1 + a timestamp and keeps the product at the row's status", async () => {
    const { id } = await upsertBattery(d1, { ...BASE });

    const result = await setBatteryDeactivated(d1, id, true);

    expect(result.changes).toBe(1);
    expect(result.deactivated_at).not.toBeNull();
    expect(batteryRow(id)?.deactivated_at).not.toBeNull();
    expect(productOf(id)?.review_status).toBe("unreviewed");
  });

  it("an unknown id returns changes:0 and writes no product", async () => {
    const productsBefore = Number(rowsOf(db, "SELECT COUNT(*) AS n FROM products")[0].n);

    const result = await setBatteryDeactivated(d1, 999999, true);

    expect(result).toEqual({ changes: 0, deactivated_at: null });
    expect(Number(rowsOf(db, "SELECT COUNT(*) AS n FROM products")[0].n)).toBe(productsBefore);
    expect(rowsOf(db, "SELECT id FROM products WHERE id = 'prd_bat_999999'")).toHaveLength(0);
  });
});

describe("EBATT-715 getBatteryById — review_status and rating_basis", () => {
  it("returns unreviewed and a null basis for a fresh row", async () => {
    const { id } = await upsertBattery(d1, { ...BASE });

    const found = await getBatteryById(d1, EBATT, id);

    expect(found?.battery.review_status).toBe("unreviewed");
    expect(found?.battery.rating_basis).toBeNull();
  });

  it("returns the basis object only when all three columns are stored", async () => {
    const { id } = await upsertBattery(d1, {
      ...BASE,
      rating_basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 },
    });
    const allThree = await getBatteryById(d1, EBATT, id);
    expect(allThree?.battery.rating_basis).toEqual({
      capacity_rate_hours: 10,
      end_cell_voltage: 1.8,
      capacity_ref_temp_c: 25,
    });

    db.exec(`UPDATE batteries SET capacity_ref_temp_c = NULL WHERE id = ${id}`);
    const twoSet = await getBatteryById(d1, EBATT, id);
    expect(twoSet?.battery.rating_basis).toBeNull();
  });

  it("omits a stored status outside the vocabulary and still parses the old shape", async () => {
    const { id } = await upsertBattery(d1, { ...BASE });
    db.exec(`UPDATE batteries SET review_status = 'not-a-status' WHERE id = ${id}`);

    const found = await getBatteryById(d1, EBATT, id);
    expect("review_status" in (found?.battery ?? {})).toBe(false);

    const oldShape = {
      id: 1,
      manufacturer: "Eltek",
      model_name: "EB715-BASE",
      product_range: null,
      chemistry: "VRLA",
      nominal_voltage: 2,
      cell_count: 1,
      nominal_capacity_ah: 100,
      weight_kg: null,
      dimensions: { length_mm: 171, width_mm: 111, height_mm: 330 },
      design_life_years: null,
    };
    const parsed = batteryRowSchema.parse(oldShape);
    expect(parsed.review_status).toBeUndefined();
    expect(parsed.rating_basis).toBeUndefined();
  });
});
