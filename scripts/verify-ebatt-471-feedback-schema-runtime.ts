/**
 * EBATT-471 §8.A runtime acceptance (Sprint 5, FINAL) — browser-free gate.
 *
 * Proves on REAL SQLite / a REAL Workers runtime what the mocked vitest suite
 * structurally cannot (spec §8.2): that migration 0074's DDL is valid under
 * STRICT, that its CHECK / UNIQUE / FOREIGN KEY constraints are actually
 * ENFORCED by the engine (not merely written down), and that
 * `ALTER TABLE ai_messages ADD COLUMN model_id` did not break the `SELECT *`
 * chat read path (src/lib/ai/chat-store.ts:137-142).
 *
 * TWO LEG CLASSES — this is a deliberate design constraint, not a shortcut.
 *   SQL legs  (RA-0…RA-8) need only the local D1 file (`node:sqlite`). They run in
 *             seconds and are safe inside a bounded agent dispatch.
 *   HTTP legs (RA-9/RA-10) need a BOOTED preview. `npm run preview:local` runs
 *             a full `opennextjs-cloudflare build`, which the CI job budgets 45
 *             MINUTES for ("the opennext build dominates" —
 *             .github/workflows/e2e-runtime-acceptance.yml:74). Running that
 *             chain inside a ~25-min dispatch window exhausts it and false-halts
 *             the spec (#333), so the HTTP legs are gated:
 *
 *   REQUIRE_HTTP_LEGS=1  RA-9/RA-10 MUST run and pass; an unreachable preview is
 *                        a FAILURE (exit 1). Set in the CI step, where the
 *                        preview is already up. Fail-closed: a probe that
 *                        silently skipped its HTTP legs in CI and exited 0 would
 *                        be a false green — the #304 class this gate exists for.
 *   unset (default)      Ping BASE_URL once; reachable → run them, unreachable →
 *                        note() them as NOT EXERCISED and judge on the SQL legs.
 *                        A skip is NOT a pass and is printed loudly.
 *
 * CONVENTION SPLIT (deliberate). Spec §8.A names
 * verify-ebatt-363-anon-quota-runtime.ts as the model, but that file and
 * verify-ebatt-477-assistant-model-runtime.ts are PURE HTTP — zero execFileSync,
 * zero D1 — while 8 of these 10 assertions are SQL. So: the reporting harness
 * (check/note/failures/exit) follows 363:213-217 and 477:107-110,363-366; the
 * D1 read-back follows verify-ebatt-456-sizing-provenance-runtime.ts:216 and
 * verify-ebatt-455-datasheet-runtime.ts:235.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0074
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # prints exports; eval them
 *   npm run verify:runtime:ai-feedback-schema
 *   # HTTP legs additionally need a booted preview + E2E_SESSION_COOKIE.
 *
 * Exit 0 = every EXECUTED assertion passed; exit 1 = at least one failed. If the
 * SQL legs fail with `no such table: ai_message_feedback` the fix is applying
 * migrations locally, NOT a code change. If RA-2/RA-4/RA-5/RA-6/RA-7 fail, that
 * is a FINDING against already-merged Sprint 1 DDL — do NOT edit the assertion
 * to make it green (plan §11).
 */

import { runSqlite } from "./lib/local-d1-sqlite";
import { probeFetch } from "./lib/probe-fetch";
// `SESSION_CONFIG` IS imported from src/, the one permitted exception to §8.A's
// no-src-imports rule: it is request plumbing (a cookie name,
// src/lib/auth/types.ts:73 = "ebatt_session"), never an asserted value. Same
// exception taken and justified at verify-ebatt-463-dcsc-attribution-runtime.ts:26-27,:96.
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const REQUIRE_HTTP_LEGS = process.env.REQUIRE_HTTP_LEGS === "1";
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE ?? "";

/**
 * Fixtures — UUID namespace 471e0000-…, distinct from 269e / 294e / 296e / 333e /
 * 339e (registry at scripts/seed-runtime-acceptance-e2e.ts:44-46).
 *
 * The probe seeds its OWN project_contexts row rather than reusing
 * E2E_PROJECT_ID. migrations/0050_ai-chat-history.sql:50-52 carries
 * `UNIQUE INDEX idx_ai_threads_active_per_project ON ai_threads(user_id,
 * project_context_id) WHERE status='active'`, and the local D1 is SHARED across
 * every probe in one CI job. Seeding an active thread on the shared fixture
 * project would collide with any active thread another probe or route already
 * created for that pair — and deleting that row to make room would corrupt a
 * sibling probe's fixtures. A distinct project_context_id makes the index pair
 * unique BY CONSTRUCTION.
 *
 * Owner identity is REUSED, not re-seeded (seed-runtime-acceptance-e2e.ts:95-128),
 * so E2E_SESSION_COOKIE authenticates as the owner of the 471e project.
 */
const F = {
  tenantId: "ebatt",
  userId: "339e0000-0000-4000-8000-000000000001",
  projectId: "471e0000-0000-4000-8000-000000000001",
  projectCode: "E2E-471",
  threadId: "471e0000-0000-4000-8000-000000000002",
  messageId: "471e0000-0000-4000-8000-000000000003",
  feedbackId: "471e0000-0000-4000-8000-000000000004",
  /** Literal — this probe makes NO model call (spec §8.A). */
  modelId: "claude-haiku-4-5-20251001",
} as const;

const failures: string[] = [];
const notes: string[] = [];

/** 363:213-217. The `RA-` prefix is load-bearing: scripts/ra-floor-guard.sh
 *  counts `PASS  RA-` lines as §8.A legs and fails on any `FAIL  RA-` line. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

/** 477:107-110. A note is NOT a pass — it records a leg deliberately not exercised. */
function note(message: string): void {
  console.log(`  NOTE  ${message}`);
  notes.push(message);
}

/** Run ONE SQL statement against the local D1 file through `node:sqlite`
 *  (scripts/lib/local-d1-sqlite.ts; EBATT-BUGFIX-1247 replaced a
 *  `wrangler d1 execute --local` process per call) and return its rows. A
 *  failure carries SQLite's own message, e.g. `CHECK constraint failed: …`. */
function sql(command: string): Array<Record<string, unknown>> {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/**
 * Run SQL EXPECTING failure. Returns the error text (plus any stdout/stderr it
 * carries), or null if the statement unexpectedly SUCCEEDED.
 *
 * The CALLER must match the returned text against the SPECIFIC expected
 * constraint. Accepting any failure as a pass would let a foreign-key error, a
 * syntax typo or a missing table masquerade as a satisfied CHECK assertion —
 * that is a failure of the probe, not a proven constraint.
 */
function sqlExpectFailure(command: string): string | null {
  try {
    sql(command);
    return null;
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message?: string };
    return `${err.stdout ?? ""}${err.stderr ?? ""}${err.message ?? ""}`;
  }
}

/**
 * wrangler 4.x `d1 execute --local --json` serialises SQL NULL as the JS STRING
 * "null" in some result shapes (verify-calcom-webhook-runtime.ts:125-132,
 * verify-ebatt-455-datasheet-runtime.ts:246). Normalise both spellings to a real
 * null. Without this, RA-3 and RA-6b invert against a CORRECT database. Safe:
 * none of the asserted values is ever the literal string "null".
 */
function nz(v: unknown): unknown {
  return v === "null" ? null : v;
}

const SEED_HINT = "run `npx tsx scripts/seed-runtime-acceptance-e2e.ts` first";

/** Delete this probe's own rows, children first. Only 471e ids are touched — the
 *  probe must NEVER delete or mutate a row it did not create. */
function cleanup(): void {
  sql(`DELETE FROM ai_message_feedback WHERE message_id = '${F.messageId}';`);
  sql(`DELETE FROM ai_messages WHERE id = '${F.messageId}';`);
  sql(`DELETE FROM ai_threads WHERE id = '${F.threadId}';`);
  sql(`DELETE FROM project_contexts WHERE id = '${F.projectId}';`);
}

/** Seed project → thread → assistant message (parents first). Column lists are
 *  COPIED from scripts/seed-runtime-acceptance-e2e.ts:298-303 (project_contexts
 *  is NOT strict and uses TEXT datetime('now')) and from
 *  migrations/0050_ai-chat-history.sql:30-46,:64-75 (ai_threads / ai_messages
 *  ARE strict — INTEGER unixepoch(), never datetime('now')). */
function seed(): void {
  sql(
    `INSERT INTO project_contexts
       (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
     VALUES ('${F.projectId}', '${F.tenantId}', '${F.userId}', 'E2E EBATT-471 Feedback Schema',
       'battery', NULL, '${F.projectCode}', datetime('now'), datetime('now'));`,
  );
  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
     VALUES ('${F.threadId}', '${F.tenantId}', '${F.userId}', '${F.projectId}', 'active', 1, unixepoch());`,
  );
  sql(
    `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, model_id, created_at)
     VALUES ('${F.messageId}', '${F.threadId}', 1, 'assistant',
       '{"text":"EBATT-471 runtime acceptance fixture answer."}', '${F.modelId}', unixepoch());`,
  );
}

function feedbackInsert(vote: string, qualifier: string): string {
  return `INSERT INTO ai_message_feedback
      (id, tenant_id, user_id, thread_id, message_id, vote, qualifier)
    VALUES ('${F.feedbackId}', '${F.tenantId}', '${F.userId}', '${F.threadId}',
      '${F.messageId}', ${vote}, ${qualifier});`;
}

/** RA-0 — the reused seeded owner identity must exist before anything references
 *  it. PRAGMA foreign_keys is ON in this context, so a missing seed would surface
 *  as an opaque FK error from the project INSERT instead of an actionable message. */
function runRA0(): void {
  const users = sql(`SELECT id FROM users WHERE id = '${F.userId}';`);
  check(
    "RA-0 the seeded runtime-acceptance owner (339e…001) exists in local D1",
    users.length === 1,
    `got ${JSON.stringify(users)} — ${SEED_HINT}`,
  );
}

function runSqlLegs(): boolean {
  // RA-1 — migration 0074 recorded as applied. Bookkeeping table name CONFIRMED
  // as `d1_migrations` by sqlite_master in this workspace (plan R1 resolved).
  // Non-mutating on purpose: 0074 is NOT idempotent (ALTER TABLE ADD COLUMN has
  // no IF NOT EXISTS form), so re-running the migration would error.
  const bookkeeping = sql(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='d1_migrations';`,
  );
  if (bookkeeping.length === 0) {
    note(
      "RA-1 not exercised: no d1_migrations bookkeeping table in this D1 context. " +
        "RA-2/RA-3 carry the substantive proof that 0074 actually applied.",
    );
  } else {
    const applied = sql(`SELECT name FROM d1_migrations WHERE name LIKE '0074%';`);
    check(
      "RA-1 migration 0074_ai-message-feedback.sql is recorded as applied",
      applied.length === 1,
      `got ${JSON.stringify(applied)} — did you run \`wrangler d1 migrations apply DB --local\`?`,
    );
  }

  // RA-2 — the table exists and really was created STRICT.
  const ddlRows = sql(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='ai_message_feedback';`,
  );
  const ddl = String(ddlRows[0]?.sql ?? "");
  check(
    "RA-2 ai_message_feedback exists with STRICT DDL on real SQLite",
    ddlRows.length === 1 && /\bSTRICT\b/i.test(ddl),
    `got ${JSON.stringify(ddlRows).slice(0, 300)}`,
  );

  // RA-3 — the ALTER TABLE landed: nullable TEXT, no default (migrations/0074:60).
  // A default would make the P05 by-model aggregate silently wrong for pre-0074 rows.
  const cols = sql(`PRAGMA table_info(ai_messages);`);
  const modelCol = cols.find((c) => c.name === "model_id");
  check(
    "RA-3 ai_messages.model_id is TEXT, nullable, with NO default (post-ALTER TABLE)",
    modelCol !== undefined &&
      String(modelCol.type).toUpperCase() === "TEXT" &&
      Number(modelCol.notnull) === 0 &&
      nz(modelCol.dflt_value) === null,
    `got ${JSON.stringify(modelCol ?? null)}`,
  );

  // RA-4 — the §2.4 cascade repair, asserted against the DATABASE rather than the
  // migration text. Both parents must cascade or the retention sweep can deadlock
  // tenant-wide 30 days after the fact (migrations/0074:10-17).
  const fks = sql(`PRAGMA foreign_key_list(ai_message_feedback);`);
  const cascading = fks.filter((f) => String(f.on_delete).toUpperCase() === "CASCADE");
  check(
    "RA-4 ai_message_feedback has exactly 2 FKs (ai_threads, ai_messages), BOTH ON DELETE CASCADE",
    fks.length === 2 && cascading.length === 2,
    `got ${JSON.stringify(fks)}`,
  );

  // RA-4b — is FK enforcement actually ON here? Spec §2.4 declines to pin D1's
  // behaviour, and RA-8's cascade only fires when it is. Reported as its own leg
  // so the RA-8 outcome below is interpretable.
  const fkPragma = sql(`PRAGMA foreign_keys;`);
  const fkOn = Number(fkPragma[0]?.foreign_keys) === 1;
  check(
    "RA-4b PRAGMA foreign_keys is readable in this D1 execution context",
    fkPragma.length === 1 && fkPragma[0]?.foreign_keys !== undefined,
    `got ${JSON.stringify(fkPragma)}`,
  );
  // Diagnostic, not a skip: when enforcement is ON nothing is being skipped, so
  // this must NOT land in `notes` (which is reported as "legs not exercised").
  // The OFF case is recorded as a real note by runRA8 below.
  console.log(`        PRAGMA foreign_keys=${fkOn ? 1 : 0} — RA-8's cascade ${fkOn ? "WILL" : "will NOT"} be exercised.`);

  // RA-5 — CHECK (vote IN (-1,1)) is ENFORCED, matched on the SPECIFIC constraint.
  const voteErr = sqlExpectFailure(feedbackInsert("0", "NULL"));
  check(
    "RA-5 INSERT with vote=0 is REJECTED by the vote CHECK constraint",
    voteErr !== null && /CHECK constraint failed/i.test(voteErr),
    voteErr === null
      ? "the INSERT unexpectedly SUCCEEDED — the vote CHECK is not enforced"
      : `failed, but not with a CHECK violation: ${voteErr.slice(0, 300)}`,
  );

  // RA-6a — the qualifier CHECK rejects an unlisted value.
  const qualErr = sqlExpectFailure(feedbackInsert("1", "'bogus'"));
  check(
    "RA-6a INSERT with qualifier='bogus' is REJECTED by the qualifier CHECK constraint",
    qualErr !== null && /CHECK constraint failed/i.test(qualErr),
    qualErr === null
      ? "the INSERT unexpectedly SUCCEEDED — the qualifier CHECK is not enforced"
      : `failed, but not with a CHECK violation: ${qualErr.slice(0, 300)}`,
  );

  // RA-6b — …but a NULL qualifier is ACCEPTED (migrations/0074:19-21: NULL IN (…)
  // is NULL, not FALSE). Proven empirically, which is the point of §8.A.
  sql(feedbackInsert("1", "NULL"));
  const nullQual = sql(
    `SELECT qualifier FROM ai_message_feedback WHERE id = '${F.feedbackId}';`,
  );
  check(
    "RA-6b INSERT with qualifier=NULL is ACCEPTED and reads back NULL (thumbs-up, no reason)",
    nullQual.length === 1 && nz(nullQual[0]?.qualifier) === null,
    `got ${JSON.stringify(nullQual)}`,
  );
  sql(`DELETE FROM ai_message_feedback WHERE id = '${F.feedbackId}';`);

  // RA-7 — the §2.3 one-vote-per-(message,user) fence: the UNIQUE index makes the
  // upsert idempotent, so a user flipping their vote UPDATES rather than duplicates.
  const upsert = (vote: number): string =>
    `INSERT INTO ai_message_feedback
       (id, tenant_id, user_id, thread_id, message_id, vote, model_id, created_at, updated_at)
     VALUES ('${F.feedbackId}', '${F.tenantId}', '${F.userId}', '${F.threadId}',
       '${F.messageId}', ${vote}, '${F.modelId}', unixepoch(), unixepoch())
     ON CONFLICT(message_id, user_id) DO UPDATE SET
       vote = excluded.vote, updated_at = unixepoch();`;
  sql(upsert(1));
  sql(upsert(-1));
  const upserted = sql(
    `SELECT COUNT(*) AS n, MIN(vote) AS vote, MIN(updated_at - created_at) AS drift
       FROM ai_message_feedback WHERE message_id = '${F.messageId}' AND user_id = '${F.userId}';`,
  );
  const row = upserted[0] ?? {};
  check(
    "RA-7 two opposite-vote upserts collapse to ONE row carrying the SECOND vote, updated_at >= created_at",
    Number(row.n) === 1 && Number(row.vote) === -1 && Number(row.drift) >= 0,
    `got ${JSON.stringify(row)}`,
  );

  return fkOn;
}

/** RA-8 — the cascade half of the §2.4 repair, against the live engine. Runs
 *  LAST: it DELETES the ai_messages row that RA-9/RA-10 read. */
function runRA8(fkOn: boolean): void {
  if (!fkOn) {
    note(
      "RA-8 not exercised: PRAGMA foreign_keys=0 in this D1 context, so ON DELETE " +
        "CASCADE never fires. The cascade half of the §2.4 repair is UNPROVEN here. " +
        "The explicit `DELETE FROM ai_message_feedback` half is covered by the " +
        "Sprint 3 unit tests — the migration's belt-and-braces design means the " +
        "retention path stays correct, but this run must not claim a cascade it never triggered.",
    );
    return;
  }
  sql(`DELETE FROM ai_messages WHERE id = '${F.messageId}';`);
  const remaining = sql(
    `SELECT COUNT(*) AS n FROM ai_message_feedback WHERE message_id = '${F.messageId}';`,
  );
  check(
    "RA-8 deleting the parent ai_messages row CASCADES the feedback row away (retention sweep cannot deadlock)",
    Number(remaining[0]?.n) === 0,
    `feedback rows still present: ${JSON.stringify(remaining)}`,
  );
}

interface ActiveThreadResult {
  thread: { id?: string } | null;
  messages: Array<Record<string, unknown>>;
}

/** RA-9/RA-10 — the post-ALTER-TABLE read path through the REAL D1 binding.
 *  loadActiveThreadForUser really does `SELECT * FROM ai_messages`
 *  (chat-store.ts:137-142), so a broken ALTER surfaces here as a 500. */
async function runHttpLegs(): Promise<void> {
  if (!SESSION_COOKIE) {
    const msg =
      "RA-9/RA-10 need E2E_SESSION_COOKIE (printed by scripts/seed-runtime-acceptance-e2e.ts); it is unset.";
    if (REQUIRE_HTTP_LEGS) {
      check("RA-9 authenticated GET /api/v1/ai/threads/active is exercised", false, msg);
    } else {
      note(`${msg} Not exercised.`);
    }
    return;
  }

  const url = `${BASE_URL}/api/v1/ai/threads/active?projectId=${F.projectId}`;
  const res = await probeFetch(
    url,
    { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}` } },
    { retries: 0, label: "EBATT-471 RA-9 GET /api/v1/ai/threads/active" },
  );

  let result: ActiveThreadResult | null = null;
  try {
    // Envelope is `{ success, result, metadata }` (active/route.ts:78).
    result = (JSON.parse(res.text) as { result?: ActiveThreadResult }).result ?? null;
  } catch {
    result = null;
  }
  const messages = result?.messages ?? [];

  // `thread !== null` and `messages.length >= 1` are asserted BEFORE the per-row
  // key check. active/route.ts:63-75 returns 200 with `{thread:null, messages:[]}`
  // when there is no active thread, and `.every()` over [] is TRUE — so the
  // spec's wording alone would pass VACUOUSLY while proving nothing.
  check(
    "RA-9 authenticated GET …/threads/active → 200, thread non-null, >=1 message, EVERY row carries a model_id key",
    res.status === 200 &&
      result !== null &&
      result.thread !== null &&
      messages.length >= 1 &&
      messages.every((m) => "model_id" in m),
    `got ${res.status} ${res.text.slice(0, 400)}`,
  );

  const seeded = messages.find((m) => m.id === F.messageId);
  check(
    `RA-10 the seeded assistant row round-trips model_id === '${F.modelId}' exactly`,
    seeded !== undefined && seeded.model_id === F.modelId,
    `got ${JSON.stringify(seeded ?? null)}`,
  );
}

/** Is a preview actually listening? Only consulted when REQUIRE_HTTP_LEGS is unset. */
async function previewReachable(): Promise<boolean> {
  try {
    await probeFetch(`${BASE_URL}/api/v1/health`, { method: "GET" }, { timeoutMs: 4000, retries: 0, label: "EBATT-471 preview ping" });
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-471 ai_message_feedback schema + model_id runtime acceptance (D1 local; HTTP against ${BASE_URL})`,
  );

  cleanup();
  runRA0();
  seed();

  let fkOn = false;
  try {
    fkOn = runSqlLegs();

    if (REQUIRE_HTTP_LEGS) {
      await runHttpLegs();
    } else if (await previewReachable()) {
      await runHttpLegs();
    } else {
      note(
        `RA-9/RA-10 NOT EXERCISED: no preview reachable at ${BASE_URL}. This is the ` +
          "designed in-dispatch outcome (starting `npm run preview:local` pays a 45-min " +
          "opennext build, #333) and is NOT a pass. CI runs them fail-closed under " +
          "REQUIRE_HTTP_LEGS=1.",
      );
    }

    // LAST — RA-8 deletes the message RA-9/RA-10 read.
    runRA8(fkOn);
  } finally {
    cleanup();
  }

  if (notes.length > 0) {
    console.log(`\nNOTES (legs not exercised — a note is NOT a pass): ${notes.length}`);
    for (const n of notes) console.log(`  - ${n}`);
  }

  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  console.log(
    REQUIRE_HTTP_LEGS
      ? "\nAll assertions passed (SQL legs + HTTP legs, fail-closed)."
      : "\nAll EXECUTED assertions passed. See the NOTE lines for legs this run did not exercise.",
  );
}

void main().catch((err) => {
  console.error(`EBATT-471 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
