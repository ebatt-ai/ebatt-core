/**
 * Seed for the EBATT-482 §8.A assistant-feedback program runtime acceptance.
 *
 * Deterministically seeds the LOCAL D1 (the `DB` binding) with the minimal
 * chat fixture the assistant-feedback join needs: one project, one active
 * thread, and the three-turn message set (user → assistant → tool) that the
 * program's user→admin leg votes on. The `482e` rows are owned here and
 * imported by BOTH the browser-free probe
 * (`scripts/verify-ebatt-482-ai-feedback-runtime.ts`, Sprints 2–3) and the
 * Playwright spec (`e2e/ebatt-482-ai-feedback-thumbs.runtime.spec.ts`,
 * Sprint 4), so the two cannot drift apart. NO live cloud credentials are
 * required: every row is a direct INSERT into the local sqlite that the
 * preview Worker also reads.
 *
 * What it seeds (fixed UUIDs, idempotent — clears the prior run first):
 *   - a `482e` `project_contexts` row owned by the shared runtime-acceptance
 *     user. Its OWN project, not a shared one, because
 *     `migrations/0050_ai-chat-history.sql:50-52` carries
 *     `UNIQUE INDEX idx_ai_threads_active_per_project ON ai_threads(user_id,
 *     project_context_id) WHERE status='active'` — an active thread on a
 *     shared fixture project would collide with any sibling probe doing the
 *     same.
 *   - one active `ai_threads` row.
 *   - three `ai_messages` rows: turn 0 user (gives the admin join its
 *     `questionText`), turn 1 assistant (THE row under test, carrying the
 *     `model_id` snapshot), turn 2 tool (carries the surfaced manufacturers
 *     the feedback write snapshots).
 *
 * What it deliberately does NOT seed: `users` and `user_sessions`. The owner
 * identity `339e0000-…-001` and the session printed as `E2E_SESSION_COOKIE`
 * belong to `scripts/seed-runtime-acceptance-e2e.ts`; re-inserting either
 * would collide, and minting a different one would break the cookie every
 * HTTP leg authenticates with. This module prints no `export E2E_…` line
 * because it exports no session — claiming one would be a claim it does not
 * honour.
 *
 * Two timestamp conventions are in play and must not be unified:
 * `project_contexts` (`migrations/0027_project-contexts.sql:4-91`) is a
 * pre-STRICT table with TEXT `datetime('now')` timestamps, while
 * `ai_threads`/`ai_messages` (`0050_ai-chat-history.sql:30-46,64-75`) are
 * STRICT with INTEGER `unixepoch()`. `ai_threads` has no `updated_at` column.
 *
 * PREREQUISITE — `scripts/seed-runtime-acceptance-e2e.ts` must run first, and
 * this is a hard dependency, not a convention. `ai_threads`
 * (`0050_ai-chat-history.sql:43-44`) carries
 * `FOREIGN KEY (tenant_id) REFERENCES tenants(id)` and
 * `FOREIGN KEY (user_id) REFERENCES users(id)`; the shared seed owns both the
 * `ebatt` tenant row and the `339e…001` owner. Against a freshly migrated
 * local D1 this seed fails with `FOREIGN KEY constraint failed:
 * SQLITE_CONSTRAINT_FOREIGNKEY` on the `ai_threads` INSERT — verified, not
 * assumed. `project_contexts` has no FK at all, so the failure surfaces one
 * statement later than the reader expects. SPEC §8.A already orders the seeds
 * this way; Sprint 3's CI step must keep that order.
 *
 * Usage (CI / tester):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # tenant + owner identity
 *   npx tsx scripts/seed-ebatt-482-ai-feedback-e2e.ts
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
 * Deterministic fixture identifiers, namespace `482e`. Shared with the runtime
 * probe and the Playwright spec, which import FIXTURE from here so all three
 * hard-reference the same ids with zero drift.
 */
export const FIXTURE = {
  tenantId: "ebatt",
  /** REUSED, never re-seeded — E2E_SESSION_COOKIE authenticates as this user. */
  userId: "339e0000-0000-4000-8000-000000000001",
  projectId: "482e0000-0000-4000-8000-000000000001",
  projectCode: "E2E-482",
  threadId: "482e0000-0000-4000-8000-000000000002",
  /** turn_index 0 — the user turn, so the admin join has a questionText. */
  userMessageId: "482e0000-0000-4000-8000-000000000003",
  /** turn_index 1 — THE assistant row under test. Its own tool_results_json is
   *  NULL, exactly as chat/route.ts writes it. */
  assistantId: "482e0000-0000-4000-8000-000000000004",
  /** turn_index 2 — the sibling tool row carrying surfaced manufacturers. It
   *  MUST be a LATER turn, never a shared one: migrations/0050:77-78 carries
   *  `UNIQUE INDEX idx_ai_messages_thread_turn ON ai_messages(thread_id,
   *  turn_index)`, and `listToolResultsForTurn` (feedback-store.ts:105-127)
   *  selects role='tool' rows with turn_index > the assistant's and below the
   *  next non-tool turn. */
  toolMessageId: "482e0000-0000-4000-8000-000000000005",
  modelId: "claude-haiku-4-5-20251001",
  manufacturer: "E2E-482-MFG",
} as const;

/**
 * Idempotent cleanup of any prior run — and of any vote a probe run left
 * behind, so re-running seed→probe on the same local D1 is repeatable.
 *
 * Child-first is mandatory, not stylistic. Only `ai_message_feedback`'s two
 * FKs carry `ON DELETE CASCADE` (`0074_ai-message-feedback.sql:44-45`);
 * `ai_threads.project_context_id` (`0050:45`) and `ai_messages.thread_id`
 * (`0050:74`) are plain FKs. Deleting the project first would therefore leave
 * orphan thread/message rows in the D1 that every probe in the CI job shares.
 *
 * Touches neither `users` nor `user_sessions` — the owner identity is reused.
 */
export function buildCleanupSql(f: typeof FIXTURE): string {
  return `
PRAGMA defer_foreign_keys = TRUE;

DELETE FROM ai_message_feedback WHERE message_id IN
  ('${f.userMessageId}', '${f.assistantId}', '${f.toolMessageId}');
DELETE FROM ai_messages         WHERE id IN
  ('${f.userMessageId}', '${f.assistantId}', '${f.toolMessageId}');
DELETE FROM ai_threads          WHERE id = '${f.threadId}';
DELETE FROM project_contexts    WHERE id = '${f.projectId}';
`.trim();
}

/**
 * The deterministic seed batch. Inserts parent-first (project_contexts →
 * ai_threads → ai_messages) so every FK resolves even when enforcement is
 * active.
 *
 * `content_json` is a JSON **array** of `{type:'text',text}` parts, not an
 * object. `extractTextFromContent` (`src/lib/ai/chat-store.ts:319-335`), which
 * `renderText` (`src/lib/ai/admin-feedback-queries.ts:210-218`) feeds the
 * admin `answerText` from, returns `''` for anything that is not an array. An
 * object shape here would seed green and surface two sprints later as an empty
 * `answerText` on the admin join. `json_array`/`json_object` return TEXT, so
 * they satisfy the STRICT `TEXT NOT NULL` column with no cast.
 *
 * DELIBERATE DEVIATION FROM SPEC §5 Sprint 1 — do not "restore" the spec's
 * snippet. The spec emits `tool_results_json` as `[{"name":…}]`, but the
 * production extractor `extractSurfacedManufacturers`
 * (`src/lib/ai/surfaced-manufacturers.ts:10`) collects ONLY the keys
 * `MANUFACTURER_KEYS = {"manufacturer","manufacturerName"}` and skips every
 * other key (:97). A `name` key is therefore invisible to it: the Sprint 3
 * vote would persist `surfaced_manufacturers_json = '[]'` and SPEC §8.A
 * acceptance criterion 2 (RA-4) — "the seeded manufacturer in
 * `manufacturers`" — could not pass, two sprints downstream of the cause.
 * `manufacturer` is the key the real producer writes
 * (`src/lib/ai/tools/recommendation-tools.ts:176`, `manufacturer: string |
 * null`, cited in the extractor's own docblock) and the canonical
 * `BatteryModel` property name in `schema/definitions.json:202`, so the
 * fixture mirrors production rather than merely satisfying the walker.
 */
export function buildSeedSql(f: typeof FIXTURE): string {
  const surfaced = JSON.stringify([{ manufacturer: f.manufacturer }]);
  return `
-- Project context (parent of the thread; pre-STRICT table, TEXT timestamps).
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, project_code, created_at, updated_at)
VALUES
  ('${f.projectId}', '${f.tenantId}', '${f.userId}', 'E2E 482 AI Feedback',
   'battery', '${f.projectCode}', datetime('now'), datetime('now'));

-- Active thread. STRICT table: INTEGER unixepoch(), and there is no updated_at.
INSERT INTO ai_threads
  (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
VALUES
  ('${f.threadId}', '${f.tenantId}', '${f.userId}', '${f.projectId}', 'active', 3, unixepoch());

-- The three turns. turn_index 1 is the assistant row under test; the tool row
-- must sit at 2 so listToolResultsForTurn(threadId, 1) selects it.
INSERT INTO ai_messages
  (id, thread_id, turn_index, role, content_json, tool_results_json, model_id, created_at)
VALUES
  ('${f.userMessageId}', '${f.threadId}', 0, 'user',
   json_array(json_object('type','text','text','Size a 48V UPS string for me.')),
   NULL, NULL, unixepoch()),
  ('${f.assistantId}', '${f.threadId}', 1, 'assistant',
   json_array(json_object('type','text','text','Recommended: a 40-cell string from ${f.manufacturer}.')),
   NULL, '${f.modelId}', unixepoch()),
  ('${f.toolMessageId}', '${f.threadId}', 2, 'tool',
   json_array(), '${surfaced}', NULL, unixepoch());
`.trim();
}

function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-482-seed-"));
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
        // Hardcoded, never env-derived: this seed must never be aimable at
        // remote D1.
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
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-482 §8.A e2e…`);
  runD1(buildCleanupSql(FIXTURE), "cleanup");
  runD1(buildSeedSql(FIXTURE), "fixture");
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   projectId    = ${FIXTURE.projectId}`);
  console.log(`[seed]   threadId     = ${FIXTURE.threadId}`);
  console.log(
    `[seed]   assistantId  = ${FIXTURE.assistantId} (turn 1 — the row under test)`,
  );
  console.log(
    `[seed]   manufacturer = ${FIXTURE.manufacturer} (surfaced by the turn-2 tool row)`,
  );
  // No `export E2E_…` line: this module seeds no session. The owner identity
  // 339e…001 and its cookie belong to scripts/seed-runtime-acceptance-e2e.ts.
}

// Run the seed only when invoked directly (tsx), NOT when a module imports
// FIXTURE — importing must never shell out to wrangler.
if (
  process.argv[1] &&
  /seed-ebatt-482-ai-feedback-e2e(\.ts)?$/.test(process.argv[1])
) {
  main();
}
