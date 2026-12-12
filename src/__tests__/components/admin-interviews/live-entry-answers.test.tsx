// @vitest-environment jsdom
/**
 * EBATT-731 Sprint 3 — the live-entry answer fieldset (spec §4.4, plan S3.6 cases 1-8, amendment A3).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module (the
 * live-entry-respondent.test.tsx:34-39 shape), so every helper the component calls is the shipped
 * one. A Harness holds the drafts in `useState`, so a typed value round-trips into the prop the
 * component renders. Fixed fixtures only; no timers and no clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import LiveEntryAnswers, {
  type LiveEntryAnswersProps,
} from "@/components/admin-interviews/LiveEntryAnswers";
import {
  LIVE_ENTRY_ANSWER_MAX,
  LIVE_ENTRY_DISPOSITION_LABELS,
  type LiveEntryAnswerDraft,
  type LiveEntryQuestion,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_ANSWER_DISPOSITIONS } from "@/lib/interviews/vocab";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

const QUESTIONS: LiveEntryQuestion[] = [
  { id: "A4.01", order: 1, rev: 1, text: "Which brands do you stock?", core: true },
  { id: "A4.02", order: 2, rev: 1, text: "Do you <b>stock</b> lithium?", core: false },
  { id: "CC.01", order: 3, rev: 1, text: "Is there anything we did not ask?", core: false },
];

interface HarnessProps {
  onChange?: (questionId: string, next: LiveEntryAnswerDraft) => void;
  disabled?: boolean;
}

/** A parent that owns the drafts, as LiveEntryForm (Sprint 4) will. */
function Harness({ onChange = () => undefined, disabled = false }: HarnessProps): React.ReactElement {
  const [value, setValue] = useState<Record<string, LiveEntryAnswerDraft>>({});
  const props: LiveEntryAnswersProps = {
    questions: QUESTIONS,
    value,
    onChange: (questionId, next) => {
      setValue((all) => ({ ...all, [questionId]: next }));
      onChange(questionId, next);
    },
    disabled,
  };
  return <LiveEntryAnswers {...props} />;
}

beforeEach(() => {
  api.send.mockReset();
});

afterEach(() => {
  cleanup();
  expect(api.send).not.toHaveBeenCalled();
});

describe("EBATT-731 Sprint 3 — the answer fieldset", () => {
  it("case 1: renders the given questions in order, the closing question last", () => {
    render(<Harness />);

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(QUESTIONS.length);
    ["1 of 3 · A4.01", "2 of 3 · A4.02", "3 of 3 · CC.01"].forEach((label, index) => {
      expect(within(items[index]).getByText(label)).toBeInTheDocument();
    });
  });

  it("case 2: renders the question text as text, never as HTML", () => {
    render(<Harness />);

    expect(screen.getByText("Do you <b>stock</b> lithium?")).toBeInTheDocument();
    expect(screen.getByRole("list").querySelector("b")).toBeNull();
  });

  it("case 3: each select offers Not recorded then every disposition, and each box caps the answer", () => {
    render(<Harness />);

    const options = within(screen.getByLabelText("Disposition for A4.01"))
      .getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual([
      "Not recorded",
      ...INTERVIEW_ANSWER_DISPOSITIONS.map((disposition) => LIVE_ENTRY_DISPOSITION_LABELS[disposition]),
    ]);
    expect(screen.getByLabelText("Answer to A4.01"))
      .toHaveAttribute("maxlength", String(LIVE_ENTRY_ANSWER_MAX));
  });

  it("case 4: typing into an unrecorded question's box records it as answered", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    await userEvent.type(screen.getByLabelText("Answer to A4.01"), "Yes");

    expect(onChange).toHaveBeenLastCalledWith("A4.01", { disposition: "answered", text: "Yes" });
    expect(screen.getByLabelText("Disposition for A4.01")).toHaveValue("answered");
  });

  it("case 5: choosing declined or not applicable clears and disables the box", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    await userEvent.type(screen.getByLabelText("Answer to A4.01"), "Yes");
    await userEvent.selectOptions(screen.getByLabelText("Disposition for A4.01"), "declined");

    expect(onChange).toHaveBeenLastCalledWith("A4.01", { disposition: "declined", text: "" });
    expect(screen.getByLabelText("Answer to A4.01")).toBeDisabled();
    expect(screen.getByLabelText("Answer to A4.01")).toHaveValue("");

    await userEvent.selectOptions(screen.getByLabelText("Disposition for A4.02"), "not_applicable");

    expect(onChange).toHaveBeenLastCalledWith("A4.02", { disposition: "not_applicable", text: "" });
    expect(screen.getByLabelText("Answer to A4.02")).toBeDisabled();
  });

  it("case 6: going back to Not recorded keeps the typed text", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    await userEvent.type(screen.getByLabelText("Answer to A4.01"), "Yes");
    await userEvent.selectOptions(screen.getByLabelText("Disposition for A4.01"), "");

    expect(onChange).toHaveBeenLastCalledWith("A4.01", { disposition: null, text: "Yes" });
  });

  it("case 7: a disabled fieldset disables every select and answer box", () => {
    render(<Harness disabled />);

    for (const control of [...screen.getAllByRole("combobox"), ...screen.getAllByRole("textbox")]) {
      expect(control).toBeDisabled();
    }
  });

  it("case 8: cases 1-7 send nothing", () => {
    render(<Harness />);

    expect(api.send).not.toHaveBeenCalled();
  });
});
