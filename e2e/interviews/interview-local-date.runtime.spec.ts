/**
 * EBATT-835 §8.A (#2644) — the respondent's local calendar day after "Recorded on" and
 * "Withdrawn on", driven on a real Workers preview.
 *
 * One seeded complete respondent (stored instant `2026-11-30 20:00:00` UTC) loads `/interview` in
 * Pacific/Auckland: 20:00 UTC on 30 November is 09:00 on 1 December (NZDT), so "Recorded on" must
 * read `2026-12-01` while `<time datetime>` still carries the stored string. The respondent row is
 * then tombstoned in place (the withdrawal the route would write), the page reloads, and the 404's
 * `withdrawn_earlier` screen must read "Withdrawn on" `2026-12-01` with the same `datetime`. Under a
 * browser that stayed in UTC the same helper renders `2026-11-30`, so the date assertion and the
 * in-page zone assertion both fail rather than pass by accident.
 *
 * Gating: the `interview-e2e` job runs this file on the PR's local Workers preview
 * (playwright.interviews.config.ts: retries 0, workers 1). It self-skips unless that config ran it
 * (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL). `runSqlite` opens the repo-root `.wrangler/state` D1
 * that only a localhost preview shares, so a non-localhost external preview is skipped.
 *
 * Synthetic data only: every id is derived from the run id `ldate835`; the address is
 * `<role>-ldate835@e2e.invalid`. Cleanup goes through `cleanupInterviewRun` by exact id.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-local-date.runtime.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { INTERVIEW_PAGE_PATH } from "../../src/lib/interviews/interview-api";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import { RECORDED_HEADING } from "./support/respond-steps";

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
const STORED_INSTANT = "2026-11-30 20:00:00";
const LOCAL_DAY = "2026-12-01";
const WITHDRAWN_HEADING = "You have withdrawn from this interview";
const UI_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 120_000;

const ids = interviewRunIds("ldate835");
const SET = bankSet("A4");
if (SET === null) throw new Error("no current A4 bank set");
const RESPONDENT_ID = "irp_e2e_ldate835";
const RESPONSE_ID = "irs_e2e_ldate835";

/** The `<time>` of the "Recorded on" / "Withdrawn on" paragraph. */
function storedTime(page: Page, label: string) {
  return page.locator("p", { hasText: label }).locator("time");
}

test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
// File level, not per test: only a file-scope test.use changes the browser context's zone.
test.use({ timezoneId: ZONE });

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
        'complete', 'respondent_submitted', ${sqlLit(STORED_INSTANT)}, ${sqlLit(STORED_INSTANT)});`);
});
test.afterAll(() => cleanupInterviewRun(ids));

test("[835] the recorded and the withdrawn screen show the respondent's local day", async ({
  page, baseURL,
}) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await page.context().addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);

  await page.goto(INTERVIEW_PAGE_PATH);
  await page.getByRole("heading", { name: RECORDED_HEADING }).waitFor({ timeout: UI_TIMEOUT_MS });

  // The run must not pass by silently staying in UTC.
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(zone).toBe(ZONE);

  const recorded = storedTime(page, "Recorded on");
  await expect(recorded).toHaveText(LOCAL_DAY);
  await expect(recorded).toHaveAttribute("datetime", STORED_INSTANT);

  // Tombstone in place with withdrawal.ts's invitation and respondent columns, but a fixed
  // withdrawn_at; its response/consent deletes are skipped (the withdrawn lookup never reads them,
  // and cleanupInterviewRun removes the response). The invitation keeps its address.
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
UPDATE interview_invitations
   SET status = 'withdrawn', updated_at = datetime('now')
 WHERE id = ${sqlLit(ids.invitationId)} AND status = 'sent';
UPDATE interview_respondents
   SET status = 'withdrawn', withdrawn_at = ${sqlLit(STORED_INSTANT)},
       updated_at = datetime('now'), email = NULL, person_name = NULL,
       organisation_name = NULL, role_title = NULL, country = NULL, sectors_json = NULL,
       sector_other = NULL, user_id = NULL, manufacturer_user_id = NULL
 WHERE id = ${sqlLit(RESPONDENT_ID)} AND status = 'active';`);

  await page.reload();
  await page.getByRole("heading", { name: WITHDRAWN_HEADING }).waitFor({ timeout: UI_TIMEOUT_MS });

  const withdrawn = storedTime(page, "Withdrawn on");
  await expect(withdrawn).toHaveText(LOCAL_DAY);
  await expect(withdrawn).toHaveAttribute("datetime", STORED_INSTANT);
});
