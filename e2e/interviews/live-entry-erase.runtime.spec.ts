/**
 * EBATT-739 §8.A (programme ic-e2e P06, PRD journey J6) — live entry through the console and the
 * operator erase, driven on a real Workers preview.
 *
 * A super_admin records a typed-up interview in the console's "Record an interview" form; the
 * response then appears in the API list, the console's Responses table and the cohort's JSON and
 * CSV exports. An `admin` who is not a super_admin is refused the erase with 403 and nothing
 * changes. A super_admin erases the respondent through `page.request` (PRD E-6: the console has no
 * erase control); afterwards the response is absent from the list, the console and both exports,
 * and D1 holds only the tombstone.
 *
 * Gating: the `interview-e2e` job runs this file on the PR's local Workers preview
 * (playwright.interviews.config.ts: retries 0, workers 1). It self-skips unless that config ran it
 * (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL). `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares, so a non-localhost external preview is skipped.
 *
 * Synthetic data only (PRD E-1): every id is derived from the run id `live739` and every answer
 * text is a fixed string. Cleanup goes through `cleanupInterviewRun` by exact id, children first,
 * never LIKE.
 *
 * EBATT-726 A12.7 (a withdrawn operator-entry respondent can be re-entered because the tombstone
 * nulls the email) is an open owner item (PRD E-7): [739-d] annotates it and asserts nothing.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/live-entry-erase.runtime.spec.ts
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import { openConsoleTab } from "./support/setup-steps";
import {
  exportCsv, exportJson, heldRows, listResponses, readJson,
  type Entered, type ErrorBody, type WithdrawBody,
} from "./support/live-entry-erase";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const SKIP_REASON = "Workers-runtime config only (playwright.interviews.config.ts).";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";

const CONSOLE_PATH = "/admin-interviews";
const UI_TIMEOUT_MS = 30_000;
const CONSOLE_TEST_TIMEOUT_MS = 120_000;
const API_TEST_TIMEOUT_MS = 60_000;

const ids = interviewRunIds("live739");
const SET = bankSet("A4");
if (SET === null) throw new Error("no current A4 bank set");
const SET_VERSION = SET.version;
const QUESTION_IDS = SET.questions.map((question) => question.id);
const ORGANISATION = `E2E Live Org ${ids.runId}`;
const cohortQuery = `cohortId=${encodeURIComponent(ids.cohortId)}`;
const answerText = (questionId: string): string => `live739 synthetic answer ${questionId}`;
const withdrawPath = (respondentId: string): string =>
  `/api/v1/admin/interviews/respondents/${encodeURIComponent(respondentId)}/withdraw`;

let entered: Entered | null = null; // set by [739-a]; serial mode keeps one worker and one module

function requireEntered(): Entered {
  if (entered === null) throw new Error("[739-a] did not record the entry");
  return entered;
}

/** The UTC date (YYYY-MM-DD) offsetDays from now; the entry passes -1 so its date is at or before local today in every time zone. */
function utcDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** Opens the console, selects this spec's cohort, and returns its (cohort-keyed) Responses section. */
async function openCohort(page: Page): Promise<Locator> {
  await page.goto(CONSOLE_PATH);
  await openConsoleTab(page, "Cohorts");
  await page.getByRole("button", { name: `Open ${ids.cohortName}`, exact: true })
    .click({ timeout: UI_TIMEOUT_MS });
  await expect(page.getByRole("heading", { name: `Cohort: ${ids.cohortName}`, exact: true }))
    .toBeVisible({ timeout: UI_TIMEOUT_MS });
  await openConsoleTab(page, "Responses");
  return page.getByRole("region", { name: "Responses", exact: true });
}

/** Fills and submits "Record an interview"; resolves once the form says Recorded (a 201). */
async function recordLiveEntry(page: Page): Promise<void> {
  await openConsoleTab(page, "Record an interview");
  const form = page.getByRole("region", { name: "Record an interview" });
  const last = QUESTION_IDS[QUESTION_IDS.length - 1];
  await expect(form.getByLabel(`Answer to ${last}`, { exact: true }))
    .toBeVisible({ timeout: UI_TIMEOUT_MS });
  await form.getByLabel("Organisation").fill(ORGANISATION);
  await form.getByLabel("Channel role").selectOption("installer");
  await form.getByLabel("solar hybrid").check();
  await form.getByLabel("Date of the interview").fill(utcDate(-1));
  await form.getByLabel("How it was held").selectOption("phone");
  await form.getByLabel("Who was present").fill("E2E Operator");
  await form.getByLabel("How the notice was given").selectOption("read_aloud");
  await form.getByLabel("Date the notice was given").fill(utcDate(-1));
  for (const id of QUESTION_IDS) {
    await form.getByLabel(`Answer to ${id}`, { exact: true }).fill(answerText(id));
  }
  await form.getByRole("checkbox", { name: /I attest that this person agreed/ }).check();
  await form.getByRole("button", { name: "Record interview" }).click();
  await expect(form.getByRole("status")).toContainText(
    `Recorded: ${QUESTION_IDS.length} answers to guide A4 (${SET_VERSION}).`, { timeout: UI_TIMEOUT_MS });
}

test.describe.configure({ mode: "serial" });
test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
// A confirmed gate keeps the test off 726 A12.4 (entry without confirmation); no invitation: J6 has none.
test.beforeAll(() => seedInterviewRun(ids, { gate: "confirmed", invitation: "none" }));
test.afterAll(() => cleanupInterviewRun(ids));

test("[739-a] a super_admin records a live interview through the console form and it is listed", async ({
  page, baseURL,
}) => {
  test.setTimeout(CONSOLE_TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await page.context().addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);

  const responses = await openCohort(page);
  await expect(responses.getByText("No responses match.", { exact: true }))
    .toBeVisible({ timeout: UI_TIMEOUT_MS });

  await recordLiveEntry(page);
  await openConsoleTab(page, "Responses");

  const rows = await listResponses(page, cohortQuery);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    cohortId: ids.cohortId,
    guideId: "A4",
    bankVersion: SET_VERSION,
    mode: "operator_entry",
    status: "complete",
    respondentSource: "operator_entry",
    organisationName: ORGANISATION,
    answerCount: QUESTION_IDS.length,
  });
  const entry: Entered = { respondentId: rows[0].respondentId, responseId: rows[0].id };
  entered = entry;

  await responses.getByRole("button", { name: "Reload", exact: true }).click({ timeout: UI_TIMEOUT_MS });
  const tableRows = responses.locator("tbody tr");
  await expect(tableRows).toHaveCount(1, { timeout: UI_TIMEOUT_MS });
  await expect(tableRows.first()).toContainText(ORGANISATION);
  await expect(tableRows.first()).toContainText("Operator entry");
  await expect(responses.getByRole("button", { name: `Open response ${entry.responseId}`, exact: true }))
    .toBeVisible({ timeout: UI_TIMEOUT_MS });
});

test("[739-b] the super_admin's JSON and CSV exports hold the entry's answers and only them", async ({
  page, baseURL,
}) => {
  test.setTimeout(API_TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  const held = requireEntered();
  await page.context().addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);

  const json = await exportJson(page, cohortQuery);
  expect(json.rowCount).toBe(QUESTION_IDS.length);
  expect(json.rows).toHaveLength(QUESTION_IDS.length);
  for (const row of json.rows) {
    expect(row).toMatchObject({
      cohortId: ids.cohortId,
      respondentId: held.respondentId,
      responseId: held.responseId,
      respondentSource: "operator_entry",
      answerSource: "operator_entry",
      disposition: "answered",
      setVersion: SET_VERSION,
      answerText: answerText(row.questionId),
    });
  }
  expect(json.rows.map((row) => row.questionId).sort()).toEqual([...QUESTION_IDS].sort());

  const csv = await exportCsv(page, cohortQuery);
  expect(csv.contentType).toContain("text/csv");
  expect(csv.lines[0]).toContain("respondentId");
  expect(csv.lines).toHaveLength(QUESTION_IDS.length + 1);
  const body = csv.lines.join("\r\n");
  expect(body).toContain(held.responseId);
  for (const id of QUESTION_IDS) expect(body).toContain(answerText(id));
});

test("[739-c] an admin who is not super_admin is refused the erase with 403 and nothing changes", async ({
  page, baseURL,
}) => {
  test.setTimeout(API_TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  const held = requireEntered();
  await page.context().addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);
  const response = await page.request.post(withdrawPath(held.respondentId), {
    data: { confirm: true, eraseContact: true },
  });
  expect(response.status()).toBe(403);
  const { error } = await readJson<ErrorBody>(response);
  expect(error.type).toBe("authorization_error");
  expect(error.message).toBe("This action requires super_admin role. Your current role is admin.");
  expect(heldRows(held)).toEqual({
    responses: 1, answers: QUESTION_IDS.length, consents: 1,
  });
  const [respondent] = runSqlite(
    `SELECT status, organisation_name FROM interview_respondents WHERE id = ${sqlLit(held.respondentId)}`);
  expect(respondent).toEqual({ status: "active", organisation_name: ORGANISATION });
});

test("[739-d] a super_admin erases the respondent and it leaves the list, the export and D1", async ({
  page, baseURL,
}) => {
  test.setTimeout(CONSOLE_TEST_TIMEOUT_MS);
  test.info().annotations.push({
    type: "owner-item",
    description: "EBATT-726 A12.7: a withdrawn operator-entry respondent can be re-entered "
      + "(email nulled by the tombstone); not asserted (PRD E-7)",
  });
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  const held = requireEntered();
  await page.context().addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);

  const response = await page.request.post(withdrawPath(held.respondentId), {
    data: { confirm: true },
  });
  expect(response.status()).toBe(200);
  const { result } = await readJson<WithdrawBody>(response);
  expect(result).toMatchObject({
    respondentId: held.respondentId, contactErased: false, pendingArtefacts: null,
  });
  const withdrawal = result.withdrawal;
  if (withdrawal === null) throw new Error("[739-d] the erase reported no withdrawal counts");
  expect(withdrawal.deleted).toEqual({
    answers: QUESTION_IDS.length, messages: 0, reviews: 0, verdicts: 0,
    artefactRows: 0, responses: 1, consents: 1,
  });
  expect(withdrawal.artefactsPendingDeletion).toBe(0);
  expect(withdrawal.invitationWithdrawn).toBe(false);
  expect(typeof withdrawal.withdrawnAt).toBe("string");

  expect(await listResponses(page, cohortQuery)).toEqual([]);
  const json = await exportJson(page, cohortQuery);
  expect(json.rowCount).toBe(0);
  expect(json.rows).toEqual([]);

  const csv = await exportCsv(page, cohortQuery);
  expect(csv.lines).toHaveLength(1);
  const csvBody = csv.lines.join("\r\n");
  expect(csvBody).not.toContain(held.respondentId);
  expect(csvBody).not.toContain(held.responseId);
  for (const id of QUESTION_IDS) expect(csvBody).not.toContain(answerText(id));

  expect(heldRows(held)).toEqual({ responses: 0, answers: 0, consents: 0 });
  const [respondent] = runSqlite(
    `SELECT status, organisation_name, person_name FROM interview_respondents WHERE id = ${sqlLit(held.respondentId)}`);
  expect(respondent).toEqual({ status: "withdrawn", organisation_name: null, person_name: null });

  const responses = await openCohort(page);
  await expect(responses.getByText("No responses match.", { exact: true }))
    .toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(responses.getByRole("button", { name: `Open response ${held.responseId}`, exact: true }))
    .toHaveCount(0);
});
