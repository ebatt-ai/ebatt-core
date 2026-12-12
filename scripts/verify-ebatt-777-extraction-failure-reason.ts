/**
 * EBATT-777 §8.A Runtime Acceptance — a failed extraction says why (PRD A1).
 *
 * Why: the engine knew why a provider call failed (`extractionFailureCode`), then dropped that code
 * three times: the writer stored `{ error, phase }`, the upload hook passed only the status, and the
 * Assistant posted "…but extraction failed." Sprint 1 stores the code; Sprint 2 has the hook pass
 * eBatt's sentence for it (`failureNotice`) and both Assistants post it as "eBatt reported: …".
 * This probe proves it on a real opennext/workerd preview with local D1. No provider text reaches
 * the page (#1125).
 *
 * Legs (each prints `PASS  RA-777x` / `FAIL  RA-777x`; exit 1 on any FAIL or when no leg ran):
 *   RA-777a  a seeded error row `{ error, phase: "extraction", code: "provider_auth" }`:
 *            GET /api/v1/project-documents/<E>/status → 200, status "error", the stored shape comes
 *            back canonically equal and `storedFailureCode` reads provider_auth. Fails if the
 *            status route drops or renames the code.
 *   RA-777b  the real interpretProjectDocument on E over the read-only localEnv: failureCode
 *            provider_auth, failureMessage the provider_auth sentence, no provider text. Fails with
 *            Sprint 1's tool change reverted.
 *   RA-777F  opt-in (RA777_DUMMY_KEY=1): an upload through a dummy-key preview settles at "error"
 *            with the code stored (the RA-544F leg, reused; its detail text says "RA-544F"). Fails
 *            with Sprint 1's writer change reverted.
 *   RA-777B  opt-in (RA777_DUMMY_KEY=1 RA777_BROWSER=1, Chromium): the Cosmic Assistant posts the
 *            provider_auth sentence beside the Upload ID and it is on the page
 *            (scripts/lib/ebatt-777-browser-leg.ts). Fails with the hook or the Assistant reverted.
 *            It sends nothing unless RA-777F passed in this run (spec Amendment 3).
 *   RA-777C  opt-in (RA777_DUMMY_KEY=1): POST /api/v1/ai/chat as the fixture user, no projectId
 *            (no thread row, route.ts:372-376), one UI text message → 200 SSE with exactly one
 *            `type: "error"` frame whose errorText is the provider_auth sentence plus
 *            `Reference: <X-Request-Id>.`; no "An error occurred." and no provider text. Fails on
 *            the route without onError ("An error occurred."). Sends nothing unless RA-777F passed.
 *   RA-777z  cleanup: the browser leg's project Q, then every seeded or uploaded row; 0 remain.
 * Unset opt-ins print `NOTE  RA-777<x> NOT EXERCISED`, which is not a pass.
 *
 * NEVER SELF-SKIPS: a missing E2E_SESSION_COOKIE fails every always-run leg. ISOLATION: one seeded
 * project_document_uploads row owned by FIXTURE.userId, dated two hours back so it does not count
 * against the upload limit; RA-777B creates one project Q. Cleanup deletes only ids this run
 * recorded. RATE BUDGET: RA-777F and RA-777B make one upload each (5 per hour per user; 4 of 5 with
 * RA-544F/B in the same hour), RA-777B one project create, and RA-777C one chat request (the chat
 * route's per-user window is 10 per minute, in memory). NO BILLED CALL: the dummy key is refused
 * with 401, RA-777B aborts every chat request in the browser, and RA-777C's chat call is refused
 * with 401 for the dummy key.
 *
 * Usage (local D1 migrated, `npm run preview -- --port 8788`):
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-777-extraction-failure-reason
 * Opt-in, on a preview whose .dev.vars holds ANTHROPIC_API_KEY=ra-544-not-an-api-key:
 *   RA777_DUMMY_KEY=1 RA777_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-777-extraction-failure-reason
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { cleanup, sqlId } from "./lib/ebatt-539-local-d1";
import { canonical, localEnv, newLog, problems } from "./lib/ebatt-530-local-d1";
import { PROVIDER_TEXT, dummyKeyUploadLeg, seed } from "./lib/ebatt-544-extraction-legs";
import { ra777B } from "./lib/ebatt-777-browser-leg";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { createProjectDocumentTools } from "../src/lib/ai/tools/project-document-tools";
import {
  extractionFailedMessage,
  failureSentence,
  storedFailureCode,
} from "../src/lib/project-documents/extraction-failure";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const DUMMY_KEY = process.env.RA777_DUMMY_KEY === "1";
const BROWSER = process.env.RA777_BROWSER === "1";

const HTTP_OK = 200;
const PREVIEW_CHARS = 300;
/** RA-777C waits for the whole SSE body: the provider's 401 arrives inside the stream. */
const CHAT_TIMEOUT_MS = 60_000;
/** The AI SDK's onError default (ai@6.0.333 dist/index.mjs:9178): today's text, which RA-777C rejects. */
const DEFAULT_ERROR_TEXT = "An error occurred.";
/** `crypto.randomUUID().slice(0, 16)` (route.ts:153); hyphens included (spec Amendment 8). */
const REQUEST_ID_CHARS = 16;
const STORED = { error: extractionFailedMessage("provider_auth"), phase: "extraction", code: "provider_auth" };
const SENTENCE = failureSentence("provider_auth");
const LEG_IDS = ["777a", "777b", "777z"];

const probe = createProbe("EBATT-777");
const uploadIds: string[] = [];
const projectIds: string[] = [];

/** Untyped wire JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;

/** The real chat tool over the read-only local-D1 adapter (call shape: verify-ebatt-544 interpret()). */
async function interpret(uploadId: string): Promise<{ out: Json; issues: string[] }> {
  const log = newLog();
  const tool = createProjectDocumentTools(localEnv(log), FIXTURE.userId).interpretProjectDocument;
  if (!tool.execute) throw new Error("interpretProjectDocument has no execute");
  const out = (await tool.execute({ uploadId }, { toolCallId: "ra-777", messages: [] })) as Json;
  return { out, issues: problems(log) };
}

/** RA-777a: the stored code comes back through the edge /status route. */
async function statusLeg(uploadId: string): Promise<{ edge: Json | null; verdict: LegVerdict }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/project-documents/${encodeURIComponent(uploadId)}/status`,
    { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` } },
    { retries: 0, label: "RA-777a" },
  );
  let result: Json = {};
  try {
    result = ((JSON.parse(res.text) as Json)?.result ?? {}) as Json;
  } catch {
    // An HTML error page: the verdict below reports the status and text.
    result = {};
  }
  const params: unknown = result.extractedParams;
  const ok = res.status === HTTP_OK && result.status === "error"
    && storedFailureCode(params) === "provider_auth" && canonical(params) === canonical(STORED);
  if (ok) return { edge: params as Json, verdict: null };
  return { edge: null, verdict: `status route ${res.status} status=${String(result.status)} extractedParams=${JSON.stringify(params)} ${res.text.slice(0, PREVIEW_CHARS)}` };
}

/** RA-777b: the real tool returns the code and eBatt's sentence, never provider text. */
function interpretVerdict(id: string, out: Json, issues: string[], edge: Json | null): LegVerdict {
  const failed: string[] = [];
  if (out.failureCode !== "provider_auth") failed.push(`failureCode ${JSON.stringify(out.failureCode)}`);
  if (out.failureMessage !== SENTENCE) failed.push(`failureMessage ${JSON.stringify(out.failureMessage)}`);
  if (out.uploadId !== id) failed.push(`uploadId ${JSON.stringify(out.uploadId)}`);
  if (PROVIDER_TEXT.test(JSON.stringify(out))) failed.push("provider text in the tool output");
  if (issues.length > 0) failed.push(`localEnv problems: ${issues.join("; ")}`);
  if (failed.length === 0) return null;
  return `${failed.join(" ")} (RA-777a edge ${edge ? "ok" : "missing"})`;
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

/**
 * The SSE body without the protocol's closing `data: [DONE]` line, which PROVIDER_TEXT's
 * minified-class-name branch (`[DONE]` then a newline) would match. Every other line is kept.
 */
function withoutDone(text: string): string {
  return text.split("\n").filter((line) => line.trim() !== "data: [DONE]").join("\n");
}

/** RA-777C: a refused chat turn's error frame carries eBatt's sentence and the request id. */
async function chatLeg(): Promise<LegVerdict> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/ai/chat`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
      // No projectId key: no thread row is written (route.ts:372-376), so there is nothing to clean up.
      body: JSON.stringify({ messages: [{ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: "RA-777C" }] }] }),
    },
    // retries: 0, a non-idempotent POST (probe-fetch.ts:44-47).
    { retries: 0, timeoutMs: CHAT_TIMEOUT_MS, label: "RA-777C" },
  );
  const requestId = res.headers.get("x-request-id") ?? "";
  const errors = sseFrames(res.text).filter((f) => f.type === "error");
  const failed: string[] = [];
  if (res.status !== HTTP_OK) failed.push(`status ${res.status}`);
  if (requestId.length !== REQUEST_ID_CHARS) failed.push(`X-Request-Id ${JSON.stringify(requestId)}`);
  if (errors.length !== 1) failed.push(`${errors.length} error frame(s)`);
  if (errors[0]?.errorText !== `${SENTENCE} Reference: ${requestId}.`) failed.push(`errorText ${JSON.stringify(errors[0]?.errorText)}`);
  if (res.text.includes(DEFAULT_ERROR_TEXT)) failed.push(`"${DEFAULT_ERROR_TEXT}" in the body`);
  if (PROVIDER_TEXT.test(withoutDone(res.text))) failed.push("provider text in the body");
  if (failed.length === 0) return null;
  return `${failed.join("; ")} body=${res.text.slice(0, PREVIEW_CHARS)}`;
}

/** The opt-in legs F, C and B, in that order; C and B send nothing unless F passed (Amendment 3). */
async function optInLegs(): Promise<void> {
  if (!DUMMY_KEY) {
    console.log("NOTE  RA-777F NOT EXERCISED (set RA777_DUMMY_KEY=1; needs a preview started with ANTHROPIC_API_KEY=ra-544-not-an-api-key in .dev.vars)");
    console.log("NOTE  RA-777C NOT EXERCISED (set RA777_DUMMY_KEY=1; needs a preview started with ANTHROPIC_API_KEY=ra-544-not-an-api-key in .dev.vars)");
    console.log("NOTE  RA-777B NOT EXERCISED (needs RA777_DUMMY_KEY=1 and RA777_BROWSER=1; Chromium, dummy-key preview)");
    return;
  }
  const fPassed = await probe.leg("777F", async (): Promise<LegVerdict> => {
    const [ok, detail] = await dummyKeyUploadLeg({ baseUrl: BASE_URL, session: SESSION, track: (id) => uploadIds.push(id), interpret });
    return ok ? null : detail;
  });
  if (fPassed) await probe.leg("777C", chatLeg);
  else probe.fail("777C", "dummy-key precondition not met (RA-777F did not pass)");
  if (!BROWSER) {
    console.log("NOTE  RA-777B NOT EXERCISED (needs RA777_DUMMY_KEY=1 and RA777_BROWSER=1; Chromium, dummy-key preview)");
    return;
  }
  if (!fPassed) {
    probe.fail("777B", "dummy-key precondition not met (RA-777F did not pass)");
    return;
  }
  const trackUpload = (id: string): void => {
    if (!uploadIds.includes(id)) uploadIds.push(id);
  };
  await probe.leg("777B", () => ra777B({ baseUrl: BASE_URL, session: SESSION, trackProject: (id) => projectIds.push(id), trackUpload }));
}

async function legs(): Promise<void> {
  const E = crypto.randomUUID();
  sqlId(E);
  uploadIds.push(E); // recorded before the insert, so cleanup covers a half-failed seed
  let edge: Json | null = null;
  await probe.leg("777a", async (): Promise<LegVerdict> => {
    seed(E, "777a", "error", "general", STORED);
    const res = await statusLeg(E);
    edge = res.edge;
    return res.verdict;
  });
  await probe.leg("777b", async (): Promise<LegVerdict> => {
    const { out, issues } = await interpret(E);
    return interpretVerdict(E, out, issues, edge);
  });
  await optInLegs();
}

/** RA-777z: the browser leg's project Q and every seeded or uploaded row. */
function cleanupLeg(): void {
  const remaining = cleanup(projectIds, uploadIds);
  probe.check("777z", remaining === 0, `${remaining} row(s) remain for ${projectIds.length} project(s), ${uploadIds.length} upload(s)`);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-777 a failed extraction says why, against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const id of LEG_IDS) probe.fail(id, detail);
    return;
  }
  try {
    await legs();
  } finally {
    try {
      cleanupLeg();
    } catch (err) {
      // Recorded, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      probe.fail("777z", `cleanup failed: ${errorText(err)}`);
    }
  }
}

main()
  .catch((err: unknown) => probe.fail("777-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
