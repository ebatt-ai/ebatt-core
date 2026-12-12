/**
 * EBATT-737 (programme ic-e2e, P04; PRD §4 J3/J4, §5 E4) — respondent uploads and withdrawal in a
 * browser, on the gating `interview-e2e` job's local Workers preview (playwright.interviews.config.ts).
 *
 * J3: a form-only respondent sees no upload panel and the API refuses `upload_not_consented`; a
 * respondent who ticked "Upload files" uploads a PDF and a CSV through the panel (bytes read back
 * from local R2 and sha256 matched in D1) and removes the CSV. J4: the same respondent withdraws from
 * the answering stage through WithdrawPanel; D1 rows, R2 objects and respondent routes are checked.
 *
 * PRD E-7: EBATT-720 A9(a)/(i), EBATT-720 A8 and EBATT-726 A12.7 are annotated, never asserted
 * (SPEC amendments 4-5). EBATT-720 A9(g) — the reload after a withdrawal — was ruled by the owner on
 * 2026-11-19 (`docs/prds/EBATT-A9G-DEPS-PRD-2026-11-19.md`, A-1) and is asserted in J4's last step
 * since EBATT-742.
 */
import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { INTERVIEW_ARTEFACT_PREFIX } from "../../src/lib/interviews/artefact-storage";
import {
  INTERVIEW_ARTEFACTS_PATH, INTERVIEW_ME_PATH, INTERVIEW_PAGE_PATH,
} from "../../src/lib/interviews/interview-api";
import { deleteLocalR2, readLocalR2 } from "./support/local-r2";
import {
  cleanupInterviewRun, interviewRunIds, invitationStatus, seedInterviewRun, sessionCookie,
  type InterviewRunIds,
} from "./support/fixtures";
import {
  answerScreen, removeThroughList, startInterview, uploadThroughPanel,
} from "./support/respond-steps";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const formOnly = interviewRunIds("formonly737");
const uploader = interviewRunIds("upload737");
const UI_TIMEOUT_MS = 30_000;
const ANSWER = "E2E synthetic answer 737";
const PDF_NAME = "e2e737-sample.pdf";
const CSV_NAME = "e2e737-sample.csv";
const PDF_SIZE = 2048;

/** The `pdfBytes` shape of scripts/verify-interview-artefacts.ts:255-261. */
function pdfBytes(size: number): Buffer {
  const bytes = Buffer.alloc(size);
  const head = Buffer.from("%PDF-1.7\n");
  head.copy(bytes);
  for (let index = head.length; index < size; index += 1) bytes[index] = 0x41 + (index % 26);
  return bytes;
}
const PDF = pdfBytes(PDF_SIZE);
const CSV = Buffer.from("e2e,synthetic\nrow,one\nrow,two\n");

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** Every respondent of the run's cohort (seeded rows carry the cohort id). */
const respondentsOf = (ids: InterviewRunIds): string =>
  `SELECT id FROM interview_respondents WHERE cohort_id = ${sqlLit(ids.cohortId)}`;

interface ArtefactRow { file_name: string; r2_key: string; sha256: string }

function artefactRows(ids: InterviewRunIds): ArtefactRow[] {
  return runSqlite(`SELECT file_name, r2_key, sha256 FROM interview_artefacts
 WHERE respondent_id IN (${respondentsOf(ids)}) ORDER BY file_name`) as unknown as ArtefactRow[];
}

function countOf(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? -1);
}

/** Every key this spec recorded, plus any a crashed earlier run left in D1. */
const recordedKeys = new Set<string>();
function deleteRecordedObjects(ids: InterviewRunIds): void {
  for (const row of artefactRows(ids)) recordedKeys.add(row.r2_key);
  for (const key of recordedKeys) {
    if (key.startsWith(INTERVIEW_ARTEFACT_PREFIX)) deleteLocalR2(key);
  }
  recordedKeys.clear();
}

test.describe.configure({ mode: "serial" });
test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");

test.beforeAll(() => {
  for (const ids of [formOnly, uploader]) {
    deleteRecordedObjects(ids);
    seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
  }
});
test.afterAll(() => {
  for (const ids of [formOnly, uploader]) {
    deleteRecordedObjects(ids);
    cleanupInterviewRun(ids);
  }
});

test("[737-J3a] without upload consent there is no panel and the API refuses upload_not_consented", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await context.addCookies([sessionCookie(formOnly.respondent.sessionId, baseURL)]);
  const panelRead = page.waitForResponse((response) =>
    response.url().endsWith(INTERVIEW_ARTEFACTS_PATH) && response.request().method() === "GET");
  await startInterview(page, false);
  const read = await panelRead;
  expect(read.status()).toBe(403);
  expect((await read.json()).error.details.code).toBe("upload_not_consented");
  await expect(page.getByRole("heading", { name: "Files (optional)" })).toHaveCount(0);
  await expect(page.locator("#artefact-file")).toHaveCount(0);

  const refused = await page.request.post(INTERVIEW_ARTEFACTS_PATH, {
    multipart: {
      file: { name: "e2e737-refused.pdf", mimeType: "application/pdf", buffer: PDF },
      confirmShare: "true",
    },
  });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error.details.code).toBe("upload_not_consented");
  expect(artefactRows(formOnly)).toHaveLength(0);
});

test("[737-J3b] a consenting respondent uploads a PDF and a CSV, then removes the CSV", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(180_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await context.addCookies([sessionCookie(uploader.respondent.sessionId, baseURL)]);

  await test.step("start with upload consent and save one answer", async () => {
    await startInterview(page, true);
    await answerScreen(page, 1, ANSWER);
    await expect(page.getByRole("heading", { name: "Files (optional)" })).toBeVisible({ timeout: UI_TIMEOUT_MS });
  });

  await test.step("upload two files; D1 sha256 and local R2 bytes match what was sent", async () => {
    await uploadThroughPanel(page, PDF_NAME, "application/pdf", PDF);
    await uploadThroughPanel(page, CSV_NAME, "text/csv", CSV);
    const rows = artefactRows(uploader);
    rows.forEach((row) => recordedKeys.add(row.r2_key));
    expect(rows.map((row) => row.file_name)).toEqual([CSV_NAME, PDF_NAME]);
    const sent = new Map([[CSV_NAME, CSV], [PDF_NAME, PDF]]);
    for (const row of rows) {
      const bytes = sent.get(row.file_name) as Buffer;
      expect(row.sha256).toBe(sha256(bytes));
      expect(readLocalR2(row.r2_key)?.equals(bytes)).toBe(true);
    }
  });

  await test.step("remove the CSV through the list", async () => {
    const [csvRow, pdfRow] = artefactRows(uploader);
    await page.reload();
    await removeThroughList(page, CSV_NAME);
    expect(artefactRows(uploader).map((row) => row.file_name)).toEqual([PDF_NAME]);
    expect(readLocalR2(csvRow.r2_key)).toBeNull();
    expect(readLocalR2(pdfRow.r2_key)?.equals(PDF)).toBe(true);
  });
});

test("[737-J4] the respondent withdraws from the answering stage", async ({ context, page, baseURL }) => {
  test.setTimeout(180_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  test.info().annotations.push(
    { type: "owner-item", description: "EBATT-720 A9(a)/(i): pre-consent withdrawal tombstone and its wording — not exercised, not asserted (PRD E-7)" },
    { type: "owner-item", description: "EBATT-720 A8: revoked-invitation marker — not exercised, not asserted (PRD E-7)" },
    { type: "owner-item", description: "EBATT-726 A12.7: contact guards (a withdrawn address's re-entry) — not exercised, not asserted (PRD E-7)" },
  );
  await context.addCookies([sessionCookie(uploader.respondent.sessionId, baseURL)]);
  const [pdfRow] = artefactRows(uploader);
  const respondentIds = respondentsOf(uploader);
  /** The tombstone stamp read in the 404 step; the reload assertions show its date. */
  let stamp = "";

  await test.step("withdraw through WithdrawPanel; the page shows the server's counts", async () => {
    await page.goto(INTERVIEW_PAGE_PATH);
    await expect(page.getByText("1 of 12").or(page.getByText("2 of 12"))).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await page.getByRole("button", { name: "Withdraw my answers" }).click({ timeout: UI_TIMEOUT_MS });
    await page.getByRole("button", { name: "Confirm withdrawal" }).click({ timeout: UI_TIMEOUT_MS });
    await expect(page.getByRole("heading", { name: "You have withdrawn from this interview" }))
      .toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(page.getByText("Answers deleted: 1", { exact: true })).toBeVisible();
    await expect(page.getByText("Uploaded files deleted: 1", { exact: true })).toBeVisible();
    await expect(page.getByText(/Uploaded files not yet deleted/)).toHaveCount(0);
  });

  await test.step("D1 holds no answer, response, consent or artefact row; tombstone and marker remain", async () => {
    const responses = `SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds})`;
    expect(countOf(`SELECT COUNT(*) AS n FROM interview_answers WHERE response_id IN (${responses})`)).toBe(0);
    expect(countOf(`SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id IN (${respondentIds})`)).toBe(0);
    expect(countOf(`SELECT COUNT(*) AS n FROM interview_consents WHERE respondent_id IN (${respondentIds})`)).toBe(0);
    expect(artefactRows(uploader)).toHaveLength(0);
    const tombstones = runSqlite(`SELECT status, email, person_name, organisation_name
  FROM interview_respondents WHERE cohort_id = ${sqlLit(uploader.cohortId)}`);
    expect(tombstones).toEqual([{ status: "withdrawn", email: null, person_name: null, organisation_name: null }]);
    expect(invitationStatus(uploader.invitationId)).toBe("withdrawn");
    const marker = runSqlite(`SELECT email FROM interview_invitations WHERE id = ${sqlLit(uploader.invitationId)}`);
    expect(marker[0]?.email).toBe(uploader.respondent.email);
  });

  await test.step("the last object is gone from local R2", async () => {
    expect(readLocalR2(pdfRow.r2_key)).toBeNull();
  });

  await test.step("respondent routes answer 404 invitation_not_found with the withdrawn details", async () => {
    const stampRow = runSqlite(`SELECT withdrawn_at FROM interview_respondents
  WHERE cohort_id = ${sqlLit(uploader.cohortId)}`)[0];
    const rowStamp = stampRow?.withdrawn_at;
    expect(typeof rowStamp).toBe("string");
    if (typeof rowStamp !== "string") throw new Error("the tombstone carries no withdrawal stamp");
    stamp = rowStamp;
    for (const path of [INTERVIEW_ME_PATH, INTERVIEW_ARTEFACTS_PATH]) {
      const response = await page.request.get(path);
      expect(response.status()).toBe(404);
      const details = (await response.json()).error.details;
      expect(details.code).toBe("invitation_not_found");
      expect(details.withdrawn).toBe(true);
      expect(details.withdrawnAt).toBe(stamp);
      expect(details.artefactsPendingDeletion).toBe(0);
    }
  });

  // EBATT-742 (A9(g)): the owner ruled the withdrawn page shows on every visit, so the reload and a
  // second page in the same context are asserted, not annotated.
  await test.step("a reload of /interview shows the withdrawn page, not the no-invitation page", async () => {
    await page.reload();
    await expect(page.getByRole("heading", { name: "You have withdrawn from this interview" }))
      .toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(page.getByRole("heading", { name: "No interview invitation" })).toHaveCount(0);
    await expect(page.getByText(/Answers deleted/)).toHaveCount(0);
    await expect(page.locator("main time")).toHaveText(stamp.slice(0, 10));
    // Plan risk R2: the App Router announcer is appended outside <main>, so scope the alert check to
    // page content and keep the file's own text idiom for the pending-files line.
    await expect(page.locator("main [role=alert]")).toHaveCount(0);
    await expect(page.getByText(/Uploaded files not yet deleted/)).toHaveCount(0);

    const later = await context.newPage();
    await later.goto(INTERVIEW_PAGE_PATH);
    await expect(later.getByRole("heading", { name: "You have withdrawn from this interview" }))
      .toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(later.getByRole("heading", { name: "No interview invitation" })).toHaveCount(0);
    await later.close();
  });
});
