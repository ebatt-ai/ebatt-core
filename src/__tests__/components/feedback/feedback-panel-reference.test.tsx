// @vitest-environment jsdom
/**
 * EBATT-920 Sprint 1 (SPEC §5 cases 1-3): the panel success state renders the issue reference the
 * route already returns and never renders a link to the private GitHub repository.
 *
 * The panel is the real component; only the feedback provider, `next/link` and `fetch` are stubbed.
 * Presence anchors (`findByText` of the sentence each branch must show) are awaited before any
 * absence assertion, so a crashed render cannot pass vacuously.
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

const TITLE_PLACEHOLDER = "What went wrong?";
const DESCRIPTION_PLACEHOLDER = "Steps to reproduce, expected vs actual behavior...";
const SUBMIT_LABEL = "Submit Bug Report";

interface PostResult {
  success: true;
  result: {
    feedbackId: string;
    githubIssue: { number: number; url: string } | null;
    screenshotUploaded: boolean;
  };
}

const fetchMock = vi.fn<typeof fetch>();
/** One answer per POST /api/v1/feedback, in order. */
let postAnswers: PostResult[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(): void {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/auth/check")) return new Response(null, { status: 200 });
    if (url.includes("/api/v1/feedback")) {
      const next = postAnswers.shift();
      if (!next) throw new Error(`unexpected feedback POST: ${url}`);
      return json(next);
    }
    return json({ success: false, error: { message: "not found" } }, 404);
  });
}

function withNumber(number: number): PostResult {
  return {
    success: true,
    result: {
      feedbackId: "test",
      githubIssue: { number, url: `https://github.com/ebatt-ai/ebatt/issues/${number}` },
      screenshotUploaded: false,
    },
  };
}

function withoutNumber(): PostResult {
  return {
    success: true,
    result: { feedbackId: "test", githubIssue: null, screenshotUploaded: false },
  };
}

async function fillAndSubmit(): Promise<void> {
  const title = await screen.findByPlaceholderText(TITLE_PLACEHOLDER);
  fireEvent.change(title, { target: { value: "Broken widget" } });
  fireEvent.change(screen.getByPlaceholderText(DESCRIPTION_PLACEHOLDER), {
    target: { value: "It crashes when I click submit." },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: /I understand a summary/ }));
  const submit = screen.getByRole("button", { name: SUBMIT_LABEL });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
}

beforeEach(() => {
  postAnswers = [];
  vi.stubGlobal("fetch", fetchMock);
  installFetch();
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-920 — feedback panel reference line", () => {
  it("case 1: renders 'Your reference is #<number>.' and no GitHub link", async () => {
    postAnswers = [withNumber(4321)];
    const { container } = render(<FeedbackPanel />);

    await fillAndSubmit();

    await screen.findByText("Thank you. Your reference is #4321.");
    expect(container.querySelector('a[href*="github.com"]')).toBeNull();
    const text = container.textContent ?? "";
    expect(text).not.toContain("GitHub");
    expect(text).not.toContain("View on GitHub");
  });

  it("case 2: a null githubIssue renders the existing submission sentence and no reference", async () => {
    postAnswers = [withoutNumber()];
    const { container } = render(<FeedbackPanel />);

    await fillAndSubmit();

    await screen.findByText("Thank you!");
    expect(screen.getByText("Your bug report has been submitted.")).toBeInTheDocument();
    const text = container.textContent ?? "";
    expect(text).not.toContain("Your reference is");
    expect(container.querySelector('a[href*="github.com"]')).toBeNull();
    expect(text).not.toContain("GitHub");
  });

  it("case 3: 'Submit another' clears the number so a later null response renders no reference", async () => {
    postAnswers = [withNumber(4321), withoutNumber()];
    const { container } = render(<FeedbackPanel />);

    await fillAndSubmit();
    await screen.findByText("Thank you. Your reference is #4321.");

    fireEvent.click(screen.getByRole("button", { name: "Submit another" }));
    const title = await screen.findByPlaceholderText(TITLE_PLACEHOLDER);
    expect(title).toHaveValue("");

    await fillAndSubmit();
    await screen.findByText("Thank you!");
    const text = container.textContent ?? "";
    expect(text).not.toContain("Your reference is");
    expect(text).not.toContain("GitHub");
  });
});
