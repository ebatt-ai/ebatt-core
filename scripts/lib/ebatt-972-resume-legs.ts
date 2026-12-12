/**
 * EBATT-972 §8.A model-free seed + fixture ids for
 * scripts/verify-ebatt-972-resume-paging-runtime.ts. Split out only to keep that
 * probe under the file-length cap; it is part of the same §8.A artefact and has
 * no other caller (precedent scripts/lib/ebatt-559-confirm-browser-leg.ts).
 *
 * SEED SHAPE (SPEC amendment A2). Rows alternate so that an assistant row exists
 * at both 24 and 40; "rows alternate user/assistant" alone could not do that.
 *   P1 thread 1-24  user(odd) / assistant(even); 24 assistant carries the
 *                   interpretProjectDocument call, 25 is its role:'tool' result
 *   26-40           assistant(even) / user(odd); 40 assistant carries the
 *                   calculateIEEE485 call, 41 is its role:'tool' result, and that
 *                   result is a `needsConfirmation` value check (amendment A8)
 *   42 user, 43 assistant, 44 user
 * Totals: 21 user + 21 assistant + 2 tool = 44 rows; conversationTurns = 42;
 * rows 25-44 hold 18 user+assistant rows. The value check on row 41 is
 * VALUE_CHECK (exported) so RA-972B1 can see the card and the probe can assert it.
 *
 * P2 is a checkpointed thread (ai_thread_checkpoints, amendment A4) with
 * through_turn_index 30 and rows 31-40 (5 user + 5 assistant).
 *
 * No model call, no user/session insert: leg 0300 / scripts/seed-runtime-acceptance-e2e.ts
 * owns the fixture identity the HTTP legs authenticate with.
 */
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { runSql } from "./ebatt-542-local-d1";
import { sqlInt, sqlLit } from "./probe-sql";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { confirmationRequest } from "../../src/lib/ai/tools/held-input-model-facing";

/** UUID namespace 972e…; unused elsewhere on the shared local D1. */
export const P1 = "972e0000-0000-4000-8000-000000000001";
export const T1 = "972e0000-0000-4000-8000-000000000101";
export const P2 = "972e0000-0000-4000-8000-000000000002";
export const T2 = "972e0000-0000-4000-8000-000000000102";
const CP2 = "972e0000-0000-4000-8000-000000000201";
export const TOTAL_TURNS_P1 = 44;
export const CONVERSATION_TURNS_P1 = 42;
export const TOTAL_TURNS_P2 = 40;
export const CONVERSATION_TURNS_P2 = 10;
export const THROUGH_TURN_INDEX_P2 = 30;
export const CALL_INT = "call-972-int";
export const CALL_CALC = "call-972-calc";
export const TOOL_INT = "interpretProjectDocument";
export const TOOL_CALC = "calculateIEEE485";

/**
 * Amendment A8: row 41's persisted output is the real `needsConfirmation` value
 * check for turn 40's calculateIEEE485 call, so RA-972B1 can exercise the card.
 * Exported so the probe asserts the same object it seeded.
 */
export const VALUE_CHECK = confirmationRequest([
  { key: "temperature", project: 15, proposed: 25 },
]);

/** A deterministic message id per (thread, turn). */
const messageId = (thread: number, turn: number): string =>
  `972e0000-0000-4000-8000-0000${String(thread).padStart(4, "0")}${String(turn).padStart(4, "0")}`;

const json = (value: unknown): string => sqlLit(JSON.stringify(value));

/** Assistant rows 24 and 40 carry a persisted tool call in the storage shape. */
function assistantContent(turn: number): string {
  if (turn === 24) {
    return json([
      { type: "step-start" },
      { type: "text", text: "Reading the project document." },
      { type: "tool-call", toolCallId: CALL_INT, toolName: TOOL_INT, input: { uploadId: "up-972" } },
    ]);
  }
  if (turn === 40) {
    return json([
      { type: "step-start" },
      { type: "text", text: "Running the IEEE 485 calculation." },
      { type: "tool-call", toolCallId: CALL_CALC, toolName: TOOL_CALC, input: { temperatureC: 25 } },
    ]);
  }
  return json(`Turn ${turn} message`);
}

function assistantCalls(turn: number): string {
  if (turn === 24) {
    return json([{ type: "tool-call", toolCallId: CALL_INT, toolName: TOOL_INT, input: { uploadId: "up-972" } }]);
  }
  if (turn === 40) {
    return json([{ type: "tool-call", toolCallId: CALL_CALC, toolName: TOOL_CALC, input: { temperatureC: 25 } }]);
  }
  return "NULL";
}

/** The role of turn N in P1, per amendment A2. */
function roleP1(turn: number): "user" | "assistant" | "tool" {
  if (turn === 25 || turn === 41) return "tool";
  if (turn <= 24) return turn % 2 === 1 ? "user" : "assistant";
  return turn % 2 === 0 ? "assistant" : "user"; // 26-44: even assistant, odd user
}

function messageInsert(threadId: string, threadNo: number, turn: number, role: string): string {
  const id = sqlLit(messageId(threadNo, turn));
  const thread = sqlLit(threadId);
  if (role === "tool") {
    const call =
      turn === 25
        ? { type: "tool-result", toolCallId: CALL_INT, toolName: TOOL_INT, input: { uploadId: "up-972" }, output: { status: "review", gapAnalysis: { canStartWorkflow: true } } }
        : { type: "tool-result", toolCallId: CALL_CALC, toolName: TOOL_CALC, input: { temperatureC: 25 }, output: VALUE_CHECK };
    return `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json)
      VALUES (${id}, ${thread}, ${sqlInt(turn)}, 'tool', '[]', NULL, ${json(call)});`;
  }
  const content = role === "assistant" ? assistantContent(turn) : json(`Turn ${turn} message`);
  const calls = role === "assistant" ? assistantCalls(turn) : "NULL";
  return `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json)
    VALUES (${id}, ${thread}, ${sqlInt(turn)}, '${role}', ${content}, ${calls}, NULL);`;
}

/** Delete every row this probe owns, child-first. Safe to call before a seed. */
export function cleanup(): void {
  const threads = `${sqlLit(T1)}, ${sqlLit(T2)}`;
  const projects = `${sqlLit(P1)}, ${sqlLit(P2)}`;
  runSql(`
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM ai_message_feedback WHERE thread_id IN (${threads});
DELETE FROM ai_messages WHERE thread_id IN (${threads});
DELETE FROM ai_thread_checkpoints WHERE thread_id IN (${threads});
DELETE FROM ai_threads WHERE id IN (${threads});
DELETE FROM project_contexts WHERE id IN (${projects});
SELECT 1 AS ok;`);
}

export interface SeededIds {
  projectId: string;
  projectId2: string;
}

/** Insert both projects and their threads/rows; cleans its own fixtures first. */
export function seedAll(): SeededIds {
  cleanup();

  const project = (id: string, name: string, code: string): string => `INSERT INTO project_contexts
    (id, tenant_id, user_id, name, project_type, project_code, stage)
    VALUES (${sqlLit(id)}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)}, ${sqlLit(name)},
      'battery', ${sqlLit(code)}, 9);`;

  const p1Rows = Array.from({ length: TOTAL_TURNS_P1 }, (_, i) => {
    const turn = i + 1;
    return messageInsert(T1, 1, turn, roleP1(turn));
  }).join("\n");
  const p2Rows = Array.from({ length: 10 }, (_, i) => {
    const turn = THROUGH_TURN_INDEX_P2 + 1 + i;
    return messageInsert(T2, 2, turn, turn % 2 === 1 ? "assistant" : "user");
  }).join("\n");

  runSql(`
PRAGMA defer_foreign_keys = TRUE;
${project(P1, "EBATT-972 Resume Paging", "E2E-972")}
${project(P2, "EBATT-972 Checkpointed", "E2E-972B")}
INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
VALUES (${sqlLit(T1)}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)}, ${sqlLit(P1)}, 'active',
  ${sqlInt(TOTAL_TURNS_P1)}, unixepoch(), unixepoch());
INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
VALUES (${sqlLit(T2)}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)}, ${sqlLit(P2)}, 'active',
  ${sqlInt(TOTAL_TURNS_P2)}, unixepoch(), unixepoch());
${p1Rows}
${p2Rows}
INSERT INTO ai_thread_checkpoints (id, thread_id, through_turn_index, summary_text, decisions_json, source_turn_count)
VALUES (${sqlLit(CP2)}, ${sqlLit(T2)}, ${sqlInt(THROUGH_TURN_INDEX_P2)}, ${json("Checkpoint at turn 30.")}, NULL,
  ${sqlInt(THROUGH_TURN_INDEX_P2)});
SELECT 1 AS ok;`);

  return { projectId: P1, projectId2: P2 };
}

export interface ResumeBrowserCtx {
  baseUrl: string;
  session: string;
  projectId: string;
}

const COUNT_SELECTOR = '[data-testid="resume-turn-count"]';
const BROWSER_TIMEOUT_MS = 15_000;
const BROWSER_DETAIL_CHARS = 300;

/**
 * RA-972B1 (opt-in, RESUME_BROWSER=1): the seeded 44-row thread in Chromium.
 * Asserts only what the shipped UI produces — the banner's counted label, the
 * paged button, the first row's stored text, and the seeded value-check card's
 * disabled state. `null` = pass; a string = the one-line failure. Playwright is
 * imported dynamically so the default browser-free run never loads it.
 */
export async function ra972B1(ctx: ResumeBrowserCtx): Promise<string | null> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (err) {
    return `Chromium unavailable: @playwright/test did not load — ${String(err)}`;
  }
  const browser = await chromium.launch(
    process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
  );
  try {
    const context = await browser.newContext({ baseURL: ctx.baseUrl });
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: ctx.session, url: ctx.baseUrl },
    ]);
    const page = await context.newPage();
    await page.goto(`/ai-assistant?projectId=${encodeURIComponent(ctx.projectId)}&intent=resume`);

    const count = page.locator(COUNT_SELECTOR).first();
    const readCount = async (): Promise<string> => (await count.textContent()) ?? "";
    const waitCount = async (want: string): Promise<boolean> => {
      try {
        await page.waitForFunction(
          ([sel, text]) => document.querySelector(sel)?.textContent?.trim() === text,
          [COUNT_SELECTOR, want] as [string, string],
          { timeout: BROWSER_TIMEOUT_MS },
        );
        return true;
      } catch {
        return false;
      }
    };
    try {
      await count.waitFor({ state: "visible", timeout: BROWSER_TIMEOUT_MS });
    } catch (err) {
      const shown = (await page.locator("body").innerText().catch(() => ""))
        .slice(0, BROWSER_DETAIL_CHARS);
      const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
      return `resume-turn-count not visible (${why}); page: ${shown}`;
    }
    const initial = await readCount();
    if (initial.trim() !== "18 of 42 turns shown") {
      return `initial count expected "18 of 42 turns shown", got ${JSON.stringify(initial)}`;
    }

    const priorTurns = page.getByRole("button", { name: "View prior turns" });
    if ((await priorTurns.count()) === 0) return 'initial page has no "View prior turns" button';
    await priorTurns.click();
    if (!(await waitCount("38 of 42 turns shown"))) {
      return `after first click expected "38 of 42 turns shown", got ${JSON.stringify(await readCount())}`;
    }
    if ((await priorTurns.count()) === 0) {
      return "button gone after the first click (expected a second older page)";
    }
    await priorTurns.click();
    if (!(await waitCount("42 turns"))) {
      return `after second click expected "42 turns", got ${JSON.stringify(await readCount())}`;
    }
    if ((await priorTurns.count()) !== 0) return "button still present after the last page";

    try {
      await page
        .getByText("Turn 1 message", { exact: true })
        .first()
        .waitFor({ state: "visible", timeout: BROWSER_TIMEOUT_MS });
    } catch {
      return 'first turn "Turn 1 message" is not visible after paging to the start';
    }

    const card = page.locator('[data-testid="override-confirmation-card"]').first();
    try {
      await card.waitFor({ state: "attached", timeout: BROWSER_TIMEOUT_MS });
    } catch {
      return "override-confirmation-card is not present after the reload";
    }
    const answered = await card.getAttribute("data-answered");
    if (answered !== "true") {
      return `card data-answered=${JSON.stringify(answered)}, expected "true"`;
    }
    for (const id of ["override-confirm-use", "override-confirm-keep"]) {
      if (!(await page.getByTestId(id).first().isDisabled())) {
        return `${id} is enabled, expected disabled`;
      }
    }
    return null;
  } finally {
    await browser.close();
  }
}
