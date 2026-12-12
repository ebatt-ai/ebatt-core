/**
 * EBATT-778 §8.A opt-in browser leg RA-778B (RA778_BROWSER=1) for
 * scripts/verify-ebatt-778-acceptable-chemistries.ts. Split out only to keep that probe under the
 * file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-559-confirm-browser-leg.ts). Playwright is imported dynamically, so the default
 * (CI, browser-free) run never loads it.
 *
 * WHAT IT PROVES. The real interpretProjectDocument output of RA-778b rehydrates into the extraction
 * card: the output goes through the REAL `collectTurnParts` + `persistAssistantTurn` + `appendTurn`
 * into the local D1 the preview serves, then Chromium opens `/ai-assistant?projectId=<P>&intent=resume`
 * as the owner. The card's Acceptable Chemistries row reads "VRLA, VLA, NiCd", Preferred Chemistry has
 * no MISSING marker, and Confirm & Save to Project is enabled. The leg does not click it.
 *
 * NO MODEL CALL. The steps are synthesised from RA-778b's real tool output (one tool-call and its
 * tool-result); the `ai_messages` JSON is never hand-written.
 *
 * SEED. A fixed thread id on the probe's own project P. `deleteThread` removes that thread and every
 * thread of P (P is created by the same run), children first; the probe calls it only when this leg
 * seeded the thread.
 *
 * DIAGNOSIS. When the card is not visible, the failure detail says whether
 * `GET /api/v1/ai/threads/active?projectId=<P>` returned "acceptableChemistries", so an API gap and a
 * UI gap read differently.
 */
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { localDb } from "./ebatt-542-local-d1";
import { runSqlite } from "./local-d1-sqlite";
import { sqlLit } from "./probe-sql";
import { probeFetch } from "./probe-fetch";
import { collectTurnParts, persistAssistantTurn } from "../../src/lib/ai/chat-turn-parts";
import type { AiThreadRow } from "../../src/lib/ai/chat-store";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

const THREAD_ID = "778e0000-0000-4000-8000-0000000000b1";
const MODEL_ID = "mock-ebatt-778";
const TOOL_CALL_ID = "ra-778-b";
const TOOL_NAME = "interpretProjectDocument";
const USER_TEXT = "Interpret the uploaded specification.";
const EXPECTED_LIST = "VRLA, VLA, NiCd";
/** How long the rehydrated card may take to appear (plan Phase 1.6). */
const VISIBLE_TIMEOUT_MS = 15_000;
/** Characters of page / API text quoted in a failure. */
const DETAIL_CHARS = 300;

export interface CardBrowserCtx {
  baseUrl: string;
  session: string;
  projectId: string;
  uploadId: string;
  /** RA-778b's real interpretProjectDocument output. */
  output: unknown;
}

/** SQL selecting the fixed thread and every thread of `projectId` owned by the fixture user. */
function threadScope(projectId: string): string {
  return `SELECT id FROM ai_threads WHERE id = ${sqlLit(THREAD_ID)}
  OR (project_context_id = ${sqlLit(projectId)} AND user_id = ${sqlLit(FIXTURE.userId)})`;
}

/** Deletes the fixed thread and P's threads, children first; returns how many thread rows remain. */
export function deleteThread(projectId: string): number {
  const scope = threadScope(projectId);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM ai_message_feedback WHERE thread_id IN (${scope});
DELETE FROM ai_thread_checkpoints WHERE thread_id IN (${scope});
DELETE FROM ai_messages WHERE thread_id IN (${scope});
DELETE FROM ai_threads WHERE id IN (${scope});`);
  return Number(runSqlite(`SELECT COUNT(*) AS n FROM ai_threads WHERE id IN (${scope})`)[0]?.n ?? NaN);
}

/** Clears any leftover of the fixed thread, inserts it as P's active thread; returns it as read back. */
function seedThread(projectId: string): AiThreadRow {
  deleteThread(projectId);
  const id = sqlLit(THREAD_ID);
  const rows = runSqlite(`INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns,
  last_message_at, created_at)
VALUES (${id}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)}, ${sqlLit(projectId)}, 'active', 0, NULL, unixepoch());
SELECT * FROM ai_threads WHERE id = ${id};`);
  if (rows.length !== 1) throw new Error(`thread seed left ${rows.length} rows for ${THREAD_ID}`);
  return rows[0] as unknown as AiThreadRow;
}

/** The user turn, then the assistant + tool rows, all through the real writers over local D1. */
async function persistTurn(thread: AiThreadRow, ctx: CardBrowserCtx): Promise<void> {
  const { appendTurn } = await import("../../src/lib/ai/chat-store");
  const db = localDb();
  const append: Parameters<typeof persistAssistantTurn>[0] = (t, m, o) => appendTurn(db, t, m, o);
  const userRow = await append(thread, { role: "user", content: USER_TEXT }, { role: "user" });
  const afterUser: AiThreadRow = { ...thread, total_turns: userRow.turn_index };
  const input = { uploadId: ctx.uploadId };
  const steps = [{
    content: [
      { type: "tool-call", toolCallId: TOOL_CALL_ID, toolName: TOOL_NAME, input },
      { type: "tool-result", toolCallId: TOOL_CALL_ID, toolName: TOOL_NAME, input, output: ctx.output },
    ],
  }];
  const turn = collectTurnParts(steps as unknown as Parameters<typeof collectTurnParts>[0], "");
  if (turn.toolResults.length !== 1) throw new Error(`expected 1 tool result, got ${turn.toolResults.length}`);
  await persistAssistantTurn(append, afterUser, turn, MODEL_ID, null);
}

/** Did the API hand the browser the stored output? */
async function apiHasList(ctx: CardBrowserCtx): Promise<string> {
  const res = await probeFetch(
    `${ctx.baseUrl}/api/v1/ai/threads/active?projectId=${encodeURIComponent(ctx.projectId)}`,
    { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${ctx.session}` } },
    { retries: 0, label: "EBATT-778 RA-778B GET threads/active" },
  );
  const has = res.text.includes('"acceptableChemistries"');
  return `threads/active ${res.status} ${has ? "DOES" : "does NOT"} carry acceptableChemistries`;
}

/** RA-778B. `null` = pass; a string = the failure. `onSeeded` fires once the thread row exists. */
export async function ra778B(ctx: CardBrowserCtx, onSeeded: () => void): Promise<string | null> {
  const thread = seedThread(ctx.projectId);
  onSeeded();
  await persistTurn(thread, ctx);
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (err) {
    return `Chromium unavailable: @playwright/test did not load — ${String(err)}`;
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: ctx.baseUrl });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: ctx.session, url: ctx.baseUrl }]);
    const page = await context.newPage();
    await page.goto(`/ai-assistant?projectId=${encodeURIComponent(ctx.projectId)}&intent=resume`);
    const listRow = page.locator('[data-testid="extraction-field-acceptableChemistries"]').first();
    try {
      await listRow.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS });
    } catch (err) {
      const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
      return `extraction-field-acceptableChemistries not visible (${why}; ${await apiHasList(ctx)})`;
    }
    const listText = (await listRow.textContent()) ?? "";
    if (!listText.includes(EXPECTED_LIST)) {
      return `acceptableChemistries row ${JSON.stringify(listText.slice(0, DETAIL_CHARS))} lacks ${EXPECTED_LIST}`;
    }
    const prefRow = page.locator('[data-testid="extraction-field-preferredChemistry"]').first();
    const prefText = (await prefRow.textContent().catch(() => null)) ?? "";
    if (prefText === "" || prefText.includes("MISSING")) {
      return `preferredChemistry row ${JSON.stringify(prefText.slice(0, DETAIL_CHARS))} is absent or marked MISSING`;
    }
    const confirm = page.getByRole("button", { name: /Confirm & Save to Project/ }).first();
    if ((await confirm.count()) === 0) return "Confirm & Save to Project button not rendered";
    return (await confirm.isEnabled()) ? null : "Confirm & Save to Project button is disabled";
  } finally {
    await browser.close();
  }
}
