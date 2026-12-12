/**
 * Shared seed for the §8.A runtime-acceptance harness (EBATT-339 Sprint 1).
 *
 * Closes a silent no-op in the mandatory §8.A Runtime Acceptance gate for
 * AUTHENTICATED flows: the CI job `.github/workflows/e2e-runtime-acceptance.yml`
 * stands up a real Workers preview but exports only `E2E_PREVIEW_BASE_URL`
 * (+ `FPS_BASELINE_CAPTURE`) to its Playwright step, so every runtime spec's
 * authenticated case — gated on `E2E_SESSION_COOKIE` / `E2E_OWNER_SESSION` via a
 * `test.skip(...)` guard — self-skips and the job goes green while the seeded
 * round-trip never runs. This module forges ONE canonical authenticated identity
 * (`user` + `user_sessions`) + one owned `project_contexts` row directly into the
 * local D1 the job already migrates, and prints the standard three-var env block
 * those specs already read.
 *
 * NO live cloud credentials are required: sessions are opaque DB-backed tokens
 * (`src/lib/auth/session.ts`), so a valid session is any `user_sessions` row whose
 * id is presented as the `ebatt_session` cookie and which passes the `getSession`
 * gate (`is_active=TRUE`, `expires_at > now`). This is the exact mechanism the
 * CI-proven `scripts/seed-design-studio-e2e.ts` already relies on in this same job.
 *
 * What it seeds (fixed UUIDs, idempotent — clears the prior run first, child-first):
 *   - tenant 'ebatt' (INSERT OR IGNORE; column list copied verbatim from the
 *     CI-proven scripts/seed-design-studio-e2e.ts)
 *   - the reserved `anonymous` user (EBATT-642): the signed-out hybrid
 *     simulation route writes user_id='anonymous', and
 *     migrations/0024_hybrid-simulations.sql:16 has an FK to users(id), so a
 *     fresh local/CI D1 rejects that insert without this row. INSERT OR IGNORE —
 *     never deleted by the cleanup, so a re-run leaves it in place.
 *   - one user (role 'user' — ownership, not role, gates the project routes)
 *   - a user_sessions row (id=FIXTURE.sessionId, far-future expiry, active)
 *   - one project_contexts row (id=FIXTURE.projectId, owner = FIXTURE.userId) so
 *     the owner-scoped GET/PATCH /api/v1/projects/[id] (WHERE id=? AND user_id=?)
 *     resolves it. The only NOT-NULL-without-default columns are id/user_id/name
 *     (migration 0027); tenant_id + project_code were added with defaults in 0030.
 *   - one quote_requests row (id=FIXTURE.quoteRequestId, owner = FIXTURE.userId,
 *     project_id = FIXTURE.projectId) so the owner-scoped, project-filtered
 *     GET /api/v1/quotes?projectId=… returns a non-empty list with a non-null
 *     projectName (LEFT JOIN project_contexts → project_code). EBATT-357 row 20.
 *   - EBATT-345: a SECOND, non-owner principal (users + user_sessions, same
 *     tenant) so ebatt-332's RA-3 gets a valid-but-non-owning session — 403
 *     (ownership enforced) rather than 401 (session never authenticated).
 *   - EBATT-345: one FLOOR document in the owned project — a doc_register row
 *     (rev 1) + its doc_versions row + the R2 object the download routes stream
 *     (bucket ebatt-project-docs, key objects/<sha256>). Without it a closeout of
 *     the empty register returns 400 (closeout/route.ts), so ebatt-332's RA-1
 *     EXECUTES and FAILS; RA-2 has no docId to fetch and RA-4 only reaches the
 *     weaker "not a 400" 404.
 *
 * UUID namespace is 339e0000-… — distinct from 269e (EBATT-269), 294e/296e
 * (design-studio) and 333e (schedules), so the fixtures NEVER collide in the
 * shared local D1.
 *
 * Importing `FIXTURE` from this module must NEVER shell out to wrangler — the
 * invoked-directly guard at the file foot enforces that.
 *
 * Usage (operator / CI; P02 wires it into the workflow):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # prints the exports; eval them
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding* (wrangler.jsonc d1_databases[].binding),
 *  NOT the drifting database_name. `wrangler d1 execute DB --local` resolves the binding
 *  to the one local sqlite (keyed by database_id) the preview Worker also reads. EBATT-344. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** Local R2 target for the EBATT-345 document fixture. The bucket NAME (not a
 *  binding) is what `wrangler r2 object` takes; `ebatt-project-docs` is the
 *  bucket behind the PROJECT_DOCS binding (wrangler.jsonc r2_buckets) and is not
 *  versioned, so naming it directly re-introduces no drift class. Every call
 *  passes --local, so this can never touch the deployed bucket. */
const PROJECT_DOCS_BUCKET = "ebatt-project-docs";

/** A tiny fixed blob for the seeded document. The download routes only stream
 *  bytes and set headers — the content need not be a parseable PDF for RA-1
 *  (ZIP assembly), RA-2 (single-doc stream) or RA-4 (category bundle) to be 2xx. */
const DOC_BYTES = Buffer.from(
  "%PDF-1.4\n% eBatt E2E RA-332 floor-plan fixture (not a real PDF)\n%%EOF\n",
  "utf8",
);
const DOC_SHA256 = createHash("sha256").update(DOC_BYTES).digest("hex");
/** doc_versions.r2_key MUST be exactly `objects/<sha256>`: getSingleDocFile reads
 *  the row's r2_key verbatim (src/lib/packages/assembler.ts, getSingleDocFile →
 *  bucket.get(doc.r2Key)) while assemblePackageZip RECOMPUTES `objects/${sha256}`
 *  from the manifest. One seeded object has to satisfy both reads, so the key and
 *  the sha256 column are derived from the same bytes here. */
const DOC_R2_KEY = `objects/${DOC_SHA256}`;

/**
 * Deterministic fixture identifiers for the shared runtime-acceptance harness.
 * Exported so a future seed/probe MAY import them (no import shells out to
 * wrangler — see the invoked-directly guard at the file foot). Namespace 339e…
 * is distinct from 269e/294e/296e/333e (no collision in the shared local D1).
 */
export const FIXTURE = {
  tenantId: "ebatt",
  userId: "339e0000-0000-4000-8000-000000000001",
  /** Opaque session token — the raw value of the ebatt_session cookie. */
  sessionId:
    "339e0000-0000-4000-8000-000000000002e2eruntimeacceptancesession",
  userEmail: "e2e-runtime-acceptance@ebatt.ai",
  /** A project_contexts row owned by userId, for E2E_PROJECT_ID. */
  projectId: "339e0000-0000-4000-8000-000000000003",
  projectCode: "E2E-RA",
  /** A project-linked quote_requests row owned by userId, so buyer
   *  GET /api/v1/quotes?projectId=<projectId> returns a non-empty list.
   *  EBATT-357 row 20. */
  quoteRequestId: "339e0000-0000-4000-8000-000000000004",

  // EBATT-345: second, NON-OWNER principal for ebatt-332 RA-3. Same tenant as
  // the owner — ownership (project_contexts.user_id), not tenancy, is what the
  // closeout route enforces, so a same-tenant non-owner is the honest fixture.
  nonOwnerUserId: "339e0000-0000-4000-8000-000000000011",
  nonOwnerEmail: "e2e-ra-nonowner@ebatt.ai",
  /** Opaque non-owner session token (raw ebatt_session cookie value). Like
   *  sessionId this is deliberately NOT a bare UUID — it is an opaque row id. */
  nonOwnerSessionId:
    "339e0000-0000-4000-8000-000000000012e2eruntimenonownersession",

  // EBATT-345: one FLOOR document owned by the owner in the owned project —
  // satisfies RA-1 (closeout register non-empty), RA-2 (single doc) and RA-4
  // (FLOOR category bundle) from one fixture.
  /** MUST stay a bare UUID: the single-doc route validates it with
   *  z.string().uuid() (src/lib/packages/schemas.ts). */
  docId: "339e0000-0000-4000-8000-000000000021",
  docVersionId: "339e0000-0000-4000-8000-000000000022",
  docNumber: "E2E-332-FLOOR-001",

  // EBATT-503 §8.A: project_knowledge ownership resolves through EITHER
  // project_contexts.user_id OR project_workflows.user_id (COALESCE, one owner —
  // package-queries.ts PROJECT_KNOWLEDGE_OWNER_JOIN). Every production row is keyed
  // by a project_workflows id today, so a fixture covering only the project_contexts
  // arm would let a total read outage ship green. Two rows, one per id namespace,
  // both owned by userId — making nonOwnerUserId the fail-closed principal for both.
  /** A project_workflows row owned by userId — the LEGACY project id namespace. */
  workflowProjectId: "339e0000-0000-4000-8000-000000000031",
  /** project_knowledge keyed by projectId (the project_contexts arm). */
  pkCanonicalId: "339e0000-0000-4000-8000-000000000032",
  /** project_knowledge keyed by workflowProjectId (the project_workflows arm). */
  pkLegacyId: "339e0000-0000-4000-8000-000000000033",
  /** Shared by both rows, which differ only by project_id — so a leg passing on one
   *  namespace and failing on the other isolates the JOIN arm, not the key filter.
   *  (project_id, key, scope) is UNIQUE (0023…:55); the project_ids differ. */
  pkKey: "sizing.required_capacity_ah",
  pkScope: "global",
  /** EBATT-781: the project the comms tables (rfis, transmittals) store, i.e. the one the comms
   *  gate (src/lib/comms/project-gate.ts) admits for userId. Equals projectId (project_contexts),
   *  the namespace the gate admits since EBATT-781 Sprint 4 / migration 0106. */
  commsProjectId: "339e0000-0000-4000-8000-000000000003",
  /** EBATT-781: the project userId owns in project_workflows, which the comms gate refuses.
   *  Equals workflowProjectId. */
  commsRefusedProjectId: "339e0000-0000-4000-8000-000000000031",

  /** EBATT-506 RA-506g: a manufacturers row the PORTAL recipient resolves to. Integer PK (0003:9);
   *  5060000 follows the 4910000/4430000/… convention and collides with no other seed. */
  transmittalManufacturerId: 5060000,
  transmittalManufacturerName: "E2E RA-506 Portal Manufacturer",
} as const;

/**
 * Idempotent cleanup of any prior run, child-first (session + project reference
 * the user) so the batch is FK-safe regardless of enforcement. The shared tenant
 * is NOT deleted (it is INSERT OR IGNORE'd by the seed).
 *
 * revision_events is the deepest child of all three document parents at once
 * (project_id → project_contexts, doc_id → doc_register, version_id →
 * doc_versions — migrations/0030…:158-160) and nothing in the schema references
 * IT, so it is safe and necessary as the first delete. Then the remaining
 * document rows (doc_versions.doc_id → doc_register, doc_register.project_id →
 * project_contexts), then the quote row (quote_requests.project_id REFERENCES
 * project_contexts(id), user_id → users). Note that cleanup and buildSeedSql run
 * in OPPOSITE FK directions: child-first here, parent-first there.
 *
 * EBATT-345 — the document deletes are SCOPE-based (WHERE project_id = …), not
 * id-based. Other §8.A gates in this same job write doc_register rows into this
 * same fixture project under RANDOM uuids (the EBATT-350 save gate posts two,
 * and writes a revision_events row on BOTH branches — src/lib/doc-register/
 * save.ts:205,267), and an id-only delete can never reach those. The orphans
 * left behind then fail the `DELETE FROM project_contexts` below on a FK
 * constraint, which aborts the whole seed step — the precedented failure that
 * took the Playwright suite dark in EBATT-357 Sprint 3. `PRAGMA
 * defer_foreign_keys` alone does NOT fix this: it defers enforcement to COMMIT,
 * it does not resolve a genuinely dangling reference. The scope-based deletes
 * are the actual fix; the pragma is belt-and-braces for the intra-batch
 * ordering.
 *
 * Those three tables are the complete residue of the gates this job runs: the
 * EBATT-350 save gate writes doc_register / revision_events / doc_versions and
 * nothing else (grep 'INSERT INTO' src/lib/doc-register/save.ts), and neither
 * /packages/closeout nor /packages/download inserts a doc_register child at all
 * (closeout's only write is package_jobs, whose FK targets project_workflows,
 * not project_contexts — migrations/0022…:18). doc_register's other committed FK
 * children (design_package_items, project_knowledge, expert_requests,
 * project_document_uploads) have no writer on any path these gates drive.
 *
 * EBATT-343 — rfq_schedule_documents is the one exception to that last sentence,
 * which is why it gets its own delete above. It IS written on a path this job
 * drives: src/lib/quotes/schedule-queries.ts:96 is its sole writer, and the
 * ebatt-333 tech-schedule round-trip reaches it once that gate's seed is folded
 * onto this fixture project. Its doc_id is NOT NULL REFERENCES doc_register(id)
 * (migrations/0071_rfq-schedule-documents.sql:13), so a leftover link row makes
 * the doc_register delete below fail on FK — the same class of abort EBATT-345
 * describes above, and equally not fixable by the pragma alone.
 *
 * EBATT-401 — the quote_requests delete is likewise SCOPE-based (WHERE
 * project_id = … OR id = …), for the same reason and by the same convention.
 * scripts/seed-ebatt-333-schedules-e2e.ts is a second writer of quote_requests
 * rows carrying THIS project_id (EBATT-399 folded that seed onto this fixture
 * identity), so an id-only delete leaves its RFQ behind and the project delete
 * below then strands the reference. That abort was observed, not projected:
 * docs/test-reports/EBATT-399-test-20260813T120127Z.md records the shared seed
 * exiting 1 after the documented two-seed operator sequence. EBATT-403 wired the
 * ebatt-333 seed into CI, as a step that runs AFTER this one in the same job;
 * this seed still runs exactly once per job against a freshly migrated D1, so
 * that abort stays reachable through the operator loop and any re-run rather
 * than through the single CI pass.
 *
 * The one child clear this needs is quote_request_manufacturers, whose rows the
 * ebatt-333 seed writes for an in-scope RFQ. Its subquery repeats the parent
 * predicate verbatim so the two scopes cannot drift, and it must precede the
 * parent delete while those parent rows are still visible to it. The other two
 * committed FK children of quote_requests are disposed of without a statement:
 * rfq_schedule_documents link rows are already covered by the doc-scoped delete
 * above (both writers file the document into the RFQ's own project), and
 * quote_responses has no writer on any path this harness drives
 * (src/lib/quotes/response-queries.ts:184 is its sole INSERT) — adding a delete
 * for a row that cannot exist is exactly what closed PR #536.
 *
 * Safe against the current run's own assertions: this seed step runs BEFORE the
 * gates that create those rows, never after.
 *
 * Exported for the static SQL-shape guard
 * (src/__tests__/scripts/seed-runtime-acceptance-sql.test.ts). Importing this
 * module never shells out — see the invoked-directly guard at the file foot.
 */
export function buildCleanupSql(f: typeof FIXTURE): string {
  return `
PRAGMA defer_foreign_keys = TRUE;
-- EBATT-503 — the two project_knowledge rows, scoped to BOTH id namespaces the
-- ownership JOIN resolves over. Placed ahead of the doc_register delete below:
-- project_knowledge.source_doc_id REFERENCES doc_register(id), and although the
-- seeded rows leave it NULL today, a future edit that populates it would
-- otherwise strand the reference and abort the whole batch at COMMIT.
DELETE FROM project_knowledge WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}');
-- EBATT-506 — RA-506g (scripts/verify-ebatt-506-transmittal-authz-runtime.ts)
-- writes one transmittal per run under the comms project (either namespace;
-- EBATT-781), so these deletes cover both fixture project ids.
-- transmittals.project_id REFERENCES project_contexts(id) (0106:85) and
-- transmittal_items.version_id REFERENCES doc_versions(id) (0020:64), so without
-- these deletes a re-seed (the operator loop, or any future job that re-seeds)
-- fails at COMMIT on those FKs. PRAGMA defer_foreign_keys only postpones
-- enforcement to COMMIT; it does not resolve a dangling reference. Child-first:
-- acks -> recipients (0020:85), recipients and items -> transmittals (0020:63,74).
-- Scoping by the two fixture project ids is complete for the fixture version,
-- because the create gate only admits the owner's own comms project.
-- Must precede the doc_versions and project_workflows deletes below. The seed
-- runs once per CI job, BEFORE the probe, so the single CI pass does not
-- exercise these deletes; they are what makes a RE-RUN succeed.
DELETE FROM transmittal_acks       WHERE recipient_id IN (SELECT id FROM transmittal_recipients WHERE transmittal_id IN (SELECT id FROM transmittals WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}')));
DELETE FROM transmittal_recipients WHERE transmittal_id IN (SELECT id FROM transmittals WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}'));
DELETE FROM transmittal_items      WHERE transmittal_id IN (SELECT id FROM transmittals WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}'));
DELETE FROM transmittals           WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}');
-- EBATT-514 — RA-514f (scripts/verify-ebatt-514-rfi-ownership-runtime.ts)
-- writes one thread, one RFI, one rfi_links row (to FIXTURE.docVersionId) and
-- one message per run under the comms project (either namespace; EBATT-781).
-- rfis.project_id REFERENCES project_contexts(id) (0106:57), rfis.thread_id
-- REFERENCES threads(id) (0106:58), rfi_links.rfi_id -> rfis (0021:26),
-- rfi_links.version_id REFERENCES doc_versions(id) (0021:27),
-- rfi_responses.rfi_id -> rfis (0021:38), rfi_responses.message_id -> messages
-- (0021:39), message_attachments.message_id -> messages (0020:37) and
-- messages.thread_id -> threads (0055:96). Child-first. The probe writes no
-- response or attachment; those two deletes exist so a re-seed still succeeds
-- if a future leg or a manual run does. threads has no project FK since 0055,
-- so it is scoped by the fixture ids alone. Under the context project only
-- thread_type = 'RFI' threads are deleted: its EXPERT_CONSULT and
-- VENDOR_CLARIFICATION threads have other children (expert_requests.thread_id,
-- 0038:91) and belong to other legs. Must follow the EBATT-506 transmittal
-- deletes above (transmittals.cover_message_id -> messages, 0020:53) and
-- precede the doc_versions and project_workflows deletes below. PRAGMA
-- defer_foreign_keys only postpones enforcement to COMMIT. The seed runs once
-- per CI job, BEFORE the probe, so the single CI pass does not exercise these
-- deletes; they are what makes a RE-RUN succeed.
DELETE FROM rfi_responses       WHERE rfi_id IN (SELECT id FROM rfis WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}'));
DELETE FROM rfi_links           WHERE rfi_id IN (SELECT id FROM rfis WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}'));
DELETE FROM rfis                WHERE project_id IN ('${f.projectId}', '${f.workflowProjectId}');
DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE thread_id IN (SELECT id FROM threads WHERE project_id = '${f.workflowProjectId}' OR (project_id = '${f.projectId}' AND thread_type = 'RFI')));
DELETE FROM messages            WHERE thread_id IN (SELECT id FROM threads WHERE project_id = '${f.workflowProjectId}' OR (project_id = '${f.projectId}' AND thread_type = 'RFI'));
DELETE FROM threads             WHERE project_id = '${f.workflowProjectId}' OR (project_id = '${f.projectId}' AND thread_type = 'RFI');
DELETE FROM revision_events  WHERE project_id = '${f.projectId}';
-- EBATT-343 — rfq_schedule_documents.doc_id is NOT NULL REFERENCES
-- doc_register(id) (migrations/0071_rfq-schedule-documents.sql:13), and its only
-- writer is src/lib/quotes/schedule-queries.ts:96 (sole 'INSERT INTO
-- rfq_schedule_documents' in src/ and scripts/). That writer IS reachable
-- inside THIS fixture project: EBATT-399 folded the ebatt-333 tech-schedule
-- round-trip onto it and EBATT-403 runs that round-trip in CI, so without the
-- delete below the doc_register delete would strand its
-- link rows and abort the whole batch at COMMIT on an FK violation. PRAGMA
-- defer_foreign_keys only postpones enforcement to COMMIT; it does not resolve a
-- genuinely dangling reference. Must therefore precede the doc_register delete.
DELETE FROM rfq_schedule_documents WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id = '${f.projectId}');
DELETE FROM doc_versions     WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id = '${f.projectId}');
DELETE FROM doc_register     WHERE project_id = '${f.projectId}';
-- EBATT-401 — quote_requests is cleared by PROJECT SCOPE as well as by fixture
-- id. scripts/seed-ebatt-333-schedules-e2e.ts (EBATT-399, PR #668) is a second
-- writer of quote_requests rows carrying THIS project_id: its project-linked
-- RFQ 333e…0004 (that seed, :103,:188-192). An id-only delete cannot reach it,
-- the project_contexts delete below then strands the reference, and the batch
-- aborts at COMMIT with \`FOREIGN KEY constraint failed: SQLITE_CONSTRAINT\` —
-- D1 rolls the Durable Object back and the seed exits 1. Observed, not
-- projected: docs/test-reports/EBATT-399-test-20260813T120127Z.md records it
-- from the two-seed operator sequence both seed headers document, followed by a
-- re-run of THIS seed. PRAGMA defer_foreign_keys only postpones enforcement to
-- COMMIT; it does not resolve a dangling reference. Scope is the fix — the same
-- convention the document deletes above already follow (EBATT-345).
--
-- EBATT-403 wired the ebatt-333 seed into this job, as a step that runs AFTER
-- this one. This seed still runs exactly once per job, against a freshly
-- migrated D1, and before the rows that broadening reaches exist — so the
-- scope is what makes a RE-RUN (the documented operator sequence, or any
-- future job that re-seeds) succeed, not something the single CI pass
-- exercises. Do not upgrade this to a claim that CI proves the broadening.
--
-- The quote_requests FK children are cleared child-first. Of the six committed
-- FK children (grep 'REFERENCES quote_requests(id)'
-- migrations/ → 0009…:103, 0009…:120, 0071…:11, rfq_invitations.rfq_id from
-- migration 0087, quotes.rfq_id from migration 0088, and engineering_charges.rfq_id
-- from migration 0126), rfq_schedule_documents
-- link rows are already removed by the doc-scoped delete above — both writers
-- file the document into the RFQ's own project — and quote_responses has no
-- writer on any path this harness drives
-- (src/lib/quotes/response-queries.ts:184 is its sole INSERT). Each subquery
-- repeats the parent predicate verbatim so the two scopes cannot drift, and
-- must run first, while the parent rows are still visible to it.
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE project_id = '${f.projectId}' OR id = '${f.quoteRequestId}');
-- EBATT-659 — rfq_invitations.rfq_id REFERENCES quote_requests(id) with NO ACTION
-- (amendment A6), so invitations must go child-first or the batch aborts at COMMIT.
-- Same parent predicate as the quote_requests delete so the two scopes cannot drift.
DELETE FROM rfq_invitations WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id = '${f.projectId}' OR id = '${f.quoteRequestId}');
-- EBATT-894 — engineering_charges.rfq_id REFERENCES quote_requests(id) with NO ACTION
-- (migration 0126), and engineering_charge_events.charge_id references engineering_charges.
-- Events go before charges, and charges before quotes (delivered_quote_id also references
-- quotes) and quote_requests. Nothing in this seed inserts one, so these deletes only keep
-- a re-run safe.
DELETE FROM engineering_charge_events WHERE charge_id IN (SELECT id FROM engineering_charges WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id = '${f.projectId}' OR id = '${f.quoteRequestId}'));
DELETE FROM engineering_charges       WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id = '${f.projectId}' OR id = '${f.quoteRequestId}');
-- EBATT-664 — quotes is the fifth FK child of quote_requests
-- (migrations/0088_generic-quotes-markets.sql:31 quotes.rfq_id, NO ACTION per
-- amendment A2), and quotes.project_id is a second parent link, to
-- project_contexts(id) (0088:32). A quote may therefore be reached through
-- either the RFQ scope or the fixture project, so both deletes carry both
-- predicates; the quote_lines child repeats the quotes predicate verbatim
-- (quote_lines.quote_id, 0088:60, also NO ACTION). quote_lines must go before
-- quotes, and both must go before the quote_requests AND project_contexts
-- deletes below, or the batch aborts at COMMIT once a quote row exists — the
-- Sprint 7 probe writes exactly such rows. Nothing in this seed inserts one,
-- so the single CI pass does not exercise these deletes; they are what makes
-- a RE-RUN succeed.
DELETE FROM quote_lines WHERE quote_id IN (SELECT id FROM quotes WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id = '${f.projectId}' OR id = '${f.quoteRequestId}') OR project_id = '${f.projectId}');
DELETE FROM quotes      WHERE rfq_id IN (SELECT id FROM quote_requests WHERE project_id = '${f.projectId}' OR id = '${f.quoteRequestId}') OR project_id = '${f.projectId}';
DELETE FROM quote_requests   WHERE project_id = '${f.projectId}' OR id = '${f.quoteRequestId}';
DELETE FROM project_contexts WHERE id = '${f.projectId}';
DELETE FROM user_sessions    WHERE id IN ('${f.sessionId}', '${f.nonOwnerSessionId}');
-- EBATT-503 — project_workflows.user_id REFERENCES users(id), so this MUST
-- precede the users delete below. Its project_knowledge child is already gone
-- (top of this batch).
DELETE FROM project_workflows WHERE id = '${f.workflowProjectId}';
DELETE FROM users            WHERE id IN ('${f.userId}', '${f.nonOwnerUserId}');
`.trim();
}

/** The deterministic seed batch. Runs AFTER cleanup, so it only inserts.
 *  INSERTs are parent-first (tenants → users → user_sessions → project_contexts
 *  → quote_requests) so every FK resolves — the exact opposite order to
 *  buildCleanupSql's child-first deletes.
 *
 *  Exported for the static SQL-shape guard
 *  (src/__tests__/scripts/seed-runtime-acceptance-sql.test.ts). */
export function buildSeedSql(f: typeof FIXTURE): string {
  return `
-- Tenant (FK target of users.tenant_id / user_sessions.tenant_id). Column
-- list copied verbatim from seed-design-studio-e2e.ts (CI-proven).
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${f.tenantId}', 'ebatt', 'ebatt.ai', 'eBatt.ai',
   'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai',
   'ebatt_', 'ebatt', 1);

-- EBATT-642 — the reserved signed-out principal. POST /api/v1/hybrid/simulations
-- assigns userId='anonymous' when authenticateRequest does not succeed
-- (src/app/api/v1/hybrid/simulations/route.ts:82), and migration 0024 declares
-- FOREIGN KEY (user_id) REFERENCES users(id) (0024_hybrid-simulations.sql:16).
-- Without this row a pristine local D1 — the documented operator sequence and
-- .github/workflows/e2e-runtime-browser.yml both migrate + run this seed before
-- Playwright — rejects the insert with SQLITE_CONSTRAINT_FOREIGNKEY, so
-- e2e/ebatt-642-nz-compliance.runtime.spec.ts 500s on its signed-out flow.
-- INSERT OR IGNORE, and deliberately NOT deleted by buildCleanupSql: this is
-- shared reference data, not per-run fixture state, so re-seeding must not
-- depend on the row being absent. email/email_domain/domain_type are NOT NULL
-- (users, 0001_initial-schema.sql:6-22); tenant_id/role/account_status take the
-- values the reserved principal is expected to carry.
INSERT OR IGNORE INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('anonymous', 'anonymous@ebatt.ai', 1, 'ebatt.ai', 'business',
   'Anonymous', 'User', 'active', '${f.tenantId}', 'user');

-- EBATT-506 RA-506g: the manufacturer the owner's PORTAL recipient names.
-- manufacturers is STRICT global reference data (0003:8-14; vendor_type has a
-- DEFAULT, 0069), so the id is an UNQUOTED integer literal. OR IGNORE, like
-- tenants above, rather than delete-then-insert: deleting would require clearing
-- every FK child any other seed may hang on a manufacturer. If the name is
-- already taken under another id the insert is ignored and RA-506g fails loudly
-- on a 400 — it cannot pass silently.
INSERT OR IGNORE INTO manufacturers (id, name, country)
VALUES (${f.transmittalManufacturerId}, '${f.transmittalManufacturerName}', 'XX');

-- The session subject. Plain 'user' role — ownership, not role, gates the
-- project routes (getProjectContext filters WHERE id=? AND user_id=?).
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.userId}', '${f.userEmail}', 1, 'ebatt.ai', 'business',
   'E2E', 'Runtime', 'active', '${f.tenantId}', 'user');

-- Forged session (opaque DB row; far-future expiry, active → passes getSession).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.sessionId}', '${f.userId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- The owner-scoped project so GET/PATCH /api/v1/projects/[id]
-- (WHERE id=? AND user_id=?) resolve it. owner = FIXTURE.userId is the
-- load-bearing pin — any other value 401/404s every probe assertion.
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code,
   created_at, updated_at)
VALUES
  ('${f.projectId}', '${f.tenantId}', '${f.userId}', 'E2E Runtime Acceptance',
   'battery', NULL, '${f.projectCode}', datetime('now'), datetime('now'));

-- EBATT-357 (row 20): a project-linked quote_requests row owned by the fixture
-- user, so buyer GET /api/v1/quotes?projectId=<projectId> returns a non-empty
-- list and a non-null projectName (LEFT JOIN project_contexts → project_code).
-- quote_requests is STRICT (migration 0072): created_at/updated_at are INTEGER,
-- so unixepoch() — NEVER datetime('now'), which returns TEXT and fails STRICT.
-- (The user_sessions / project_contexts INSERTs above legitimately use
-- datetime('now'); those tables are NOT STRICT. Do not copy that idiom here.)
-- NOT NULL without default: id, user_id, title, source_type. source_type has no
-- CHECK since 0072 (app-layer z.enum(QUOTE_SOURCE_TYPES)); 'dcsc_configurator'
-- is a member (src/lib/quotes/schemas.ts:42). Owner MUST be FIXTURE.userId —
-- getQuoteRequests is owner-scoped (WHERE qr.user_id = ?).
INSERT INTO quote_requests
  (id, user_id, title, source_type, source_data_json,
   quantity, urgency, status, project_id, created_at, updated_at)
VALUES
  ('${f.quoteRequestId}', '${f.userId}', 'E2E Runtime Acceptance — project quote',
   'dcsc_configurator', '{"calculationType":"dcsc_configurator"}',
   1, 'standard', 'draft', '${f.projectId}', unixepoch(), unixepoch());

-- EBATT-345: the NON-OWNER principal for ebatt-332 RA-3. Same tenant as the
-- owner and the same plain 'user' role — the closeout route gates on
-- project_contexts.user_id (verifyProjectContextOwnership), so a same-tenant
-- non-owner is what produces the asserted 403. A different tenant would prove
-- something weaker, and no session at all would produce 401.
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.nonOwnerUserId}', '${f.nonOwnerEmail}', 1, 'ebatt.ai', 'business',
   'E2E', 'NonOwner', 'active', '${f.tenantId}', 'user');

-- Its forged session. user_sessions is NOT STRICT, so datetime('now') is the
-- correct idiom here (mirrors the owner session above).
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${f.nonOwnerSessionId}', '${f.nonOwnerUserId}', '${f.tenantId}',
   '2099-01-01T00:00:00.000Z', datetime('now'), 1);

-- EBATT-345: one FLOOR document owned by the fixture owner in the fixture
-- project. Without it the closeout route returns 400 "No documents found in
-- project register" and ebatt-332 RA-1 executes and FAILS.
--
-- doc_register is STRICT (migration 0068) with created_at/updated_at INTEGER
-- DEFAULT (unixepoch()) — both are OMITTED here. NEVER copy the datetime('now')
-- idiom from the non-STRICT INSERTs above into this statement or the one below;
-- it returns TEXT and fails STRICT.
--
-- current_rev is likewise omitted so it takes its DEFAULT 1, which MUST equal
-- the doc_versions.rev_number below: getDocFilesForPackage JOINs
-- dv.rev_number = dr.current_rev (src/lib/packages/assembler.ts), and any
-- mismatch silently returns zero rows, failing RA-1, RA-2 and RA-4 at once.
--
-- doc_type carries NO DB CHECK post-0068 (app-layer z.enum(DOC_TYPES_V2)); do
-- not add one here — src/__tests__/scripts/seed-doc-register-shape.test.ts
-- fails the build if this file re-introduces it. 'FLOOR' is a DOC_TYPES_V2
-- member, which is what lets RA-4's ?category=FLOOR clear validation.
INSERT INTO doc_register
  (id, tenant_id, project_id, doc_number, title, doc_type, user_id)
VALUES
  ('${f.docId}', '${f.tenantId}', '${f.projectId}', '${f.docNumber}',
   'E2E RA-332 Floor Plan', 'FLOOR', '${f.userId}');

-- Its rev-1 version. doc_versions is STRICT (migration 0030): created_at is
-- omitted (DEFAULT unixepoch()) and file_size_bytes is an UNQUOTED integer
-- literal — a quoted '70' would fail the STRICT INTEGER column.
-- r2_key is objects/<sha256> of the very bytes runR2Put uploads, satisfying
-- both R2 read paths (see DOC_R2_KEY above).
INSERT INTO doc_versions
  (id, tenant_id, doc_id, rev_number, sha256, r2_key,
   file_size_bytes, filename, file_type, user_id)
VALUES
  ('${f.docVersionId}', '${f.tenantId}', '${f.docId}', 1,
   '${DOC_SHA256}', '${DOC_R2_KEY}',
   ${DOC_BYTES.byteLength}, 'e2e-ra-332-floorplan.pdf', 'application/pdf',
   '${f.userId}');

-- EBATT-503 §8.A: the LEGACY-namespace project. project_workflows is STRICT
-- (migrations/0014_project-workflows.sql:2-18) with exactly two columns NOT NULL
-- without a default — id and user_id — so a two-column INSERT is a complete row.
-- created_at/updated_at are INTEGER DEFAULT (unixepoch()) and are omitted; NEVER
-- give them datetime('now') (TEXT) as the non-STRICT INSERTs above legitimately do.
-- Must follow the owner users INSERT (user_id REFERENCES users(id)). The table has
-- no tenant_id column — which is why the ownership JOIN reaches the tenant through
-- users.tenant_id.
INSERT INTO project_workflows (id, user_id)
VALUES ('${f.workflowProjectId}', '${f.userId}');

-- EBATT-503 §8.A: one project_knowledge row per id namespace, both owned by
-- f.userId via their respective project rows. The table is NOT STRICT
-- (migrations/0023_design-packages.sql:35-48); captured_at is omitted so it takes
-- DEFAULT (unixepoch()) — the list read's ORDER BY pk.captured_at DESC needs a real
-- integer, not a datetime('now') string. source_doc_id is left NULL deliberately:
-- it is the table's only FK (-> doc_register(id)), and taking it would couple these
-- rows' cleanup ordering to the EBATT-345 document fixture for no assertion's
-- benefit. value_text and source are NOT NULL; value_num is the REAL the tools
-- surface first (value_num ?? value_text).
INSERT INTO project_knowledge
  (id, project_id, key, scope, value_text, value_num, unit, source, rev_number)
VALUES
  ('${f.pkCanonicalId}', '${f.projectId}', '${f.pkKey}', '${f.pkScope}',
   '1200', 1200, 'Ah', 'calculation', 1),
  ('${f.pkLegacyId}', '${f.workflowProjectId}', '${f.pkKey}', '${f.pkScope}',
   '2400', 2400, 'Ah', 'calculation', 1);
`.trim();
}

function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-339-seed-"));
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

/**
 * EBATT-345 — put the document fixture's bytes into LOCAL R2, then read them
 * back and compare.
 *
 * The readback is not ceremony. A silent no-op here is the worst outcome
 * available: the D1 rows would still seed, the seed step would exit 0, and the
 * failure would only surface three files away as RA-2 404ing and RA-1 500ing
 * (`assemblePackageZip` throws "R2 object not found"). The comparison converts
 * that into a loud, diagnosable seed failure.
 *
 * What it does NOT prove: that the store the CLI writes is the same store the
 * `opennextjs-cloudflare preview` Worker reads through its PROJECT_DOCS binding.
 * Both run from the repo root with no --persist-to, which is why the D1 sharing
 * this seed already depends on works — but that is an argument from default
 * paths, not evidence. No script in this repo has seeded local R2 before. The CI
 * acceptance run is the proof; if RA-2 404s while this readback passes, the two
 * stores differ and the fix is an explicit --persist-to on both sides.
 *
 * --local is passed explicitly on both calls, so neither can reach the deployed
 * ebatt-project-docs bucket.
 */
function runR2Put(key: string, bytes: Buffer): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-339-r2-"));
  const file = join(dir, "object.bin");
  const readback = join(dir, "readback.bin");
  writeFileSync(file, bytes);

  const r2 = (args: string[], what: string): void => {
    try {
      execFileSync("npx", ["wrangler", "r2", "object", ...args], {
        stdio: ["ignore", "inherit", "pipe"],
      });
    } catch (err: unknown) {
      const stderr =
        err && typeof err === "object" && "stderr" in err
          ? String((err as { stderr: unknown }).stderr ?? "")
          : "";
      process.stderr.write(stderr);
      process.stderr.write(`\n[seed] local R2 ${what} failed for ${key}\n`);
      throw err;
    }
  };

  r2(
    [
      "put",
      `${PROJECT_DOCS_BUCKET}/${key}`,
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--file",
      file,
    ],
    "put",
  );
  r2(
    [
      "get",
      `${PROJECT_DOCS_BUCKET}/${key}`,
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--file",
      readback,
    ],
    "readback",
  );

  const got = readFileSync(readback);
  if (!got.equals(bytes)) {
    throw new Error(
      `[seed] local R2 readback mismatch for ${PROJECT_DOCS_BUCKET}/${key}: ` +
        `wrote ${bytes.byteLength} bytes, read back ${got.byteLength}. The ` +
        `download routes would not stream the seeded document.`,
    );
  }
  console.log(
    `[seed] local R2 ok: ${PROJECT_DOCS_BUCKET}/${key} (${bytes.byteLength} bytes, verified by readback)`,
  );
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-339 §8.A e2e…`);
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  runD1(buildSeedSql(FIXTURE), "fixture");
  // The R2 object the seeded doc_versions row points at. No ordering dependency
  // on the D1 batch beyond "both must exist before the Playwright step".
  runR2Put(DOC_R2_KEY, DOC_BYTES);
  const f = FIXTURE;
  console.log("[seed] done. Export these for the runtime specs:\n");
  console.log(`export E2E_SESSION_COOKIE=${f.sessionId}`);
  console.log(`export E2E_OWNER_SESSION=${f.sessionId}`); // alias — same id
  console.log(`export E2E_PROJECT_ID=${f.projectId}`);
  // Operator-debug only — no runtime spec reads this name. It must NOT be named
  // E2E_RFQ_ID / E2E_MFR_SESSION / E2E_ORPHAN_RFQ_ID: those are the test.skip
  // guards for ebatt-334's [§8.A#1]/[§8.A#2], and exporting one would un-skip a
  // vendor-upload path this spec does not fix (spec §7.2, RA-5).
  console.log(`export E2E_QUOTE_REQUEST_ID=${f.quoteRequestId}`);
  // EBATT-345: the two vars ebatt-332's RA-2 and RA-3 skip-guard on. The
  // workflow's existing `grep '^export E2E_' … >> $GITHUB_ENV` forwards them
  // verbatim — no new env wiring in the job.
  console.log(`export E2E_DOC_ID=${f.docId}`);
  console.log(`export E2E_NONOWNER_SESSION=${f.nonOwnerSessionId}`);
}

// Run the seed only when invoked directly (tsx), NOT when a module imports
// FIXTURE — importing must never shell out to wrangler.
if (
  process.argv[1] &&
  /seed-runtime-acceptance-e2e(\.ts)?$/.test(process.argv[1])
) {
  main();
}
