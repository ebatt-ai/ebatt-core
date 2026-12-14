/**
 * EBATT-988 §8.A Sprint 2 — cases 6 and 7 in one continuous journey.
 *
 * Case 6: a signed-out visitor sends one message (container loading card), asks to save, is sent
 * through the real sign-up and e-mail verification, and lands back on `/ai-assistant` with the draft
 * restored on that same page load (amendment A2 — no second navigation; the draft restores once and
 * is cleared). The card then offers "Save to Project" instead of "Sign up to save".
 * Case 7: the real Save route writes exactly one `PRJ-` project and one `CONTAINER` document for the
 * user into local D1 — read back with `runSqlite`, not asserted from the UI alone.
 *
 * Self-skips unless the Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * `playwright.preview.config.ts`) or an external preview URL is supplied (`E2E_PREVIEW_BASE_URL`).
 * The preview must carry the Turnstile always-pass TEST pair and `.dev.vars` must pin the n8n webhook
 * (amendment A4) or this spec refuses to submit a sign-up.
 */
import { test, expect } from "@playwright/test";
import {
  AI_PATH,
  APPROVE_TIMEOUT_MS,
  RUNTIME_CONFIG_ACTIVE,
  SIGNUP_PATH,
  SKIP_REASON,
  assertLocalPreview,
  assertPreviewWebhookPinned,
  cleanupByEmail,
  fillSignupForm,
  sendChatMessage,
  stubContainerCard,
  submitSignupAndWaitForSuccess,
  verificationTokenFor,
  verifyAndAdoptSession,
} from "./fixtures/visitor-path";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../scripts/lib/probe-sql";

test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);

const E2E_EMAIL = "e2e-988-roundtrip@e2e.test";
const USER_MESSAGE = "What is a safe depth of discharge for a VRLA battery?";
const SAVED_TEXT = /Saved as .+ Rev [A-Z]/;

test.beforeAll(() => {
  if (!RUNTIME_CONFIG_ACTIVE) return;
  cleanupByEmail(E2E_EMAIL);
});

test.afterAll(() => {
  if (!RUNTIME_CONFIG_ACTIVE) return;
  cleanupByEmail(E2E_EMAIL);
});

test("[§8.A case 6-7] the draft survives a real sign-up and the restored card saves to the project", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(180_000);
  assertLocalPreview(baseURL);
  assertPreviewWebhookPinned();

  await stubContainerCard(page);
  await page.goto(AI_PATH);
  await sendChatMessage(page, USER_MESSAGE);

  const signupCta = page.getByRole("button", { name: "Sign up to save" });
  await expect(signupCta).toBeVisible({ timeout: APPROVE_TIMEOUT_MS });
  await signupCta.click();

  await expect(page.getByRole("heading", { name: "Sign up to save your work" })).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });
  await page.getByRole("link", { name: "Create free account" }).click();
  await page.waitForURL((url) => url.pathname === SIGNUP_PATH, { timeout: APPROVE_TIMEOUT_MS });

  await fillSignupForm(page, { email: E2E_EMAIL });
  await submitSignupAndWaitForSuccess(page);
  // Drain SignupClient's 2 s `router.push` to /auth/verify before navigating to the token URL.
  await page.waitForURL((url) => url.pathname === "/auth/verify", {
    timeout: APPROVE_TIMEOUT_MS,
  });

  const token = verificationTokenFor(E2E_EMAIL);
  // Amendment A2: exactly /ai-assistant. The draft restores on this load and is then cleared, so
  // there is no second navigation.
  await verifyAndAdoptSession(page, context, baseURL, token, AI_PATH);

  // Amendment A3: the restored draft must be visible after the first project activates. If it is
  // missing, fail here with the page snapshot — never reload or re-send.
  await expect(page.getByText(/safe depth of discharge/i).first()).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });
  await expect(page.getByRole("button", { name: "Save to Project" })).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });
  await expect(page.getByRole("button", { name: "Sign up to save" })).toHaveCount(0);

  await page.getByRole("button", { name: "Save to Project" }).click();
  await expect(page.getByText(SAVED_TEXT)).toBeVisible({ timeout: APPROVE_TIMEOUT_MS });

  // Case 7 — the real D1 rows the Save route wrote.
  const users = runSqlite(
    `SELECT id FROM users WHERE email = ${sqlLit(E2E_EMAIL)}`,
  );
  expect(users, `exactly one user for ${E2E_EMAIL}`).toHaveLength(1);
  const userId = sqlLit(String(users[0].id));

  const projects = runSqlite(
    `SELECT id, project_code FROM project_contexts WHERE user_id = ${userId}`,
  );
  expect(projects, "the first save must leave exactly one project").toHaveLength(1);
  expect(String(projects[0].project_code)).toMatch(/^PRJ-[0-9A-F]{6}$/);
  const projectId = String(projects[0].id);

  const docs = runSqlite(
    `SELECT doc_type, project_id FROM doc_register WHERE user_id = ${userId}`,
  );
  expect(docs, "the save must leave exactly one document").toHaveLength(1);
  expect(docs[0].doc_type).toBe("CONTAINER");
  expect(docs[0].project_id).toBe(projectId);
});
