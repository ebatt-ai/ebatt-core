/**
 * Respondent steps and D1 readers of the J8 chain (EBATT-741, programme ic-e2e P08; PRD §4 J8).
 * J2 (consent, answers, declines, review, submit), J3 (upload through the panel, remove one file)
 * and J4 (withdraw through WithdrawPanel from the recorded state) for a respondent the server created
 * from a console-sent invitation. Since #2277 the J2/J3 steps are shared with
 * `interview-form-ui.runtime.spec.ts` (EBATT-736) and `uploads-withdrawal.runtime.spec.ts` (EBATT-737).
 * The D1 readers open the repo-root local D1 a localhost preview shares (runSqlite) and match exact
 * values only, never LIKE.
 */
import { expect, type Locator, type Page } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { INTERVIEW_ARTEFACT_PREFIX } from "../../../src/lib/interviews/artefact-storage";
import { INTERVIEW_PAGE_PATH } from "../../../src/lib/interviews/interview-api";
import { runSqlite } from "../../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../../scripts/lib/probe-sql";
import { deleteLocalR2 } from "./local-r2";
import { UI_WAIT_MS } from "./setup-steps";

/** A4@2: eleven A4 questions plus CC.01, so the position label reads "n of 12". */
export const SCREENS = 12;
/** ArtefactUpload.tsx:32 verbatim; that "use client" module has "@/" value imports, so it is pinned here. */
const CONFIRM_LABEL = "I have removed what I may not share, and I may share this file with eBatt Limited.";
/** The heading the recorded state shows (submit, reload, withdraw-from-recorded). */
export const RECORDED_HEADING = "Your answers are recorded";
const STEP = { timeout: UI_WAIT_MS };

/** The respondent row the server created at start, and its one interview response. */
export interface ChainRespondent { respondentId: string; responseId: string }

/** One stored artefact row of a respondent. */
export interface StoredArtefact { id: string; fileName: string; r2Key: string; sha256: string }

/** What the response holds after submit. */
export interface StoredResponse { status: string; answered: string[]; declined: number }

/** Tables `rowCount` reads; constants, never input. */
export type ChainTable =
  | "interview_answers" | "interview_reviews" | "interview_verdicts" | "interview_responses"
  | "interview_consents" | "interview_artefacts";

/** The "n of 12" position label of screen `position`, exact text. */
export function positionLabel(page: Page, position: number): Locator {
  return page.getByText(`${position} of ${SCREENS}`, { exact: true });
}

/** Consent (ticking "Upload files" when `withUpload`) → sector → start; ends on "1 of 12". */
export async function startInterview(page: Page, withUpload: boolean): Promise<void> {
  await page.goto(INTERVIEW_PAGE_PATH);
  if (withUpload) await page.getByLabel("Upload files").check(STEP);
  await page.getByRole("button", { name: "Continue" }).click(STEP);
  await page.getByLabel("Solar and hybrid").check(STEP);
  await page.getByRole("button", { name: "Agree and start the interview" }).click(STEP);
  await expect(positionLabel(page, 1)).toBeVisible(STEP);
}

/** Types an answer on the given screen, blurs, and waits for the server's "Saved". */
export async function answerScreen(page: Page, position: number, text: string): Promise<void> {
  await expect(positionLabel(page, position)).toBeVisible(STEP);
  await page.getByLabel("Your answer").fill(text);
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible(STEP);
}

/** One file through the panel: choose, confirm, Upload, and the server's own "Uploaded:" note. */
export async function uploadThroughPanel(
  page: Page, name: string, mimeType: string, buffer: Buffer,
): Promise<void> {
  await page.locator("#artefact-file").setInputFiles({ name, mimeType, buffer });
  await page.getByLabel(CONFIRM_LABEL).check(STEP);
  await page.getByRole("button", { name: "Upload", exact: true }).click(STEP);
  await expect(page.getByRole("status").filter({ hasText: `Uploaded: ${name}` })).toBeVisible(STEP);
}

/** The list's Remove for one file; waits for "Removed". */
export async function removeThroughList(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: `Remove ${name}` }).click(STEP);
  await expect(page.getByText("Removed", { exact: true })).toBeVisible(STEP);
}

/** "Prefer not to say" on screens `from`..12, then Review answers; ends on the review heading. */
export async function declineToReview(page: Page, from: number): Promise<void> {
  for (let position = from; position <= SCREENS; position += 1) {
    await expect(positionLabel(page, position)).toBeVisible(STEP);
    await page.getByRole("button", { name: "Prefer not to say", exact: true }).click(STEP);
    await expect(page.getByText("You chose not to answer", { exact: true })).toBeVisible(STEP);
    if (position < SCREENS) await page.getByRole("button", { name: "Next", exact: true }).click(STEP);
  }
  await page.getByRole("button", { name: "Review answers", exact: true }).click(STEP);
  await expect(page.getByRole("heading", { name: "Review your answers" })).toBeVisible(STEP);
}

/** Submit my answers → the recorded heading. */
export async function submitAnswers(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Submit my answers" }).click(STEP);
  await expect(page.getByRole("heading", { name: RECORDED_HEADING })).toBeVisible(STEP);
}

/** From the recorded state: Withdraw my answers → Confirm withdrawal → the withdrawn heading. */
export async function withdrawFromRecorded(page: Page): Promise<void> {
  await page.goto(INTERVIEW_PAGE_PATH);
  await expect(page.getByRole("heading", { name: RECORDED_HEADING })).toBeVisible(STEP);
  await page.getByRole("button", { name: "Withdraw my answers" }).click(STEP);
  await page.getByRole("button", { name: "Confirm withdrawal" }).click(STEP);
  await expect(page.getByRole("heading", { name: "You have withdrawn from this interview" }))
    .toBeVisible(STEP);
}

/** The respondent created for the invitation and its one 'interview' response; throws unless exactly one. */
export function respondentOfInvitation(invitationId: string): ChainRespondent {
  const rows = runSqlite(`SELECT p.id AS respondentId, r.id AS responseId
  FROM interview_respondents p JOIN interview_responses r ON r.respondent_id = p.id
 WHERE p.invitation_id = ${sqlLit(invitationId)} AND r.kind = 'interview'`);
  if (rows.length !== 1) throw new Error(`respondentOfInvitation: ${rows.length} rows for ${invitationId}`);
  return { respondentId: String(rows[0].respondentId), responseId: String(rows[0].responseId) };
}

/** The response's status, its answered texts (sorted) and its declined count. */
export function storedResponse(responseId: string): StoredResponse {
  const status = runSqlite(`SELECT status FROM interview_responses WHERE id = ${sqlLit(responseId)}`)[0]?.status;
  const answers = runSqlite(`SELECT disposition, answer_text AS text FROM interview_answers
 WHERE response_id = ${sqlLit(responseId)}`);
  return {
    status: String(status ?? ""),
    answered: answers.filter((row) => row.disposition === "answered").map((row) => String(row.text)).sort(),
    declined: answers.filter((row) => row.disposition === "declined").length,
  };
}

/** The question id of the answer holding exactly `text`; throws when absent (the verdict link label). */
export function questionIdOfAnswer(responseId: string, text: string): string {
  const id = runSqlite(`SELECT question_id FROM interview_answers
  WHERE response_id = ${sqlLit(responseId)} AND answer_text = ${sqlLit(text)}`)[0]?.question_id;
  if (typeof id !== "string") throw new Error(`questionIdOfAnswer: no answer "${text}"`);
  return id;
}

/** The respondent's artefact rows, ordered by file name. */
export function artefactsOf(respondentId: string): StoredArtefact[] {
  return runSqlite(`SELECT id, file_name AS fileName, r2_key AS r2Key, sha256 FROM interview_artefacts
 WHERE respondent_id = ${sqlLit(respondentId)} ORDER BY file_name`) as unknown as StoredArtefact[];
}

/** Rows of `table` whose `column` equals `value` exactly. */
export function rowCount(table: ChainTable, column: "response_id" | "respondent_id", value: string): number {
  return Number(runSqlite(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ${sqlLit(value)}`)[0]?.n ?? -1);
}

/** Deletes the local R2 object of every artefact row in cohorts named exactly `cohortName` (crash cleanup). */
export function deleteCohortObjects(cohortName: string): void {
  const rows = runSqlite(`SELECT a.r2_key AS r2Key FROM interview_artefacts a
  JOIN interview_respondents p ON p.id = a.respondent_id
  JOIN interview_cohorts c ON c.id = p.cohort_id
 WHERE c.name = ${sqlLit(cohortName)}`);
  for (const row of rows) {
    if (typeof row.r2Key === "string" && row.r2Key.startsWith(INTERVIEW_ARTEFACT_PREFIX)) deleteLocalR2(row.r2Key);
  }
}
