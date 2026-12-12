/**
 * Seed for the EBATT-333 §8.A technical-schedules runtime-acceptance round-trip.
 *
 * Deterministically seeds the LOCAL D1 (the `DB` binding) with the vendor-side
 * fixture the live round-trip needs, so a real client (the Playwright spec
 * `e2e/ebatt-333-tech-schedules.runtime.spec.ts` or the browser-free probe
 * `scripts/verify-ebatt-333-schedules-runtime.ts`) can drive the full
 * buyer↔vendor flow against a `npm run preview:local` Workers runtime and
 * capture real 2xx/404s — the only disproof of the live-Worker-500 class
 * (drawings-500, #304). NO live cloud credentials are required: the
 * manufacturer session pool is opaque DB-backed tokens, so a valid manufacturer
 * session is forged by direct INSERT.
 *
 * ORDERING REQUIREMENT. This seed CONSUMES the shared runtime-acceptance
 * identity (buyer, session, project) from `scripts/seed-runtime-acceptance-e2e.ts`
 * rather than forging a rival one, so that seed MUST run first:
 *
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npx tsx scripts/seed-ebatt-333-schedules-e2e.ts
 *
 * EBATT-403 wired this script into CI: `.github/workflows/e2e-runtime-acceptance.yml`
 * invokes it from the `ebatt-269-runtime` job, in the step named
 * `§8.A seed the ebatt-333/334 vendor + orphan-RFQ fixtures (EBATT-399)`,
 * ordered AFTER the EBATT-340 shared-seed step exactly as the requirement above
 * demands. That ordering is not yet pinned by a standing guard; EBATT-403
 * Sprint 3 adds `src/__tests__/scripts/ebatt-33x-gate-wiring.test.ts` for that.
 *
 * What it seeds (fixed ids, idempotent — clears its OWN prior rows first):
 *   - a `quote_requests` row owned by the SHARED buyer, project_id = the SHARED
 *     project (the "project-linked RFQ" §8.A requires)
 *   - a SECOND, ORPHAN `quote_requests` row owned by the same buyer with
 *     project_id NULL — the fixture ebatt-334's [§8.A#2] needs to prove a
 *     vendor upload returns 422 code=no_project rather than a 500
 *   - a TARGETED `manufacturers` + `manufacturer_users` (role 'admin', non-viewer)
 *     + forged `manufacturer_sessions` → cookie ebatt_mfr_session=<mfrSessionId>
 *   - `quote_request_manufacturers` rows targeting ONLY that vendor, at BOTH
 *     RFQs (so getManufacturerRfqById(...) is non-null for it)
 *   - a SECOND, NON-TARGETED `manufacturers` + `manufacturer_users` + session
 *     (NO targeting row) for the §8.A#5 negative step (cross-vendor 404)
 *
 * What it deliberately does NOT seed: `users`, `user_sessions`,
 * `project_contexts`. Those rows belong to the shared seed. Re-forging them
 * would collide with it on the shared local D1, and — more importantly — a
 * cleanup that could remove them would destroy the shared fixtures (including
 * the EBATT-345 FLOOR document ebatt-332's gates depend on) on every run.
 *
 * Schema source of truth (verified against these before writing the INSERTs):
 *   migrations/0003 (manufacturers), 0009 (manufacturer_users,
 *   manufacturer_sessions, quote_requests, quote_request_manufacturers),
 *   0028 (quote_requests.project_id — nullable), 0069
 *   (manufacturers.vendor_type NOT NULL DEFAULT 'battery'), 0071
 *   (rfq_schedule_documents — the round-trip's link table, cleaned on re-run),
 *   0072 (quote_requests rebuilt STRICT).
 *   Session validation: manufacturer_sessions gate `is_active=1 AND
 *   expires_at > <unix seconds>` (src/lib/manufacturer-auth/session.ts:104).
 *
 * Usage (OUT-OF-DISPATCH — operator/CI; the preview build must NOT run inside an
 * iwo-dbos agent dispatch, ebatt #333 / iwo-dbos #35):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npx tsx scripts/seed-ebatt-333-schedules-e2e.ts
 *   # paste the exports it prints, then:
 *   npm run preview:local            # (or any Workers runtime on $BASE_URL)
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:schedules
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FIXTURE as RA_FIXTURE } from "./seed-runtime-acceptance-e2e";

/** Local D1 target: the stable `DB` *binding* (wrangler.jsonc d1_databases[].binding),
 *  NOT the drifting database_name. `wrangler d1 execute DB --local` resolves the binding
 *  to the one local sqlite (keyed by database_id) the preview Worker also reads. EBATT-344. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** Far-future expiry in unix seconds for manufacturer_sessions. */
const FAR_FUTURE_UNIX = 4102444800; // 2100-01-01T00:00:00Z

/**
 * Deterministic fixture identifiers.
 *
 * The buyer principal, its session and the owned project are CONSUMED from the
 * shared runtime-acceptance seed — this script no longer forges a rival
 * identity in the 333e namespace. The import is safe: that module runs main()
 * only when process.argv[1] matches its own filename, so importing FIXTURE
 * never shells out to wrangler.
 *
 * What stays 333e-owned: the RFQ and the two vendor principals. Those are the
 * fixtures no other seed provides. The two manufacturer ids are explicit high
 * integers to avoid colliding with real seeded manufacturers (low autoincrement
 * ids); SQLite permits explicit ids into an INTEGER PRIMARY KEY AUTOINCREMENT.
 */
export const FIXTURE = {
  tenantId: RA_FIXTURE.tenantId,

  // --- Consumed from the shared RA seed (NOT inserted by this script) ---
  ownerId: RA_FIXTURE.userId,
  ownerSessionId: RA_FIXTURE.sessionId,
  projectContextId: RA_FIXTURE.projectId,

  // --- Owned by this seed ---
  /** Project-linked, vendor-targeted RFQ — the 333 round-trip subject. */
  rfqId: "333e0000-0000-4000-8000-000000000004",
  /** ORPHAN RFQ: project_id NULL, same buyer, SAME vendor targeting. Targeting
   *  is load-bearing — without it the vendor-match gate 404s before the
   *  no_project path is ever reached. */
  orphanRfqId: "333e0000-0000-4000-8000-000000000009",

  // Targeted vendor (sees + downloads blank, uploads completed).
  targetedManufacturerId: 933301,
  targetedMfrName: "E2E Targeted Vendor 333",
  targetedMfrUserId: "333e0000-0000-4000-8000-000000000005",
  targetedMfrEmail: "e2e-targeted-333@vendor.example",
  targetedMfrSessionId:
    "333e0000-0000-4000-8000-000000000006targetmfrsessioncookie333",
  // Non-targeted vendor (§8.A#5 negative — NOT sent this RFQ).
  nonTargetManufacturerId: 933302,
  nonTargetMfrName: "E2E Non-Targeted Vendor 333",
  nonTargetMfrUserId: "333e0000-0000-4000-8000-000000000007",
  nonTargetMfrEmail: "e2e-nontarget-333@vendor.example",
  nonTargetMfrSessionId:
    "333e0000-0000-4000-8000-000000000008nontargetmfrsessioncookie3",
} as const;

/**
 * Idempotent cleanup of any prior run of THIS seed, under
 * `defer_foreign_keys` so a re-run after a completed round-trip (which writes
 * doc_register / doc_versions / rfq_schedule_documents rows into the seeded
 * project) starts clean.
 *
 * Every scope here is owned by this seed. Nothing it deletes belongs to the
 * shared runtime-acceptance seed — see the comment on the document deletes.
 *
 * Exported for the static SQL-shape guard
 * (src/__tests__/scripts/seed-ebatt-333-schedules-sql.test.ts).
 */
export function buildCleanupSql(f: typeof FIXTURE): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

-- Round-trip artifacts, scoped through the LINK TABLE. NEVER by project_id:
-- the project is now the SHARED fixture project and also holds the EBATT-345
-- FLOOR document (doc_register 339e…0021) that ebatt-332's RA-1/RA-2/RA-4
-- depend on. A project_id-scoped delete here would destroy it.
--
-- These three deletes READ rfq_schedule_documents, so the link rows are removed
-- LAST — inverting the child-first order used by the sibling seed. That is
-- legal only under the PRAGMA above: doc_register is the PARENT of
-- rfq_schedule_documents.doc_id, so the intermediate state is inconsistent and
-- the batch is reconciled at COMMIT.
DELETE FROM doc_versions    WHERE doc_id IN (SELECT doc_id FROM rfq_schedule_documents WHERE quote_request_id IN ('${f.rfqId}', '${f.orphanRfqId}'));
DELETE FROM revision_events WHERE doc_id IN (SELECT doc_id FROM rfq_schedule_documents WHERE quote_request_id IN ('${f.rfqId}', '${f.orphanRfqId}'));
DELETE FROM doc_register    WHERE id     IN (SELECT doc_id FROM rfq_schedule_documents WHERE quote_request_id IN ('${f.rfqId}', '${f.orphanRfqId}'));
DELETE FROM rfq_schedule_documents WHERE quote_request_id IN ('${f.rfqId}', '${f.orphanRfqId}');

-- RFQ targeting + the RFQ itself.
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN ('${f.rfqId}', '${f.orphanRfqId}');
DELETE FROM quote_responses             WHERE quote_request_id IN ('${f.rfqId}', '${f.orphanRfqId}');
DELETE FROM quote_requests              WHERE id IN ('${f.rfqId}', '${f.orphanRfqId}');

-- Vendor principals only (sessions → users → manufacturers). NO users,
-- user_sessions or project_contexts delete: those rows are the shared seed's.
DELETE FROM manufacturer_sessions WHERE id IN ('${f.targetedMfrSessionId}', '${f.nonTargetMfrSessionId}');
DELETE FROM manufacturer_users    WHERE id IN ('${f.targetedMfrUserId}', '${f.nonTargetMfrUserId}');
DELETE FROM manufacturers         WHERE id IN (${f.targetedManufacturerId}, ${f.nonTargetManufacturerId});
`.trim();
}

/**
 * The deterministic seed batch. Runs AFTER buildCleanupSql, so it only inserts.
 * Emitted parent-first (quote_requests → manufacturers → manufacturer_users →
 * manufacturer_sessions → quote_request_manufacturers) so every FK resolves even
 * when enforcement is active (D1 ignores PRAGMA foreign_keys inside its txn).
 *
 * Exported for the static SQL-shape guard
 * (src/__tests__/scripts/seed-ebatt-333-schedules-sql.test.ts).
 */
export function buildSeedSql(f: typeof FIXTURE): string {
  return `
PRAGMA foreign_keys = OFF;

-- NO users / user_sessions / project_contexts INSERT here. The buyer principal,
-- its session and the owned project are forged by
-- scripts/seed-runtime-acceptance-e2e.ts and CONSUMED via RA_FIXTURE. Re-forging
-- them would collide with that seed on the shared local D1.

-- Project-linked RFQ owned by the SHARED buyer, in the SHARED project.
INSERT INTO quote_requests
  (id, user_id, title, source_type, project_id, status)
VALUES
  ('${f.rfqId}', '${f.ownerId}', 'EBATT-333 Runtime E2E RFQ', 'manual',
   '${f.projectContextId}', 'sent');

-- ORPHAN RFQ for ebatt-334 [§8.A#2]: project_id is OMITTED, so it takes its
-- nullable default (migration 0028 adds the column with no NOT NULL).
-- fileVendorDocument INNER JOINs project_contexts on qr.project_id
-- (src/lib/quotes/vendor-documents.ts), finds no row, and its fallback lookup
-- then sees project_id IS NULL -> VendorDocError('no_project') -> the route
-- maps it to HTTP 422 with details.code. That 422-not-500 is what the probe
-- asserts.
--
-- quote_requests is STRICT (migration 0072): created_at/updated_at are INTEGER
-- with DEFAULT (unixepoch()) and are OMITTED here. Never write datetime('now')
-- into this statement — it returns TEXT and fails STRICT.
INSERT INTO quote_requests
  (id, user_id, title, source_type, status)
VALUES
  ('${f.orphanRfqId}', '${f.ownerId}', 'EBATT-334 Runtime E2E Orphan RFQ',
   'manual', 'sent');

-- Two vendors: one targeted at the RFQ, one not (for the §8.A#5 negative).
INSERT INTO manufacturers (id, name) VALUES
  (${f.targetedManufacturerId}, '${f.targetedMfrName}'),
  (${f.nonTargetManufacturerId}, '${f.nonTargetMfrName}');

INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, last_name, role,
   email_verified, account_status)
VALUES
  ('${f.targetedMfrUserId}', ${f.targetedManufacturerId}, '${f.targetedMfrEmail}',
   'Targeted', 'Rep', 'admin', 1, 'active'),
  ('${f.nonTargetMfrUserId}', ${f.nonTargetManufacturerId}, '${f.nonTargetMfrEmail}',
   'NonTargeted', 'Rep', 'admin', 1, 'active');

-- Forged manufacturer sessions (is_active=1, far-future unix expiry).
INSERT INTO manufacturer_sessions
  (id, manufacturer_user_id, expires_at, is_active)
VALUES
  ('${f.targetedMfrSessionId}', '${f.targetedMfrUserId}', ${FAR_FUTURE_UNIX}, 1),
  ('${f.nonTargetMfrSessionId}', '${f.nonTargetMfrUserId}', ${FAR_FUTURE_UNIX}, 1);

-- Target ONLY the first vendor, at BOTH RFQs (getManufacturerRfqById → non-null
-- for it, null for the non-targeted vendor → its §8.A#5 download 404s).
--
-- For the ORPHAN the second tuple is load-bearing: getManufacturerRfqById
-- filters only on (quote_request_id, manufacturer_id) with no status predicate,
-- so this row is the difference between the 404 vendor-match gate and the 422
-- no_project path ebatt-334 [§8.A#2] asserts.
INSERT INTO quote_request_manufacturers
  (quote_request_id, manufacturer_id, status, sent_at)
VALUES
  ('${f.rfqId}', ${f.targetedManufacturerId}, 'sent', unixepoch()),
  ('${f.orphanRfqId}', ${f.targetedManufacturerId}, 'sent', unixepoch());
`.trim();
}

function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-333-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      D1_NAME,
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--file",
      file,
    ],
    { stdio: ["ignore", "inherit", "pipe"] },
  );
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-333 §8.A e2e…`);
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  runD1(buildSeedSql(FIXTURE), "fixture");
  const f = FIXTURE;
  console.log("[seed] done. Export these for the runtime probes:\n");
  // The ebatt-333 / ebatt-334 probes read the EBATT_33*_ namespace. The E2E_ names this
  // script used to print are DELIBERATELY gone: the CI seed step forwards
  // `grep '^export E2E_' … >> "$GITHUB_ENV"`, and three of those names are
  // `test.skip` guards for Playwright specs that are meant to keep
  // self-skipping. The shared runtime-acceptance seed prints the two that are
  // legitimately shared (owner session, project id) with the same values.
  console.log(`export EBATT_333_OWNER_COOKIE='ebatt_session=${f.ownerSessionId}'`);
  console.log(`export EBATT_333_MFR_COOKIE='ebatt_mfr_session=${f.targetedMfrSessionId}'`);
  console.log(
    `export EBATT_333_NONTARGET_MFR_COOKIE='ebatt_mfr_session=${f.nonTargetMfrSessionId}'`,
  );
  console.log(`export EBATT_333_RFQ_ID=${f.rfqId}`);
  console.log(`export EBATT_333_PROJECT_ID=${f.projectContextId}`);
  console.log(`export EBATT_334_OWNER_COOKIE='ebatt_session=${f.ownerSessionId}'`);
  console.log(`export EBATT_334_MFR_COOKIE='ebatt_mfr_session=${f.targetedMfrSessionId}'`);
  console.log(`export EBATT_334_RFQ_ID=${f.rfqId}`);
  console.log(`export EBATT_334_PROJECT_ID=${f.projectContextId}`);
  console.log(`export EBATT_334_ORPHAN_RFQ_ID=${f.orphanRfqId}`);
}

// Run the seed only when invoked directly (tsx), NOT if a module imports FIXTURE
// — importing must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-333-schedules-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
