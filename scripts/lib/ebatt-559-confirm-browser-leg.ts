/**
 * EBATT-559 §8.A opt-in browser leg RA-559B1 (CONFIRM_BROWSER=1) and the probe's project seed SQL
 * for scripts/verify-ebatt-559-override-confirmation-runtime.ts. Split out only to keep that probe under
 * the file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-553-basis-browser-leg.ts). Playwright is imported dynamically, so the default
 * (CI, browser-free) run never loads it.
 *
 * WHAT IT PROVES. A stored `needsConfirmation` output rehydrates into the confirmation card and the
 * card's Keep button sends the exact reply: RA-559b's real `onFinish` steps go through the REAL
 * `collectTurnParts` + `persistAssistantTurn` + `appendTurn` into the local D1 the preview serves,
 * then Chromium opens `/ai-assistant?projectId=<id>&intent=resume` as the owner. The `ai_messages`
 * JSON is never hand-written.
 *
 * SEED. A fixed thread id. Every earlier thread of this project + fixture user is deleted first
 * (with its messages, checkpoints and feedback), so `threads/active` has exactly one to pick.
 * `seedThread` / `persistTurn` duplicate the 553 helper's module-private pair (plan S3.2 Phase 3.4).
 *
 * DIAGNOSIS (plan F14). When the card is not visible, the failure detail says whether
 * `GET /api/v1/ai/threads/active` returned the `needsConfirmation` output, so an API gap and a UI
 * gap read differently.
 */
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { localDb, runSql, sqlText } from "./ebatt-542-local-d1";
import { probeFetch } from "./probe-fetch";
import { collectTurnParts, persistAssistantTurn } from "../../src/lib/ai/chat-turn-parts";
import type { AiThreadRow } from "../../src/lib/ai/chat-store";

const THREAD_ID = "559e0000-0000-4000-8000-0000000000b1";
const COOKIE_NAME = "ebatt_session";
const MODEL_ID = "mock-ebatt-559";
const USER_TEXT = "Size it at 25 °C instead.";
/** The card's Keep reply for the #1239 case (spec §4.1 `keep`). */
const KEEP_TEXT = "Keep the project's sizing temperature 15 °C";
/** How long the rehydrated card may take to appear (spec §8.A RA-559B1). */
const VISIBLE_TIMEOUT_MS = 15_000;
/** How long the Keep click may take to post the reply (spec §8.A RA-559B1). */
const REQUEST_TIMEOUT_MS = 10_000;
/** Characters of page / API text quoted in a failure. */
const DETAIL_CHARS = 300;

/** The project's saved sizing basis (15 °C) that RA-559b-d gate against. */
const SIZING = { sizingTemperatureC: 15, designMarginFactor: 1.15, agingFactor: 1.25, endOfDischargeVpc: 1.85, designLifeYears: null };
const json = (v: unknown): string => sqlText(JSON.stringify(v));

/** The probe's SPEC §8.A row: the 553 seed's columns and values, under this spec's id, name and code. */
export function seedProjectSql(projectId: string): string {
  const id = sqlText(projectId);
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id = ${id};
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code, stage,
  stage_statuses_json, system_voltage_v, backup_time_minutes, temperature_range_json,
  chemistry_preference, sizing_inputs_json)
VALUES (${id}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.userId)}, 'EBATT-559 Override Confirmation 108 VDC',
  'battery', 'E2E-559', 9, '{}', 108, 480, ${json({ min: 15, max: 30 })}, 'VRLA', ${json(SIZING)});
SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${id};`.trim();
}

export interface ConfirmBrowserCtx {
  baseUrl: string;
  session: string;
  projectId: string;
  /** RA-559b's real `onFinish` event.steps. */
  steps: unknown[];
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
  if (turn.toolResults.length === 0) throw new Error("RA-559b's steps carry no tool result to persist");
  await persistAssistantTurn(append, afterUser, turn, MODEL_ID, null);
}

/** F14: did the API hand the browser the needsConfirmation output? */
async function apiHasConfirmation(ctx: ConfirmBrowserCtx): Promise<string> {
  const res = await probeFetch(
    `${ctx.baseUrl}/api/v1/ai/threads/active?projectId=${encodeURIComponent(ctx.projectId)}`,
    { method: "GET", headers: { cookie: `${COOKIE_NAME}=${ctx.session}` } },
    { retries: 0, label: "EBATT-559 RA-559B1 GET threads/active" },
  );
  const has = res.text.includes('"needsConfirmation":true');
  return `threads/active ${res.status} ${has ? "DOES" : "does NOT"} carry needsConfirmation${has ? "" : `: ${res.text.slice(0, DETAIL_CHARS)}`}`;
}

/** RA-559B1. `null` = pass; a string = the failure. */
export async function ra559B1(ctx: ConfirmBrowserCtx): Promise<string | null> {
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
    const card = page.locator('[data-testid="override-confirmation-card"]').first();
    try {
      await card.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS });
    } catch (err) {
      const shown = (await page.locator("main").first().innerText().catch(() => "")).slice(0, DETAIL_CHARS);
      const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
      return `override-confirmation-card not visible (${why}; ${await apiHasConfirmation(ctx)}); page: ${shown}`;
    }
    const row = (await page.locator('[data-testid="override-row-temperature"]').first().textContent()) ?? "";
    for (const want of ["sizing temperature", "15 °C", "25 °C"]) {
      if (!row.includes(want)) return `override-row-temperature ${JSON.stringify(row)} lacks ${JSON.stringify(want)}`;
    }
    const absent: Array<[string, number]> = [
      ["IEEE 485 card", await page.locator('[data-testid="ieee485-accuracy-notice-calc-card"]').count()],
      ["Optimize Room Layout button", await page.getByRole("button", { name: "Optimize Room Layout" }).count()],
      ["Request Quote button", await page.getByRole("button", { name: "Request Quote" }).count()],
    ];
    const present = absent.filter(([, n]) => n > 0).map(([what, n]) => `${what} ×${n}`);
    if (present.length > 0) return `the card renders alongside ${present.join(", ")}`;
    try {
      await Promise.all([
        page.waitForRequest(
          (r) => r.method() === "POST" && r.url().endsWith("/api/v1/ai/chat") && (r.postData() ?? "").includes(KEEP_TEXT),
          { timeout: REQUEST_TIMEOUT_MS },
        ),
        page.locator('[data-testid="override-confirm-keep"]').click(),
      ]);
    } catch (err) {
      return `Keep click did not POST "${KEEP_TEXT}" to /api/v1/ai/chat (${err instanceof Error ? err.message.split("\n")[0] : String(err)})`;
    }
    return null;
  } finally {
    await browser.close();
  }
}
