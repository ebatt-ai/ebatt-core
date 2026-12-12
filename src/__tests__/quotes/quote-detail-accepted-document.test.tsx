// @vitest-environment jsdom
/**
 * EBATT-878 Sprint 1 — a completed legacy quote offers exactly one document action: the letter
 * read link when a stored letter exists, the Purchase Order download when the status read is an
 * explicit 404, and neither while the read is unsettled (500 or transport failure).
 *
 * Renders the whole real `QuoteDetailClient`; only `PurchaseOrderDownload` is replaced with a
 * marker because it is a `next/dynamic` child that pulls `@react-pdf/renderer` into jsdom. The
 * letter status read is the real one, driven by a URL-routed `fetch` stub.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const RFQ = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const TITLE = "EBATT-878 completed quote";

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

vi.mock("@/components/quotes/PurchaseOrderDownload", () => ({
  default: () => <div data-testid="po-download" />,
}));

import QuoteDetailClient from "@/components/quotes/QuoteDetailClient";

function makeQuote(): Record<string, unknown> {
  return {
    id: RFQ,
    title: TITLE,
    status: "completed",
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
    acceptedAt: 1_701_000_000,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_000,
    projectId: null,
  };
}

const LETTER_STATUS = {
  letterId: "letter-1",
  authorisedAt: "2026-12-03T10:00:00.000Z",
  vendorAgreedAt: "2026-12-03T11:00:00.000Z",
  vendorEmail: "sent",
  vendorEmailAttempts: 1,
  reminderSentAt: null,
  lapsed: false,
  agreedByName: "Sam Seller",
  agreedByTitle: "Director",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type StatusAnswer = { kind: "json"; status: number; body: unknown } | { kind: "throw" };
const statusCalls: string[] = [];

function installFetch(answer: StatusAnswer): void {
  statusCalls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `/api/v1/quotes/${RFQ}`) {
        return json({ success: true, result: { quote: makeQuote(), responses: [], workflowId: null } });
      }
      if (url === `/api/v1/quotes/${RFQ}/schedules`) {
        return json({ success: true, result: { schedules: [] } });
      }
      if (url === `/api/v1/quotes/${RFQ}/letter/status`) {
        statusCalls.push(url);
        if (answer.kind === "throw") throw new Error("network down");
        return json(answer.body, answer.status);
      }
      return json({ success: false, error: { message: `unhandled ${url}` } }, 404);
    }),
  );
}

async function renderPage(): Promise<void> {
  render(<QuoteDetailClient />);
  await screen.findByText(TITLE);
}

beforeEach(() => {
  statusCalls.length = 0;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-878 Sprint 1 — completed quote document action", () => {
  it("5: a stored letter renders the read link and no Purchase Order download", async () => {
    installFetch({
      kind: "json",
      status: 200,
      body: { success: true, result: { status: LETTER_STATUS } },
    });
    await renderPage();

    const link = await screen.findByRole("link", { name: "Letter of Intent" });
    expect(link).toHaveAttribute("href", `/quotes/${RFQ}/letter/read`);
    expect(screen.queryByTestId("po-download")).toBeNull();
  });

  it("6: an explicit 404 still renders the pre-switch Purchase Order download", async () => {
    installFetch({
      kind: "json",
      status: 404,
      body: { success: false, error: { message: "Not found" } },
    });
    await renderPage();

    expect(await screen.findByTestId("po-download")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });

  it("7: a 500 renders neither the letter link nor the Purchase Order download", async () => {
    installFetch({
      kind: "json",
      status: 500,
      body: { success: false, error: { message: "boom" } },
    });
    await renderPage();

    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    expect(statusCalls).toHaveLength(1);
    expect(screen.queryByTestId("po-download")).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });

  it("7b: a transport failure renders neither the letter link nor the Purchase Order download", async () => {
    installFetch({ kind: "throw" });
    await renderPage();

    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    expect(statusCalls).toHaveLength(1);
    expect(screen.queryByTestId("po-download")).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });
});
