/**
 * EBATT-733 §8.A — the interview invitation email reaches the local capture server on a real
 * Workers preview, and a send before gate confirmation is refused. This is the harness every
 * later ic-e2e spec builds on: the gating `interview-e2e` job (playwright.interviews.config.ts)
 * runs it against a preview whose `.dev.vars` holds RESEND_API_BASE=CAPTURE_URL.
 */
import { test, expect } from "@playwright/test";
import { INTERVIEW_URL } from "../../src/lib/interviews/invitation-email";
import { INTERVIEW_INVITATION_FROM } from "../../src/lib/interviews/invitation-send";
import { captureMark, capturedTo } from "./support/capture";
import {
  cleanupInterviewRun, confirmGate, interviewRunIds, invitationStatus, seedInterviewRun, sessionCookie,
} from "./support/fixtures";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const ids = interviewRunIds("harness733");
const sendPath = `/api/v1/admin/interviews/invitations/${ids.invitationId}/send`;

test.describe.configure({ mode: "serial" });
test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");

test.beforeAll(() => seedInterviewRun(ids, { gate: "unconfirmed", invitation: "draft" }));
test.afterAll(() => cleanupInterviewRun(ids));

test("[733-a] a send before the gate is confirmed is refused and nothing is captured", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(60_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  await context.addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);
  const mark = captureMark();
  const response = await page.request.post(sendPath);
  expect(response.status()).toBe(409);
  expect((await response.json()).error.details.code).toBe("gate_unconfirmed");
  expect(capturedTo(ids.respondent.email, mark)).toHaveLength(0);
  expect(invitationStatus(ids.invitationId)).toBe("draft");
});

test("[733-b] after confirmation one send reaches the capture server and the row reads sent", async ({
  context, page, baseURL,
}) => {
  test.setTimeout(60_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  confirmGate(ids);
  await context.addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);
  const mark = captureMark();
  const response = await page.request.post(sendPath);
  expect(response.status()).toBe(200);
  expect((await response.json()).result.emailSent).toBe(true);
  const captured = capturedTo(ids.respondent.email, mark);
  expect(captured).toHaveLength(1);
  expect(captured[0].method).toBe("POST");
  expect(captured[0].path).toBe("/emails");
  expect(captured[0].idempotencyKey).toBe(`interview-invitation/${ids.invitationId}`);
  expect(captured[0].body?.from).toBe(INTERVIEW_INVITATION_FROM);
  expect(captured[0].body?.text).toContain(INTERVIEW_URL);
  expect(captured[0].body?.text).toContain(
    "We found your address on your company's public website.",
  );
  expect(captured[0].body?.text).toContain(
    "If you complete the interview, we add 3 free report credits to your ebatt.ai account.",
  );
  expect(captured[0].body?.text).toContain(
    "eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand.",
  );
  const html = captured[0].body?.html ?? "";
  const anchors = [...html.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)];
  expect(anchors).toHaveLength(2);
  for (const [, href, visible] of anchors) {
    expect(href).toBe(INTERVIEW_URL);
    expect(visible).toBe(INTERVIEW_URL);
    expect(href).not.toContain("?");
  }
  expect(invitationStatus(ids.invitationId)).toBe("sent");
});
