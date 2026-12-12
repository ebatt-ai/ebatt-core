/**
 * EBATT-553 §8.A Sprint 2 legs RA-553e and the opt-in browser leg RA-553B1 (BASIS_BROWSER=1) for
 * scripts/verify-ebatt-553-held-input-override-runtime.ts. Split out only to keep that probe under
 * the file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-549-save-feedback-browser-legs.ts). Playwright is imported dynamically inside
 * RA-553B1, so the default (CI, browser-free) run never loads it.
 *
 * WHAT IT PROVES. The override note survives the real persist → rehydrate path and is visible to
 * the user: RA-553b's real `onFinish` steps go through the REAL `collectTurnParts` +
 * `persistAssistantTurn` + `appendTurn` into the local D1 the preview serves, then Chromium opens
 * `/ai-assistant?projectId=<id>&intent=resume` as the owner. There is NO click: an authed project
 * chat rehydrates its active thread on mount (useBatteryAssistantState → useActiveThread →
 * toUIMessages → ToolResultCard; plan S2.3). The `ai_messages` JSON is never hand-written.
 *
 * SEED. A fixed thread id. Every earlier thread of this project + fixture user is deleted first
 * (with its messages, checkpoints and feedback), so `threads/active` has exactly one to pick.
 *
 * DIAGNOSIS (plan S2-F-D). When the note is not visible, the failure detail says whether
 * `GET /api/v1/ai/threads/active` returned it, so an API gap and a UI gap read differently.
 */
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { localDb, runSql, sqlText } from "./ebatt-542-local-d1";
import { probeFetch } from "./probe-fetch";
import { collectTurnParts, persistAssistantTurn } from "../../src/lib/ai/chat-turn-parts";
import type { AiThreadRow } from "../../src/lib/ai/chat-store";

const THREAD_ID = "553e0000-0000-4000-8000-0000000000b1";
const COOKIE_NAME = "ebatt_session";
const MODEL_ID = "mock-ebatt-553";
const USER_TEXT = "Size it at 25 °C instead.";
/** How long the rehydrated card may take to appear (plan S2-Phase 4). */
const VISIBLE_TIMEOUT_MS = 15_000;
/** Characters of page / API text quoted in a failure. */
const DETAIL_CHARS = 300;

export interface BasisBrowserCtx {
  baseUrl: string;
  session: string;
  projectId: string;
  /** RA-553b's real `onFinish` event.steps. */
  steps: unknown[];
  expectedNote: string;
}

/** RA-553e (RA-536i precedent): redirect "manual" so an auth 3xx is a failure, not followed to a 200. */
export async function ra553e(baseUrl: string, session: string): Promise<string | null> {
  const res = await probeFetch(
    `${baseUrl}/ai-assistant`,
    { method: "GET", redirect: "manual", headers: { cookie: `${COOKIE_NAME}=${session}` } },
    { retries: 0, label: "EBATT-553 RA-553e GET /ai-assistant" },
  );
  if (res.status === 200) return null;
  const location = res.headers.get("location");
  return `status ${res.status}${location ? ` location=${location}` : ""} ${res.text.slice(0, DETAIL_CHARS)}`;
}

/** Deletes this project's earlier threads and inserts the fixed active one; returns it as read back. */
function seedThread(projectId: string): AiThreadRow {
  const owned = `SELECT id FROM ai_threads WHERE project_context_id = ${sqlText(projectId)} AND user_id = ${sqlText(FIXTURE.userId)}`;
  const id = sqlText(THREAD_ID);
  const rows = runSql(`
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM ai_message_feedback WHERE thread_id = ${id} OR thread_id IN (${owned});
DELETE FROM ai_thread_checkpoints WHERE thread_id = ${id} OR thread_id IN (${owned});
DELETE FROM ai_messages WHERE thread_id = ${id} OR thread_id IN (${owned});
DELETE FROM ai_threads WHERE id = ${id} OR id IN (${owned});
INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
VALUES (${id}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.userId)}, ${sqlText(projectId)}, 'active', 0, NULL, unixepoch());
SELECT * FROM ai_threads WHERE id = ${id};`.trim());
  if (rows.length !== 1) throw new Error(`thread seed left ${rows.length} rows for ${THREAD_ID}`);
  return rows[0] as unknown as AiThreadRow;
}

/** The user turn, then the assistant + tool rows, all through the real writers over local D1. */
async function persistTurn(thread: AiThreadRow, steps: unknown[]): Promise<void> {
  const { appendTurn } = await import("../../src/lib/ai/chat-store");
  const db = localDb();
  const append: Parameters<typeof persistAssistantTurn>[0] = (t, m, o) => appendTurn(db, t, m, o);
  const userRow = await append(thread, { role: "user", content: USER_TEXT }, { role: "user" });
  const afterUser: AiThreadRow = { ...thread, total_turns: userRow.turn_index };
  const turn = collectTurnParts(steps as Parameters<typeof collectTurnParts>[0], "");
  if (turn.toolResults.length === 0) throw new Error("RA-553b's steps carry no tool result to persist");
  await persistAssistantTurn(append, afterUser, turn, MODEL_ID, null);
}

/** S2-F-D: did the API hand the browser the note? */
async function apiHasNote(ctx: BasisBrowserCtx): Promise<string> {
  const res = await probeFetch(
    `${ctx.baseUrl}/api/v1/ai/threads/active?projectId=${encodeURIComponent(ctx.projectId)}`,
    { method: "GET", headers: { cookie: `${COOKIE_NAME}=${ctx.session}` } },
    { retries: 0, label: "EBATT-553 RA-553B1 GET threads/active" },
  );
  const has = res.text.includes(ctx.expectedNote);
  return `threads/active ${res.status} ${has ? "DOES" : "does NOT"} carry the note${has ? "" : `: ${res.text.slice(0, DETAIL_CHARS)}`}`;
}

/** RA-553B1. `null` = pass; a string = the failure. */
export async function ra553B1(ctx: BasisBrowserCtx): Promise<string | null> {
  await persistTurn(seedThread(ctx.projectId), ctx.steps);
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (err) {
    return `Chromium unavailable: @playwright/test did not load — ${String(err)}`;
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: ctx.baseUrl });
    await context.addCookies([{ name: COOKIE_NAME, value: ctx.session, url: ctx.baseUrl }]);
    const page = await context.newPage();
    await page.goto(`/ai-assistant?projectId=${encodeURIComponent(ctx.projectId)}&intent=resume`);
    const note = page.locator('[data-testid="project-basis-note"]').first();
    try {
      await note.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS });
    } catch (err) {
      const shown = (await page.locator("main").first().innerText().catch(() => "")).slice(0, DETAIL_CHARS);
      const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
      return `project-basis-note not visible (${why}; ${await apiHasNote(ctx)}); page: ${shown}`;
    }
    const text = (await note.textContent()) ?? "";
    if (!text.includes(ctx.expectedNote)) return `project-basis-note text ${JSON.stringify(text)}`;
    if (!(await page.locator('[data-testid="ieee485-accuracy-notice-calc-card"]').first().isVisible())) {
      return "note visible but the IEEE 485 card it belongs under is not";
    }
    return null;
  } finally {
    await browser.close();
  }
}
