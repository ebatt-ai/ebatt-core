// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 7, SPEC §5 S6 cases 1-4 plus amendments A6, A8 and A9 (plan §85.1): the review
 * screen lists every position and its state, `Change` returns to that exact screen, the submit
 * control is disabled while its call is in flight, a 409 `questions_remaining` shows the server's
 * sentence and the screens still open from `props.me` (never the returned ids), and a 200 renders
 * no completion wording here.
 *
 * Every expected string is the literal from the SPEC/plan, never derived from the component, so a
 * reworded string fails here rather than reaching a respondent. The fixture derives from the real
 * bank and consent module, so a bank edit fails a test rather than a hand-typed string.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { interviewScreens } from "@/lib/interviews/interview-screens";
import type { CompleteCall } from "@/lib/interviews/interview-api";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import { respondentBankView } from "@/lib/interviews/respondent-view";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

/**
 * EBATT-727 Sprint 5 (SPEC case 13): the upload panel is a stub that carries its `questionId` in a
 * data attribute, never in text, so the A8 "no internal id" assertions stay valid.
 */
vi.mock("@/components/interview/ArtefactUpload", () => ({
  default: (props: { questionId: string | null }) => (
    <div data-testid="artefact-upload" data-question-id={props.questionId ?? "none"} />
  ),
}));

import ReviewSubmit, { stateLabel } from "@/components/interview/ReviewSubmit";

type Row = RespondentMeView["answers"][number];

const NO_CHANGE_AFTER = "After you submit, you cannot change your answers on this page.";

function meView(answers: Row[] = []): RespondentMeView {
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
    answers,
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

function renderReview(me: RespondentMeView, onSubmit: () => Promise<CompleteCall> = vi.fn()): {
  onEdit: ReturnType<typeof vi.fn>;
  container: HTMLElement;
} {
  const onEdit = vi.fn();
  const { container } = render(
    <ReviewSubmit me={me} screens={interviewScreens(me)} onEdit={onEdit} onSubmit={onSubmit} />,
  );
  return { onEdit, container };
}

function deferred(): { onSubmit: () => Promise<CompleteCall>; resolve: (call: CompleteCall) => void } {
  let release: (call: CompleteCall) => void = () => undefined;
  const onSubmit = (): Promise<CompleteCall> => new Promise<CompleteCall>((resolve) => {
    release = resolve;
  });
  return { onSubmit, resolve: (call) => release(call) };
}

afterEach(cleanup);

describe("EBATT-716 Sprint 7 — ReviewSubmit rows and Change", () => {
  it("lists every screen with Answered, Prefer not to say or Not answered (cases 1, A8)", () => {
    const set = bankSet("A4");
    if (set === null) throw new Error("the bank cannot serve A4");
    const ids = respondentBankView(set).questions.map((question) => question.id);
    const me = meView([answerRow(ids[0]), answerRow(ids[1], "declined")]);
    const { container } = renderReview(me);

    expect(screen.getByRole("heading", { name: "Review your answers" })).toBeInTheDocument();
    for (let index = 0; index < 12; index += 1) {
      expect(screen.getByText(`${index + 1} of 12`)).toBeInTheDocument();
    }
    expect(screen.getByText("Answered")).toBeInTheDocument();
    expect(screen.getByText("Prefer not to say")).toBeInTheDocument();
    expect(screen.getAllByText("Not answered")).toHaveLength(10);
    expect(container.textContent).not.toContain("A4.01");
    expect(container.textContent).not.toContain("A4");
  });

  it("returns Change on the third row to that screen exactly once (case 2, A9)", async () => {
    const user = userEvent.setup();
    const { onEdit } = renderReview(meView());

    const changes = screen.getAllByRole("button", { name: "Change" });
    expect(changes).toHaveLength(12);
    await user.click(changes[2]);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(2);
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveClass("min-h-[44px]");
    }
  });
});

describe("EBATT-716 Sprint 7 — ReviewSubmit submission and claims", () => {
  it("disables Submit while pending and never claims submission (case 3, A6)", async () => {
    const user = userEvent.setup();
    const set = bankSet("A4");
    if (set === null) throw new Error("the bank cannot serve A4");
    const ids = respondentBankView(set).questions.map((question) => question.id);
    // EBATT-850: the stored words now render, so the fixture must not echo the claim words this
    // test forbids ("submitted"/"recorded"); the assertion itself is unchanged.
    const me = meView(ids.slice(0, 4).map((id) => answerRow(id, "answered", "a stored answer")));
    const pending = deferred();
    renderReview(me, pending.onSubmit);

    const submit = screen.getByRole("button", { name: "Submit my answers" });
    await user.click(submit);
    expect(submit).toBeDisabled();
    expect(screen.queryByText(/submitted|recorded/i)).toBeNull();

    await act(async () => {
      pending.resolve({
        ok: false, status: 409, code: "questions_remaining",
        message: "Some questions are still open",
        details: { remaining: ["A4.99"] },
      });
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Some questions are still open");
    expect(within(alert).getByText("Some questions are still open:")).toBeInTheDocument();
    expect(within(alert).getByText("5 of 12")).toBeInTheDocument();
    expect(alert.textContent).not.toContain("A4.99");
    expect(submit).toBeEnabled();
    cleanup();

    const ok = vi.fn<() => Promise<CompleteCall>>().mockResolvedValue({
      ok: true, status: 200, result: { stage: "complete", completedAt: null, guides: [] },
    });
    renderReview(me, ok);
    await user.click(screen.getByRole("button", { name: "Submit my answers" }));
    expect(screen.queryByText(/submitted|recorded/i)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("states the one-way consequence and makes no withdrawal claim (case 4)", () => {
    renderReview(meView());
    expect(screen.getByText(NO_CHANGE_AFTER)).toBeInTheDocument();
    expect(screen.queryByText(/withdraw/i)).toBeNull();
  });
});

describe("EBATT-727 Sprint 5 — ReviewSubmit upload panel mount (S5 case 13)", () => {
  it("mounts the panel with a null question id, before the submit button", () => {
    renderReview(meView());
    const panel = screen.getByTestId("artefact-upload");
    expect(panel).toHaveAttribute("data-question-id", "none");
    const submit = screen.getByRole("button", { name: "Submit my answers" });
    expect(panel.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("EBATT-843 — review state labels name every disposition", () => {
  it("maps each stored disposition and the open screen to its own state word", () => {
    expect(stateLabel(null)).toBe("Not answered");
    expect(stateLabel(answerRow("A4.01"))).toBe("Answered");
    expect(stateLabel(answerRow("A4.01", "declined"))).toBe("Prefer not to say");
    expect(stateLabel(answerRow("A4.01", "not_applicable"))).toBe("Doesn't apply");
  });

  it("renders one row per disposition and labels not_applicable as Doesn't apply", () => {
    const set = bankSet("A4");
    if (set === null) throw new Error("the bank cannot serve A4");
    const ids = respondentBankView(set).questions.map((question) => question.id);
    const me = meView([
      answerRow(ids[0], "not_applicable"),
      answerRow(ids[1]),
      answerRow(ids[2], "declined"),
    ]);
    renderReview(me);

    expect(screen.getAllByText("Doesn't apply")).toHaveLength(1);
    expect(screen.getAllByText("Answered")).toHaveLength(1);
    expect(screen.getAllByText("Prefer not to say")).toHaveLength(1);
    expect(screen.getAllByText("Not answered")).toHaveLength(9);
  });
});

describe("EBATT-850 — review rows show the question and the stored words", () => {
  function a4Questions(): RespondentMeView["guides"][number]["questions"] {
    const set = bankSet("A4");
    if (set === null) throw new Error("the bank cannot serve A4");
    return respondentBankView(set).questions;
  }

  it("renders an answered row's question text and exact stored words, with no internal id (case 2)", () => {
    const questions = a4Questions();
    const me = meView([answerRow(questions[1].id, "answered", "I'd prefer not to say.")]);
    const { container } = renderReview(me);

    const row = screen.getByText("2 of 12").closest("li");
    expect(row).not.toBeNull();
    const withinRow = within(row as HTMLElement);
    expect(withinRow.getByText(questions[1].text, { exact: true })).toBeInTheDocument();
    expect(withinRow.getByText("I'd prefer not to say.", { exact: true })).toBeInTheDocument();
    expect(container.textContent).not.toContain(questions[1].id);
    expect(container.textContent).not.toContain("A4");
  });

  it("shows no stored words on a decline or a does-not-apply row, and keeps the open rows (case 3)", () => {
    const questions = a4Questions();
    const me = meView([
      answerRow(questions[0].id, "declined"),
      answerRow(questions[1].id, "not_applicable"),
    ]);
    renderReview(me);

    expect(screen.getByText("Prefer not to say", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("Doesn't apply", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("recorded")).toBeNull();
    expect(screen.getAllByText("Not answered")).toHaveLength(10);
  });

  it("previews a long answer and toggles Show all / Show less (case 4)", async () => {
    const user = userEvent.setup();
    const questions = a4Questions();
    const long = "x".repeat(300);
    const me = meView([answerRow(questions[1].id, "answered", long)]);
    renderReview(me);

    expect(screen.queryByText(long, { exact: true })).toBeNull();
    const showAll = screen.getByRole("button", { name: "Show all" });
    expect(showAll).toHaveAttribute("aria-expanded", "false");
    await user.click(showAll);
    expect(screen.getByText(long, { exact: true })).toBeInTheDocument();
    const showLess = screen.getByRole("button", { name: "Show less" });
    expect(showLess).toHaveAttribute("aria-expanded", "true");
    await user.click(showLess);
    expect(screen.queryByText(long, { exact: true })).toBeNull();
    expect(screen.getByRole("button", { name: "Show all" })).toBeInTheDocument();
  });
});
