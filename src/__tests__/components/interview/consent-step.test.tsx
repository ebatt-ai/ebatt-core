// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 4, SPEC §5 S4 cases 1-4 (plan §45.1): the consent step's notice, draft banner,
 * offered modes and Continue behaviour.
 *
 * Every expected notice string comes from `activeConsentText()`, the module the component renders,
 * so a notice edit fails here rather than reaching a respondent; the pinned banner and renewal
 * copy are the amendment A7 / provisional lines and are asserted literally.
 *
 * Amendment A9: the mode checkbox rows carry `min-h-11` (`choiceClassName`) and the Continue button
 * carries `min-h-[44px]` (`buttonClassName`, the same 44 px), and each checkbox is found by its
 * label text (the label wraps its input). The notice body itself contains the words
 * "form" and "upload", so no case queries controls by a loose word regex.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import {
  INTERVIEW_CONSENT_TEXTS, activeConsentText,
} from "@/lib/interviews/content/consent-texts";

import ConsentStep from "@/components/interview/ConsentStep";

const DRAFT_BANNER = "Draft notice: this wording has not been through legal review.";
const RENEWAL_NOTE =
  "This notice has changed since you accepted it. Read it again before you continue.";

/** The step's props with the draft consent@1 notice and its own defaults. */
function consentProps(over: Partial<ComponentProps<typeof ConsentStep>> = {}):
ComponentProps<typeof ConsentStep> {
  return {
    text: activeConsentText(),
    modesOnOffer: ["form"],
    renewal: false,
    onAccept: vi.fn(),
    ...over,
  };
}

afterEach(cleanup);

describe("EBATT-716 Sprint 4 — ConsentStep notice", () => {
  it("renders every heading and body of the active consent@4 notice", () => {
    const notice = activeConsentText();
    expect(notice.version).toBe("consent@4");
    expect(notice.sections).toHaveLength(8);
    render(<ConsentStep {...consentProps()} />);
    for (const section of notice.sections) {
      expect(screen.getByText(section.heading)).toBeInTheDocument();
      expect(screen.getByText(section.body)).toBeInTheDocument();
    }
    expect(screen.getByText(/eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand/))
      .toBeInTheDocument();
    expect(screen.getByText(/no more than 36 months after the round closes/)).toBeInTheDocument();
    expect(screen.getByText(/We may later analyse the answers you give with AI/)).toBeInTheDocument();
    expect(screen.getByText(
      /The questions and the interviewer's other words are written in advance/,
    )).toBeInTheDocument();
    expect(screen.queryByText(/the role and sectors you chose, go to Anthropic/)).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).parentElement).toHaveClass("bg-surface-raised");
  });

  it("shows the A7 draft banner only for a draft notice, never for the approved active one", () => {
    render(<ConsentStep {...consentProps()} />);
    expect(screen.queryByText(DRAFT_BANNER)).toBeNull();
    cleanup();

    render(<ConsentStep {...consentProps({ text: INTERVIEW_CONSENT_TEXTS["consent@1"] })} />);
    expect(screen.getByText(DRAFT_BANNER)).toBeInTheDocument();
  });
});

describe("EBATT-716 Sprint 4 — ConsentStep modes", () => {
  it("offers exactly the modes GET /me reports, the form checked and disabled", () => {
    render(<ConsentStep {...consentProps()} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    const form = screen.getByLabelText("Answer in writing");
    expect(form).toBeChecked();
    expect(form).toBeDisabled();
    expect(form.closest("label")).toHaveClass("min-h-11");
  });

  it("adds an unchecked, enabled box for each further offered mode", () => {
    render(<ConsentStep {...consentProps({ modesOnOffer: ["form", "upload"] })} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    const upload = screen.getByLabelText("Upload files");
    expect(upload).not.toBeChecked();
    expect(upload).toBeEnabled();
    expect(upload.closest("label")).toHaveClass("min-h-11");
  });

  it("Continue calls onAccept with the offered modes in offer order", async () => {
    const user = userEvent.setup();
    const props = consentProps({ modesOnOffer: ["form", "ai", "upload"] });
    render(<ConsentStep {...props} />);
    const button = screen.getByRole("button", { name: "Continue" });
    expect(button).toHaveClass("min-h-[44px]");
    await user.click(button);
    expect(props.onAccept).toHaveBeenCalledTimes(1);
    expect(props.onAccept).toHaveBeenCalledWith(["form"]);

    cleanup();
    const second = consentProps({ modesOnOffer: ["form", "upload"] });
    render(<ConsentStep {...second} />);
    await user.click(screen.getByLabelText("Upload files"));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(second.onAccept).toHaveBeenCalledWith(["form", "upload"]);
  });

  it("renders the renewal line only when the notice changed since it was accepted", () => {
    render(<ConsentStep {...consentProps()} />);
    expect(screen.queryByText(RENEWAL_NOTE)).toBeNull();
    cleanup();
    render(<ConsentStep {...consentProps({ renewal: true })} />);
    expect(screen.getByText(RENEWAL_NOTE)).toBeInTheDocument();
  });
});

describe("EBATT-732 Sprint 5 — case 10: the AI mode box", () => {
  it("renders the AI box unticked and sends only a ticked AI mode with the form", async () => {
    const user = userEvent.setup();
    const props = consentProps({ modesOnOffer: ["form", "upload", "ai"] });
    render(<ConsentStep {...props} />);
    const ai = screen.getByLabelText("Answer with the AI interviewer");
    expect(ai).not.toBeChecked();
    expect(ai).toBeEnabled();
    await user.click(ai);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(props.onAccept).toHaveBeenCalledTimes(1);
    expect(props.onAccept).toHaveBeenCalledWith(["form", "ai"]);
  });
});
