/**
 * EBATT-711 Sprint 5 (spec §4.6, amendment A5): the lapse builder for writers that must lapse a
 * review themselves (MT_DV_S6's discharge-table writers). It returns three statements for the
 * caller's own `db.batch` and writes nothing itself: the lapse record (only when the row is not
 * unreviewed and the caller's condition holds), the row back to unreviewed pointing at that record
 * (only when statement 1 inserted it), and the product (only once the row is unreviewed, so the
 * 0102 products guard passes). Plain D1 plumbing — no `server-only` (the Sprint 2/3 precedent).
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { AttestedValue, ReviewableTable } from "./types";

/** The caller's own SQL fragment; its placeholders start at `?4` (statement 1 uses ?1 table, ?2 id, ?3 note). */
export interface LapseCondition {
  sql: string;
  binds: readonly AttestedValue[];
}

/**
 * Three statements for the caller's `db.batch`, in the order they must run. `table` is a
 * REVIEWABLE_TABLES literal, so no request string reaches SQL. The lapse record says only that an
 * attested value changed, not which column (A5).
 */
export function buildLapseStatements(
  db: D1Database,
  table: ReviewableTable,
  id: string,
  note: string,
  condition?: LapseCondition,
): D1PreparedStatement[] {
  const tail = condition === undefined ? "" : ` AND (${condition.sql})`;
  const record = db
    .prepare(
      "INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note) " +
        "SELECT ?1, CAST(t.id AS TEXT), 'lapse', t.review_status, 'unreviewed', ?3 " +
        `FROM ${table} t WHERE t.id = ?2 AND t.review_status <> 'unreviewed'${tail}`,
    )
    .bind(table, id, note, ...(condition?.binds ?? []));

  const row = db
    .prepare(
      `UPDATE ${table} SET review_status = 'unreviewed', ` +
        "last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r " +
        "WHERE r.spec_table = ?1 AND r.spec_id = CAST(?2 AS TEXT)) " +
        "WHERE id = ?2 AND review_status <> 'unreviewed' " +
        "AND (SELECT r.action FROM catalogue_reviews r " +
        "WHERE r.spec_table = ?1 AND r.spec_id = CAST(?2 AS TEXT) ORDER BY r.id DESC LIMIT 1) = 'lapse' " +
        "AND last_review_id IS NOT (SELECT MAX(r.id) FROM catalogue_reviews r " +
        "WHERE r.spec_table = ?1 AND r.spec_id = CAST(?2 AS TEXT))",
    )
    .bind(table, id);

  const product = db
    .prepare(
      "UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now') " +
        "WHERE spec_table = ?1 AND spec_id = CAST(?2 AS TEXT) AND review_status IS NOT 'unreviewed' " +
        `AND (SELECT review_status FROM ${table} WHERE id = ?2) = 'unreviewed'`,
    )
    .bind(table, id);

  return [record, row, product];
}
