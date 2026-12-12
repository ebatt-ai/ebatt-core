/**
 * EBATT-725 Sprint 4 (spec §5 Sprint 4 tests 1–7): `applyCatalogueReview` on real SQLite through
 * ../review-sqlite-harness (migrations 0102, 0103 and 0105 applied), for a `dc_systems` row whose
 * product is kept in step by the registry writer's `dc_systems` branch.
 *
 * The fixture row and its product are inserted here, not by the harness SEED: manufacturer 1 'Eltek'
 * is seeded, the system row is not. Error text is asserted by substring and row state by SELECT —
 * never by `meta.changes` (EBATT-676). Case 7 pins the brand-then-product statement pair to the two
 * SQL builders, so widening `SyncedSpecTable` cannot change their text.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { brandsFromManufacturersSql, productsFromDcSystemsSql, productSyncStatements } from "@/lib/products/registry-writer";
import { attestedColumnNames } from "../descriptors";
import { getReviewHistory } from "../history";
import {
  applyCatalogueReview,
  type CatalogueReviewInput,
  type CatalogueReviewOutcome,
} from "../review-write";
import type { AttestedValue } from "../types";
import { createReviewDb, ids, rowsOf } from "./review-sqlite-harness";

type Row = Record<string, unknown>;

const DC_SYSTEM = 7250101;
const DC_SYSTEM_ID = String(DC_SYSTEM);
const DC_SYSTEM_PRODUCT = `prd_dcs_${DC_SYSTEM}`;
const SUPERSEDED = 7250102;
const SUPERSEDED_ID = String(SUPERSEDED);
const SUPERSEDED_PRODUCT = `prd_dcs_${SUPERSEDED}`;
const EVIDENCE = {
  documentId: null,
  title: "EB725 fixture datasheet",
  documentDate: "2026-11-01",
  sourceUrl: "https://example.test/eb725.pdf",
  sha256: null,
};

/** 0063's NOT NULL columns, plus 0090/0105's ownership and rating-basis columns. */
const BASE_COLUMNS = `id, battery_voltage, charger_amps, battery_capacity_amp_hours,
  charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
  charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
  battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
  charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
  country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
  manufacturer_id, system_code, status, publisher_org_id,
  capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c`;

function baseValues(id: number, code: string, status: string): string {
  return `${id}, 48, 100, 200, 2100, 800, 800, 'Charger enclosure', 2100, 1200, 800,
    'Battery enclosure', 3, 3, 32, 'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000,
    'AUD', '2026', 1, '${code}', '${status}', 'org_ebatt', 8, 1.8, 25`;
}

let db: SqliteDb;
let d1: D1Database;

beforeEach(async () => {
  ({ db, d1 } = createReviewDb());
  insertDcSystem(DC_SYSTEM, "RA725-A", "published");
  await d1.batch(productSyncStatements(d1, "dc_systems", DC_SYSTEM_ID));
});

afterEach(() => {
  db.close();
});

function run(sql: string, ...args: unknown[]): void {
  const statement = db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

function count(sql: string, ...args: unknown[]): number {
  return Number(rowsOf(db, sql, ...args)[0].n);
}

/** One `dc_systems` row with every 0063 NOT NULL column and a stated basis (8 h / 1.8 V / 25 °C). */
function insertDcSystem(id: number, code: string, status: string): void {
  run(`INSERT INTO dc_systems (${BASE_COLUMNS}) VALUES (${baseValues(id, code, status)})`);
}

/** The values a caller was shown: the row's own attested columns, as SQLite returns them. */
function attestedOfDcSystem(id: string = DC_SYSTEM_ID): Record<string, AttestedValue> {
  const row = rowsOf(db, "SELECT * FROM dc_systems WHERE id = ?", id)[0];
  return Object.fromEntries(
    attestedColumnNames("dc_systems").map((column) => [column, (row[column] ?? null) as AttestedValue]),
  );
}

function input(overrides: Partial<CatalogueReviewInput> = {}): CatalogueReviewInput {
  return {
    table: "dc_systems",
    status: "verified",
    rows: [{ id: DC_SYSTEM_ID, attested: attestedOfDcSystem() }],
    evidence: EVIDENCE,
    note: "EBATT-725 test",
    reviewer: { userId: ids.op, email: "op@example.test" },
    ...overrides,
  };
}

function reviewed(outcome: CatalogueReviewOutcome): { id: string; reviewId: number }[] {
  expect(outcome.kind).toBe("reviewed");
  if (outcome.kind !== "reviewed") throw new Error(`expected reviewed, got ${outcome.kind}`);
  return outcome.reviewed;
}

function row(id: string = DC_SYSTEM_ID): Row {
  return rowsOf(db, "SELECT * FROM dc_systems WHERE id = ?", id)[0];
}

function productOf(id: string): Row | undefined {
  return rowsOf(db, "SELECT * FROM products WHERE id = ?", id)[0];
}

function record(reviewId: number): Row {
  return rowsOf(db, "SELECT * FROM catalogue_reviews WHERE id = ?", reviewId)[0];
}

function reviewCount(id: string = DC_SYSTEM_ID): number {
  return count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'dc_systems' AND spec_id = ?", id);
}

function newestRecord(id: string = DC_SYSTEM_ID): Row {
  return rowsOf(
    db,
    "SELECT id, action, status_after FROM catalogue_reviews WHERE spec_table = 'dc_systems' AND spec_id = ? ORDER BY id DESC LIMIT 1",
    id,
  )[0];
}

describe("applyCatalogueReview for a dc_systems row (real SQLite, 0105 applied)", () => {
  it("case 1: verifies the row, its product and the 23-column attested record", async () => {
    const outcome = reviewed(await applyCatalogueReview(d1, input()));

    expect(outcome).toHaveLength(1);
    const reviewId = outcome[0].reviewId;
    const stored = row();
    expect(stored.review_status).toBe("verified");
    expect(Number(stored.last_review_id)).toBe(reviewId);
    expect(productOf(DC_SYSTEM_PRODUCT)?.review_status).toBe("verified");

    const attested = JSON.parse(String(record(reviewId).attested_json)) as Record<string, AttestedValue>;
    expect(Object.keys(attested).sort()).toEqual([...attestedColumnNames("dc_systems")].sort());
    expect(attested).toEqual(attestedOfDcSystem());
    expect(attestedColumnNames("dc_systems")).toHaveLength(23);
  });

  it("case 2: a basis value differing by 0.05 is stale and writes nothing", async () => {
    const recordsBefore = reviewCount();
    const outcome = await applyCatalogueReview(d1, input({
      rows: [{ id: DC_SYSTEM_ID, attested: { ...attestedOfDcSystem(), end_cell_voltage: 1.85 } }],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(row().review_status).toBe("unreviewed");
    expect(row().last_review_id).toBeNull();
    expect(productOf(DC_SYSTEM_PRODUCT)?.review_status).toBe("unreviewed");
  });

  it("case 3: a non-operator reviewer is forbidden and nothing is written", async () => {
    const recordsBefore = reviewCount();
    const outcome = await applyCatalogueReview(d1, input({
      reviewer: { userId: ids.kereruAdmin, email: "pb@example.test" },
    }));

    expect(outcome).toEqual({ kind: "forbidden" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(row().review_status).toBe("unreviewed");
    expect(productOf(DC_SYSTEM_PRODUCT)?.review_status).toBe("unreviewed");
  });

  it("case 4: evidence with no document date is evidence_missing and writes nothing", async () => {
    const recordsBefore = reviewCount();
    const outcome = await applyCatalogueReview(d1, input({
      evidence: { documentId: null, title: "EB725 datasheet", documentDate: null, sourceUrl: "https://example.test/eb725.pdf", sha256: null },
    }));

    expect(outcome).toEqual({ kind: "evidence_missing" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(row().review_status).toBe("unreviewed");
    expect(productOf(DC_SYSTEM_PRODUCT)?.review_status).toBe("unreviewed");
  });

  it("case 5: a capacity-rate change lapses the row and product; history shows review then lapse", async () => {
    const review = reviewed(await applyCatalogueReview(d1, input()))[0];
    const versionBefore = Number(row().row_version);

    run("UPDATE dc_systems SET capacity_rate_hours = 10 WHERE id = ?", DC_SYSTEM);

    expect(reviewCount()).toBe(2);
    const lapse = newestRecord();
    expect(lapse).toMatchObject({ action: "lapse", status_after: "unreviewed" });
    expect(row().review_status).toBe("unreviewed");
    expect(Number(row().last_review_id)).toBe(Number(lapse.id));
    expect(Number(lapse.id)).toBeGreaterThan(review.reviewId);
    expect(productOf(DC_SYSTEM_PRODUCT)?.review_status).toBe("unreviewed");
    expect(Number(row().row_version)).toBeGreaterThan(versionBefore);

    const history = await getReviewHistory(d1, "dc_systems", DC_SYSTEM_ID);
    expect(history.current?.reviewStatus).toBe("unreviewed");
    expect(history.records.map((entry) => entry.action)).toEqual(["lapse", "review"]);
  });

  it("case 6: a superseded row can be reviewed and its product stays org_private", async () => {
    insertDcSystem(SUPERSEDED, "RA725-B", "superseded");
    await d1.batch(productSyncStatements(d1, "dc_systems", SUPERSEDED_ID));
    expect(productOf(SUPERSEDED_PRODUCT)?.visibility).toBe("org_private");

    const outcome = reviewed(await applyCatalogueReview(d1, input({
      rows: [{ id: SUPERSEDED_ID, attested: attestedOfDcSystem(SUPERSEDED_ID) }],
    })));

    expect(outcome).toHaveLength(1);
    expect(row(SUPERSEDED_ID).review_status).toBe("verified");
    expect(productOf(SUPERSEDED_PRODUCT)?.review_status).toBe("verified");
    expect(productOf(SUPERSEDED_PRODUCT)?.visibility).toBe("org_private");
  });

  it("case 7: productSyncStatements returns the brand then product with the pinned SQL and runs them", async () => {
    const statements = productSyncStatements(d1, "dc_systems", DC_SYSTEM_ID);
    const sqlOf = (statement: unknown): string => (statement as { __sql: string }).__sql;

    expect(statements).toHaveLength(2);
    expect(sqlOf(statements[0])).toBe(
      brandsFromManufacturersSql("m.id = (SELECT manufacturer_id FROM dc_systems WHERE id = ?)"),
    );
    expect(sqlOf(statements[1])).toBe(productsFromDcSystemsSql("d.id = ?"));

    await d1.batch(statements);

    expect(productOf(DC_SYSTEM_PRODUCT)).toMatchObject({ brand_id: "brd_1", review_status: "unreviewed" });
    expect(row()).toMatchObject({ id: DC_SYSTEM, review_status: "unreviewed" });
  });
});
