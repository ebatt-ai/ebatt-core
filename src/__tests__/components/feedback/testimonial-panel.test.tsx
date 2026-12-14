// @vitest-environment jsdom
/**
 * EBATT-970 Sprint 4 (SPEC §8.1 cases 28-38): the author's testimonial record panel. The real
 * panel and its real form render; only `next/link`, `fetch` and `window.confirm` are stubbed.
 *
 * Two traps: the mount `refresh()` races the injected record, so every GET /mine is answered from
 * a mutable `mineState` that starts as the initial record and is updated inside the POST handlers;
 * and the highlight layer duplicates the words, so marks are read through
 * data-testid="claim-highlights", never getByText(body).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import { TestimonialPanel, type MineResult } from "@/components/feedback/TestimonialPanel";
import type { TestimonialFeatureId } from "@/lib/testimonials/types";

const NOT_ELIGIBLE =
  "Testimonials come from people who have used the calculators. Run one while signed in, then come back.";
const SENT = "Thank you. We'll read it before anything goes on the site.";
const SUBMITTED = "Waiting for review.";
const APPROVED_NOT_SHOWING = "Approved. It will appear on the home page when the section opens.";
const SHOWING = "On the home page.";
const DECLINED = "Not published. You can send another.";
const ONE_AT_A_TIME = "You have one testimonial at a time. Withdraw it to write another.";
const WITHDRAW = "Withdraw my testimonial";
const SEND_FAILED = "Something went wrong. Your words are still here; please try again.";
const WITHDRAW_FAILED = "We couldn't withdraw it. Please try again.";
const LIMIT = "You've sent three in the last 30 days. Please try again later.";
const CLAIMS_REFUSAL =
  "We can't publish claims about compliance, safety, savings or other companies, because eBatt.ai would have to prove them. Please reword the highlighted part, or send it as a Suggestion instead.";
const CONSENT =
  "eBatt.ai may publish these words, unedited, on its home page with the name above. " +
  "I can withdraw them at any time from this panel.";
const HEADING = "Tell other engineers what eBatt.ai did for you";
const WORDS = "The IEEE 485 sizing walked me through every factor.";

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

function live(
  status: "submitted" | "approved" | "declined",
  showing = false,
  body = "The IEEE 485 sizing walked me through every factor.",
): MineResult {
  return baseMine({
    live: { status, body, byline: "Sarah K.", features: ["ieee485"], showing },
  });
}

interface PostAnswer {
  status: number;
  body?: unknown;
  throw?: boolean;
  unparseable?: boolean;
  afterPostMine?: MineResult;
}

const fetchMock = vi.fn<typeof fetch>();
let mineState: MineResult;
let postAnswers: PostAnswer[];
let postBodies: Record<string, unknown>[];
let mineGets: number;
let withdrawCalls: number;
let withdrawStatus: number;
let mineThrowsOnNextGet: boolean;
let rejectMineAfterWithdraw: boolean;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  mineState = baseMine();
  postAnswers = [];
  postBodies = [];
  mineGets = 0;
  withdrawCalls = 0;
  withdrawStatus = 200;
  mineThrowsOnNextGet = false;
  rejectMineAfterWithdraw = false;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/v1/testimonials/mine/withdraw")) {
      withdrawCalls += 1;
      if (withdrawStatus === 200) {
        if (rejectMineAfterWithdraw) mineThrowsOnNextGet = true;
        else mineState = baseMine();
      }
      return json({ success: withdrawStatus === 200 }, withdrawStatus);
    }
    if (url.includes("/api/v1/testimonials/mine")) {
      mineGets += 1;
      if (mineThrowsOnNextGet) {
        mineThrowsOnNextGet = false;
        throw new Error("mine down");
      }
      return json({ success: true, result: mineState });
    }
    if (url.includes("/api/v1/testimonials")) {
      postBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      const answer = postAnswers.shift();
      if (!answer) throw new Error(`unexpected testimonial POST: ${url}`);
      if (answer.throw) throw new Error("network down");
      if (answer.afterPostMine) mineState = answer.afterPostMine;
      if (answer.unparseable) return new Response("not json", { status: answer.status });
      return json(answer.body ?? { success: true }, answer.status);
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

function renderPanel(initial: MineResult = baseMine()): void {
  mineState = initial;
  render(<TestimonialPanel initial={initial} />);
}

function wordsBox(): HTMLTextAreaElement {
  return screen.getByLabelText("Your words") as HTMLTextAreaElement;
}

function sendButton(): HTMLElement {
  return screen.getByRole("button", { name: "Send for review" });
}

function consentBox(): HTMLElement {
  return screen.getByRole("checkbox", { name: CONSENT });
}

function marks(): HTMLElement[] {
  return Array.from(screen.getByTestId("claim-highlights").querySelectorAll("mark"));
}

function fillAndSend(body = WORDS): void {
  fireEvent.change(wordsBox(), { target: { value: body } });
  fireEvent.click(consentBox());
  fireEvent.click(sendButton());
}

describe("EBATT-970 Sprint 4 — TestimonialPanel", () => {
  it("case 28: not eligible renders the sentence and the real calculators link", async () => {
    renderPanel(baseMine({ eligible: false }));

    await screen.findByText(NOT_ELIGIBLE);
    const link = screen.getByRole("link", { name: "Open the calculators →" });
    expect(link).toHaveAttribute("href", "/tools");
    expect(screen.queryByText(HEADING)).not.toBeInTheDocument();
  });

  it("case 29: a confirmed withdraw returns the author to the form", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPanel(live("submitted"));

    expect(await screen.findByText(SUBMITTED)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: WITHDRAW }));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(HEADING)).toBeInTheDocument();
    expect(withdrawCalls).toBe(1);
    expect(screen.queryByText(SUBMITTED)).not.toBeInTheDocument();
  });

  it("case 30: cancel makes no withdraw request and keeps the submitted row", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPanel(live("submitted"));

    await screen.findByText(SUBMITTED);
    fireEvent.click(screen.getByRole("button", { name: WITHDRAW }));

    expect(withdrawCalls).toBe(0);
    expect(screen.getByText(SUBMITTED)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: WITHDRAW })).toBeInTheDocument();
  });

  it("case 31: approved shows the home-page sentence only when it is showing", async () => {
    renderPanel(live("approved", true));
    expect(await screen.findByText(SHOWING)).toBeInTheDocument();

    cleanup();
    renderPanel(live("approved", false));
    expect(await screen.findByText(APPROVED_NOT_SHOWING)).toBeInTheDocument();
    expect(screen.queryByText(SHOWING)).not.toBeInTheDocument();
  });

  it("case 32: declined offers another testimonial with the form", async () => {
    renderPanel(live("declined"));

    expect(await screen.findByText(DECLINED)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: HEADING })).toBeInTheDocument();
  });

  it("case 33: a 201 keeps the thank-you after the background refresh", async () => {
    postAnswers = [{ status: 201, body: { success: true }, afterPostMine: live("submitted") }];
    renderPanel();

    await screen.findByRole("heading", { name: HEADING });
    fillAndSend();

    expect(await screen.findByText(SENT)).toBeInTheDocument();
    await waitFor(() => expect(mineGets).toBeGreaterThanOrEqual(2));
    expect(screen.getByText(SENT)).toBeInTheDocument();
    expect(screen.queryByText(SUBMITTED)).not.toBeInTheDocument();
  });

  it("case 34: a 422 renders the refusal and the server's names span", async () => {
    postAnswers = [
      {
        status: 422,
        body: {
          success: false,
          error: { details: { matches: [{ class: "names", start: 0, end: 4, text: "Acme" }] } },
        },
      },
    ];
    renderPanel();

    await screen.findByRole("heading", { name: HEADING });
    fillAndSend("Acme cells worked well");

    expect(await screen.findByText(CLAIMS_REFUSAL)).toBeInTheDocument();
    const found = marks();
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveTextContent("Acme");
    expect(found[0]).toHaveClass("bg-pink-500/40", "text-white");
    expect(postBodies[0]).toMatchObject({ body: "Acme cells worked well" });
  });

  it("case 35: a 429 renders the limit sentence and disables Send", async () => {
    postAnswers = [{ status: 429, body: { success: false } }];
    renderPanel();

    await screen.findByRole("heading", { name: HEADING });
    fillAndSend();

    expect(await screen.findByText(LIMIT)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it("case 36: a 409 renders the one-at-a-time sentence and the refreshed row", async () => {
    postAnswers = [{ status: 409, body: { success: false }, afterPostMine: live("submitted") }];
    renderPanel();

    await screen.findByRole("heading", { name: HEADING });
    fillAndSend();

    expect(await screen.findByText(ONE_AT_A_TIME)).toBeInTheDocument();
    expect(await screen.findByText(SUBMITTED)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: WITHDRAW })).toBeInTheDocument();
  });

  it("case 37: a network failure and an unparseable 201 both keep the words", async () => {
    postAnswers = [{ status: 0, throw: true }];
    renderPanel();
    await screen.findByRole("heading", { name: HEADING });
    fillAndSend();
    expect(await screen.findByText(SEND_FAILED)).toBeInTheDocument();
    expect(wordsBox()).toHaveValue(WORDS);

    cleanup();
    postAnswers = [{ status: 201, unparseable: true }];
    renderPanel();
    await screen.findByRole("heading", { name: HEADING });
    fillAndSend();
    expect(await screen.findByText(SEND_FAILED)).toBeInTheDocument();
    expect(wordsBox()).toHaveValue(WORDS);
  });

  it("case 38: a failed withdraw keeps the submitted row and its button", async () => {
    withdrawStatus = 500;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPanel(live("submitted"));

    await screen.findByText(SUBMITTED);
    fireEvent.click(screen.getByRole("button", { name: WITHDRAW }));

    expect(await screen.findByText(WITHDRAW_FAILED)).toBeInTheDocument();
    expect(withdrawCalls).toBe(1);
    expect(screen.getByText(SUBMITTED)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: WITHDRAW })).toBeInTheDocument();
  });

  it("A11: a successful withdraw clears the live row even when the refresh fails", async () => {
    rejectMineAfterWithdraw = true;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPanel(live("submitted"));

    await screen.findByText(SUBMITTED);
    fireEvent.click(screen.getByRole("button", { name: WITHDRAW }));

    expect(await screen.findByRole("heading", { name: HEADING })).toBeInTheDocument();
    expect(withdrawCalls).toBe(1);
    expect(screen.queryByText(SUBMITTED)).not.toBeInTheDocument();
    expect(screen.queryByText(SHOWING)).not.toBeInTheDocument();
  });

  it("A11: a 403 submit shows the not-eligible view and no form", async () => {
    postAnswers = [
      { status: 403, body: { success: false }, afterPostMine: baseMine({ eligible: false }) },
    ];
    renderPanel();

    await screen.findByRole("heading", { name: HEADING });
    fillAndSend();

    expect(await screen.findByText(NOT_ELIGIBLE)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open the calculators →" });
    expect(link).toHaveAttribute("href", "/tools");
    expect(screen.queryByRole("heading", { name: HEADING })).not.toBeInTheDocument();
  });
});
