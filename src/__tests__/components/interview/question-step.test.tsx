// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 5, SPEC §5 S5 cases 1-8 plus amendments A5, A8 and A9 (plan §56.2): the question
 * screen's position label, its exact PUT body, the "Saved means what D1 holds" states, the phone
 * classes and the absence of internal ids from the rendered text.
 *
 * `next/link` is mocked as a plain anchor (precedent `interview-status.test.tsx:12-18`); Next 16's
 * Link wants an app-router context this test does not provide. Every expected string is the
 * literal from the SPEC/plan, never derived from the component, so a reworded string fails here
 * rather than reaching a respondent.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { answerBody, skipBody } from "@/lib/interviews/interview-api";
import type { AnswerCall } from "@/lib/interviews/interview-api";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { interviewScreens } from "@/lib/interviews/interview-screens";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import type { RespondentAnswerBody } from "@/lib/interviews/respondent-bodies";
import { respondentBankView } from "@/lib/interviews/respondent-view";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

/**
 * EBATT-727 Sprint 5 (SPEC case 12): the upload panel is replaced by a stub that carries the
 * question id in a data attribute, never in text, so A8's "no internal id in `textContent`"
 * assertions below stay valid. Sprint 6 adds a mount counter so case 12 proves the keyed remount
 * rather than only an attribute change (Sprint 5 review LOW finding 2).
 */
vi.mock("@/components/interview/ArtefactUpload", async () => {
  const { useState } = await import("react");
  let mounts = 0;
  const Stub = (props: { questionId: string | null }) => {
    const [mount] = useState(() => ++mounts);
    return (
      <div data-testid="artefact-upload" data-question-id={props.questionId ?? "none"}
        data-mount={mount} />
    );
  };
  return { default: Stub };
});

import QuestionStep from "@/components/interview/QuestionStep";

type Row = RespondentMeView["answers"][number];
type SaveHandler = (body: RespondentAnswerBody) => Promise<AnswerCall>;
type Props = ComponentProps<typeof QuestionStep>;

const A5_CLEARED =
  "Your earlier answer is still saved. Choose 'Prefer not to say' to replace it.";
const OK_SAVED: AnswerCall = {
  ok: true,
  status: 200,
  result: { questionId: "A4.01", disposition: "answered", remaining: [], total: 12 },
};

function meView(): RespondentMeView {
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
  };
}

function answerRow(
  questionId: string,
  disposition: Row["disposition"] = "answered",
  answerText = "recorded",
): Row {
  return {
    questionId,
    guideId: "A4",
    disposition,
    answerText: disposition === "answered" ? answerText : null,
    structured: null,
    updatedAt: "2026-11-15T00:00:00Z",
  };
}

function stepProps(over: Partial<Props> = {}): Props {
  return {
    screens: interviewScreens(meView()),
    index: 0,
    answer: null,
    onSave: vi.fn<SaveHandler>().mockResolvedValue(OK_SAVED),
    onNavigate: vi.fn(),
    onReview: vi.fn(),
    ...over,
  };
}

function deferred(): { onSave: ReturnType<typeof vi.fn<SaveHandler>>; resolve: (call: AnswerCall) => void } {
  let release: (call: AnswerCall) => void = () => undefined;
  const onSave = vi.fn<SaveHandler>(() => new Promise<AnswerCall>((resolve) => {
    release = resolve;
  }));
  return { onSave, resolve: (call) => release(call) };
}

afterEach(cleanup);

describe("EBATT-716 Sprint 5 — QuestionStep position and save", () => {
  it("renders the position label, the question text and a labelled textarea", () => {
    const props = stepProps();
    render(<QuestionStep {...props} />);
    expect(screen.getByText("1 of 12")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      props.screens[0].question.text,
    );
    const field = screen.getByLabelText("Your answer");
    expect(field.tagName).toBe("TEXTAREA");
  });

  it("sends one PUT on blur whose body equals answerBody for the typed text", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<SaveHandler>().mockResolvedValue(OK_SAVED);
    render(<QuestionStep {...stepProps({ onSave })} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "a recorded answer");
    fireEvent.blur(field);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual(answerBody("A4", "A4.01", "a recorded answer"));
  });

  it("shows Saved only after the 200, and Not saved with the server message on a 409", async () => {
    const user = userEvent.setup();
    const first = deferred();
    render(<QuestionStep {...stepProps({ onSave: first.onSave })} />);
    let field = screen.getByLabelText("Your answer");
    await user.type(field, "pending words");
    fireEvent.blur(field);
    expect(screen.queryByText("Saved")).toBeNull();
    await act(async () => {
      first.resolve(OK_SAVED);
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    cleanup();

    const message = "The interview is closed.";
    const failing = vi.fn<SaveHandler>().mockResolvedValue({
      ok: false, status: 409, code: "response_complete", message, details: {},
    });
    render(<QuestionStep {...stepProps({ onSave: failing })} />);
    field = screen.getByLabelText("Your answer");
    await user.type(field, "refused words");
    fireEvent.blur(field);
    expect(await screen.findByRole("alert")).toHaveTextContent(`Not saved: ${message}`);
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it("sends one PUT for blur then Next and then moves on", async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const onNavigate = vi.fn();
    render(<QuestionStep {...stepProps({ onSave: pending.onSave, onNavigate })} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "one write please");
    fireEvent.blur(field);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(pending.onSave).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(OK_SAVED);
    });
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(1));
  });

  it("replaces Saved with Unsaved changes when the respondent types again", async () => {
    const user = userEvent.setup();
    render(<QuestionStep {...stepProps()} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "saved words");
    fireEvent.blur(field);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    await user.type(field, "x");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it("declines through Prefer not to say with no answerText key", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<SaveHandler>().mockResolvedValue(OK_SAVED);
    render(<QuestionStep {...stepProps({ onSave })} />);
    await user.click(screen.getByRole("button", { name: "Prefer not to say" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const body = onSave.mock.calls[0][0];
    expect(body).toEqual(answerBody("A4", "A4.01", null));
    expect(Object.prototype.hasOwnProperty.call(body, "answerText")).toBe(false);
  });

  it("EBATT-854: clicks Doesn't apply, sends one not_applicable PUT and shows the choice", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<SaveHandler>().mockResolvedValue(OK_SAVED);
    render(<QuestionStep {...stepProps({ onSave })} />);
    await user.click(screen.getByRole("button", { name: "Doesn't apply" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const body = onSave.mock.calls[0][0];
    expect(body).toEqual(skipBody("A4", "A4.01", "not_applicable"));
    expect(Object.prototype.hasOwnProperty.call(body, "answerText")).toBe(false);
    expect(await screen.findByText('You chose "Doesn\'t apply"')).toBeInTheDocument();
  });

  it("EBATT-854: a seeded not_applicable row renders the choice with an empty field", () => {
    render(<QuestionStep {...stepProps()} answer={answerRow("A4.01", "not_applicable")} />);
    expect(screen.getByText('You chose "Doesn\'t apply"')).toBeInTheDocument();
    expect(screen.queryByText("You chose not to answer")).toBeNull();
    expect(screen.getByLabelText("Your answer")).toHaveValue("");
  });

  it("sends nothing when the field is blank on blur", async () => {
    const onSave = vi.fn<SaveHandler>().mockResolvedValue(OK_SAVED);
    render(<QuestionStep {...stepProps({ onSave })} />);
    fireEvent.blur(screen.getByLabelText("Your answer"));
    await act(async () => {});
    expect(onSave).not.toHaveBeenCalled();
  });

  it("pre-fills a recorded answer and shows a decline with an empty field", () => {
    const props = stepProps();
    render(<QuestionStep {...props} answer={answerRow("A4.01", "answered", "stored words")} />);
    expect(screen.getByLabelText("Your answer")).toHaveValue("stored words");
    cleanup();

    render(<QuestionStep {...stepProps()} answer={answerRow("A4.01", "declined")} />);
    expect(screen.getByText("You chose not to answer")).toBeInTheDocument();
    expect(screen.getByLabelText("Your answer")).toHaveValue("");
  });

  it("sends nothing and says the earlier answer stands when a saved answer is cleared", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<SaveHandler>().mockResolvedValue(OK_SAVED);
    render(<QuestionStep {...stepProps({ onSave })}
      answer={answerRow("A4.01", "answered", "stored words")} />);
    const field = screen.getByLabelText("Your answer");
    await user.clear(field);
    fireEvent.blur(field);
    expect(await screen.findByText(A5_CLEARED)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("EBATT-716 Sprint 5 — QuestionStep claims", () => {
  it("never renders a guide id or a question id (A8)", async () => {
    const user = userEvent.setup();
    const props = stepProps();
    const screens = props.screens;
    const first = render(<QuestionStep {...props} />);
    expect(first.container.textContent).not.toContain(screens[0].guideId);
    expect(first.container.textContent).not.toContain(screens[0].question.id);
    cleanup();

    const declined = render(<QuestionStep {...stepProps()} answer={answerRow("A4.01", "declined")} />);
    expect(declined.container.textContent).not.toContain(screens[0].guideId);
    expect(declined.container.textContent).not.toContain(screens[0].question.id);
    cleanup();

    const failing = vi.fn<SaveHandler>().mockResolvedValue({
      ok: false, status: 409, code: "response_complete", message: "The interview is closed.", details: {},
    });
    const refused = render(<QuestionStep {...stepProps({ onSave: failing })} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "refused words");
    fireEvent.blur(field);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(refused.container.textContent).not.toContain(screens[0].guideId);
    expect(refused.container.textContent).not.toContain(screens[0].question.id);
  });

  it("carries the phone classes and the Back disabled rule (A9)", () => {
    render(<QuestionStep {...stepProps()} />);
    expect(screen.getByLabelText("Your answer")).toHaveClass("text-base");
    expect(screen.getByLabelText("Your answer")).toHaveClass("h-32");
    for (const name of ["Prefer not to say", "Doesn't apply", "Back", "Next"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("min-h-[44px]");
    }
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    cleanup();
    render(<QuestionStep {...stepProps({ index: 1 })} />);
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
  });

  it("adds a sign-in link on a 401 refusal", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<SaveHandler>().mockResolvedValue({
      ok: false, status: 401, code: null, message: "Sign in to answer.", details: {},
    });
    render(<QuestionStep {...stepProps({ onSave })} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "words");
    fireEvent.blur(field);
    const link = await screen.findByRole("link", { name: "Sign in again" });
    expect(link).toHaveAttribute("href", "/auth/login?returnTo=%2Finterview");
    expect(link).toHaveClass("min-h-[44px]");
  });
});

describe("EBATT-716 Sprint 7 — QuestionStep review affordance (S6 case 13)", () => {
  it("awaits the pending save before Review answers calls onReview once", async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const onReview = vi.fn();
    const onNavigate = vi.fn();
    render(<QuestionStep {...stepProps({ onSave: pending.onSave, onReview, onNavigate })} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "review me");
    fireEvent.blur(field);
    await user.click(screen.getByRole("button", { name: "Review answers" }));
    expect(pending.onSave).toHaveBeenCalledTimes(1);
    expect(onReview).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve(OK_SAVED);
    });
    await waitFor(() => expect(onReview).toHaveBeenCalledTimes(1));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("calls neither onReview nor onNavigate after a 409 refusal, and says Not saved", async () => {
    const user = userEvent.setup();
    const message = "Some questions are still open";
    const onSave = vi.fn<SaveHandler>().mockResolvedValue({
      ok: false, status: 409, code: "questions_remaining", message, details: {},
    });
    const onReview = vi.fn();
    const onNavigate = vi.fn();
    render(<QuestionStep {...stepProps({ onSave, onReview, onNavigate })} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "refused review");
    await user.click(screen.getByRole("button", { name: "Review answers" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(`Not saved: ${message}`);
    expect(onReview).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("saves on the last screen and calls onReview instead of onNavigate(12)", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<SaveHandler>().mockResolvedValue(OK_SAVED);
    const onReview = vi.fn();
    const onNavigate = vi.fn();
    render(<QuestionStep {...stepProps({ index: 11, onSave, onReview, onNavigate })} />);
    const field = screen.getByLabelText("Your answer");
    await user.type(field, "last screen words");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(onReview).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe("EBATT-727 Sprint 5 — QuestionStep upload panel mount (S5 case 12)", () => {
  it("mounts the panel with the current screen's question id, and a rerender moves it", () => {
    const props = stepProps();
    const { rerender } = render(<QuestionStep {...props} />);
    const first = screen.getByTestId("artefact-upload");
    expect(first).toHaveAttribute("data-question-id", props.screens[0].question.id);

    rerender(<QuestionStep {...props} index={1} />);
    const second = screen.getByTestId("artefact-upload");
    expect(second).toHaveAttribute("data-question-id", props.screens[1].question.id);
    // V6: the key changes per screen, so React mounts a new element; without the key the same
    // DOM node would be reused and a chosen file would carry to the next question.
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(second.getAttribute("data-mount")).not.toBe(first.getAttribute("data-mount"));
  });
});
