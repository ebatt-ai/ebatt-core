// @vitest-environment jsdom
/**
 * EBATT-969 Sprint 2 (SPEC §5 cases 1-8, A6/A12a): the panel's publication tick, the disabled hint,
 * the two publication sentences and the absolute list link.
 *
 * The panel is the real component; only the feedback provider, `next/link` and `fetch` are stubbed.
 * Presence anchors (findByText of the sentence each branch must show) are awaited before any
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
const TICK_NAME = /I understand a summary/;

interface PostResult {
  success: true;
  result: {
    feedbackId: string;
    githubIssue: { number: number; url: string } | null;
    screenshotUploaded: boolean;
    publicRef?: string | null;
    listed?: boolean;
  };
}

interface ErrorResult {
  success: false;
  error: { message: string };
}

type PostAnswer = PostResult | ErrorResult;

const fetchMock = vi.fn<typeof fetch>();
/** One answer per POST /api/v1/feedback, in order. */
let postAnswers: PostAnswer[] = [];
/** Raw JSON bodies of the feedback POSTs, in order. */
let postBodies: Record<string, unknown>[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(): void {
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/auth/check")) return new Response(null, { status: 200 });
    if (url.includes("/api/v1/feedback")) {
      postBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      const next = postAnswers.shift();
      if (!next) throw new Error(`unexpected feedback POST: ${url}`);
      return json(next, next.success ? 200 : 400);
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

function publishedWithNumber(publicRef: string | null, listed: boolean, number: number): PostResult {
  const base = withNumber(number);
  return { ...base, result: { ...base.result, publicRef, listed } };
}

function published(publicRef: string | null, listed: boolean): PostResult {
  return {
    success: true,
    result: {
      feedbackId: "test",
      githubIssue: null,
      screenshotUploaded: false,
      publicRef,
      listed,
    },
  };
}

function fillForm(): void {
  fireEvent.change(screen.getByPlaceholderText(TITLE_PLACEHOLDER), {
    target: { value: "Broken widget" },
  });
  fireEvent.change(screen.getByPlaceholderText(DESCRIPTION_PLACEHOLDER), {
    target: { value: "It crashes when I click submit." },
  });
}

function tick(): void {
  fireEvent.click(screen.getByRole("checkbox", { name: TICK_NAME }));
}

async function fillAndSubmit(): Promise<void> {
  const title = await screen.findByPlaceholderText(TITLE_PLACEHOLDER);
  void title;
  fillForm();
  tick();
  const submit = screen.getByRole("button", { name: SUBMIT_LABEL });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
}

beforeEach(() => {
  postAnswers = [];
  postBodies = [];
  vi.stubGlobal("fetch", fetchMock);
  installFetch();
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-969 — feedback panel publication tick and reference", () => {
  it("case 1: renders the tick and help line, and the submit stays disabled until ticked", async () => {
    render(<FeedbackPanel />);

    await screen.findByPlaceholderText(TITLE_PLACEHOLDER);
    expect(screen.getByRole("checkbox", { name: TICK_NAME })).not.toBeChecked();
    expect(
      screen.getByText(/Leave out personal details. For a security fault/, { exact: false }),
    ).toBeInTheDocument();

    fillForm();
    expect(screen.getByRole("button", { name: SUBMIT_LABEL })).toBeDisabled();
    expect(screen.getByText("Tick the box to send.")).toBeInTheDocument();
  });

  it("case 2: after the tick the button enables, the hint disappears and the body carries true", async () => {
    postAnswers = [published("E-42", true)];
    render(<FeedbackPanel />);

    await screen.findByPlaceholderText(TITLE_PLACEHOLDER);
    fillForm();
    tick();

    const submit = screen.getByRole("button", { name: SUBMIT_LABEL });
    await waitFor(() => expect(submit).toBeEnabled());
    expect(screen.queryByText("Tick the box to send.")).toBeNull();

    fireEvent.click(submit);
    await screen.findByText(/Your reference is E-42/);

    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]).toMatchObject({ publicNoticeAccepted: true });
  });

  it("case 3: a listed reply renders the published sentence and the list link", async () => {
    postAnswers = [published("E-42", true)];
    render(<FeedbackPanel />);

    await fillAndSubmit();

    await screen.findByText(
      "Thank you. Your reference is E-42. It is on the public list now, marked 'Not yet reviewed'.",
    );
    expect(screen.getByRole("link", { name: "See it on the list" })).toBeInTheDocument();
  });

  it("case 3b: the list link is absolute on every host (A6)", async () => {
    postAnswers = [published("E-42", true)];
    render(<FeedbackPanel />);

    await fillAndSubmit();

    const link = await screen.findByRole("link", { name: "See it on the list" });
    expect(link).toHaveAttribute("href", "https://ebatt.ai/features/issues#E-42");
  });

  it("case 4: a held reply renders the held sentence and no link", async () => {
    postAnswers = [published("E-42", false)];
    render(<FeedbackPanel />);

    await fillAndSubmit();

    await screen.findByText(
      "Thank you. Your reference is E-42. It is held for a check before it is listed.",
    );
    expect(screen.queryByRole("link", { name: "See it on the list" })).toBeNull();
  });

  it("case 5: a null ref keeps F01's number and plain fallbacks with no list link", async () => {
    postAnswers = [publishedWithNumber(null, false, 4321), withoutNumber()];
    render(<FeedbackPanel />);

    await fillAndSubmit();
    await screen.findByText("Thank you. Your reference is #4321.");

    fireEvent.click(screen.getByRole("button", { name: "Submit another" }));
    await screen.findByPlaceholderText(TITLE_PLACEHOLDER);
    fillForm();
    tick();
    const submit = screen.getByRole("button", { name: SUBMIT_LABEL });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await screen.findByText("Thank you!");
    expect(screen.getByText("Your bug report has been submitted.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "See it on the list" })).toBeNull();
  });

  it("case 6: 'Submit another' clears the tick and the ref", async () => {
    postAnswers = [published("E-42", true), withoutNumber()];
    render(<FeedbackPanel />);

    await fillAndSubmit();
    await screen.findByText(/Your reference is E-42/);

    fireEvent.click(screen.getByRole("button", { name: "Submit another" }));
    await screen.findByPlaceholderText(TITLE_PLACEHOLDER);
    expect(screen.getByRole("checkbox", { name: TICK_NAME })).not.toBeChecked();
    expect(screen.getByText("Tick the box to send.")).toBeInTheDocument();

    await fillAndSubmit();
    await screen.findByText("Thank you!");
    expect(screen.queryByText(/Your reference is/)).toBeNull();
  });

  it("case 7: no success branch contains a GitHub anchor or the word GitHub", async () => {
    postAnswers = [published("E-42", true)];
    const { container } = render(<FeedbackPanel />);

    await fillAndSubmit();
    await screen.findByText(/Your reference is E-42/);

    expect(container.querySelector('a[href*="github.com"]')).toBeNull();
    expect(container.textContent ?? "").not.toContain("GitHub");
  });

  it("case 8: a 400 with the raw Zod message renders the generic error (A12a)", async () => {
    postAnswers = [
      { success: false, error: { message: "publicNoticeAccepted: Invalid literal value, expected true" } },
    ];
    render(<FeedbackPanel />);

    await fillAndSubmit();

    await screen.findByText("Submission failed");
    expect(screen.queryByText(/publicNoticeAccepted/)).toBeNull();
    expect(screen.getByText("Submission failed")).toBeInTheDocument();
  });
});
