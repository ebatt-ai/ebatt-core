/**
 * EBATT-BUGFIX-2867 §8.A (final sprint) — the respondent consent screen on a real Workers preview
 * shows the approved consent@4 notice: the Nelson postal address, the 36-month retention sentence,
 * the AI-analysis sentence, the AI section's "written in advance" wording, no retired
 * role-and-sectors phrase, and no draft banner.
 *
 * It also agrees through the UI (Continue → sector → start), requires the start POST to be 2xx and
 * reads the live interview_consents row back from the local D1: exactly one row, version consent@4.
 * It fails if `/interview` still renders `consent@3` or seeds a different version, so it cannot pass
 * vacuously. Runs in the gating `interview-e2e` job (`playwright.interviews.config.ts`,
 * `**\/*.runtime.spec.ts`); the interview surface's runtime gate is that Playwright suite
 * (programme decision D3, as recorded in e2e/interviews/needs-survey.runtime.spec.ts:2-4), so no
 * new `.github/ra-legs/` file is added.
 *
 * This spec self-skips outside the Workers-runtime config (E2E_RUNTIME_CONFIG /
 * E2E_PREVIEW_BASE_URL) and cannot run against a non-localhost external preview because
 * `seedInterviewRun` uses `runSqlite`, which opens the repo-root `.wrangler/state` D1 that only a
 * localhost preview shares.
 *
 * Fixtures: run id `cnsv845` via `interviewRunIds`; `seedInterviewRun(ids, { gate: "confirmed",
 * invitation: "sent" })`; `cleanupInterviewRun(ids)` runs in `finally`. Cleanup deletes by exact id
 * only, children first, never `LIKE`. The fixture derives the gate's consent version from
 * INTERVIEW_ACTIVE_CONSENT_VERSION, so moving the constant moves the seed too.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/consent-v2.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";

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
const STEP = { timeout: 30_000 };
const TEST_TIMEOUT_MS = 90_000;
const RUN_ID = "cnsv845";
const INTERVIEW_PATH = "/interview";
const ME_PATH = "/api/v1/interviews/me";

const NELSON_ADDRESS =
  "eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand";
const RETENTION =
  "Until this research ends, and no more than 36 months after the round closes. Then we delete it or remove anything that identifies you.";
const DRAFT_BANNER = "Draft notice: this wording has not been through legal review.";
const AI_WRITTEN_IN_ADVANCE =
  "The questions and the interviewer's other words are written in advance, not by the AI.";
const RETIRED_AI_PHRASE = "the role and sectors you chose, go to Anthropic";
const RECORDED_CONSENT = "consent@4";

test("[2867] /interview shows the consent@4 notice and agreeing records consent@4 with a 2xx", async ({
  page, baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

  const ids = interviewRunIds(RUN_ID);
  seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
  try {
    await page.context().addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
    await page.goto(`${baseURL}${INTERVIEW_PATH}`);

    const notice = page.locator("main");
    await expect(notice.getByText(NELSON_ADDRESS)).toBeVisible(STEP);
    await expect(notice.getByText(RETENTION)).toBeVisible(STEP);
    await expect(notice.getByText(/We may later analyse the answers you give with AI/)).toBeVisible(STEP);
    await expect(notice.getByText(DRAFT_BANNER)).toHaveCount(0);
    await expect(notice.getByText(AI_WRITTEN_IN_ADVANCE)).toBeVisible(STEP);
    await expect(notice.getByText(RETIRED_AI_PHRASE)).toHaveCount(0);

    // Agree through the UI: Continue → sector → start. The start POST writes the consent row.
    await page.getByRole("button", { name: "Continue" }).click(STEP);
    await page.getByLabel("Solar and hybrid").check(STEP);
    const startResponse = page.waitForResponse(
      (response) => response.url().endsWith(ME_PATH) && response.request().method() === "POST",
      STEP,
    );
    await page.getByRole("button", { name: "Agree and start the interview" }).click(STEP);
    const response = await startResponse;
    expect(response.status()).toBeGreaterThanOrEqual(200);
    expect(response.status()).toBeLessThan(300);
    await expect(page.getByText("1 of 12", { exact: true })).toBeVisible(STEP);

    const stored = runSqlite(`SELECT consent_text_version AS version FROM interview_consents
      WHERE respondent_id = (SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(ids.invitationId)})
        AND superseded_at IS NULL`);
    expect(stored).toHaveLength(1);
    expect(String(stored[0].version)).toBe(RECORDED_CONSENT);
  } finally {
    cleanupInterviewRun(ids);
  }
});
