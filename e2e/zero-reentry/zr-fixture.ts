/**
 * Shared set-up for the zero re-entry acceptance specs.
 * Identities come from scripts/seed-zero-reentry-e2e.ts (re-run the seed before each run:
 * the specs save into the seeded projects).
 */
import { test as base, expect, type Page } from "@playwright/test";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

export const ZR = {
  session: process.env.E2E_ZR_SESSION,
  emptyProject: process.env.E2E_ZR_EMPTY_PROJECT,
  reqsProject: process.env.E2E_ZR_REQS_PROJECT,
  reqsProjectName: "ZR Remote Substation 108 VDC",
  specPdf: "e2e/fixtures/zero-reentry/2026-09-21-remote-substation-108vdc-dc-power-spec.pdf",
  specFilename: "2026-09-21-remote-substation-108vdc-dc-power-spec.pdf",
} as const;

/** The user-visible budget for any navigation or save to complete or fail visibly. */
export const NAV_BUDGET_MS = 3000;

export const test = base.extend<{ signedIn: Page }>({
  signedIn: async ({ page, context, baseURL }, provide) => {
    test.skip(process.env.E2E_ZR_CONFIG !== "1", "run with -c playwright.zero-reentry.config.ts");
    test.skip(!ZR.session || !ZR.reqsProject || !ZR.emptyProject, "seed first: scripts/seed-zero-reentry-e2e.ts");
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: ZR.session!, url: baseURL! }]);
    await provide(page);
  },
});

export { expect };

/** Reads the project through the owner-scoped API the UI itself uses. */
export async function getProject(page: Page, id: string): Promise<Record<string, unknown>> {
  const res = await page.request.get(`/api/v1/projects/${id}`);
  expect(res.ok(), `GET /api/v1/projects/${id} → ${res.status()}`).toBeTruthy();
  const json = (await res.json()) as { result: { project: Record<string, unknown> } };
  return json.result.project;
}
