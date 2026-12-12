/**
 * EBATT-715 Sprint 1 (spec §5 Sprint 1 tests 1–9): migration 0103's three battery triggers and the
 * re-created products guards exercised on real SQLite through ../review-sqlite-harness, which applies
 * 0102 and then 0103 (its five battery ALTERs already ran in createRegistryDb). Error text is asserted
 * by substring; row state is read through SELECT, never `meta.changes` (the triggers inflate it).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  brandsFromManufacturersSql,
  buildBatteryRegistryStatements,
  productsFromBatteriesSql,
} from "@/lib/products/registry-writer";
import { createReviewDb, expectAbort, ids, rowsOf } from "./review-sqlite-harness";

type Row = Record<string, unknown>;

const RAISE = "a raised review_status needs a fresh review record";
const NEW_ROW = "a new catalogue row enters unreviewed";
const PRODUCT = "a product review_status must equal its source row";
const BATTERY = 7150001;

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createReviewDb());
  run("INSERT INTO manufacturers (id, name) VALUES (2, 'EBATT-715 Second Co')");
});

afterEach(() => {
  db.close();
});

function run(sql: string, ...args: unknown[]): void {
  const statement = db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

function one(sql: string, ...args: unknown[]): Row {
  return rowsOf(db, sql, ...args)[0];
}

function count(sql: string, ...args: unknown[]): number {
  return Number(one(sql, ...args).n);
}

/** A battery with every attested column stored, basis columns NULL. Manufacturer 1 is seeded. */
function insertBattery(id: number = BATTERY, manufacturerId = 1): void {
  run(
    `INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
       cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years)
     VALUES (?, ?, ?, NULL, 'VRLA', 12, 6, 150, 50, 400, 200, 250, 10)`,
    id,
    manufacturerId,
    `BR-${id}`,
  );
}

interface ReviewOptions {
  specId?: string;
  action?: string;
  statusBefore?: string;
  statusAfter?: string;
  reviewer?: string | null;
  title?: string | null;
}

/** Inserts one battery catalogue_reviews row through 0102's guard and returns its id. */
function insertReview(options: ReviewOptions = {}): number {
  const v = {
    specId: String(BATTERY),
    action: "review",
    statusBefore: "unreviewed",
    statusAfter: "verified",
    reviewer: ids.op,
    title: "Datasheet",
    ...options,
  };
  run(
    `INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after,
       evidence_title, evidence_document_date, evidence_source_url, reviewer_user_id, note)
     VALUES ('batteries', ?, ?, ?, ?, ?, '2026-10-01', 'https://example.test/ds.pdf', ?, 'test record')`,
    v.specId,
    v.action,
    v.statusBefore,
    v.statusAfter,
    v.title,
    v.reviewer,
  );
  return Number(one("SELECT MAX(id) AS id FROM catalogue_reviews").id);
}

/** A review record plus the raise of the battery through it; returns the record id. */
function verifyBattery(id: number = BATTERY): number {
  const record = insertReview({ specId: String(id) });
  run("UPDATE batteries SET review_status = 'verified', last_review_id = ? WHERE id = ?", record, id);
  return record;
}

function batteryRow(id: number = BATTERY): Row {
  return one("SELECT * FROM batteries WHERE id = ?", id);
}

function productRow(id: string): Row | undefined {
  return rowsOf(db, "SELECT * FROM products WHERE id = ?", id)[0];
}

function reviewCount(specId: string = String(BATTERY), action?: string): number {
  return action
    ? count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? AND action = ?", specId, action)
    : count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ?", specId);
}

function lapseCount(): number {
  return count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND action = 'lapse'");
}

function insertProduct(id: string, specTable: string | null, specId: string | null, reviewStatus: string | null): void {
  run(
    `INSERT INTO products (id, category, name, spec_table, spec_id, visibility, trust_tier, review_status)
     VALUES (?, 'battery', ?, ?, ?, 'public', 'T1', ?)`,
    id,
    id,
    specTable,
    specId,
    reviewStatus,
  );
}

const DC_SYSTEM_COLUMNS =
  "battery_voltage, charger_amps, battery_capacity_amp_hours, charger_enclosure_height_mm, " +
  "charger_enclosure_width_mm, charger_enclosure_depth_mm, charger_enclosure_description, " +
  "battery_enclosure_height_mm, battery_enclosure_width_mm, battery_enclosure_depth_mm, " +
  "battery_enclosure_description, charger_input_supply, charger_input_mcb_poles_count, " +
  "charger_input_mcb_poles_rating, vendor_description, country_of_origin, origin_lat_lng, " +
  "total_price, currency_type, data_vintage";
const DC_SYSTEM_VALUES = "48, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32, " +
  "'Vendor', 'New Zealand', '1.34, 103.94', 1000, 'AUD', '2026'";

function insertDcSystem(id: number): void {
  run(`INSERT INTO dc_systems (id, ${DC_SYSTEM_COLUMNS}) VALUES (?, ${DC_SYSTEM_VALUES})`, id);
}

/** 0103's marked battery-product block, read by suffix from the migration file (no production import). */
function batteryReviewBlock(): string {
  const dir = join(process.cwd(), "migrations");
  const files = readdirSync(dir).filter((file) => file.endsWith("_battery-review-status.sql"));
  if (files.length !== 1) throw new Error(`expected one *_battery-review-status.sql migration, found ${files.length}`);
  const source = readFileSync(join(dir, files[0]), "utf-8");
  const begin = "-- BEGIN battery-product-review-status";
  const end = "-- END battery-product-review-status";
  const from = source.indexOf(begin);
  const to = source.indexOf(end);
  if (from < 0 || to < from) throw new Error(`${files[0]}: battery product markers not found`);
  return source.slice(from, to + end.length);
}

/** The 15 attested columns (0103's lapse WHEN clause) with two values each, distinct from the fixture. */
const ATTESTED: readonly { column: string; first: string; second: string }[] = [
  { column: "manufacturer_id", first: "2", second: "1" },
  { column: "model_name", first: "'RENAMED-7150001'", second: "'BR-7150001'" },
  { column: "product_range", first: "'RANGE-715'", second: "'RANGE-716'" },
  { column: "chemistry", first: "'LiFePO4'", second: "'NiCd'" },
  { column: "nominal_voltage", first: "24", second: "48" },
  { column: "cell_count", first: "12", second: "24" },
  { column: "nominal_capacity_ah", first: "200", second: "250" },
  { column: "weight_kg", first: "55", second: "60" },
  { column: "length_mm", first: "401", second: "402" },
  { column: "width_mm", first: "201", second: "202" },
  { column: "height_mm", first: "251", second: "252" },
  { column: "design_life_years", first: "11", second: "12" },
  { column: "capacity_rate_hours", first: "10", second: "20" },
  { column: "end_cell_voltage", first: "1.75", second: "1.8" },
  { column: "capacity_ref_temp_c", first: "25", second: "20" },
];

/** Non-attested columns (A3: source_extraction_id / source_page_number are absent from this harness). */
const NOT_ATTESTED: readonly { column: string; value: string }[] = [
  { column: "tenant_id", value: "'kereru'" },
  { column: "source_atlas_product_id", value: "'atlas-715-0001'" },
  { column: "deactivated_at", value: "unixepoch()" },
  { column: "updated_at", value: "1234567890" },
];

const PRODUCT_ID = `prd_bat_${BATTERY}`;

/** Inserts the battery, its product, raises the battery and sets the product verified. */
function verifyBatteryWithProduct(): number {
  insertBattery();
  insertProduct(PRODUCT_ID, "batteries", String(BATTERY), "unreviewed");
  const record = verifyBattery();
  run("UPDATE products SET review_status = 'verified' WHERE id = ?", PRODUCT_ID);
  return record;
}

/** One attested change: exactly one new lapse record, row and product unreviewed, higher pointer. */
function expectLapse(column: string, value: string, review: number): void {
  const lapsesBefore = lapseCount();
  run(`UPDATE batteries SET ${column} = ${value} WHERE id = ?`, BATTERY);
  expect(lapseCount(), column).toBe(lapsesBefore + 1);
  const lapse = one("SELECT * FROM catalogue_reviews WHERE spec_id = ? AND action = 'lapse' ORDER BY id DESC", String(BATTERY));
  expect(lapse.status_before, column).toBe("verified");
  expect(lapse.status_after, column).toBe("unreviewed");
  expect(lapse.reviewer_user_id, column).toBeNull();
  expect(batteryRow().review_status, column).toBe("unreviewed");
  expect(productRow(PRODUCT_ID)?.review_status, column).toBe("unreviewed");
  expect(Number(batteryRow().last_review_id), column).toBeGreaterThan(review);
}

describe("(a) a raise needs the battery's own fresh review record", () => {
  it("case 1: a bare raise to verified or flagged aborts", () => {
    insertBattery();
    expectAbort(() => run("UPDATE batteries SET review_status = 'verified' WHERE id = ?", BATTERY), RAISE);
    expectAbort(() => run("UPDATE batteries SET review_status = 'flagged' WHERE id = ?", BATTERY), RAISE);
    expect(batteryRow().review_status).toBe("unreviewed");
  });

  it("case 2: a review record followed by the raise succeeds; the record carries the decimal id", () => {
    insertBattery();
    const record = verifyBattery();
    expect(batteryRow().review_status).toBe("verified");
    expect(Number(batteryRow().last_review_id)).toBe(record);
    expect(String(one("SELECT spec_id FROM catalogue_reviews WHERE id = ?", record).spec_id)).toBe(String(BATTERY));
  });

  it("case 3: a lapse cannot be replayed; an old review id or an unchanged pointer cannot re-raise", () => {
    const review = verifyBatteryWithProduct();
    run("UPDATE batteries SET nominal_capacity_ah = 200 WHERE id = ?", BATTERY);
    const lapse = Number(batteryRow().last_review_id);
    expect(lapseCount()).toBe(1);
    expect(lapse).toBeGreaterThan(review);
    expect(batteryRow().review_status).toBe("unreviewed");
    expect(productRow(PRODUCT_ID)?.review_status).toBe("unreviewed");

    expectAbort(
      () => run("UPDATE batteries SET review_status = 'verified', last_review_id = ? WHERE id = ?", review, BATTERY),
      RAISE,
    );
    expectAbort(
      () => run("UPDATE batteries SET review_status = 'verified', last_review_id = ? WHERE id = ?", lapse, BATTERY),
      RAISE,
    );
    expectAbort(() => run("UPDATE batteries SET review_status = 'verified' WHERE id = ?", BATTERY), RAISE);
  });

  it("case 4: a record made for battery A cannot raise battery B", () => {
    insertBattery();
    insertBattery(7150002);
    const record = insertReview();
    expectAbort(
      () => run("UPDATE batteries SET review_status = 'verified', last_review_id = ? WHERE id = ?", record, 7150002),
      RAISE,
    );
    expect(batteryRow(7150002).review_status).toBe("unreviewed");
  });
});

describe("(b) a new battery enters unreviewed; the shipped upsert leaves a verified row verified", () => {
  it("case 5: an insert with a raised status or a pointer aborts; the defaults insert succeeds", () => {
    const base =
      "INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, " +
      "nominal_capacity_ah, length_mm, width_mm, height_mm";
    expectAbort(
      () => run(`${base}, review_status) VALUES (7150003, 1, 'NEW-A', 'VRLA', 12, 6, 100, 400, 200, 250, 'verified')`),
      NEW_ROW,
    );
    expectAbort(
      () => run(`${base}, last_review_id) VALUES (7150004, 1, 'NEW-B', 'VRLA', 12, 6, 100, 400, 200, 250, 1)`),
      NEW_ROW,
    );
    run(`${base}) VALUES (7150005, 1, 'NEW-C', 'VRLA', 12, 6, 100, 400, 200, 250)`);
    expect(batteryRow(7150005).review_status).toBe("unreviewed");
    expect(batteryRow(7150005).last_review_id).toBeNull();
  });

  it("case 5: the app-shaped ON CONFLICT upsert changing only source_atlas_product_id keeps it verified", () => {
    insertBattery();
    verifyBattery();
    const before = reviewCount();
    run(
      `INSERT INTO batteries
         (manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count,
          nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years,
          tenant_id, source_atlas_product_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(manufacturer_id, model_name) DO UPDATE SET
         product_range = excluded.product_range,
         chemistry = excluded.chemistry,
         nominal_voltage = excluded.nominal_voltage,
         cell_count = excluded.cell_count,
         nominal_capacity_ah = excluded.nominal_capacity_ah,
         weight_kg = excluded.weight_kg,
         length_mm = excluded.length_mm,
         width_mm = excluded.width_mm,
         height_mm = excluded.height_mm,
         design_life_years = excluded.design_life_years,
         source_atlas_product_id = excluded.source_atlas_product_id,
         updated_at = unixepoch()`,
      1,
      `BR-${BATTERY}`,
      null,
      "VRLA",
      12,
      6,
      150,
      50,
      400,
      200,
      250,
      10,
      "ebatt",
      "atlas-715-0001",
    );
    expect(batteryRow().review_status).toBe("verified");
    expect(batteryRow().source_atlas_product_id).toBe("atlas-715-0001");
    expect(reviewCount()).toBe(before);
  });
});

describe("(c) an attested change lapses the review (DV-2)", () => {
  it("case 6: each of the 15 attested columns lapses exactly once", () => {
    insertBattery();
    insertProduct(PRODUCT_ID, "batteries", String(BATTERY), "unreviewed");
    for (const { column, first } of ATTESTED) {
      const review = verifyBattery();
      run("UPDATE products SET review_status = 'verified' WHERE id = ?", PRODUCT_ID);
      expectLapse(column, first, review);
    }
  });

  it("case 6: tenant, atlas id, deactivation and updated_at do not lapse", () => {
    verifyBatteryWithProduct();
    const before = reviewCount();
    for (const { column, value } of NOT_ATTESTED) {
      run(`UPDATE batteries SET ${column} = ${value} WHERE id = ?`, BATTERY);
      expect(batteryRow().review_status, column).toBe("verified");
    }
    expect(reviewCount()).toBe(before);
    expect(lapseCount()).toBe(0);
  });

  it("case 6: with recursive triggers on, one change is still one lapse record", () => {
    db.exec("PRAGMA recursive_triggers = ON");
    insertBattery();
    insertProduct(PRODUCT_ID, "batteries", String(BATTERY), "unreviewed");
    // Move every column to its `first` value while the row is unreviewed, so `second` is a change.
    for (const { column, first } of ATTESTED) run(`UPDATE batteries SET ${column} = ${first} WHERE id = ?`, BATTERY);
    for (const { column, second } of ATTESTED) {
      const review = verifyBattery();
      run("UPDATE products SET review_status = 'verified' WHERE id = ?", PRODUCT_ID);
      expectLapse(column, second, review);
    }
  });
});

describe("(d) a product equals its source row's review_status", () => {
  it("case 7: a battery product must equal its row; NULL now aborts", () => {
    insertBattery();
    expectAbort(() => insertProduct("prd_bat_bad", "batteries", String(BATTERY), "verified"), PRODUCT);
    expectAbort(() => insertProduct("prd_bat_null", "batteries", String(BATTERY), null), PRODUCT);
    insertProduct(PRODUCT_ID, "batteries", String(BATTERY), "unreviewed");
    expectAbort(() => run("UPDATE products SET review_status = 'verified' WHERE id = ?", PRODUCT_ID), PRODUCT);
  });

  it("case 7: productsFromBatteriesSql inserts unreviewed for an unreviewed battery", async () => {
    insertBattery(7150002);
    await d1.prepare(brandsFromManufacturersSql("m.id = ?")).bind(1).run();
    await d1
      .prepare(productsFromBatteriesSql("b.id = ?"))
      .bind(String(7150002))
      .run();
    expect(productRow("prd_bat_7150002")?.review_status).toBe("unreviewed");
  });

  it("case 7: the component, cabinet and dc_systems rules of 0102 case 14 still hold", () => {
    insertProduct("prd_pc_ok", "power_components", ids.pcA, "unreviewed");
    expectAbort(() => insertProduct("prd_pc_bad", "power_components", ids.pcB, "verified"), PRODUCT);
    insertProduct("prd_cab_ok", "cabinets", ids.cabA, "unreviewed");
    expectAbort(() => insertProduct("prd_cab_bad", "cabinets", ids.cabA, "verified"), PRODUCT);
    insertDcSystem(1);
    expectAbort(() => insertProduct("prd_dcs_bad", "dc_systems", "1", "verified"), PRODUCT);
    insertProduct("prd_dcs_ok", "dc_systems", "1", "unreviewed");
    expect(productRow("prd_dcs_ok")?.review_status).toBe("unreviewed");
    insertProduct("prd_pending_ok", null, null, null);
    expect(productRow("prd_pending_ok")?.review_status).toBeNull();
  });
});

describe("(e) the registry statements run in the same batch as a lapse", () => {
  it("case 8: one batch lapses the row and re-syncs the product", async () => {
    insertBattery();
    insertProduct(PRODUCT_ID, "batteries", String(BATTERY), "unreviewed");
    verifyBattery();

    await expect(
      d1.batch([
        d1.prepare("UPDATE batteries SET weight_kg = weight_kg + 5 WHERE id = ?").bind(BATTERY),
        ...buildBatteryRegistryStatements(d1, 1, `BR-${BATTERY}`, []),
      ]),
    ).resolves.toHaveLength(3);

    expect(batteryRow().review_status).toBe("unreviewed");
    expect(lapseCount()).toBe(1);
    expect(productRow(PRODUCT_ID)?.review_status).toBe(batteryRow().review_status);
  });
});

describe("(f) the marked replay block states the new column's value", () => {
  it("case 9: a NULL-status product and a missing product both end unreviewed", () => {
    const id = 7150011;
    const missing = 7150012;
    // The product goes in before its battery, as it existed since 0097 (0103's guard would refuse NULL).
    insertProduct(`prd_bat_${id}`, "batteries", String(id), null);
    insertBattery(id);
    insertBattery(missing);
    expect(productRow(`prd_bat_${id}`)?.review_status).toBeNull();

    db.exec(batteryReviewBlock());

    expect(productRow(`prd_bat_${id}`)?.review_status).toBe("unreviewed");
    const created = productRow(`prd_bat_${missing}`);
    expect(created?.review_status).toBe("unreviewed");
    expect(created?.spec_id).toBe(String(missing));
    expect(created?.spec_table).toBe("batteries");
    expect(created?.category).toBe("battery");
    expect(created?.brand_id).toBe("brd_1");
    expect(created?.model_number).toBe(`BR-${missing}`);
    expect(created?.visibility).toBe("public");
    expect(created?.owner_org_id).toBeNull();
    expect(created?.trust_tier).toBe("T1");
    expect(reviewCount(String(id))).toBe(0);
  });
});
