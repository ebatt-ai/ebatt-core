// @vitest-environment jsdom
/**
 * EBATT-970 Sprint 1 (SPEC §8.1 cases 1-5): the FeedbackPanel extraction. The panel frame renders
 * the issue tab bar and mounts the extracted form; the labels and `detectCategory` moved to
 * `feedback-issue-meta.ts` byte-for-byte.
 *
 * The real panel, form, success view, prompt and meta module render; only the feedback provider,
 * `next/link` and `fetch` are stubbed. The four existing panel/prefill files are the regression
 * fence (§7) and are deliberately not duplicated here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/components/feedback/FeedbackProvider", () => ({
  useFeedback: () => ({
    isOpen: true,
    defaultType: "bug",
    defaultTitle: "",
    open: () => {},
    close: () => {},
  }),
}));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import FeedbackPanel from "@/components/feedback/FeedbackPanel";
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  detectCategory,
} from "@/components/feedback/feedback-issue-meta";

const BUG_TITLE = "What went wrong?";
const SUGGESTION_TITLE = "What would you like to see?";
const BUG_DESCRIPTION = "Steps to reproduce, expected vs actual behavior...";
const SUGGESTION_DESCRIPTION = "Describe your idea...";
const TICK_NAME = /I understand a summary/;

const fetchMock = vi.fn<typeof fetch>();
let authOk = true;
let postAnswer: unknown = {
  success: true,
  result: { feedbackId: "test", githubIssue: { number: 4321, url: "x" }, screenshotUploaded: false },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(): void {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/auth/check")) {
      return new Response(null, { status: authOk ? 200 : 401 });
    }
    if (url.includes("/api/v1/feedback")) return json(postAnswer);
    return json({ success: false, error: { message: "not found" } }, 404);
  });
}

beforeEach(() => {
  authOk = true;
  postAnswer = {
    success: true,
    result: { feedbackId: "test", githubIssue: { number: 4321, url: "x" }, screenshotUploaded: false },
  };
  vi.stubGlobal("fetch", fetchMock);
  installFetch();
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-970 Sprint 1 — FeedbackPanel extraction", () => {
  it("case 1: renders the two issue tabs and the bug title placeholder", async () => {
    render(<FeedbackPanel />);

    expect(await screen.findByPlaceholderText(BUG_TITLE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bug Report" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suggestion" })).toBeInTheDocument();
  });

  it("case 2: switching tabs changes the placeholders and keeps the typed text", async () => {
    render(<FeedbackPanel />);
    await screen.findByPlaceholderText(BUG_TITLE);

    fireEvent.click(screen.getByRole("button", { name: "Suggestion" }));
    const suggestionTitle = await screen.findByPlaceholderText(SUGGESTION_TITLE);
    fireEvent.change(suggestionTitle, { target: { value: "Keep this title" } });
    fireEvent.change(screen.getByPlaceholderText(SUGGESTION_DESCRIPTION), {
      target: { value: "Keep this description" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Bug Report" }));
    const bugTitle = await screen.findByPlaceholderText(BUG_TITLE);
    expect(bugTitle).toHaveValue("Keep this title");
    expect(screen.getByPlaceholderText(BUG_DESCRIPTION)).toHaveValue("Keep this description");

    fireEvent.click(screen.getByRole("button", { name: "Suggestion" }));
    const back = await screen.findByPlaceholderText(SUGGESTION_TITLE);
    expect(back).toHaveValue("Keep this title");
    expect(screen.getByPlaceholderText(SUGGESTION_DESCRIPTION)).toHaveValue("Keep this description");
  });

  it("case 3: a failed auth check renders the sign-in prompt and no tabs", async () => {
    authOk = false;
    render(<FeedbackPanel />);

    await screen.findByText("Sign in to submit feedback");
    expect(screen.getByRole("link", { name: "Create Free Account" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bug Report" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Suggestion" })).toBeNull();
  });

  it("case 4: a successful submit hides the tabs and 'Submit another' restores them", async () => {
    render(<FeedbackPanel />);

    const title = await screen.findByPlaceholderText(BUG_TITLE);
    fireEvent.change(title, { target: { value: "Broken widget" } });
    fireEvent.change(screen.getByPlaceholderText(BUG_DESCRIPTION), {
      target: { value: "It crashes when I click submit." },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: TICK_NAME }));
    const submit = screen.getByRole("button", { name: "Submit Bug Report" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await screen.findByText("Thank you. Your reference is #4321.");
    expect(screen.queryByRole("button", { name: "Bug Report" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Submit another" }));
    expect(await screen.findByRole("button", { name: "Bug Report" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(BUG_TITLE)).toHaveValue("");
  });

  it("case 5: detectCategory and both label maps are unchanged", () => {
    expect(detectCategory("https://ebatt.ai/ieee485")).toBe("calculator");
    expect(detectCategory("https://ebatt.ai/batteries/x")).toBe("battery-data");
    expect(detectCategory("https://ebatt.ai/checkout")).toBe("payments");
    expect(detectCategory("https://ebatt.ai/unknown-page")).toBe("other");

    expect(CATEGORY_LABELS).toEqual({
      calculator: "Calculator",
      "battery-data": "Battery Data",
      "ai-assistant": "AI Assistant",
      "room-layout": "Room Layout",
      "battery-search": "Battery Search",
      authentication: "Authentication",
      payments: "Payments",
      "pdf-reports": "PDF Reports",
      other: "Other",
    });
    expect(PRIORITY_LABELS).toEqual({
      low: "Low",
      medium: "Medium",
      high: "High",
      critical: "Critical",
    });
  });
});
