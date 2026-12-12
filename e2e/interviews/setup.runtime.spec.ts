/**
 * EBATT-735 §8.A — journey J1, operator setup, in a browser on a real Workers preview (programme
 * ic-e2e P02, PRD §4 J1, §5 E2). An admin creates a cohort and adds two invitations in
 * /admin-interviews. Before the gate is confirmed every Send is disabled with its reason and the
 * server refuses a send; the admin's Confirm gate stays disabled with the role reason (it renders
 * for both roles; only a super_admin can use it) and the server refuses the admin's confirm. A
 * super_admin confirms in the console; the admin then sends both invitations, and each reaches the
 * capture server once, addressed to its invitee, with INTERVIEW_URL as its only link.
 * Gating: the interview-e2e job (playwright.interviews.config.ts) runs it and fails on any skip.
 */
import { test, expect, type BrowserContext } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../../src/lib/interviews/content/gate-checklists";
import { INTERVIEW_URL } from "../../src/lib/interviews/invitation-email";
import {
  GATE_REASON_TEXT, OPERATOR_GATE_ROLE_NOTE, invitationStatusLabel,
} from "../../src/lib/interviews/operator-api";
import { captureMark, capturedTo } from "./support/capture";
import {
  cleanupInterviewRun, interviewRunIds, invitationStatus, seedInterviewRun, sessionCookie, type SeededUser,
} from "./support/fixtures";
import {
  UI_WAIT_MS, addInvitationsInConsole, cleanupConsoleCohorts, confirmGateInConsole, createCohortInConsole,
  emailLinks, gateConfirmationCount, invitationRow, openCohortInConsole, openConsole, openConsoleTab,
  sendInConsole, tickGateItems, type ConsoleInvitee,
} from "./support/setup-steps";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const ids = interviewRunIds("setup735");
const COHORT_NAME = `E2E setup cohort ${ids.runId}`;
const GUIDE = "A4";
const CHECKLIST = INTERVIEW_GATE_CHECKLISTS[GUIDE];
/** GateActions.tsx:20; that "use client" module has "@/" value imports, so the literal is pinned here. */
const GATE_WRITE_ROLE_REASON = "Confirming or revoking a launch gate needs the super_admin role.";
const BLOCKED_SENTENCE = `${GATE_REASON_TEXT.never_confirmed} Nothing can be sent.`;
const INVITEES: readonly ConsoleInvitee[] = [
  { email: ids.respondent.email, personName: "E2E Respondent", organisationName: "E2E Org" },
  { email: `second-${ids.runId}@e2e.invalid`, personName: "E2E Second", organisationName: "E2E Org" },
];
/** Email, Name, Organisation, Role, Status, Actions (InvitationTable.tsx:126). */
const STATUS_CELL = 4;
const UI_TIMEOUT_MS = 90_000;

let cohortId: string | null = null;
let invitationIds = new Map<string, string>();

test.describe.configure({ mode: "serial" });
test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");

test.beforeAll(() => {
  cleanupConsoleCohorts(ids, COHORT_NAME);
  seedInterviewRun(ids, { gate: "unconfirmed", invitation: "none" });
});
test.afterAll(() => {
  cleanupConsoleCohorts(ids, COHORT_NAME);
  cleanupInterviewRun(ids);
});

async function signIn(context: BrowserContext, user: SeededUser, baseURL: string | undefined): Promise<void> {
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await context.addCookies([sessionCookie(user.sessionId, baseURL)]);
}

function createdCohortId(): string {
  if (cohortId === null) throw new Error("[735-a] did not store the cohort id");
  return cohortId;
}

function invitationIdOf(email: string): string {
  const id = invitationIds.get(email);
  if (id === undefined) throw new Error(`[735-a] stored no invitation for ${email}`);
  return id;
}

test("[735-a] an admin creates a cohort and adds invitations; Send and Confirm gate stay disabled", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(UI_TIMEOUT_MS);
  await signIn(context, ids.admin, baseURL);
  const mark = captureMark();
  await openConsole(page);
  await expect(page.getByText(OPERATOR_GATE_ROLE_NOTE)).toBeVisible({ timeout: UI_WAIT_MS });
  cohortId = await createCohortInConsole(page, COHORT_NAME, GUIDE);
  await openConsoleTab(page, "Cohort setup");
  await expect(page.getByText("Launch gate: not confirmed", { exact: true })).toBeVisible({
    timeout: UI_WAIT_MS,
  });
  invitationIds = await addInvitationsInConsole(page, cohortId, INVITEES, "installer");
  await expect(page.getByRole("form", { name: "Add invitations" }).getByRole("status"))
    .toHaveText("Added 2 invitations as draft.", { timeout: UI_WAIT_MS });
  await expect(page.getByText(BLOCKED_SENTENCE)).toBeVisible({ timeout: UI_WAIT_MS });
  for (const invitee of INVITEES) {
    const row = invitationRow(page, invitee.email);
    await expect(row.getByRole("cell").nth(STATUS_CELL)).toHaveText(invitationStatusLabel("draft"), {
      timeout: UI_WAIT_MS,
    });
    await expect(row.getByRole("button", { name: "Send", exact: true })).toBeDisabled({
      timeout: UI_WAIT_MS,
    });
  }
  await tickGateItems(page, GUIDE);
  await expect(page.getByRole("button", { name: "Confirm gate", exact: true })).toBeDisabled({
    timeout: UI_WAIT_MS,
  });
  await expect(page.getByText(GATE_WRITE_ROLE_REASON)).toBeVisible({ timeout: UI_WAIT_MS });

  const confirm = await page.request.post(`/api/v1/admin/interviews/cohorts/${cohortId}/gate`, {
    data: {
      tickedItemIds: [...CHECKLIST.itemIds],
      checklistVersion: CHECKLIST.version,
      consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    },
  });
  expect(confirm.status()).toBe(403);
  expect(gateConfirmationCount(cohortId)).toBe(0);
  const send = await page.request.post(
    `/api/v1/admin/interviews/invitations/${invitationIdOf(INVITEES[0].email)}/send`,
  );
  expect(send.status()).toBe(409);
  expect((await send.json()).error.details.code).toBe("gate_unconfirmed");
  for (const invitee of INVITEES) {
    expect(capturedTo(invitee.email, mark)).toHaveLength(0);
    expect(invitationStatus(invitationIdOf(invitee.email))).toBe("draft");
  }
});

test("[735-b] a super_admin confirms the launch gate in the console", async ({ context, page, baseURL }) => {
  test.setTimeout(UI_TIMEOUT_MS);
  await signIn(context, ids.superAdmin, baseURL);
  const mark = captureMark();
  await openConsole(page);
  await expect(page.getByText(OPERATOR_GATE_ROLE_NOTE)).toHaveCount(0);
  await openCohortInConsole(page, COHORT_NAME);
  await openConsoleTab(page, "Cohort setup");
  // GateChecklist mounts GateActions only once its gate read answers; the role reason and Confirm gate
  // render in one GateActions return (GateActions.tsx:130-147), so the absence is read after Confirm shows.
  await expect(page.getByRole("button", { name: "Confirm gate", exact: true })).toBeVisible({ timeout: UI_WAIT_MS });
  await expect(page.getByText(GATE_WRITE_ROLE_REASON)).toHaveCount(0);
  await confirmGateInConsole(page, createdCohortId(), GUIDE);
  await expect(page.getByText("Launch gate: confirmed", { exact: true })).toBeVisible({ timeout: UI_WAIT_MS });
  await expect(page.getByText(`Confirmed by you (user id ${ids.superAdmin.userId})`))
    .toBeVisible({ timeout: UI_WAIT_MS });
  expect(gateConfirmationCount(createdCohortId())).toBe(1);
  expect(captureMark()).toBe(mark);
});

test("[735-c] the admin sends both invitations and each reaches the capture server once", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(UI_TIMEOUT_MS);
  await signIn(context, ids.admin, baseURL);
  const start = captureMark();
  await openConsole(page);
  await openCohortInConsole(page, COHORT_NAME);
  await openConsoleTab(page, "Cohort setup");
  await expect(page.getByText("Launch gate: confirmed", { exact: true })).toBeVisible({ timeout: UI_WAIT_MS });
  await expect(page.getByText("Nothing can be sent.")).toHaveCount(0);
  for (const invitee of INVITEES) {
    const id = invitationIdOf(invitee.email);
    const mark = captureMark();
    expect(await sendInConsole(page, id, invitee.email)).toBe(true);
    const row = invitationRow(page, invitee.email);
    await expect(row.getByRole("cell").nth(STATUS_CELL)).toHaveText(invitationStatusLabel("sent"), {
      timeout: UI_WAIT_MS,
    });
    await expect(row.getByRole("button", { name: "Send", exact: true })).toHaveCount(0, {
      timeout: UI_WAIT_MS,
    });
    const captured = capturedTo(invitee.email, mark);
    expect(captured).toHaveLength(1);
    expect(captured[0].body?.to).toBe(invitee.email);
    expect(captured[0].idempotencyKey).toBe(`interview-invitation/${id}`);
    for (const part of [captured[0].body?.text ?? "", captured[0].body?.html ?? ""]) {
      const links = emailLinks(part);
      expect(links.length).toBeGreaterThan(0);
      expect(new Set(links)).toEqual(new Set([INTERVIEW_URL]));
    }
    expect(invitationStatus(id)).toBe("sent");
  }
  expect(captureMark() - start).toBe(INVITEES.length);
});
