/**
 * Seed for the Design Studio §8.A runtime-acceptance e2e
 * (EBATT-294 Sprint 4 auto-update + EBATT-296 Sprint 5 candidate-cards).
 *
 * Deterministically seeds the LOCAL D1 (the `DB` binding) with the minimal
 * fixture the Design Studio runtime specs and the browser-free probes need:
 * `/design-studio` itself is not auth-gated, so auth is required only for
 * `POST /api/v1/spatial/optimize` (route.ts:32-38) and the owner-scoped
 * `GET`/`PATCH /api/v1/projects/[id]`. NO live cloud credentials are required:
 * sessions are opaque DB-backed tokens (`src/lib/auth/session.ts`), so we forge
 * a valid user session by direct INSERT.
 *
 * What it seeds (fixed UUIDs, idempotent — clears the prior run first):
 *   - tenant 'ebatt' (INSERT OR IGNORE; column list copied verbatim from the
 *     CI-proven scripts/seed-expert-reply-e2e.ts)
 *   - one user (role 'user' — the optimize route needs no elevated role).
 *     Upserted, not deleted (EBATT-BUGFIX-2436): no consumer mutates this row,
 *     and deleting it would drag in the 21-table user FK closure.
 *   - a user_sessions row (id=<known sessionId>, far-future expiry, active)
 *   - EBATT-296: one project_contexts row (id=FIXTURE.projectId, owner =
 *     FIXTURE.userId) so `/design-studio?projectId=<id>` hydrates a real
 *     project and the owner-scoped projects route resolves it. INSERT mirrors
 *     createProjectContext's no-location column list (queries.ts:48); the only
 *     NOT-NULL-without-default columns are id/user_id/name (migration 0027).
 *     selected_candidate_index is omitted → NULL default (correct "never
 *     chosen" baseline; the K3 probe / K4 UI leg set it themselves).
 *
 *   - EBATT-684 (amendment A2): two escalated project_contexts rows
 *     (ESCALATED_PROJECT_IDS, owner = FIXTURE.userId) holding a persisted DC
 *     escalation — dc_system_result_json plus both origin columns, and a NULL
 *     studio_selection_json — so the studio enters DC mode from the project.
 *
 * UUID namespace is 294e0000-… (user/session) and 296e0000-… (the project
 * row) so the fixtures NEVER collide with the EBATT-269 fixtures (269e0000-…)
 * in the shared local D1.
 *
 * Deliberately ABSENT (verified unnecessary for these specs):
 *   - users.name drift compensation — getSession's SELECT does not read
 *     users.name (session.ts:66-110)
 *   - doc_register / credits rows — the optimize route only needs auth and the
 *     projects route only needs the owner-scoped project_contexts row above.
 *
 * Usage (tester / CI):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Type-only (erased): the seeded snapshot and the runtime spec share these payloads.
import type { DcRecommendApiResult } from "../src/lib/dc-systems/configurator-form";
import type { DcEscalatedSnapshot } from "../src/lib/dc-systems/escalation";
import type { DcRecommendedSystemPayload } from "../src/lib/dc-systems/types";

/** Local D1 target: the stable `DB` *binding* (wrangler.jsonc d1_databases[].binding),
 *  NOT the drifting database_name. `wrangler d1 execute DB --local` resolves the binding
 *  to the one local sqlite (keyed by database_id) the preview Worker also reads. EBATT-344. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/**
 * Deterministic fixture identifiers. Shared with the runtime spec
 * (`e2e/design-studio/auto-update.runtime.spec.ts`) and the probe
 * (`scripts/verify-design-studio-runtime.ts`), which import FIXTURE from
 * here — zero identifier drift.
 */
export const FIXTURE = {
  tenantId: "ebatt",
  userId: "294e0000-0000-4000-8000-000000000001",
  /** Opaque session token — value of the ebatt_session cookie. */
  sessionId:
    "294e0000-0000-4000-8000-000000000002e2e294designstudioruntimecookie",
  userEmail: "e2e-design-studio@ebatt.ai",
  /** EBATT-296: a real project_contexts row so /design-studio?projectId=<id>
   *  hydrates and the owner-scoped projects route resolves it. Namespace
   *  296e0000-… — distinct from the 294e0000 user/session above and the
   *  EBATT-269 269e0000 fixtures (no collision in the shared local D1). */
  projectId: "296e0000-0000-4000-8000-000000000001",
} as const;

/** EBATT-684 (A2): the two escalated projects, same 296e0000-… namespace. */
export const ESCALATED_PROJECT_IDS = {
  rec12956: "296e0000-0000-4000-8000-000000000002",
  rec10775: "296e0000-0000-4000-8000-000000000003",
} as const;

/** Row-12956 payload (migration 0064): charger 2100/1800/600 H/W/D, battery
 *  enclosure 2100/1200/600; dataVintage "2019-2020" — ASCII hyphen. Published
 *  at systemVersion 1 (the escalation POST carries it as `version`). */
export const REC_12956: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198,
    batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800,
    chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200,
    batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44",
    chargerInputSupply: 3, chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 40,
    vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037,
    totalPrice: 38500, currencyType: "AUD",
  },
  systemVersion: 1,
  surplusChargingCapacity: 0.12, surplusBatteryCapacity: 0.08,
  typicalHeatLoadW: 1234, footprintSqMm: 1_800_000,
  genericSystemId: "GEN-108V-750AH", landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1.05, estimatedLandedCost: 40425,
  landedCostCurrency: "AUD", reviewStatus: "unreviewed",
  dataVintage: "2019-2020", priceIndicative: true,
};

/** Row-10775-shaped payload (real extreme dims): battery enclosure
 *  18,400 W × 800 D mm → conservative slot 18.40 × 0.80 m. */
export const REC_10775: DcRecommendedSystemPayload = {
  ...REC_12956,
  system: { ...REC_12956.system, id: 10775, batteryEnclosureWidthMm: 18400, batteryEnclosureDepthMm: 800 },
};

/** The DCSC requirement both the snapshots and the wizard stub carry. */
export const REQUIREMENT: DcRecommendApiResult["requirement"] = {
  batteryAgingFactor: 1.25, capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.37, totalLoadWatts: 5000,
  totalEnergyDemandWh: 25000, designEnergyDemandWh: 30250,
  optimumBatteryCapacityAh: 700, continuousLoadCurrentA: 104.2,
  optimumChargerContinuousRatingA: 116.4,
};

const ESCALATED_AT = "2026-11-10T00:00:00.000Z";

/** The persisted escalation snapshot (DcEscalatedSnapshot) for one pick. */
function escalatedSnapshot(rec: DcRecommendedSystemPayload): DcEscalatedSnapshot {
  return {
    requirement: REQUIREMENT, cheapest: rec, smallest: null, candidateCount: 1,
    input: null, savedAt: ESCALATED_AT, choice: "cheapest", escalatedAt: ESCALATED_AT,
  };
}

/** A SQL string literal — `wrangler d1 execute --file` has no bind parameters. */
const sqlLit = (value: unknown): string => `'${JSON.stringify(value).replace(/'/g, "''")}'`;

/** One escalated project_contexts row (origin version 1, studio_selection_json NULL). */
function escalatedRowSql(f: typeof FIXTURE, id: string, rec: DcRecommendedSystemPayload): string {
  return `INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code,
   dc_system_result_json, dc_origin_standard_system_id, dc_origin_standard_system_version,
   created_at, updated_at)
VALUES
  ('${id}', '${f.tenantId}', '${f.userId}', 'E2E Tier Escalation ${rec.system.id}',
   'battery', NULL, 'E2E-684-${rec.system.id}', ${sqlLit(escalatedSnapshot(rec))},
   ${rec.system.id}, 1, datetime('now'), datetime('now'));`;
}

/**
 * FK-complete reset of the FIXTURE project subtree (EBATT-BUGFIX-2436, ebatt#2436).
 * Other legs attach doc_register/doc_versions/revision_events (and, latently, RFQ,
 * AI-thread, RFI, transmittal and package rows) to these project ids; a bare
 * `DELETE FROM project_contexts` therefore fails SQLITE_CONSTRAINT_FOREIGNKEY when the
 * seed is re-run later in a shard. Delete the dependent rows first, child-first.
 * `PRAGMA defer_foreign_keys = TRUE` makes the batch safe against the two FK cycles
 * (quote_requests.accepted_response_id <-> quote_responses; quote_lines.sourced_from_line_id):
 * `wrangler d1 execute --local --file` runs the file as one transaction, so the check
 * happens at COMMIT, when both sides are gone.
 * NOT deleted: project_document_uploads (project_id is ON DELETE SET NULL) and its
 * CASCADE child doc_extractions — neither can block the parent delete.
 * The users row is upserted by buildSeedSql, not deleted, so user-scoped rows created
 * by other legs cannot block this seed.
 * Exported for `src/__tests__/scripts/seed-ra-cleanup-fk.test.ts` (EBATT-BUGFIX-2436).
 */
export function buildCleanupSql(f: typeof FIXTURE): string {
  const projectIds = [f.projectId, ESCALATED_PROJECT_IDS.rec12956, ESCALATED_PROJECT_IDS.rec10775]
    .map((id) => `'${id}'`)
    .join(", ");
  const projectDocs = `SELECT id FROM doc_register WHERE project_id IN (${projectIds})`;
  const projectVersions = `SELECT id FROM doc_versions WHERE doc_id IN (${projectDocs})`;
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM ai_message_feedback WHERE thread_id IN (SELECT id FROM ai_threads WHERE project_context_id IN (${projectIds}));
DELETE FROM ai_messages WHERE thread_id IN (SELECT id FROM ai_threads WHERE project_context_id IN (${projectIds}));
DELETE FROM ai_thread_checkpoints WHERE thread_id IN (SELECT id FROM ai_threads WHERE project_context_id IN (${projectIds}));
DELETE FROM ai_threads WHERE project_context_id IN (${projectIds});
DELETE FROM rfi_links WHERE rfi_id IN (SELECT id FROM rfis WHERE project_id IN (${projectIds})) OR version_id IN (${projectVersions});
DELETE FROM rfi_responses WHERE rfi_id IN (SELECT id FROM rfis WHERE project_id IN (${projectIds}));
DELETE FROM rfis WHERE project_id IN (${projectIds});
DELETE FROM transmittal_acks WHERE recipient_id IN (SELECT id FROM transmittal_recipients WHERE transmittal_id IN (SELECT id FROM transmittals WHERE project_id IN (${projectIds})));
DELETE FROM transmittal_recipients WHERE transmittal_id IN (SELECT id FROM transmittals WHERE project_id IN (${projectIds}));
DELETE FROM transmittal_items WHERE transmittal_id IN (SELECT id FROM transmittals WHERE project_id IN (${projectIds})) OR version_id IN (${projectVersions});
DELETE FROM transmittals WHERE project_id IN (${projectIds});
DELETE FROM message_attachments WHERE version_id IN (${projectVersions});
DELETE FROM revision_events WHERE project_id IN (${projectIds}) OR doc_id IN (${projectDocs}) OR version_id IN (${projectVersions});
DELETE FROM rfq_schedule_documents WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds})) OR doc_id IN (${projectDocs});
DELETE FROM design_package_items WHERE doc_id IN (${projectDocs}) OR package_id IN (SELECT id FROM design_packages WHERE purchase_id IN (SELECT id FROM package_purchases WHERE project_id IN (${projectIds})));
DELETE FROM project_knowledge WHERE source_doc_id IN (${projectDocs});
DELETE FROM expert_requests WHERE project_context_id IN (${projectIds});
DELETE FROM engineering_charge_events WHERE charge_id IN (SELECT id FROM engineering_charges WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds})));
DELETE FROM engineering_charges WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds}));
DELETE FROM quote_lines WHERE quote_id IN (SELECT id FROM quotes WHERE project_id IN (${projectIds}) OR rfq_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds})));
DELETE FROM quote_responses WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds}));
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds}));
DELETE FROM rfq_invitations WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds}));
DELETE FROM quotes WHERE project_id IN (${projectIds}) OR rfq_id IN (SELECT id FROM quote_requests WHERE project_id IN (${projectIds}));
DELETE FROM quote_requests WHERE project_id IN (${projectIds});
DELETE FROM doc_versions WHERE doc_id IN (${projectDocs});
DELETE FROM doc_register WHERE project_id IN (${projectIds});
DELETE FROM design_packages WHERE purchase_id IN (SELECT id FROM package_purchases WHERE project_id IN (${projectIds}));
DELETE FROM package_purchases WHERE project_id IN (${projectIds});
DELETE FROM hybrid_simulations WHERE project_context_id IN (${projectIds});
DELETE FROM project_contexts WHERE id IN (${projectIds});
DELETE FROM user_sessions WHERE id = '${f.sessionId}';
`.trim();
}

/** The deterministic seed batch. Runs AFTER cleanup, so it only inserts.
 *  INSERTs are parent-first (tenants → users → user_sessions).
 *  Exported for `src/__tests__/scripts/seed-ra-cleanup-fk.test.ts` (EBATT-BUGFIX-2436). */
export function buildSeedSql(f: typeof FIXTURE): string {
  return `
-- Tenant (FK target of users.tenant_id / user_sessions.tenant_id). Column
-- list copied verbatim from seed-expert-reply-e2e.ts (CI-proven).
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${f.tenantId}', 'ebatt', 'ebatt.ai', 'eBatt.ai',
   'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai',
   'ebatt_', 'ebatt', 1);

-- The session subject. Plain 'user' role — the optimize route has no role gate.
-- Upserted, not delete+insert: the row is a stable identity no consumer mutates.
INSERT OR IGNORE INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.userId}', '${f.userEmail}', 1, 'ebatt.ai', 'business',
   'Desi', 'Studio', 'active', '${f.tenantId}', 'user');

-- Forged session (opaque DB row; far-future expiry, active).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.sessionId}', '${f.userId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- EBATT-296: the owner-scoped project so /design-studio?projectId=<id> hydrates
-- and GET/PATCH /api/v1/projects/[id] (WHERE id=? AND user_id=?) resolve it.
-- Column list mirrors createProjectContext's no-location INSERT (queries.ts:48);
-- selected_candidate_index is omitted → NULL default (the "never chosen"
-- baseline the K3 probe / K4 UI leg then set). owner = FIXTURE.userId is the
-- load-bearing pin — any other value 401/404s every probe assertion.
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code,
   created_at, updated_at)
VALUES
  ('${f.projectId}', '${f.tenantId}', '${f.userId}', 'E2E Candidate Cards',
   'battery', NULL, 'E2E-296', datetime('now'), datetime('now'));

-- EBATT-684 (A2): two projects holding a persisted DC escalation.
${escalatedRowSql(f, ESCALATED_PROJECT_IDS.rec12956, REC_12956)}
${escalatedRowSql(f, ESCALATED_PROJECT_IDS.rec10775, REC_10775)}
`.trim();
}

function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-294-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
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
  } catch (err: unknown) {
    const stderr =
      err && typeof err === "object" && "stderr" in err
        ? String((err as { stderr: unknown }).stderr ?? "")
        : "";
    process.stderr.write(stderr);
    throw err;
  }
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-294 §8.A e2e…`);
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  runD1(buildSeedSql(FIXTURE), "fixture");
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   userId    = ${FIXTURE.userId} (role=user)`);
  console.log(`[seed]   sessionId = ${FIXTURE.sessionId}`);
  console.log(`[seed]   projectId = ${FIXTURE.projectId} (owner=userId)`);
  console.log(`[seed]   escalated = ${ESCALATED_PROJECT_IDS.rec12956} (12956 v1), ${ESCALATED_PROJECT_IDS.rec10775} (10775 v1)`);
  console.log(
    `[seed] open /design-studio?projectId=${FIXTURE.projectId} with cookie ` +
      `ebatt_session=${FIXTURE.sessionId} to drive the candidate-cards flow.`,
  );
}

// Run the seed only when invoked directly (tsx), NOT when the spec or the
// probe imports FIXTURE — importing must never shell out to wrangler.
if (process.argv[1] && /seed-design-studio-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
