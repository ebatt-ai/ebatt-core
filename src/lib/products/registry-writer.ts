/**
 * Registry writes (EBATT-687). Each builder returns migration 0097's backfill statement for one source
 * table with `where` in place of `true`; registry-writer.test.ts pins builder("true") to the text between
 * 0097's BEGIN/END product-registry-backfill markers, so a runtime write derives a product exactly as
 * the backfill did (D3, D5; SPEC S-3, S-4). The update list never names trust_tier (02 I8).
 * 'ebatt' is DEFAULT_TENANT_ID (src/lib/api/tenant.ts:57), inlined so the text equals the migration.
 * EBATT-715: the battery builder copies `b.review_status` and is pinned to migration 0103's
 * battery-product block, not 0097's battery statement.
 * EBATT-717: `dc_systems` now has a runtime builder too (`productsFromDcSystemsSql`), pinned to
 * 0097's statement and to 0104's replayed block, so every dc_systems writer keeps its products in step.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";

export const normalisedSql = (col: string): string =>
  `lower(replace(replace(replace(replace(replace(trim(${col}), ' ', ''), '-', ''), '.', ''), '/', ''), '_', ''))`;

const PRODUCT_INSERT =
  "INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, " +
  "visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation)";

const PRODUCT_UPSERT =
  "ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, " +
  "model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, " +
  "visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, " +
  "data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');";

export function brandsFromManufacturersSql(where: string): string {
  return `INSERT INTO brands (id, name, manufacturer_id) SELECT 'brd_' || m.id, m.name, m.id FROM manufacturers m WHERE ${where} ON CONFLICT DO NOTHING;`;
}

export function productsFromBatteriesSql(where: string): string {
  return `${PRODUCT_INSERT} SELECT 'prd_bat_' || b.id, 'brd_' || b.manufacturer_id, b.model_name, ` +
    `${normalisedSql("b.model_name")}, 'battery', b.model_name, 'batteries', CAST(b.id AS TEXT), ` +
    "CASE WHEN b.tenant_id = 'ebatt' THEN 'public' ELSE 'org_private' END, " +
    "CASE WHEN b.tenant_id = 'ebatt' THEN NULL ELSE t.owner_org_id END, 'T1', b.review_status, NULL, NULL " +
    `FROM batteries b LEFT JOIN tenants t ON t.id = b.tenant_id WHERE ${where} ${PRODUCT_UPSERT}`;
}

export function productsFromPowerComponentsSql(where: string): string {
  return `${PRODUCT_INSERT} SELECT 'prd_pc_' || pc.id, 'brd_' || pc.manufacturer_id, pc.model_number, ` +
    `${normalisedSql("pc.model_number")}, pc.component_type, pc.name, 'power_components', pc.id, ` +
    "CASE WHEN pc.tenant_id IS NULL THEN 'public' ELSE 'org_private' END, " +
    "CASE WHEN pc.tenant_id IS NULL THEN NULL ELSE t.owner_org_id END, " +
    `'T1', pc.review_status, pc.data_vintage, pc.source_citation FROM power_components pc ` +
    `LEFT JOIN tenants t ON t.id = pc.tenant_id WHERE ${where} ${PRODUCT_UPSERT}`;
}

export function productsFromCabinetsSql(where: string): string {
  return `${PRODUCT_INSERT} SELECT 'prd_cab_' || c.id, NULL, NULL, NULL, 'cabinet', c.name, 'cabinets', c.id, ` +
    `'public', NULL, 'T1', c.review_status, NULL, NULL FROM cabinets c WHERE ${where} ${PRODUCT_UPSERT}`;
}

/**
 * 0097's `dc_systems` product statement (EBATT-717), verbatim: the visibility rule and both owner
 * branches are the migration's. Pinned to 0097's backfill block and to 0104's replayed block.
 */
export function productsFromDcSystemsSql(where: string): string {
  return `${PRODUCT_INSERT} SELECT 'prd_dcs_' || d.id, 'brd_' || d.manufacturer_id, d.system_code, ` +
    `${normalisedSql("d.system_code")}, 'standard_system', ` +
    "d.vendor_description || ' ' || d.battery_voltage || ' V ' || d.charger_amps || ' A ' || d.battery_capacity_amp_hours || ' Ah', " +
    "'dc_systems', CAST(d.id AS TEXT), CASE WHEN d.status = 'published' THEN 'public' ELSE 'org_private' END, " +
    "CASE WHEN d.status = 'published' THEN NULL ELSE d.publisher_org_id END, 'T1', d.review_status, d.data_vintage, NULL " +
    `FROM dc_systems d WHERE ${where} ${PRODUCT_UPSERT}`;
}

/** ?1 publisher org + 98 codes = 99 binds (D1 caps a statement at 100). */
const DC_CODE_CHUNK = 98;

/**
 * Brand then product for every dc_systems row of `publisherOrgId` whose system_code is listed, for a
 * writer to append to its own db.batch (EBATT-717): the custodian import, applyPublisherDiff (upload
 * and withdraw) and the review queue. Every version of a listed code is upserted, so a superseded
 * row's product turns org_private in the batch that publishes its successor.
 */
export function dcSystemRegistryStatements(
  db: D1Database,
  publisherOrgId: string,
  systemCodes: readonly string[],
): D1PreparedStatement[] {
  const codes = [...new Set(systemCodes)];
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < codes.length; i += DC_CODE_CHUNK) {
    const chunk = codes.slice(i, i + DC_CODE_CHUNK);
    const where = `d.publisher_org_id = ?1 AND d.system_code IN (${chunk.map((_, k) => `?${k + 2}`).join(", ")})`;
    statements.push(
      db
        .prepare(brandsFromManufacturersSql(`m.id IN (SELECT d.manufacturer_id FROM dc_systems d WHERE ${where})`))
        .bind(publisherOrgId, ...chunk),
      db.prepare(productsFromDcSystemsSql(where)).bind(publisherOrgId, ...chunk),
    );
  }
  return statements;
}

const PRODUCT_DOC_INSERT =
  "INSERT INTO product_documents (id, product_id, brand_id, document_type, cert_standard, title, issuer, issued_date, expires_date, source_url, atlas_certificate_id, atlas_citation_id, r2_key, sha256, size_bytes, mime_type, visibility, owner_org_id, source_table, source_id)";

const PRODUCT_DOC_UPSERT =
  "ON CONFLICT (source_table, source_id) DO UPDATE SET product_id = excluded.product_id, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id;";

export function productDocumentsFromBatteryDocumentsSql(where: string): string {
  return `${PRODUCT_DOC_INSERT} SELECT 'pdoc_bd_' || bd.id, p.id, 'brd_' || bd.manufacturer_id, bd.document_type, bd.cert_standard, bd.title, ` +
    "bd.issuer, bd.issued_date, bd.expires_date, bd.source_url, bd.atlas_certificate_id, bd.atlas_citation_id, " +
    "bd.r2_key, bd.sha256, bd.size_bytes, bd.mime_type, " +
    "CASE WHEN p.id IS NOT NULL THEN p.visibility WHEN bd.tenant_id = 'ebatt' THEN 'public' ELSE 'org_private' END, " +
    "CASE WHEN p.id IS NOT NULL THEN p.owner_org_id WHEN bd.tenant_id = 'ebatt' THEN NULL ELSE t.owner_org_id END, " +
    "'battery_documents', bd.id FROM battery_documents bd " +
    "LEFT JOIN products p ON p.spec_table = 'batteries' AND p.spec_id = CAST(bd.battery_id AS TEXT) " +
    `LEFT JOIN tenants t ON t.id = bd.tenant_id WHERE ${where} ${PRODUCT_DOC_UPSERT}`;
}

/**
 * Statements appended to the Atlas promotion batch, after the battery and document writes and before the
 * audit insert: brand, product (by natural key; the id is unknown inside the batch), one document mirror each.
 */
export function buildBatteryRegistryStatements(
  db: D1Database,
  manufacturerId: number,
  modelName: string,
  documentIds: readonly string[],
): D1PreparedStatement[] {
  return [
    db.prepare(brandsFromManufacturersSql("m.id = ?")).bind(manufacturerId),
    db.prepare(productsFromBatteriesSql("b.manufacturer_id = ? AND b.model_name = ?")).bind(manufacturerId, modelName),
    ...documentIds.map((id) => db.prepare(productDocumentsFromBatteryDocumentsSql("bd.id = ?")).bind(id)),
  ];
}

/** Tables whose rows have a product kept in step by `productSyncStatements` (EBATT-711, EBATT-715, EBATT-725). */
export type SyncedSpecTable = "power_components" | "cabinets" | "batteries" | "dc_systems";

/**
 * The statements `syncProductFromSource` runs, for a caller that must put them inside its own
 * db.batch (EBATT-711 reviewer action). Brand first so the product's brand_id FK holds.
 */
export function productSyncStatements(
  db: D1Database,
  table: SyncedSpecTable,
  id: string,
): D1PreparedStatement[] {
  if (table === "power_components") {
    return [
      db.prepare(brandsFromManufacturersSql("m.id = (SELECT manufacturer_id FROM power_components WHERE id = ?)")).bind(id),
      db.prepare(productsFromPowerComponentsSql("pc.id = ?")).bind(id),
    ];
  }
  if (table === "batteries") {
    return [
      db.prepare(brandsFromManufacturersSql("m.id = (SELECT manufacturer_id FROM batteries WHERE id = ?)")).bind(id),
      db.prepare(productsFromBatteriesSql("b.id = ?")).bind(id),
    ];
  }
  if (table === "dc_systems") {
    return [
      db.prepare(brandsFromManufacturersSql("m.id = (SELECT manufacturer_id FROM dc_systems WHERE id = ?)")).bind(id),
      db.prepare(productsFromDcSystemsSql("d.id = ?")).bind(id),
    ];
  }
  return [db.prepare(productsFromCabinetsSql("c.id = ?")).bind(id)];
}

/**
 * Register or refresh the product of one component, cabinet, battery or dc_systems row after a write (SPEC §4.7).
 * Sequential prepare/run, no db.batch: today's callers are not batch-composed, while a
 * batch-composed caller (the EBATT-711 reviewer action) uses `productSyncStatements` above.
 * Same SQL, same order.
 */
export async function syncProductFromSource(
  db: D1Database,
  table: SyncedSpecTable,
  id: string,
): Promise<void> {
  for (const statement of productSyncStatements(db, table, id)) await statement.run();
}

/**
 * The `LEFT JOIN` a catalogue review record uses to copy stored evidence (EBATT-711 §4.4). The read
 * of `product_documents` lives here, in the one module allowed to name the registry tables
 * (products-sql-confinement.test.ts, EBATT-687 A3). `documentIdParam` is the caller's bind
 * placeholder for `evidence_document_id` (reused by its INSERT … SELECT).
 */
export function productDocumentEvidenceJoinSql(documentIdParam = "?9"): string {
  return `LEFT JOIN product_documents d ON d.id = ${documentIdParam}`;
}
