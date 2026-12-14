// @vitest-environment jsdom
/**
 * EBATT-970 Sprint 5 (SPEC §8.1 cases 39 and 40, plus A12): the Testimonial tab's wiring.
 *
 * The real FeedbackProvider, FeedbackPanel, FeedbackIssueForm, TestimonialPanel and
 * TestimonialForm render; only `next/link`, `fetch` and the trigger are test-owned. Case 41 is
 * the regression command in the plan (§5.6 run 4), not an assertion here: the pre-existing panel
 * and form suites are deliberately not duplicated.
 *
 * Two traps. A stub that answers `/mine` with `{ok:true}` and no `json()` (the features-prefill
 * suite) is why the panel's mine effect must `.catch`; and both panes are in the DOM while the
 * panel is open, so `toBeVisible()` — not presence — is the discriminator between them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import { FeedbackProvider, useFeedback } from "@/components/feedback/FeedbackProvider";
import FeedbackPanel from "@/components/feedback/FeedbackPanel";
import type { MineResult } from "@/components/feedback/TestimonialPanel";
import type { TestimonialFeatureId } from "@/lib/testimonials/types";

const HEADING = "Tell other engineers what eBatt.ai did for you";
const WORDS = "The IEEE 485 sizing walked me through every factor.";
const BUG_TITLE = "What went wrong?";
const SUGGESTION_TITLE = "What would you like to see?";
const BUG_DESCRIPTION = "Steps to reproduce, expected vs actual behavior...";
const SUGGESTION_DESCRIPTION = "Describe your idea...";
const PUBLIC_TICK = /I understand a summary/;
const SUCCESS = "Thank you. Your reference is #4321.";
const DESCRIPTION = "Please add a saved-projects view.";

const PREFILL = { firstName: "Sarah", lastInitial: "K", company: "Meridian Energy" };

function baseMine(overrides: Partial<MineResult> = {}): MineResult {
  return {
    enabled: true,
    eligible: true,
    usedFeatures: ["ieee485"] as TestimonialFeatureId[],
    prefill: PREFILL,
    live: null,
    ...overrides,
  };
}

interface MineAnswer {
  status: number;
  body: unknown;
  notJson?: boolean;
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function makeDeferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const fetchMock = vi.fn<typeof fetch>();
let mineAnswer: MineAnswer;
let mineGets: number;
let feedbackDeferred: Deferred | null;
let postIssued: boolean;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  mineAnswer = { status: 200, body: { success: true, result: baseMine() } };
  mineGets = 0;
  feedbackDeferred = null;
  postIssued = false;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/auth/check")) return new Response(null, { status: 200 });
    if (url.includes("/api/v1/testimonials/mine")) {
      mineGets += 1;
      if (mineAnswer.notJson) return new Response("not json", { status: mineAnswer.status });
      return json(mineAnswer.body, mineAnswer.status);
    }
    if (url.includes("/api/v1/feedback")) {
      postIssued = true;
      if (feedbackDeferred !== null) await feedbackDeferred.promise;
      return json({
        success: true,
        result: { feedbackId: "test", githubIssue: { number: 4321, url: "x" }, screenshotUploaded: false },
      });
    }
    return json({ success: false, error: { message: "not found" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness(): React.ReactElement {
  const { open } = useFeedback();
  return (
    <>
      <button type="button" onClick={() => open()}>open-panel</button>
      <button type="button" onClick={() => open("suggestion", "")}>seed-suggestion</button>
      <FeedbackPanel />
    </>
  );
}

function renderPanel(): void {
  render(
    <FeedbackProvider>
      <Harness />
    </FeedbackProvider>,
  );
}

/** Opens the panel and waits for the two always-present issue tabs. */
async function openPanel(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "open-panel" }));
  await screen.findByRole("button", { name: "Bug Report" });
  await screen.findByRole("button", { name: "Suggestion" });
}

/** Asserts the mine GET of the current render ran, then that the third tab is absent. */
async function expectNoTestimonialTab(getsBefore: number): Promise<void> {
  await waitFor(() => expect(mineGets).toBeGreaterThan(getsBefore));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Testimonial" })).toBeNull());
}

describe("EBATT-970 Sprint 5 — the Testimonial tab", () => {
  it("case 39: the tab appears for enabled: true and only for it", async () => {
    renderPanel();
    await openPanel();

    const tab = await screen.findByRole("button", { name: "Testimonial" });
    expect(tab).toBeVisible();
    expect(mineGets).toBeGreaterThanOrEqual(1);
    fireEvent.click(tab);
    expect(await screen.findByRole("heading", { name: HEADING })).toBeVisible();

    cleanup();
    mineAnswer = { status: 200, body: { success: true, result: { enabled: false } } };
    renderPanel();
    const beforeOff = mineGets;
    await openPanel();
    await expectNoTestimonialTab(beforeOff);

    cleanup();
    mineAnswer = { status: 200, body: { success: true, result: { enabled: "true" } } };
    renderPanel();
    const beforeString = mineGets;
    await openPanel();
    await expectNoTestimonialTab(beforeString);
  });

  it("case 40: off, 401, 404 and a failed parse show two tabs and no error", async () => {
    const cases: ReadonlyArray<MineAnswer> = [
      { status: 200, body: { success: true, result: { enabled: false } } },
      { status: 401, body: { success: false } },
      { status: 404, body: { success: false } },
      { status: 200, body: null, notJson: true },
    ];
    for (const answer of cases) {
      cleanup();
      mineAnswer = answer;
      renderPanel();
      const before = mineGets;
      await openPanel();
      await expectNoTestimonialTab(before);
      expect(screen.queryByRole("alert")).toBeNull();
    }
  });

  it("A12: words and a description survive switching between the panes", async () => {
    renderPanel();
    await openPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Testimonial" }));
    const words = (await screen.findByLabelText("Your words")) as HTMLTextAreaElement;
    fireEvent.change(words, { target: { value: WORDS } });

    fireEvent.click(screen.getByRole("button", { name: "Suggestion" }));
    const description = (await screen.findByPlaceholderText(SUGGESTION_DESCRIPTION)) as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: DESCRIPTION } });

    fireEvent.click(screen.getByRole("button", { name: "Testimonial" }));
    expect(words).toHaveValue(WORDS);
    expect(words).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Suggestion" }));
    expect(description).toHaveValue(DESCRIPTION);
    expect(description).toBeVisible();
  });

  it("A12: a defaultType change while open keeps the tab and does not refetch", async () => {
    renderPanel();
    await openPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Testimonial" }));
    await screen.findByRole("heading", { name: HEADING });
    // The initial mine GET plus TestimonialPanel's own mount refresh.
    await waitFor(() => expect(mineGets).toBeGreaterThanOrEqual(2));
    const gets = mineGets;

    fireEvent.click(screen.getByRole("button", { name: "seed-suggestion" }));
    expect(await screen.findByPlaceholderText(SUGGESTION_TITLE)).toBeVisible();
    expect(screen.getByRole("button", { name: "Testimonial" })).toBeInTheDocument();
    await waitFor(() => expect(mineGets).toBe(gets));
  });

  it("A12: an issue POST that resolves under the Testimonial tab leaves the tab bar visible", async () => {
    feedbackDeferred = makeDeferred();
    renderPanel();
    await openPanel();

    fireEvent.change(await screen.findByPlaceholderText(BUG_TITLE), {
      target: { value: "Broken widget" },
    });
    fireEvent.change(screen.getByPlaceholderText(BUG_DESCRIPTION), {
      target: { value: "It crashes when I click submit." },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: PUBLIC_TICK }));
    const submit = screen.getByRole("button", { name: "Submit Bug Report" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(postIssued).toBe(true));

    fireEvent.click(await screen.findByRole("button", { name: "Testimonial" }));
    await screen.findByRole("heading", { name: HEADING });

    feedbackDeferred.resolve();
    expect(await screen.findByText(SUCCESS)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bug Report" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Testimonial" })).toBeVisible();
  });
});
