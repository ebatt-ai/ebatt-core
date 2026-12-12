/**
 * Seed for the EBATT-269 §8.A runtime-acceptance e2e (Sprint 4).
 *
 * Deterministically seeds the LOCAL D1 (the `DB` binding) with the minimal
 * fixture the live expert-reply flow needs, so a real browser can drive
 * `POST /api/v1/expert-queue/[id]/reply` against the Workers runtime and
 * capture a real 200 — the only disproof of the carried R1 live-Worker 500
 * (drawings-500 class). NO live cloud credentials are required: sessions are
 * opaque DB-backed tokens (`src/lib/auth/session.ts:12-58`), so we forge a
 * valid expert session by direct INSERT.
 *
 * What it seeds (fixed UUIDs, idempotent — clears the prior run first):
 *   - tenant 'ebatt' (INSERT OR IGNORE; FK target of expert_requests)
 *   - a requester user (role 'user', real email)
 *   - an expert user (role 'expert') — the session subject
 *   - a project_contexts row (id, user_id, name, tenant_id, project_code, stage)
 *   - a placeholder doc_register (current_rev=0, current_status='S0',
 *     doc_type='EXPERT_ADVICE', user_id = the REQUESTER) — must match or
 *     saveGeneratedDocument's pro-upgrade gate throws (save.ts:151
 *     parent.user_id === userId; route.ts:278-287)
 *   - an expert_requests row status='in-progress', expert_user_id=<expert>,
 *     doc_register_id=<placeholder>, claimed_at set, non-trivial question_body
 *   - a user_sessions row (id=<known sessionId>, user_id=<expert>,
 *     tenant_id='ebatt', is_active=1, expires_at far future)
 *
 * Schema source of truth (read before writing this seed):
 *   migrations/0001 (users, user_sessions), 0004 (tenants, user_sessions.tenant_id),
 *   0019 + 0029 (doc_register, created_by→user_id, tenant_id),
 *   0027 + 0030 (project_contexts + project_code/tenant_id),
 *   0038 (expert_requests),
 *   0068 (doc_register doc_type vocabulary moved to the app layer — the
 *     migration this seed's normalization batch must converge to; omitting it
 *     from this list is what let EBATT-353's drift persist).
 *   Effective `users` schema is 0038a's rebuild.
 *
 * Drift note 1 (REMOVED, EBATT-495 Sprint 2): this seed used to run an
 * `ALTER TABLE users ADD COLUMN` for a `name` column against the preview D1,
 * because `route.ts:235` SELECTed `users.name` while no migration in
 * `migrations/` defines it. The note that justified it asserted the live prod
 * D1 carried the column out-of-band; that claim was stale. The shepherding
 * operator ran `pragma_table_info('users')` against production `ebatt-users-v6`
 * on 2026-09-21 and recorded 19 columns with no `name` (SPEC §2.3 — cited here
 * as the operator's result, not re-probed by this repo). So the compensation
 * was not papering over prod drift at all: it was handing the one gate designed
 * to catch this defect (§8.A runtime acceptance) a database shape neither
 * production nor a fresh checkout has, which is why a permanent HTTP 500 on two
 * routes survived for months. EBATT-495 Sprint 1 stopped both routes reading
 * the column (`src/lib/auth/display-name.ts` derives the display name from
 * `first_name`/`last_name`/`email`); Sprint 2 removed the `ALTER`. The preview
 * D1 now has exactly the shape `migrations/` produces. Guarded by
 * `src/__tests__/scripts/seed-doc-register-shape.test.ts`.
 *
 * Drift note 2 (normalized below, EBATT-353): this seed rebuilds doc_register
 * to the post-0068 shape before the fixture INSERT.
 *
 * History — the rebuild originally ADDED a hard-coded doc_type vocabulary
 * constraint, because 0030 rebuilt the table with a 15-item set while 0037
 * Part A / 0038 Part D / 0050 §0 pre-baked further values straight into prod
 * out-of-band, so a locally-migrated D1 rejected the fixture's EXPERT_ADVICE
 * row. Migration 0068 (EBATT-324) resolved that class permanently by REMOVING
 * the constraint from doc_register and enforcing the vocabulary in the app
 * layer instead (`z.enum(DOC_TYPES_V2)` at every insert path). This seed's
 * compensation predated 0068 and was never retired: it re-imposed a stale
 * 22-value list AFTER migrations ran, which omitted the five EBATT-324
 * additions and made an authed DCSC_REPORT save return HTTP 500 in CI
 * (runtime-acceptance matrix row 22 / `[RA-3]`).
 *
 * The rebuild is RETAINED because it still normalizes a prod-shaped snapshot,
 * but it now converges to `migrations/0068_doc-register-doctype-codification.sql:38-69`
 * verbatim: shape-neutral on a freshly-migrated D1, and constraint-removing on
 * a snapshot that still carries the historical one. Carrying no vocabulary
 * list of its own, this seed can no longer drift from DOC_TYPES_V2. Guarded by
 * `src/__tests__/scripts/seed-doc-register-shape.test.ts`. Idempotent:
 * re-running rebuilds an identical table. It does NOT touch the route or any
 * `src/` source.
 *
 * Usage (Phase 4 / tester):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-expert-reply-e2e.ts
 * See docs/test-plans/EBATT-269-runtime-acceptance.md for the full procedure
 * and F3 (apply the emitted .sql via `wrangler d1 execute … --local --file`).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding* (wrangler.jsonc d1_databases[].binding),
 *  NOT the drifting database_name. `wrangler d1 execute DB --local` resolves the binding
 *  to the one local sqlite (keyed by database_id) the preview Worker also reads. EBATT-344. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/**
 * Deterministic fixture identifiers. Shared with the runtime spec
 * (`e2e/ebatt-269-expert-reply.runtime.spec.ts` imports FIXTURE from here),
 * so the spec hard-references the same requestId + sessionId with zero drift.
 */
export const FIXTURE = {
  tenantId: "ebatt",
  requesterId: "269e0000-0000-4000-8000-000000000001",
  expertId: "269e0000-0000-4000-8000-000000000002",
  projectContextId: "269e0000-0000-4000-8000-000000000003",
  docRegisterId: "269e0000-0000-4000-8000-000000000004",
  /** The claimed in-progress request the expert replies to. */
  requestId: "269e0000-0000-4000-8000-000000000005",
  /** Opaque session token — value of the ebatt_session cookie the spec sets. */
  sessionId: "269e0000-0000-4000-8000-000000000006e2e269runtimeacceptancecookie",
  /**
   * Opaque session token for the REQUESTER (the project owner). EBATT-285 §8.A
   * POSTs /api/v1/expert-requests as the owner — the expert session above does
   * not own the project_context, so the ownership check would 404. Paired with
   * the requester credit grant below so the create path reaches 201, not 402.
   */
  requesterSessionId:
    "269e0000-0000-4000-8000-000000000007e2e285confirmationrequestercookie",
  requesterEmail: "e2e-requester@ebatt.ai",
  expertEmail: "e2e-expert@ebatt.ai",
  projectCode: "E2E-269",
  questionBody:
    "For a 415 VDC UPS battery string sized to IEEE 485, what temperature " +
    "derating applies at a 35 °C cell ambient, and what end-of-life capacity " +
    "margin should we hold for an 8-year design life?",
} as const;

/**
 * Normalization 2 (EBATT-353): converge doc_register to the post-0068 shape.
 *
 * SQLite cannot ALTER a column constraint, so we table-rebuild (create scratch
 * + INSERT..SELECT copy + drop + rename + recreate index) with FKs deferred —
 * the same table-rebuild pattern 0030 and 0068 use. Columns/defaults/FKs/STRICT
 * mirror `migrations/0068_doc-register-doctype-codification.sql:38-69`
 * verbatim, INCLUDING its deliberate omission of a doc_type vocabulary
 * constraint (0068…:44 — enforcement lives in the app layer as
 * `z.enum(DOC_TYPES_V2)`).
 *
 * Effect by starting shape:
 *   - freshly-migrated D1 (already post-0068): shape-neutral.
 *   - prod-shaped snapshot carrying the historical constraint: removes it,
 *     converging to 0068. The INSERT..SELECT copy cannot fail on a constraint
 *     the rebuilt table does not declare.
 *
 * Idempotent: re-running rebuilds an identical table. Kept as its own batch
 * (run BEFORE the fixture) so the fixture's EXPERT_ADVICE INSERT lands.
 */
const NORMALIZE_DOC_REGISTER_POST_0068 = `
-- defer (not OFF): D1 runs --file in a transaction, and \`PRAGMA foreign_keys\`
-- is a no-op once a transaction is open, so on a re-run (doc_register already
-- has the fixture row + an expert_requests child) DROP TABLE doc_register would
-- trip the FK. defer_foreign_keys CAN be set mid-transaction and re-checks at
-- COMMIT — by which point the renamed table holds every copied row, so all FKs
-- resolve. Same pattern as migrations 0037/0038a.
PRAGMA defer_foreign_keys = TRUE;

-- Clear any scratch table left by a previously-interrupted rebuild.
DROP TABLE IF EXISTS doc_register_e2e;

CREATE TABLE doc_register_e2e (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  project_id TEXT NOT NULL,
  doc_number TEXT NOT NULL,
  title TEXT NOT NULL,
  -- No vocabulary constraint: the post-0068 shape (0068…:44). Enforcement is
  -- app-layer, via z.enum(DOC_TYPES_V2) at every insert path.
  doc_type TEXT NOT NULL,
  originator TEXT NOT NULL DEFAULT 'USER' CHECK(originator IN ('USER','SUPPLIER','STAFF','SYSTEM')),
  current_rev INTEGER NOT NULL DEFAULT 1,
  current_status TEXT NOT NULL DEFAULT 'S0' CHECK(current_status IN ('S0','S1','S2','S3','S4','S5')),
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(project_id, doc_number)
) STRICT;

INSERT INTO doc_register_e2e
  (id, tenant_id, project_id, doc_number, title, doc_type, originator,
   current_rev, current_status, user_id, created_at, updated_at)
SELECT
   id, tenant_id, project_id, doc_number, title, doc_type, originator,
   current_rev, current_status, user_id, created_at, updated_at
  FROM doc_register;

DROP TABLE doc_register;
ALTER TABLE doc_register_e2e RENAME TO doc_register;

-- Recreate the only explicit index 0030 leaves on doc_register.
CREATE INDEX IF NOT EXISTS idx_doc_register_tenant_project
  ON doc_register(tenant_id, project_id);
`.trim();

/**
 * Idempotent cleanup of any prior run, run as its OWN batch BEFORE the
 * doc_type-CHECK rebuild. This is load-bearing for idempotency, not cosmetic:
 * the rebuild DROP/RENAMEs doc_register, and a DROP of a parent that still has
 * a referencing child row (the prior run's expert_requests.doc_register_id)
 * leaves a deferred-FK violation that fails at COMMIT even under
 * `defer_foreign_keys=TRUE` (verified 2026-06-16). Clearing the fixture's
 * children first means the rebuild always sees a doc_register free of fixture
 * children — empty on a fresh `migrations apply`, emptied here on a re-run.
 * Deletes are child-first so the batch is FK-safe regardless of enforcement.
 */
function buildCleanupSql(f: typeof FIXTURE): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

DELETE FROM revision_events WHERE project_id = '${f.projectContextId}' OR doc_id = '${f.docRegisterId}';
DELETE FROM doc_versions    WHERE doc_id = '${f.docRegisterId}';
DELETE FROM messages        WHERE project_id = '${f.projectContextId}';
DELETE FROM threads         WHERE project_id = '${f.projectContextId}';
DELETE FROM expert_requests WHERE id = '${f.requestId}';
-- EBATT-285 §8.A: the confirmation probe creates ADDITIONAL expert_requests
-- (+ their placeholder doc_register rows) for the requester's project on each
-- run. Clear any such rows (and their doc_register children) so a re-run starts
-- clean and the doc_register rebuild sees no stray fixture children.
DELETE FROM doc_register    WHERE project_id = '${f.projectContextId}' AND id != '${f.docRegisterId}';
DELETE FROM expert_requests WHERE project_context_id = '${f.projectContextId}';
DELETE FROM doc_register    WHERE id = '${f.docRegisterId}';
DELETE FROM credits         WHERE user_id IN ('${f.requesterId}', '${f.expertId}');
DELETE FROM user_sessions   WHERE id IN ('${f.sessionId}', '${f.requesterSessionId}');
DELETE FROM project_contexts WHERE id = '${f.projectContextId}';
DELETE FROM users           WHERE id IN ('${f.requesterId}', '${f.expertId}');
`.trim();
}

/** The deterministic seed batch. Runs AFTER buildCleanupSql + the doc_type
 *  rebuild, so it only inserts. PRAGMA foreign_keys=OFF is a defensive marker;
 *  the INSERTs are emitted parent-first (tenants → users → project_contexts →
 *  doc_register → expert_requests → user_sessions) so they satisfy every FK
 *  even when enforcement is active (D1 ignores the pragma inside a txn). */
function buildSeedSql(f: typeof FIXTURE): string {
  return `
PRAGMA foreign_keys = OFF;

-- Tenant (FK target of expert_requests.tenant_id).
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${f.tenantId}', 'ebatt', 'ebatt.ai', 'eBatt.ai',
   'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai',
   'ebatt_', 'ebatt', 1);

-- Requester (recipient of the reply notification; doc authority owner).
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.requesterId}', '${f.requesterEmail}', 1, 'ebatt.ai', 'business',
   'Reqi', 'Requester', 'active', '${f.tenantId}', 'user');

-- EBATT-285 §8.A: grant the requester 10 non-expiring credits so the
-- create path can debit the 5-credit expert-request fee and reach 201
-- (without this the POST returns 402 and the confirmation path never runs).
INSERT INTO credits
  (user_id, credit_type, credits_granted, credits_used, credits_remaining, expires)
VALUES
  ('${f.requesterId}', 'purchased', 10, 0, 10, FALSE);

-- Expert (the session subject; passes requireExpert).
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.expertId}', '${f.expertEmail}', 1, 'ebatt.ai', 'business',
   'Exi', 'Expert', 'active', '${f.tenantId}', 'expert');

-- Project context (joined by the list GET + the reply route's PDF header).
INSERT INTO project_contexts
  (id, user_id, name, tenant_id, project_code, stage)
VALUES
  ('${f.projectContextId}', '${f.requesterId}', 'EBATT-269 Runtime E2E',
   '${f.tenantId}', '${f.projectCode}', 3);

-- Placeholder doc_register: current_rev=0 / S0; user_id MUST equal the
-- requester or saveGeneratedDocument's pro-upgrade gate throws (save.ts:151).
INSERT INTO doc_register
  (id, tenant_id, project_id, doc_number, title, doc_type,
   originator, current_rev, current_status, user_id)
VALUES
  ('${f.docRegisterId}', '${f.tenantId}', '${f.projectContextId}',
   'EXP-E2E-269-0001', 'Expert Advice (pending)', 'EXPERT_ADVICE',
   'USER', 0, 'S0', '${f.requesterId}');

-- In-progress request claimed by the expert (appears in inProgressByMe).
INSERT INTO expert_requests
  (id, tenant_id, user_id, project_context_id, doc_register_id, status,
   question_body, include_chat_transcript, credits_charged, expert_user_id,
   submitted_at, claimed_at)
VALUES
  ('${f.requestId}', '${f.tenantId}', '${f.requesterId}', '${f.projectContextId}',
   '${f.docRegisterId}', 'in-progress',
   '${f.questionBody.replace(/'/g, "''")}',
   0, 5, '${f.expertId}', unixepoch(), unixepoch());

-- Forged expert session (opaque DB row; far-future expiry, active).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.sessionId}', '${f.expertId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- Forged requester session (EBATT-285 §8.A): the project owner the
-- confirmation probe authenticates as when it POSTs /api/v1/expert-requests.
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.requesterSessionId}', '${f.requesterId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);
`.trim();
}

function runD1(sql: string, label: string, tolerate?: RegExp): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-269-seed-"));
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
    if (tolerate && tolerate.test(stderr)) {
      console.log(`[seed] ${label}: tolerated (${tolerate.source})`);
      return;
    }
    process.stderr.write(stderr);
    throw err;
  }
}

/**
 * Read a single scalar from local D1. Mirrors the established `--json` read
 * pattern in `scripts/verify-calcom-webhook-runtime.ts:133-151`: wrangler
 * prints a banner before the JSON, so slice from the first '[' to the last ']'
 * rather than parsing the whole stdout.
 */
function queryD1Scalar(sql: string): string | null {
  const out = execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      D1_NAME,
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--json",
      "--command",
      sql,
    ],
    { encoding: "utf8" },
  );
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start < 0 || end < start) return null;
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{
    results: Array<Record<string, unknown>>;
  }>;
  const row = parsed[0]?.results?.[0];
  if (!row) return null;
  const value = Object.values(row)[0];
  // wrangler 4.x serializes SQL NULL as the string "null"
  // (verify-calcom-webhook-runtime.ts:123-131, `denull`).
  return value == null || value === "null" ? null : String(value);
}

/**
 * True only when `doc_register` still declares the pre-0068 `doc_type`
 * vocabulary CHECK — the ONE state NORMALIZE_DOC_REGISTER_POST_0068 exists to
 * repair (script :135-139).
 *
 * Why this guard is the fix: the rebuild drops a parent table, and D1 fails
 * that at COMMIT whenever the parent has child rows (harness case [2];
 * `scripts/diag/d1-fk-rebuild-repro.sh:23,29-33`). The workflow invokes this
 * seed twice — once against an empty doc_register and once after the §8.A
 * doc-register/save gate has populated it through a DIFFERENT fixture's
 * project, whose rows this seed's fixture-scoped cleanup cannot reach. On a
 * migrations-built D1 the CHECK is always absent, so this returns false and the
 * drop never runs. A prod-shaped snapshot still gets converged.
 *
 * Fails CLOSED: an unreadable schema returns true, preserving today's
 * behaviour rather than silently skipping a needed convergence.
 *
 * Call ONLY from main(): this module is imported for FIXTURE by
 * `scripts/verify-expert-confirmation-runtime.ts` and the runtime specs, and
 * importing it must never shell out to wrangler (see the :373-377 guard).
 */
function docRegisterCarriesDocTypeCheck(): boolean {
  let ddl: string | null;
  try {
    ddl = queryD1Scalar(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='doc_register'",
    );
  } catch {
    return true;
  }
  if (ddl === null) return true;
  return /CHECK\s*\(\s*doc_type\s+IN/i.test(ddl);
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-269 §8.A e2e…`);
  // Drift compensation 1 (the users.name ALTER) was REMOVED in EBATT-495
  // Sprint 2 — see drift note 1 in this file's header.
  // Clear any prior run FIRST so the rebuild below sees a doc_register free of
  // fixture children (a referencing expert_requests row would fail the rebuild
  // at COMMIT — see buildCleanupSql).
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  // Normalization 2 (EBATT-353): converge doc_register to the post-0068 shape,
  // so the fixture's EXPERT_ADVICE write and the route's DCSC_REPORT write are
  // both accepted (untolerated — must succeed; idempotent now that the fixture
  // children are cleared). EBATT-361: run it ONLY when the pre-0068 CHECK is
  // actually present — the rebuild drops a parent table, which D1 fails at
  // COMMIT once a foreign fixture's children exist. Ordering is unchanged: the
  // guard wraps the call in place (after cleanup, before the fixture insert).
  if (docRegisterCarriesDocTypeCheck()) {
    runD1(NORMALIZE_DOC_REGISTER_POST_0068, "normalize-doc-register");
  } else {
    console.log(
      "[seed] normalize-doc-register: skipped — doc_register is already " +
        "post-0068 (no doc_type CHECK). The rebuild drops a parent table and " +
        "D1 fails that at COMMIT once children exist (EBATT-361).",
    );
  }
  // The deterministic fixture (inserts only; cleanup already ran).
  runD1(buildSeedSql(FIXTURE), "fixture");
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   requestId = ${FIXTURE.requestId}`);
  console.log(`[seed]   sessionId = ${FIXTURE.sessionId}`);
  console.log(`[seed]   expert    = ${FIXTURE.expertEmail} (role=expert)`);
  console.log(`[seed]   requester = ${FIXTURE.requesterEmail}`);
  console.log(
    `[seed] open /expert-queue/${FIXTURE.requestId} with cookie ` +
      `ebatt_session=${FIXTURE.sessionId} to drive the reply flow.`,
  );
}

// Run the seed only when invoked directly (tsx), NOT when the spec imports
// FIXTURE — importing must never shell out to wrangler.
if (process.argv[1] && /seed-expert-reply-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
