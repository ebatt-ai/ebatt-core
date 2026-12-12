/**
 * EBATT-838 §8.A (#2686) — the interview console's response list and detail show the viewer's local
 * time with the zone named, driven on a real Workers preview.
 *
 * One seeded complete A4 response (stored instants `2026-12-01 00:23:23` / `01:02:03` UTC) is read
 * in a Pacific/Auckland browser: 00:23:23 UTC is 13:23:23 NZDT and 01:02:03 UTC is 14:02:03 NZDT, so
 * the list's Started cell and the detail's Started/Completed `<time>` elements must carry the local
 * text while `<time datetime>` still carries the stored string. Under a browser that stayed in UTC
 * the same helper renders `00:23:23 UTC`, so the text assertion (and the in-page zone check) fail
 * rather than pass by accident.
 *
 * Gating: the `interview-e2e` job runs this file on the PR's local Workers preview
 * (playwright.interviews.config.ts: retries 0, workers 1). It self-skips unless that config ran it
 * (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL). `runSqlite` opens the repo-root `.wrangler/state` D1
 * that only a localhost preview shares, so a non-localhost external preview is skipped.
 *
 * Synthetic data only: every id is derived from the run id `ctimes838`; cleanup goes through
 * `cleanupInterviewRun` by exact id. The seeded cohort is selected in the console's `Pick a cohort`
 * picker before the row is asserted, so the 200-newest list cap on a shared local D1 cannot hide it.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-console-times.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import { UI_WAIT_MS, openConsoleTab } from "./support/setup-steps";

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

const ZONE = "Pacific/Auckland";
const STARTED = "2026-12-01 00:23:23";
const COMPLETED = "2026-12-01 01:02:03";
const STARTED_TEXT = "2026-12-01 13:23:23 NZDT";
const COMPLETED_TEXT = "2026-12-01 14:02:03 NZDT";
const GATE_CONFIRMED = "2026-11-30 20:00:00";
const GATE_CONFIRMED_TEXT = "2026-12-01 09:00:00 NZDT";
const REVIEW_SAVED = "2026-11-30 21:15:00";
const REVIEW_SAVED_TEXT = "2026-12-01 10:15:00 NZDT";
const VERDICT_RECORDED = "2026-11-30 22:30:00";
const VERDICT_RECORDED_TEXT = "2026-12-01 11:30:00 NZDT";
const CONSOLE_PATH = "/admin-interviews";
const RESPONSE_ID = "irs_e2e_ctimes838";
const RESPONDENT_ID = "irp_e2e_ctimes838";

test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
// File level, not per test: only a file-scope test.use changes the browser context's zone.
test.use({ timezoneId: ZONE });

const ids = interviewRunIds("ctimes838");
const SET = bankSet("A4");
if (SET === null) throw new Error("no current A4 bank set");

test.beforeAll(() => {
  seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, status)
VALUES (${sqlLit(RESPONDENT_ID)}, ${sqlLit(ids.invitationId)}, ${sqlLit(ids.cohortId)},
        'invitation', ${sqlLit(ids.respondent.userId)}, ${sqlLit(ids.respondent.email)},
        'E2E Respondent', 'E2E Org', 'E2E synthetic role', 'installer', 'NZ', '["solar_hybrid"]',
        'active');
INSERT INTO interview_responses
  (id, respondent_id, guide_id, bank_version, mode, status, completion_basis, started_at, completed_at)
VALUES (${sqlLit(RESPONSE_ID)}, ${sqlLit(RESPONDENT_ID)}, 'A4', ${sqlLit(SET.version)}, 'form',
        'complete', 'respondent_submitted', ${sqlLit(STARTED)}, ${sqlLit(COMPLETED)});
UPDATE interview_gate_confirmations SET confirmed_at = ${sqlLit(GATE_CONFIRMED)}
 WHERE id = ${sqlLit(ids.confirmationId)};
INSERT INTO interview_reviews (id, response_id, recorded_by, updated_at)
VALUES ('irev_e2e_ctimes838', ${sqlLit(RESPONSE_ID)}, ${sqlLit(ids.superAdmin.userId)},
        ${sqlLit(REVIEW_SAVED)});
INSERT INTO interview_verdicts
  (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by, recorded_at)
VALUES ('iver_e2e_ctimes838', ${sqlLit(RESPONSE_ID)}, 'H5', 'supports', 'e2e evidence',
        ${sqlLit(ids.superAdmin.userId)}, ${sqlLit(VERDICT_RECORDED)});`);
});
test.afterAll(() => cleanupInterviewRun(ids));

test("[838] the list and the detail show the viewer's local time with its zone", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await page.context().addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);
  await page.goto(`${CONSOLE_PATH}?tab=responses`);

  // The run must not pass by silently staying in UTC: check the page's zone before any date.
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(zone).toBe(ZONE);

  // Narrow the list to the seed's own cohort, so the 200-newest cap cannot hide the row.
  await page.getByRole("combobox", { name: "Pick a cohort" }).selectOption(ids.cohortId);

  const open = page.getByRole("button", { name: `Open response ${RESPONSE_ID}` });
  await expect(open).toBeVisible({ timeout: UI_WAIT_MS });
  const cell = open.locator("xpath=ancestor::tr").locator("time");
  await expect(cell).toHaveText(STARTED_TEXT, { timeout: UI_WAIT_MS });
  await expect(cell).toHaveAttribute("datetime", STARTED, { timeout: UI_WAIT_MS });

  await open.click();
  const started = page.locator("dt", { hasText: "Started" }).locator("xpath=following-sibling::dd[1]/time");
  const completed = page.locator("dt", { hasText: "Completed" }).locator("xpath=following-sibling::dd[1]/time");
  await expect(started).toHaveText(STARTED_TEXT, { timeout: UI_WAIT_MS });
  await expect(started).toHaveAttribute("datetime", STARTED, { timeout: UI_WAIT_MS });
  await expect(completed).toHaveText(COMPLETED_TEXT, { timeout: UI_WAIT_MS });
  await expect(completed).toHaveAttribute("datetime", COMPLETED, { timeout: UI_WAIT_MS });
});

test("[838] the gate, the review and the verdict show the viewer's local time with its zone", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await page.context().addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);
  await page.goto(`${CONSOLE_PATH}?tab=responses`);

  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(zone).toBe(ZONE);

  // Narrow the list to the seed's own cohort, so the 200-newest cap cannot hide the row.
  await page.getByRole("combobox", { name: "Pick a cohort" }).selectOption(ids.cohortId);
  const open = page.getByRole("button", { name: `Open response ${RESPONSE_ID}` });
  await expect(open).toBeVisible({ timeout: UI_WAIT_MS });
  await open.click();

  // The review's "Last saved by" paragraph, scoped to its own section.
  const reviewSection = page.locator('section[aria-labelledby="interview-console-review"]');
  const saved = reviewSection.locator("p").filter({ hasText: /^Last saved by/ });
  await expect(saved).toBeVisible({ timeout: UI_WAIT_MS });
  const savedTime = saved.locator("time");
  await expect(savedTime).toHaveText(REVIEW_SAVED_TEXT, { timeout: UI_WAIT_MS });
  await expect(savedTime).toHaveAttribute("datetime", REVIEW_SAVED, { timeout: UI_WAIT_MS });

  // The H5 verdict row's "Recorded by" paragraph, scoped to the H5 fieldset.
  const h5 = page.locator("fieldset").filter({ has: page.locator("legend", { hasText: /^H5$/ }) });
  const recorded = h5.locator("p").filter({ hasText: /^Recorded by/ });
  await expect(recorded).toBeVisible({ timeout: UI_WAIT_MS });
  const recordedTime = recorded.locator("time");
  await expect(recordedTime).toHaveText(VERDICT_RECORDED_TEXT, { timeout: UI_WAIT_MS });
  await expect(recordedTime).toHaveAttribute("datetime", VERDICT_RECORDED, { timeout: UI_WAIT_MS });

  // The launch-gate confirmation sentence, scoped to the gate section.
  await openConsoleTab(page, "Cohort setup");
  const gateSection = page.locator('section[aria-labelledby="interview-console-gate"]');
  const confirmed = gateSection.locator("p").filter({ hasText: /^Confirmed by/ });
  await expect(confirmed).toBeVisible({ timeout: UI_WAIT_MS });
  const confirmedTime = confirmed.locator("time");
  await expect(confirmedTime).toHaveText(GATE_CONFIRMED_TEXT, { timeout: UI_WAIT_MS });
  await expect(confirmedTime).toHaveAttribute("datetime", GATE_CONFIRMED, { timeout: UI_WAIT_MS });
});
