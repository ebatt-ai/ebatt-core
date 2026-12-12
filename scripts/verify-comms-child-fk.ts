/**
 * EBATT-795 §8.A runtime acceptance — browser-free, D1 only.
 *
 * Proves on the migrated local D1 file (the same SQLite file the preview's workerd serves) what
 * vitest can only prove as SQL text: that migration 0110 is recorded as applied, that the five
 * comms child tables carry their eight declared foreign keys and six indexes, and that the engine
 * REFUSES an orphan rfi_links / transmittal_acks row.
 *
 * Honest split (spec §8.A). On a database migrated from scratch, 0020/0021 already create the eight
 * keys, so RA-795b–RA-795d would pass even without this spec's migration. The production-shaped
 * rebuild is proven by the migration test's T2–T9 and, finally, by the operator's
 * `PRAGMA foreign_key_list` read after the apply. Here RA-795a makes "the file applied" falsifiable;
 * RA-795e/RA-795f make enforcement falsifiable on the runtime. No leg claims to prove the rebuild of
 * a table that never lost its keys.
 *
 * Prerequisites (the CI job's existing migrate step is the whole of it):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc   # includes 0110
 *   npm run verify -- comms-child-fk
 *
 * Ignore the preview address: there is no preview, session or model call. The probe writes exactly
 * two fixed ids and deletes both in a finally, whether or not their inserts threw.
 */

import { createProbe, errorText } from "./lib/probe-kit";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

export {};

const LINK_ID = "ebatt795-0000-4000-8000-000000000001";
const ACK_ID = "ebatt795-0000-4000-8000-000000000002";
const MISSING_RFI = "ebatt795-missing-rfi";
const MISSING_RECIPIENT = "ebatt795-missing-recipient";
/** Used only when the migrated database has no doc_versions row to name as a valid parent. */
const MISSING_VERSION = "ebatt795-missing-version";

const EXPECTED_KEYS: Record<string, string[]> = {
  rfi_links: ["rfi_id->rfis(id)", "version_id->doc_versions(id)"],
  rfi_responses: ["message_id->messages(id)", "rfi_id->rfis(id)"],
  transmittal_items: ["transmittal_id->transmittals(id)", "version_id->doc_versions(id)"],
  transmittal_recipients: ["transmittal_id->transmittals(id)"],
  transmittal_acks: ["recipient_id->transmittal_recipients(id)"],
};

const INDEXES = [
  "idx_rfi_links_rfi",
  "idx_rfi_responses_rfi",
  "idx_rfi_responses_message",
  "idx_transmittal_items_transmittal",
  "idx_transmittal_recipients_transmittal",
  "idx_transmittal_acks_recipient",
];

const probe = createProbe("verify-comms-child-fk");

/** Records one leg; `null` passes, a string is the reason it failed (a throw becomes a FAIL too). */
function leg(id: string, fn: () => string | null): void {
  let verdict: string | null;
  try {
    verdict = fn();
  } catch (err) {
    verdict = `threw: ${errorText(err)}`;
  }
  if (verdict === null) probe.pass(id);
  else probe.fail(id, verdict);
}

/** The FK list of one table as the same sorted `from->table(to)` strings the migration test uses. */
function fkTargets(table: string): string[] {
  return runSqlite(`PRAGMA foreign_key_list(${table})`)
    .map((row) => `${String(row.from)}->${String(row.table)}(${String(row.to)})`)
    .sort();
}

/** Runs `text` expecting the engine to refuse it; returns the verdict (null = refused as expected). */
function insertExpectingForeignKeyFailure(text: string): string | null {
  try {
    runSqlite(text);
  } catch (err) {
    const message = errorText(err);
    return /FOREIGN KEY constraint failed/.test(message) ? null : `unexpected error: ${message}`;
  }
  return "the orphan insert was admitted";
}

function runKeyAndIndexLegs(): void {
  leg("795a", () => {
    const bookkeeping = runSqlite(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='d1_migrations'",
    );
    if (bookkeeping.length === 0) {
      return "no d1_migrations table — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
    }
    const applied = runSqlite(
      "SELECT name FROM d1_migrations WHERE name LIKE '%comms-child-tables%'",
    );
    return applied.length === 1
      ? null
      : `expected exactly 1 applied migration matching %comms-child-tables%, got ${JSON.stringify(applied)}`;
  });

  leg("795b", () => {
    let total = 0;
    for (const [table, expected] of Object.entries(EXPECTED_KEYS)) {
      const got = fkTargets(table);
      total += got.length;
      if (JSON.stringify(got) !== JSON.stringify(expected)) {
        return `${table}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`;
      }
    }
    return total === 8 ? null : `expected 8 keys in total, got ${total}`;
  });

  leg("795c", () => {
    const placeholders = INDEXES.map(sqlLit).join(",");
    const found = runSqlite(
      `SELECT name FROM sqlite_master WHERE type='index' AND name IN (${placeholders})`,
    )
      .map((row) => String(row.name))
      .sort();
    const expected = [...INDEXES].sort();
    return JSON.stringify(found) === JSON.stringify(expected)
      ? null
      : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(found)}`;
  });

  leg("795d", () => {
    const violations = runSqlite("PRAGMA foreign_key_check");
    return violations.length === 0
      ? null
      : `foreign_key_check returned ${violations.length} row(s): ${JSON.stringify(violations).slice(0, 300)}`;
  });
}

function runEnforcementLegs(): void {
  let linkVerdict: string | null = null;
  let ackVerdict: string | null = null;
  try {
    // The pragma is its own single-statement call: inside a multi-statement runSqlite blob it
    // would be a no-op (execSqlOn wraps the blob in BEGIN IMMEDIATE). The read-back is the leg.
    runSqlite("PRAGMA foreign_keys = ON");
    const [mode] = runSqlite("PRAGMA foreign_keys");
    const enforcement = Number(mode?.foreign_keys);
    if (enforcement !== 1) {
      linkVerdict = `PRAGMA foreign_keys reads ${String(mode?.foreign_keys)}, not 1 — enforcement is off`;
      ackVerdict = linkVerdict;
    } else {
      const [version] = runSqlite("SELECT id FROM doc_versions LIMIT 1");
      const versionId = version ? String(version.id) : MISSING_VERSION;
      linkVerdict = insertExpectingForeignKeyFailure(
        `INSERT INTO rfi_links (id, rfi_id, version_id, link_type) VALUES (${sqlLit(LINK_ID)}, ${sqlLit(MISSING_RFI)}, ${sqlLit(versionId)}, 'REFERENCE')`,
      );
      ackVerdict = insertExpectingForeignKeyFailure(
        `INSERT INTO transmittal_acks (id, recipient_id) VALUES (${sqlLit(ACK_ID)}, ${sqlLit(MISSING_RECIPIENT)})`,
      );
    }
  } catch (err) {
    linkVerdict ??= `threw: ${errorText(err)}`;
    ackVerdict ??= `threw: ${errorText(err)}`;
  } finally {
    try {
      runSqlite(
        `DELETE FROM transmittal_acks WHERE id = ${sqlLit(ACK_ID)}; DELETE FROM rfi_links WHERE id = ${sqlLit(LINK_ID)};`,
      );
    } catch (err) {
      console.error(`EBATT-795 cleanup: ${errorText(err)}`);
    }
  }

  if (linkVerdict === null) {
    const left = runSqlite(`SELECT id FROM rfi_links WHERE id = ${sqlLit(LINK_ID)}`);
    if (left.length > 0) linkVerdict = `probe row ${LINK_ID} still exists after cleanup`;
  }
  if (ackVerdict === null) {
    const left = runSqlite(`SELECT id FROM transmittal_acks WHERE id = ${sqlLit(ACK_ID)}`);
    if (left.length > 0) ackVerdict = `probe row ${ACK_ID} still exists after cleanup`;
  }

  if (linkVerdict === null) probe.pass("795e");
  else probe.fail("795e", linkVerdict);
  if (ackVerdict === null) probe.pass("795f");
  else probe.fail("795f", ackVerdict);
}

runKeyAndIndexLegs();
runEnforcementLegs();
probe.finish();
