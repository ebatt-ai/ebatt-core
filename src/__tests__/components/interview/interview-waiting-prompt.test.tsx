// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 7, SPEC §5 S6 cases 5-7 (plan §85.2): the `/tools` waiting prompt renders only
 * for `welcome=true` and a 200 whose stage is not complete, sends no request without the
 * parameter (or with a null `useSearchParams()` result), and renders nothing for a refusal.
 *
 * `useSearchParams` and `next/link` are mocked so no app-router context is needed, and only
 * `sendInterviewRequest` is replaced inside the real request library, so `INTERVIEW_PAGE_PATH` and
 * `meRequest` stay the shipped ones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const nav = vi.hoisted(() => ({
  params: null as URLSearchParams | null,
}));
const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("next/navigation", () => ({ useSearchParams: () => nav.params }));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});

import InterviewWaitingPrompt from "@/components/interview/InterviewWaitingPrompt";

const ANSWERING = { ok: true as const, status: 200, result: { stage: "answering" as const } };
const COMPLETE = { ok: true as const, status: 200, result: { stage: "complete" as const } };

beforeEach(() => {
  nav.params = null;
  api.sendInterviewRequest.mockReset().mockResolvedValue(ANSWERING);
});

afterEach(cleanup);

describe("EBATT-716 Sprint 7 — InterviewWaitingPrompt", () => {
  it("renders nothing and sends no request without the welcome parameter (case 5)", async () => {
    const noParam = render(<InterviewWaitingPrompt />);
    await act(async () => {});
    expect(noParam.container.firstChild).toBeNull();
    cleanup();

    nav.params = new URLSearchParams("");
    const empty = render(<InterviewWaitingPrompt />);
    await act(async () => {});
    expect(empty.container.firstChild).toBeNull();

    nav.params = new URLSearchParams("welcome=no");
    const other = render(<InterviewWaitingPrompt />);
    await act(async () => {});
    expect(other.container.firstChild).toBeNull();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("links to /interview once for an unfinished interview and nothing when complete (case 6)", async () => {
    nav.params = new URLSearchParams("welcome=true");
    const { container } = render(<InterviewWaitingPrompt />);

    expect(await screen.findByText("You have an interview invitation from eBatt Limited."))
      .toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open your interview" });
    expect(link).toHaveAttribute("href", "/interview");
    expect(link).toHaveClass("ui-button", "bg-rim", "min-h-[44px]");
    expect(container.querySelectorAll("a")).toHaveLength(1);
    const section = container.querySelector("section[data-waiting-prompt]");
    expect(section).not.toBeNull();
    expect(section).toHaveClass("shadow-[0_0_14px_var(--rim-soft)]", "border-l-rim", "bg-surface-raised");
    expect(screen.getByText("You have an interview invitation from eBatt Limited."))
      .toHaveClass("text-ink-bright");
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    cleanup();

    api.sendInterviewRequest.mockResolvedValue(COMPLETE);
    const done = render(<InterviewWaitingPrompt />);
    await act(async () => {});
    expect(done.container.firstChild).toBeNull();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(2);
  });

  it("renders nothing for a 401 and for a 404 invitation_not_found (case 7)", async () => {
    nav.params = new URLSearchParams("welcome=true");
    api.sendInterviewRequest.mockResolvedValue({
      ok: false, status: 401, code: null, message: "Sign in.", details: {},
    });
    const signedOut = render(<InterviewWaitingPrompt />);
    await act(async () => {});
    expect(signedOut.container.firstChild).toBeNull();
    cleanup();

    api.sendInterviewRequest.mockResolvedValue({
      ok: false, status: 404, code: "invitation_not_found", message: "Not invited.", details: {},
    });
    const notInvited = render(<InterviewWaitingPrompt />);
    await act(async () => {});
    expect(notInvited.container.firstChild).toBeNull();
  });
});
