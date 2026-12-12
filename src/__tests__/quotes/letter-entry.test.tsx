// @vitest-environment jsdom
/**
 * EBATT-870 Sprint 6 — both accept surfaces route a `letter_required` refusal to the letter screen.
 *
 * Renders the real `QuoteAcceptanceActions` (legacy) and `BuyerQuoteView`/`AcceptQuoteControl`
 * (`q_`). A `letter_required` 409 pushes the server's path and renders no error; every other
 * refusal keeps its existing error path and does not navigate. The moved shared helpers are pinned
 * directly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const pushMock = vi.hoisted(() => vi.fn());
const saveMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock }) }));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({ save: saveMock, isSaving: false, error: null }),
}));

import QuoteAcceptanceActions from "@/components/quotes/QuoteAcceptanceActions";
import BuyerQuoteView from "@/components/quotes/BuyerQuoteView";
import {
  OrderConfirmedPanel,
  letterEntryPath,
  parseLegacyAccept,
} from "@/components/quotes/QuoteAcceptancePanels";
import type { QuoteView } from "@/lib/quotes/quote-types";

const LEGACY_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const RESPONSE_ID = "resp-acc-001";
const QID = "q_quote";

const LETTER_REQUIRED = "Read the Letter of Intent before accepting";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function letterRequiredBody(letterPath: string): unknown {
  return {
    success: false,
    error: { type: "validation_error", message: LETTER_REQUIRED, details: { code: "letter_required", letterPath } },
  };
}

const quoteView = (): QuoteView => ({
  id: QID, sellerOrgId: "org_seller", buyerOrgId: "org_buyer", rfqId: null, projectId: null,
  version: 1, status: "issued", firmness: "firm", validUntil: "2099-12-31", currency: "AUD",
  marketId: "AU", taxName: "GST", taxRateBp: 1000, taxResolved: true, subtotalMinor: 1000,
  taxMinor: 100, totalMinor: 1100, importerOfRecord: null, discloseSupplier: false,
  fxSnapshot: null, issuedAt: "2026-11-08 00:00:00", viewer: "buyer", firmnessReasons: [],
  buyerName: null, buyerCompany: null, lines: [], lineHistory: [],
});

interface Scenario {
  acceptStatus?: number;
  acceptBody?: unknown;
}

function installFetch(opts: Scenario = {}): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : String(input);
      if (url === "/api/auth/check") {
        return jsonResponse({ authenticated: true, user: { id: "u_buyer", email: "b@example.test", role: "user" } });
      }
      if (url.endsWith("/accept")) {
        return jsonResponse(opts.acceptBody ?? {}, opts.acceptStatus ?? 200);
      }
      if (url === `/api/v1/quotes/${QID}`) {
        return jsonResponse({ success: true, result: { quote: quoteView() } });
      }
      return jsonResponse({ success: false, error: { message: `unhandled ${url}` } }, 404);
    }),
  );
}

function renderLegacy(): void {
  render(
    <QuoteAcceptanceActions
      responseId={RESPONSE_ID}
      quoteId={LEGACY_ID}
      quoteStatus="responses_received"
      responseStatus="submitted"
      manufacturerName="EverExceed"
      totalPrice={1500}
      currency="USD"
      onAccepted={vi.fn()}
    />,
  );
}

async function confirmLegacy(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Accept Quote" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Acceptance" }));
}

beforeEach(() => {
  pushMock.mockReset();
  saveMock.mockReset();
  saveMock.mockResolvedValue({ docRegisterId: "dr_1" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-870 Sprint 6 — letter_required entry links", () => {
  it("1: the legacy accept surface navigates to the response-specific letter path", async () => {
    const path = `/quotes/${LEGACY_ID}/letter?responseId=${RESPONSE_ID}`;
    installFetch({ acceptStatus: 409, acceptBody: letterRequiredBody(path) });
    renderLegacy();

    await confirmLegacy();

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(path));
    expect(screen.queryByText(LETTER_REQUIRED)).toBeNull();
  });

  it("2: the q_ accept surface navigates to the quote letter path and stays issued", async () => {
    installFetch({ acceptStatus: 409, acceptBody: letterRequiredBody(`/quotes/${QID}/letter`) });
    render(<BuyerQuoteView quoteId={QID} />);
    await screen.findByText(`Quote ${QID}`);

    fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/quotes/${QID}/letter`));
    expect(screen.getByText("Status: issued")).toBeInTheDocument();
  });

  it("3: another refusal keeps the existing error path on both surfaces", async () => {
    installFetch({ acceptStatus: 409, acceptBody: { success: false, error: { message: "This quote has already been accepted." } } });
    renderLegacy();
    await confirmLegacy();
    expect(await screen.findByText("This quote has already been accepted.")).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
    cleanup();

    installFetch({ acceptStatus: 409, acceptBody: { success: false, error: { message: "This quote is not firm" } } });
    render(<BuyerQuoteView quoteId={QID} />);
    await screen.findByText(`Quote ${QID}`);
    fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This quote is not firm");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("4: the moved helpers keep their contracts", () => {
    const valid = { acceptedResponse: { id: RESPONSE_ID }, projectId: "proj-1", acceptedAt: 1709827200 };
    expect(parseLegacyAccept(valid)).toEqual(valid);
    expect(parseLegacyAccept(null)).toBeNull();
    expect(parseLegacyAccept({ projectId: "p", acceptedAt: 1 })).toBeNull();
    expect(parseLegacyAccept({ acceptedResponse: {}, projectId: 1, acceptedAt: 1 })).toBeNull();

    render(
      <OrderConfirmedPanel poNumber="42">
        <p>Saved</p>
      </OrderConfirmedPanel>,
    );
    expect(screen.getByText("Order confirmed! PO #42")).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();

    expect(letterEntryPath(letterRequiredBody("/quotes/x/letter"))).toBe("/quotes/x/letter");
    expect(letterEntryPath({ error: { details: { code: "letter_required" } } })).toBeNull();
    expect(letterEntryPath({ error: { details: { letterPath: "/quotes/x/letter" } } })).toBeNull();
    expect(letterEntryPath({ error: { message: "no details" } })).toBeNull();
  });
});
