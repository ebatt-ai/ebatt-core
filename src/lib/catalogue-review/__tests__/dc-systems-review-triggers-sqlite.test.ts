/**
 * EBATT-725 Sprint 1 (spec §5 Sprint 1 cases 1–9): the `dc_systems` review triggers and the
 * re-created `dc_systems_row_version` trigger on real SQLite (`node:sqlite`, never a mock):
 *
 * - the insert guard refuses a row that enters reviewed or carries a record;
 * - the raise guard needs this row's newest review record, so a bare raise, a replay and another
 *   row's record all abort;
 * - a change to an attested column on a reviewed row writes exactly one lapse record, returns the
 *   row and its product to `unreviewed`, points `last_review_id` at the lapse record and raises
 *   `row_version` (asserted as "rose", never a delta: dc_systems has two AFTER UPDATE triggers and
 *   SQLite does not define their order — plan N1);
 * - a not-attested change (price, status, vintage, vendor text) writes no record and keeps the
 *   review;
 * - the NULL semantics of a basis column;
 * - both `recursive_triggers` settings terminate;
 * - 0102/0103's products guard still holds with 0105's triggers present.
 */
import { describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import {
  createReviewDb,
  expectAbort,
  markDcSystemVerified,
  rowsOf,
} from "./review-sqlite-harness";

const BASE_COLUMNS = `id, battery_voltage, charger_amps, battery_capacity_amp_hours,
  charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
  charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
  battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
  charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
  country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage`;

function baseValues(id: number): string {
  return `${id}, 48, 100, 200, 2100, 800, 800, 'Charger enclosure', 2100, 1200, 800,
    'Battery enclosure', 3, 3, 32, 'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000,
    'AUD', '2026'`;
}

/** One `dc_systems` row with only 0063's columns named: 0090/0092/0105 defaults fill the rest. */
function insertDcSystem(db: SqliteDb, id: number): void {
  db.exec(`INSERT INTO dc_systems (${BASE_COLUMNS}) VALUES (${baseValues(id)})`);
}

/** The same row plus one extra column, for the insert-guard cases. */
function insertDcSystemWith(db: SqliteDb, id: number, column: string, value: string): void {
  db.exec(`INSERT INTO dc_systems (${BASE_COLUMNS}, ${column}) VALUES (${baseValues(id)}, ${value})`);
}

/** The row's product, as the registry writer creates it: status equal to the row's. */
function insertDcSystemProduct(db: SqliteDb, id: number, reviewStatus = "unreviewed"): void {
  db.exec(`INSERT INTO products (id, category, name, spec_table, spec_id, visibility, trust_tier, review_status)
    VALUES ('prd_dcs_${id}', 'standard_system', 'DC system ${id}', 'dc_systems', '${id}',
      'org_private', 'T1', '${reviewStatus}')`);
}

const reviewCount = (db: SqliteDb, id: number): number =>
  Number(rowsOf(db, "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'dc_systems' AND spec_id = ?", String(id))[0].n);

const newestReview = (db: SqliteDb, id: number): Record<string, unknown> =>
  rowsOf(db, "SELECT id, action, status_before, status_after, note FROM catalogue_reviews WHERE spec_table = 'dc_systems' AND spec_id = ? ORDER BY id DESC LIMIT 1", String(id))[0];

const rowVersion = (db: SqliteDb, id: number): number =>
  Number(rowsOf(db, "SELECT row_version FROM dc_systems WHERE id = ?", id)[0].row_version);

const rowStatus = (db: SqliteDb, id: number): string =>
  String(rowsOf(db, "SELECT review_status FROM dc_systems WHERE id = ?", id)[0].review_status);

const lastReviewId = (db: SqliteDb, id: number): unknown =>
  rowsOf(db, "SELECT last_review_id FROM dc_systems WHERE id = ?", id)[0].last_review_id;

const productStatus = (db: SqliteDb, id: number): string =>
  String(rowsOf(db, "SELECT review_status FROM products WHERE id = ?", `prd_dcs_${id}`)[0].review_status);

describe("dc_systems review triggers (migration 0105, EBATT-725)", () => {
  it("case 1: an INSERT entering reviewed or naming last_review_id aborts; the default passes NULL", () => {
    const { db } = createReviewDb();
    try {
      expectAbort(
        () => insertDcSystemWith(db, 1, "review_status", "'verified'"),
        "a new catalogue row enters unreviewed",
      );
      expectAbort(
        () => insertDcSystemWith(db, 2, "last_review_id", "1"),
        "a new catalogue row enters unreviewed",
      );

      insertDcSystem(db, 3);
      const row = rowsOf(
        db,
        "SELECT battery_voltage, review_status, capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c, last_review_id, row_version FROM dc_systems WHERE id = 3",
      )[0];
      expect(row).toMatchObject({
        battery_voltage: 48,
        review_status: "unreviewed",
        capacity_rate_hours: null,
        end_cell_voltage: null,
        capacity_ref_temp_c: null,
        last_review_id: null,
        row_version: 1,
      });
    } finally {
      db.close();
    }
  });

  it("case 2: a bare raise of review_status aborts", () => {
    const { db } = createReviewDb();
    try {
      insertDcSystem(db, 10);
      expectAbort(
        () => db.exec("UPDATE dc_systems SET review_status = 'verified' WHERE id = 10"),
        "a raised review_status needs a fresh review record",
      );
    } finally {
      db.close();
    }
  });

  it("case 3: a record, then the row and product raises in that order, passes", () => {
    const { db } = createReviewDb();
    try {
      insertDcSystem(db, 20);
      insertDcSystemProduct(db, 20);
      markDcSystemVerified(db, 20);

      const record = newestReview(db, 20);
      expect(record).toMatchObject({ action: "review", status_after: "verified" });
      expect(rowStatus(db, 20)).toBe("verified");
      expect(lastReviewId(db, 20)).toBe(record.id);
      expect(productStatus(db, 20)).toBe("verified");
    } finally {
      db.close();
    }
  });

  it("case 4: replaying an older record and another row's record both abort", () => {
    const { db } = createReviewDb();
    try {
      insertDcSystem(db, 30);
      insertDcSystemProduct(db, 30);
      markDcSystemVerified(db, 30);
      const older = Number(newestReview(db, 30).id);
      markDcSystemVerified(db, 30);
      expect(Number(newestReview(db, 30).id)).toBeGreaterThan(older);

      expectAbort(
        () => db.exec(`UPDATE dc_systems SET last_review_id = ${older} WHERE id = 30`),
        "a raised review_status needs a fresh review record",
      );

      insertDcSystem(db, 31);
      insertDcSystemProduct(db, 31);
      markDcSystemVerified(db, 31);
      const otherRowRecord = Number(newestReview(db, 31).id);
      expectAbort(
        () => db.exec(`UPDATE dc_systems SET last_review_id = ${otherRowRecord} WHERE id = 30`),
        "a raised review_status needs a fresh review record",
      );
    } finally {
      db.close();
    }
  });

  it("case 5: an attested change lapses the review for each column class", () => {
    const { db } = createReviewDb();
    try {
      const changes: Array<[number, string]> = [
        [101, "capacity_rate_hours = 10"],
        [102, "battery_capacity_amp_hours = 250"],
        [103, "charger_model = 'Charger X'"],
      ];
      for (const [id, assignment] of changes) {
        insertDcSystem(db, id);
        insertDcSystemProduct(db, id);
        markDcSystemVerified(db, id);
        const versionBefore = rowVersion(db, id);
        expect(reviewCount(db, id)).toBe(1);

        db.exec(`UPDATE dc_systems SET ${assignment} WHERE id = ${id}`);

        expect(reviewCount(db, id)).toBe(2);
        const lapse = newestReview(db, id);
        expect(lapse).toMatchObject({ action: "lapse", status_after: "unreviewed" });
        expect(rowStatus(db, id)).toBe("unreviewed");
        expect(lastReviewId(db, id)).toBe(lapse.id);
        expect(productStatus(db, id)).toBe("unreviewed");
        expect(rowVersion(db, id)).toBeGreaterThan(versionBefore);
      }
    } finally {
      db.close();
    }
  });

  it("case 6: a not-attested change writes no record and keeps the review", () => {
    const { db } = createReviewDb();
    try {
      insertDcSystem(db, 200);
      insertDcSystem(db, 201); // supersede target
      insertDcSystemProduct(db, 200);
      markDcSystemVerified(db, 200);
      const versionBefore = rowVersion(db, 200);

      db.exec(`UPDATE dc_systems SET total_price = 1100, price_minor = 110000, status = 'published',
        superseded_by = 201, market_countries = '["AU"]', data_vintage = '2025',
        vendor_description = 'Kereru Power Ltd' WHERE id = 200`);

      expect(reviewCount(db, 200)).toBe(1);
      expect(rowStatus(db, 200)).toBe("verified");
      expect(productStatus(db, 200)).toBe("verified");
      expect(rowVersion(db, 200)).toBeGreaterThan(versionBefore);
    } finally {
      db.close();
    }
  });

  it("case 7: NULL to 1.8 raises row_version and writes no record; NULL to NULL does not raise it", () => {
    const { db } = createReviewDb();
    try {
      insertDcSystem(db, 300);
      expect(rowVersion(db, 300)).toBe(1);

      db.exec("UPDATE dc_systems SET end_cell_voltage = NULL WHERE id = 300");
      expect(rowVersion(db, 300)).toBe(1);

      db.exec("UPDATE dc_systems SET end_cell_voltage = 1.8 WHERE id = 300");
      expect(rowVersion(db, 300)).toBeGreaterThan(1);
      expect(reviewCount(db, 300)).toBe(0);
      expect(rowStatus(db, 300)).toBe("unreviewed");
    } finally {
      db.close();
    }
  });

  it("case 8: a lapsing UPDATE terminates with recursive_triggers ON and OFF", () => {
    const { db } = createReviewDb();
    try {
      for (const id of [400, 401]) {
        insertDcSystem(db, id);
        insertDcSystemProduct(db, id);
        markDcSystemVerified(db, id);
        const versionBefore = rowVersion(db, id);

        db.exec(`PRAGMA recursive_triggers = ${id === 400 ? "ON" : "OFF"}`);
        db.exec(`UPDATE dc_systems SET capacity_rate_hours = 8 WHERE id = ${id}`);

        expect(rowVersion(db, id)).toBeGreaterThan(versionBefore);
        expect(rowStatus(db, id)).toBe("unreviewed");
        expect(reviewCount(db, id)).toBe(2);
      }
      db.exec("PRAGMA recursive_triggers = OFF");
    } finally {
      db.close();
    }
  });

  it("case 9: a product status that differs from its dc_systems row still aborts", () => {
    const { db } = createReviewDb();
    try {
      insertDcSystem(db, 500);
      expectAbort(
        () => insertDcSystemProduct(db, 500, "verified"),
        "a product review_status must equal its source row",
      );
      insertDcSystemProduct(db, 500);
      expectAbort(
        () => db.exec(`UPDATE products SET review_status = 'verified' WHERE id = 'prd_dcs_500'`),
        "a product review_status must equal its source row",
      );
    } finally {
      db.close();
    }
  });
});
