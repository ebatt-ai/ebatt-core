/**
 * EBATT-837 §8.A (#2685) — the Record-interview refusal clears once the operator corrects the form.
 *
 * On a real Workers preview a super_admin fills the console's "Record an interview" form but leaves
 * Channel role at `Choose…` and presses Record interview: the form refuses with the plain sentence
 * "Choose the person's channel role." and sends no POST. Choosing a role clears that alert without
 * touching any typed value, and the next press sends exactly one POST that records the entry.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.interviews.config.ts) and the preview is local, because seedInterviewRun opens the
 * repo-root `.wrangler/state` D1 that a localhost preview shares. Both guards are false in the
 * gating `interview-e2e` job, which fails on any skipped test.
 *
 * Every fixture id is derived from this spec's own run id `refusal2685`, outside the probe and other
 * specs' patterns, so it can share one local D1. Cleanup deletes by those exact ids only.
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { withCleanup } from "./support/review";
import { openConsoleTab, UI_WAIT_MS } from "./support/setup-steps";

const RUNTIME_CONFIG_ACTIVE = !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const SKIP_REASON = "Workers-runtime config only (playwright.interviews.config.ts).";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";
const CONSOLE_PATH = "/admin-interviews";
const RESPONSES_PATH = "/api/v1/admin/interviews/responses";

const ids = interviewRunIds("refusal2685");
const SET = bankSet("A4");
if (SET === null) throw new Error("no current A4 bank set");
const SET_VERSION = SET.version;
const QUESTION_IDS = SET.questions.map((question) => question.id);
const ORGANISATION = `E2E Refusal Org ${ids.runId}`;
const ANSWER_TEXT = (questionId: string): string => `refusal2685 synthetic answer ${questionId}`;

/** The UTC date (YYYY-MM-DD) offsetDays from now; -1 is never after local today in any zone. */
function utcDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

test("[837-RA] the Record-interview refusal clears when the operator chooses a role, and the next press records", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");

  await withCleanup(async () => {
    seedInterviewRun(ids, { gate: "confirmed", invitation: "none" });
    await context.addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);

    // Reach the form: the console, the seeded cohort, then the Record an interview tab.
    await page.goto(`${baseURL}${CONSOLE_PATH}`);
    await openConsoleTab(page, "Cohorts");
    await page.getByRole("button", { name: `Open ${ids.cohortName}`, exact: true })
      .click({ timeout: UI_WAIT_MS });
    await openConsoleTab(page, "Record an interview");
    const form = page.getByRole("region", { name: "Record an interview" });
    const lastQuestion = QUESTION_IDS[QUESTION_IDS.length - 1];
    await expect(form.getByLabel(`Answer to ${lastQuestion}`, { exact: true }))
      .toBeVisible({ timeout: UI_WAIT_MS });

    // Fill everything but the role; tick the attestation (the button is disabled until then).
    await form.getByLabel("Organisation").fill(ORGANISATION);
    await form.getByLabel("solar hybrid").check();
    await form.getByLabel("Date of the interview").fill(utcDate(-1));
    await form.getByLabel("How it was held").selectOption("phone");
    await form.getByLabel("Who was present").fill("E2E Operator");
    await form.getByLabel("How the notice was given").selectOption("read_aloud");
    await form.getByLabel("Date the notice was given").fill(utcDate(-1));
    for (const id of QUESTION_IDS) {
      await form.getByLabel(`Answer to ${id}`, { exact: true }).fill(ANSWER_TEXT(id));
    }
    await form.getByRole("checkbox", { name: /I attest that this person agreed/ }).check();

    // Count POSTs only: the mount reads are GETs.
    let posts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === RESPONSES_PATH) posts += 1;
    });

    // First press is refused and sends nothing.
    await form.getByRole("button", { name: "Record interview" }).click({ timeout: UI_WAIT_MS });
    await expect(form.getByRole("alert")).toContainText("Choose the person's channel role.", { timeout: UI_WAIT_MS });
    await expect(form.getByRole("status")).toHaveCount(0);
    expect(posts).toBe(0);

    // Correcting the role clears the refusal (the regression assertion). Plain getByLabel: the select
    // owns its option text inside the wrapping <label>, so exact:true would match nothing (EBATT-830).
    await form.getByLabel("Channel role").selectOption("installer");
    await expect(form.getByRole("alert")).toHaveCount(0, { timeout: UI_WAIT_MS });

    // The next press records.
    const recorded = page.waitForResponse(
      (response) => response.request().method() === "POST" && new URL(response.url()).pathname === RESPONSES_PATH,
    );
    await form.getByRole("button", { name: "Record interview" }).click({ timeout: UI_WAIT_MS });
    expect((await recorded).status()).toBe(201);
    await expect(form.getByRole("status")).toContainText(
      `Recorded: ${QUESTION_IDS.length} answers to guide A4 (${SET_VERSION}).`, { timeout: UI_WAIT_MS });
    expect(posts).toBe(1);

    // The stored response is listed for the cohort with the entered organisation.
    await openConsoleTab(page, "Responses");
    const responses = page.getByRole("region", { name: "Responses", exact: true });
    await responses.getByRole("button", { name: "Reload", exact: true }).click({ timeout: UI_WAIT_MS });
    await expect(responses.locator("tbody tr")).toHaveCount(1, { timeout: UI_WAIT_MS });
    await expect(responses.locator("tbody tr").first()).toContainText(ORGANISATION);
  }, async () => {
    cleanupInterviewRun(ids);
  });
});
