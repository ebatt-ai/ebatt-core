// @vitest-environment jsdom
/**
 * EBATT-723 Sprint 6 (SPEC §4.10, §5 S5 cases 6-14 and S6 cases 1-5; A3, A7; plan §70.1): the
 * registration survey card. The offer, submit, decline, answered, withdraw-confirm and withdrawn
 * states, plus the claim ↔ effect rules (no `RECORDED` before a 201, no `WITHDRAWN_NOTE` before a
 * 200, the server's own `message` on every refusal, a 409 hiding the whole form while a 400 keeps it)
 * and the A3/A7 tag rules.
 *
 * Only `sendInterviewRequest` is replaced, inside the real request library, so every assertion
 * compares the request object the card sent with the output of the real builders
 * (`needsSurveyOfferRequest` / `needsSurveySubmitRequest` / `needsSurveyWithdrawRequest`). The
 * fixture is built from the real content modules; the expected copy below is SPEC §4.10/§4.12's
 * literal, so a drifted string fails here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";

const nav = vi.hoisted(() => ({ params: null as URLSearchParams | null }));
const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("next/navigation", () => ({ useSearchParams: () => nav.params }));
vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});

import NeedsSurveyCard from "@/components/interview/NeedsSurveyCard";
import { needsSurveySet } from "@/lib/interviews/content/question-bank";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import {
  NEEDS_SURVEY_PATH, needsSurveyOfferRequest, needsSurveySubmitBody, needsSurveySubmitRequest,
  needsSurveyWithdrawRequest, EMPTY_NEEDS_SURVEY_DRAFT,
} from "@/lib/interviews/needs-survey-api";
import type { NeedsSurveyDraft } from "@/lib/interviews/needs-survey-api";
import { NEEDS_SURVEY_ROLE_CHOICES } from "@/lib/interviews/needs-survey-bodies";
import type { NeedsSurveyView } from "@/lib/interviews/needs-survey-bodies";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

/** SPEC §4.10 and §4.12's PROVISIONAL copy, exactly as the card renders it. */
const HEADING = "Five optional questions from eBatt Limited";
const DRAFT_BANNER = "Draft notice: this wording has not been through legal review.";
const SEND_LABEL = "Agree and send my answers";
const DECLINE_LABEL = "No thanks";
const RECORDED = "Thank you. Your answers are recorded.";
const WITHDRAW_LABEL = "Withdraw my answers";
const CONFIRM_LABEL = "Confirm withdrawal";
const KEEP_LABEL = "Keep my answers";
const DELETED_NOTE = "We delete your answers to this survey.";
const KEPT_NOTE = "We keep a marker that this account answered, so the survey is not offered again.";
const WITHDRAWN_NOTE = "Your survey answers have been deleted.";

/** NS@1's five questions in the GET's view shape (ids, order, rev and text from the real set). */
const QUESTIONS = (needsSurveySet()?.questions ?? []).map((question) => ({
  id: question.id,
  order: question.order,
  rev: question.rev,
  text: question.text,
  answerKind: question.answerKind,
}));

const CONSENT = activeConsentText();

type Call = Record<string, unknown>;
const okCall = (status: number, result: unknown): Call => ({ ok: true, status, result });
const refusedCall = (status: number, message: string): Call => ({
  ok: false, status, code: null, message, details: {},
});
const WITHDRAWN: Call = okCall(200, {
  withdrawnAt: "2026-11-17T00:00:00Z",
  deleted: {
    answers: 1, messages: 0, reviews: 0, verdicts: 0, artefactRows: 0, responses: 0, consents: 1,
  },
  artefactsPendingDeletion: 0,
  invitationWithdrawn: false,
});
const SUBMITTED: Call = okCall(201, { setVersion: "NS@1", recordedQuestionIds: ["NS.01"] });

function offerView(audience: "user" | "vendor" = "user", over: Partial<NeedsSurveyView> = {}): NeedsSurveyView {
  return {
    audience,
    offer: true,
    reason: null,
    answered: false,
    setVersion: "NS@1",
    questions: QUESTIONS,
    choices: { roles: NEEDS_SURVEY_ROLE_CHOICES, sectors: INTERVIEW_SECTORS },
    consentText: CONSENT,
    ...over,
  };
}

function answeredView(): NeedsSurveyView {
  return offerView("user", {
    offer: false, reason: "already_answered", answered: true, questions: [], choices: null,
    consentText: null,
  });
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** Selects the first offered role, so the draft is sendable. */
async function pickRole(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.selectOptions(screen.getByLabelText(QUESTIONS[0].text), NEEDS_SURVEY_ROLE_CHOICES[0]);
}

beforeEach(() => {
  nav.params = new URLSearchParams("survey=answers");
  api.sendInterviewRequest.mockReset();
});

afterEach(cleanup);

describe("EBATT-723 Sprint 6 — NeedsSurveyCard", () => {
  it("renders nothing and sends no request for a user with a null useSearchParams (case 1)", async () => {
    nav.params = null;
    const { container } = render(<NeedsSurveyCard audience="user" />);
    await act(async () => {});
    expect(container.firstChild).toBeNull();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("renders nothing and sends no request for a user without the welcome/answers parameter (case 2)", async () => {
    nav.params = new URLSearchParams("welcome=no");
    const { container } = render(<NeedsSurveyCard audience="user" />);
    await act(async () => {});
    expect(container.firstChild).toBeNull();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("asks for the vendor offer once, even without a parameter (case 3)", async () => {
    nav.params = null;
    api.sendInterviewRequest.mockResolvedValue(okCall(200, offerView("vendor")));
    render(<NeedsSurveyCard audience="vendor" />);
    await screen.findByText(HEADING);
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    expect(api.sendInterviewRequest.mock.calls[0][0]).toEqual(needsSurveyOfferRequest("vendor"));
    expect(api.sendInterviewRequest.mock.calls[0][0].path).toBe(`${NEEDS_SURVEY_PATH}?audience=vendor`);
  });

  it("renders nothing when the GET does not offer the survey (case 4)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(200, offerView("user", {
      offer: false, reason: "invited", questions: [], choices: null, consentText: null,
    })));
    const { container } = render(<NeedsSurveyCard audience="user" />);
    await act(async () => {});
    expect(container.firstChild).toBeNull();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
  });

  it("renders the notice, the five questions and the two controls with no identifier on screen (case 5)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(200, offerView()));
    const { container } = render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);

    // EBATT-845: the active notice is approved, so the card renders no draft banner.
    expect(screen.queryByText(DRAFT_BANNER)).toBeNull();
    expect(CONSENT.legalStatus).toBe("approved");
    for (const section of CONSENT.sections) {
      expect(screen.getByText(section.heading)).toBeInTheDocument();
      expect(screen.getByText(section.body)).toBeInTheDocument();
    }
    for (const question of QUESTIONS) {
      expect(screen.getByText(question.text)).toBeInTheDocument();
    }
    const send = screen.getByRole("button", { name: SEND_LABEL });
    const decline = screen.getByRole("button", { name: DECLINE_LABEL });
    expect(send).toBeInTheDocument();
    expect(decline).toBeInTheDocument();
    expect(send).toHaveClass("ui-button", "min-h-[44px]");
    expect(decline).toHaveClass("ui-button", "min-h-[44px]");

    const root = container.querySelector("section[data-interview-private]");
    expect(root).not.toBeNull();
    expect(root).toHaveClass("interview-surface", "bg-surface-raised");
    expect(root?.querySelector("h2")).toHaveTextContent(HEADING);

    const text = container.textContent ?? "";
    expect(text).not.toMatch(/NS\.\d/);
    expect(text).not.toMatch(/NS@\d/);
    expect(text).not.toContain("contentStatus");
    expect(text).not.toContain("bankVersion");
    expect(text).not.toContain("setVersion");
  });

  it("keeps the send button disabled while the draft holds no answer (case 6)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(200, offerView()));
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);
    expect(screen.getByRole("button", { name: SEND_LABEL })).toBeDisabled();
  });

  it("posts exactly the body the real builder derives from the draft (case 7)", async () => {
    const user = userEvent.setup();
    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, offerView()))
      .mockResolvedValueOnce(SUBMITTED);
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);
    await pickRole(user);
    await user.type(screen.getByLabelText(QUESTIONS[2].text), "Sizing batteries");
    await user.click(screen.getByRole("button", { name: SEND_LABEL }));
    await screen.findByText(RECORDED);

    const expectedDraft: NeedsSurveyDraft = {
      ...EMPTY_NEEDS_SURVEY_DRAFT,
      role: NEEDS_SURVEY_ROLE_CHOICES[0],
      texts: { "NS.03": "Sizing batteries", "NS.04": "", "NS.05": "" },
    };
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(2);
    expect(api.sendInterviewRequest.mock.calls[0][0]).toEqual(needsSurveyOfferRequest("user"));
    expect(api.sendInterviewRequest.mock.calls[1][0]).toEqual(
      needsSurveySubmitRequest("user", needsSurveySubmitBody(CONSENT.version, expectedDraft)),
    );
  });

  it("claims nothing while the POST is pending and shows the answered state after a 201 (case 8)", async () => {
    const user = userEvent.setup();
    const pending = deferred<Call>();
    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, offerView()))
      .mockReturnValueOnce(pending.promise);
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);
    await pickRole(user);
    await user.click(screen.getByRole("button", { name: SEND_LABEL }));

    expect(screen.queryByText(RECORDED)).toBeNull();
    expect(screen.getByRole("button", { name: SEND_LABEL })).toBeDisabled();

    await act(async () => {
      pending.resolve(SUBMITTED);
      await pending.promise;
    });
    expect(screen.getByText(RECORDED)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: WITHDRAW_LABEL })).toBeInTheDocument();
    expect(screen.queryByLabelText(QUESTIONS[0].text)).toBeNull();
  });

  it("hides the whole form on a 409 and keeps it on a 400, showing the server message (case 9)", async () => {
    const user = userEvent.setup();
    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, offerView()))
      .mockResolvedValueOnce(refusedCall(409, "This survey has changed. Reload the page."));
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);
    await pickRole(user);
    await user.click(screen.getByRole("button", { name: SEND_LABEL }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This survey has changed. Reload the page.");
    for (const question of QUESTIONS) expect(screen.queryByText(question.text)).toBeNull();
    expect(screen.queryByRole("button", { name: SEND_LABEL })).toBeNull();
    expect(screen.queryByRole("button", { name: DECLINE_LABEL })).toBeNull();
    expect(screen.queryByText(DRAFT_BANNER)).toBeNull();
    expect(screen.queryByText(RECORDED)).toBeNull();
    cleanup();

    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, offerView()))
      .mockResolvedValueOnce(refusedCall(400, "Pick at least one answer."));
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);
    await pickRole(user);
    await user.click(screen.getByRole("button", { name: SEND_LABEL }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Pick at least one answer.");
    for (const question of QUESTIONS) expect(screen.getByText(question.text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: SEND_LABEL })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: DECLINE_LABEL })).toBeInTheDocument();
    expect(screen.queryByText(RECORDED)).toBeNull();
  });

  it("declines with no request beyond the initial GET (case 10)", async () => {
    const user = userEvent.setup();
    api.sendInterviewRequest.mockResolvedValue(okCall(200, offerView()));
    const { container } = render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);
    await user.click(screen.getByRole("button", { name: DECLINE_LABEL }));
    expect(container.firstChild).toBeNull();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    expect(api.sendInterviewRequest.mock.calls[0][0]).toEqual(needsSurveyOfferRequest("user"));
  });

  it("offers withdrawal to an answerer and no fields (case 11)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(200, answeredView()));
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(RECORDED);
    expect(screen.getByRole("button", { name: WITHDRAW_LABEL })).toBeInTheDocument();
    for (const question of QUESTIONS) expect(screen.queryByText(question.text)).toBeNull();
  });

  it("confirms a withdrawal through the real request and keeps the answers on request (case 12)", async () => {
    const user = userEvent.setup();
    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, answeredView()))
      .mockResolvedValueOnce(WITHDRAWN);
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(RECORDED);
    await user.click(screen.getByRole("button", { name: WITHDRAW_LABEL }));
    expect(screen.getByText(DELETED_NOTE)).toBeInTheDocument();
    expect(screen.getByText(KEPT_NOTE)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: KEEP_LABEL }));
    expect(screen.getByRole("button", { name: WITHDRAW_LABEL })).toBeInTheDocument();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: WITHDRAW_LABEL }));
    await user.click(screen.getByRole("button", { name: CONFIRM_LABEL }));
    expect(await screen.findByText(WITHDRAWN_NOTE)).toBeInTheDocument();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(2);
    expect(api.sendInterviewRequest.mock.calls[1][0]).toEqual(needsSurveyWithdrawRequest("user"));
  });

  it("claims no deletion while the DELETE is pending and shows the server message on a refusal (case 13)", async () => {
    const user = userEvent.setup();
    const pending = deferred<Call>();
    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, answeredView()))
      .mockReturnValueOnce(pending.promise);
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(RECORDED);
    await user.click(screen.getByRole("button", { name: WITHDRAW_LABEL }));
    await user.click(screen.getByRole("button", { name: CONFIRM_LABEL }));
    expect(screen.queryByText(WITHDRAWN_NOTE)).toBeNull();

    await act(async () => {
      pending.resolve(WITHDRAWN);
      await pending.promise;
    });
    expect(screen.getByText(WITHDRAWN_NOTE)).toBeInTheDocument();
    cleanup();

    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, answeredView()))
      .mockResolvedValueOnce(refusedCall(404, "This account has no survey answers."));
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(RECORDED);
    await user.click(screen.getByRole("button", { name: WITHDRAW_LABEL }));
    await user.click(screen.getByRole("button", { name: CONFIRM_LABEL }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This account has no survey answers.");
    expect(screen.queryByText(WITHDRAWN_NOTE)).toBeNull();
    expect(screen.getByRole("button", { name: CONFIRM_LABEL })).toBeInTheDocument();
  });

  it("fetches once for survey=answers and not at all for an ordinary user visit (case 14)", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(200, offerView()));
    nav.params = new URLSearchParams("survey=answers");
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(HEADING);
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    cleanup();

    api.sendInterviewRequest.mockClear();
    nav.params = new URLSearchParams("");
    const { container } = render(<NeedsSurveyCard audience="user" />);
    await act(async () => {});
    expect(container.firstChild).toBeNull();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("sends one DELETE per confirmation, never a cached result, and disables both buttons while busy (case 15)", async () => {
    const user = userEvent.setup();
    const pending = deferred<Call>();
    api.sendInterviewRequest
      .mockResolvedValueOnce(okCall(200, answeredView()))
      .mockResolvedValueOnce(refusedCall(500, "Try again in a moment."))
      .mockReturnValueOnce(pending.promise);
    render(<NeedsSurveyCard audience="user" />);
    await screen.findByText(RECORDED);

    await user.click(screen.getByRole("button", { name: WITHDRAW_LABEL }));
    await user.click(screen.getByRole("button", { name: CONFIRM_LABEL }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in a moment.");
    expect(screen.queryByText(WITHDRAWN_NOTE)).toBeNull();

    await user.click(screen.getByRole("button", { name: CONFIRM_LABEL }));
    expect(screen.getByRole("button", { name: CONFIRM_LABEL })).toBeDisabled();
    expect(screen.getByRole("button", { name: KEEP_LABEL })).toBeDisabled();

    await act(async () => {
      pending.resolve(WITHDRAWN);
      await pending.promise;
    });
    expect(screen.getByText(WITHDRAWN_NOTE)).toBeInTheDocument();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(3);
    expect(api.sendInterviewRequest.mock.calls[1][0]).toEqual(needsSurveyWithdrawRequest("user"));
    expect(api.sendInterviewRequest.mock.calls[2][0]).toEqual(needsSurveyWithdrawRequest("user"));
  });

  it("keeps its draft banner in step with ConsentStep.tsx (case 16)", () => {
    expect(DRAFT_BANNER).toBe("Draft notice: this wording has not been through legal review.");
    const source = readFileSync("src/components/interview/ConsentStep.tsx", "utf8");
    expect(source).toContain(JSON.stringify(DRAFT_BANNER));
  });
});
