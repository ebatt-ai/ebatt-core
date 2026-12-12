// @vitest-environment jsdom
/**
 * EBATT-878 Sprint 1 — an accepted surface says "Quote accepted" and links the stored letter when
 * one exists; otherwise it keeps today's PO wording, and while the read is unsettled it asserts
 * no order at all.
 *
 * The discriminator is `GET /api/v1/quotes/{id}/letter/status`: 200 means a stored letter, an
 * explicit 404 means none, anything else (500, transport failure) leaves the surface unsettled.
 * The legacy row is the real `QuoteAcceptanceActions`; the `q_` control is the real
 * `AcceptQuoteControl` with a buyer view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({ save: vi.fn(), isSaving: false, error: null }),
}));

import QuoteAcceptanceActions from "@/components/quotes/QuoteAcceptanceActions";
import AcceptQuoteControl from "@/components/quotes/AcceptQuoteControl";
import type { QuoteView } from "@/lib/quotes/quote-types";

const LEGACY_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const RESPONSE_ID = "resp-acc-001";
const QID = "q_11111111-1111-1111-1111-111111111111";
const PROJECT_ID = "proj-1";
const PO_NUMBER = "EB-PO-A1B2C3D4";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const LETTER_STATUS = {
  letterId: "letter-1",
  authorisedAt: "2026-12-03T10:00:00.000Z",
  vendorAgreedAt: null,
  vendorEmail: "pending",
  vendorEmailAttempts: 0,
  reminderSentAt: null,
  lapsed: false,
  agreedByName: null,
  agreedByTitle: null,
};

type StatusAnswer =
  | { kind: "json"; status: number; body: unknown }
  | { kind: "pending" }
  | { kind: "throw" };

const statusCalls: string[] = [];

function stubStatus(answer: StatusAnswer): void {
  statusCalls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/letter/status")) {
        statusCalls.push(url);
        if (answer.kind === "pending") return new Promise<Response>(() => undefined);
        if (answer.kind === "throw") return Promise.reject(new Error("network down"));
        return Promise.resolve(jsonResponse(answer.body, answer.status));
      }
      return Promise.resolve(jsonResponse({ success: false, error: { message: `unhandled ${url}` } }, 404));
    }),
  );
}

function renderAcceptedLegacy(): void {
  render(
    <QuoteAcceptanceActions
      responseId={RESPONSE_ID}
      quoteId={LEGACY_ID}
      quoteStatus="completed"
      responseStatus="accepted"
      manufacturerName="EverExceed"
      totalPrice={1500}
      currency="USD"
      onAccepted={vi.fn()}
    />,
  );
}

const quoteView = (): QuoteView => ({
  id: QID,
  sellerOrgId: "org_seller",
  buyerOrgId: "org_buyer",
  rfqId: null,
  projectId: PROJECT_ID,
  version: 1,
  status: "accepted",
  firmness: "firm",
  validUntil: "2099-12-31",
  currency: "AUD",
  marketId: "AU",
  taxName: "GST",
  taxRateBp: 1000,
  taxResolved: true,
  subtotalMinor: 1000,
  taxMinor: 100,
  totalMinor: 1100,
  importerOfRecord: null,
  discloseSupplier: false,
  fxSnapshot: null,
  issuedAt: "2026-12-03 00:00:00",
  viewer: "buyer",
  firmnessReasons: [],
  buyerName: null,
  buyerCompany: null,
  lines: [],
  lineHistory: [],
});

function renderAcceptedQuote(): void {
  render(<AcceptQuoteControl quote={quoteView()} onAccepted={vi.fn()} />);
}

beforeEach(() => {
  statusCalls.length = 0;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-878 Sprint 1 — accepted copy follows the stored letter", () => {
  it("1: the legacy accepted row with a stored letter says Quote accepted and links the read page", async () => {
    stubStatus({ kind: "json", status: 200, body: { success: true, result: { status: LETTER_STATUS } } });
    renderAcceptedLegacy();

    const link = await screen.findByRole("link", { name: "Letter of Intent" });
    expect(link).toHaveAttribute("href", `/quotes/${LEGACY_ID}/letter/read`);
    expect(screen.getByText("Quote accepted")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(`PO #${PO_NUMBER}`))).toBeNull();
  });

  it("2: the legacy accepted row with an explicit 404 keeps today's Accepted + PO #", async () => {
    stubStatus({ kind: "json", status: 404, body: { success: false, error: { message: "Not found" } } });
    renderAcceptedLegacy();

    expect(await screen.findByText(`PO #${PO_NUMBER}`)).toBeInTheDocument();
    expect(screen.getByText("Accepted")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });

  it("3: while the status read is pending the legacy row shows Accepted only, never a PO claim", async () => {
    stubStatus({ kind: "pending" });
    renderAcceptedLegacy();

    await waitFor(() => expect(statusCalls).toHaveLength(1));
    expect(screen.getByText("Accepted")).toBeInTheDocument();
    expect(screen.queryByText(/PO #/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });

  it("4: the q_ accepted control with a stored letter says Quote accepted. and keeps today's control", async () => {
    stubStatus({ kind: "json", status: 200, body: { success: true, result: { status: LETTER_STATUS } } });
    renderAcceptedQuote();

    const link = await screen.findByRole("link", { name: "Letter of Intent" });
    expect(link).toHaveAttribute("href", `/quotes/${QID}/letter/read`);
    expect(screen.getByText("Quote accepted.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Project documents" })).toHaveAttribute(
      "href",
      `/projects/${PROJECT_ID}`,
    );
  });

  it("4a: the q_ accepted control with an explicit 404 adds no sentence", async () => {
    stubStatus({ kind: "json", status: 404, body: { success: false, error: { message: "Not found" } } });
    renderAcceptedQuote();

    await waitFor(() => expect(statusCalls).toHaveLength(1));
    expect(screen.getByRole("link", { name: "Project documents" })).toBeInTheDocument();
    expect(screen.queryByText(/Quote accepted\./)).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });

  it("4b: a 500 on either surface renders neither a PO claim nor a letter link", async () => {
    stubStatus({ kind: "json", status: 500, body: { success: false, error: { message: "boom" } } });
    renderAcceptedLegacy();
    await waitFor(() => expect(statusCalls).toHaveLength(1));
    expect(screen.queryByText(/PO #/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
    cleanup();

    renderAcceptedQuote();
    await waitFor(() => expect(statusCalls).toHaveLength(2));
    expect(screen.queryByText(/Quote accepted\./)).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });

  it("4c: a transport failure on either surface renders neither a PO claim nor a letter link", async () => {
    stubStatus({ kind: "throw" });
    renderAcceptedLegacy();
    await waitFor(() => expect(statusCalls).toHaveLength(1));
    expect(screen.queryByText(/PO #/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
    cleanup();

    renderAcceptedQuote();
    await waitFor(() => expect(statusCalls).toHaveLength(2));
    expect(screen.queryByText(/Quote accepted\./)).toBeNull();
    expect(screen.queryByRole("link", { name: "Letter of Intent" })).toBeNull();
  });
});
