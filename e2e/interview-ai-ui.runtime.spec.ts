/**
 * EBATT-732 §8.A Sprint 5 (non-gating) — the AI interviewer choice driven on a real Workers preview
 * at a 375 × 812 phone viewport.
 *
 * The browser-free probe (scripts/verify-interview-ai-ui.ts) proves the screen's exact requests and
 * the stored turn on workerd (RA-732a-g) but cannot click, type or read a banner. This spec seeds a
 * localhost session with a `sent` A4 invitation on an AI-enabled cohort, opens `/interview`, ticks
 * the AI mode at consent, picks `solar_hybrid`, chooses the AI interviewer, sends one message, sees
 * the `ai_unavailable` banner (EBATT-988 A5: the preview binds a DUMMY Anthropic key, the provider
 * refuses the call, the reader gives up inside its 8 s budget and the route still answers 503
 * `ai_unavailable`) and the first form
 * screen.
 *
 * A1: `INTERVIEW_AI_MODE_RELEASED` was released for owner testing on 2026-12-01 (EBATT-AI-RELEASE),
 * so the AI box this spec ticks is now offered by `GET /me` for an AI-enabled cohort and the spec
 * runs instead of skipping. The `test.skip(!INTERVIEW_AI_MODE_RELEASED, …)` call stays so the
 * green-board budget test can still see it execute.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) and the preview is local, because runSqlite opens the repo-root
 * `.wrangler/state` D1 that a localhost preview shares.
 *
 * Non-gating: it is not added to any workflow. The gating proof of the clicks is the jsdom component
 * suite (mode-choice, interview-client cases 3-9) plus the seven probe legs.
 *
 * Every fixture id and address is this spec's own (`e2e732-*@e2e.invalid`, outside the probe's
 * `LIKE 'ra732-%@e2e.invalid'` cleanup), so the probe and this spec can run against one local D1.
 * Cleanup deletes by those ids only, children first, never `LIKE`.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run test:e2e:runtime -- e2e/interview-ai-ui.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_AI_MODE_RELEASED } from "../src/lib/interviews/ai/chat-access";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../scripts/lib/probe-sql";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";

const UNRELEASED_SKIP_REASON =
  "EBATT-732 A1: the AI mode is not released (INTERVIEW_AI_MODE_RELEASED is false); this spec " +
  "runs once the owner flips it after R-7";
const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";

const INTERVIEW_PATH = "/interview";
/** Synthetic text only; nothing here is a real respondent's words. */
const MESSAGE = "ra synthetic first message";

const FIXTURE = {
  userId: "732b0000-0000-4000-8000-000000000001",
  email: "e2e732-ui@e2e.invalid",
  sessionId: "732b0000-0000-4000-8000-000000000001ui732",
  cohortId: "icoh_732ui",
  confirmationId: "igc_732ui",
  invitationId: "iinv_732ui",
} as const;

test.use({ viewport: { width: 375, height: 812 } });

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (
  SELECT id FROM interview_responses WHERE respondent_id IN (
    SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(FIXTURE.invitationId)}));
DELETE FROM interview_messages WHERE response_id IN (
  SELECT id FROM interview_responses WHERE respondent_id IN (
    SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(FIXTURE.invitationId)}));
DELETE FROM interview_responses WHERE respondent_id IN (
  SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(FIXTURE.invitationId)});
DELETE FROM interview_consents WHERE respondent_id IN (
  SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(FIXTURE.invitationId)});
DELETE FROM interview_respondents WHERE invitation_id = ${sqlLit(FIXTURE.invitationId)};
DELETE FROM interview_invitations WHERE id = ${sqlLit(FIXTURE.invitationId)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(FIXTURE.confirmationId)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(FIXTURE.cohortId)};
DELETE FROM user_sessions WHERE id = ${sqlLit(FIXTURE.sessionId)};
DELETE FROM users WHERE id = ${sqlLit(FIXTURE.userId)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(FIXTURE.userId)}, ${sqlLit(FIXTURE.email)}, 1, 'e2e.invalid', 'business', 'RA', '732UI',
   'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(FIXTURE.sessionId)}, ${sqlLit(FIXTURE.userId)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(FIXTURE.cohortId)}, 'invited', 'A4', 'EBATT-732 UI cohort', 1, 'open',
        ${sqlLit(FIXTURE.userId)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(FIXTURE.confirmationId)}, ${sqlLit(FIXTURE.cohortId)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(FIXTURE.userId)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(FIXTURE.invitationId)}, ${sqlLit(FIXTURE.cohortId)}, ${sqlLit(FIXTURE.email)},
        'Pat Example', 'Example Ltd', 'installer', 'sent',
        ${sqlLit(FIXTURE.confirmationId)}, datetime('now'), ${sqlLit(FIXTURE.userId)});`);
}

test("[732-S5] a respondent chooses the AI interviewer and is returned to the form on a 503", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!INTERVIEW_AI_MODE_RELEASED, UNRELEASED_SKIP_REASON);
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  seed();
  try {
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
    ]);

    await page.goto(`${baseURL}${INTERVIEW_PATH}`);
    await page.getByLabel("Answer with the AI interviewer").check({ timeout: 30_000 });
    await page.getByRole("button", { name: "Continue" }).click({ timeout: 30_000 });
    await page.getByLabel("Solar and hybrid").check({ timeout: 30_000 });
    await page.getByRole("button", { name: "Agree and start the interview" })
      .click({ timeout: 30_000 });

    await expect(page.getByRole("heading", { name: "How would you like to answer?" }))
      .toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Answer with the AI interviewer" })
      .click({ timeout: 30_000 });

    await expect(page.getByText("You are writing to an AI, not a person.")).toBeVisible({ timeout: 30_000 });
    await page.getByLabel("Your message").fill(MESSAGE);
    await page.getByRole("button", { name: "Send" }).click({ timeout: 30_000 });

    await expect(page.getByRole("status")).toContainText("The AI interviewer is unavailable", {
      timeout: 30_000,
    });
    await expect(page.getByText("1 of 12")).toBeVisible({ timeout: 30_000 });
  } finally {
    cleanup();
  }
});
