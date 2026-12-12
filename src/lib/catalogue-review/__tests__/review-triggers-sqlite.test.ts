/**
 * EBATT-711 Sprint 1 (spec §5 Sprint 1 cases 1–16, plan §4 Phase 4): every guard trigger of migration
 * 0102 exercised on real SQLite through ../review-sqlite-harness. The error text is asserted by
 * substring; row state is read through SELECT, never `meta.changes` (the triggers inflate it).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { WRITE_COLUMNS } from "@/lib/components/queries";
import { brandsFromManufacturersSql, productsFromCabinetsSql, productsFromPowerComponentsSql } from "@/lib/products/registry-writer";
import { createReviewDb, expectAbort, ids, rowsOf } from "./review-sqlite-harness";

type Row = Record<string, unknown>;

const RAISE = "a raised review_status needs a fresh review record";
const NEW_ROW = "a new catalogue row enters unreviewed";
const EVIDENCE = "verified needs an evidence title, a document date and a source";
const STAFF = "the reviewer is not operator staff";

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createReviewDb());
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

interface ReviewOptions {
  specTable?: string;
  specId?: string;
  action?: string;
  statusBefore?: string;
  statusAfter?: string;
  reviewer?: string | null;
  title?: string | null;
  documentDate?: string | null;
  sourceUrl?: string | null;
  documentId?: string | null;
}

/** Inserts one catalogue_reviews row through the guard and returns its id. */
function insertReview(options: ReviewOptions = {}): number {
  const v = {
    specTable: "power_components",
    specId: ids.pcA,
    action: "review",
    statusBefore: "unreviewed",
    statusAfter: "verified",
    reviewer: ids.op,
    title: "Datasheet",
    documentDate: "2026-10-01",
    sourceUrl: "https://example.test/ds.pdf",
    documentId: null,
    ...options,
  };
  run(
    `INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after,
       evidence_title, evidence_document_date, evidence_source_url, evidence_document_id,
       reviewer_user_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    v.specTable, v.specId, v.action, v.statusBefore, v.statusAfter,
    v.title, v.documentDate, v.sourceUrl, v.documentId, v.reviewer, "test record",
  );
  return Number(one("SELECT MAX(id) AS id FROM catalogue_reviews").id);
}

function componentRow(id: string = ids.pcA): Row {
  return one("SELECT * FROM power_components WHERE id = ?", id);
}

function cabinetRow(id: string = ids.cabA): Row {
  return one("SELECT * FROM cabinets WHERE id = ?", id);
}

function productRow(id: string): Row | undefined {
  return rowsOf(db, "SELECT * FROM products WHERE id = ?", id)[0];
}

function reviewCount(specTable: string, specId: string, action?: string): number {
  return action
    ? count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = ? AND spec_id = ? AND action = ?", specTable, specId, action)
    : count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = ? AND spec_id = ?", specTable, specId);
}

/** A review record plus the raise of pc-a/cab-a through it; returns the record id. */
function verifyComponent(id: string = ids.pcA): number {
  const record = insertReview({ specId: id });
  run("UPDATE power_components SET review_status = 'verified', last_review_id = ? WHERE id = ?", record, id);
  return record;
}

function verifyCabinet(id: string = ids.cabA): number {
  const record = insertReview({ specTable: "cabinets", specId: id });
  run("UPDATE cabinets SET review_status = 'verified', last_review_id = ? WHERE id = ?", record, id);
  return record;
}

function syncComponentProduct(id: string = ids.pcA): void {
  db.exec(brandsFromManufacturersSql(`m.id = (SELECT manufacturer_id FROM power_components WHERE id = '${id}')`));
  db.exec(productsFromPowerComponentsSql(`pc.id = '${id}'`));
}

function syncCabinetProduct(id: string = ids.cabA): void {
  db.exec(productsFromCabinetsSql(`c.id = '${id}'`));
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

function insertProduct(id: string, specTable: string | null, specId: string | null, reviewStatus: string | null): void {
  run(
    `INSERT INTO products (id, category, name, spec_table, spec_id, visibility, trust_tier, review_status)
     VALUES (?, 'subrack', ?, ?, ?, 'public', 'T1', ?)`,
    id, id, specTable, specId, reviewStatus,
  );
}

describe("(a) catalogue_reviews is append-only", () => {
  it("case 1: UPDATE and DELETE of a record abort", () => {
    const record = insertReview({ statusAfter: "unreviewed" });
    expectAbort(() => run("UPDATE catalogue_reviews SET note = 'changed' WHERE id = ?", record), "append-only");
    expectAbort(() => run("DELETE FROM catalogue_reviews WHERE id = ?", record), "append-only");
    expect(reviewCount("power_components", ids.pcA)).toBe(1);
  });
});

describe("(b) record vocabulary, staff and evidence", () => {
  it("case 2: only active operator staff may record a review", () => {
    expect(insertReview({ statusAfter: "unreviewed" })).toBeGreaterThan(0);
    expectAbort(
      () => insertReview({ reviewer: ids.kereruAdmin, statusAfter: "unreviewed" }),
      STAFF,
    );
    expectAbort(() => insertReview({ reviewer: ids.roleUser, statusAfter: "unreviewed" }), STAFF);
    db.exec("UPDATE organisations SET status = 'suspended' WHERE id = 'org_ebatt'");
    expectAbort(() => insertReview({ reviewer: ids.op, statusAfter: "unreviewed" }), STAFF);
  });

  it("case 3: a verified review needs a title, a document date and a source", () => {
    expectAbort(() => insertReview({ title: null }), EVIDENCE);
    expectAbort(() => insertReview({ documentDate: "  " }), EVIDENCE);
    expectAbort(() => insertReview({ sourceUrl: null }), EVIDENCE);
    expect(insertReview()).toBeGreaterThan(0);
    run(
      `INSERT INTO product_documents (id, product_id, brand_id, document_type, source_url, visibility)
       VALUES ('doc-1', NULL, NULL, 'datasheet', 'https://example.test/doc.pdf', 'public')`,
    );
    expect(insertReview({ specId: ids.pcB, sourceUrl: null, documentId: "doc-1" })).toBeGreaterThan(0);
  });

  it("case 4: a lapse only lowers and the vocabularies are closed", () => {
    expectAbort(
      () => insertReview({ action: "lapse", statusBefore: "verified", statusAfter: "verified" }),
      "a lapse only returns a row to unreviewed",
    );
    expectAbort(
      () => insertReview({ action: "approve", statusAfter: "unreviewed" }),
      "unknown action or status",
    );
    expectAbort(
      () => insertReview({ action: "review", statusAfter: "approved" }),
      "unknown action or status",
    );
  });
});

describe("(c) a rise needs the row's own fresh review record", () => {
  it("case 5: a bare raise to verified or flagged aborts for a component and a cabinet", () => {
    expectAbort(() => run("UPDATE power_components SET review_status = 'verified' WHERE id = ?", ids.pcA), RAISE);
    expectAbort(() => run("UPDATE power_components SET review_status = 'flagged' WHERE id = ?", ids.pcA), RAISE);
    expectAbort(() => run("UPDATE cabinets SET review_status = 'verified' WHERE id = ?", ids.cabA), RAISE);
    expectAbort(() => run("UPDATE cabinets SET review_status = 'flagged' WHERE id = ?", ids.cabA), RAISE);
  });

  it("case 6: a review record followed by the raise succeeds", () => {
    const record = verifyComponent();
    expect(componentRow().review_status).toBe("verified");
    expect(Number(componentRow().last_review_id)).toBe(record);
  });

  it("case 7: an old record, a lapse record and an unchanged pointer cannot re-raise", () => {
    run("UPDATE power_components SET depth_mm = 100 WHERE id = ?", ids.pcA);
    const review = verifyComponent();
    run("UPDATE power_components SET depth_mm = 120 WHERE id = ?", ids.pcA);
    const lapse = Number(componentRow().last_review_id);
    expect(lapse).not.toBe(review);
    expect(componentRow().review_status).toBe("unreviewed");

    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified', last_review_id = ? WHERE id = ?", review, ids.pcA),
      RAISE,
    );
    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified', last_review_id = ? WHERE id = ?", lapse, ids.pcA),
      RAISE,
    );
    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified' WHERE id = ?", ids.pcA),
      RAISE,
    );
  });

  it("case 8 (A1): a row with no records cannot be raised by any pointer", () => {
    const ownRecord = insertReview();

    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified', last_review_id = ? WHERE id = ?", ownRecord, ids.pcB),
      RAISE,
    );
    const foreign = insertReview({ specTable: "cabinets", specId: ids.pcB });
    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified', last_review_id = ? WHERE id = ?", foreign, ids.pcB),
      RAISE,
    );
    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified', last_review_id = 999999 WHERE id = ?", ids.pcB),
      RAISE,
    );
    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified' WHERE id = ?", ids.pcB),
      RAISE,
    );
    expectAbort(
      () => run("UPDATE cabinets SET review_status = 'verified', last_review_id = ? WHERE id = ?", ownRecord, ids.cabA),
      RAISE,
    );
    expect(componentRow(ids.pcB).review_status).toBe("unreviewed");

    const legitimate = insertReview({ specId: ids.pcB });
    run("UPDATE power_components SET review_status = 'verified', last_review_id = ? WHERE id = ?", legitimate, ids.pcB);
    expect(componentRow(ids.pcB).review_status).toBe("verified");
  });

  it("case 9: a record made for one row cannot raise another", () => {
    const record = insertReview({ specId: ids.pcA });
    expectAbort(
      () => run("UPDATE power_components SET review_status = 'verified', last_review_id = ? WHERE id = ?", record, ids.pcB),
      RAISE,
    );
  });

  it("case 10: a re-review with a fresh record passes; any other pointer aborts", () => {
    const first = verifyComponent();
    const second = insertReview({ specId: ids.pcA, statusBefore: "verified", statusAfter: "verified" });
    run("UPDATE power_components SET last_review_id = ? WHERE id = ?", second, ids.pcA);
    expect(componentRow().review_status).toBe("verified");
    expectAbort(
      () => run("UPDATE power_components SET last_review_id = ? WHERE id = ?", first, ids.pcA),
      RAISE,
    );
  });
});

describe("(d) a new catalogue row enters unreviewed", () => {
  it("case 10: an insert with a raised status or a pointer aborts; the defaults insert succeeds", () => {
    const base =
      "INSERT INTO power_components (id, component_type, manufacturer_id, model_number, name, source_citation, data_vintage";
    expectAbort(
      () => run(`${base}, review_status) VALUES ('pc-new','subrack',1,'PC-NEW','New','fixture','ra-2026-11','verified')`),
      NEW_ROW,
    );
    expectAbort(
      () => run(`${base}, last_review_id) VALUES ('pc-new','subrack',1,'PC-NEW','New','fixture','ra-2026-11',1)`),
      NEW_ROW,
    );
    run(`${base}) VALUES ('pc-new','subrack',1,'PC-NEW','New','fixture','ra-2026-11')`);
    expect(componentRow("pc-new").review_status).toBe("unreviewed");

    const cabinet =
      "INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm";
    expectAbort(() => run(`${cabinet}, review_status) VALUES ('cab-new','New','telecom',600,600,400,'flagged')`), NEW_ROW);
    expectAbort(() => run(`${cabinet}, last_review_id) VALUES ('cab-new','New','telecom',600,600,400,1)`), NEW_ROW);
    run(`${cabinet}) VALUES ('cab-new','New','telecom',600,600,400)`);
    expect(cabinetRow("cab-new").review_status).toBe("unreviewed");
  });

  it("case 10: the shipped column-list upsert of a verified row leaves it verified with no record", () => {
    run("UPDATE power_components SET depth_mm = 100 WHERE id = ?", ids.pcA);
    verifyComponent();
    const before = reviewCount("power_components", ids.pcA);
    const columns = WRITE_COLUMNS.join(", ");

    run(
      `INSERT INTO power_components (${columns})
       SELECT ${columns} FROM power_components WHERE id = 'pc-a'
       ON CONFLICT (id) DO UPDATE SET description = 'app-shaped import tick'`,
    );

    expect(componentRow().review_status).toBe("verified");
    expect(componentRow().description).toBe("app-shaped import tick");
    expect(reviewCount("power_components", ids.pcA)).toBe(before);
  });
});

describe("(e) an attested change lapses the review (DV-2)", () => {
  it("case 11: a component lapse writes exactly one record, lowers the row and its product", () => {
    run("UPDATE power_components SET depth_mm = 100 WHERE id = ?", ids.pcA);
    syncComponentProduct();
    const review = verifyComponent();
    expect(productRow("prd_pc_pc-a")?.review_status).toBe("unreviewed");

    run("UPDATE power_components SET depth_mm = 120 WHERE id = ?", ids.pcA);

    expect(componentRow().review_status).toBe("unreviewed");
    expect(reviewCount("power_components", ids.pcA, "lapse")).toBe(1);
    const lapse = rowsOf(db, "SELECT * FROM catalogue_reviews WHERE action = 'lapse' AND spec_id = ?", ids.pcA)[0];
    expect(lapse.status_before).toBe("verified");
    expect(lapse.status_after).toBe("unreviewed");
    expect(lapse.reviewer_user_id).toBeNull();
    expect(lapse.attested_json).toBeNull();
    expect(Number(componentRow().last_review_id)).toBeGreaterThan(review);
    expect(productRow("prd_pc_pc-a")?.review_status).toBe("unreviewed");
  });

  it("case 12: description, name, price, currency, citation and vintage do not lapse; an unreviewed row never lapses", () => {
    run("UPDATE power_components SET depth_mm = 100 WHERE id = ?", ids.pcA);
    verifyComponent();
    const before = reviewCount("power_components", ids.pcA);

    run(
      `UPDATE power_components SET description = 'edited', name = 'Renamed', indicative_price = 12,
         currency = 'AUD', source_citation = 'edited citation', data_vintage = 'ra-2026-12'
       WHERE id = ?`,
      ids.pcA,
    );
    expect(componentRow().review_status).toBe("verified");
    expect(reviewCount("power_components", ids.pcA)).toBe(before);

    run("UPDATE power_components SET depth_mm = 140 WHERE id = ?", ids.pcB);
    expect(componentRow(ids.pcB).review_status).toBe("unreviewed");
    expect(reviewCount("power_components", ids.pcB)).toBe(0);
  });

  it("case 13: a cabinet lapse writes one record; its description and name do not lapse", () => {
    syncCabinetProduct();
    const review = verifyCabinet();
    run("UPDATE cabinets SET description = 'edited', name = 'Renamed' WHERE id = ?", ids.cabA);
    expect(cabinetRow().review_status).toBe("verified");
    expect(reviewCount("cabinets", ids.cabA)).toBe(1);

    run("UPDATE cabinets SET width_mm = 700 WHERE id = ?", ids.cabA);

    expect(cabinetRow().review_status).toBe("unreviewed");
    expect(reviewCount("cabinets", ids.cabA, "lapse")).toBe(1);
    expect(Number(cabinetRow().last_review_id)).toBeGreaterThan(review);
    expect(productRow("prd_cab_cab-a")?.review_status).toBe("unreviewed");
  });

  it("case 15: the shipped batch lapses and re-syncs the product in one transaction", async () => {
    run("UPDATE power_components SET depth_mm = 100 WHERE id = ?", ids.pcA);
    syncComponentProduct();
    verifyComponent();

    await expect(
      d1.batch([
        d1.prepare("UPDATE power_components SET depth_mm = depth_mm + 20 WHERE id = 'pc-a'"),
        d1.prepare(brandsFromManufacturersSql("m.id = (SELECT manufacturer_id FROM power_components WHERE id = 'pc-a')")),
        d1.prepare(productsFromPowerComponentsSql("pc.id = 'pc-a'")),
      ]),
    ).resolves.toHaveLength(3);

    expect(componentRow().review_status).toBe("unreviewed");
    expect(reviewCount("power_components", ids.pcA, "lapse")).toBe(1);
    expect(productRow("prd_pc_pc-a")?.review_status).toBe("unreviewed");
  });

  it("case 16: with recursive triggers on, one lapse record per row", () => {
    db.exec("PRAGMA recursive_triggers = ON");
    run("UPDATE power_components SET depth_mm = 100 WHERE id = ?", ids.pcA);
    verifyComponent();
    run("UPDATE power_components SET depth_mm = 120 WHERE id = ?", ids.pcA);
    expect(reviewCount("power_components", ids.pcA, "lapse")).toBe(1);
    expect(componentRow().review_status).toBe("unreviewed");

    verifyCabinet();
    run("UPDATE cabinets SET width_mm = 700 WHERE id = ?", ids.cabA);
    expect(reviewCount("cabinets", ids.cabA, "lapse")).toBe(1);
    expect(cabinetRow().review_status).toBe("unreviewed");
  });
});

describe("(f) a product equals its source row's review_status", () => {
  const PRODUCT = "catalogue review: a product review_status must equal its source row";

  it("case 14: an insert or update that disagrees aborts", () => {
    expectAbort(
      () => insertProduct("prd_bad", "power_components", ids.pcA, "verified"),
      PRODUCT,
    );
    insertProduct("prd_pcb", "power_components", ids.pcB, "unreviewed");
    expectAbort(() => run("UPDATE products SET review_status = 'verified' WHERE id = 'prd_pcb'"), PRODUCT);

    expectAbort(() => insertProduct("prd_pending", null, null, "verified"), PRODUCT);
    insertProduct("prd_pending_ok", null, null, null);
    expect(productRow("prd_pending_ok")?.review_status).toBeNull();
  });

  it("case 14: a battery product equals its row (0103); dc_systems equal passes and differ aborts", () => {
    run(
      `INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
         nominal_capacity_ah, length_mm, width_mm, height_mm)
       VALUES (1, 1, 'CASE14-12V100', 'VRLA', 12, 6, 100, 330, 173, 220)`,
    );
    expectAbort(() => insertProduct("prd_bat_bad", "batteries", "1", null), PRODUCT);
    insertProduct("prd_bat_ok", "batteries", "1", "unreviewed");
    expect(productRow("prd_bat_ok")?.review_status).toBe("unreviewed");
    expectAbort(() => insertProduct("prd_bat_missing", "batteries", "2", "unreviewed"), PRODUCT);
    insertProduct("prd_bat_missing_ok", "batteries", "2", null);

    insertDcSystem(1);
    expectAbort(() => insertProduct("prd_dcs_bad", "dc_systems", "1", "verified"), PRODUCT);
    insertProduct("prd_dcs_ok", "dc_systems", "1", "unreviewed");
    expect(productRow("prd_dcs_ok")?.review_status).toBe("unreviewed");
  });

  it("case 14: re-pointing a verified product at an unreviewed row aborts", () => {
    run("UPDATE power_components SET depth_mm = 100 WHERE id = ?", ids.pcA);
    verifyComponent();
    syncComponentProduct();
    expect(productRow("prd_pc_pc-a")?.review_status).toBe("verified");

    expectAbort(() => run("UPDATE products SET spec_id = ? WHERE id = 'prd_pc_pc-a'", ids.pcB), PRODUCT);
  });

  it("case 14: a no-op rewrite passes even when the product differs from its source", () => {
    insertProduct("prd_pcb", "power_components", ids.pcB, "unreviewed");
    verifyComponent(ids.pcB);
    expect(componentRow(ids.pcB).review_status).toBe("verified");
    expect(productRow("prd_pcb")?.review_status).toBe("unreviewed");

    run("UPDATE products SET review_status = 'unreviewed' WHERE id = 'prd_pcb'");
    expect(productRow("prd_pcb")?.review_status).toBe("unreviewed");
  });
});
