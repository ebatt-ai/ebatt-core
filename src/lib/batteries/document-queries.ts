/**
 * EBATT-315 Sprint 5 — D1 queries for the `battery_documents` table (migration
 * 0066). Raw parameterized SQL, mirroring kb-writer.ts / curation-queries.ts.
 *
 * Dedup is enforced by the DB, not here: 0066 declares `UNIQUE (battery_id,
 * source_url)` + `UNIQUE (battery_id, sha256)` for battery-scoped docs, plus the
 * partial unique indexes `ux_battdocs_mfr_source_nullbatt` /
 * `ux_battdocs_mfr_sha_nullbatt` (scoped `WHERE battery_id IS NULL`) for
 * manufacturer-level docs — the partial indexes exist because SQLite treats each
 * NULL `battery_id` as distinct in a plain UNIQUE. `insertDocumentIgnore` therefore
 * uses `INSERT OR IGNORE`; a conflicting row is silently skipped.
 *
 * `insertDocumentIgnore` returns the *unexecuted* bound statement (D-S5-3) so
 * EBATT-317 can compose N document inserts + the battery + discharge rows into one
 * `db.batch()`. Single-insert callers do `insertDocumentIgnore(db, row).run()`.
 * Every nullable column binds `?? null` because D1 rejects `undefined`.
 * Dark module: consumers are EBATT-317 (promotion engine) / EBATT-319 (surfacing).
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { BatteryDocumentRow } from "./document-schemas";

/**
 * Build (but do NOT execute) the `INSERT OR IGNORE` for one battery document.
 * Returns the bound statement so it composes into a caller-owned `db.batch()`;
 * single-insert callers append `.run()`. All 18 columns bind positionally; the 12
 * nullable columns use `?? null`. Dedup semantics come from 0066's unique / partial-
 * unique indexes (see module header) — a conflicting insert is silently ignored.
 */
export function insertDocumentIgnore(
  db: D1Database,
  row: BatteryDocumentRow,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO battery_documents
         (id, manufacturer_id, battery_id, document_type, cert_standard, title,
          issuer, issued_date, expires_date, source_url, atlas_certificate_id,
          atlas_citation_id, r2_key, sha256, size_bytes, mime_type, tenant_id,
          created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.manufacturer_id,
      row.battery_id ?? null,
      row.document_type,
      row.cert_standard ?? null,
      row.title ?? null,
      row.issuer ?? null,
      row.issued_date ?? null,
      row.expires_date ?? null,
      row.source_url,
      row.atlas_certificate_id ?? null,
      row.atlas_citation_id ?? null,
      row.r2_key ?? null,
      row.sha256 ?? null,
      row.size_bytes ?? null,
      row.mime_type ?? null,
      row.tenant_id,
      row.created_at,
    );
}

/**
 * List every document attached to one battery, oldest first (`created_at, id`).
 * The raw D1 row maps 1:1 to BatteryDocumentRow (SQL NULL → JS null matches the
 * nullable fields). Empty array when the battery has no documents. Manufacturer-
 * level docs (`battery_id IS NULL`) are intentionally excluded (they match no
 * concrete battery_id).
 */
export async function listDocumentsByBattery(
  db: D1Database,
  batteryId: number,
): Promise<BatteryDocumentRow[]> {
  const res = await db
    .prepare(
      `SELECT id, manufacturer_id, battery_id, document_type, cert_standard, title,
              issuer, issued_date, expires_date, source_url, atlas_certificate_id,
              atlas_citation_id, r2_key, sha256, size_bytes, mime_type, tenant_id,
              created_at
       FROM battery_documents
       WHERE battery_id = ?
       ORDER BY created_at, id`,
    )
    .bind(batteryId)
    .all<BatteryDocumentRow>();
  return res.results ?? [];
}

/**
 * Fetch one document by primary key, or null when it does not exist. The raw D1
 * row maps 1:1 to BatteryDocumentRow.
 */
export async function getDocumentById(
  db: D1Database,
  id: string,
): Promise<BatteryDocumentRow | null> {
  const row = await db
    .prepare(
      `SELECT id, manufacturer_id, battery_id, document_type, cert_standard, title,
              issuer, issued_date, expires_date, source_url, atlas_certificate_id,
              atlas_citation_id, r2_key, sha256, size_bytes, mime_type, tenant_id,
              created_at
       FROM battery_documents
       WHERE id = ?`,
    )
    .bind(id)
    .first<BatteryDocumentRow>();
  return row ?? null;
}
