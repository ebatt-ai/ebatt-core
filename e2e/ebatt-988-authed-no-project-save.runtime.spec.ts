/**
 * EBATT-988 §8.A Sprint 2 — case 8: an authenticated user with no project saves a chat deliverable.
 *
 * The pre-#47 failure mode is a signed-in user seeing "Sign up to save": the card routed on project
 * presence, not auth state. This case seeds an active session with no project, opens `/ai-assistant`
 * (the client creates and activates the default project before the chat mounts), sends one message
 * and asserts the card offers "Save to Project". The real Save route then writes exactly one `PRJ-`
 * project and one `CONTAINER` document for the user into local D1.
 *
 * Self-skips unless the Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * `playwright.preview.config.ts`) or an external preview URL is supplied (`E2E_PREVIEW_BASE_URL`).
 */
import { test, expect } from "@playwright/test";
import {
  AI_PATH,
  APPROVE_TIMEOUT_MS,
  NO_PROJECT_USER,
  RUNTIME_CONFIG_ACTIVE,
  SKIP_REASON,
  adoptSessionCookie,
  assertLocalPreview,
  cleanupNoProjectUser,
  seedNoProjectUser,
  sendChatMessage,
  stubContainerCard,
} from "./fixtures/visitor-path";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../scripts/lib/probe-sql";

test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);

const USER_MESSAGE = "What is a safe depth of discharge for a VRLA battery?";
const SAVED_TEXT = /Saved as .+ Rev [A-Z]/;

test.beforeAll(() => {
  if (!RUNTIME_CONFIG_ACTIVE) return;
  seedNoProjectUser();
});

test.afterAll(() => {
  if (!RUNTIME_CONFIG_ACTIVE) return;
  cleanupNoProjectUser();
});

test("[§8.A case 8] an authed user with no project saves the card without a sign-up CTA", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(150_000);
  assertLocalPreview(baseURL);

  await adoptSessionCookie(context, baseURL, NO_PROJECT_USER.sessionId);
  await stubContainerCard(page);
  await page.goto(AI_PATH);
  // The page creates/activates the default project before the chat mounts; sendChatMessage's
  // composer wait is the readiness gate.
  await sendChatMessage(page, USER_MESSAGE);

  await expect(page.getByRole("button", { name: "Save to Project" })).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });
  await expect(page.getByRole("button", { name: "Sign up to save" })).toHaveCount(0);

  await page.getByRole("button", { name: "Save to Project" }).click();
  await expect(page.getByText(SAVED_TEXT)).toBeVisible({ timeout: APPROVE_TIMEOUT_MS });

  const userId = sqlLit(NO_PROJECT_USER.id);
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
