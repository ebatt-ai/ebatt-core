/**
 * EBATT-717 Sprint 6 (spec §5 Sprint 6 cases 1–3): a standard system's product follows the one
 * registry visibility rule on real SQLite. Never a mock — `createRegistryDb()` and
 * `applyDcSystemsSchema` build the products, dc_systems, batteries and parents from their own
 * migrations, and `dcSystemRegistryStatements` writes the products exactly as a runtime writer does
 * (brand then product upsert, in one batch).
 *
 * Proves: a published system is served to another organisation and to a signed-in caller with no
 * org, never to an anonymous one (case 1); pending_review/draft/superseded/withdrawn stay
 * `org_private` to the publisher and invisible elsewhere (case 2); the deactivated-battery term of
 * the clause still hides that product (case 3); an anonymous read never returns a standard system
 * (case 4). It does not re-prove the operator pending branch of `visibleProductClause` — that stays
 * in products-queries.test.ts (P1/P2).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { applyDcSystemsSchema, createRegistryDb } from "./sqlite-harness";
import { getProductById, listProducts } from "@/lib/products/queries";
import { brandsFromManufacturersSql, dcSystemRegistryStatements, productsFromBatteriesSql } from "@/lib/products/registry-writer";
import type { ProductViewer } from "@/lib/products/types";

const OWNER: ProductViewer = { authenticated: true, orgId: "org_kereru" };
const OTHER: ProductViewer = { authenticated: true, orgId: "org_x" };
const NO_ORG: ProductViewer = { authenticated: true, orgId: null };
const ANON: ProductViewer = { authenticated: false, orgId: null };

const MANUFACTURER_ID = 7170000;
const LIVE_BATTERY = 7170001;
const DEAD_BATTERY = 7170002;

/** id → code → status; the five statuses the spec names. */
const SYSTEMS: readonly (readonly [number, string, string])[] = [
  [101, "VIZ-PUB", "published"],
  [102, "VIZ-PENDING", "pending_review"],
  [103, "VIZ-DRAFT", "draft"],
  [104, "VIZ-SUPERSEDED", "superseded"],
  [105, "VIZ-WITHDRAWN", "withdrawn"],
];

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/** One dc_systems row with every 0063 NOT NULL column; 0090/0092 defaults fill the rest. */
function systemTuple([id, code, status]: readonly [number, string, string]): string {
  return `(${id}, 48, 100, 200, 2100, 800, 800, 'Charger', 2100, 1200, 800, 'Battery', 3, 3, 32,
    'Eaton', 'Australia', '-33.921010, 151.184037', 1000, 'AUD', 'unreviewed', '2026',
    'org_kereru', ${lit(code)}, 1, ${lit(status)}, datetime('now'))`;
}

let db: SqliteDb;
let d1: D1Database;

beforeEach(async () => {
  ({ db, d1 } = createRegistryDb());
  applyDcSystemsSchema(db);
  db.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_x', 'viz-x', 'business', 'Viz X');");
  db.exec(`INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
    charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
    charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
    battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
    charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
    country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage,
    publisher_org_id, system_code, version, status, published_at)
    VALUES ${SYSTEMS.map(systemTuple).join(",\n")};`);
  await d1.batch(dcSystemRegistryStatements(d1, "org_kereru", SYSTEMS.map(([, code]) => code)));

  db.exec(`INSERT INTO manufacturers (id, name) VALUES (${MANUFACTURER_ID}, 'Viz Manufacturer');
    INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
      nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id, deactivated_at) VALUES
      (${LIVE_BATTERY}, ${MANUFACTURER_ID}, 'Viz live', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt', NULL),
      (${DEAD_BATTERY}, ${MANUFACTURER_ID}, 'Viz dead', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt', 1700000000);`);
  db.exec(brandsFromManufacturersSql(`m.id = ${MANUFACTURER_ID}`));
  db.exec(productsFromBatteriesSql(`b.manufacturer_id = ${MANUFACTURER_ID}`));
});

afterEach(() => {
  db.close();
});

const ids = async (viewer: ProductViewer): Promise<string[]> =>
  (await listProducts(d1, viewer, { limit: 100, offset: 0 })).products.map((product) => product.id);

describe("EBATT-717 dc_systems visibility on real SQLite", () => {
  it("case 1: a published standard system is served to another org and a no-org caller, not to anonymous", async () => {
    for (const viewer of [OTHER, NO_ORG]) {
      expect(await ids(viewer)).toContain("prd_dcs_101");
      expect((await getProductById(d1, viewer, "prd_dcs_101"))?.id).toBe("prd_dcs_101");
    }
    expect(await ids(ANON)).not.toContain("prd_dcs_101");
    expect(await getProductById(d1, ANON, "prd_dcs_101")).toBeNull();
  });

  it("case 2: every other status is org_private to its publisher and hidden from another org", async () => {
    for (const [id, code, status] of SYSTEMS.filter(([, , rowStatus]) => rowStatus !== "published")) {
      const productId = `prd_dcs_${id}`;
      expect(await ids(OTHER), code).not.toContain(productId);
      expect(await getProductById(d1, OTHER, productId), code).toBeNull();
      expect(await ids(OWNER), code).toContain(productId);
      const owned = await getProductById(d1, OWNER, productId);
      expect(owned?.id, code).toBe(productId);
      expect(owned?.visibility, code).toBe("org_private");
      expect(owned?.owner_org_id, code).toBe("org_kereru");
      expect(await ids(NO_ORG), status).not.toContain(productId);
    }
  });

  it("case 3: a deactivated battery's product stays hidden; the live one is served", async () => {
    for (const viewer of [NO_ORG, OTHER]) {
      expect(await ids(viewer)).not.toContain(`prd_bat_${DEAD_BATTERY}`);
      expect(await getProductById(d1, viewer, `prd_bat_${DEAD_BATTERY}`)).toBeNull();
    }
    expect(await ids(NO_ORG)).toContain(`prd_bat_${LIVE_BATTERY}`);
  });

  it("case 4: an anonymous read never returns a standard system", async () => {
    const { total } = await listProducts(d1, ANON, { category: "standard_system", limit: 200, offset: 0 });
    expect(total).toBe(0);
  });
});
