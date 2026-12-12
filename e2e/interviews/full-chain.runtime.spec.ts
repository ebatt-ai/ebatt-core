/**
 * EBATT-741 (programme ic-e2e P08; PRD §4 J8, §5 E8) — the full interview chain in a browser, on the
 * gating `interview-e2e` job's local Workers preview (playwright.interviews.config.ts). One cohort,
 * the PRD's order: J1 console setup, gate and send → J2 + J3 respondent consent, answers, two
 * uploads, one removal, ten declines, submit → J5 list, detail, download, confirming call, two
 * verdicts, CSV/JSON export → J4 withdrawal from the recorded state → the exports and console no
 * longer hold the respondent. Seed: users and sessions only (PRD E-2).
 * Three rounds, each with its own run id (`chain741a`/`b`/`c`) and so its own addresses: three tests
 * in one serial file give the three consecutive passes `--repeat-each=3` would, without editing the
 * shared workflow, and a per-round id keeps a round from re-inviting a withdrawn address (726 A12.7).
 * `retries: 0` is the config's. PRD E-7 owner items are annotated, never asserted; EBATT-720 A9(g),
 * ruled on 2026-11-19, is asserted after the withdrawal (EBATT-742). Prerequisites:
 * migrations applied locally, `npx playwright install chromium`, and .dev.vars with
 * RESEND_API_KEY=test-dummy and RESEND_API_BASE=http://127.0.0.1:4010 (gitignored). Run: npx playwright test --config playwright.interviews.config.ts e2e/interviews/full-chain.runtime.spec.ts
 */
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { EXPORT_COLUMNS } from "../../src/lib/interviews/export";
import { INTERVIEW_URL } from "../../src/lib/interviews/invitation-email";
import { INTERVIEW_ME_PATH } from "../../src/lib/interviews/interview-api";
import { captureMark, capturedTo } from "./support/capture";
import {
  cleanupInterviewRun, interviewRunIds, invitationStatus, seedInterviewRun, sessionCookie,
  type InterviewRunIds, type SeededUser,
} from "./support/fixtures";
import { readLocalR2 } from "./support/local-r2";
import {
  answerScreen, artefactsOf, declineToReview, deleteCohortObjects, positionLabel,
  questionIdOfAnswer, removeThroughList, respondentOfInvitation, rowCount, SCREENS, startInterview,
  storedResponse, submitAnswers, uploadThroughPanel, withdrawFromRecorded, type ChainRespondent,
} from "./support/respond-steps";
import { parseCsv, samplePdf, sha256Hex } from "./support/review";
import {
  addInvitationsInConsole, cleanupConsoleCohorts, confirmGateInConsole, createCohortInConsole,
  emailLinks, invitationRow, openCohortInConsole, openConsole, openConsoleTab, sendInConsole, UI_WAIT_MS,
} from "./support/setup-steps";

const RUNTIME_CONFIG_ACTIVE = !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** One fresh chain per round; distinct addresses, so no round re-invites a withdrawn one (726 A12.7). */
const ROUND_RUN_IDS = ["chain741a", "chain741b", "chain741c"] as const;
const GUIDE = "A4";
const ORGANISATION = "E2E Org";
const PDF_NAME = "j8-evidence.pdf";
const CSV_NAME = "j8-removed.csv";
const CSV_BYTES = Buffer.from("e2e,synthetic\nrow,one\n");
/** Per round: the J3b/J4 tests of P04 take up to 180 s; a round does J1 + J2 + J3 + J5 + J4. */
const ROUND_TIMEOUT_MS = 360_000;
const STEP = { timeout: UI_WAIT_MS };
const E7_ANNOTATIONS = [
  { type: "owner-item", description: "EBATT-720 A9(a)/(i): pre-consent withdrawal tombstone — not exercised, not asserted (PRD E-7)" },
  { type: "owner-item", description: "EBATT-720 A8: revoked-invitation marker — not exercised, not asserted (PRD E-7)" },
  { type: "owner-item", description: "EBATT-726 A12.7: contact guards on a withdrawn address — not exercised, not asserted (PRD E-7)" },
] as const;

/** The three export links the console rendered in J5; J4's aftermath re-fetches the same ones. */
interface ExportLinks { csv: string; json: string; jsonIdentity: string }

/** What one round carries from step to step. */
interface ChainRound {
  ids: InterviewRunIds; cohortName: string;
  answers: readonly [string, string]; pdf: Buffer;
}

test.describe.configure({ mode: "serial" });
test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");

function chainRound(runId: string): ChainRound {
  const answers: readonly [string, string] = [`j8 ${runId} answer 1`, `j8 ${runId} answer 2`];
  return { ids: interviewRunIds(runId), cohortName: `E2E chain cohort ${runId}`, answers, pdf: samplePdf(runId) };
}

/** R2 objects first (cleanupInterviewRun removes D1 rows only), then the console cohort, then the seed. */
function cleanupRound(round: ChainRound): void {
  deleteCohortObjects(round.cohortName);
  cleanupConsoleCohorts(round.ids, round.cohortName);
  cleanupInterviewRun(round.ids);
}

async function rolePage(browser: Browser, baseURL: string, user: SeededUser, opened: BrowserContext[]): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  opened.push(context);
  await context.addCookies([sessionCookie(user.sessionId, baseURL)]);
  return context.newPage();
}
/** Yesterday's UTC date: the review form refuses a future call (as `[730-S9]` uses it). */
function yesterdayUtc(): string {
  return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
}
/** The link's href; fails the test (never returns null) when the console rendered none. */
async function hrefOf(link: Locator): Promise<string> {
  const href = await link.getAttribute("href");
  expect(href, "export link href").not.toBeNull();
  if (href === null) throw new Error("export link has no href");
  return href;
}
/** GETs a JSON export href with the operator's cookies; 200 + success, returns result.rows. */
async function exportRows(page: Page, href: string, baseURL: string): Promise<Record<string, unknown>[]> {
  const response = await page.request.get(new URL(href, baseURL).toString());
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { success: boolean; result: { rows: Record<string, unknown>[] } };
  expect(body.success).toBe(true);
  return body.result.rows;
}
async function setupAndInvite(admin: Page, superAdmin: Page, round: ChainRound): Promise<string> {
  const { ids, cohortName } = round;
  await openConsole(admin);
  const cohortId = await createCohortInConsole(admin, cohortName, GUIDE);
  const added = await addInvitationsInConsole(admin, cohortId, [
    { email: ids.respondent.email, personName: "E2E Respondent", organisationName: ORGANISATION },
  ], "installer");
  const invitationId = added.get(ids.respondent.email);
  if (invitationId === undefined) throw new Error("[741-J8] the console stored no invitation");
  await expect(invitationRow(admin, ids.respondent.email).getByRole("button", { name: "Send", exact: true })).toBeDisabled(STEP);

  await openConsole(superAdmin);
  await openCohortInConsole(superAdmin, cohortName);
  await confirmGateInConsole(superAdmin, cohortId, GUIDE);
  await expect(superAdmin.getByText("Launch gate: confirmed", { exact: true })).toBeVisible(STEP);

  await openConsole(admin);
  await openCohortInConsole(admin, cohortName);
  const mark = captureMark();
  expect(await sendInConsole(admin, invitationId, ids.respondent.email)).toBe(true);
  const captured = capturedTo(ids.respondent.email, mark);
  expect(captured).toHaveLength(1);
  expect(captured[0].body?.to).toBe(ids.respondent.email);
  expect(captured[0].idempotencyKey).toBe(`interview-invitation/${invitationId}`);
  for (const part of [captured[0].body?.text ?? "", captured[0].body?.html ?? ""]) {
    expect(new Set(emailLinks(part))).toEqual(new Set([INTERVIEW_URL]));
  }
  expect(invitationStatus(invitationId)).toBe("sent");
  return invitationId;
}

async function respondAndUpload(page: Page, round: ChainRound, invitationId: string): Promise<ChainRespondent> {
  await startInterview(page, true);
  await answerScreen(page, 1, round.answers[0]);
  await uploadThroughPanel(page, PDF_NAME, "application/pdf", round.pdf);
  await uploadThroughPanel(page, CSV_NAME, "text/csv", CSV_BYTES);
  const respondent = respondentOfInvitation(invitationId);
  const uploaded = artefactsOf(respondent.respondentId);
  expect(uploaded.map((row) => row.fileName)).toEqual([PDF_NAME, CSV_NAME]); // ORDER BY file_name
  const sent = new Map([[CSV_NAME, CSV_BYTES], [PDF_NAME, round.pdf]]);
  for (const row of uploaded) {
    const bytes = sent.get(row.fileName) as Buffer;
    expect(row.sha256).toBe(sha256Hex(bytes));
    expect(readLocalR2(row.r2Key)?.equals(bytes)).toBe(true);
  }
  await page.reload();
  await expect(positionLabel(page, 2)).toBeVisible(STEP);
  await removeThroughList(page, CSV_NAME);
  const [pdfRow, csvRow] = uploaded;
  expect(artefactsOf(respondent.respondentId).map((row) => row.fileName)).toEqual([PDF_NAME]);
  expect(readLocalR2(csvRow.r2Key)).toBeNull();
  expect(readLocalR2(pdfRow.r2Key)?.equals(round.pdf)).toBe(true);
  await answerScreen(page, 2, round.answers[1]);
  await page.getByRole("button", { name: "Next", exact: true }).click(STEP);
  await declineToReview(page, 3);
  await submitAnswers(page);
  expect(storedResponse(respondent.responseId)).toEqual({
    status: "complete", answered: [...round.answers].sort(), declined: SCREENS - round.answers.length,
  });
  return respondent;
}

async function reviewResponse(page: Page, round: ChainRound, respondent: ChainRespondent): Promise<void> {
  await openConsole(page);
  await openCohortInConsole(page, round.cohortName);
  await openConsoleTab(page, "Responses");
  const responses = page.getByRole("region", { name: "Responses", exact: true });
  await expect(responses.getByRole("button", { name: /^Open response / })).toHaveCount(1, STEP);
  const open = page.getByRole("button", { name: `Open response ${respondent.responseId}`, exact: true });
  const row = page.getByRole("row").filter({ has: open });
  for (const cell of ["Complete", "Form", ORGANISATION, String(SCREENS)]) {
    await expect(row.getByRole("cell", { name: cell, exact: true })).toBeVisible(STEP);
  }
  await open.click(STEP);
  const detail = page.getByRole("region", { name: "Response", exact: true });
  await expect(detail).toContainText(round.ids.respondent.email, STEP);
  await expect(detail).toContainText(round.answers[0]);
  const files = page.getByRole("region", { name: "Files", exact: true });
  const downloadPromise = page.waitForEvent("download");
  await files.getByRole("link", { name: `Download ${PDF_NAME}` }).click(STEP);
  expect(sha256Hex(readFileSync(await (await downloadPromise).path()))).toBe(sha256Hex(round.pdf));

  const review = page.getByRole("region", { name: "Confirming call and record sheet" });
  await review.getByLabel("Call date").fill(yesterdayUtc());
  await review.getByLabel("How the call was held").selectOption("phone");
  await review.getByRole("button", { name: "Save" }).click(STEP);
  await expect(review.getByRole("status")).toHaveText("Saved", STEP);
  const linkLabel = `Answer ${questionIdOfAnswer(respondent.responseId, round.answers[0])}`;
  for (const [hypothesis, verdict, link] of [["H5", "supports", linkLabel], ["H9", "no_evidence", null]] as const) {
    const group = page.getByRole("group", { name: hypothesis });
    await group.getByLabel("Verdict").selectOption(verdict);
    await group.getByLabel("Evidence sentence").fill(`j8 ${round.ids.runId} evidence ${hypothesis}`);
    if (link !== null) await group.getByLabel("Link").selectOption({ label: link });
    await group.getByRole("button", { name: "Save" }).click(STEP);
    await expect(group.getByRole("status")).toHaveText("Saved", STEP);
  }
  expect(rowCount("interview_reviews", "response_id", respondent.responseId)).toBe(1);
  expect(rowCount("interview_verdicts", "response_id", respondent.responseId)).toBe(2);
}

async function exportCohort(page: Page, round: ChainRound, respondent: ChainRespondent, baseURL: string): Promise<ExportLinks> {
  await openConsoleTab(page, "Export");
  const section = page.getByRole("region", { name: "Export", exact: true });
  const csvLink = section.getByRole("link", { name: "Download CSV" });
  const jsonLink = section.getByRole("link", { name: "Download JSON" });
  const links = { csv: await hrefOf(csvLink), json: await hrefOf(jsonLink), jsonIdentity: "" };
  const csv = parseCsv(await (await page.request.get(new URL(links.csv, baseURL).toString())).text());
  expect(csv[0]).toEqual([...EXPORT_COLUMNS]);
  expect(csv).toHaveLength(SCREENS + 1);
  const at = (name: string): number => csv[0].indexOf(name);
  for (const cells of csv.slice(1)) expect(cells[at("respondentId")]).toBe(respondent.respondentId);
  const typed = csv.slice(1).filter((cells) => cells[at("disposition")] === "answered").map((cells) => cells[at("answerText")]);
  expect(typed.sort()).toEqual([...round.answers].sort());
  const json = await exportRows(page, links.json, baseURL);
  expect(json.map((row) => row.responseStatus)).toEqual(Array(SCREENS).fill("complete"));
  await section.getByLabel(/Include identity/).check();
  await expect(jsonLink).toHaveAttribute("href", /includeIdentity=true/, STEP);
  links.jsonIdentity = await hrefOf(jsonLink);
  const identity = await exportRows(page, links.jsonIdentity, baseURL);
  expect(identity.map((row) => row.email)).toEqual(Array(SCREENS).fill(round.ids.respondent.email));
  return links;
}

async function withdrawAndCheck(page: Page, respondent: ChainRespondent, pdfKey: string): Promise<void> {
  const consents = rowCount("interview_consents", "respondent_id", respondent.respondentId);
  expect(consents).toBeGreaterThan(0);
  await withdrawFromRecorded(page);
  for (const line of [`Answers deleted: ${SCREENS}`, "Staff notes and judgements deleted: 3",
    "Uploaded files deleted: 1", `Consent records deleted: ${consents}`]) {
    await expect(page.getByText(line, { exact: true })).toBeVisible(STEP);
  }
  await expect(page.getByText(/Uploaded files not yet deleted/)).toHaveCount(0);
  for (const table of ["interview_answers", "interview_reviews", "interview_verdicts"] as const) {
    expect(rowCount(table, "response_id", respondent.responseId)).toBe(0);
  }
  for (const table of ["interview_responses", "interview_consents", "interview_artefacts"] as const) {
    expect(rowCount(table, "respondent_id", respondent.respondentId)).toBe(0);
  }
  const tombstone = runSqlite(`SELECT status, email, person_name FROM interview_respondents
  WHERE id = ${sqlLit(respondent.respondentId)}`);
  expect(tombstone).toEqual([{ status: "withdrawn", email: null, person_name: null }]);
  expect(readLocalR2(pdfKey)).toBeNull();
  const me = await page.request.get(INTERVIEW_ME_PATH);
  expect(me.status()).toBe(404);
  const meDetails = ((await me.json()) as { error: { details: Record<string, unknown> } }).error.details;
  expect(meDetails.code).toBe("invitation_not_found");
  const stampRow = runSqlite(`SELECT withdrawn_at FROM interview_respondents
  WHERE id = ${sqlLit(respondent.respondentId)}`)[0];
  const stamp = stampRow?.withdrawn_at;
  expect(typeof stamp).toBe("string");
  expect(meDetails.withdrawn).toBe(true);
  expect(meDetails.withdrawnAt).toBe(stamp);
  expect(meDetails.artefactsPendingDeletion).toBe(0);
  // EBATT-742 (A9(g), ruled 2026-11-19): a reload of /interview shows the withdrawn page, not the
  // no-invitation page, with the tombstone's date and none of the deletion counts.
  if (typeof stamp !== "string") throw new Error("the tombstone carries no withdrawal stamp");
  await page.reload();
  await expect(page.getByRole("heading", { name: "You have withdrawn from this interview" }))
    .toBeVisible(STEP);
  await expect(page.getByRole("heading", { name: "No interview invitation" })).toHaveCount(0);
  await expect(page.getByText(/Answers deleted/)).toHaveCount(0);
  await expect(page.locator("main time")).toHaveText(stamp.slice(0, 10));
}

async function expectExportWithout(page: Page, round: ChainRound, respondent: ChainRespondent, links: ExportLinks, baseURL: string): Promise<void> {
  const markers = [respondent.respondentId, round.ids.respondent.email, ...round.answers];
  const csvText = await (await page.request.get(new URL(links.csv, baseURL).toString())).text();
  expect(parseCsv(csvText)).toEqual([[...EXPORT_COLUMNS]]);
  for (const href of [links.json, links.jsonIdentity]) {
    const response = await page.request.get(new URL(href, baseURL).toString());
    expect(response.status()).toBe(200);
    const text = await response.text();
    const body = JSON.parse(text) as { result: { rowCount: number; rows: unknown[] } };
    expect(body.result.rowCount).toBe(0);
    expect(body.result.rows).toEqual([]);
    for (const marker of markers) expect(text).not.toContain(marker);
  }
  for (const marker of markers) expect(csvText).not.toContain(marker);
  await openConsole(page);
  await openCohortInConsole(page, round.cohortName);
  await openConsoleTab(page, "Responses");
  const responses = page.getByRole("region", { name: "Responses", exact: true });
  await expect(responses.getByText("No responses match.")).toBeVisible(STEP);
  await expect(page.getByRole("button", { name: `Open response ${respondent.responseId}` })).toHaveCount(0);
}

for (const [index, runId] of ROUND_RUN_IDS.entries()) {
  test(`[741-J8] round ${index + 1} of ${ROUND_RUN_IDS.length}: setup, invite, respond and upload, review and export, withdraw; the export drops the respondent`, async ({ browser, baseURL }) => {
    test.setTimeout(ROUND_TIMEOUT_MS);
    test.info().annotations.push(...E7_ANNOTATIONS);
    if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
    const round = chainRound(runId);
    cleanupRound(round);
    seedInterviewRun(round.ids, { gate: "unconfirmed", invitation: "none" });
    const opened: BrowserContext[] = [];
    try {
      const admin = await rolePage(browser, baseURL, round.ids.admin, opened);
      const superAdmin = await rolePage(browser, baseURL, round.ids.superAdmin, opened);
      const respondentPage = await rolePage(browser, baseURL, round.ids.respondent, opened);
      const invitationId = await test.step("J1 setup and invite", () => setupAndInvite(admin, superAdmin, round));
      const respondent = await test.step("J2 + J3 respond and upload", () => respondAndUpload(respondentPage, round, invitationId));
      const [pdfRow] = artefactsOf(respondent.respondentId);
      await test.step("J5 review", () => reviewResponse(superAdmin, round, respondent));
      const links = await test.step("J5 export", () => exportCohort(superAdmin, round, respondent, baseURL));
      await test.step("J4 withdraw", () => withdrawAndCheck(respondentPage, respondent, pdfRow.r2Key));
      expect(invitationStatus(invitationId)).toBe("withdrawn");
      await test.step("the export drops the respondent", () => expectExportWithout(superAdmin, round, respondent, links, baseURL));
    } finally {
      for (const context of opened) await context.close();
      cleanupRound(round);
    }
  });
}
