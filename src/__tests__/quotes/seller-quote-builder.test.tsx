// @vitest-environment jsdom
/**
 * EBATT-664 Sprint 7: the seller quote builder UI (spec §8.2 tests 1–8).
 *
 * jsdom with `fetch` stubbed by URL. It proves render and fetch wiring — preview, create,
 * confirm, firmness rendering, error state, cost masking, reload, sign-in and the page's
 * heading/rfqId pass-through. It is NOT a live proof: RA-664a–j on a routes-stripped preview
 * is (Sprint 7 probe).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const shell = vi.hoisted(() => ({ mock: false }));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/components/quotes/SellerQuoteBuilder", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/quotes/SellerQuoteBuilder")>();
  const React = await import("react");
  return {
    default: (props: { rfqId: string }) => shell.mock
      ? React.createElement("div", { "data-testid": "shell", "data-rfq-id": props.rfqId })
      : React.createElement(actual.default, props),
  };
});

import SellerQuoteBuilder from "@/components/quotes/SellerQuoteBuilder";
import SellerQuotePage from "@/app/seller/rfqs/[rfqId]/quote/page";
import type { QuoteLine, QuoteLineConfirmation, QuoteView } from "@/lib/quotes/quote-types";
import type { QuotePreview } from "@/lib/quotes/quote-create";

const RFQ_ID = "22222222-2222-2222-2222-222222222222";

const PREVIEW: QuotePreview = {
  rfq: {
    id: RFQ_ID, title: "Battery supply", status: "submitted", deliveryCountry: "Australia",
    deliveryRegion: "QLD", quantity: 2, requirementsText: null, requiredByDate: null, projectId: null,
    buyerName: "Ada Lovelace", buyerCompany: "Analytical Engines Ltd",
  },
  sellerOrgId: "org_kereru",
  buyerOrgId: "org_u_buyer",
  suggestedMarketId: "AU",
  markets: [
    { marketId: "AU", currency: "AUD", taxName: "GST", taxRateBp: 1000, displayTaxInclusive: false, effectiveFrom: "2020-01-01", effectiveTo: null, sourceUrl: "https://example.test/au" },
    { marketId: "NZ", currency: "NZD", taxName: "GST", taxRateBp: 1500, displayTaxInclusive: false, effectiveFrom: "2020-01-01", effectiveTo: null, sourceUrl: "https://example.test/nz" },
  ],
  existingQuoteId: null,
};

const line = (lineNo: number, confirmation: QuoteLineConfirmation): QuoteLine => ({
  id: `line-${lineNo}`, quoteId: "q_quote", lineNo, kind: lineNo === 1 ? "product" : "service",
  description: lineNo === 1 ? "Battery" : "Install", brand: null, model: null, supplierOrgId: null,
  sourcedFromLineId: null, quantity: lineNo === 1 ? 2 : 1, unitPriceMinor: lineNo === 1 ? 100000 : 50000,
  lineTotalMinor: lineNo === 1 ? 200000 : 50000, costMinor: lineNo === 1 ? 80000 : null,
  taxRateBp: 1000, taxable: true, warrantyHolderOrgId: null, leadTimeDays: null, confirmation,
  confirmedAt: confirmation === "confirmed" ? "2026-01-01 00:00:00" : null, engineCheck: null,
  engineRef: null, snapshot: {},
});

const quoteView = (overrides: Partial<QuoteView> = {}): QuoteView => ({
  id: "q_quote", sellerOrgId: "org_kereru", buyerOrgId: "org_u_buyer", rfqId: RFQ_ID,
  projectId: null, version: 1, status: "draft", firmness: "indicative", validUntil: "2030-01-31",
  currency: "AUD", marketId: "AU", taxName: "GST", taxRateBp: 1000, taxResolved: true,
  subtotalMinor: 250000, taxMinor: 25000, totalMinor: 275000, importerOfRecord: null,
  discloseSupplier: false, fxSnapshot: null, issuedAt: null, viewer: "seller",
  buyerName: "Ada Lovelace", buyerCompany: "Analytical Engines Ltd",
  firmnessReasons: ["line_unconfirmed"], lines: [line(1, "indicative"), line(2, "indicative")],
  lineHistory: [],
  ...overrides,
});

const confirmedQuote = (): QuoteView => quoteView({
  firmness: "firm", firmnessReasons: [], lines: [line(1, "confirmed"), line(2, "confirmed")],
});

const issuedQuote = (): QuoteView => quoteView({
  status: "issued", firmness: "firm", issuedAt: "2026-11-08 00:00:00", firmnessReasons: [],
  lines: [line(1, "confirmed"), line(2, "confirmed")],
});

const jsonResponse = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

let fetchMock: ReturnType<typeof vi.fn>;

interface Scenario {
  auth?: boolean;
  canSeeCost?: boolean;
  preview?: QuotePreview;
  quote?: QuoteView;
  fromRfqStatus?: number;
  createStatus?: number;
  onCreate?: (body: unknown) => void;
  confirmReply?: () => { status: number; body: unknown };
  issueReply?: () => { status: number; body: unknown };
  issueGate?: Promise<void>;
}

function scenario(opts: Scenario = {}): void {
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/auth/check") {
      return jsonResponse(opts.auth === false
        ? { authenticated: false, user: null }
        : { authenticated: true, user: { id: "u_seed", email: "seller@kereru.example", role: "user" } });
    }
    if (url === "/api/v1/orgs/current") {
      return jsonResponse({ success: true, result: { canSeeCost: opts.canSeeCost !== false } });
    }
    if (url.startsWith("/api/v1/quotes/from-rfq?") && method === "GET") {
      return opts.fromRfqStatus && opts.fromRfqStatus >= 400
        ? jsonResponse({ success: false, error: { message: "RFQ not found" } }, opts.fromRfqStatus)
        : jsonResponse({ success: true, result: opts.preview ?? PREVIEW });
    }
    if (url === "/api/v1/quotes/from-rfq" && method === "POST") {
      opts.onCreate?.(init?.body ? JSON.parse(String(init.body)) : null);
      return jsonResponse({ success: true, result: { quoteId: "q_quote", lineCount: 2 } }, opts.createStatus ?? 201);
    }
    if (/^\/api\/v1\/quotes\/q_[^/]+$/.test(url) && method === "GET") {
      return jsonResponse({ success: true, result: { quote: opts.quote ?? quoteView() } });
    }
    if (/^\/api\/v1\/quotes\/q_[^/]+\/lines\/\d+\/confirm$/.test(url) && method === "POST") {
      const reply = opts.confirmReply?.() ?? { status: 200, body: { success: true, result: { quote: confirmedQuote() } } };
      return jsonResponse(reply.body, reply.status);
    }
    if (/^\/api\/v1\/quotes\/q_[^/]+\/issue$/.test(url) && method === "POST") {
      await opts.issueGate;
      const reply = opts.issueReply?.() ?? { status: 200, body: { success: true, result: { quote: issuedQuote() } } };
      return jsonResponse(reply.body, reply.status);
    }
    return jsonResponse({ success: false, error: { message: `unhandled ${method} ${url}` } }, 404);
  });
}

const renderBuilder = (): HTMLElement => render(<SellerQuoteBuilder rfqId={RFQ_ID} />).container;
const fromRfqCalls = (): unknown[][] =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes("/quotes/from-rfq"));
const issueCalls = (): unknown[][] =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/issue"));

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/");
  scenario();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  shell.mock = false;
});

describe("SellerQuoteBuilder (EBATT-664 Sprint 7)", () => {
  it("renders the RFQ title, delivery country and both markets from the preview", async () => {
    renderBuilder();
    await screen.findByText("Battery supply");
    expect(screen.getByText("Delivery: Australia")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "AU — AUD GST 10 %" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "NZ — NZD GST 15 %" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create draft quote" })).toBeInTheDocument();
  });

  it("renders the buyer's name and company from the preview", async () => {
    renderBuilder();
    await screen.findByText("Battery supply");
    expect(screen.getByText(/Buyer: Ada Lovelace — Analytical Engines Ltd/)).toBeInTheDocument();
  });

  it("renders the legacy buyer label when the preview has no name", async () => {
    scenario({ preview: { ...PREVIEW, rfq: { ...PREVIEW.rfq, buyerName: null, buyerCompany: null } } });
    renderBuilder();
    await screen.findByText("Battery supply");
    expect(screen.getByText(/Buyer: Name not given/)).toBeInTheDocument();
  });

  it("posts one line per editor row plus the validity date, then loads the created quote", async () => {
    let body: any = null;
    scenario({ onCreate: (value) => { body = value; } });
    renderBuilder();
    await screen.findByText("Battery supply");
    fireEvent.change(screen.getAllByLabelText("Description")[0], { target: { value: "Battery" } });
    fireEvent.change(screen.getAllByLabelText("Unit price")[0], { target: { value: "1000.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Add line" }));
    fireEvent.change(screen.getAllByLabelText("Description")[1], { target: { value: "Install" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft quote" }));
    await screen.findByText(/Draft q_quote/);
    expect(body.rfqId).toBe(RFQ_ID);
    expect(body.marketId).toBe("AU");
    expect(body.validUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.lines).toHaveLength(2);
    expect(body.lines[0]).toMatchObject({ description: "Battery", unitPriceMinor: 100000, quantity: 1 });
    expect(screen.getByText("A$2,750.00")).toBeInTheDocument();
  });

  it("keeps every keystroke of a typed price and posts integer minor units", async () => {
    let body: any = null;
    scenario({ onCreate: (value) => { body = value; } });
    renderBuilder();
    await screen.findByText("Battery supply");
    const price = screen.getAllByLabelText("Unit price")[0] as HTMLInputElement;
    for (const typed of ["2", "20", "200", "2000"]) fireEvent.change(price, { target: { value: typed } });
    expect(price.value).toBe("2000");
    fireEvent.change(screen.getAllByLabelText("Description")[0], { target: { value: "Battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft quote" }));
    await screen.findByText(/Draft q_quote/);
    expect(body.lines[0]).toMatchObject({ description: "Battery", unitPriceMinor: 200000 });
  });

  it("keeps the surviving row's displayed price after a non-last row is removed", async () => {
    let body: any = null;
    scenario({ onCreate: (value) => { body = value; } });
    renderBuilder();
    await screen.findByText("Battery supply");
    fireEvent.change(screen.getAllByLabelText("Description")[0], { target: { value: "First" } });
    fireEvent.change(screen.getAllByLabelText("Unit price")[0], { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "Add line" }));
    fireEvent.change(screen.getAllByLabelText("Description")[1], { target: { value: "Second" } });
    fireEvent.change(screen.getAllByLabelText("Unit price")[1], { target: { value: "500" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Remove line" })[0]);
    expect(screen.getAllByLabelText("Description")[0]).toHaveValue("Second");
    const displayed = (screen.getAllByLabelText("Unit price")[0] as HTMLInputElement).value;
    fireEvent.click(screen.getByRole("button", { name: "Create draft quote" }));
    await screen.findByText(/Draft q_quote/);
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0].description).toBe("Second");
    expect(Math.round(Number(displayed) * 100)).toBe(body.lines[0].unitPriceMinor);
  });

  it("refuses to create and shows a message when a price is not a finite amount", async () => {
    scenario();
    renderBuilder();
    await screen.findByText("Battery supply");
    fireEvent.change(screen.getAllByLabelText("Unit price")[0], { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft quote" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter every price as a number");
    expect(fromRfqCalls().some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
  });

  it("re-renders the confirmed quote as Firm price and never renders Firm price while indicative", async () => {
    scenario({ preview: { ...PREVIEW, existingQuoteId: "q_quote" } });
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    expect(screen.queryByText("Firm price")).not.toBeInTheDocument();
    expect(screen.getByText(/Indicative/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm line 1" }));
    await screen.findByText("Firm price");
    expect(screen.getAllByText("Vendor confirmed")).toHaveLength(2);
  });

  it("hides Issue to buyer while the quote is not firm", async () => {
    scenario({ preview: { ...PREVIEW, existingQuoteId: "q_quote" } });
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    expect(screen.queryByRole("button", { name: "Issue to buyer" })).not.toBeInTheDocument();
    expect(screen.getByText("Indicative — Not every line is vendor confirmed")).toBeInTheDocument();
  });

  it("issues once, replaces the URL and renders the no-notification copy (A8, A9)", async () => {
    scenario({ preview: { ...PREVIEW, existingQuoteId: "q_quote" }, quote: confirmedQuote() });
    const replaceState = vi.spyOn(window.history, "replaceState");
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    fireEvent.click(screen.getByRole("button", { name: "Issue to buyer" }));
    await screen.findByText(/Issued q_quote/);

    expect(issueCalls()).toHaveLength(1);
    expect(issueCalls()[0][1]).toMatchObject({ method: "POST" });
    expect(String(issueCalls()[0][0])).toBe("/api/v1/quotes/q_quote/issue");
    expect(screen.getByText(/No notification is sent/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "/quotes/q_quote" })).toHaveAttribute(
      "href",
      "/quotes/q_quote",
    );
    expect(screen.queryByText(/Issued to the buyer/)).not.toBeInTheDocument();
    expect(screen.queryByText(/View as the buyer sees it/)).not.toBeInTheDocument();

    const lastUrl = replaceState.mock.calls.at(-1)?.[2];
    expect(String(lastUrl)).toBe("?quote=q_quote");
  });

  it("disables the issue button while the request is in flight", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    scenario({ preview: { ...PREVIEW, existingQuoteId: "q_quote" }, quote: confirmedQuote(), issueGate: gate });
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    const button = screen.getByRole("button", { name: "Issue to buyer" });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    release();
    await screen.findByText(/Issued q_quote/);
  });

  it("renders a failed issue's server message and keeps the draft", async () => {
    scenario({
      preview: { ...PREVIEW, existingQuoteId: "q_quote" },
      quote: confirmedQuote(),
      issueReply: () => ({
        status: 409,
        body: { success: false, error: { message: "Only a firm quote can be issued" } },
      }),
    });
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    fireEvent.click(screen.getByRole("button", { name: "Issue to buyer" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Only a firm quote can be issued");
    expect(screen.getByText(/Draft q_quote/)).toBeInTheDocument();
  });

  it("shows a failed confirm's message and leaves the line unconfirmed", async () => {
    scenario({
      preview: { ...PREVIEW, existingQuoteId: "q_quote" },
      confirmReply: () => ({ status: 403, body: { success: false, error: { message: "Only the seller may confirm a line" } } }),
    });
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    fireEvent.click(screen.getByRole("button", { name: "Confirm line 1" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("alert")).toHaveTextContent("Only the seller may confirm a line");
    expect(screen.getByRole("button", { name: "Confirm line 1" })).toBeInTheDocument();
    expect(screen.queryByText("Vendor confirmed")).not.toBeInTheDocument();
  });

  it("hides the cost input when canSeeCost is false", async () => {
    scenario({ canSeeCost: false });
    renderBuilder();
    await screen.findByText("Battery supply");
    expect(screen.queryByLabelText("Cost")).not.toBeInTheDocument();
  });

  it("loads ?quote= from window.location and issues no create POST", async () => {
    window.history.replaceState(null, "", `/seller?quote=q_url`);
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    expect(fromRfqCalls().some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
  });

  it("loads the preview's existingQuoteId and issues no create POST", async () => {
    scenario({ preview: { ...PREVIEW, existingQuoteId: "q_existing" } });
    renderBuilder();
    await screen.findByText(/Draft q_quote/);
    expect(fromRfqCalls().some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
  });

  it("renders the sign-in state and issues no from-rfq request when unauthenticated", async () => {
    scenario({ auth: false });
    renderBuilder();
    await screen.findByText("Sign in to build a quote for this request.");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
    expect(fromRfqCalls()).toHaveLength(0);
  });

  it("renders the page heading and passes rfqId to the builder", async () => {
    shell.mock = true;
    render(await SellerQuotePage({ params: Promise.resolve({ rfqId: "rfq-1" }) }));
    expect(screen.getByRole("heading", { level: 1, name: "Build a quote" })).toBeInTheDocument();
    expect(screen.getByTestId("shell")).toHaveAttribute("data-rfq-id", "rfq-1");
    await waitFor(() => expect(screen.getByTestId("shell")).toBeInTheDocument());
  });
});
