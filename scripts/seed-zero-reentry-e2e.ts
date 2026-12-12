/**
 * Seed for the zero re-entry acceptance specs (e2e/zero-reentry/).
 *
 * Forges one signed-in user (DB-backed session, same mechanism as
 * seed-runtime-acceptance-e2e.ts), grants 10 purchased credits, and creates
 * three owned projects:
 *   - emptyProjectId  — a brand-new project (J1: spec PDF not yet uploaded)
 *   - reqsProjectId   — requirements already confirmed, values taken from the
 *                       canonical sample spec (docs/dc-system-sample-spec/…108vdc…)
 *                       so every downstream module has something to pre-fill (J2, J5, J9)
 *   - otherProjectId  — a second project with different values (J8 isolation)
 *
 * Local D1 only (`--local`); idempotent (clears its own rows first).
 * Usage: eval "$(npx tsx scripts/seed-zero-reentry-e2e.ts | grep '^export ')"
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ZR_FIXTURE = {
  tenantId: "ebatt",
  userId: "20e00000-0000-4000-8000-000000000001",
  sessionId: "20e00000-0000-4000-8000-000000000002zeroreentrysession",
  userEmail: "e2e-zero-reentry@ebatt.ai",
  emptyProjectId: "20e00000-0000-4000-8000-000000000010",
  reqsProjectId: "20e00000-0000-4000-8000-000000000011",
  otherProjectId: "20e00000-0000-4000-8000-000000000012",
  credits: 10,
} as const;

/** Requirements confirmed from the 108 VDC sample spec (§3, §6, Appendix A). */
export const SAMPLE_SPEC_REQUIREMENTS = {
  application: "substation",
  systemVoltageV: 108,
  backupTimeMinutes: 480,
  temperatureRangeC: { min: 15, max: 30 },
  chemistryPreference: "VRLA",
  redundancy: "2N",
  standards: ["IEEE-485"],
  loadProfile: {
    presetId: null,
    steps: [
      { durationMinutes: 1, loadKw: 7.9, label: "Standing + breaker trip" },
      { durationMinutes: 478, loadKw: 2.5, label: "Standing load" },
      { durationMinutes: 1, loadKw: 13.3, label: "Standing + breaker close" },
    ],
  },
} as const;

function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function projectInsert(id: string, name: string, code: string, withReqs: boolean, voltage = 108): string {
  const r = SAMPLE_SPEC_REQUIREMENTS;
  const reqCols = withReqs
    ? `, application, system_voltage_v, backup_time_minutes, temperature_range_json,
         chemistry_preference, redundancy, standards_json, load_profile_json`
    : "";
  const reqVals = withReqs
    ? `, ${q(r.application)}, ${voltage}, ${r.backupTimeMinutes}, ${q(JSON.stringify(r.temperatureRangeC))},
         ${q(r.chemistryPreference)}, ${q(r.redundancy)}, ${q(JSON.stringify(r.standards))},
         ${q(JSON.stringify(r.loadProfile))}`
    : "";
  return `INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code${reqCols})
VALUES (${q(id)}, ${q(ZR_FIXTURE.tenantId)}, ${q(ZR_FIXTURE.userId)}, ${q(name)}, 'battery', ${q(code)}${reqVals});`;
}

export function buildSql(): string {
  const f = ZR_FIXTURE;
  const ids = [f.emptyProjectId, f.reqsProjectId, f.otherProjectId].map(q).join(", ");
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${ids}));
DELETE FROM revision_events WHERE project_id IN (${ids});
DELETE FROM doc_register WHERE project_id IN (${ids});
DELETE FROM ai_message_feedback WHERE user_id = ${q(f.userId)};
DELETE FROM ai_thread_checkpoints WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id = ${q(f.userId)});
DELETE FROM ai_messages WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id = ${q(f.userId)});
DELETE FROM ai_threads WHERE user_id = ${q(f.userId)};
DELETE FROM doc_extractions WHERE upload_id IN (SELECT id FROM project_document_uploads WHERE user_id = ${q(f.userId)});
DELETE FROM project_document_uploads WHERE user_id = ${q(f.userId)};
DELETE FROM project_contexts WHERE id IN (${ids});
DELETE FROM credits WHERE user_id = ${q(f.userId)};
DELETE FROM user_sessions WHERE user_id = ${q(f.userId)};
DELETE FROM users WHERE id = ${q(f.userId)};
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES ('ebatt', 'ebatt', 'ebatt.ai', 'eBatt.ai', 'noreply@ebatt.ai', 'support@ebatt.ai',
        'https://ebatt.ai', 'ebatt.ai', 'ebatt_', 'ebatt', 1);
INSERT INTO users (id, email, email_verified, email_domain, domain_type,
                   first_name, last_name, account_status, tenant_id, role)
VALUES (${q(f.userId)}, ${q(f.userEmail)}, 1, 'ebatt.ai', 'business', 'Zero', 'Reentry', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${q(f.sessionId)}, ${q(f.userId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1);
INSERT INTO credits (user_id, credit_type, credits_granted, credits_used, credits_remaining, expires)
VALUES (${q(f.userId)}, 'purchased', ${f.credits}, 0, ${f.credits}, FALSE);
${projectInsert(f.emptyProjectId, "ZR Evaluator — new project", "ZR-NEW", false)}
${projectInsert(f.reqsProjectId, "ZR Remote Substation 108 VDC", "ZR-108", true)}
${projectInsert(f.otherProjectId, "ZR Other Site 48 VDC", "ZR-048", true, 48)}
`.trim();
}

function main(): void {
  const dir = mkdtempSync(join(tmpdir(), "zr-seed-"));
  const file = join(dir, "seed.sql");
  writeFileSync(file, buildSql());
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--file", file],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  const f = ZR_FIXTURE;
  console.log(`export E2E_ZR_SESSION=${f.sessionId}`);
  console.log(`export E2E_ZR_EMPTY_PROJECT=${f.emptyProjectId}`);
  console.log(`export E2E_ZR_REQS_PROJECT=${f.reqsProjectId}`);
  console.log(`export E2E_ZR_OTHER_PROJECT=${f.otherProjectId}`);
}

if (process.argv[1] && process.argv[1].endsWith("seed-zero-reentry-e2e.ts")) {
  main();
}
