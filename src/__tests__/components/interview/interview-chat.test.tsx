// @vitest-environment jsdom
/**
 * EBATT-732 Sprint 4, the spec's "Sprint 3 — the chat screen" cases 1-10 plus A5's completion line,
 * A8's history line and the S4-F4 keying rule.
 *
 * The hook is mocked, so no fetch runs and the suite owns every outcome the screen can receive
 * (`send` resolves, `onLeave` fires). The bubble is real: only the shared streaming renderer is
 * stubbed, as the S2 bubble suite does, so a turn renders "You" or "Interviewer" through the shipped
 * component. The `me` fixture derives from the real A4 bank view, as interview-screens.test.ts does,
 * so case 3 fails on a bank edit rather than on a hand-typed string.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { respondentBankView } from "@/lib/interviews/respondent-view";
import { INTERVIEW_CHAT_MAX_CHARS } from "@/lib/interviews/interview-chat-request";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";
import type { ComponentProps } from "react";
import type { ChatOutcome, InterviewChatTurn } from "@/lib/interviews/interview-chat-request";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import type { UseInterviewChatOptions } from "@/hooks/useInterviewChat";

const hook = vi.hoisted(() => ({
  options: null as UseInterviewChatOptions | null,
  turns: [] as readonly InterviewChatTurn[],
  sending: false,
  send: vi.fn<(text: string) => Promise<ChatOutcome | null>>(),
  tap: vi.fn<(choice: string) => Promise<ChatOutcome | null>>(),
}));

vi.mock("@/hooks/useInterviewChat", () => ({
  useInterviewChat: (options: UseInterviewChatOptions) => {
    hook.options = options;
    return { turns: hook.turns, sending: hook.sending, send: hook.send, tap: hook.tap };
  },
}));

vi.mock("@/components/ai/StreamingTextRenderer", async () => {
  const React = await import("react");
  return {
    default: function StreamingTextRendererStub(props: Record<string, unknown>) {
      return React.createElement("span", { "data-testid": "streaming" }, String(props.text));
    },
  };
});

import InterviewChat from "@/components/interview/InterviewChat";

const HEADING = "Your interview with eBatt Limited";
const OPENING_LINE = "Write a first message to begin. The interviewer asks the questions one at a time.";
const HISTORY_LINE = "If you have written to the interviewer before, it remembers that conversation; earlier messages are not shown here.";const ALL_RECORDED_LINE = "Every core question has an entry. Continue with the form to review and submit.";
const AI_NOTICE_LINE = "You are writing to an AI, not a person.";
const ANSWERED_LABEL = "Questions answered or skipped";
const CLOSED_ALL_RECORDED_LINE = "Every core question has an entry. Go to the review screen to check your answers and submit.";

function guideEntry(guideId: string): RespondentMeView["guides"][number] {
  const set = bankSet(guideId);
  if (set === null) throw new Error(`the bank cannot serve ${guideId}`);
  return {
    guideId,
    bankVersion: set.version,
    status: "in_progress",
    questions: respondentBankView(set).questions,
  };
}

function answerRow(questionId: string): RespondentMeView["answers"][number] {
  return {
    questionId,
    guideId: "A4",
    disposition: "answered",
    answerText: "recorded",
    structured: null,
    updatedAt: "2026-11-15T00:00:00Z",
  };
}

/** The A4 respondent view, an accepted form-and-AI consent, three open questions and one answer. */
function meView(over: Partial<RespondentMeView> = {}): RespondentMeView {
  const notice = activeConsentText();
  return {
    stage: "answering",
    consent: {
      text: notice,
      accepted: {
        version: notice.version,
        modes: ["form", "ai"],
        acceptedAt: "2026-11-15T00:00:00Z",
      },
      current: true,
    },
    modesOnOffer: ["form", "upload", "ai"],
    sectors: { options: INTERVIEW_SECTORS, picked: [], other: null },
    profile: { organisationName: null, roleTitle: null, country: null },
    guides: [guideEntry("A4")],
    answers: [answerRow("A4.04")],
    progress: { total: 12, remaining: ["A4.01", "A4.02", "A4.03"] },
    completedAt: null,
    copyEmail: null,
    completionRewardCredits: null,
    ...over,
  };
}

function chat(over: Partial<ComponentProps<typeof InterviewChat>> = {}) {
  return {
    me: meView(),
    onTurnEnd: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    onForm: vi.fn<(banner: string | null) => void>(),
    onReview: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...over,
  };
}

function box(): HTMLTextAreaElement {
  return screen.getByLabelText("Your message") as HTMLTextAreaElement;
}

function sendButton(): HTMLElement {
  return screen.getByRole("button", { name: "Send" });
}

function formButton(): HTMLElement {
  return screen.getByRole("button", { name: "Continue with the form" });
}

function reviewButton(): HTMLElement {
  return screen.getByRole("button", { name: "Go to the review screen" });
}

beforeEach(() => {
  hook.options = null;
  hook.turns = [];
  hook.sending = false;
  hook.send.mockReset().mockResolvedValue(null);
  hook.tap.mockReset().mockResolvedValue(null);
});

afterEach(cleanup);

describe("EBATT-732 Sprint 4 — InterviewChat", () => {
  it("case 1: renders the copy, both counts, the counted box and both buttons", () => {
    render(<InterviewChat {...chat()} />);

    expect(screen.getByRole("heading", { name: HEADING })).toBeInTheDocument();
    expect(screen.getByText(AI_NOTICE_LINE)).toBeInTheDocument();
    expect(screen.queryByText(OPENING_LINE)).toBeNull();
    expect(screen.getByText(HISTORY_LINE)).toBeInTheDocument();
    expect(screen.getByText("Questions remaining: 3")).toBeInTheDocument();
    expect(screen.getByText("Questions answered or skipped: 1")).toBeInTheDocument();
    expect(box()).not.toHaveAttribute("maxlength");
    expect(screen.getByText("0 / 4000 characters")).toBeInTheDocument();
    expect(box().getAttribute("aria-describedby")).toBe("interview-chat-count");
    expect(sendButton()).toBeInTheDocument();
    expect(formButton()).toBeInTheDocument();
  });

  it("case 2: the counts follow `me` and ignore interviewer text", () => {
    const props = chat();
    const view = render(<InterviewChat {...props} />);
    expect(screen.getByText("Questions remaining: 3")).toBeInTheDocument();
    expect(screen.getByText("Questions answered or skipped: 1")).toBeInTheDocument();

    hook.turns = [{ id: 1, role: "interviewer", text: "I have saved your answer", streaming: false }];
    view.rerender(
      <InterviewChat {...props} me={meView({
        progress: { total: 12, remaining: ["A4.01", "A4.02"] },
        answers: [answerRow("A4.03"), answerRow("A4.04")],
      })} />,
    );

    expect(screen.getByText("Questions remaining: 2")).toBeInTheDocument();
    expect(screen.getByText("Questions answered or skipped: 2")).toBeInTheDocument();
  });

  it("case 2b (EBATT-876): a declined row counts like an answered row", () => {
    render(<InterviewChat {...chat({
      me: meView({
        answers: [answerRow("A4.04"), { ...answerRow("A4.03"), disposition: "declined", answerText: null }],
      }),
    })} />);

    expect(screen.getByText(`${ANSWERED_LABEL}: 2`)).toBeInTheDocument();
  });

  it("case 3: no hypothesis id, goal, tag or A4 question text reaches the DOM", () => {
    const set = bankSet("A4");
    if (set === null) throw new Error("the bank cannot serve A4");
    const { container } = render(<InterviewChat {...chat()} />);
    const text = container.textContent ?? "";

    expect(text).not.toMatch(/\bH\d+/);
    expect(text).not.toMatch(/\bK\d+/);
    expect(text).not.toMatch(/OD-\d+/);
    expect(text).not.toContain("A4.0");
    for (const question of respondentBankView(set).questions) {
      expect(text).not.toContain(question.text);
    }
  });

  it("case 4: Send posts the words word for word and empties the box while pending; blank sends nothing", async () => {
    let resolveSend: (outcome: ChatOutcome | null) => void = () => {};
    const pending = new Promise<ChatOutcome | null>((resolve) => {
      resolveSend = resolve;
    });
    hook.send.mockReturnValue(pending);
    render(<InterviewChat {...chat()} />);

    const typed = "  Zeile eins\nÜbersicht  ";
    fireEvent.change(box(), { target: { value: typed } });
    fireEvent.click(sendButton());

    expect(hook.send).toHaveBeenCalledTimes(1);
    expect(hook.send).toHaveBeenCalledWith(typed);
    expect(box().value).toBe("");
    await act(async () => {
      resolveSend(null);
    });

    fireEvent.change(box(), { target: { value: "   \n" } });
    fireEvent.click(sendButton());
    expect(hook.send).toHaveBeenCalledTimes(1);
  });

  it("case 5: an error puts the text back with its message, a retry adds the wait", async () => {
    hook.send.mockResolvedValue({ kind: "error", message: "boom" });
    render(<InterviewChat {...chat()} />);

    fireEvent.change(box(), { target: { value: "Keep this" } });
    await act(async () => {
      fireEvent.click(sendButton());
    });

    expect(box().value).toBe("Keep this");
    expect(screen.getByRole("status")).toHaveTextContent("boom");
    cleanup();

    hook.send.mockResolvedValue({ kind: "retry", retryAfterSec: 12, message: "Too many messages; wait a moment" });
    render(<InterviewChat {...chat()} />);
    fireEvent.change(box(), { target: { value: "Keep this too" } });
    await act(async () => {
      fireEvent.click(sendButton());
    });
    expect(screen.getByRole("status")).toHaveTextContent("Too many messages; wait a moment (12 s)");
    cleanup();

    hook.send.mockResolvedValue({ kind: "retry", retryAfterSec: null, message: "Wait a moment" });
    render(<InterviewChat {...chat()} />);
    fireEvent.change(box(), { target: { value: "Keep this as well" } });
    await act(async () => {
      fireEvent.click(sendButton());
    });
    expect(screen.getByRole("status")).toHaveTextContent("Wait a moment");
    expect(screen.getByRole("status")).not.toHaveTextContent("(null");
  });

  it("case 6: null, fallback, form and reload leave the box empty and show no notice", async () => {
    const outcomes: Array<ChatOutcome | null> = [
      null,
      { kind: "fallback", code: "ai_unavailable", banner: "B" },
      { kind: "form", code: "nothing_remaining" },
      { kind: "reload", status: 401 },
    ];
    for (const outcome of outcomes) {
      hook.send.mockResolvedValue(outcome);
      const props = chat();
      const view = render(<InterviewChat {...props} />);
      fireEvent.change(box(), { target: { value: "Sent once" } });
      await act(async () => {
        fireEvent.click(sendButton());
      });
      expect(box().value).toBe("");
      expect(screen.queryByRole("status")).toBeNull();
      view.unmount();
    }
  });

  it("case 7: the form button always opens the form and stays enabled while a send is pending", () => {
    render(<InterviewChat {...chat()} />);
    fireEvent.click(formButton());
    expect(screen.getByRole("button", { name: "Continue with the form" })).toBeEnabled();
    cleanup();

    hook.sending = true;
    const props = chat();
    render(<InterviewChat {...props} />);
    expect(formButton()).toBeEnabled();
    expect(sendButton()).toBeDisabled();
    fireEvent.click(formButton());
    expect(props.onForm).toHaveBeenCalledWith(null);
  });

  it("case 8: onLeave carries a fallback banner to onForm and opens the form on form; onTurnEnd is the prop", () => {
    const props = chat();
    render(<InterviewChat {...props} />);
    if (hook.options === null) throw new Error("the screen did not create the hook");

    hook.options.onLeave({ kind: "fallback", code: "ai_unavailable", banner: "B" });
    expect(props.onForm).toHaveBeenCalledWith("B");
    hook.options.onLeave({ kind: "form", code: "nothing_remaining" });
    expect(props.onForm).toHaveBeenLastCalledWith(null);
    expect(hook.options.onTurnEnd).toBe(props.onTurnEnd);
  });

  it("case 9 (A5): with nothing remaining, the completion line renders and Send is disabled", () => {
    render(<InterviewChat {...chat({ me: meView({ progress: { total: 12, remaining: [] } }) })} />);

    expect(screen.getByText(ALL_RECORDED_LINE)).toBeInTheDocument();
    expect(screen.getByText("Questions remaining: 0")).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
    expect(screen.queryByText(/Every question has a recorded answer/)).toBeNull();
  });

  it("case 9b (EBATT-876 A1): closed with nothing remaining shows the review line, not the form line", () => {
    hook.turns = [{
      id: 1, role: "interviewer", text: "That was the last question.", streaming: false,
      kind: "close", buttons: [],
    }];
    render(<InterviewChat {...chat({ me: meView({ progress: { total: 12, remaining: [] } }) })} />);

    expect(screen.getByText(CLOSED_ALL_RECORDED_LINE)).toBeInTheDocument();
    expect(screen.queryByText(ALL_RECORDED_LINE)).toBeNull();
  });

  it("case 9c (EBATT-876): a close reply offers the review action and disables Send while questions remain", () => {
    hook.turns = [{
      id: 1, role: "interviewer", text: "That was the last question.", streaming: false,
      kind: "close", buttons: [],
    }];
    render(<InterviewChat {...chat({ me: meView({ progress: { total: 12, remaining: ["A4.01"] } }) })} />);

    expect(reviewButton()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue with the form" })).toBeNull();
    expect(sendButton()).toBeDisabled();
  });

  it("case 9d (EBATT-876): clicking the review action calls onReview once and never onForm", () => {
    hook.turns = [{
      id: 1, role: "interviewer", text: "That was the last question.", streaming: false,
      kind: "close", buttons: [],
    }];
    const props = chat();
    render(<InterviewChat {...props} />);

    fireEvent.click(reviewButton());
    expect(props.onReview).toHaveBeenCalledTimes(1);
    expect(props.onForm).not.toHaveBeenCalled();
  });

  it("case 9e (EBATT-876): before a close the form action still calls onForm(null) and never onReview", () => {
    hook.turns = [{
      id: 1, role: "interviewer", text: "Question 1", streaming: false,
      kind: "ask", buttons: ["declined", "not_applicable"],
    }];
    const props = chat();
    render(<InterviewChat {...props} />);

    expect(formButton()).toBeInTheDocument();
    fireEvent.click(formButton());
    expect(props.onForm).toHaveBeenCalledWith(null);
    expect(props.onReview).not.toHaveBeenCalled();
  });

  it("case 9f (EBATT-876 A2): closed puts the review action in primary and Send in secondary", () => {
    hook.turns = [{
      id: 1, role: "interviewer", text: "That was the last question.", streaming: false,
      kind: "close", buttons: [],
    }];
    render(<InterviewChat {...chat()} />);
    expect(reviewButton()).toHaveClass("bg-rim");
    expect(sendButton()).toHaveClass("bg-surface-raised");
    cleanup();

    hook.turns = [];
    render(<InterviewChat {...chat()} />);
    expect(sendButton()).toHaveClass("bg-rim");
    expect(formButton()).toHaveClass("bg-surface-raised");
  });

  it("case 10: both buttons and the message box carry min-h-[44px]", () => {
    render(<InterviewChat {...chat()} />);

    expect(sendButton()).toHaveClass("min-h-[44px]");
    expect(formButton()).toHaveClass("min-h-[44px]");
    expect(box()).toHaveClass("min-h-[44px]");
  });

  it("case 11 (S4-F4): two turns keep their order, each in its own keyed item under the log", () => {
    hook.turns = [
      { id: 1, role: "respondent", text: "Hello there", streaming: false },
      { id: 2, role: "interviewer", text: "Welcome back", streaming: false },
    ];
    render(<InterviewChat {...chat()} />);

    const items = [...screen.getByRole("log").querySelectorAll("li")];
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("You");
    expect(items[0].textContent).toContain("Hello there");
    expect(items[1].textContent).toContain("AI interviewer");
    expect(items[1].textContent).toContain("Welcome back");
  });

  it("case 12: no screen-owned string claims a save, a submission or a recorded reply", () => {
    for (const me of [meView(), meView({ progress: { total: 12, remaining: [] } })]) {
      const { container } = render(<InterviewChat {...chat({ me })} />);
      expect(container.textContent ?? "").not.toMatch(/saved|submitted|recorded your/i);
      cleanup();
    }
    hook.turns = [{
      id: 1, role: "interviewer", text: "That was the last question.", streaming: false,
      kind: "close", buttons: [],
    }];
    const { container } = render(<InterviewChat {...chat({ me: meView({ progress: { total: 12, remaining: [] } }) })} />);
    expect(container.textContent ?? "").not.toMatch(/saved|submitted|recorded your/i);
    hook.turns = [];
  });

  it("case 13 (EBATT-840): an over-long draft is kept, counted, refused and cannot be sent", () => {
    const props = chat();
    render(<InterviewChat {...props} />);

    fireEvent.change(box(), { target: { value: "x".repeat(INTERVIEW_CHAT_MAX_CHARS + 1) } });
    expect(box().value).toHaveLength(INTERVIEW_CHAT_MAX_CHARS + 1);
    expect(screen.getByText("4001 / 4000 characters")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("That message is too long");
    expect(box().getAttribute("aria-describedby"))
      .toBe("interview-chat-count interview-chat-too-long");
    expect(sendButton()).toBeDisabled();
    fireEvent.click(sendButton());
    expect(hook.send).not.toHaveBeenCalled();

    fireEvent.change(box(), { target: { value: "x".repeat(INTERVIEW_CHAT_MAX_CHARS) } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("4000 / 4000 characters")).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it("case 14: the skip buttons follow the latest reply, tap instead of send, and are 44 px", async () => {
    hook.turns = [{
      id: 1, role: "interviewer", text: "Question 1", streaming: false,
      kind: "ask", buttons: ["declined", "not_applicable"],
    }];
    const first = render(<InterviewChat {...chat()} />);
    expect(screen.queryByRole("button", { name: "That is my answer" })).toBeNull();
    const prefer = screen.getByRole("button", { name: "Prefer not to say" });
    expect(screen.getByRole("button", { name: "Doesn't apply" })).toBeInTheDocument();
    expect(prefer).toHaveClass("min-h-[44px]");
    await act(async () => {
      fireEvent.click(prefer);
    });
    expect(hook.tap).toHaveBeenCalledWith("declined");
    expect(hook.send).not.toHaveBeenCalled();
    first.unmount();

    hook.turns = [{
      id: 1, role: "interviewer", text: "Question 1", streaming: false,
      kind: "skip_offer", buttons: ["declined", "not_applicable", "that_is_my_answer"],
    }];
    const offered = render(<InterviewChat {...chat()} />);
    expect(screen.getByRole("button", { name: "That is my answer" })).toBeInTheDocument();
    offered.unmount();

    hook.turns = [{
      id: 1, role: "interviewer", text: "That was the last question.", streaming: false,
      kind: "close", buttons: [],
    }];
    const closed = render(<InterviewChat {...chat()} />);
    expect(screen.queryByRole("button", { name: "Prefer not to say" })).toBeNull();
    closed.unmount();

    hook.turns = [
      {
        id: 1, role: "interviewer", text: "Question 1", streaming: false,
        kind: "ask", buttons: ["declined", "not_applicable"],
      },
      { id: 2, role: "respondent", text: "My answer", streaming: false },
    ];
    const trailing = render(<InterviewChat {...chat()} />);
    expect(screen.queryByRole("button", { name: "Prefer not to say" })).toBeNull();
    trailing.unmount();

    hook.turns = [{
      id: 1, role: "interviewer", text: "Question 1", streaming: false,
      kind: "ask", buttons: ["declined", "not_applicable"],
    }];
    hook.sending = true;
    render(<InterviewChat {...chat()} />);
    expect(screen.getByRole("button", { name: "Prefer not to say" })).toBeDisabled();
  });
});
