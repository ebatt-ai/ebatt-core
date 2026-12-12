/**
 * EBATT-792 §8.A Runtime Acceptance — a started chat reply counts toward the free-tier limit (OD-2).
 *
 * The route adds one unit to `ai_threads.pending_turns` before the stream and gives it back when the
 * assistant turn is stored or the stream ends in a provider/server error; a client cancel keeps it
 * (OD-1: nothing finishes a reply in the background). A separate column leaves `turn_index` alone.
 *
 * Legs (each prints `PASS  RA-792x` / `FAIL  RA-792x`; exit 1 on any FAIL or when no leg ran):
 *   RA-792s  source: route.ts calls `beginStartedReply(` and wires `onError: releaseOnStreamError(`,
 *            keeps `onError: chatStreamErrorText(requestId),` and has no `consumeStream(`; the helper
 *            carries the increment SQL and the `CASE WHEN pending_turns > 0` clamp.
 *   RA-792m  `PRAGMA table_info(ai_threads)` on the preview's local D1: `pending_turns` INTEGER,
 *            notnull 1, default "0".
 *   RA-792c  the real `getThreadCapStatus` for the probe's free user: 250+0 exceeded; 240+9 not
 *            exceeded at totalTurns 249; 240+11 exceeded at 251 (the falsifier).
 *   RA-792h  the real begin/release helper on thread b1: begin reads 1, release reads 0, a second
 *            release leaves 0; the classifier keeps an abort and releases a plain error.
 *   RA-792a  opt-in (RA792_DUMMY_KEY=1): b1 at 250+0 → the chat POST is 402 `thread_cap_exceeded`
 *            and pending_turns stays 0 (no begin before a refusal).
 *   RA-792b  opt-in: b2 at 240+9 → 200 with one error frame (the dummy key's 401), total_turns 241,
 *            pending_turns back to 9 within 5 s. It cannot observe the transient increment: RA-792s,
 *            the route tests and RA-792h are the wiring proof.
 *   RA-792f  opt-in: b3 at 240+11 → 402 at totalTurns 251 (without it an always-402 gate would pass
 *            RA-792a), pending_turns unchanged. Both refusal legs assert unchanged, not zero.
 *   RA-792z  cleanup: its feedback, checkpoints, messages, threads, projects, session and user,
 *            child-first; 0 of its rows remain. The shared `tenants` row is not deleted.
 * Unset opt-ins print `NOTE  RA-792x NOT EXERCISED`, which is not a pass. No model call: the dummy
 * key is refused 401. RATE BUDGET: 3 chat POSTs (the route's window is 10/min, in memory).
 *
 * Usage (local D1 migrated, `npm run preview -- --port 8788`):
 *   BASE_URL=http://localhost:8788 npm run verify -- ai-started-reply-count
 * Opt-in, on a preview whose .dev.vars holds ANTHROPIC_API_KEY=ra-544-not-an-api-key:
 *   RA792_DUMMY_KEY=1 BASE_URL=http://localhost:8788 npm run verify -- ai-started-reply-count
 * Seed only (no preview; CLAUDE.md's local-D1 seed check): PROBE_SEED_ONLY=1 npx tsx <this file>
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { UIMessage } from "ai";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { localDb } from "./lib/ebatt-542-local-d1";
import { dummyKeyPrecondition } from "./lib/ebatt-789-unanswered-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { beginStartedReply, releaseStartedReply, shouldReleaseOnError } from "../src/lib/ai/started-reply";
import { getThreadCapStatus, type AiThreadRow } from "../src/lib/ai/chat-store";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DUMMY_KEY = process.env.RA792_DUMMY_KEY === "1";
const SEED_ONLY = process.env.PROBE_SEED_ONLY === "1";
const ROUTE_FILE = "src/app/api/v1/ai/chat/route.ts";
const HELPER_FILE = "src/lib/ai/started-reply.ts";
const NOTE = "NOT EXERCISED (set RA792_DUMMY_KEY=1; needs a preview started with ANTHROPIC_API_KEY=ra-544-not-an-api-key in .dev.vars)";
const CHAT_TIMEOUT_MS = 60_000;
const USER = "792e0000-0000-4000-8000-0000000000a0";
const SESSION = "792e0000-0000-4000-8000-0000000000c1";
const PROJECTS = ["792e0000-0000-4000-8000-0000000000a1", "792e0000-0000-4000-8000-0000000000a2", "792e0000-0000-4000-8000-0000000000a3"];
const THREADS = ["792e0000-0000-4000-8000-0000000000b1", "792e0000-0000-4000-8000-0000000000b2", "792e0000-0000-4000-8000-0000000000b3"];
/** (total_turns, pending_turns) seeded per thread: a refusal, the error carve-out, the falsifier. */
const PAIRS: [number, number][] = [[250, 0], [240, 9], [240, 11]];

const probe = createProbe("EBATT-792");
const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
const MESSAGE: UIMessage = { id: "ra-792-u", role: "user", parts: [{ type: "text", text: "EBATT-792 RA: a started reply counts once" }] };

type Json = Record<string, any>;

/** RA-792s: both halves are wired, the UI mapper is untouched, and no background read exists. */
function sourceLeg(): void {
  const route = readFileSync(join(process.cwd(), ROUTE_FILE), "utf-8");
  const helper = readFileSync(join(process.cwd(), HELPER_FILE), "utf-8");
  const failed: string[] = [];
  if (!route.includes("beginStartedReply(")) failed.push("route.ts does not call beginStartedReply(");
  if (!route.includes("onError: releaseOnStreamError(")) failed.push("route.ts does not wire onError: releaseOnStreamError(");
  if (!route.includes("onError: chatStreamErrorText(requestId),")) failed.push("route.ts changed the UI onError mapper");
  if (route.includes("consumeStream(")) failed.push("route.ts contains consumeStream( (OD-1; update RA-792s with it)");
  if (!helper.includes("pending_turns = pending_turns + 1")) failed.push("helper lost the increment SQL");
  if (!helper.includes("CASE WHEN pending_turns > 0")) failed.push("helper lost the zero clamp");
  probe.check("792s", failed.length === 0, failed.join("; ") || "begin + stream-level release wired, UI mapper untouched, no background read");
}

/** RA-792m: the additive column exists on the preview's local D1 with the migration's shape. */
function columnLeg(): void {
  const row = runSqlite("SELECT name, type, \"notnull\", dflt_value FROM pragma_table_info('ai_threads') WHERE name = 'pending_turns'")[0];
  const ok = row?.type === "INTEGER" && Number(row?.notnull) === 1 && String(row?.dflt_value) === "0";
  probe.check("792m", ok, row ? `pending_turns type=${String(row.type)} notnull=${String(row.notnull)} default=${String(row.dflt_value)}` : "pending_turns is absent from ai_threads");
}

function projectSql(id: string, name: string, code: string): string {
  return `INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code, stage,
  stage_statuses_json, system_voltage_v, backup_time_minutes, temperature_range_json, chemistry_preference,
  sizing_inputs_json) VALUES (${sqlLit(id)}, 'ebatt', ${sqlLit(USER)}, ${sqlLit(name)}, 'battery',
  ${sqlLit(code)}, 1, '{}', 48, 480, ${sqlLit(JSON.stringify({ min: 15, max: 30 }))}, 'VRLA', NULL);`;
}

function threadSql(id: string, projectId: string, [total, pending]: [number, number]): string {
  return `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns,
  pending_turns, last_message_at, created_at) VALUES (${sqlLit(id)}, 'ebatt', ${sqlLit(USER)},
  ${sqlLit(projectId)}, 'active', ${sqlInt(total)}, ${sqlInt(pending)}, NULL, unixepoch());`;
}

function threadScope(): string {
  return `SELECT id FROM ai_threads WHERE id IN (${THREADS.map(sqlLit).join(", ")}) OR (project_context_id IN (${PROJECTS.map(sqlLit).join(", ")}) AND user_id = ${sqlLit(USER)})`;
}

/** Deletes every row this probe owns, child-first; returns how many of its rows remain. */
function deleteOwnRows(): number {
  const scope = threadScope(), projects = PROJECTS.map(sqlLit).join(", ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM ai_message_feedback WHERE thread_id IN (${scope});
DELETE FROM ai_thread_checkpoints WHERE thread_id IN (${scope});
DELETE FROM ai_messages WHERE thread_id IN (${scope});
DELETE FROM ai_threads WHERE id IN (${scope});
DELETE FROM project_contexts WHERE id IN (${projects});
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION)};
DELETE FROM users WHERE id = ${sqlLit(USER)};`);
  const rows = runSqlite(`SELECT (SELECT COUNT(*) FROM ai_messages WHERE thread_id IN (${scope}))
  + (SELECT COUNT(*) FROM ai_threads WHERE id IN (${scope}))
  + (SELECT COUNT(*) FROM project_contexts WHERE id IN (${projects}))
  + (SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(SESSION)})
  + (SELECT COUNT(*) FROM users WHERE id = ${sqlLit(USER)}) AS n`);
  return Number(rows[0]?.n ?? NaN);
}

/** Its own principal, session, three projects and three active threads; the tenant row is shared. */
function seedRows(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT OR IGNORE INTO tenants (id, name, domain, display_name, from_email, reply_to_email, cors_origin,
  cookie_domain, stripe_product_prefix, source_site, is_active) VALUES ('ebatt', 'ebatt', 'ebatt.ai',
  'eBatt.ai', 'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai', 'ebatt_', 'ebatt', 1);
INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name,
  account_status, tenant_id, role) VALUES (${sqlLit(USER)}, 'ebatt-792-ra@ebatt.ai', 1, 'ebatt.ai',
  'business', 'EBATT', 'RA', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
  VALUES (${sqlLit(SESSION)}, ${sqlLit(USER)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1);
${projectSql(PROJECTS[0], "EBATT-792 RA refusal", "E2E-792-A")}
${projectSql(PROJECTS[1], "EBATT-792 RA carve-out", "E2E-792-B")}
${projectSql(PROJECTS[2], "EBATT-792 RA falsifier", "E2E-792-C")}
${THREADS.map((id, i) => threadSql(id, PROJECTS[i], PAIRS[i])).join("\n")}
`);
}

/** Each thread's (total_turns, pending_turns), in THREADS order. */
function seededPairs(): number[][] {
  return THREADS.map((id) => {
    const row = runSqlite(`SELECT total_turns, pending_turns FROM ai_threads WHERE id = ${sqlLit(id)}`)[0];
    return [Number(row?.total_turns ?? NaN), Number(row?.pending_turns ?? NaN)];
  });
}

function seedAndVerify(): void {
  deleteOwnRows();
  seedRows();
  const pairs = seededPairs();
  if (JSON.stringify(pairs) !== JSON.stringify(PAIRS)) throw new Error(`seed read back ${JSON.stringify(pairs)}, expected ${JSON.stringify(PAIRS)}`);
  const remaining = deleteOwnRows();
  if (remaining !== 0) throw new Error(`${remaining} row(s) remained after cleanup`);
}

async function capLeg(): Promise<LegVerdict> {
  const db = localDb(), at = (total_turns: number, pending_turns: number): AiThreadRow => ({ id: "ra-792-cap", total_turns, pending_turns } as AiThreadRow);
  const [stored, under, falsifier] = await Promise.all([
    getThreadCapStatus(db, USER, at(250, 0)), getThreadCapStatus(db, USER, at(240, 9)),
    getThreadCapStatus(db, USER, at(240, 11)),
  ]);
  const failed: string[] = [];
  if (!stored.exceeded) failed.push("250 + 0 not exceeded");
  if (under.exceeded || under.totalTurns !== 249) failed.push(`240 + 9 -> totalTurns ${under.totalTurns}, exceeded ${under.exceeded}`);
  if (!falsifier.exceeded || falsifier.totalTurns !== 251) failed.push(`falsifier 240 + 11 -> totalTurns ${falsifier.totalTurns}, exceeded ${falsifier.exceeded}`);
  return failed.length === 0 ? null : failed.join("; ");
}

function pendingOf(threadId: string): number {
  return Number(runSqlite(`SELECT pending_turns FROM ai_threads WHERE id = ${sqlLit(threadId)}`)[0]?.pending_turns ?? NaN);
}

async function helperLeg(): Promise<LegVerdict> {
  const db = localDb(), failed: string[] = [];
  const state = await beginStartedReply(db, THREADS[0], "ra-792h");
  if (!state.begun) failed.push("begin did not reach D1");
  if (pendingOf(THREADS[0]) !== 1) failed.push(`begin read back ${pendingOf(THREADS[0])}`);
  await releaseStartedReply(state);
  if (pendingOf(THREADS[0]) !== 0) failed.push(`release read back ${pendingOf(THREADS[0])}`);
  await releaseStartedReply(state);
  if (pendingOf(THREADS[0]) !== 0) failed.push(`second release read back ${pendingOf(THREADS[0])}`);
  if (shouldReleaseOnError({ name: "AbortError" })) failed.push("classifier releases an abort");
  if (!shouldReleaseOnError(new Error("provider down"))) failed.push("classifier keeps a provider error");
  return failed.length === 0 ? null : failed.join("; ");
}

/** The JSON `data:` frames of an SSE body, without `[DONE]`. */
function sseFrames(text: string): Json[] {
  const frames: Json[] = [];
  for (const line of text.split("\n")) {
    const data = line.startsWith("data:") ? line.slice("data:".length).trim() : "";
    if (!data || data === "[DONE]") continue;
    try { frames.push(JSON.parse(data) as Json); } catch { /* non-JSON frame */ }
  }
  return frames;
}

async function postChat(projectId: string, label: string): Promise<{ status: number; errors: number; code?: string }> {
  const res = await probeFetch(`${BASE_URL}/api/v1/ai/chat`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ projectId, messages: [MESSAGE] }),
  }, { retries: 0, timeoutMs: CHAT_TIMEOUT_MS, label });
  let code: string | undefined;
  try { code = (JSON.parse(res.text) as Json)?.error?.details?.code; } catch { code = undefined; }
  return { status: res.status, errors: sseFrames(res.text).filter((f) => f.type === "error").length, code };
}

async function refusalLeg(projectIndex: number, label: string): Promise<LegVerdict> {
  const before = pendingOf(THREADS[projectIndex]);
  const res = await postChat(PROJECTS[projectIndex], label);
  const after = pendingOf(THREADS[projectIndex]);
  const failed: string[] = [];
  if (res.status !== 402) failed.push(`status ${res.status}, not 402`);
  if (res.code !== "thread_cap_exceeded") failed.push(`details.code ${String(res.code)}`);
  if (after !== before) failed.push(`pending ${before} -> ${after} (a refusal must not begin)`);
  return failed.length === 0 ? null : failed.join("; ");
}

async function pollPending(threadId: string, want: number): Promise<number> {
  const deadline = Date.now() + 5_000;
  let seen = pendingOf(threadId);
  while (seen !== want && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    seen = pendingOf(threadId);
  }
  return seen;
}

async function carveOutLeg(): Promise<LegVerdict> {
  const res = await postChat(PROJECTS[1], "EBATT-792 RA-792b");
  const failed: string[] = [];
  if (res.status !== 200) failed.push(`status ${res.status}, not 200`);
  if (res.errors !== 1) failed.push(`${res.errors} error frame(s), not 1`);
  const pending = await pollPending(THREADS[1], 9);
  if (pending !== 9) failed.push(`pending_turns ${pending}, not 9`);
  const total = Number(runSqlite(`SELECT total_turns FROM ai_threads WHERE id = ${sqlLit(THREADS[1])}`)[0]?.total_turns ?? NaN);
  if (total !== 241) failed.push(`total_turns ${total}, not 241 (the user turn was not stored)`);
  return failed.length === 0 ? null : failed.join("; ");
}

async function optInLegs(): Promise<void> {
  if (!DUMMY_KEY) {
    console.log(`NOTE  RA-792a ${NOTE}`);
    console.log(`NOTE  RA-792b ${NOTE}`);
    console.log(`NOTE  RA-792f ${NOTE}`);
    return;
  }
  const unmet = dummyKeyPrecondition();
  if (unmet) {
    for (const id of ["792a", "792b", "792f"]) probe.fail(id, unmet);
    return;
  }
  await probe.leg("792a", () => refusalLeg(0, "EBATT-792 RA-792a"));
  await probe.leg("792b", carveOutLeg);
  await probe.leg("792f", () => refusalLeg(2, "EBATT-792 RA-792f"));
}

let seeded = false;

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-792 a started reply counts once, against ${BASE_URL}`);
  if (SEED_ONLY) {
    seedAndVerify();
    console.log("EBATT-792 seed ok");
    probe.pass("792seed", "seeded, thread pairs correct, 0 of its rows remain");
    return;
  }
  sourceLeg();
  columnLeg();
  try {
    deleteOwnRows();
    // Set before the INSERTs so a half-failed seed is still cleaned up by the finally block.
    seeded = true;
    seedRows();
    await probe.leg("792c", capLeg);
    await probe.leg("792h", helperLeg);
    await optInLegs();
  } catch (err) {
    probe.fail("792-seed", `seed or leg setup failed: ${errorText(err)}`);
  } finally {
    try {
      if (seeded) probe.check("792z", deleteOwnRows() === 0, "0 rows remain for the probe's ids");
      else probe.fail("792z", "nothing seeded, nothing to clean up");
    } catch (err) {
      probe.fail("792z", `cleanup failed: ${errorText(err)}`);
    }
  }
}

main()
  .catch((err: unknown) => probe.fail("792-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
