/**
 * EBATT-687 Sprint 4 (spec §5 cases 1–5, plan §14.6 Phase 4.4) and Sprint 5 case 1 (W6).
 *
 * `node:sqlite` through scripts/lib/local-d1-sqlite.ts, never a mock. The schema and the D1 adapter
 * live in ./sqlite-harness (plan §15.4, review low L2); the adapter's `run` reports real
 * `meta.changes`, so a later meta.changes-gated writer is not skipped here.
 *
 * W1 pins the brand and document builders to migration 0097's comment-stripped backfill text and W1b
 * pins the brand and battery builders to migration 0103's battery-product block; W2–W4 exercise the
 * battery builders against that schema; W5 runs the promotion batch with the registry statements in
 * place; W6 adds the Sprint 5 component and cabinet builders to that drift check. The migration is
 * frozen input — this file never edits it.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryDocumentRow } from "@/lib/batteries/document-schemas";
import { executePromotionBatch, type PromotionWriteInput } from "@/lib/atlas/promotion-writer";
import {
  brandsFromManufacturersSql,
  buildBatteryRegistryStatements,
  dcSystemRegistryStatements,
  productDocumentsFromBatteryDocumentsSql,
  productsFromBatteriesSql,
  productsFromCabinetsSql,
  productsFromDcSystemsSql,
  productsFromPowerComponentsSql,
  productSyncStatements,
} from "@/lib/products/registry-writer";
import {
  applyDcSystemsSchema,
  BATTERY_REVIEW_BLOCK,
  collapse,
  createRegistryDb,
  DC_SYSTEMS_REGISTRY_BLOCK,
  REGISTRY_BLOCK,
} from "./sqlite-harness";

type Row = Record<string, unknown>;

const MFR_ID = 6870000;
const BATTERY_ID = 6870001;
const MODEL = "EBATT687-12V100";
const LATE_MFR_ID = 6870009;

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createRegistryDb());
});

afterEach(() => {
  db.close();
});

function seedBatteryFixture(): void {
  db.exec(`INSERT INTO manufacturers (id, name) VALUES (${MFR_ID}, 'EBATT-687 Fixture Co');
INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
  nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id)
VALUES (${BATTERY_ID}, ${MFR_ID}, '${MODEL}', 'VRLA', 12, 6, 100, 330, 173, 220, 'ebatt');
INSERT INTO battery_documents (id, manufacturer_id, battery_id, document_type, source_url)
VALUES ('bd-687-a', ${MFR_ID}, ${BATTERY_ID}, 'datasheet', 'https://example.test/a.pdf'),
       ('bd-687-m', ${MFR_ID}, NULL, 'datasheet', 'https://example.test/m.pdf');`);
}

const DOC_IDS = ["bd-687-a", "bd-687-m", "bd-missing"] as const;

describe("EBATT-687 registry writer (real SQLite)", () => {
  it("W1: the brand and document builders equal migration 0097's backfill text", () => {
    const block = collapse(REGISTRY_BLOCK);
    expect(block).toContain(collapse(brandsFromManufacturersSql("true")));
    expect(block).toContain(collapse(productDocumentsFromBatteryDocumentsSql("true")));
  });

  it("W1b: the brand and battery builders equal migration 0103's battery-product block", () => {
    const block = collapse(BATTERY_REVIEW_BLOCK);
    expect(block).toContain(collapse(brandsFromManufacturersSql("true")));
    expect(block).toContain(collapse(productsFromBatteriesSql("true")));
  });

  it("W6: the component and cabinet builders equal migration 0097's backfill text", () => {
    const block = collapse(REGISTRY_BLOCK);
    expect(block).toContain(collapse(productsFromPowerComponentsSql("true")));
    expect(block).toContain(collapse(productsFromCabinetsSql("true")));
  });

  it("W2: battery statements register one product and two document mirrors, absent id is a no-op", async () => {
    seedBatteryFixture();
    await d1.batch(buildBatteryRegistryStatements(d1, MFR_ID, MODEL, DOC_IDS));

    const product = db
      .prepare("SELECT id, brand_id, model_number_norm, category, spec_id, visibility, trust_tier, review_status, data_vintage FROM products WHERE id = 'prd_bat_6870001'")
      .all()[0] as Row;
    expect(product).toBeDefined();
    expect(product.brand_id).toBe("brd_6870000");
    expect(product.model_number_norm).toBe("ebatt68712v100");
    expect(product.category).toBe("battery");
    expect(product.spec_id).toBe("6870001");
    expect(product.visibility).toBe("public");
    expect(product.trust_tier).toBe("T1");
    expect(product.review_status).toBe("unreviewed");
    expect(product.data_vintage).toBeNull();

    const documents = db
      .prepare("SELECT id, product_id, brand_id FROM product_documents WHERE source_table = 'battery_documents' ORDER BY id")
      .all() as Row[];
    expect(documents.map((row) => row.id)).toEqual(["pdoc_bd_bd-687-a", "pdoc_bd_bd-687-m"]);
    expect(documents[0].product_id).toBe("prd_bat_6870001");
    expect(documents[1].product_id).toBeNull();
    expect(documents.every((row) => row.brand_id === "brd_6870000")).toBe(true);
    expect(db.prepare("SELECT id FROM product_documents WHERE source_id = 'bd-missing'").all()).toHaveLength(0);
  });

  it("W3: replay is idempotent and never writes trust_tier", async () => {
    seedBatteryFixture();
    await d1.batch(buildBatteryRegistryStatements(d1, MFR_ID, MODEL, DOC_IDS));
    expect((db.prepare("SELECT trust_tier FROM products WHERE id = 'prd_bat_6870001'").all()[0] as Row).trust_tier).toBe("T1");

    db.exec("UPDATE products SET trust_tier = 'T2' WHERE id = 'prd_bat_6870001'");
    await d1.batch(buildBatteryRegistryStatements(d1, MFR_ID, MODEL, DOC_IDS));

    expect(db.prepare("SELECT COUNT(*) AS n FROM products").all()[0]).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM product_documents").all()[0]).toEqual({ n: 2 });
    expect((db.prepare("SELECT trust_tier FROM products WHERE id = 'prd_bat_6870001'").all()[0] as Row).trust_tier).toBe("T2");
  });

  it("W4: a manufacturer added after 0097 gets its brand before the product (FK holds)", async () => {
    db.exec(`INSERT INTO manufacturers (id, name) VALUES (${LATE_MFR_ID}, 'Late Fixture Co');
INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
  nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id)
VALUES (${LATE_MFR_ID}, ${LATE_MFR_ID}, 'LATE-687', 'VRLA', 12, 6, 100, 330, 173, 220, 'ebatt');`);

    await d1.prepare(brandsFromManufacturersSql("m.id = ?")).bind(LATE_MFR_ID).run();
    await d1.prepare(productsFromBatteriesSql("b.manufacturer_id = ? AND b.model_name = ?"))
      .bind(LATE_MFR_ID, "LATE-687").run();

    expect(db.prepare("SELECT id FROM brands WHERE id = 'brd_6870009'").all()).toHaveLength(1);
    const product = db
      .prepare("SELECT brand_id FROM products WHERE spec_table = 'batteries' AND spec_id = '6870009'")
      .all()[0] as Row;
    expect(product.brand_id).toBe("brd_6870009");
    expect(db.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });

  it("W5: executePromotionBatch leaves exactly one product and returns batteryId", async () => {
    db.exec("INSERT INTO manufacturers (id, name) VALUES (7, 'Promotion Fixture Co');");

    const document: BatteryDocumentRow = {
      id: "doc-promo-1",
      manufacturer_id: 7,
      battery_id: null,
      document_type: "datasheet",
      cert_standard: null,
      title: null,
      issuer: null,
      issued_date: null,
      expires_date: null,
      source_url: "https://example.test/promo-1.pdf",
      atlas_certificate_id: null,
      atlas_citation_id: null,
      r2_key: null,
      sha256: null,
      size_bytes: null,
      mime_type: null,
      tenant_id: "ebatt",
      created_at: 1000,
    };
    const input: PromotionWriteInput = {
      tenantId: "ebatt",
      manufacturerId: 7,
      modelName: "GX-100",
      chemistry: "VRLA",
      nominalVoltage: 12,
      cellCount: 6,
      nominalCapacityAh: 100,
      weightKg: 30,
      lengthMm: 400,
      widthMm: 200,
      heightMm: 220,
      designLifeYears: 20,
      productRange: "GX",
      sourceAtlasProductId: "atlas-prod-1",
      dischargeRates: [{ end_voltage_vpc: 1.8, duration_minutes: 60, amps: 90 }],
      documents: [document],
      promotion: {
        id: "promo-1",
        atlas_product_id: "atlas-prod-1",
        atlas_manufacturer_id: "atlas-mfr-1",
        promoted_by: "user-1",
        promoted_by_email: "u1@ebatt.ai",
        promoted_at: "2026-11-13T00:00:00.000Z",
        chemistry_mapped: "VRLA",
        discharge_rows_copied: 1,
        documents_mirrored: 1,
        documents_linked: 0,
        stage_flip_result: "flipped",
        prior_values_json: null,
        notes: null,
      },
    };

    const { batteryId } = await executePromotionBatch(d1, input);

    expect(typeof batteryId).toBe("number");
    const products = db
      .prepare("SELECT id, brand_id, spec_id, visibility, trust_tier FROM products WHERE spec_table = 'batteries'")
      .all() as Row[];
    expect(products).toHaveLength(1);
    expect(products[0].id).toBe("prd_bat_1");
    expect(products[0].brand_id).toBe("brd_7");
    expect(products[0].spec_id).toBe(String(batteryId));
    expect(products[0].visibility).toBe("public");
    expect(products[0].trust_tier).toBe("T1");
    expect(db.prepare("SELECT COUNT(*) AS n FROM atlas_promotions").all()[0]).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM product_documents WHERE source_id = 'doc-promo-1'").all()[0]).toEqual({ n: 1 });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });
});

const PUBLISHER = "org_kereru";
const OTHER = "org_second";
const SYSTEM_MFR_ID = 7170001;

/** The prepared SQL string, as the harness adapter records it on each statement. */
const sqlOf = (statement: unknown): string => (statement as { __sql: string }).__sql;

function insertSystem(opts: {
  id: number;
  code: string;
  status: string;
  publisherOrg?: string;
  manufacturerId?: number | null;
  version?: number;
}): void {
  const manufacturer = opts.manufacturerId === undefined ? SYSTEM_MFR_ID : opts.manufacturerId;
  db.exec(`INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
    charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
    charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
    battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
    charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
    country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage,
    publisher_org_id, manufacturer_id, system_code, version, status)
  VALUES (${opts.id}, 48, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32,
    'EBATT-717 Fixture Co', 'New Zealand', '1.342051, 103.942513', 1000, 'AUD', 'unreviewed', '2026',
    '${opts.publisherOrg ?? PUBLISHER}', ${manufacturer === null ? "NULL" : manufacturer},
    '${opts.code}', ${opts.version ?? 1}, '${opts.status}')`);
}

describe("EBATT-717 dc_systems registry builder (real SQLite)", () => {
  beforeEach(() => {
    applyDcSystemsSchema(db);
    db.exec(`INSERT INTO manufacturers (id, name) VALUES (${SYSTEM_MFR_ID}, 'EBATT-717 Fixture Co');
INSERT INTO organisations (id, slug, kind, name) VALUES ('${OTHER}', 'second', 'business', 'Second Co');`);
  });

  it("W7: productsFromDcSystemsSql is pinned to 0097's backfill and to 0104's replayed block", () => {
    expect(collapse(REGISTRY_BLOCK)).toContain(collapse(productsFromDcSystemsSql("true")));
    expect(collapse(DC_SYSTEMS_REGISTRY_BLOCK)).toContain(collapse(productsFromDcSystemsSql("true")));
    expect(collapse(DC_SYSTEMS_REGISTRY_BLOCK)).toContain(collapse(brandsFromManufacturersSql("true")));
  });

  it("W8: no codes yields no statement; 99 codes yield two chunks, brand before product", () => {
    expect(dcSystemRegistryStatements(d1, PUBLISHER, [])).toHaveLength(0);

    const codes = Array.from({ length: 99 }, (_, index) => `RA-${index}`);
    const statements = dcSystemRegistryStatements(d1, PUBLISHER, codes);

    expect(statements).toHaveLength(4);
    expect(sqlOf(statements[0])).toMatch(/^INSERT INTO brands \(/);
    expect(sqlOf(statements[1])).toMatch(/^INSERT INTO products \(/);
    expect(sqlOf(statements[2])).toMatch(/^INSERT INTO brands \(/);
    expect(sqlOf(statements[3])).toMatch(/^INSERT INTO products \(/);
    // ?1 org + 98 codes = 99 binds in the first chunk; the last chunk holds the 99th code.
    expect(sqlOf(statements[1])).toContain("?99");
    expect(sqlOf(statements[1])).not.toContain("?100");
    expect(sqlOf(statements[3])).toContain("d.system_code IN (?2)");
  });

  it("W9: a duplicate code is bound once", () => {
    const statements = dcSystemRegistryStatements(d1, PUBLISHER, ["RA-1", "RA-2", "RA-1"]);
    expect(statements).toHaveLength(2);
    expect(sqlOf(statements[1])).toContain("d.system_code IN (?2, ?3)");
    expect(sqlOf(statements[1])).not.toContain("?4");
  });

  it("W10: published is public with no owner; every other status is org_private owned by the publisher", async () => {
    const statuses = ["published", "pending_review", "draft", "superseded", "withdrawn"];
    statuses.forEach((status, index) => insertSystem({ id: 7170100 + index, code: `RA-${status}`, status }));
    insertSystem({ id: 7170200, code: "RA-other", status: "published", publisherOrg: OTHER, manufacturerId: null });

    await d1.batch(
      dcSystemRegistryStatements(d1, PUBLISHER, [...statuses.map((status) => `RA-${status}`), "RA-other"]),
    );

    const products = db
      .prepare("SELECT model_number, visibility, owner_org_id, category FROM products WHERE spec_table = 'dc_systems' ORDER BY model_number")
      .all() as Row[];
    expect(products).toHaveLength(5);
    expect(products.find((row) => row.model_number === "RA-published")).toMatchObject({
      visibility: "public",
      owner_org_id: null,
      category: "standard_system",
    });
    for (const status of ["pending_review", "draft", "superseded", "withdrawn"]) {
      expect(products.find((row) => row.model_number === `RA-${status}`)).toMatchObject({
        visibility: "org_private",
        owner_org_id: PUBLISHER,
      });
    }
    // The other publisher's code is filtered out by the ?1 org bind, not upserted.
    expect(products.some((row) => row.model_number === "RA-other")).toBe(false);
  });

  it("W11: the brand is written before the product, so the FK holds", async () => {
    insertSystem({ id: 7170300, code: "RA-brandless", status: "published" });

    await d1.batch(dcSystemRegistryStatements(d1, PUBLISHER, ["RA-brandless"]));

    const brand = db.prepare(`SELECT id, manufacturer_id FROM brands WHERE id = 'brd_${SYSTEM_MFR_ID}'`).all() as Row[];
    expect(brand).toHaveLength(1);
    expect(brand[0].manufacturer_id).toBe(SYSTEM_MFR_ID);
    const product = db
      .prepare("SELECT brand_id FROM products WHERE spec_table = 'dc_systems' AND spec_id = '7170300'")
      .all() as Row[];
    expect(product[0].brand_id).toBe(`brd_${SYSTEM_MFR_ID}`);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });

  it("W12: productSyncStatements returns the dc_systems brand then product and runs them", async () => {
    insertSystem({ id: 7170400, code: "RA-sync", status: "published" });

    const statements = productSyncStatements(d1, "dc_systems", "7170400");

    expect(statements).toHaveLength(2);
    expect(sqlOf(statements[0])).toBe(
      brandsFromManufacturersSql("m.id = (SELECT manufacturer_id FROM dc_systems WHERE id = ?)"),
    );
    expect(sqlOf(statements[1])).toBe(productsFromDcSystemsSql("d.id = ?"));

    await d1.batch(statements);

    const product = db
      .prepare("SELECT id, brand_id, visibility FROM products WHERE id = 'prd_dcs_7170400'")
      .all() as Row[];
    expect(product).toHaveLength(1);
    expect(product[0]).toMatchObject({ brand_id: `brd_${SYSTEM_MFR_ID}`, visibility: "public" });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });
});
