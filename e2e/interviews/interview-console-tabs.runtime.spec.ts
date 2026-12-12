/**
 * EBATT-828 §8.A (final sprint) — the interview console's tabbed layout on a real Workers preview:
 * `/admin-interviews?tab=<slug>` selects and restores a section, ArrowRight moves it, an unknown slug
 * falls back to Cohorts, the picker feeds the persistent header, the seven tabs stay on one
 * horizontally scrollable row at 375 px, and a typed live-entry draft survives a tab switch.
 *
 * This spec reads the real URL, the real DOM `hidden` state and the real form value from a Chromium
 * page served by the Workers preview, so a mocked runtime cannot satisfy it. It self-skips outside
 * the Workers-runtime config (`playwright.interviews.config.ts`, E2E_RUNTIME_CONFIG /
 * E2E_PREVIEW_BASE_URL) and cannot run against a non-localhost external preview because `runSqlite`
 * opens the repo-root `.wrangler/state` D1 that only a localhost preview shares.
 *
 * Fixtures: run id `uim828` via `interviewRunIds`; `seedInterviewRun(ids, { gate: "confirmed",
 * invitation: "sent" })`; `cleanupInterviewRun(ids)` runs in `finally`. Cleanup deletes by exact id
 * only, children first, never `LIKE`.
 *
 * Pre-change discrimination: before EBATT-828 there is no tablist and no `?tab=` handling, so step 1
 * finds no Responses tab, step 2 has no ArrowRight selection and step 6 has no tab to switch to.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   printf 'RESEND_API_KEY=test-dummy\nRESEND_API_BASE=http://127.0.0.1:4010\n' >> .dev.vars
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-console-tabs.runtime.spec.ts --reporter=list
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { invitationRow, openConsoleTab, UI_WAIT_MS } from "./support/setup-steps";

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

const CONSOLE_PATH = "/admin-interviews";
const RUN_ID = "uim828";
const DRAFT_ORGANISATION = "UIM 828 draft";

test.use({ viewport: { width: 375, height: 812 } });

test("[828] the console's tabs follow the URL, restore on reload and keep a draft across a switch",
  async ({ page, context, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(120_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    try {
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
      await context.addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);

      await test.step("1. ?tab=responses opens Responses", async () => {
        await page.goto(`${CONSOLE_PATH}?tab=responses`);
        const tab = page.getByRole("tab", { name: "Responses", exact: true });
        await expect(tab).toHaveAttribute("aria-selected", "true", { timeout: UI_WAIT_MS });
        await expect(page.getByRole("region", { name: "Responses", exact: true }))
          .toBeVisible({ timeout: UI_WAIT_MS });
        await expect(page.getByRole("heading", { name: "Responses", exact: true })).toBeVisible();
      });

      await test.step("2. ArrowRight selects Evidence and follows it in the URL", async () => {
        const responses = page.getByRole("tab", { name: "Responses", exact: true });
        await responses.focus();
        await page.keyboard.press("ArrowRight");
        const evidence = page.getByRole("tab", { name: "Evidence", exact: true });
        await expect(evidence).toHaveAttribute("aria-selected", "true", { timeout: UI_WAIT_MS });
        await expect.poll(() => page.url(), { timeout: UI_WAIT_MS })
          .toMatch(/[?&]tab=evidence(&|$)/);
        await expect(page.getByRole("region", { name: "Evidence", exact: true }))
          .toBeVisible({ timeout: UI_WAIT_MS });
        await expect(page.getByRole("heading", { name: "Evidence", exact: true })).toBeVisible();
      });

      await test.step("3. a reload restores Evidence from the URL", async () => {
        await page.reload();
        await expect(page.getByRole("tab", { name: "Evidence", exact: true }))
          .toHaveAttribute("aria-selected", "true", { timeout: UI_WAIT_MS });
        await expect(page.getByRole("heading", { name: "Evidence", exact: true }))
          .toBeVisible({ timeout: UI_WAIT_MS });
      });

      await test.step("4. an unknown slug falls back to Cohorts", async () => {
        await page.goto(`${CONSOLE_PATH}?tab=not-a-tab`);
        await expect(page.getByRole("tab", { name: "Cohorts", exact: true }))
          .toHaveAttribute("aria-selected", "true", { timeout: UI_WAIT_MS });
      });

      await test.step("5. the picker feeds the header and the seven tabs stay on one scrolling row", async () => {
        await page.getByRole("combobox", { name: "Pick a cohort" }).selectOption(ids.cohortId);
        await expect(page.getByRole("heading", { name: `Cohort: ${ids.cohortName}`, exact: true }))
          .toBeVisible({ timeout: UI_WAIT_MS });

        const tabs = page.getByRole("tab");
        await expect(tabs).toHaveCount(7);
        const tops = await tabs.evaluateAll((nodes) =>
          nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
        expect(new Set(tops).size).toBe(1);

        const widths = await page.getByRole("tablist").evaluate((node) => ({
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
        }));
        expect(widths.scrollWidth).toBeGreaterThan(widths.clientWidth);
      });

      await test.step("6. a typed draft survives Record → Cohorts → Record", async () => {
        await openConsoleTab(page, "Record an interview");
        const organisation = page.getByRole("region", { name: "Record an interview" })
          .getByLabel("Organisation");
        await organisation.fill(DRAFT_ORGANISATION);
        await openConsoleTab(page, "Cohorts");
        await openConsoleTab(page, "Record an interview");
        await expect(organisation).toHaveValue(DRAFT_ORGANISATION);
      });

      await test.step("7. every console table fits 375 px and scrolls inside its own wrapper", async () => {
        const pageFits = (): Promise<boolean> =>
          page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth);

        await openConsoleTab(page, "Cohorts");
        await expect.poll(pageFits, { timeout: UI_WAIT_MS }).toBe(true);

        await openConsoleTab(page, "Invitations");
        const row = invitationRow(page, ids.respondent.email);
        await expect(row).toBeVisible({ timeout: UI_WAIT_MS });
        await expect.poll(pageFits, { timeout: UI_WAIT_MS }).toBe(true);

        const revoke = row.getByRole("button", { name: "Revoke", exact: true });
        await revoke.scrollIntoViewIfNeeded();
        await expect(revoke).toBeVisible();
      });
    } finally {
      cleanupInterviewRun(ids);
    }
  });
