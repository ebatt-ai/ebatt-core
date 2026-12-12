// @vitest-environment jsdom
/**
 * EBATT-732 Sprint 5 (the spec's "Sprint 4", renumbered by A3), cases 1-2 and S5-a.
 *
 * `ModeChoice` is the respondent's two-button choice between the AI interviewer and the form. The
 * screen renders only when `interviewerOffered(me)` is true; since the 2026-12-01 owner ruling
 * (EBATT-AI-RELEASE) `INTERVIEW_AI_MODE_RELEASED` is true, so the screen is no longer dark in
 * production for an AI-enabled cohort. The copy is PROVISIONAL (A10) and pinned here: A5 requires the one sentence to claim only
 * that answers recorded either way appear on the form — never that both routes record the same
 * answers, and never that anything was saved or submitted.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import ModeChoice from "@/components/interview/ModeChoice";

afterEach(cleanup);

describe("EBATT-732 Sprint 5 — ModeChoice", () => {
  it("case 1: renders the heading, the A5 sentence and both choices, each reporting its mode", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<ModeChoice onChoose={onChoose} />);

    expect(screen.getByRole("heading", { name: "How would you like to answer?" })).toBeInTheDocument();
    expect(screen.getByText("Answers recorded either way appear on the form.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Answer with the AI interviewer" }));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenLastCalledWith("chat");

    await user.click(screen.getByRole("button", { name: "Answer with the form" }));
    expect(onChoose).toHaveBeenCalledTimes(2);
    expect(onChoose).toHaveBeenLastCalledWith("form");
  });

  it("case 2: both choices are at least 44 px tall", () => {
    render(<ModeChoice onChoose={vi.fn()} />);
    for (const name of ["Answer with the AI interviewer", "Answer with the form"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("min-h-[44px]");
    }
  });

  it("S5-a: claims no outcome the screen does not produce", () => {
    const { container } = render(<ModeChoice onChoose={vi.fn()} />);
    const text = container.textContent ?? "";
    for (const word of ["saved", "same answers", "submitted", "sent"]) {
      expect(text.toLowerCase()).not.toContain(word);
    }
  });
});
