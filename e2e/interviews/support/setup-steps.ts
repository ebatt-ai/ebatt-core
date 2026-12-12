/**
 * Console steps of J1, operator setup (EBATT-735, programme ic-e2e P02). Each step drives the
 * interview console's own controls and returns what the server stored, read from the response the
 * click caused; a step checks only that its write was stored. Kept apart from
 * setup.runtime.spec.ts so the J8 chain (P08) can reuse them. The D1 readers open the repo-root
 * local D1 a localhost preview shares (runSqlite) and match exact values only, never LIKE.
 */
import { expect, type Locator, type Page, type Response } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { INTERVIEW_GATE_CHECKLISTS } from "../../../src/lib/interviews/content/gate-checklists";
import type { InterviewChannelRole, InterviewGuideId } from "../../../src/lib/interviews/vocab";
import { runSqlite } from "../../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../../scripts/lib/probe-sql";
import { cleanupInterviewRun, type InterviewRunIds } from "./fixtures";

/** The operator console page the whole journey runs in (`page.tsx`). */
export const CONSOLE_PATH = "/admin-interviews";
/**
 * How long a locator assertion waits when it reads a state the server answers after a click or a
 * navigation: 30 s, the precedent of interview-console-evidence.runtime.spec.ts:175-201. The
 * interviews config sets no `expect.timeout` (Playwright's default is 5 s), which is too short for
 * a client fetch on a cold preview. Fixed by the plan (EBATT-735 §3.3) before the first run.
 */
export const UI_WAIT_MS = 30_000;
const OPERATOR_API = "/api/v1/admin/interviews";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
/** Stops before a sentence's closing punctuation; keeps a query string so it cannot hide. */
const LINK_PATTERN = /https?:\/\/[A-Za-z0-9./?=&#_-]*[A-Za-z0-9/?=&#_-]/g;

/** One invitation line of the Add invitations form (`email, name, organisation`). */
export interface ConsoleInvitee {
  email: string;
  personName: string;
  organisationName: string;
}

/** The answer to the next request with this method and exactly this path. */
function nextResponse(page: Page, method: string, path: string): Promise<Response> {
  return page.waitForResponse(
    (response) => response.request().method() === method && new URL(response.url()).pathname === path,
  );
}

/** Opens the console and waits until the cohort list has answered. */
export async function openConsole(page: Page): Promise<void> {
  await page.goto(CONSOLE_PATH);
  await expect(page.getByRole("heading", { name: "Interview console" })).toBeVisible({ timeout: UI_WAIT_MS });
  await expect(page.getByText("Reading cohorts…")).toHaveCount(0, { timeout: UI_WAIT_MS });
}

/** Selects a console tab by its visible label and waits for it to be selected. */
export async function openConsoleTab(page: Page, label: string): Promise<void> {
  const tab = page.getByRole("tab", { name: label, exact: true });
  await tab.click({ timeout: UI_WAIT_MS });
  await expect(tab).toHaveAttribute("aria-selected", "true", { timeout: UI_WAIT_MS });
}

/** The New cohort form, kind Invited; returns the stored id from the 201 (CohortCreateForm.tsx:41-55). */
export async function createCohortInConsole(
  page: Page, name: string, guideId: InterviewGuideId,
): Promise<string> {
  await openConsoleTab(page, "Cohorts");
  const form = page.getByRole("form", { name: "New cohort" });
  await form.getByLabel("Kind").selectOption("invited");
  await form.getByLabel("Guide").selectOption(guideId);
  await form.getByLabel("Name").fill(name);
  const created = nextResponse(page, "POST", `${OPERATOR_API}/cohorts`);
  await form.getByRole("button", { name: "Create cohort" }).click();
  const response = await created;
  expect(response.status()).toBe(HTTP_CREATED);
  const body = (await response.json()) as { result: { cohort: { id: string } } };
  await expect(page.getByRole("heading", { name: `Cohort: ${name}` })).toBeVisible({ timeout: UI_WAIT_MS });
  return body.result.cohort.id;
}

/** Selects a listed cohort by its exact name (CohortList.tsx:63) and waits for its detail. */
export async function openCohortInConsole(page: Page, name: string): Promise<void> {
  await openConsoleTab(page, "Cohorts");
  await page.getByRole("button", { name: `Open ${name}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: `Cohort: ${name}` })).toBeVisible({ timeout: UI_WAIT_MS });
}

/** The Add invitations form, one line per invitee; returns the stored ids keyed by address. */
export async function addInvitationsInConsole(
  page: Page, cohortId: string, invitees: readonly ConsoleInvitee[], role: InterviewChannelRole,
): Promise<Map<string, string>> {
  await openConsoleTab(page, "Invitations");
  const form = page.getByRole("form", { name: "Add invitations" });
  const lines = invitees.map((row) => `${row.email}, ${row.personName}, ${row.organisationName}`);
  await form.getByRole("textbox").fill(lines.join("\n"));
  await form.getByLabel("Channel role for every line").selectOption(role);
  const added = nextResponse(page, "POST", `${OPERATOR_API}/cohorts/${cohortId}/invitations`);
  await form.getByRole("button", { name: "Add invitations" }).click();
  const response = await added;
  expect(response.status()).toBe(HTTP_CREATED);
  const body = (await response.json()) as { result: { invitations: { id: string; email: string | null }[] } };
  return new Map(
    body.result.invitations.flatMap(
      (row): [string, string][] => (row.email === null ? [] : [[row.email, row.id]]),
    ),
  );
}

/** Ticks every item of the guide's current checklist (GateActions.tsx:53-65). */
export async function tickGateItems(page: Page, guideId: InterviewGuideId): Promise<void> {
  await openConsoleTab(page, "Cohort setup");
  for (const itemId of INTERVIEW_GATE_CHECKLISTS[guideId].itemIds) {
    await page.getByRole("checkbox", { name: `${itemId} is met` }).check();
  }
}

/** Ticks, clicks Confirm gate and waits for the stored confirmation (gate POST 200). */
export async function confirmGateInConsole(
  page: Page, cohortId: string, guideId: InterviewGuideId,
): Promise<void> {
  await tickGateItems(page, guideId);
  await openConsoleTab(page, "Cohort setup");
  const confirmed = nextResponse(page, "POST", `${OPERATOR_API}/cohorts/${cohortId}/gate`);
  await page.getByRole("button", { name: "Confirm gate", exact: true }).click();
  expect((await confirmed).status()).toBe(HTTP_OK);
}

/** The invitation table's row for one address (InvitationTable.tsx:129-149). */
export function invitationRow(page: Page, email: string): Locator {
  return page.getByRole("row").filter({ hasText: email });
}

/** Clicks the row's Send; returns the route's emailSent (send/route.ts 200). */
export async function sendInConsole(page: Page, invitationId: string, email: string): Promise<boolean> {
  await openConsoleTab(page, "Invitations");
  const sent = nextResponse(page, "POST", `${OPERATOR_API}/invitations/${invitationId}/send`);
  await invitationRow(page, email).getByRole("button", { name: "Send", exact: true }).click();
  const response = await sent;
  expect(response.status()).toBe(HTTP_OK);
  return ((await response.json()) as { result: { emailSent: boolean } }).result.emailSent;
}

/** Every http(s) link in an email part, in order. */
export function emailLinks(body: string): string[] {
  return body.match(LINK_PATTERN) ?? [];
}

/** Stored gate confirmations (current or revoked) for one cohort. */
export function gateConfirmationCount(cohortId: string): number {
  const rows = runSqlite(
    `SELECT COUNT(*) AS n FROM interview_gate_confirmations WHERE cohort_id = ${sqlLit(cohortId)}`,
  );
  return Number(rows[0]?.n ?? 0);
}

/** Deletes every cohort named exactly `name`, and its children, with the run's users (fixtures cleanup). */
export function cleanupConsoleCohorts(ids: InterviewRunIds, name: string): void {
  const rows = runSqlite(`SELECT id FROM interview_cohorts WHERE name = ${sqlLit(name)}`);
  for (const row of rows) {
    if (typeof row.id === "string") cleanupInterviewRun({ ...ids, cohortId: row.id });
  }
}
