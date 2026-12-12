/**
 * The statements one vendor approval runs, in order (EBATT-662, owner decision D3).
 * Kept out of registration-queries.ts so both functions stay under the project's
 * 50-line function and 300-line file gates.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";

/**
 * Profile flip → portal-user activation → vendor-organisation insert →
 * manufacturers.org_id link. `movedNow` makes statements 2-4 true only for the
 * row statement 1 has just moved pending → active, so they run only when the
 * profile update changed a row (all inside the caller's one transaction).
 */
export function approvalBatchStatements(
  db: D1Database,
  manufacturerId: number,
  now: number,
): D1PreparedStatement[] {
  const movedNow = `EXISTS (SELECT 1 FROM manufacturer_profiles p
          WHERE p.manufacturer_id = ?2
            AND p.profile_status = 'active'
            AND p.updated_at = ?1)`;

  return [
    db
      .prepare(
        `UPDATE manufacturer_profiles
         SET profile_status = 'active', updated_at = ?1
         WHERE manufacturer_id = ?2 AND profile_status = 'pending'`,
      )
      .bind(now, manufacturerId),
    db
      .prepare(
        `UPDATE manufacturer_users
         SET account_status = 'active', updated_at = ?1
         WHERE manufacturer_id = ?2 AND ${movedNow}`,
      )
      .bind(now, manufacturerId),
    db
      .prepare(
        `INSERT OR IGNORE INTO organisations (id, slug, kind, name, country)
         SELECT 'org_m_' || m.id, 'm-' || m.id, 'business', m.name, m.country
           FROM manufacturers m
          WHERE m.id = ?2 AND ${movedNow}`,
      )
      .bind(now, manufacturerId),
    db
      .prepare(
        `UPDATE manufacturers
         SET org_id = 'org_m_' || id
         WHERE id = ?2 AND org_id IS NULL AND ${movedNow}`,
      )
      .bind(now, manufacturerId),
  ];
}
