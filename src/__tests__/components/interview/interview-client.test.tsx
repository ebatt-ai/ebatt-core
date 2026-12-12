// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 3-5, SPEC §5 S3 cases 7-8, S4 case 10 and S5 case 9 (plan §34.3, §45.3,
 * §56.3): `InterviewClient` maps the hook's read model onto the status states, walks the consent
 * stage through `ConsentStep` then `SectorStep`, and hands the answering stage to `QuestionStep` at
 * the first unanswered screen. The review entry is Sprint 7's `ReviewSubmit`: reached when every
 * screen is answered, by `Review answers`, and its submit path is the client's own
 * `POST /me/complete` wrapper (A6).
 *
 * The hook is mocked, so no fetch runs and the test owns the exact `InterviewLoad`. The `me`
 * fixture derives from the real bank and consent module, as interview-screens.test.ts does, so a
 * bank edit fails here rather than in a hand-typed string.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import React from "react";
import { answerBody } from "@/lib/interviews/interview-api";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { respondentBankView } from "@/lib/interviews/respondent-view";
import { firstOpenScreen, interviewScreens } from "@/lib/interviews/interview-screens";
import type { InterviewLoad } from "@/lib/interviews/interview-screens";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import type { InterviewChatProps } from "@/components/interview/InterviewChat";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

/** One stable handle per hook member: case 10 asserts on `start` after two renders. */
const mocks = vi.hoisted(() => ({
  load: { kind: "loading" } as InterviewLoad,
  reload: vi.fn(),
  start: vi.fn(),
  saveAnswer: vi.fn(),
  complete: vi.fn(),
}));
/** EBATT-720: only the network call is replaced; `answerBody` and `withdrawRequest` stay shipped. */
const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});

vi.mock("@/hooks/useInterview", () => ({ useInterview: () => mocks }));

/**
 * EBATT-727 Sprint 5 (plan V7): the upload panel is stubbed, so its GET never reaches the bare
 * `vi.fn()` that stands in for `sendInterviewRequest` here. No assertion in this file changes.
 */
vi.mock("@/components/interview/ArtefactUpload", () => ({
  default: () => <div data-testid="artefact-upload" />,
}));

/** EBATT-732 Sprint 5: the chat screen is stubbed; its props are the assertion surface. */
const chat = vi.hoisted(() => ({ props: null as InterviewChatProps | null }));

vi.mock("@/components/interview/InterviewChat", async () => {
  const react = await import("react");
  return {
    default: (props: InterviewChatProps) => {
      chat.props = props;
      return react.createElement("div", { "data-testid": "interview-chat" });
    },
  };
});

import InterviewClient from "@/components/interview/InterviewClient";

function meView(over: Partial<RespondentMeView> = {}): RespondentMeView {
  const set = bankSet("A4");
  if (set === null) throw new Error("the bank cannot serve A4");
  return {
    stage: "answering",
    consent: { text: activeConsentText(), accepted: null, current: true },
    modesOnOffer: ["form"],
    sectors: { options: INTERVIEW_SECTORS, picked: [], other: null },
    profile: { organisationName: null, roleTitle: null, country: null },
    guides: [{
      guideId: "A4",
      bankVersion: set.version,
      status: "in_progress",
      questions: respondentBankView(set).questions,
    }],
    answers: [],
    progress: { total: 12, remaining: [] },
    completedAt: null,
    copyEmail: null,
    completionRewardCredits: null,
    ...over,
  };
}

const READY_COMPLETE: InterviewLoad = {
  kind: "ready",
  me: meView({ stage: "complete", completedAt: "2026-11-15T10:20:30Z" }),
};

const OK_START = { ok: true, status: 201, result: { stage: "answering", guides: [] } };
const OK_ANSWER = {
  ok: true as const,
  status: 200,
  result: { questionId: "A4.01", disposition: "answered" as const, remaining: [], total: 12 },
};
const OK_COMPLETE = {
  ok: true as const,
  status: 200,
  result: { stage: "complete" as const, completedAt: null, guides: [] },
};

/** The server's 200 withdrawal result, as `interview-status.test.tsx` renders it. */
const WITHDRAWN_RESULT = {
  withdrawnAt: "2026-11-16T09:30:00Z",
  deleted: {
    answers: 3, messages: 2, reviews: 1, verdicts: 1, artefactRows: 0, responses: 1, consents: 2,
  },
  artefactsPendingDeletion: 0,
  invitationWithdrawn: true,
};

beforeEach(() => {
  chat.props = null;
  mocks.load = { kind: "loading" };
  mocks.start.mockReset().mockResolvedValue(OK_START);
  mocks.saveAnswer.mockReset().mockResolvedValue(OK_ANSWER);
  mocks.complete.mockReset().mockResolvedValue(OK_COMPLETE);
  mocks.reload.mockReset().mockResolvedValue(undefined);
  api.sendInterviewRequest.mockReset()
    .mockResolvedValue({ ok: true, status: 200, result: WITHDRAWN_RESULT });
});

/** Every A4 screen answered, so the flow opens directly on the review entry. */
function answeredMe(): RespondentMeView {
  const set = bankSet("A4");
  if (set === null) throw new Error("the bank cannot serve A4");
  return meView({
    answers: respondentBankView(set).questions.map((question) => ({
      questionId: question.id,
      guideId: "A4",
      disposition: "answered" as const,
      answerText: "the earlier answer",
      structured: null,
      updatedAt: "2026-11-15T00:00:00Z",
    })),
  });
}

afterEach(cleanup);

describe("EBATT-716 Sprint 3 — InterviewClient", () => {
  it("renders each entry state and the recorded state from the server's stage", () => {
    mocks.load = { kind: "signed_out" };
    render(<InterviewClient />);
    expect(screen.getByRole("link", { name: "Create an account" })).toBeInTheDocument();
    cleanup();

    mocks.load = { kind: "no_invitation", signedInAs: "someone@example.com" };
    render(<InterviewClient />);
    expect(screen.getByText(/signed in as/i)).toHaveTextContent("someone@example.com");
    cleanup();

    mocks.load = { kind: "error", message: "The interview service is unavailable." };
    render(<InterviewClient />);
    expect(screen.getByRole("alert")).toHaveTextContent("The interview service is unavailable.");
    cleanup();

    mocks.load = READY_COMPLETE;
    render(<InterviewClient />);
    expect(screen.getByRole("heading", { name: /recorded/i })).toBeInTheDocument();
    cleanup();

    mocks.load = { kind: "ready", me: meView({ stage: "consent" }) };
    render(<InterviewClient />);
    expect(screen.getByText("Who is asking.")).toBeInTheDocument();
    expect(
      screen.queryByText("Draft notice: this wording has not been through legal review."),
    ).toBeNull();
    cleanup();

    mocks.load = { kind: "ready", me: meView({ stage: "answering" }) };
    render(<InterviewClient />);
    expect(screen.getByText("1 of 12")).toBeInTheDocument();
  });

  it("T16: passes the complete view's copyEmail through to the recorded screen", () => {
    mocks.load = {
      kind: "ready",
      me: meView({
        stage: "complete",
        completedAt: "2026-11-15T10:20:30Z",
        copyEmail: { status: "sent", address: "respondent@example.com" },
      }),
    };
    render(<InterviewClient />);
    expect(
      screen.getByText("We have emailed a copy to respondent@example.com."),
    ).toBeInTheDocument();
  });

  it("EBATT-855 T16: passes the complete view's reward through, and a null value shows no line", () => {
    mocks.load = {
      kind: "ready",
      me: meView({
        stage: "complete",
        completedAt: "2026-11-15T10:20:30Z",
        completionRewardCredits: 3,
      }),
    };
    render(<InterviewClient />);
    expect(
      screen.getByText("We have added 3 free report credits to your ebatt.ai account."),
    ).toBeInTheDocument();
    cleanup();

    mocks.load = READY_COMPLETE;
    render(<InterviewClient />);
    expect(screen.queryByText(/free report credits/)).toBeNull();
  });

  it("renders the loading state first and no question text before the view resolves", () => {
    const set = bankSet("A4");
    if (set === null) throw new Error("the bank cannot serve A4");
    const firstText = respondentBankView(set).questions[0].text;

    mocks.load = { kind: "loading" };
    const { container } = render(<InterviewClient />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your interview…");
    expect(container.textContent).not.toContain(firstText);
  });

  it("walks consent to sectors and calls start once with the POST body", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: meView({ stage: "consent" }) };
    render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      screen.getByRole("heading", { name: "Which sectors does your firm serve?" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox")).toHaveLength(7);
    await user.click(screen.getByLabelText("Solar and hybrid"));
    await user.click(screen.getByRole("button", { name: "Agree and start the interview" }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(1));
    expect(mocks.start).toHaveBeenCalledWith({
      consentTextVersion: activeConsentText().version,
      modes: ["form"],
      sectors: ["solar_hybrid"],
    });
  });

  it("opens the question flow at the first unanswered screen and saves through the hook", async () => {
    const user = userEvent.setup();
    mocks.load = {
      kind: "ready",
      me: meView({
        answers: [{
          questionId: "A4.01",
          guideId: "A4",
          disposition: "answered",
          answerText: "the earlier answer",
          structured: null,
          updatedAt: "2026-11-15T00:00:00Z",
        }],
      }),
    };
    render(<InterviewClient />);
    expect(screen.getByText("2 of 12")).toBeInTheDocument();
    const field = screen.getByLabelText("Your answer");
    expect(field).toHaveValue("");
    await user.type(field, "a new answer");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(mocks.saveAnswer).toHaveBeenCalledTimes(1));
    expect(mocks.saveAnswer.mock.calls[0][0]).toEqual(answerBody("A4", "A4.02", "a new answer"));
    await waitFor(() => expect(screen.getByText("3 of 12")).toBeInTheDocument());
  });

  it("keeps the screen a save reloaded from when that screen leaves the open set (A5)", () => {
    // useInterview.saveAnswer reloads GET /me after the 200, so the just-saved screen gains an
    // answer row. The answering position is latched on mount: only a full page reload recomputes
    // firstOpenScreen, per SPEC §3 step 5 (the tester's e2e red: 'Saved' never rendered because
    // the screen unmounted first).
    mocks.load = { kind: "ready", me: meView() };
    const { rerender } = render(<InterviewClient />);
    expect(screen.getByText("1 of 12")).toBeInTheDocument();

    mocks.load = {
      kind: "ready",
      me: meView({
        answers: [{
          questionId: "A4.01",
          guideId: "A4",
          disposition: "answered",
          answerText: "a saved answer",
          structured: null,
          updatedAt: "2026-11-15T00:00:00Z",
        }],
      }),
    };
    rerender(<InterviewClient />);
    expect(screen.getByText("1 of 12")).toBeInTheDocument();
    expect(screen.queryByText("2 of 12")).not.toBeInTheDocument();
  });
});

describe("EBATT-716 Sprint 7 — InterviewClient review and submit (S6 case 8)", () => {
  it("opens ReviewSubmit when every screen is answered and Change returns to that screen", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: answeredMe() };
    render(<InterviewClient />);

    expect(screen.getByRole("heading", { name: "Review your answers" })).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Change" })[2]);
    expect(screen.getByText("3 of 12")).toBeInTheDocument();
    expect(screen.getByLabelText("Your answer")).toHaveValue("the earlier answer");
  });

  it("reaches ReviewSubmit from an unanswered flow through Review answers", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: meView() };
    render(<InterviewClient />);

    await user.click(screen.getByRole("button", { name: "Review answers" }));
    expect(screen.getByRole("heading", { name: "Review your answers" })).toBeInTheDocument();
  });

  it("reloads once after a 409 questions_remaining and never on a 200 (A6)", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: answeredMe() };
    mocks.complete.mockResolvedValue({
      ok: false, status: 409, code: "questions_remaining",
      message: "Some questions are still open",
      details: { remaining: ["A4.99"] },
    });
    render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Submit my answers" }));
    await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("alert")).toHaveTextContent("Some questions are still open");
    cleanup();

    mocks.reload.mockClear();
    mocks.complete.mockReset().mockResolvedValue(OK_COMPLETE);
    render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Submit my answers" }));
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(1));
    expect(mocks.reload).not.toHaveBeenCalled();
  });
});

describe("EBATT-720 Sprint 3 — the withdraw panel on every stage", () => {
  it("case 9: consent, sector, answering and complete each offer the control", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: meView({ stage: "consent" }) };
    render(<InterviewClient />);
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      screen.getByRole("heading", { name: "Which sectors does your firm serve?" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
    cleanup();

    mocks.load = { kind: "ready", me: meView({ stage: "answering" }) };
    render(<InterviewClient />);
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
    cleanup();

    mocks.load = READY_COMPLETE;
    render(<InterviewClient />);
    expect(
      screen.getByRole("heading", { name: "Your answers are recorded" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
  });

  it("case 10: a 200 replaces the answering flow with the withdrawn state", async () => {
    const user = userEvent.setup();
    const set = bankSet("A4");
    if (set === null) throw new Error("the bank cannot serve A4");
    const firstText = respondentBankView(set).questions[0].text;
    mocks.load = { kind: "ready", me: meView({ stage: "answering" }) };
    const { container } = render(<InterviewClient />);
    expect(container.textContent).toContain(firstText);
    await user.click(screen.getByRole("button", { name: "Withdraw my answers" }));
    await user.click(screen.getByRole("button", { name: "Confirm withdrawal" }));
    expect(
      await screen.findByRole("heading", { name: "You have withdrawn from this interview" }),
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain(firstText);
    expect(screen.getByText("Answers deleted: 3")).toBeInTheDocument();
  });
});

/**
 * The view a released, AI-consenting respondent on an AI-enabled cohort sees. Since the
 * 2026-12-01 owner ruling (EBATT-AI-RELEASE) the released view is reachable from `GET /me` for an
 * AI-enabled cohort with current `ai` consent; the suite still proves the component in jsdom
 * through this fixture.
 */
function offeredMe(over: Partial<RespondentMeView> = {}): RespondentMeView {
  const text = activeConsentText();
  return meView({
    modesOnOffer: ["form", "upload", "ai"],
    consent: {
      text,
      accepted: { version: text.version, modes: ["form", "ai"], acceptedAt: "2026-11-18T00:00:00Z" },
      current: true,
    },
    ...over,
  });
}

/** The re-read view after a fallback: A4.01 carries an answer the model recorded (source `ai`). */
function withAiAnswer(): RespondentMeView {
  return offeredMe({
    answers: [{
      questionId: "A4.01",
      guideId: "A4",
      disposition: "answered",
      answerText: "an AI-recorded answer",
      structured: null,
      updatedAt: "2026-11-18T00:00:00Z",
    }],
  });
}

describe("EBATT-732 Sprint 5 — the mode choice and the chat branch (cases 3-9)", () => {
  it("case 3: renders ModeChoice and no question screen when the AI is offered", () => {
    mocks.load = { kind: "ready", me: offeredMe() };
    render(<InterviewClient />);
    expect(screen.getByRole("heading", { name: "How would you like to answer?" })).toBeInTheDocument();
    expect(screen.queryByText("1 of 12")).toBeNull();
    expect(screen.queryByLabelText("Your answer")).toBeNull();
  });

  it("case 4: renders the form directly when ai is unaccepted, or accepted but no longer offered", () => {
    mocks.load = { kind: "ready", me: meView({ modesOnOffer: ["form", "upload", "ai"] }) };
    render(<InterviewClient />);
    expect(screen.queryByRole("heading", { name: "How would you like to answer?" })).toBeNull();
    expect(screen.getByText("1 of 12")).toBeInTheDocument();
    cleanup();

    mocks.load = { kind: "ready", me: offeredMe({ modesOnOffer: ["form", "upload"] }) };
    render(<InterviewClient />);
    expect(screen.queryByRole("heading", { name: "How would you like to answer?" })).toBeNull();
    expect(screen.getByText("1 of 12")).toBeInTheDocument();
  });

  it("case 5: choosing the AI mounts InterviewChat with the view and the hook's reload", async () => {
    const user = userEvent.setup();
    const view = offeredMe();
    mocks.load = { kind: "ready", me: view };
    render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Answer with the AI interviewer" }));
    expect(screen.getByTestId("interview-chat")).toBeInTheDocument();
    expect(chat.props?.me).toEqual(view);
    expect(chat.props?.onTurnEnd).toBe(mocks.reload);
  });

  it("case 6: onForm awaits the reload before the form mounts, then shows the banner above it", async () => {
    const answered = withAiAnswer();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    mocks.load = { kind: "ready", me: offeredMe() };
    // The hook's own state update is what a reload resolves with; here it is the mock's view swap.
    mocks.reload.mockImplementation(async () => {
      mocks.load = { kind: "ready", me: answered };
      await held;
    });
    const user = userEvent.setup();
    const ui = render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Answer with the AI interviewer" }));
    expect(screen.getByTestId("interview-chat")).toBeInTheDocument();

    act(() => { chat.props?.onForm("banner text"); });
    // The held reload has the re-read view; the form must not mount, and no banner may show, until
    // it resolves (SPEC §3 step 6: the opening screen comes from the re-read view).
    ui.rerender(<InterviewClient />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("1 of 12")).toBeNull();

    await act(async () => { release(); await held; });
    const expected = firstOpenScreen(answered, interviewScreens(answered));
    expect(screen.getByRole("status")).toHaveTextContent("banner text");
    const step = screen.getByText(`${expected + 1} of 12`);
    expect(step).toBeInTheDocument();
    expect(screen.getByRole("status").compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
  });

  it("case 7: onForm(null) renders the form with no banner", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: offeredMe() };
    render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Answer with the AI interviewer" }));
    act(() => { chat.props?.onForm(null); });
    await waitFor(() => expect(screen.getByText("1 of 12")).toBeInTheDocument());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("case 10 (EBATT-876): onReview awaits the reload before review mounts, then shows it", async () => {
    const answered = withAiAnswer();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    mocks.load = { kind: "ready", me: offeredMe() };
    mocks.reload.mockImplementation(async () => {
      mocks.load = { kind: "ready", me: answered };
      await held;
    });
    const user = userEvent.setup();
    const ui = render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Answer with the AI interviewer" }));
    expect(screen.getByTestId("interview-chat")).toBeInTheDocument();

    act(() => { void chat.props?.onReview(); });
    // The held reload has not resolved: the chat stays on screen and review must not mount.
    ui.rerender(<InterviewClient />);
    expect(screen.queryByRole("heading", { name: "Review your answers" })).toBeNull();
    expect(screen.getByTestId("interview-chat")).toBeInTheDocument();

    await act(async () => { release(); await held; });
    expect(mocks.reload).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Review your answers" })).toBeInTheDocument();
  });

  it("case 11 (EBATT-876): onReview is wired to the chat screen", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: offeredMe() };
    render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Answer with the AI interviewer" }));
    expect(chat.props?.onReview).toBeTypeOf("function");
  });

  it("case 8: the form choice opens QuestionStep with no banner, and the withdraw panel stays mounted", async () => {
    const user = userEvent.setup();
    mocks.load = { kind: "ready", me: offeredMe() };
    render(<InterviewClient />);
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Answer with the form" }));
    expect(screen.getByText("1 of 12")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
    cleanup();

    mocks.load = { kind: "ready", me: offeredMe() };
    render(<InterviewClient />);
    await user.click(screen.getByRole("button", { name: "Answer with the AI interviewer" }));
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
  });

  it("case 9: the consent and complete stages render no mode choice", () => {
    mocks.load = { kind: "ready", me: meView({ stage: "consent" }) };
    render(<InterviewClient />);
    expect(screen.queryByRole("heading", { name: "How would you like to answer?" })).toBeNull();
    cleanup();

    mocks.load = READY_COMPLETE;
    render(<InterviewClient />);
    expect(screen.queryByRole("heading", { name: "How would you like to answer?" })).toBeNull();
  });
});

describe("EBATT-742 Sprint 2 — withdrawn_earlier through entryStatus", () => {
  it("case 18: the withdrawn 404 renders the withdrawn page and offers no withdraw button", () => {
    mocks.load = {
      kind: "withdrawn_earlier",
      withdrawnAt: "2026-11-19 09:30:00",
      artefactsPendingDeletion: 0,
    };
    render(<InterviewClient />);
    expect(
      screen.getByRole("heading", { name: "You have withdrawn from this interview" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw my answers" })).toBeNull();
  });
});
