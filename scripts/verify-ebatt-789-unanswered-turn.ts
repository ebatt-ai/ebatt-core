/**
 * EBATT-789 §8.A Runtime Acceptance — an unanswered chat turn reads as unanswered, and a retried
 * turn is stored once (PRD A3).
 *
 * Why: the chat route stores the user's turn before the stream and the reply only in onFinish,
 * which never runs when the tab closes mid-reply, so the stored thread ends on the user's question.
 * Sprint 1 makes the route recognise a resent unanswered turn (`repeatsStoredTail`) and store it
 * once; Sprint 2 marks the turn in both Assistants (UnansweredTurnNotice, Retry). This probe proves
 * the stored state, the marker and the retry path on a real opennext/workerd preview with local D1.
 * RA-789c/d and RA-789B1/B2 are the only runtime proof of the dedupe and the marker; s/a/b/z alone
 * do not prove either.
 *
 * Legs (each prints `PASS  RA-789x` / `FAIL  RA-789x`; exit 1 on any FAIL or when no leg ran):
 *   RA-789s  route.ts contains `repeatsStoredTail(` and not `consumeStream(` (finishing a reply in
 *            the background is the owner's decision; whoever adds it updates this leg), and both
 *            CosmicBatteryAssistant.tsx and LegacyBatteryAssistant.tsx render `<UnansweredTurnNotice`.
 *            Fails on a revert of the retry check or of either variant's marker, or on the unbuilt
 *            half appearing unannounced.
 *   RA-789a  GET /api/v1/ai/threads/active?projectId=P → 200; its user/assistant rows end on U and
 *            the real endsOnUnansweredTurn is true. Fails if the API stops returning the trailing
 *            user row, or the predicate is wrong.
 *   RA-789b  the same for Q → ends on the assistant row, endsOnUnansweredTurn false. Fails on a
 *            predicate that marks every thread.
 *   RA-789B1 opt-in (RA789_BROWSER=1, Chromium): Cosmic /ai-assistant?projectId=P&intent=resume shows
 *            the marker with Retry; one click sends one chat request (aborted in the browser) whose
 *            last message is U for P; T still holds 1 user row. Fails on a missing marker, or a
 *            Retry that sends nothing, twice, or another turn.
 *   RA-789B2 opt-in (RA789_BROWSER=1, Chromium): the same page with the `ui=legacy` cookie shows the
 *            Legacy marker with Retry (no click). Fails on a missing marker or the wrong variant.
 *   RA-789c  opt-in (RA789_DUMMY_KEY=1): POST /api/v1/ai/chat with projectId P and the U UI message
 *            → 200 SSE with one error frame (the provider's 401); T then holds exactly 1 user row
 *            at turn_index 1 and total_turns equals T's row count. Fails when the route stores the
 *            resent turn again.
 *   RA-789d  opt-in (RA789_DUMMY_KEY=1): the same POST to Q with a different text → R's user rows
 *            go from 1 to 2. Fails on a dedupe that drops every user turn.
 *   RA-789z  cleanup: deletes T, R (feedback, checkpoints, messages, threads) and P, Q; 0 remain.
 * Unset opt-ins print `NOTE  RA-789<x> NOT EXERCISED`, which is not a pass.
 *
 * NEVER SELF-SKIPS: a missing E2E_SESSION_COOKIE fails RA-789a, b and z (RA-789s still runs).
 * ORDER: B1/B2 run before c/d, because RA-789c posts U to P and may add rows to T.
 * ISOLATION: fixed ids P, Q, T, R owned by FIXTURE.userId; leftovers of those ids are cleared
 * before the seed, and cleanup runs only when this run seeded. RATE BUDGET: RA-789c and d are 2
 * chat requests (the chat route's per-user window is 10 per minute, in memory); no paced write
 * route is called. NO MODEL CALL: RA-789c/d send nothing unless every ANTHROPIC_API_KEY in the
 * preview's env files is the EBATT-544 dummy key, which the provider refuses with 401. B1/B2 abort
 * every chat request in the browser (scripts/lib/ebatt-789-unanswered-browser-leg.ts).
 *
 * Usage (local D1 migrated, `npm run preview -- --port 8788`):
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-789-unanswered-turn
 * Opt-in, on a preview whose .dev.vars holds ANTHROPIC_API_KEY=ra-544-not-an-api-key:
 *   RA789_DUMMY_KEY=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-789-unanswered-turn
 * Opt-in browser legs (Chromium; `npx playwright install chromium` if absent):
 *   RA789_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-789-unanswered-turn
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import {
  P, Q, R, T, U_MESSAGE, countsText, deleteOwnRows, dummyKeyPrecondition, seedRows, seedTurns,
  threadCounts, uiUserMessage,
} from "./lib/ebatt-789-unanswered-legs";
import { ra789B1, ra789B2 } from "./lib/ebatt-789-unanswered-browser-leg";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { endsOnUnansweredTurn } from "../src/lib/ai/unanswered-turn";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const DUMMY_KEY = process.env.RA789_DUMMY_KEY === "1";
const BROWSER = process.env.RA789_BROWSER === "1";

const HTTP_OK = 200;
/** RA-789c/d wait for the whole SSE body: the provider's 401 arrives inside the stream. */
const CHAT_TIMEOUT_MS = 60_000;
const ROUTE_FILE = "src/app/api/v1/ai/chat/route.ts";
const VARIANT_FILES = ["src/components/ai/CosmicBatteryAssistant.tsx", "src/components/ai/LegacyBatteryAssistant.tsx"];
const D_TEXT = "EBATT-789 RA: a different question about a 24 V bank";
const LEG_IDS = ["789a", "789b", "789z"];
const NOTE_SUFFIX = "NOT EXERCISED (set RA789_DUMMY_KEY=1; needs a preview started with ANTHROPIC_API_KEY=ra-544-not-an-api-key in .dev.vars)";

const probe = createProbe("EBATT-789");
const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

/** Untyped wire JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;

/** RA-789s: the retry check is wired, and the deferred background read is not. */
function sourceLeg(): void {
  const src = readFileSync(join(process.cwd(), ROUTE_FILE), "utf-8");
  const failed: string[] = [];
  if (!src.includes("repeatsStoredTail(")) failed.push("route.ts does not call repeatsStoredTail(");
  if (src.includes("consumeStream(")) failed.push("route.ts contains consumeStream( (owner decision; update RA-789s with it)");
  for (const file of VARIANT_FILES) {
    if (!readFileSync(join(process.cwd(), file), "utf-8").includes("<UnansweredTurnNotice")) failed.push(`${file} does not render <UnansweredTurnNotice`);
  }
  probe.check("789s", failed.length === 0, failed.join("; ") || "retry check wired, no background read, both variants mark the turn");
}

/** RA-789a/b: the stored thread through the rehydrate API, read with the real predicate. */
async function activeThreadLeg(projectId: string, expectUnanswered: boolean, uRowId: string): Promise<LegVerdict> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/ai/threads/active?projectId=${encodeURIComponent(projectId)}`,
    { method: "GET", headers: { cookie } },
    { retries: 0, label: "EBATT-789 GET threads/active" },
  );
  let messages: Json[] = [];
  try {
    const parsed = (JSON.parse(res.text) as Json)?.result?.messages;
    messages = Array.isArray(parsed) ? (parsed as Json[]) : [];
  } catch {
    // A non-JSON body (an HTML error page): the verdict below reports the status and the counts.
    messages = [];
  }
  const turns = messages.filter((m) => m.role === "user" || m.role === "assistant") as { id: string; role: string }[];
  const last = turns[turns.length - 1];
  const failed: string[] = [];
  if (res.status !== HTTP_OK) failed.push(`status ${res.status}`);
  if (endsOnUnansweredTurn(turns) !== expectUnanswered) failed.push(`endsOnUnansweredTurn ${!expectUnanswered}`);
  if (expectUnanswered && last?.id !== uRowId) failed.push("last row is not U");
  if (!expectUnanswered && last?.role !== "assistant") failed.push("last row is not the assistant's");
  if (failed.length === 0) return null;
  return `${failed.join("; ")} (rows=${turns.length} last role=${String(last?.role)})`;
}

/** The JSON `data:` frames of an SSE body, without the closing `[DONE]`. */
function sseFrames(text: string): Json[] {
  const frames: Json[] = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice("data:".length).trim();
    if (data === "[DONE]") continue;
    try {
      frames.push(JSON.parse(data) as Json);
    } catch {
      // A non-JSON frame is not one the UI stream protocol sends; the verdict reads the JSON ones.
      continue;
    }
  }
  return frames;
}

/** One chat turn on a dummy-key preview; returns the status and the number of error frames. */
async function postChat(projectId: string, message: unknown, label: string): Promise<{ status: number; errors: number }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/ai/chat`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ projectId, messages: [message] }),
    },
    // retries: 0, a non-idempotent POST (probe-fetch.ts:44-47).
    { retries: 0, timeoutMs: CHAT_TIMEOUT_MS, label },
  );
  return { status: res.status, errors: sseFrames(res.text).filter((f) => f.type === "error").length };
}

/** RA-789c: resending U stores no second user row. */
async function retryLeg(): Promise<LegVerdict> {
  const { status, errors } = await postChat(P, U_MESSAGE, "EBATT-789 RA-789c");
  const c = threadCounts(T);
  const failed: string[] = [];
  if (status !== HTTP_OK) failed.push(`status ${status}`);
  if (errors !== 1) failed.push(`${errors} error frame(s)`);
  if (c.user !== 1) failed.push(`${c.user} user row(s)`);
  if (c.userTurnIndexes[0] !== 1) failed.push(`user turn_index ${String(c.userTurnIndexes[0])}`);
  if (c.totalTurns !== c.rows) failed.push("total_turns differs from the row count");
  return failed.length === 0 ? null : `${failed.join("; ")} (${countsText(c)})`;
}

/** RA-789d: a different text after a reply is still stored. */
async function newTurnLeg(): Promise<LegVerdict> {
  const before = threadCounts(R).user;
  const { status, errors } = await postChat(Q, uiUserMessage("ra-789-d", D_TEXT), "EBATT-789 RA-789d");
  const after = threadCounts(R);
  const failed: string[] = [];
  if (status !== HTTP_OK) failed.push(`status ${status}`);
  if (errors !== 1) failed.push(`${errors} error frame(s)`);
  if (before !== 1 || after.user !== 2) failed.push(`user rows ${before} -> ${after.user}`);
  return failed.length === 0 ? null : `${failed.join("; ")} (${countsText(after)})`;
}

/** RA-789B1/B2, opt-in; they need T to still end on U, so they run before RA-789c. */
async function browserLegs(): Promise<void> {
  if (!BROWSER) {
    console.log("NOTE  RA-789B1 NOT EXERCISED (set RA789_BROWSER=1; Chromium)");
    console.log("NOTE  RA-789B2 NOT EXERCISED (set RA789_BROWSER=1; Chromium)");
    return;
  }
  const ctx = { baseUrl: BASE_URL, session: SESSION };
  await probe.leg("789B1", () => ra789B1(ctx));
  await probe.leg("789B2", () => ra789B2(ctx));
}

/** RA-789c/d, opt-in; with the precondition unmet both FAIL and nothing is sent. */
async function optInLegs(): Promise<void> {
  if (!DUMMY_KEY) {
    console.log(`NOTE  RA-789c ${NOTE_SUFFIX}`);
    console.log(`NOTE  RA-789d ${NOTE_SUFFIX}`);
    return;
  }
  const unmet = dummyKeyPrecondition();
  if (unmet) {
    probe.fail("789c", unmet);
    probe.fail("789d", unmet);
    return;
  }
  await probe.leg("789c", retryLeg);
  await probe.leg("789d", newTurnLeg);
}

let seeded = false;

async function legs(): Promise<void> {
  deleteOwnRows();
  // Set before the INSERTs: the line above removed every leftover of the fixed ids, so from here
  // each row under P, Q, T or R is this run's, and a half-failed seed is still cleaned up.
  seeded = true;
  const { t, r } = seedRows();
  const uRowId = await seedTurns(t, r);
  await probe.leg("789a", () => activeThreadLeg(P, true, uRowId));
  await probe.leg("789b", () => activeThreadLeg(Q, false, uRowId));
  await browserLegs();
  await optInLegs();
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-789 an unanswered turn is marked and a retried turn stored once, against ${BASE_URL}`);
  sourceLeg();
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const id of BROWSER ? [...LEG_IDS, "789B1", "789B2"] : LEG_IDS) probe.fail(id, detail);
    return;
  }
  try {
    await legs();
  } catch (err) {
    // A seed failure: the legs that had not run yet fail here rather than vanish from the tally.
    probe.fail("789-seed", `seed or leg setup failed: ${errorText(err)}`);
  } finally {
    try {
      if (seeded) {
        const remaining = deleteOwnRows();
        probe.check("789z", remaining === 0, `${remaining} row(s) remain for P, Q, T, R`);
      } else {
        probe.fail("789z", "nothing seeded, nothing to clean up");
      }
    } catch (err) {
      // Recorded, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      probe.fail("789z", `cleanup failed: ${errorText(err)}`);
    }
  }
}

main()
  .catch((err: unknown) => probe.fail("789-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
