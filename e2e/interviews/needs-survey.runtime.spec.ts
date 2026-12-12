/**
 * EBATT-740 §8.A (ic-e2e P07, PRD §4 J7) — the registration needs survey and the feedback panel's
 * interview entry points on a real Workers preview, run by the gating interview-e2e job
 * (`playwright.interviews.config.ts`; programme decision D3: no probe, no ra-legs file). Every write
 * is checked in local D1 through `runSqlite`.
 *
 * Serial: [740-a] and [740-b] share the first user; [740-e] closes the user registration cohort, so
 * it runs last. Each test adds its own account's cookie (a fresh context per test).
 *
 * E-7 owner items: none of EBATT-720 A9(a)/(i), A8 or EBATT-726 A12.7 is on J7's path. They
 * concern the A4 interview withdrawal, while J7 withdraws a registration survey through EBATT-723's
 * route (its tombstone shape is asserted in [740-b]; RA-723j already pins it). Nothing is annotated.
 * EBATT-720 A9(g) (the reload after withdrawal) was ruled by the owner on 2026-11-19 and is asserted
 * in [737-J4] and [741-J8] since EBATT-742.
 *
 * Prerequisites:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright install chromium
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/needs-survey.runtime.spec.ts
 */
import { test, expect, type Locator, type Page, type Response } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { MFR_SESSION_CONFIG } from "../../src/lib/manufacturer-auth/session";
import { INTERVIEW_PAGE_PATH } from "../../src/lib/interviews/interview-api";
import { NEEDS_SURVEY_PATH } from "../../src/lib/interviews/needs-survey-api";
import {
  cleanupInterviewRun, interviewRunIds, invitationStatus, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import {
  SURVEY, cleanupSurveyRun, closeUserCohort, foreignOpenRegistrationCohorts, invitationFirstOpenedAt,
  seedSurveyRun, surveyChildCounts, surveyRespondent, withdrawInvitation,
} from "./support/survey-fixtures";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const invited = interviewRunIds("ns740inv");
const TEST_TIMEOUT_MS = 90_000;
const UI_TIMEOUT_MS = 30_000;

/** User-visible copy, written as literals on purpose (spec §4): the test fails if the copy moves. */
const HEADING = "Five optional questions from eBatt Limited";
const SEND_LABEL = "Agree and send my answers";
const DECLINE_LABEL = "No thanks";
const RECORDED = "Thank you. Your answers are recorded.";
const WITHDRAW_LABEL = "Withdraw my answers";
const CONFIRM_LABEL = "Confirm withdrawal";
const DELETED_NOTE = "We delete your answers to this survey.";
const WITHDRAWN_NOTE = "Your survey answers have been deleted.";
const LINK_SURVEY_ANSWERS = "Your survey answers";
const LINK_OPEN_INTERVIEW = "Open your interview";
const SURVEY_ANSWERS_PATH = "/tools?survey=answers";
const NOT_OPEN_MESSAGE = "The survey is not open";
const FEEDBACK_BUTTON = "Report a bug or suggest a feature";
const QUESTION_IDS = ["NS.01", "NS.02", "NS.03", "NS.04", "NS.05"] as const;

test.describe.configure({ mode: "serial" });
test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");

test.beforeAll(() => {
  const foreign = foreignOpenRegistrationCohorts();
  if (foreign !== 0) {
    throw new Error(`${foreign} open registration cohort(s) not seeded by this spec; close them first`);
  }
  seedSurveyRun();
  seedInterviewRun(invited, { gate: "confirmed", invitation: "sent" });
});
test.afterAll(() => {
  cleanupSurveyRun();
  cleanupInterviewRun(invited);
});

const card = (page: Page): Locator => page.locator('section[aria-labelledby="needs-survey-heading"]');

function requireBaseURL(baseURL: string | undefined): string {
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  return baseURL;
}

/** The next needs-survey response of this method; register BEFORE the action that sends it. */
function nextSurveyCall(page: Page, method: "GET" | "POST" | "DELETE"): Promise<Response> {
  return page.waitForResponse((r) => r.url().includes(NEEDS_SURVEY_PATH) && r.request().method() === method);
}

/** NS.01 role, NS.02 one sector, NS.03–NS.05 synthetic text: five answers. */
async function answerAllFive(page: Page): Promise<void> {
  const form = card(page);
  await form.locator("#ns-01").selectOption("distributor", { timeout: UI_TIMEOUT_MS });
  await form.getByRole("checkbox", { name: "Solar and hybrid" }).check({ timeout: UI_TIMEOUT_MS });
  await form.locator("#ns-03").fill("E2E synthetic answer 3");
  await form.locator("#ns-04").fill("E2E synthetic answer 4");
  await form.locator("#ns-05").fill("E2E synthetic answer 5");
}

/**
 * Opens the feedback panel and returns the entry link's one survey GET. The caller must have loaded
 * `/tools` with `waitUntil: "networkidle"`: a click before React hydrates does nothing.
 */
async function openFeedbackPanel(page: Page): Promise<Response> {
  const offer = nextSurveyCall(page, "GET");
  await page.getByRole("button", { name: FEEDBACK_BUTTON }).click({ timeout: UI_TIMEOUT_MS });
  return offer;
}

test("[740-a] a new user answers the survey on /tools?welcome=true and the answers are stored", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  const url = requireBaseURL(baseURL);
  await context.addCookies([sessionCookie(SURVEY.user.sessionId, url)]);
  const offer = nextSurveyCall(page, "GET");
  await page.goto(`${url}/tools?welcome=true`);
  const offerResponse = await offer;
  expect(offerResponse.status()).toBe(200);
  expect((await offerResponse.json()).result.offer).toBe(true);

  await expect(page.getByRole("heading", { name: HEADING })).toBeVisible({ timeout: UI_TIMEOUT_MS });
  const send = card(page).getByRole("button", { name: SEND_LABEL });
  await expect(send).toBeDisabled({ timeout: UI_TIMEOUT_MS });
  await answerAllFive(page);
  await expect(send).toBeEnabled({ timeout: UI_TIMEOUT_MS });

  const post = nextSurveyCall(page, "POST");
  await send.click({ timeout: UI_TIMEOUT_MS });
  const postResponse = await post;
  expect(postResponse.status()).toBe(201);
  expect((await postResponse.json()).result.recordedQuestionIds).toEqual([...QUESTION_IDS]);
  await expect(page.getByText(RECORDED)).toBeVisible({ timeout: UI_TIMEOUT_MS });

  const respondent = surveyRespondent("user_id", SURVEY.user.id);
  expect(respondent).toMatchObject({ source: "user_registration", status: "active" });
  expect(respondent).toMatchObject({ invitation_id: null, manufacturer_user_id: null });
  expect(surveyChildCounts(String(respondent?.id))).toEqual({ answers: 5, responses: 1, consents: 1 });

  const reload = nextSurveyCall(page, "GET");
  await page.reload();
  expect((await reload).status()).toBe(200);
  await expect(page.getByText(RECORDED)).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(card(page).getByRole("button", { name: SEND_LABEL })).toHaveCount(0);
});

test("[740-b] the feedback panel links the answered user to their answers, and the withdrawal deletes them", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  const url = requireBaseURL(baseURL);
  await context.addCookies([sessionCookie(SURVEY.user.sessionId, url)]);
  await page.goto(`${url}/tools`, { waitUntil: "networkidle" });
  const offer = await openFeedbackPanel(page);
  expect(offer.status()).toBe(200);
  const offerBody = await offer.json();
  expect(offerBody.result.answered).toBe(true);
  expect(offerBody.result.reason).toBe("already_answered");
  const link = page.getByRole("link", { name: LINK_SURVEY_ANSWERS });
  await expect(link).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(link).toHaveAttribute("href", SURVEY_ANSWERS_PATH, { timeout: UI_TIMEOUT_MS });

  const answersLoad = nextSurveyCall(page, "GET");
  await link.click({ timeout: UI_TIMEOUT_MS });
  expect((await answersLoad).status()).toBe(200);
  await expect(page).toHaveURL(/\/tools\?survey=answers$/, { timeout: UI_TIMEOUT_MS });
  await expect(page.getByText(RECORDED)).toBeVisible({ timeout: UI_TIMEOUT_MS });

  await page.getByRole("button", { name: WITHDRAW_LABEL }).click({ timeout: UI_TIMEOUT_MS });
  await expect(page.getByText(DELETED_NOTE)).toBeVisible({ timeout: UI_TIMEOUT_MS });
  const deletion = nextSurveyCall(page, "DELETE");
  await page.getByRole("button", { name: CONFIRM_LABEL }).click({ timeout: UI_TIMEOUT_MS });
  const deleteResponse = await deletion;
  expect(deleteResponse.status()).toBe(200);
  const deleted = (await deleteResponse.json()).result.deleted;
  expect(deleted.answers).toBe(5);
  expect(deleted.responses).toBe(1);
  expect(deleted.consents).toBe(1);
  await expect(page.getByText(WITHDRAWN_NOTE)).toBeVisible({ timeout: UI_TIMEOUT_MS });

  const tombstone = surveyRespondent("user_id", SURVEY.user.id);
  expect(tombstone).toMatchObject({ status: "withdrawn", user_id: SURVEY.user.id });
  expect(tombstone?.email).toBeNull();
  expect(surveyChildCounts(String(tombstone?.id))).toEqual({ answers: 0, responses: 0, consents: 0 });

  const after = nextSurveyCall(page, "GET");
  await page.goto(`${url}${SURVEY_ANSWERS_PATH}`);
  const afterResponse = await after;
  expect(afterResponse.status()).toBe(200);
  const afterBody = await afterResponse.json();
  expect(afterBody.result.offer).toBe(false);
  expect(afterBody.result.reason).toBe("withdrawn");
  expect(afterBody.result.answered).toBe(false);
  await expect(card(page)).toHaveCount(0);

  await page.goto(`${url}/tools`, { waitUntil: "networkidle" });
  expect((await openFeedbackPanel(page)).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Feedback", exact: true })).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(page.getByRole("link", { name: LINK_SURVEY_ANSWERS })).toHaveCount(0);
  await expect(page.getByRole("link", { name: LINK_OPEN_INTERVIEW })).toHaveCount(0);
});

test("[740-c] a vendor answers on /manufacturer/portal and the answers are stored against the portal account", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  const url = requireBaseURL(baseURL);
  await context.addCookies([
    { name: MFR_SESSION_CONFIG.COOKIE_NAME, value: SURVEY.vendor.sessionId, url },
  ]);
  const offer = nextSurveyCall(page, "GET");
  await page.goto(`${url}/manufacturer/portal`);
  const offerResponse = await offer;
  expect(offerResponse.url()).toContain("audience=vendor");
  expect(offerResponse.status()).toBe(200);
  expect((await offerResponse.json()).result.offer).toBe(true);
  await expect(page.getByRole("heading", { name: HEADING })).toBeVisible({ timeout: UI_TIMEOUT_MS });

  await answerAllFive(page);
  const post = nextSurveyCall(page, "POST");
  await card(page).getByRole("button", { name: SEND_LABEL }).click({ timeout: UI_TIMEOUT_MS });
  const postResponse = await post;
  const postStatus = postResponse.status();
  const postBody = await postResponse.json().catch(() => null);
  expect(postStatus, `vendor POST answered ${postStatus}: ${JSON.stringify(postBody)}`).toBe(201);
  await expect(page.getByText(RECORDED)).toBeVisible({ timeout: UI_TIMEOUT_MS });

  const respondent = surveyRespondent("manufacturer_user_id", SURVEY.vendor.id);
  expect(respondent).toMatchObject({ source: "vendor_registration", status: "active", user_id: null });
  expect(surveyChildCounts(String(respondent?.id))).toEqual({ answers: 5, responses: 1, consents: 1 });
});

test("[740-d] an invitation holder's feedback panel links to /interview, and /interview hides the feedback button", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  const url = requireBaseURL(baseURL);
  await context.addCookies([sessionCookie(invited.respondent.sessionId, url)]);
  await page.goto(`${url}/tools`, { waitUntil: "networkidle" });
  const offer = await openFeedbackPanel(page);
  expect(offer.status()).toBe(200);
  expect((await offer.json()).result.reason).toBe("invited");
  const link = page.getByRole("link", { name: LINK_OPEN_INTERVIEW });
  await expect(link).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(link).toHaveAttribute("href", INTERVIEW_PAGE_PATH, { timeout: UI_TIMEOUT_MS });
  expect(invitationFirstOpenedAt(invited.invitationId)).toBeNull();

  await link.click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL((target) => target.pathname === INTERVIEW_PAGE_PATH, { timeout: UI_TIMEOUT_MS });
  await expect(page.getByRole("button", { name: FEEDBACK_BUTTON })).toHaveCount(0, { timeout: UI_TIMEOUT_MS });
});

test("[740-e] a 409 hides the whole form and stores nothing", async ({ context, page, baseURL }) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  const url = requireBaseURL(baseURL);
  await context.addCookies([sessionCookie(SURVEY.lateUser.sessionId, url)]);
  const offer = nextSurveyCall(page, "GET");
  await page.goto(`${url}/tools?welcome=true`);
  const offerResponse = await offer;
  expect(offerResponse.status()).toBe(200);
  expect((await offerResponse.json()).result.offer).toBe(true);
  await expect(page.getByRole("heading", { name: HEADING })).toBeVisible({ timeout: UI_TIMEOUT_MS });

  closeUserCohort();
  await card(page).locator("#ns-01").selectOption("distributor", { timeout: UI_TIMEOUT_MS });
  const post = nextSurveyCall(page, "POST");
  await card(page).getByRole("button", { name: SEND_LABEL }).click({ timeout: UI_TIMEOUT_MS });
  const postResponse = await post;
  const postStatus = postResponse.status();
  const postBody = await postResponse.json().catch(() => null);
  expect(postStatus, `closed-survey POST answered ${postStatus}: ${JSON.stringify(postBody)}`).toBe(409);
  expect(postBody.error.details.code).toBe("no_open_cohort");

  await expect(card(page).getByRole("alert")).toContainText(NOT_OPEN_MESSAGE, { timeout: UI_TIMEOUT_MS });
  await expect(card(page).getByRole("button", { name: SEND_LABEL })).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: DECLINE_LABEL })).toHaveCount(0);
  await expect(card(page).locator("#ns-01")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: HEADING })).toBeVisible({ timeout: UI_TIMEOUT_MS });
  expect(surveyRespondent("user_id", SURVEY.lateUser.id)).toBeNull();
});

test("[740-f] an invitation holder keeps the interview link with no registration cohort open and loses it after withdrawal", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  const url = requireBaseURL(baseURL);
  await context.addCookies([sessionCookie(invited.respondent.sessionId, url)]);
  await page.goto(`${url}/tools`, { waitUntil: "networkidle" });
  const offer = await openFeedbackPanel(page);
  expect(offer.status()).toBe(200);
  expect((await offer.json()).result.reason).toBe("invited");
  const link = page.getByRole("link", { name: LINK_OPEN_INTERVIEW });
  await expect(link).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(link).toHaveAttribute("href", INTERVIEW_PAGE_PATH, { timeout: UI_TIMEOUT_MS });

  withdrawInvitation(invited.invitationId);
  expect(invitationStatus(invited.invitationId)).toBe("withdrawn");

  await page.reload({ waitUntil: "networkidle" });
  const after = await openFeedbackPanel(page);
  expect(after.status()).toBe(200);
  expect((await after.json()).result.reason).toBe("do_not_recontact");
  await expect(page.getByRole("link", { name: LINK_OPEN_INTERVIEW })).toHaveCount(0, { timeout: UI_TIMEOUT_MS });
});
