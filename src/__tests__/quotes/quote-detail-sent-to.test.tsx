// @vitest-environment jsdom
/**
 * EBATT-785: the quote page lists a non-draft RFQ's stored recipients, both on a reload and once the
 * page learns of the submit (`onSubmitted`), by a quiet re-read of GET /api/v1/quotes/{id}. The
 * submit response's in-memory matches are never shown as the recipients.
 *
 * Module mocks copied from `quote-detail-workflow-bar.test.tsx`; `fetch` is a URL-routed stub so
 * every request the page makes is recorded. `QuoteResponseList` is mocked (it is not the unit under
 * test) so case 4 can call the page's `onAccepted` the way `QuoteAcceptanceActions` does, with the
 * click event as its argument (amendment 3).
 *
 * The stored recipient names differ from the match-list names, so a list built from the submit
 * response cannot pass the "Sent to" assertions.
 *
 * LIMIT: jsdom only. The rendered page on a Workers preview is B-785
 * (`e2e/ebatt-785-rfq-sent-to.runtime.spec.ts`); the filing path (a quote with a project) is not
 * covered here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { RANK_HINT } from "@/lib/quotes/match-summary";

const RFQ = "rfq-785";
const TITLE = "EBATT-785 test RFQ";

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

let capturedOnAccepted: ((...args: unknown[]) => void) | undefined;
vi.mock("@/components/quotes/QuoteResponseList", () => ({
  default: (props: { onAccepted?: (...args: unknown[]) => void }) => {
    capturedOnAccepted = props.onAccepted;
    return <div data-testid="response-list-stub" />;
  },
}));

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

function makeQuote(status: string): Record<string, unknown> {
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
    sentAt: null,
    expiresAt: null,
    responseCount: 0,
    acceptedResponseId: null,
    acceptedAt: null,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_000,
    projectId: null,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function detail(status: string, recipients: unknown[]): Response {
  return json({ success: true, result: { quote: makeQuote(status), responses: [], workflowId: null, recipients } });
}

const fetchMock = vi.fn<typeof fetch>();
/** One entry per GET of the quote, in order; the last entry answers any further GET. */
let getAnswers: Array<() => Promise<Response>> = [];
/** The letter-status GET answer; absent/404 keeps the waiting copy dark. */
let statusAnswer: { status: number; body: unknown } = {
  status: 404,
  body: { success: false, error: { message: "Not found" } },
};

const letterStatus = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  letterId: "letter-1",
  authorisedAt: "2026-11-08 00:00:00",
  vendorAgreedAt: null,
  vendorEmail: "pending",
  vendorEmailAttempts: 0,
  reminderSentAt: null,
  lapsed: false,
  agreedByName: null,
  agreedByTitle: null,
  ...overrides,
});

function installFetch(): void {
  let gets = 0;
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === GET_URL) {
      const answer = getAnswers[Math.min(gets, getAnswers.length - 1)];
      gets += 1;
      return answer();
    }
    if (url === `${GET_URL}/letter/status`) return json(statusAnswer.body, statusAnswer.status);
    if (url === `${GET_URL}/match`) return json({ success: true, result: { ...UNRANKED, routing: PLATFORM } });
    if (url === `${GET_URL}/submit`) {
      return json({ success: true, result: { quote: makeQuote("submitted"), matchResults: UNRANKED, routing: PLATFORM } });
    }
    if (url === `${GET_URL}/schedules`) return json({ success: true, result: { schedules: [] } });
    return json({ success: false, error: { message: "not found" } }, 404);
  });
}

/** A GET answer held open until `release` is called. */
function deferredDetail(status: string, recipients: unknown[]): { answer: () => Promise<Response>; release: () => void } {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { answer: async () => gate.then(() => detail(status, recipients)), release };
}

function requestedUrls(): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

function getCount(): number {
  return requestedUrls().filter((u) => u === GET_URL).length;
}

function statusCount(): number {
  return requestedUrls().filter((u) => u === `${GET_URL}/letter/status`).length;
}

function pageText(): string {
  return document.body.textContent ?? "";
}

beforeEach(() => {
  capturedOnAccepted = undefined;
  statusAnswer = { status: 404, body: { success: false, error: { message: "Not found" } } };
  vi.stubGlobal("fetch", fetchMock);
  installFetch();
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-785 — quote page lists the stored recipients", () => {
  it("1: should list both stored names under 'Sent to' on a reload of a sent RFQ and make no /match request", async () => {
    getAnswers = [async () => detail("sent", STORED)];
    render(<QuoteDetailClient />);

    const list = await screen.findByTestId("rfq-sent-to");
    expect(list).toHaveTextContent("Stored Vendor A");
    expect(list).toHaveTextContent("Stored Vendor B");
    expect(screen.getByText("Request Routing")).toBeInTheDocument();
    expect(pageText()).not.toContain("Match data not available.");
    expect(requestedUrls()).not.toContain(`${GET_URL}/match`);
    expect(requestedUrls()).not.toContain(`${GET_URL}/letter/status`);
    expect(getCount()).toBe(1);
  });

  it("2: should re-read the GET once after onSubmitted and list the stored recipients, never RANK_HINT", async () => {
    getAnswers = [async () => detail("draft", []), async () => detail("submitted", STORED)];
    render(<QuoteDetailClient />);

    await screen.findByText(RANK_HINT, { exact: false });
    fireEvent.click(await screen.findByRole("button", { name: "Send to Manufacturers" }));

    const list = await screen.findByTestId("rfq-sent-to");
    expect(list).toHaveTextContent("Stored Vendor A");
    expect(list).toHaveTextContent("Stored Vendor B");
    expect(list).not.toHaveTextContent("Match List Co");
    expect(getCount()).toBe(2);
    expect(screen.getByText("Matched Manufacturers")).toBeInTheDocument();
    expect(pageText()).not.toContain(RANK_HINT);
    expect(pageText()).not.toMatch(/\d+% match/);
  });

  it("3: should keep the page mounted during the quiet re-read after onSubmitted, with no full-page Loading", async () => {
    const held = deferredDetail("submitted", STORED);
    getAnswers = [async () => detail("draft", []), held.answer];
    render(<QuoteDetailClient />);

    fireEvent.click(await screen.findByRole("button", { name: "Send to Manufacturers" }));

    await screen.findByText("Loading recipients...");
    await waitFor(() => expect(getCount()).toBe(2));
    expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
    expect(screen.queryByText("Loading...")).toBeNull();
    expect(pageText()).not.toContain(RANK_HINT);

    held.release();
    await screen.findByTestId("rfq-sent-to");
    expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
  });

  it("4: should show the full-page Loading when onAccepted is called with a click event", async () => {
    const held = deferredDetail("sent", STORED);
    getAnswers = [async () => detail("sent", STORED), held.answer];
    render(<QuoteDetailClient />);

    await screen.findByTestId("rfq-sent-to");
    expect(capturedOnAccepted).toBeTypeOf("function");

    capturedOnAccepted?.({ type: "click" });
    expect(await screen.findByText("Loading...")).toBeInTheDocument();

    held.release();
    await screen.findByTestId("rfq-sent-to");
  });

  it("5: should show the pending waiting sentence for a completed RFQ", async () => {
    statusAnswer = { status: 200, body: { success: true, result: { status: letterStatus() } } };
    getAnswers = [async () => detail("completed", STORED)];
    render(<QuoteDetailClient />);

    expect(await screen.findByTestId("letter-waiting")).toHaveTextContent(
      "Waiting for the supplier to agree to clause 7.",
    );
    expect(statusCount()).toBe(1);
  });

  it("6: should show the retry sentence, never 'we emailed', for a failed vendor send", async () => {
    statusAnswer = {
      status: 200,
      body: {
        success: true,
        result: { status: letterStatus({ vendorEmail: "failed", vendorEmailAttempts: 1 }) },
      },
    };
    getAnswers = [async () => detail("completed", STORED)];
    render(<QuoteDetailClient />);

    const waiting = await screen.findByTestId("letter-waiting");
    expect(waiting).toHaveTextContent("We could not email the supplier yet; we will retry.");
    expect(waiting.textContent).not.toContain("We emailed the supplier.");
  });

  it("7: should show the support sentence for a failed_final vendor send", async () => {
    statusAnswer = {
      status: 200,
      body: {
        success: true,
        result: {
          status: letterStatus({ vendorEmail: "failed_final", vendorEmailAttempts: 3 }),
        },
      },
    };
    getAnswers = [async () => detail("completed", STORED)];
    render(<QuoteDetailClient />);

    expect(await screen.findByTestId("letter-waiting")).toHaveTextContent(
      "We could not email the supplier. Please contact eBatt support.",
    );
  });
});
