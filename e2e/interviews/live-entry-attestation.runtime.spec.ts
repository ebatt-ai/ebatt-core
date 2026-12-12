/**
 * EBATT-852 Sprint 4 (§8.A, programme consent-v2-2026-12 C5) — the live-entry consent row records
 * how and when the notice was given, on a real Workers preview.
 *
 * Four serial legs against the local preview and its local D1:
 *   [852-a] a POST without `noticeGiven` is 400 invalid_body naming the field, and writes no respondent.
 *   [852-b] a POST with it is 201, and the consent row stores consent@2-live / operator_attested /
 *           read_aloud / the date.
 *   [852-c] GET /responses/{id} returns the same consent and notice details.
 *   [852-d] cleanup leaves no row for the run.
 *
 * Gating: the `interview-e2e` job runs this file through `playwright.interviews.config.ts`, which
 * starts the capture server and the local preview. It self-skips unless that config ran it
 * (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL). `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares, so a non-localhost external preview is skipped.
 *
 * Synthetic data only: every id derives from the run id `lict852`, and the afterAll cleanup repeats
 * leg [852-d] as a safety net.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx playwright test --config playwright.interviews.config.ts \
 *     e2e/interviews/live-entry-attestation.runtime.spec.ts
 */
import { expect, test, type APIResponse } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { INTERVIEW_LIVE_ENTRY_CONSENT_VERSION } from "../../src/lib/interviews/content/consent-texts";
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";

const RESPONSES_PATH = "/api/v1/admin/interviews/responses";
const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const ids = interviewRunIds("lict852");
const NOTICE_DATE = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
let created: { respondentId: string; responseId: string } | null = null;

const SET = bankSet("A4");
if (SET === null) throw new Error("no current A4 bank set");
const answers = SET.questions.map((question) => ({ questionId: question.id, disposition: "declined" }));
const baseBody = {
  cohortId: ids.cohortId, guideId: "A4",
  consentTextVersion: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION, consentAttested: true,
  respondent: { channelRole: "installer", sectors: ["solar_hybrid"], personName: "E2E Notice Entry" },
  interview: { date: NOTICE_DATE, medium: "phone", presentNames: ["E2E Operator"] },
  answers,
};

/** The record the 201 leg stores; later legs fail loudly rather than reading a null. */
function requireCreated(): { respondentId: string; responseId: string } {
  if (created === null) throw new Error("[852-b] did not record the entry");
  return created;
}

interface EntryBody {
  result: { respondentId: string; responseId: string };
}

interface ErrorBody {
  error: { type: string; message: string; details?: { code?: string; fields?: string[] } };
}

interface DetailBody {
  result: {
    consent: {
      consentTextVersion: string;
      method: string;
      noticeGivenMethod: string | null;
      noticeGivenAt: string | null;
    } | null;
  };
}

test.describe.configure({ mode: "serial" });
test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");
test.skip(EXTERNAL_PREVIEW, "Needs the LOCAL D1 (runSqlite); a non-localhost preview is unreachable.");
test.beforeAll(() => seedInterviewRun(ids, { gate: "confirmed", invitation: "none" }));
test.afterAll(() => cleanupInterviewRun(ids));

test("[852-a] a live entry without the notice details is 400 invalid_body and writes no respondent", async ({
  page, baseURL,
}) => {
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await page.context().addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);

  const response = await page.request.post(RESPONSES_PATH, { data: baseBody });
  expect(response.status()).toBe(400);
  const body = await response.json() as ErrorBody;
  expect(body.error.details?.code).toBe("invalid_body");
  expect(body.error.details?.fields ?? []).toContain("noticeGiven");

  const rows = runSqlite(`SELECT COUNT(*) AS n FROM interview_respondents
    WHERE cohort_id = ${sqlLit(ids.cohortId)}`);
  expect(Number(rows[0].n)).toBe(0);
});

test("[852-b] a live entry with the notice details is 201 and stores them on the consent row", async ({
  page, baseURL,
}) => {
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await page.context().addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);

  const response = await page.request.post(RESPONSES_PATH, {
    data: { ...baseBody, noticeGiven: { method: "read_aloud", date: NOTICE_DATE } },
  });
  expect(response.status()).toBe(201);
  const body = await response.json() as EntryBody;
  expect(body.result.respondentId).toBeTruthy();
  expect(body.result.responseId).toBeTruthy();
  created = { respondentId: body.result.respondentId, responseId: body.result.responseId };

  const rows = runSqlite(`SELECT consent_text_version, method, notice_given_method, notice_given_at
    FROM interview_consents WHERE respondent_id = ${sqlLit(created.respondentId)}`);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual({
    consent_text_version: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
    method: "operator_attested",
    notice_given_method: "read_aloud",
    notice_given_at: NOTICE_DATE,
  });
});

test("[852-c] the response detail returns the same notice details", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  const entry = requireCreated();
  await page.context().addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);

  const response: APIResponse = await page.request.get(
    `${RESPONSES_PATH}/${encodeURIComponent(entry.responseId)}`,
  );
  expect(response.status()).toBe(200);
  const body = await response.json() as DetailBody;
  expect(body.result.consent).toMatchObject({
    consentTextVersion: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
    method: "operator_attested",
    noticeGivenMethod: "read_aloud",
    noticeGivenAt: NOTICE_DATE,
  });
});

test("[852-d] cleanup leaves no row for the run", async () => {
  const entry = requireCreated();

  cleanupInterviewRun(ids);

  const counts = runSqlite(`SELECT
    (SELECT COUNT(*) FROM interview_cohorts WHERE id = ${sqlLit(ids.cohortId)}) AS cohorts,
    (SELECT COUNT(*) FROM interview_respondents WHERE cohort_id = ${sqlLit(ids.cohortId)}) AS respondents,
    (SELECT COUNT(*) FROM interview_consents WHERE respondent_id = ${sqlLit(entry.respondentId)}) AS consents,
    (SELECT COUNT(*) FROM interview_responses WHERE respondent_id = ${sqlLit(entry.respondentId)}) AS responses,
    (SELECT COUNT(*) FROM interview_answers WHERE response_id = ${sqlLit(entry.responseId)}) AS answers,
    (SELECT COUNT(*) FROM interview_invitations WHERE cohort_id = ${sqlLit(ids.cohortId)}) AS invitations`);
  expect(counts).toHaveLength(1);
  for (const [table, count] of Object.entries(counts[0])) {
    expect(Number(count), table).toBe(0);
  }
});
