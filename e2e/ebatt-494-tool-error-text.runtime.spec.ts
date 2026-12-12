/**
 * EBATT-494 §8.A runtime acceptance (Sprint 1, FINAL) — proves, in a REAL
 * browser against a REAL Workers preview rather than a jsdom mock, that a failed
 * tool call surfaces the AI SDK's actual message instead of the literal
 * "Unknown error".
 *
 * WHY A BROWSER PROBE AND NOT AN HTTP ONE. This defect is a pure client-side
 * React render: the string is produced by the client bundle AFTER an SSE frame is
 * parsed. No browser-free same-origin HTTP probe can observe it — an HTTP
 * assertion here would pass identically before and after the fix, which is worse
 * than no probe. It is therefore deliberately NOT added to the fail-loud
 * `e2e-runtime-acceptance.yml` job, and that is stated rather than worked around.
 *
 * DETERMINISM WITHOUT AN LLM. EBATT-427's A3 leg is opt-in and billable because
 * it drives a real model turn to render a ToolResultCard. This file does not:
 * it intercepts the chat transport with `page.route` and fulfils the POST with a
 * hand-written UI message stream carrying an errored tool part. No model is
 * called, no D1 row is touched, no quota is spent, and the outcome is fixed. The
 * REAL client bundle served by the REAL Workers preview still does the parsing
 * and the rendering — which is the part §8.A exists to prove.
 *
 * The stub's frames are not invented. Every field was verified against the
 * installed `UIMessageChunk` union in `node_modules/ai/dist/index.d.ts` at
 * ai@6.0.69 (`start`, `tool-input-available`, `tool-output-error`, `finish`), as
 * was the part-level `ToolUIPart` `output-error` variant the source fix depends
 * on (`output?: never`, `errorText: string`).
 *
 *   §8.A A1 — the error card renders at all: `error-card-shell` becomes visible.
 *   §8.A A2 — its text CONTAINS the SDK's real message.
 *   §8.A A3 — its text does NOT contain "Unknown error". This is the assertion
 *             that is RED before Sprint 1 and green after; A1/A2 alone would
 *             pass on a card that rendered the wrong string.
 *
 * ─── STATED LIMITATION — do not report this as a merge gate ─────────────────
 *
 * `e2e-runtime-browser.yml` is, by the repo's own design, path-filtered,
 * best-effort and NEVER a required context. This probe is EVIDENCE, not a gate.
 * The merge gate for EBATT-494 is the jsdom suite
 * `src/__tests__/components/chat-message-tool-error.test.tsx` (T1–T6) in
 * `unit-tests.yml`. Neither is more than it is.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * `playwright.preview.config.ts`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). A `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing. A run where every case SKIPPED is
 * not an acceptance.
 *
 * Filename must end exactly `.runtime.spec.ts` or `testMatch` in
 * `playwright.preview.config.ts` never collects it — silently.
 *
 * Comment discipline: other files are referenced by SYMBOL and CONTENT, never by
 * line number — prior reviews landed findings on comments whose cited line the
 * same commit invalidated.
 */
import { test, expect } from "@playwright/test";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const AI_PATH = "/ai-assistant";
const CHAT_ROUTE_GLOB = "**/api/v1/ai/chat";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** The message the SDK would carry on a genuine NoSuchToolError — the #961/P03 case. */
const EXPECTED_MESSAGE =
  "NoSuchToolError: Model tried to call unavailable tool 'interpretProjectDocument'.";

/** The pre-EBATT-494 string. Its ABSENCE is the load-bearing assertion. */
const DEFECT_STRING = "Unknown error";

/** `ToolCardShell` emits `${testIdPrefix}-shell`; `ErrorCard` passes "error-card". */
const ERROR_CARD_TESTID = "error-card-shell";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

/**
 * A hand-written AI SDK v6 UI message stream whose single tool call ends in
 * `tool-output-error`. Frame shapes verified against the installed
 * `UIMessageChunk` union (ai@6.0.69); `errorText` is a sibling of `toolCallId`,
 * never nested under an `output` key — that is the whole point of the defect.
 */
const UI_MESSAGE_STREAM = [
  `data: ${JSON.stringify({ type: "start", messageId: "m_ebatt494" })}\n\n`,
  `data: ${JSON.stringify({
    type: "tool-input-available",
    toolCallId: "call_1",
    toolName: "interpretProjectDocument",
    input: {},
  })}\n\n`,
  `data: ${JSON.stringify({
    type: "tool-output-error",
    toolCallId: "call_1",
    errorText: EXPECTED_MESSAGE,
  })}\n\n`,
  `data: ${JSON.stringify({ type: "finish" })}\n\n`,
  "data: [DONE]\n\n",
].join("");

test("[§8.A] a failed tool call shows the SDK's real message, not \"Unknown error\"", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(180_000);

  // DELIBERATELY ANONYMOUS — do NOT seed `E2E_SESSION_COOKIE` into this context.
  // `AiAssistantClient` computes `showResumeSurface = authState ===
  // "authenticated" && !hasProject`, and `hasProject` is false on a bare
  // `/ai-assistant` (no `?projectId=`, and no `ProjectContextProvider` wraps this
  // route, so `useActiveProject()` returns null). An AUTHENTICATED visitor here
  // therefore gets `<ResumeSurface />`, never `<BatteryAssistant />`, and the
  // composer this probe types into never mounts. An anonymous visitor falls
  // through to the chat path by design (FR-wiz-6). Nothing here needs auth: the
  // chat transport is stubbed by `page.route` below, so no request reaches the
  // Worker, no model turn is spent and no thread row is written. The signup gate
  // is not in the way either — `requestSignupGate` fires only from explicit
  // result-card buttons, never from send.

  // Intercept BEFORE navigating so the stub is armed when the composer posts.
  // `playwright.preview.config.ts` sets `serviceWorkers: "block"`, without which
  // the app's SW would answer this same-origin /api/ GET-alike from its own scope
  // and silently bypass page.route (the EBATT-368 Sprint 6 trap).
  await page.route(CHAT_ROUTE_GLOB, async (route) => {
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        // Required by the SDK's transport to parse this as a UI message stream.
        "x-vercel-ai-ui-message-stream": "v1",
        "cache-control": "no-cache",
      },
      body: UI_MESSAGE_STREAM,
    });
  });

  const resp = await page.goto(AI_PATH);
  expect(resp, `GET ${AI_PATH} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${AI_PATH} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // `CosmicBatteryAssistant` labels the composer "Message Battery Assistant" and
  // the submit control "Send message"; both carry aria-labels precisely so they
  // stay addressable.
  const composer = page.getByLabel("Message Battery Assistant");
  await expect(composer).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  await composer.fill("Interpret the attached project document.");
  await page.getByRole("button", { name: "Send message" }).click();

  // A1 — the error card rendered at all.
  const errorCard = page.getByTestId(ERROR_CARD_TESTID);
  await expect(
    errorCard,
    `no error card rendered. The stubbed tool-output-error frame either never ` +
      `reached the client (check that page.route intercepted ${CHAT_ROUTE_GLOB} ` +
      `and that the x-vercel-ai-ui-message-stream header survived) or ` +
      `ToolResultCard routed the errored part somewhere other than ErrorCard — ` +
      `note the output-error branch MUST stay ahead of the \`output !== undefined\` ` +
      `check, or an errored part (which has no output) falls through to LoadingCard.`,
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  // A2 — it carries the SDK's real message.
  await expect(
    errorCard,
    `the error card rendered but without the SDK's message. The call site ` +
      `(CosmicChatMessage / LegacyChatMessage) is not forwarding the part's ` +
      `errorText, or ToolResultCard is not reading the prop.`,
  ).toContainText(EXPECTED_MESSAGE, { timeout: VISIBLE_TIMEOUT_MS });

  // A3 — THE assertion this file exists for. Red before EBATT-494, green after.
  await expect(
    errorCard,
    `the error card still reads "${DEFECT_STRING}" on the live edge. That is the ` +
      `EBATT-494 defect unfixed: ai@6 leaves \`output\` absent on an output-error ` +
      `part (\`output?: never\`) and puts the message on the part as \`errorText\`, ` +
      `so reading it off \`output\` can only ever yield this literal.`,
  ).not.toContainText(DEFECT_STRING);
});
