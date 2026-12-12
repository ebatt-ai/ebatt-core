/**
 * EBATT-972 §8.A runtime acceptance — legs RA-972a–f.
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. The chat-store and route suites
 * mock D1 and pin SQL text. This probe runs the REAL page loader against REAL
 * local SQLite and the REAL route against a booted Workers preview:
 *   RA-972a  loadActiveThreadPage(no before) on a 44-row thread → 25-44 ascending,
 *            hasOlder true, conversationTurns 42.
 *   RA-972b  before:25 → 5-24 with hasOlder true; before:5 → 1-4 with hasOlder false.
 *   RA-972c  the union of the three pages is 1-44 exactly once, and the real
 *            indexToolResults + assistantRowParts rebuild both cross-page tool
 *            cards (row 24 from row 25, row 40 from row 41).
 *   RA-972d  HTTP GET /api/v1/ai/threads/active?projectId=P1 as the fixture session
 *            returns 200 / 20 rows / hasOlder true / conversationTurns 42, and
 *            following `before` to the end yields the 44-row union with 42 turns.
 *   RA-972e  the checkpointed thread returns rows 31-40 only, hasOlder false,
 *            conversationTurns 10.
 *   RA-972f  GET /ai-assistant returns 200 (the client graph renders on the edge).
 *   RA-972B1 opt-in (RESUME_BROWSER=1): Chromium opens the seeded thread, pages to
 *            turn 1, and sees the seeded value-check card inert ("Answered", both
 *            buttons disabled). A8: row 41 carries the needsConfirmation output.
 *
 * LEG CLASSES (modelled on verify-ebatt-536-chat-tool-parts-runtime.ts):
 *   in-process + SQL (a–c) need only the local D1 file (node:sqlite).
 *   HTTP (d–f) need a booted preview. REQUIRE_HTTP_LEGS=1 → they MUST run and
 *   pass; unset → they run against a reachable preview, otherwise each prints a
 *   NOTE and is not recorded. The §8.A leg file sets the flag.
 *   RA-972B1 runs only with RESUME_BROWSER=1 (never in CI); it needs Chromium.
 * No model call anywhere. A failed seed records every leg FAIL and exits 1.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # fixture user + session
 *   npm run preview                                   # for the HTTP legs
 *   npm run verify -- ebatt-972-resume-paging-runtime
 *   RESUME_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-972-resume-paging-runtime
 */
import { loadActiveThreadPage, type AiMessageRow } from "../src/lib/ai/chat-store";
import { assistantRowParts, indexToolResults } from "../src/lib/ai/chat-turn-parts";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { localDb } from "./lib/ebatt-542-local-d1";
import { probeFetch, type ProbeResponse } from "./lib/probe-fetch";
import { createProbe, errorText } from "./lib/probe-kit";
import {
  CALL_CALC,
  CALL_INT,
  CONVERSATION_TURNS_P1,
  CONVERSATION_TURNS_P2,
  P1,
  P2,
  THROUGH_TURN_INDEX_P2,
  TOOL_CALC,
  TOOL_INT,
  TOTAL_TURNS_P1,
  cleanup,
  ra972B1,
  seedAll,
} from "./lib/ebatt-972-resume-legs";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const REQUIRE_HTTP_LEGS = process.env.REQUIRE_HTTP_LEGS === "1";
const RESUME_BROWSER = process.env.RESUME_BROWSER === "1";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
const PAGE = 20;
const READY_TIMEOUT_MS = 5_000;
const DETAIL_CHARS = 300;
/** Upper bound on `before` paging; the seed has three pages. */
const MAX_PAGES = 10;

const probe = createProbe("EBATT-972");

function note(message: string): void {
  console.log(`  NOTE  ${message}`);
}

function indices(rows: AiMessageRow[]): number[] {
  return rows.map((r) => r.turn_index);
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function equalNumbers(actual: number[], expected: number[]): boolean {
  return actual.length === expected.length && actual.every((n, i) => n === expected[i]);
}

interface ActiveResult {
  messages?: AiMessageRow[];
  hasOlder?: boolean;
  conversationTurns?: number;
}

function parseActive(res: ProbeResponse): ActiveResult | string {
  let body: { success?: boolean; result?: ActiveResult } | null;
  try {
    body = JSON.parse(res.text) as { success?: boolean; result?: ActiveResult };
  } catch {
    return `body is not JSON: ${res.text.slice(0, DETAIL_CHARS)}`;
  }
  if (!body?.success || !body.result) {
    return `envelope has no result: ${res.text.slice(0, DETAIL_CHARS)}`;
  }
  return body.result;
}

async function getActive(projectId: string, before?: number): Promise<ProbeResponse> {
  const suffix = before === undefined ? "" : `&before=${before}`;
  return probeFetch(
    `${BASE_URL}/api/v1/ai/threads/active?projectId=${encodeURIComponent(projectId)}${suffix}`,
    { method: "GET", headers: { cookie: COOKIE } },
    { retries: 0, label: `EBATT-972 GET threads/active ${before ?? "newest"}` },
  );
}

let previewReady: boolean | null = null;

async function previewUp(): Promise<boolean> {
  if (previewReady !== null) return previewReady;
  try {
    await probeFetch(
      `${BASE_URL}/ai-assistant`,
      { method: "GET", headers: { cookie: COOKIE } },
      { retries: 0, timeoutMs: READY_TIMEOUT_MS, label: "EBATT-972 preview readiness" },
    );
    previewReady = true;
  } catch {
    previewReady = false;
  }
  return previewReady;
}

/** Run an HTTP leg if a preview is reachable; otherwise note it (or fail, when required). */
async function httpLeg(id: string, label: string, fn: () => Promise<string | null>): Promise<void> {
  if (!(await previewUp())) {
    if (REQUIRE_HTTP_LEGS) probe.fail(id, `${label}: preview ${BASE_URL} unreachable`);
    else note(`${label}: preview ${BASE_URL} unreachable — leg not recorded`);
    return;
  }
  await probe.leg(id, fn);
}

async function main(): Promise<void> {
  try {
    seedAll();
  } catch (err) {
    const detail = `seed failed: ${errorText(err)}`;
    const ids = ["972a", "972b", "972c", "972d", "972e", "972f"];
    if (RESUME_BROWSER) ids.push("972B1");
    for (const id of ids) probe.fail(id, detail);
    probe.finish();
    return;
  }

  const db = localDb();

  await probe.leg("972a", async () => {
    const page = await loadActiveThreadPage(db, FIXTURE.tenantId, FIXTURE.userId, P1);
    if (!equalNumbers(indices(page.messages), range(TOTAL_TURNS_P1 - PAGE + 1, TOTAL_TURNS_P1))) {
      return `expected turns 25-44, got ${indices(page.messages).join(",")}`;
    }
    if (page.hasOlder !== true) return `hasOlder=${String(page.hasOlder)}, expected true`;
    if (page.conversationTurns !== CONVERSATION_TURNS_P1) {
      return `conversationTurns=${page.conversationTurns}, expected ${CONVERSATION_TURNS_P1}`;
    }
    return null;
  });

  await probe.leg("972b", async () => {
    const middle = await loadActiveThreadPage(db, FIXTURE.tenantId, FIXTURE.userId, P1, { before: 25 });
    if (!equalNumbers(indices(middle.messages), range(5, 24))) {
      return `before=25 expected turns 5-24, got ${indices(middle.messages).join(",")}`;
    }
    if (middle.hasOlder !== true) return `before=25 hasOlder=${String(middle.hasOlder)}, expected true`;
    const oldest = await loadActiveThreadPage(db, FIXTURE.tenantId, FIXTURE.userId, P1, { before: 5 });
    if (!equalNumbers(indices(oldest.messages), range(1, 4))) {
      return `before=5 expected turns 1-4, got ${indices(oldest.messages).join(",")}`;
    }
    if (oldest.hasOlder !== false) return `before=5 hasOlder=${String(oldest.hasOlder)}, expected false`;
    return null;
  });

  await probe.leg("972c", async () => {
    const newest = await loadActiveThreadPage(db, FIXTURE.tenantId, FIXTURE.userId, P1);
    const middle = await loadActiveThreadPage(db, FIXTURE.tenantId, FIXTURE.userId, P1, { before: 25 });
    const oldest = await loadActiveThreadPage(db, FIXTURE.tenantId, FIXTURE.userId, P1, { before: 5 });
    const union = [...oldest.messages, ...middle.messages, ...newest.messages];
    if (!equalNumbers(indices(union), range(1, TOTAL_TURNS_P1))) {
      return `union is not turns 1-44 exactly once: ${indices(union).join(",")}`;
    }
    const results = indexToolResults(union);
    const parts = (turn: number) =>
      assistantRowParts(union.find((r) => r.turn_index === turn)!.content_json, results);
    const hasTool = (turn: number, toolName: string): boolean =>
      parts(turn).some(
        (p) => (p as Record<string, unknown>).type === `tool-${toolName}` &&
          (p as Record<string, unknown>).state === "output-available",
      );
    const intPart = parts(24).find(
      (p) => (p as Record<string, unknown>).type === `tool-${TOOL_INT}`,
    ) as Record<string, unknown> | undefined;
    if (intPart?.toolCallId !== CALL_INT) return `row 24 lost ${CALL_INT}`;
    if (!hasTool(24, TOOL_INT)) return `row 24 did not rebuild tool-${TOOL_INT} output-available`;
    const calcPart = parts(40).find(
      (p) => (p as Record<string, unknown>).type === `tool-${TOOL_CALC}`,
    ) as Record<string, unknown> | undefined;
    if (calcPart?.toolCallId !== CALL_CALC) return `row 40 lost ${CALL_CALC}`;
    if (!hasTool(40, TOOL_CALC)) return `row 40 did not rebuild tool-${TOOL_CALC} output-available`;
    if ((calcPart.output as Record<string, unknown> | undefined)?.needsConfirmation !== true) {
      return "row 40's tool output is not a needsConfirmation value check";
    }
    return null;
  });

  await probe.leg("972e", async () => {
    const page = await loadActiveThreadPage(
      db, FIXTURE.tenantId, FIXTURE.userId, P2,
    );
    const expected = range(THROUGH_TURN_INDEX_P2 + 1, THROUGH_TURN_INDEX_P2 + 10);
    if (!equalNumbers(indices(page.messages), expected)) {
      return `checkpointed page expected ${expected.join(",")}, got ${indices(page.messages).join(",")}`;
    }
    if (page.hasOlder !== false) return `hasOlder=${String(page.hasOlder)}, expected false`;
    if (page.conversationTurns !== CONVERSATION_TURNS_P2) {
      return `conversationTurns=${page.conversationTurns}, expected ${CONVERSATION_TURNS_P2}`;
    }
    return null;
  });

  await httpLeg("972d", "RA-972d", async () => {
    const first = await getActive(P1);
    if (first.status !== 200) {
      return `GET threads/active ${first.status}: ${first.text.slice(0, DETAIL_CHARS)}`;
    }
    const firstPage = parseActive(first);
    if (typeof firstPage === "string") return firstPage;
    if ((firstPage.messages?.length ?? 0) !== PAGE) {
      return `first page has ${firstPage.messages?.length ?? 0} rows, expected ${PAGE}`;
    }
    if (firstPage.hasOlder !== true) return `hasOlder=${String(firstPage.hasOlder)}, expected true`;
    if (firstPage.conversationTurns !== CONVERSATION_TURNS_P1) {
      return `conversationTurns=${firstPage.conversationTurns}, expected ${CONVERSATION_TURNS_P1}`;
    }

    const union: AiMessageRow[] = [...(firstPage.messages ?? [])];
    let hasOlder = firstPage.hasOlder === true;
    let pages = 1;
    while (hasOlder && pages <= MAX_PAGES) {
      const oldest = union.reduce((min, r) => Math.min(min, r.turn_index), Number.POSITIVE_INFINITY);
      const res = await getActive(P1, oldest);
      if (res.status !== 200) {
        return `GET threads/active?before=${oldest} ${res.status}: ${res.text.slice(0, DETAIL_CHARS)}`;
      }
      const page = parseActive(res);
      if (typeof page === "string") return page;
      union.push(...(page.messages ?? []));
      hasOlder = page.hasOlder === true;
      pages += 1;
    }
    if (hasOlder) return `hasOlder still true after ${MAX_PAGES} pages`;
    const seen = indices(union).sort((a, b) => a - b);
    if (!equalNumbers(seen, range(1, TOTAL_TURNS_P1))) {
      return `union is not turns 1-44 exactly once: ${seen.join(",")}`;
    }
    const turns = union.filter((r) => r.role === "user" || r.role === "assistant").length;
    if (turns !== CONVERSATION_TURNS_P1) {
      return `union has ${turns} user+assistant rows, expected ${CONVERSATION_TURNS_P1}`;
    }
    return null;
  });

  await httpLeg("972f", "RA-972f", async () => {
    const res = await probeFetch(
      `${BASE_URL}/ai-assistant`,
      { method: "GET", headers: { cookie: COOKIE } },
      { retries: 0, label: "EBATT-972 GET /ai-assistant" },
    );
    if (res.status !== 200) return `GET /ai-assistant ${res.status}`;
    return null;
  });

  if (RESUME_BROWSER) {
    await httpLeg("972B1", "RA-972B1", () =>
      ra972B1({ baseUrl: BASE_URL, session: FIXTURE.sessionId, projectId: P1 }),
    );
  }

  try {
    cleanup();
  } catch (err) {
    note(`cleanup failed: ${errorText(err)}`);
  }

  probe.finish();
}

void main();
