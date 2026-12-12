/**
 * J1 — a spec PDF uploaded in the AI Assistant opened from a project is filed to that project (E1).
 * Issue #1122. Deterministic: asserts filing only, which needs no LLM (extraction may stay pending).
 * Fails today because the upload sends only the file and writes no doc_register row.
 */
import { test, expect, ZR } from "./zr-fixture";

test("J1: the spec PDF uploaded from a project's Assistant is filed to the project under E1", async ({ signedIn: page }) => {
  test.setTimeout(90_000);
  await page.goto(`/ai-assistant?projectId=${ZR.emptyProject}`);

  const upload = page.waitForResponse(
    (r) => r.url().includes("/api/v1/project-documents/upload") && r.request().method() === "POST",
  );
  await page.locator('input[type="file"]').first().setInputFiles(ZR.specPdf);
  expect((await upload).ok(), "upload request succeeded").toBeTruthy();

  await page.goto(`/projects/${ZR.emptyProject}`);

  // Zero re-entry: the document the user already gave the Assistant is on the project, in E1.
  const e1 = page.locator("#phase-E1");
  await expect(e1).toBeVisible();
  await expect(e1, "E1 lists the uploaded specification").not.toContainText("No documents filed for this phase yet", {
    timeout: 10_000,
  });
  await expect(page.getByText("No documents yet", { exact: false })).toHaveCount(0);
});
