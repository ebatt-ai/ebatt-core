/**
 * EBATT-889 test support: seeds one catalogue reviewer so the account-deletion
 * `staff` refusal branch (a `catalogue_reviews.reviewer_user_id` hit) can be
 * exercised. The INSERT literal lives in the review module, where
 * review-record-writers.test.ts rule 1 requires every `src` INSERT INTO
 * `catalogue_reviews`; the account-deletion suite imports this helper.
 *
 * Test-only: not a `.test.ts`, so vitest does not collect it.
 */
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";

type SqliteRun = { run(...values: unknown[]): unknown };

/** Inserts one catalogue_reviews row naming `userId` as the reviewer. */
export function seedCatalogueReviewer(sqlite: SqliteDb, userId: string, id = "cr_seed"): void {
  const statement = sqlite.prepare(
    "INSERT INTO catalogue_reviews (id, reviewer_user_id) VALUES (?1, ?2)",
  ) as unknown as SqliteRun;
  statement.run(id, userId);
}
