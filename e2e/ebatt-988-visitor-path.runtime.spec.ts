/**
 * EBATT-988 §8.A Sprint 1 — cases 1 and 2 of the visitor-to-customer path, driven in a real browser
 * against a real Workers preview.
 *
 * Case 1: a signed-out visitor sees the header Assistant link, reaches `/ai-assistant` with a 2xx
 * response, and gets the anonymous shell (notice + composer) with no dialog open.
 * Case 2: the first signed-out message sets the `ebatt_anon_sid` cookie, and because the preview
 * binds a DUMMY Anthropic key the provider refuses the call and eBatt's own failure sentence renders
 * in a fault toast — no model reply, no provider error text.
 *
 * Self-skips unless the Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * `playwright.preview.config.ts`) or an external preview URL is supplied (`E2E_PREVIEW_BASE_URL`).
 */
import { test, expect } from "@playwright/test";
import {
  AI_PATH,
  ANON_COOKIE_NAME,
  APPROVE_TIMEOUT_MS,
  RUNTIME_CONFIG_ACTIVE,
  SKIP_REASON,
  sendChatMessage,
} from "./fixtures/visitor-path";

test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);

/** ebatt's own words for a provider auth failure and for an unclassifiable one (`FAILURE_SENTENCES`). */
const PROVIDER_AUTH_SENTENCE =
  "eBatt's AI service is misconfigured, so this request could not be processed. The fault is on eBatt's side, not in your document or message.";
const UNKNOWN_SENTENCE =
  "eBatt could not complete this request and could not tell why. Try again in a few minutes.";
const ANON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGE = "What is a safe depth of discharge for a VRLA battery?";

/**
 * The fault toast, not Next's empty route announcer: both carry `role="alert"`, but only the toast
 * carries eBatt's sentence (the toast's label is CSS-uppercased, so match the DOM text, not the
 * rendered casing).
 */
const FAULT_TOAST = /eBatt's AI service is misconfigured|eBatt could not complete this request/i;

test("[§8.A case 1] a signed-out visitor reaches the anonymous assistant from the header", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto("/");
  const assistantLink = page.getByRole("banner").getByRole("link", { name: "Assistant", exact: true });
  await expect(assistantLink).toBeVisible({ timeout: APPROVE_TIMEOUT_MS });

  // Next may serve `/ai-assistant` from a prefetched client payload, so the navigation response is
  // evidence when it exists, not a precondition (plan fallback F2). Probe leg 988header carries the
  // 2xx claim browser-free either way.
  const navigation = page
    .waitForResponse(
      (r) => r.request().method() === "GET" && new URL(r.url()).pathname === AI_PATH,
      { timeout: 15_000 },
    )
    .catch(() => null);

  await assistantLink.click();
  const response = await navigation;
  await page.waitForURL((url) => url.pathname === AI_PATH, { timeout: APPROVE_TIMEOUT_MS });
  if (response) {
    expect(response.status(), `GET ${AI_PATH} returned ${response.status()}`).toBeLessThan(400);
  }

  await expect(page.getByTestId("anonymous-chat-notice")).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });
  await expect(page.getByLabel("Message Battery Assistant")).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("[§8.A case 2] the first signed-out message sets the anon cookie and shows eBatt's fault line", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);

  const chatResponse = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/ai/chat",
    { timeout: APPROVE_TIMEOUT_MS },
  );
  await page.goto(AI_PATH);
  await sendChatMessage(page, MESSAGE);
  const response = await chatResponse;
  expect(response.status(), "the real chat route must answer with its streamed 200").toBe(200);

  const anon = (await context.cookies()).find((c) => c.name === ANON_COOKIE_NAME);
  expect(anon, `${ANON_COOKIE_NAME} was not set by the first signed-out message`).toBeDefined();
  expect(anon!.value, `${ANON_COOKIE_NAME} is not a UUID`).toMatch(ANON_UUID);
  expect(anon!.httpOnly, `${ANON_COOKIE_NAME} must be HttpOnly`).toBe(true);

  const toast = page.getByRole("alert").filter({ hasText: FAULT_TOAST });
  await expect(toast).toBeVisible({ timeout: APPROVE_TIMEOUT_MS });
  await expect(
    toast,
    "the fault toast did not carry eBatt's provider_auth/unknown sentence",
  ).toContainText(FAULT_TOAST);
  await expect(
    toast,
    "the provider's error text must never reach the browser",
  ).not.toContainText("x-api-key");

  // "No assistant reply is shown": the failure sentence occurs exactly once in the page, inside the
  // toast. A second occurrence would mean a chat bubble carried it as an assistant message. Read the
  // DOM text (textContent), not the rendered casing the toast's uppercase style produces.
  const toastText = (await toast.textContent()) ?? "";
  const sentence = [PROVIDER_AUTH_SENTENCE, UNKNOWN_SENTENCE].find((s) => toastText.includes(s));
  expect(sentence, `the toast did not carry a known failure sentence: ${toastText.slice(0, 300)}`)
    .toBeDefined();
  const bodyText = (await page.locator("body").textContent()) ?? "";
  const occurrences = bodyText.split(sentence!).length - 1;
  expect(occurrences, "the failure sentence must occur once (inside the toast)").toBe(1);
});
