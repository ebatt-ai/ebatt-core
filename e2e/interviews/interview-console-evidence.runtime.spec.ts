/**
 * EBATT-730 §8.A Sprint 9 (non-gating) — the interview console driven on a real Workers preview.
 *
 * The browser-free probe (scripts/verify-interview-console-evidence.ts) proves the server half of the
 * board, the review and the verdicts (RA-730a-k) but cannot click. This spec seeds one localhost
 * session with a super_admin operator, one invited A4 cohort and one complete A4@2 response, then
 * records the confirming call and both verdicts through the console's own forms, reloads the
 * evidence and asserts the tally moved by exactly one — spec §8's end-to-end flow.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.interviews.config.ts) and the preview is local, because runSqlite opens the repo-root
 * `.wrangler/state` D1 that a localhost preview shares.
 *
 * Gating: since EBATT-733 it runs in the `interview-e2e` job (playwright.interviews.config.ts),
 * which fails on any skipped test. The jsdom component suites plus the eleven probe legs still
 * prove the clicks browser-free.
 *
 * [738-J5] (EBATT-738, ic-e2e E5) seeds two runs through `support/fixtures.ts` and `support/review.ts`,
 * uploads a PDF as the respondent, then walks list → detail → download (sha256 compared) → CSV and JSON
 * export with identity off and on, asserting nothing from the bystander cohort; the respondent's DELETE
 * removes the R2 object before `cleanupInterviewRun` removes the D1 rows.
 *
 * Every fixture id and address is this spec's own, outside the probe's `ra730-%@e2e.invalid`
 * pattern, so the probe and this spec can run against one local D1. Cleanup deletes by those ids
 * only, children first, never `LIKE`.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-console-evidence.runtime.spec.ts
 */
import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../../src/lib/interviews/content/gate-checklists";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { openConsoleTab } from "./support/setup-steps";
import {
  UPLOAD_FILE_NAME, deleteAsRespondent, expectCohortCsv, expectCohortJson, samplePdf, type ExportExpectation,
  seedRespondentResponse, sha256Hex, storedArtefactSha256, uploadAsRespondent, withCleanup,
} from "./support/review";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";

const CONSOLE_PATH = "/admin-interviews";

/** The pinned A4@2 set: eleven A4 questions and the common closing question (12 answers). */
const QUESTION_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

const FIXTURE = {
  userId: "730f0000-0000-4000-8000-000000000001",
  email: "ra730e2e-ops@e2e.invalid",
  sessionId: "730f0000-0000-4000-8000-000000000001e2e730ui",
  cohortId: "icoh_730e2e",
  cohortName: "EBATT-730 E2E cohort",
  confirmationId: "igc_730e2e",
  invitationId: "iinv_730e2e",
  respondentId: "irp_730e2e",
  consentId: "ico_730e2e",
  responseId: "irs_730e2e",
  organisation: "RA 730 E2E Org",
} as const;

/** Yesterday's UTC date: the review form refuses a future call (A7). */
function utcDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

function cleanup(): void {
  const response = `SELECT id FROM interview_responses WHERE id = ${sqlLit(FIXTURE.responseId)}`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_verdicts WHERE response_id IN (${response});
DELETE FROM interview_reviews WHERE response_id IN (${response});
DELETE FROM interview_answers WHERE response_id IN (${response});
DELETE FROM interview_messages WHERE response_id IN (${response});
DELETE FROM interview_artefacts WHERE respondent_id = ${sqlLit(FIXTURE.respondentId)};
DELETE FROM interview_responses WHERE id = ${sqlLit(FIXTURE.responseId)};
DELETE FROM interview_consents WHERE id = ${sqlLit(FIXTURE.consentId)};
DELETE FROM interview_respondents WHERE id = ${sqlLit(FIXTURE.respondentId)};
DELETE FROM interview_invitations WHERE id = ${sqlLit(FIXTURE.invitationId)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(FIXTURE.confirmationId)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(FIXTURE.cohortId)};
DELETE FROM memberships WHERE user_id = ${sqlLit(FIXTURE.userId)};
DELETE FROM user_sessions WHERE id = ${sqlLit(FIXTURE.sessionId)};
DELETE FROM users WHERE id = ${sqlLit(FIXTURE.userId)};`);
}

function seed(): void {
  cleanup();
  const answerRows = QUESTION_IDS.map((questionId, index) => `(${sqlLit(`ians_730e2e_${index + 1}`)},
    ${sqlLit(FIXTURE.responseId)}, ${sqlLit(questionId)}, 1, 'answered',
    ${sqlLit(`ra730e2e synthetic answer ${String(index + 1).padStart(2, "0")}`)}, 'form')`).join(",\n  ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(FIXTURE.userId)}, ${sqlLit(FIXTURE.email)}, 1, 'e2e.invalid', 'business', 'RA', '730E2E',
   'active', 'ebatt', 'super_admin');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(FIXTURE.sessionId)}, ${sqlLit(FIXTURE.userId)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${sqlLit(FIXTURE.userId)}, 'org_ebatt', 'owner', 'operator');
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(FIXTURE.cohortId)}, 'invited', 'A4', ${sqlLit(FIXTURE.cohortName)}, 0, 'open',
        ${sqlLit(FIXTURE.userId)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(FIXTURE.confirmationId)}, ${sqlLit(FIXTURE.cohortId)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(FIXTURE.userId)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(FIXTURE.invitationId)}, ${sqlLit(FIXTURE.cohortId)}, ${sqlLit(FIXTURE.email)},
        'RA 730E2E Respondent', ${sqlLit(FIXTURE.organisation)}, 'installer', 'sent',
        ${sqlLit(FIXTURE.confirmationId)}, datetime('now'), ${sqlLit(FIXTURE.userId)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, status)
VALUES (${sqlLit(FIXTURE.respondentId)}, ${sqlLit(FIXTURE.invitationId)}, ${sqlLit(FIXTURE.cohortId)},
        'invitation', NULL, ${sqlLit(FIXTURE.email)}, 'RA 730E2E Respondent',
        ${sqlLit(FIXTURE.organisation)}, 'RA synthetic role', 'installer', 'NZ',
        '["solar_hybrid"]', 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
VALUES (${sqlLit(FIXTURE.consentId)}, ${sqlLit(FIXTURE.respondentId)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, '["form"]', 'self', NULL);
INSERT INTO interview_responses
  (id, respondent_id, guide_id, bank_version, mode, status, completion_basis, started_at, completed_at)
VALUES (${sqlLit(FIXTURE.responseId)}, ${sqlLit(FIXTURE.respondentId)}, 'A4', 'A4@2', 'form', 'complete',
        'respondent_submitted', datetime('now'), datetime('now'));
INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, source)
VALUES
  ${answerRows};`);
}

test("[730-S9] an operator records a call and two verdicts, and the tally moves by one", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  seed();
  try {
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
    ]);

    await page.goto(`${baseURL}${CONSOLE_PATH}`);
    await openConsoleTab(page, "Evidence");

    const progress = page.getByTestId("od35-progress");
    await expect(progress).toBeVisible({ timeout: 30_000 });
    const before = Number(((await progress.textContent()) ?? "").split(" of ")[0]);

    await openConsoleTab(page, "Cohorts");
    await page.getByRole("button", { name: `Open ${FIXTURE.cohortName}` }).click({ timeout: 30_000 });
    await openConsoleTab(page, "Responses");
    await page.getByRole("button", { name: `Open response ${FIXTURE.responseId}` })
      .click({ timeout: 30_000 });

    const review = page.getByRole("region", { name: "Confirming call and record sheet" });
    await expect(review).toBeVisible({ timeout: 30_000 });
    await review.getByLabel("Call date").fill(utcDate(-1));
    await review.getByLabel("How the call was held").selectOption("phone");
    await review.getByRole("button", { name: "Save" }).click({ timeout: 30_000 });
    await expect(review.getByRole("status")).toHaveText("Saved", { timeout: 30_000 });

    const h5 = page.getByRole("group", { name: "H5" });
    await expect(h5).toBeVisible({ timeout: 30_000 });
    await h5.getByLabel("Verdict").selectOption("supports");
    await h5.getByLabel("Evidence sentence").fill("ra730e2e synthetic evidence H5");
    await h5.getByLabel("Link").selectOption({ value: "answer:ians_730e2e_3" });
    await h5.getByRole("button", { name: "Save" }).click({ timeout: 30_000 });
    await expect(h5.getByRole("status")).toHaveText("Saved", { timeout: 30_000 });

    const h9 = page.getByRole("group", { name: "H9" });
    await expect(h9).toBeVisible({ timeout: 30_000 });
    await h9.getByLabel("Verdict").selectOption("no_evidence");
    await h9.getByLabel("Evidence sentence").fill("ra730e2e synthetic evidence H9");
    await h9.getByRole("button", { name: "Save" }).click({ timeout: 30_000 });
    await expect(h9.getByRole("status")).toHaveText("Saved", { timeout: 30_000 });

    await openConsoleTab(page, "Evidence");
    await page.getByRole("button", { name: "Reload evidence" }).click({ timeout: 30_000 });
    await expect(progress).toHaveText(`${before + 1} of 2`, { timeout: 30_000 });
  } finally {
    cleanup();
  }
});

test("[738-J5] an operator reads the list and a response, downloads its file and exports the cohort",
  async ({ page, context, browser, baseURL }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);
  test.info().annotations.push({
    type: "E-7 open owner item",
    description: "EBATT-726 A12.7 (live-entry contact guards) is not exercised by J5 and is not asserted",
  });
  if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

  const ids = interviewRunIds("j5review");
  const other = interviewRunIds("j5other");
  const bytes = samplePdf(ids.runId);
  const respondentContext = await browser.newContext({ baseURL });
  let artefactId: string | null = null;
  await withCleanup(async () => {
    seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
    seedInterviewRun(other, { gate: "confirmed", invitation: "sent" });
    const mine = seedRespondentResponse(ids, ["form", "upload"]);
    const theirs = seedRespondentResponse(other, ["form", "upload"]);
    await respondentContext.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
    artefactId = await uploadAsRespondent(respondentContext.request, bytes, UPLOAD_FILE_NAME);
    expect(storedArtefactSha256(artefactId)).toBe(sha256Hex(bytes));

    await context.addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);
    await page.goto(`${baseURL}${CONSOLE_PATH}`);
    await openConsoleTab(page, "Cohorts");
    await page.getByRole("button", { name: `Open ${ids.cohortName}` }).click({ timeout: 30_000 });
    await openConsoleTab(page, "Responses");

    const responses = page.getByRole("region", { name: "Responses", exact: true });
    // Page-rooted: `filter({ has })` re-roots its inner locator at the row, so it must not carry a region.
    const openMine = page.getByRole("button", { name: `Open response ${mine.responseId}`, exact: true });

    await test.step("list", async () => {
      // The cohort read clears the rows first and the unfiltered list holds j5other too, so a bare
      // count of 0 for the bystander could pass during the gap: settle on one row first.
      await expect(responses.getByRole("button", { name: /^Open response / })).toHaveCount(1, { timeout: 30_000 });
      const cells = responses.getByRole("row").filter({ has: openMine }).getByRole("cell");
      await expect(cells.nth(2)).toHaveText("In progress");
      await expect(cells.nth(3)).toHaveText("Form");
      await expect(cells.nth(4)).toHaveText("E2E Org");
      await expect(cells.nth(5)).toHaveText("3");
      await expect(page.getByRole("button", { name: `Open response ${theirs.responseId}` })).toHaveCount(0);
    });

    await test.step("detail and download", async () => {
      await openMine.click({ timeout: 30_000 });
      const detail = page.getByRole("region", { name: "Response", exact: true });
      await expect(detail).toContainText(ids.respondent.email, { timeout: 30_000 });
      await expect(detail).toContainText(mine.answerTexts[0]);
      const files = page.getByRole("region", { name: "Files", exact: true });
      await expect(files.getByText(UPLOAD_FILE_NAME)).toBeVisible({ timeout: 30_000 });
      const downloadPromise = page.waitForEvent("download");
      await files.getByRole("link", { name: `Download ${UPLOAD_FILE_NAME}` }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe(`${String(artefactId)}.pdf`);
      expect(sha256Hex(readFileSync(await download.path()))).toBe(sha256Hex(bytes));
    });

    await test.step("export", async () => {
      await openConsoleTab(page, "Export");
      const exportSection = page.getByRole("region", { name: "Export", exact: true });
      const csvLink = exportSection.getByRole("link", { name: "Download CSV" });
      const jsonLink = exportSection.getByRole("link", { name: "Download JSON" });
      const want: ExportExpectation = { cohortId: ids.cohortId, mine, identityEmail: null,
        forbidden: [theirs.respondentId, `j5 ${other.runId}`] };
      await expectCohortCsv(page.request, await csvLink.getAttribute("href"), baseURL, want);
      await expectCohortJson(page.request, await jsonLink.getAttribute("href"), baseURL, want);
      await exportSection.getByLabel(/Include identity/).check();
      await expect(jsonLink).toHaveAttribute("href", /includeIdentity=true/, { timeout: 30_000 });
      await expectCohortJson(page.request, await jsonLink.getAttribute("href"), baseURL,
        { ...want, identityEmail: ids.respondent.email });
    });
  }, async () => {
    try {
      if (artefactId !== null) await deleteAsRespondent(respondentContext.request, artefactId);
    } finally {
      await respondentContext.close();
      cleanupInterviewRun(ids);
      cleanupInterviewRun(other);
    }
  });
});
