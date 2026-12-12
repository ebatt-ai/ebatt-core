/**
 * EBATT-836 §8.A — the interview console's plain refusal sentences and the call-date bound.
 *
 * Seeds one localhost super_admin session, one confirmed A4 cohort and one in-progress response,
 * then drives the console's own forms against a real Workers preview: the Call date input's `max`
 * is the browser's local today; a future date is refused with the plain sentence, never
 * `call.heldAt`; and a bad invitation line reads `Line 1: not a valid email address`, never
 * `Line 1: email`.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.interviews.config.ts) and the preview is local, because seedInterviewRun opens the
 * repo-root `.wrangler/state` D1 that a localhost preview shares. Both guards are false in the
 * gating `interview-e2e` job, which fails on any skipped test.
 *
 * Every fixture id and address is this spec's own (`p04refusal`), outside the probe and other
 * specs' patterns, so it can share one local D1. Cleanup deletes by those ids only.
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { seedRespondentResponse, withCleanup } from "./support/review";
import { openConsoleTab, UI_WAIT_MS } from "./support/setup-steps";

const RUNTIME_CONFIG_ACTIVE = !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW = PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const SKIP_REASON =
  "Workers-runtime config only — run via playwright.interviews.config.ts or set E2E_PREVIEW_BASE_URL.";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";
const CONSOLE_PATH = "/admin-interviews";

/** A UTC calendar date `offsetDays` from now, as YYYY-MM-DD (the server limit is UTC today + 1). */
function utcDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

test("[836-RA] the console shows plain refusal sentences and bounds the call date", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

  const ids = interviewRunIds("p04refusal");
  await withCleanup(async () => {
    seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
    const mine = seedRespondentResponse(ids, ["form"]);
    await context.addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);

    await page.goto(`${baseURL}${CONSOLE_PATH}`);
    await openConsoleTab(page, "Cohorts");
    await page.getByRole("button", { name: `Open ${ids.cohortName}`, exact: true }).click({ timeout: UI_WAIT_MS });
    await openConsoleTab(page, "Responses");
    await page.getByRole("button", { name: `Open response ${mine.responseId}`, exact: true })
      .click({ timeout: UI_WAIT_MS });

    const review = page.getByRole("region", { name: "Confirming call and record sheet" });
    await expect(review).toBeVisible({ timeout: UI_WAIT_MS });

    await test.step("the Call date input is bounded by the operator's local today", async () => {
      const today = await page.evaluate(() => {
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        return `${now.getFullYear()}-${month}-${day}`;
      });
      await expect(review.getByLabel("Call date")).toHaveAttribute("max", today);
    });

    await test.step("a future call date reads the plain sentence, never the schema path", async () => {
      await review.getByLabel("Call date").fill(utcDate(3));
      await review.getByLabel("How the call was held").selectOption("phone");
      const refused = page.waitForResponse(
        (response) => response.request().method() === "PUT"
          && new URL(response.url()).pathname.endsWith(`/responses/${mine.responseId}/review`),
      );
      await review.getByRole("button", { name: "Save" }).click({ timeout: UI_WAIT_MS });
      expect((await refused).status()).toBe(400);
      await expect(review.getByRole("alert"))
        .toContainText("The call date cannot be in the future or invalid.", { timeout: UI_WAIT_MS });
      await expect(review.getByRole("alert")).not.toContainText("call.heldAt");
    });

    await test.step("a bad invitation line reads its plain phrase, never the raw field name", async () => {
      await openConsoleTab(page, "Invitations");
      const form = page.getByRole("form", { name: "Add invitations" });
      await form.getByRole("textbox").fill("not-an-email, X, Y");
      const refused = page.waitForResponse(
        (response) => response.request().method() === "POST"
          && new URL(response.url()).pathname.endsWith(`/cohorts/${ids.cohortId}/invitations`),
      );
      await form.getByRole("button", { name: "Add invitations", exact: true }).click({ timeout: UI_WAIT_MS });
      expect((await refused).status()).toBe(400);
      await expect(form.getByRole("alert"))
        .toContainText("Line 1: not a valid email address", { timeout: UI_WAIT_MS });
      await expect(form.getByRole("alert")).not.toContainText("Line 1: email");
    });
  }, async () => {
    cleanupInterviewRun(ids);
  });
});
