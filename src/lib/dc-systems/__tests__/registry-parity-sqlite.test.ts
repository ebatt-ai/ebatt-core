/**
 * EBATT-717 Sprint 6 (spec §5 Sprint 6 case 4): after all five dc_systems writers run on ONE real
 * SQLite database, every row has exactly one product and every public product points at a published
 * row. Never a mock — `createRegistryDb()` + `applyDcSystemsSchema` build the tables from their own
 * migrations, `memberships`/`capability_grants` come from 0086 and 0103's two product review guards
 * are installed from the migration found by suffix, so a guard regression fails here.
 *
 * The five writers: custodian apply (`applyCustodianDiff`), publisher confirm
 * (`applyPublisherDiff` publish:false), publisher withdraw (`withdrawPublisherSystem`), operator
 * approve and operator reject (`reviewPendingPublication`). Rows are moved between published,
 * pending_review, superseded and withdrawn while the registry statements in each batch rewrite the
 * products, which is what the guard and the parity query check.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { DcSystemRow } from "@/lib/dc-systems/types";
import { applyDcSystemsSchema, createRegistryDb } from "../../../__tests__/products/sqlite-harness";
import { dcSystemCsvRowObject } from "@/lib/dc-systems/csv-import";
import { diffCustodianRows, type CustodianRow } from "@/lib/dc-systems/custodian-diff";
import { applyCustodianDiff } from "@/lib/dc-systems/custodian-queries";
import { loadCustodianState } from "@/lib/dc-systems/custodian-read";
import { diffPublisherRows } from "@/lib/dc-systems/publisher-diff";
import { applyPublisherDiff } from "@/lib/dc-systems/publisher-queries";
import { withdrawPublisherSystem } from "@/lib/dc-systems/publisher-console-queries";
import { hashPendingRows, reviewPendingPublication } from "@/lib/dc-systems/review-queue";
import { publisherDcSystemRowSchema, type PublisherDcSystemRow } from "@/lib/dc-systems/publisher-rows";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** One DDL block from a migration, found by marker (never by line number). */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((text) => source.indexOf(text, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

const reviewFiles = readdirSync(dir).filter((file) => file.endsWith("_battery-review-status.sql"));
if (reviewFiles.length !== 1) throw new Error(`expected one *_battery-review-status.sql migration, found ${reviewFiles.length}`);
const reviewSql = read(reviewFiles[0]);

/** 0103's product review guard, from its CREATE TRIGGER through the first END;. */
function productGuard(name: string): string {
  const start = reviewSql.indexOf(`CREATE TRIGGER ${name}`);
  if (start < 0) throw new Error(`CREATE TRIGGER ${name} not found in ${reviewFiles[0]}`);
  const end = reviewSql.indexOf("\nEND;", start);
  if (end < 0) throw new Error(`END; for ${name} not found`);
  return reviewSql.slice(start, end + "\nEND;".length);
}
const PRODUCT_GUARDS = [
  productGuard("products_review_status_insert_guard"),
  productGuard("products_review_status_update_guard"),
];

const OPERATOR_USER = "u-op";
const PUBLISHER_USER = "u-pba";
const PUBLISHER_ORG = "org_kereru";
const OPERATOR_ORG = "org_ebatt";
const VINTAGE = "2026";

/** The 21 CSV columns, schema-valid (custodian test's CSV_BASE shape). */
const CSV_BASE = {
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing charger",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Floor-standing battery",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "PAR Vendor",
  country_of_origin: "Australia",
  origin_lat_lng: "-33.921010, 151.184037",
  total_price: 1000,
  currency_type: "AUD",
  review_status: "unreviewed",
  data_vintage: VINTAGE,
};

/** One parsed custodian file row (the import's shape, minus nothing). */
function custodianRow(code: string): CustodianRow {
  return { ...dcSystemCsvRowObject.parse(CSV_BASE), system_code: code };
}

/** One publisher row: the same values, with review_status/data_vintage stripped by the schema. */
function publisherRow(code: string): PublisherDcSystemRow {
  return publisherDcSystemRowSchema.parse({ ...CSV_BASE, system_code: code });
}

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createRegistryDb());
  applyDcSystemsSchema(db);
  db.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE memberships ("));
  db.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE capability_grants ("));
  for (const guard of PRODUCT_GUARDS) db.exec(guard);
  db.exec(`INSERT INTO users (id, email, email_domain, domain_type, role) VALUES
      ('${OPERATOR_USER}', 'op@example.test', 'example.test', 'business', 'admin'),
      ('${PUBLISHER_USER}', 'publisher@example.test', 'example.test', 'business', 'user');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      ('${OPERATOR_USER}', '${OPERATOR_ORG}', 'owner', 'all', 1, 'operator'),
      ('${PUBLISHER_USER}', '${PUBLISHER_ORG}', 'owner', 'all', 1, 'signup');
    INSERT OR REPLACE INTO capability_grants (org_id, capability, status, granted_by) VALUES
      ('${PUBLISHER_ORG}', 'C1', 'active', 'probe:EBATT-717');`);
});

afterEach(() => {
  db.close();
});

const rows = (sql: string): Row[] => db.prepare(sql).all().map((row) => ({ ...row }));
const idOf = (code: string): number =>
  Number(rows(`SELECT id FROM dc_systems WHERE system_code = '${code}'`)[0]?.id ?? -1);

/** Confirm publisher rows through the publisher diff (used for PAR-P1–P4 together, then PAR-P5 alone). */
async function confirmPublisherRows(codes: readonly string[], publish: boolean): Promise<void> {
  const state = { live: [], maxVersionByCode: new Map(), hasPublication: publish };
  const diff = diffPublisherRows(codes.map(publisherRow), state, { scope: "rows", dataVintage: VINTAGE });
  const outcome = await applyPublisherDiff(
    d1, { orgId: PUBLISHER_ORG, userId: PUBLISHER_USER }, diff, { dataVintage: VINTAGE, publish },
  );
  expect(outcome.kind).toBe("applied");
}

describe("EBATT-717 dc_systems registry parity on real SQLite", () => {
  it("one product per row after custodian apply, publisher confirm, withdraw, approve and reject", async () => {
    // 1. Custodian apply: PAR-CUST becomes a published custodian row with a public product.
    const custodian = await applyCustodianDiff(
      d1, OPERATOR_USER, diffCustodianRows([custodianRow("PAR-CUST")], await loadCustodianState(d1)),
    );
    expect(custodian).toEqual({
      kind: "applied", result: { inserted: 1, superseded: 0, withdrawn: 0, complete: true },
    });
    const custodianId = idOf("PAR-CUST");

    // 2. Publisher confirm (publish:false): four pending_review rows, four org_private products.
    await confirmPublisherRows(["PAR-P1", "PAR-P2", "PAR-P3", "PAR-P4"], false);
    expect(rows(`SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id = '${PUBLISHER_ORG}' AND status = 'pending_review'`)[0].n).toBe(4);
    expect(rows(`SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems' AND visibility = 'org_private' AND owner_org_id = '${PUBLISHER_ORG}'`)[0].n).toBe(4);

    // 3. Publisher withdraw: PAR-P1 is withdrawn, its product stays org_private.
    const withdrawn = await withdrawPublisherSystem(d1, { orgId: PUBLISHER_ORG, userId: PUBLISHER_USER }, "PAR-P1");
    expect(withdrawn.kind).toBe("withdrawn");
    expect(rows(`SELECT status FROM dc_systems WHERE id = ${idOf("PAR-P1")}`)[0].status).toBe("withdrawn");
    expect(rows(`SELECT visibility, owner_org_id FROM products WHERE id = 'prd_dcs_${idOf("PAR-P1")}'`)[0])
      .toEqual({ visibility: "org_private", owner_org_id: PUBLISHER_ORG });

    // 4. Approve every pending row: each becomes published with a public, ownerless product.
    const pending = rows(`SELECT * FROM dc_systems WHERE publisher_org_id = '${PUBLISHER_ORG}' AND status = 'pending_review' ORDER BY id`) as unknown as DcSystemRow[];
    const approved = await reviewPendingPublication(d1, {
      userId: OPERATOR_USER, orgId: PUBLISHER_ORG, action: "approve",
      ids: pending.map((row) => row.id), queueHash: await hashPendingRows(pending),
    });
    expect(approved).toEqual({ kind: "reviewed", orgId: PUBLISHER_ORG, action: "approve", requested: pending.length, rows: pending.length });
    for (const row of pending) {
      expect(rows(`SELECT status FROM dc_systems WHERE id = ${row.id}`)[0].status).toBe("published");
      expect(rows(`SELECT visibility, owner_org_id FROM products WHERE id = 'prd_dcs_${row.id}'`)[0])
        .toEqual({ visibility: "public", owner_org_id: null });
    }

    // 5. A fifth row confirmed pending, then rejected: withdrawn, product org_private to the publisher.
    await confirmPublisherRows(["PAR-P5"], false);
    const fifth = rows(`SELECT * FROM dc_systems WHERE system_code = 'PAR-P5'`) as unknown as DcSystemRow[];
    expect(fifth).toHaveLength(1);
    const rejected = await reviewPendingPublication(d1, {
      userId: OPERATOR_USER, orgId: PUBLISHER_ORG, action: "reject",
      ids: [fifth[0].id], queueHash: await hashPendingRows(fifth),
    });
    expect(rejected).toEqual({ kind: "reviewed", orgId: PUBLISHER_ORG, action: "reject", requested: 1, rows: 1 });
    expect(rows(`SELECT status FROM dc_systems WHERE id = ${fifth[0].id}`)[0].status).toBe("withdrawn");
    expect(rows(`SELECT visibility, owner_org_id FROM products WHERE id = 'prd_dcs_${fifth[0].id}'`)[0])
      .toEqual({ visibility: "org_private", owner_org_id: PUBLISHER_ORG });

    // 6. Parity: exactly one product per row, and every public product's row is published.
    const parity = rows(`SELECT d.id, d.status, d.publisher_org_id, p.id AS product_id, p.visibility, p.owner_org_id
      FROM dc_systems d
      LEFT JOIN products p ON p.spec_table = 'dc_systems' AND p.spec_id = CAST(d.id AS TEXT)
      ORDER BY d.id`);
    const byRow = new Map<number, Row[]>();
    for (const row of parity) byRow.set(Number(row.id), [...(byRow.get(Number(row.id)) ?? []), row]);
    for (const [id, productRows] of byRow) {
      expect(productRows, `row ${id}`).toHaveLength(1);
      expect(productRows[0].product_id, `row ${id}`).not.toBeNull();
      if (productRows[0].visibility === "public") expect(productRows[0].status, `row ${id}`).toBe("published");
      if (productRows[0].visibility === "org_private") {
        expect(productRows[0].owner_org_id, `row ${id}`).toBe(productRows[0].publisher_org_id);
      }
    }
    expect(byRow.size).toBe(6);
    expect(rows(`SELECT visibility, owner_org_id FROM products WHERE id = 'prd_dcs_${custodianId}'`)[0])
      .toEqual({ visibility: "public", owner_org_id: null });
  });
});
