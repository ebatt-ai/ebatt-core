// @vitest-environment jsdom
/**
 * EBATT-720 Sprint 3, SPEC §5 cases 1-6 and amendment A3: the `WithdrawPanel` control.
 *
 * The panel names the consent notice's "Withdraw my answers" (content/consent-texts.ts:35), states
 * what is deleted and what is kept BEFORE sending anything, and hands the server's 200 result to its
 * parent — it never renders a count itself and never says anything was deleted (Claim ↔ Effect, A2).
 *
 * Only `sendInterviewRequest` is replaced inside the real request library, so `withdrawRequest`
 * stays the shipped builder and case 4 pins the exact request byte for byte (precedent:
 * interview-waiting-prompt.test.tsx:26-30).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import React from "react";

const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});

import WithdrawPanel from "@/components/interview/WithdrawPanel";
import { withdrawRequest } from "@/lib/interviews/interview-api";

/** The server's 200 result; the client case keeps its own copy of the same shape. */
const RESULT = {
  withdrawnAt: "2026-11-16T09:30:00Z",
  deleted: {
    answers: 3, messages: 2, reviews: 1, verdicts: 1, artefactRows: 0, responses: 1, consents: 2,
  },
  artefactsPendingDeletion: 0,
  invitationWithdrawn: true,
};

const DELETED = [
  "Your answers, submitted or not",
  "Your consent record and the details you gave about your firm",
  "Any conversation with the AI interviewer",
  "eBatt's notes and judgements about your answers",
  "Any file you uploaded",
];
const KEPT = [
  "A record that you withdrew. It holds no name, email, firm or answer, but it stays linked to our invitation below.",
  "Our invitation: the address, name and firm it was sent to, so that we do not invite you again. Write to hello@ebatt.ai to have these removed as well.",
  "Your ebatt.ai account, and the contact record made when you created it: withdrawing does not close or remove them.",
  "The copy of your answers we emailed you: we cannot recall an email once it has been sent.",
];

beforeEach(() => {
  api.sendInterviewRequest.mockReset().mockResolvedValue({ ok: true, status: 200, result: RESULT });
});

afterEach(cleanup);

describe("EBATT-720 Sprint 3 — WithdrawPanel", () => {
  it("case 1: collapsed it is a heading and one button that sends nothing", () => {
    render(<WithdrawPanel onWithdrawn={vi.fn()} />);
    expect(
      screen.getByRole("heading", { name: "Withdraw from this interview" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw my answers" }))
      .toHaveClass("min-h-[44px]");
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("heading", { name: "We delete" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "We keep" })).toBeNull();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("case 2: expanded it lists exactly what is deleted and what is kept, and still sends nothing", async () => {
    const user = userEvent.setup();
    render(<WithdrawPanel onWithdrawn={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Withdraw my answers" }));
    expect(screen.getByRole("heading", { name: "We delete" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "We keep" })).toBeInTheDocument();
    for (const line of DELETED) expect(screen.getByText(line)).toBeInTheDocument();
    for (const line of KEPT) expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm withdrawal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep my answers" })).toBeInTheDocument();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("case 3: 'Keep my answers' collapses the panel and sends nothing", async () => {
    const user = userEvent.setup();
    render(<WithdrawPanel onWithdrawn={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Withdraw my answers" }));
    await user.click(screen.getByRole("button", { name: "Keep my answers" }));
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "We delete" })).toBeNull();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("case 4: 'Confirm withdrawal' sends withdrawRequest() once and hands the result to the parent", async () => {
    const user = userEvent.setup();
    const onWithdrawn = vi.fn();
    render(<WithdrawPanel onWithdrawn={onWithdrawn} />);
    await user.click(screen.getByRole("button", { name: "Withdraw my answers" }));
    await user.click(screen.getByRole("button", { name: "Confirm withdrawal" }));
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    expect(api.sendInterviewRequest).toHaveBeenCalledWith(withdrawRequest());
    expect(onWithdrawn).toHaveBeenCalledTimes(1);
    expect(onWithdrawn).toHaveBeenCalledWith(RESULT);
  });

  it("case 5: a refusal shows the server's message in an alert and keeps both buttons live", async () => {
    const user = userEvent.setup();
    const onWithdrawn = vi.fn();
    api.sendInterviewRequest.mockResolvedValue({
      ok: false,
      status: 404,
      code: "invitation_not_found",
      message: "No interview invitation for this address",
      details: {},
    });
    render(<WithdrawPanel onWithdrawn={onWithdrawn} />);
    await user.click(screen.getByRole("button", { name: "Withdraw my answers" }));
    await user.click(screen.getByRole("button", { name: "Confirm withdrawal" }));
    expect(onWithdrawn).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No interview invitation for this address",
    );
    expect(screen.getByRole("button", { name: "Confirm withdrawal" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Keep my answers" })).toBeEnabled();
  });

  it("case 6: while a request is pending both buttons are disabled and a second click sends nothing more (A3)", async () => {
    const user = userEvent.setup();
    let release: (value: unknown) => void = () => {};
    api.sendInterviewRequest.mockImplementation(
      () => new Promise((resolve) => { release = resolve; }),
    );
    render(<WithdrawPanel onWithdrawn={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Withdraw my answers" }));
    const confirm = screen.getByRole("button", { name: "Confirm withdrawal" });
    await user.click(confirm);
    expect(screen.getByRole("button", { name: "Confirm withdrawal" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Keep my answers" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Confirm withdrawal" }));
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    release({ ok: false, status: 500, code: null, message: "boom", details: {} });
    await screen.findByRole("alert");
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveClass("min-h-[44px]");
    }
  });

  it("case 14: the files line is listed under 'We delete' and never under 'We keep' (EBATT-727 A3)", async () => {
    const user = userEvent.setup();
    render(<WithdrawPanel onWithdrawn={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Withdraw my answers" }));
    const deletedList = screen.getByRole("heading", { name: "We delete" }).nextElementSibling;
    expect(deletedList?.tagName).toBe("UL");
    expect(deletedList?.textContent).toContain("Any file you uploaded");
    const keptList = screen.getByRole("heading", { name: "We keep" }).nextElementSibling;
    expect(keptList?.textContent).not.toContain("Any file you uploaded");
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });
});
