// @vitest-environment jsdom
/**
 * EBATT-984: the quote page shows the sent request while its documents are still filing (#2428).
 *
 * The submit 200 makes `QuoteSubmitSection` call `onSent` before the first filing step, so the page
 * replaces the draft with the submit response's quote, stores the submit routing and re-reads the
 * stored recipients (EBATT-785) while the section stays mounted for the filing status, the failure
 * sentence and Retry. `onSubmitted` still closes the section.
 *
 * Module mocks and the URL-routed `fetch` stub are copied from `quote-detail-sent-to.test.tsx`;
 * `fileRfqDocument` is mocked through the component's dynamic-import path so the filer can be held
 * open. The whole `QuoteDetailClient` renders, so the card and the section are asserted together.
 *
 * LIMIT: jsdom only. The rendered page on a Workers preview is the held-filing case in
 * `e2e/ebatt-785-rfq-sent-to.runtime.spec.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { RANK_HINT } from "@/lib/quotes/match-summary";
import { NO_RECIPIENTS } from "@/components/quotes/QuoteMatchPreview";

const RFQ = "rfq-984";
const TITLE = "EBATT-984 test RFQ";
const PROJECT = "11111111-2222-4333-8444-555555555555";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: RFQ }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => `/quotes/${RFQ}`,
}));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u1", email: "b@example.test" },
  }),
}));

vi.mock("@/components/quotes/QuoteResponseList", () => ({
  default: () => <div data-testid="response-list-stub" />,
}));

const h = vi.hoisted(() => ({ rfqFiler: vi.fn() }));
vi.mock("@/components/quotes/fileRfqDocument", () => ({ fileRfqDocument: h.rfqFiler }));

import QuoteDetailClient from "@/components/quotes/QuoteDetailClient";

const GET_URL = `/api/v1/quotes/${RFQ}`;
const STORED = [
  { kind: "manufacturer", id: "11", name: "Stored Vendor A" },
  { kind: "manufacturer", id: "12", name: "Stored Vendor B" },
];
const PLATFORM = { mode: "platform", inviteeOrgId: null, reason: null, siteOwnerName: null, publisherName: null };
const UNRANKED = {
  matches: [
    { manufacturerId: 1, manufacturerName: "Match List Co", relevanceScore: null, matchReasons: [], concerns: [] },
  ],
  totalCandidates: 1,
  filtersSummary: `Matched on vendor type only. ${RANK_HINT}`,
};
const FILING_TEXT = "Request sent. Filing the project documents…";
const SUBMIT_LABEL = "Send to Manufacturers";

function makeQuote(status: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RFQ,
    title: TITLE,
    status,
    sourceType: "manual",
    sourceDataJson: null,
    chemistry: null,
    systemVoltage: null,
    minCapacityAh: null,
    quantity: 1,
    deliveryRegion: null,
    urgency: "standard",
    requirementsText: null,
    sentAt: status === "draft" ? null : 1_700_000_100,
    expiresAt: null,
    responseCount: 0,
    acceptedResponseId: null,
    acceptedAt: null,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_000,
    projectId: PROJECT,
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function detail(status: string, recipients: unknown[], overrides: Record<string, unknown> = {}): Response {
  return json({
    success: true,
    result: { quote: makeQuote(status, overrides), responses: [], workflowId: null, recipients },
  });
}

const fetchMock = vi.fn<typeof fetch>();
/** One entry per GET of the quote, in order; the last entry answers any further GET. */
let getAnswers: Array<() => Promise<Response>> = [];

function installFetch(): void {
  let gets = 0;
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === GET_URL) {
      const answer = getAnswers[Math.min(gets, getAnswers.length - 1)];
      gets += 1;
      return answer();
    }
    if (url === `${GET_URL}/letter/status`) {
      return json({ success: false, error: { message: "Not found" } }, 404);
    }
    if (url === `${GET_URL}/match`) return json({ success: true, result: { ...UNRANKED, routing: PLATFORM } });
    if (url === `${GET_URL}/submit`) {
      return json({
        success: true,
        result: { quote: makeQuote("submitted"), matchResults: UNRANKED, routing: PLATFORM },
      });
    }
    if (url === `${GET_URL}/schedules`) return json({ success: true, result: { schedules: [] } });
    // BuyerChargePanel and every other optional read: 404 with a JSON body is what they tolerate.
    return json({ success: false, error: { message: "not found" } }, 404);
  });
}

function requestedUrls(): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

function countOf(url: string): number {
  return requestedUrls().filter((u) => u === url).length;
}

function pageText(): string {
  return document.body.textContent ?? "";
}

/** A promise held open until `release` is called. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function send(): Promise<void> {
  await screen.findByText(RANK_HINT, { exact: false });
  fireEvent.click(await screen.findByRole("button", { name: SUBMIT_LABEL }));
}

beforeEach(() => {
  h.rfqFiler.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  installFetch();
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-984 — the card shows the sent request while documents file", () => {
  it("1: should show 'Sent to' with the stored recipients while the filing is held, then close on filed", async () => {
    const held = deferred<unknown>();
    h.rfqFiler.mockReturnValue(held.promise);
    getAnswers = [async () => detail("draft", []), async () => detail("submitted", STORED)];
    render(<QuoteDetailClient />);

    await send();

    expect(await screen.findByText(FILING_TEXT)).toBeInTheDocument();
    const list = await screen.findByTestId("rfq-sent-to");
    expect(list).toHaveTextContent("Stored Vendor A");
    expect(list).toHaveTextContent("Stored Vendor B");
    expect(list).not.toHaveTextContent("Match List Co");
    expect(screen.queryByText("Manufacturer Match Preview")).toBeNull();
    expect(pageText()).not.toContain(RANK_HINT);
    expect(pageText()).not.toMatch(/\d+% match/);
    expect(pageText()).not.toContain(NO_RECIPIENTS);
    expect(screen.queryByRole("button", { name: SUBMIT_LABEL })).toBeNull();
    expect(countOf(`${GET_URL}/submit`)).toBe(1);
    expect(h.rfqFiler).toHaveBeenCalledTimes(1);

    held.resolve({ kind: "filed", docRegisterId: "dr_1" });

    await waitFor(() => expect(screen.queryByText(FILING_TEXT)).toBeNull());
    const after = screen.getByTestId("rfq-sent-to");
    expect(after).toHaveTextContent("Stored Vendor A");
    expect(after).toHaveTextContent("Stored Vendor B");
  });

  it("2: should keep 'Sent to' after a filing failure and close only when Retry succeeds", async () => {
    h.rfqFiler.mockResolvedValueOnce({ kind: "failed", message: "Upload failed (500)" });
    h.rfqFiler.mockResolvedValue({ kind: "filed", docRegisterId: "dr_1" });
    getAnswers = [async () => detail("draft", []), async () => detail("submitted", STORED)];
    render(<QuoteDetailClient />);

    await send();

    expect(
      await screen.findByText(
        "Your request was sent. The request document was not filed: Upload failed (500)",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry filing" })).toBeInTheDocument();
    const list = await screen.findByTestId("rfq-sent-to");
    expect(list).toHaveTextContent("Stored Vendor A");
    expect(list).toHaveTextContent("Stored Vendor B");
    expect(screen.queryByText("Manufacturer Match Preview")).toBeNull();
    expect(pageText()).not.toContain(RANK_HINT);
    expect(pageText()).not.toMatch(/\d+% match/);

    fireEvent.click(screen.getByRole("button", { name: "Retry filing" }));

    await waitFor(() => expect(screen.queryByText(FILING_TEXT)).toBeNull());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry filing" })).toBeNull());
    expect(screen.getByTestId("rfq-sent-to")).toHaveTextContent("Stored Vendor B");
    expect(h.rfqFiler).toHaveBeenCalledTimes(2);
    expect(countOf(`${GET_URL}/submit`)).toBe(1);
  });

  it("3: should keep the page and the filing status when the quiet re-read fails, never the error screen", async () => {
    const held = deferred<unknown>();
    h.rfqFiler.mockReturnValue(held.promise);
    getAnswers = [
      async () => detail("draft", []),
      async () => json({ success: false, error: { message: "boom" } }, 500),
      async () => detail("submitted", STORED),
    ];
    render(<QuoteDetailClient />);

    await send();

    expect(await screen.findByText(FILING_TEXT)).toBeInTheDocument();
    await screen.findByText("Loading recipients...");
    expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
    expect(pageText()).not.toContain("Failed to load quote");
    expect(pageText()).not.toContain(NO_RECIPIENTS);
    expect(pageText()).not.toContain(RANK_HINT);
    expect(pageText()).not.toMatch(/\d+% match/);

    held.resolve({ kind: "failed", message: "Upload failed (500)" });

    expect(
      await screen.findByText(
        "Your request was sent. The request document was not filed: Upload failed (500)",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry filing" })).toBeInTheDocument();
    expect(screen.queryByText("Manufacturer Match Preview")).toBeNull();
    expect(pageText()).not.toContain(RANK_HINT);

    fireEvent.click(screen.getByRole("button", { name: "Continue without filing" }));

    const list = await screen.findByTestId("rfq-sent-to");
    expect(list).toHaveTextContent("Stored Vendor A");
    expect(list).toHaveTextContent("Stored Vendor B");
  });
});
