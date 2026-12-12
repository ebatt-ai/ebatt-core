/**
 * EBATT-687 Sprint 5 (spec §5 Sprint 5 cases 2–6, plan §15.6 Phase 5.5): the component and cabinet
 * writers refresh the product registry on real SQLite.
 *
 * Real `node:sqlite` through ./sqlite-harness — the real `updateComponentAdminFields`,
 * `upsertComponent`, `upsertCabinetByName` and `approveCabinet` run their own SQL. Proves: an admin
 * description edit refreshes the product and never raises the tier (S1); an unchanged row issues no
 * product statement (S2); a Kereru Power component creates an org_private product and an id_taken writes
 * nothing (S3); a new manufacturer gets its brand before the product so the FK holds (S4); both
 * cabinet upsert paths register/refresh `prd_cab_<id>` (S5); approval registers the new cabinet's
 * product (S6); an import that changes no attested value keeps the stored status (S7, S8).
 * EBATT-711 S9 (second describe, migration 0102 applied): an import that changes an attested value
 * of a reviewed row lapses the review (A4 — the EBATT-704 interim ends here).
 *
 * No clock-sensitive assertion: the row state, the meta.changes-gated return values and the issued
 * SQL are what is checked, never `updated_at`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { CabinetCsvRow } from "@/lib/cabinets/csv-import";
import { parseCabinetCsv } from "@/lib/cabinets/csv-import";
import { upsertCabinetByName } from "@/lib/cabinets/queries";
import { approveCabinet } from "@/lib/cabinets/pending-queries";
import { updateComponentAdminFields, upsertComponent } from "@/lib/components/queries";
import { componentCreateSchema, type ComponentCreate } from "@/lib/components/schemas";
import { attestedColumnNames } from "@/lib/catalogue-review/descriptors";
import { applyCatalogueReview } from "@/lib/catalogue-review/review-write";
import { syncProductFromSource } from "@/lib/products/registry-writer";
import type { AttestedValue } from "@/lib/catalogue-review/types";
import { createReviewDb, ids } from "../../lib/catalogue-review/__tests__/review-sqlite-harness";
import { createRegistryDb } from "./sqlite-harness";

type Row = Record<string, unknown>;

const FIXTURES = `
INSERT INTO manufacturers (id, name, vendor_type) VALUES (1, 'Eltek', 'dc_system');
INSERT INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name,
  source_citation, review_status, data_vintage)
VALUES ('ra687-glob','controller',NULL,1,'RA687-GLOB-CTRL','RA687 global controller','fixture','unreviewed','ra-2026-11'),
       ('ra687-pb-rect','rectifier_module','kereru',1,'RA687-PB-RECT','RA687 kereru rectifier','fixture','unreviewed','ra-2026-11');
INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm, review_status)
VALUES ('cab-1','Rack One','substation',600,2000,600,'unreviewed');
INSERT INTO pending_cabinets (id, name, category, width_mm, height_mm, depth_mm, manufacturer_id, submitted_by)
VALUES ('pending-1','Rack Two','telecom',600,2000,600,42,'mfr-user-001');
`;

const RACK_HEADERS =
  "name,category,width_mm,height_mm,depth_mm,is_open_frame,tier_count," +
  "tier_spacing_mm,tier_depth_positions,seismic_rating,max_load_per_tier_kg," +
  "frame_material,frame_weight_kg";
const VALID_RACK_ROW =
  'Rack Alpha,substation,600,2100,400,1,2,450,"[1,1]",IEEE 693 Moderate,320,steel,85';

const COMPONENT = (overrides: Record<string, unknown> = {}): ComponentCreate => componentCreateSchema.parse({
  id: "ra687-sync-a", component_type: "subrack", manufacturer: "Eltek", model_number: "SR-SYNC-1",
  name: "Sync subrack", u_height: 1, is_full_depth: true, module_slots: 3,
  accepts_module_series: ["Flatpack2"], depth_mm: 300, source_citation: "datasheet", data_vintage: "2026",
  ...overrides,
});

/** EBATT-704: the rack row with a file cell claiming a reviewed status the import must ignore. */
const verifiedRackRow = (): CabinetCsvRow =>
  parseCabinetCsv([`${RACK_HEADERS},review_status`, `${VALID_RACK_ROW},verified`].join("\n")).valid[0];

let db: SqliteDb;
let d1: D1Database;
let issued: string[];

/** `node:sqlite` accepts bind args on `all()`, but the repo's local SqliteStatement type omits them. */
function rows(sql: string, ...args: unknown[]): Row[] {
  const statement = db.prepare(sql) as unknown as { all: (...values: unknown[]) => Row[] };
  return statement.all(...args).map((row) => ({ ...row }));
}

function productOf(id: string): Row | undefined {
  return rows("SELECT * FROM products WHERE id = ?", id)[0];
}

function countProducts(): number {
  return Number((db.prepare("SELECT COUNT(*) AS n FROM products").all()[0] as Row).n);
}

/** The attested values a caller is shown for one row, in descriptor order. */
function attestedOf(table: "power_components" | "cabinets", id: string): Record<string, AttestedValue> {
  const source = rows(`SELECT * FROM ${table} WHERE id = ?`, id)[0];
  return Object.fromEntries(
    attestedColumnNames(table).map((column) => [column, (source[column] ?? null) as AttestedValue]),
  );
}

function countLapses(table: string, id: string): number {
  return Number(rows(
    "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = ? AND spec_id = ? AND action = 'lapse'",
    table, id,
  )[0].n);
}

const S9_EVIDENCE = {
  documentId: null,
  title: "S9 datasheet",
  documentDate: "2026-10-01",
  sourceUrl: "https://example.test/s9.pdf",
  sha256: null,
} as const;

describe("EBATT-687 registry sync (real SQLite)", () => {
  beforeEach(() => {
    ({ db, d1, issued } = createRegistryDb());
    db.exec(FIXTURES);
  });

  afterEach(() => {
    db.close();
  });

  it("S1: an admin description edit refreshes the product and never raises the tier", async () => {
    expect(await updateComponentAdminFields(d1, "ra687-glob", { description: "RA-687d" })).toBe(true);
    expect(rows("SELECT description FROM power_components WHERE id = ?", "ra687-glob")[0]?.description)
      .toBe("RA-687d");
    const product = productOf("prd_pc_ra687-glob");
    expect(product).toBeDefined();
    expect(product?.review_status).toBe("unreviewed");
    expect(product?.trust_tier).toBe("T1");
    expect(product?.visibility).toBe("public");

    db.exec("UPDATE products SET trust_tier = 'T2' WHERE id = 'prd_pc_ra687-glob'");
    expect(await updateComponentAdminFields(d1, "ra687-glob", { description: "RA-687d again" })).toBe(true);
    const resynced = productOf("prd_pc_ra687-glob");
    expect(resynced?.review_status).toBe("unreviewed");
    expect(resynced?.trust_tier).toBe("T2");
  });

  it("S2: an edit that changes no row issues no product statement", async () => {
    expect(await updateComponentAdminFields(d1, "no-such-component", { description: "x" })).toBe(false);
    expect(issued.filter((sql) => sql.includes("INSERT INTO products"))).toHaveLength(0);
    expect(countProducts()).toBe(0);
  });

  it("S3: a Kereru Power component creates an org_private product; id_taken writes nothing", async () => {
    expect(await upsertComponent(d1, COMPONENT({ id: "ra687-new-pb", tenant_id: "kereru" }))).toBe("created");
    const product = productOf("prd_pc_ra687-new-pb");
    expect(product).toBeDefined();
    expect(product?.visibility).toBe("org_private");
    expect(product?.owner_org_id).toBe("org_kereru");
    expect(product?.trust_tier).toBe("T1");

    const before = countProducts();
    expect(await upsertComponent(d1, COMPONENT({ id: "ra687-new-pb" }))).toBe("id_taken");
    expect(countProducts()).toBe(before);
  });

  it("S4: a new manufacturer gets its brand before the product, so the FK holds", async () => {
    expect(await upsertComponent(d1, COMPONENT({ manufacturer: "Sprint Five Fixture Co" }))).toBe("created");
    const manufacturer = rows("SELECT id FROM manufacturers WHERE name = 'Sprint Five Fixture Co'")[0];
    const manufacturerId = Number(manufacturer.id);
    const brand = rows("SELECT id, manufacturer_id FROM brands WHERE manufacturer_id = ?", manufacturerId)[0];
    expect(brand.id).toBe(`brd_${manufacturerId}`);
    const product = productOf("prd_pc_ra687-sync-a");
    expect(product?.brand_id).toBe(`brd_${manufacturerId}`);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
  });

  it("S5/S7/S8: an import that changes no attested value keeps the stored status — cabinet create/update", async () => {
    const created = await upsertCabinetByName(d1, verifiedRackRow());
    expect(created.created).toBe(true);
    // EBATT-704: the file's `verified` cell is ignored; the row takes the 0061 DDL default
    const cabinetStatus = rows("SELECT review_status FROM cabinets WHERE id = ?", created.id)[0];
    expect(cabinetStatus?.review_status).toBe("unreviewed");
    const product = productOf(`prd_cab_${created.id}`);
    expect(product).toBeDefined();
    expect(product?.review_status).toBe("unreviewed");
    expect(product?.trust_tier).toBe("T1");
    expect(product?.visibility).toBe("public");
    expect(product?.owner_org_id).toBeNull();

    // A stored status is never raised or lowered by an import: neither path writes the column.
    db.exec(`UPDATE cabinets SET review_status='flagged' WHERE id='${created.id}'`);
    const updated = await upsertCabinetByName(d1, verifiedRackRow());
    expect(updated.created).toBe(false);
    expect(updated.id).toBe(created.id);
    const kept = rows("SELECT review_status FROM cabinets WHERE id = ?", created.id)[0];
    expect(kept?.review_status).toBe("flagged");
    expect(productOf(`prd_cab_${created.id}`)?.review_status).toBe("flagged");
  });

  it("S6: approveCabinet registers the new cabinet's product", async () => {
    const { cabinetId } = await approveCabinet(d1, "pending-1", "admin-001");
    expect(rows("SELECT id FROM cabinets WHERE id = ?", cabinetId)).toHaveLength(1);
    const product = productOf(`prd_cab_${cabinetId}`);
    expect(product).toBeDefined();
    expect(product?.visibility).toBe("public");
    expect(product?.owner_org_id).toBeNull();
    expect(product?.review_status).toBe("unreviewed");
  });

  it("S5/S7/S8: an import that changes no attested value keeps the stored status — a new row takes the DDL default", async () => {
    expect(await upsertComponent(d1, COMPONENT({ review_status: "verified" }))).toBe("created");
    const created = rows("SELECT review_status FROM power_components WHERE id = ?", "ra687-sync-a")[0];
    expect(created?.review_status).toBe("unreviewed");
    expect(productOf("prd_pc_ra687-sync-a")?.review_status).toBe("unreviewed");
  });

  it("S5/S7/S8: an import that changes no attested value keeps the stored status — it neither raises nor lowers it", async () => {
    expect(await upsertComponent(d1, COMPONENT())).toBe("created");
    db.exec("UPDATE power_components SET review_status='flagged' WHERE id='ra687-sync-a'");
    expect(await upsertComponent(d1, COMPONENT())).toBe("updated");
    const kept = rows("SELECT review_status FROM power_components WHERE id = ?", "ra687-sync-a")[0];
    expect(kept?.review_status).toBe("flagged");
    expect(productOf("prd_pc_ra687-sync-a")?.review_status).toBe("flagged");
  });
});

describe("EBATT-711 S9: an import that changes an attested value lapses the review (0102 applied)", () => {
  beforeEach(() => {
    ({ db, d1, issued } = createReviewDb());
  });

  afterEach(() => {
    db.close();
  });

  it("S9: upsertComponent lapses a verified component and its product", async () => {
    const outcome = await applyCatalogueReview(d1, {
      table: "power_components",
      status: "verified",
      rows: [{ id: ids.pcA, attested: attestedOf("power_components", ids.pcA) }],
      evidence: S9_EVIDENCE,
      note: "S9 fixture",
      reviewer: { userId: ids.op, email: "op@example.test" },
    });
    expect(outcome.kind).toBe("reviewed");
    expect(rows("SELECT review_status FROM power_components WHERE id = ?", ids.pcA)[0]?.review_status).toBe("verified");
    expect(productOf("prd_pc_pc-a")?.review_status).toBe("verified");
    const lapsesBefore = countLapses("power_components", ids.pcA);

    expect(await upsertComponent(d1, COMPONENT({ id: ids.pcA, model_number: "PC-A-CHANGED" }))).toBe("updated");
    expect(rows("SELECT review_status FROM power_components WHERE id = ?", ids.pcA)[0]?.review_status).toBe("unreviewed");
    expect(countLapses("power_components", ids.pcA)).toBe(lapsesBefore + 1);
    expect(productOf("prd_pc_pc-a")?.review_status).toBe("unreviewed");
  });

  it("S9: upsertCabinetByName lapses a verified cabinet and its product", async () => {
    const row = parseCabinetCsv("name,category,width_mm,height_mm,depth_mm\nCabinet A,substation,700,600,400").valid[0];
    const outcome = await applyCatalogueReview(d1, {
      table: "cabinets",
      status: "verified",
      rows: [{ id: ids.cabA, attested: attestedOf("cabinets", ids.cabA) }],
      evidence: S9_EVIDENCE,
      note: "S9 fixture",
      reviewer: { userId: ids.op, email: "op@example.test" },
    });
    expect(outcome.kind).toBe("reviewed");
    expect(rows("SELECT review_status FROM cabinets WHERE id = ?", ids.cabA)[0]?.review_status).toBe("verified");
    expect(productOf("prd_cab_cab-a")?.review_status).toBe("verified");
    const lapsesBefore = countLapses("cabinets", ids.cabA);

    const result = await upsertCabinetByName(d1, row);
    expect(result.created).toBe(false);
    expect(result.id).toBe(ids.cabA);
    expect(rows("SELECT review_status FROM cabinets WHERE id = ?", ids.cabA)[0]?.review_status).toBe("unreviewed");
    expect(countLapses("cabinets", ids.cabA)).toBe(lapsesBefore + 1);
    expect(productOf("prd_cab_cab-a")?.review_status).toBe("unreviewed");
  });
});

describe("EBATT-715 batteries in the product sync (real SQLite)", () => {
  beforeEach(() => {
    ({ db, d1, issued } = createRegistryDb());
  });

  afterEach(() => {
    db.close();
  });

  it("syncProductFromSource(d1, \"batteries\", id) registers the brand and the battery product", async () => {
    db.exec("INSERT INTO manufacturers (id, name, vendor_type) VALUES (1, 'Eltek', 'dc_system')");
    db.exec(`INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage,
      cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm)
      VALUES (715, 1, 'EB715-SYNC', 'VRLA', 2, 1, 100, 171, 111, 330)`);
    const rowStatus = rows("SELECT review_status FROM batteries WHERE id = 715")[0]?.review_status;

    await syncProductFromSource(d1, "batteries", "715");

    expect(rows("SELECT id FROM brands WHERE id = 'brd_1'")).toHaveLength(1);
    const product = productOf("prd_bat_715");
    expect(product).toBeDefined();
    expect(product?.brand_id).toBe("brd_1");
    expect(product?.spec_table).toBe("batteries");
    expect(product?.review_status).toBe(rowStatus);
    expect(product?.visibility).toBe("public");
    expect(product?.owner_org_id).toBeNull();
    expect(issued.some((sql) => sql.includes("INSERT INTO products"))).toBe(true);
  });
});
