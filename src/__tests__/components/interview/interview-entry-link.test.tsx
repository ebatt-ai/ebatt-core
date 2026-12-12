// @vitest-environment jsdom
/**
 * EBATT-723 Sprint 7 (SPEC §4.11 as amended by A2; §5 S6 cases 6–11; plan §82.1): the feedback
 * panel's entry link.
 *
 * Only `sendInterviewRequest` is replaced, inside the real request library, so every assertion
 * compares the request the link sent with the output of the real builder
 * (`needsSurveyOfferRequest`). Cases: closed renders nothing and asks nothing; `invited` → the
 * interview; `answered` → the answers (including a past answer with no open cohort); every refusal
 * and every non-invitation reason renders nothing and never shows the server's message; one call per
 * opening; the click calls `onNavigate`; and no render ever calls GET /api/v1/interviews/me (A2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});

import InterviewEntryLink, {
  INTERVIEW_ENTRY_LABEL, SURVEY_ANSWERS_PATH, SURVEY_ENTRY_LABEL,
} from "@/components/interview/InterviewEntryLink";
import { INTERVIEW_ME_PATH, INTERVIEW_PAGE_PATH } from "@/lib/interviews/interview-api";
import { NEEDS_SURVEY_PATH, needsSurveyOfferRequest } from "@/lib/interviews/needs-survey-api";
import type { InterviewRequest } from "@/lib/interviews/interview-api";
import { NEEDS_SURVEY_ROLE_CHOICES } from "@/lib/interviews/needs-survey-bodies";
import type { NeedsSurveyView } from "@/lib/interviews/needs-survey-bodies";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";
import { needsSurveySet } from "@/lib/interviews/content/question-bank";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";

/** NS@1's five questions in the GET's view shape, so a leaked id/version would be visible. */
const QUESTIONS = (needsSurveySet()?.questions ?? []).map((question) => ({
  id: question.id,
  order: question.order,
  rev: question.rev,
  text: question.text,
  answerKind: question.answerKind,
}));

/** The GET 200 view, synthetic values only (A6); each case overrides the one field it is about. */
function surveyView(over: Partial<NeedsSurveyView>): NeedsSurveyView {
  return {
    audience: "user",
    offer: false,
    reason: null,
    answered: false,
    setVersion: "NS@1",
    questions: QUESTIONS,
    choices: { roles: [...NEEDS_SURVEY_ROLE_CHOICES], sectors: [...INTERVIEW_SECTORS] },
    consentText: activeConsentText(),
    ...over,
  };
}

const okCall = (view: NeedsSurveyView): Record<string, unknown> => ({ ok: true, status: 200, result: view });
const refusedCall = (status: number, message: string): Record<string, unknown> => ({
  ok: false, status, code: status === 401 ? "signed_out" : null, message, details: {},
});

const onNavigate = vi.fn();

function renderLink(isOpen: boolean): ReturnType<typeof render> {
  return render(<InterviewEntryLink isOpen={isOpen} onNavigate={onNavigate} />);
}

/** Let the mocked request's promise settle so a "renders nothing" assertion is not vacuous. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  api.sendInterviewRequest.mockReset();
  api.sendInterviewRequest.mockResolvedValue(refusedCall(401, "Sign in to continue"));
  onNavigate.mockReset();
});

afterEach(cleanup);

describe("EBATT-723 Sprint 7 — the feedback panel's entry link", () => {
  it("asks nothing and renders nothing while the panel is closed", async () => {
    renderLink(false);
    await settle();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("links an invitation holder to /interview from one survey GET", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "invited", answered: false })));
    renderLink(true);
    const link = await screen.findByRole("link", { name: INTERVIEW_ENTRY_LABEL });

    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    expect(api.sendInterviewRequest).toHaveBeenCalledWith(needsSurveyOfferRequest("user"));
    const request = api.sendInterviewRequest.mock.calls[0][0] as InterviewRequest;
    expect(request.path).toBe(`${NEEDS_SURVEY_PATH}?audience=user`);
    expect(request.init.method).toBe("GET");

    expect(link).toHaveAttribute("href", INTERVIEW_PAGE_PATH);
    expect(link).toHaveAttribute("data-interview-private");
    expect(link.className).toContain("min-h-11");
    const text = link.textContent ?? "";
    expect(text).not.toMatch(/NS\.\d/);
    expect(text).not.toMatch(/NS@\d/);
    expect(text).not.toContain("contentStatus");
    expect(text).not.toContain("bankVersion");
    expect(text).not.toContain("setVersion");
  });

  it("links a past answerer to their answers", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "already_answered", answered: true })));
    renderLink(true);
    const link = await screen.findByRole("link", { name: SURVEY_ENTRY_LABEL });
    expect(link).toHaveAttribute("href", SURVEY_ANSWERS_PATH);
    expect(SURVEY_ANSWERS_PATH).toBe("/tools?survey=answers");
  });

  it("still links a past answerer when no cohort is open (A9)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "no_open_cohort", answered: true })));
    renderLink(true);
    expect(await screen.findByRole("link", { name: SURVEY_ENTRY_LABEL }))
      .toHaveAttribute("href", SURVEY_ANSWERS_PATH);
  });

  it("renders nothing for a withdrawn or do-not-recontact invitation, or an unconfirmed gate", async () => {
    for (const reason of ["withdrawn", "do_not_recontact", "gate_unconfirmed"] as const) {
      api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason })));
      const { unmount } = renderLink(true);
      await settle();
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByText(INTERVIEW_ENTRY_LABEL)).toBeNull();
      expect(screen.queryByText(SURVEY_ENTRY_LABEL)).toBeNull();
      unmount();
    }
  });

  it("renders nothing on a tenant host (off_home_site)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "off_home_site" })));
    renderLink(true);
    await settle();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders nothing on a 401 and never shows the refusal message", async () => {
    api.sendInterviewRequest.mockResolvedValue(refusedCall(401, "Sign in to continue"));
    renderLink(true);
    await settle();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Sign in to continue")).toBeNull();
  });

  it("renders nothing on a network failure", async () => {
    api.sendInterviewRequest.mockResolvedValue(refusedCall(0, "The connection failed."));
    renderLink(true);
    await settle();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("asks once per opening, and nothing after the close", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "invited" })));
    const { rerender } = renderLink(true);
    await screen.findByRole("link", { name: INTERVIEW_ENTRY_LABEL });

    rerender(<InterviewEntryLink isOpen={false} onNavigate={onNavigate} />);
    expect(screen.queryByRole("link")).toBeNull();

    rerender(<InterviewEntryLink isOpen onNavigate={onNavigate} />);
    await screen.findByRole("link", { name: INTERVIEW_ENTRY_LABEL });
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(2);
  });

  it("calls onNavigate once when the link is clicked", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "invited" })));
    renderLink(true);
    const link = await screen.findByRole("link", { name: INTERVIEW_ENTRY_LABEL });
    await userEvent.click(link);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(link).toHaveAttribute("href", INTERVIEW_PAGE_PATH);
  });

  it("never calls GET /api/v1/interviews/me (A2)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "invited" })));
    const invited = renderLink(true);
    await screen.findByRole("link", { name: INTERVIEW_ENTRY_LABEL });
    invited.unmount();

    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "already_answered", answered: true })));
    const answered = renderLink(true);
    await screen.findByRole("link", { name: SURVEY_ENTRY_LABEL });
    answered.unmount();

    api.sendInterviewRequest.mockResolvedValue(refusedCall(401, "Sign in to continue"));
    renderLink(true);
    await settle();

    const paths = api.sendInterviewRequest.mock.calls.map(([request]) => (request as InterviewRequest).path);
    expect(paths).not.toContain(INTERVIEW_ME_PATH);
    expect(paths.every((path) => path === `${NEEDS_SURVEY_PATH}?audience=user`)).toBe(true);
  });
});
