/**
 * EBATT-736 (ic-e2e P03, PRD journey J2) — the interview respondent form driven on a real Workers
 * preview at 375 × 812 and 1280 × 800. It extends EBATT-716 §8.A Sprint 7: every `[716-S7]`
 * assertion is kept, and the review screen, the post-submit status, the stored rows and the
 * operator's response list are added.
 *
 * Gating since EBATT-733: this file runs in the `interview-e2e` job (`playwright.interviews.config.ts`),
 * against a local Workers preview. It self-skips otherwise (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL),
 * and it cannot run against a non-localhost external preview because `runSqlite` opens the repo-root
 * `.wrangler/state` D1 that only a localhost preview shares.
 *
 * Fixtures come from `support/fixtures.ts` (EBATT-733): run ids `form736m` (375 px) and `form736d`
 * (1280 px), addresses `respondent-form736m@e2e.invalid` etc., outside the probe's
 * `LIKE 'ra716-%@e2e.invalid'` cleanup, so the probe and this spec can run against one local D1.
 * Cleanup deletes by exact id only, children first, never `LIKE`.
 *
 * J2 never opens the withdrawal path, so no E-7 owner item still open (EBATT-720 A9(a)/(i), A8,
 * EBATT-726 A12.7) is asserted or annotated here. EBATT-720 A9(g) was ruled by the owner on
 * 2026-11-19 and is asserted in [737-J4] and [741-J8] since EBATT-742.
 *
 * At each width the walk consents, picks a sector, answers screens 1 and 2 with a reload between
 * them, declines screens 3–12, reloads on the review screen, submits and reloads again, then reads
 * D1 and the operator's `/admin-interviews` response list. Each primary control's layout box is
 * measured against the viewport (the EBATT-BUGFIX-239 lesson: only a real browser sees layout).
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-form-ui.runtime.spec.ts
 *   npx playwright test --config playwright.interviews.config.ts   # whole suite
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import {
  cleanupInterviewRun,
  interviewRunIds,
  seedInterviewRun,
  sessionCookie,
  type InterviewRunIds,
} from "./support/fixtures";
import {
  RECORDED_HEADING, SCREENS, answerScreen, declineToReview, positionLabel, submitAnswers,
} from "./support/respond-steps";
import { openConsoleTab } from "./support/setup-steps";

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

const INTERVIEW_PATH = "/interview";
const CONSOLE_PATH = "/admin-interviews";
/** A8: synthetic text only. Screens 1 and 2 are answered; 3-12 are declined. */
const ANSWERS = ["RA synthetic answer 1", "RA synthetic answer 2"] as const;
const DECLINED = SCREENS - ANSWERS.length;
/** The invitation's organisation as seeded by support/fixtures.ts (invitationInsert). */
const SEEDED_ORGANISATION = "E2E Org";
const STEP = { timeout: 30_000 };
const TEST_TIMEOUT_MS = 180_000;
/** Sub-pixel rounding of a layout box; anything wider is a control past the right edge. */
const SUBPIXEL_PX = 1;
const OPERATOR_VIEWPORT = { width: 1280, height: 800 };
const REVIEW_HEADING = "Review your answers";
const SUBMIT_LABEL = "Submit my answers";

const RUNS = [
  { tag: "[716-S7][736-a]", runId: "form736m", viewport: { width: 375, height: 812 } },
  { tag: "[736-b]", runId: "form736d", viewport: { width: 1280, height: 800 } },
] as const;

/** The lesson of EBATT-BUGFIX-239: only a real browser sees layout, so measure the box. */
async function expectInsideViewport(page: Page, control: Locator): Promise<void> {
  await expect(control).toBeVisible(STEP);
  const width = page.viewportSize()?.width;
  const box = await control.boundingBox();
  if (width === undefined || box === null) {
    throw new Error("expectInsideViewport: no viewport size or no layout box");
  }
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + SUBPIXEL_PX);
}

async function consentAndStart(page: Page): Promise<void> {
  const proceed = page.getByRole("button", { name: "Continue" });
  await expectInsideViewport(page, proceed);
  await proceed.click(STEP);
  await page.getByLabel("Solar and hybrid").check(STEP);
  const start = page.getByRole("button", { name: "Agree and start the interview" });
  await expectInsideViewport(page, start);
  await start.click(STEP);
}

/** The shared answer step (respond-steps.ts), with the answer field's layout box measured first. */
async function answerInsideViewport(page: Page, position: number, text: string): Promise<void> {
  await expect(positionLabel(page, position)).toBeVisible(STEP);
  await expectInsideViewport(page, page.getByLabel("Your answer"));
  await answerScreen(page, position, text);
}

async function expectActionsInsideViewport(page: Page): Promise<void> {
  for (const name of ["Prefer not to say", "Back", "Next", "Review answers"]) {
    await expectInsideViewport(page, page.getByRole("button", { name, exact: true }));
  }
}

/** SPEC §3 steps 2-7: consent, sector, two answers with a reload between, ten declines. */
async function walkToReview(page: Page, ids: InterviewRunIds, baseURL: string): Promise<void> {
  await page.context().addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
  await page.goto(`${baseURL}${INTERVIEW_PATH}`);
  await consentAndStart(page);
  await answerInsideViewport(page, 1, ANSWERS[0]);
  await page.reload();
  await expect(positionLabel(page, 2)).toBeVisible(STEP);
  await page.getByRole("button", { name: "Back", exact: true }).click(STEP);
  await expect(page.getByLabel("Your answer")).toHaveValue(ANSWERS[0], STEP);
  await page.getByRole("button", { name: "Next", exact: true }).click(STEP);
  await answerInsideViewport(page, 2, ANSWERS[1]);
  await expectActionsInsideViewport(page);
  await page.getByRole("button", { name: "Next", exact: true }).click(STEP);
  await declineToReview(page, ANSWERS.length + 1);
}

/** SPEC §3 step 8: what the review screen lists, read from the server's view. */
async function expectReviewRows(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: REVIEW_HEADING })).toBeVisible(STEP);
  await expect(page.getByRole("button", { name: "Change", exact: true })).toHaveCount(SCREENS);
  for (let position = 1; position <= ANSWERS.length; position += 1) {
    const row = page.getByRole("listitem").filter({ has: positionLabel(page, position) });
    await expect(row.getByText("Answered", { exact: true })).toBeVisible(STEP);
  }
  await expect(page.getByText("Prefer not to say", { exact: true })).toHaveCount(DECLINED);
  await expect(page.getByText("Not answered", { exact: true })).toHaveCount(0);
}

/** SPEC §3 steps 10-11: submit flips the status the respondent sees, and it survives a reload. */
async function submitAndExpectRecorded(page: Page): Promise<void> {
  await expectInsideViewport(page, page.getByRole("button", { name: SUBMIT_LABEL }));
  await submitAnswers(page);
  const recorded = page.getByRole("heading", { name: RECORDED_HEADING });
  await expect(recorded).toBeVisible(STEP);
  await expect(page.getByText("Recorded on").locator("time")).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}/,
  );
  await page.reload();
  await expect(recorded).toBeVisible(STEP);
  await expect(page.getByRole("button", { name: SUBMIT_LABEL })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: REVIEW_HEADING })).toHaveCount(0);
}

/** SPEC §3 step 12: one complete response holding the two typed answers and ten declines. */
function expectStoredResponse(ids: InterviewRunIds): string {
  const responses = runSqlite(`SELECT r.id, r.status, r.completion_basis AS basis
  FROM interview_responses r JOIN interview_respondents p ON p.id = r.respondent_id
 WHERE p.invitation_id = ${sqlLit(ids.invitationId)} AND r.kind = 'interview'`);
  expect(responses).toHaveLength(1);
  expect(responses[0]).toMatchObject({ status: "complete", basis: "respondent_submitted" });
  const responseId = String(responses[0].id);
  const answers = runSqlite(`SELECT disposition, answer_text AS text FROM interview_answers
 WHERE response_id = ${sqlLit(responseId)} ORDER BY disposition, answer_text`);
  const answered = answers
    .filter((row) => row.disposition === "answered")
    .map((row) => row.text);
  expect(answered).toEqual([...ANSWERS]);
  expect(answers.filter((row) => row.disposition === "declined")).toHaveLength(DECLINED);
  return responseId;
}

/** SPEC §3 step 13: the admin's console lists the response with its status and counts. */
async function expectInOperatorList(
  page: Page,
  ids: InterviewRunIds,
  responseId: string,
  baseURL: string,
): Promise<void> {
  await page.context().clearCookies();
  await page.context().addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);
  await page.setViewportSize(OPERATOR_VIEWPORT);
  await page.goto(`${baseURL}${CONSOLE_PATH}`);
  await openConsoleTab(page, "Cohorts");
  await page.getByRole("button", { name: `Open ${ids.cohortName}`, exact: true }).click(STEP);
  await openConsoleTab(page, "Responses");
  const open = page.getByRole("button", { name: `Open response ${responseId}`, exact: true });
  await expect(open).toBeVisible(STEP);
  const row = page.getByRole("row").filter({ has: open });
  for (const cell of ["Complete", "Form", SEEDED_ORGANISATION, String(SCREENS)]) {
    await expect(row.getByRole("cell", { name: cell, exact: true })).toBeVisible(STEP);
  }
}

for (const run of RUNS) {
  test.describe(`${run.viewport.width} px`, () => {
    test.use({ viewport: run.viewport });

    test(`${run.tag} a respondent answers, declines, reloads and submits at ${run.viewport.width} px; the operator list shows it`, async ({
      page,
      baseURL,
    }) => {
      test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
      test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
      test.setTimeout(TEST_TIMEOUT_MS);
      if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");

      const ids = interviewRunIds(run.runId);
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
      try {
        await walkToReview(page, ids, baseURL);
        await expectReviewRows(page);
        await page.reload();
        await expectReviewRows(page);
        await submitAndExpectRecorded(page);
        const responseId = expectStoredResponse(ids);
        await expectInOperatorList(page, ids, responseId, baseURL);
      } finally {
        cleanupInterviewRun(ids);
      }
    });
  });
}
