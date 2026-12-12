// @vitest-environment jsdom
/**
 * EBATT-666 Sprint 4 — the buyer quote page (spec §4.7 with A2; tests 2–5).
 *
 * jsdom with `fetch` stubbed by URL, as `seller-quote-builder.test.tsx` does. Proves the render
 * from stored state: the read-time firmness badge, per-line badges (A2: an unconfirmed line shows
 * `Indicative`, never the envelope label), the derived line history, totals formatted from integer
 * minor units, the sign-in / not-found / loading states under the root test id, the absence of any
 * action, and that the component never names seller-cost or provenance fields.
 *
 * It is NOT a live proof of the hydrated page; RA-666i proves component selection and RA-666f the
 * real-route buyer read (A11).
 *
 * EBATT-668 Sprint 5 — the buyer's accept control. The "renders no action control in the loaded
 * state" case this file used to assert is replaced deliberately: an issued, firm buyer quote now
 * renders exactly one action, **Accept quote** (SPEC §4.7, a behaviour change of this spec, not a
 * weakened assertion). The accept tests prove the POST shape (no body), the pending state, the 200
 * filing path (renderer then doc-register save), the 409 message, the failed-filing retry, the
 * after-reload accepted state, and that no rendered state ever says "signed". The renderer and the
 * `ee/` document module are mocked; a real `pdf().toBlob()` render is a browser check (§8.2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// vi.hoisted() runs before the hoisted vi.mock() factories, so the closures below are initialised
// when the factories execute (a plain `const` would not be — ESM imports evaluate first).
const { saveMock, pdfMock } = vi.hoisted(() => ({
  saveMock: vi.fn(),
  pdfMock: vi.fn(),
}));
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({ save: saveMock, isSaving: false, error: null }),
}));
vi.mock("@react-pdf/renderer", () => ({
  pdf: (element: unknown) => {
    pdfMock(element);
    return { toBlob: async () => new Blob(["%PDF-"]) };
  },
}));
vi.mock("@/lib/ee-bridge/accepted-quote-pdf", () => ({
  default: function AcceptedQuotePDF() {
    return null;
  },
}));

import BuyerQuoteView from "@/components/quotes/BuyerQuoteView";
import FirmnessBadge from "@/components/quotes/FirmnessBadge";
import type {
  QuoteLine,
  QuoteLineConfirmation,
  QuoteLineHistory,
  QuoteView,
} from "@/lib/quotes/quote-types";
import {
  FIRMNESS_REASON_LABELS,
  FIRM_PRICE_LABEL,
  INDICATIVE_ENVELOPE_LABEL,
  INDICATIVE_PRICE_LABEL,
  VENDOR_CONFIRMED_LABEL,
} from "@/lib/quotes/labels";

const QUOTE_ID = "q_quote";
const MINOR_PER_UNIT = 100;
const money = (minor: number, currency: string): string =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(minor / MINOR_PER_UNIT);

const line = (
  lineNo: number,
  confirmation: QuoteLineConfirmation,
  overrides: Partial<QuoteLine> = {},
): QuoteLine => ({
  id: `line-${lineNo}`, quoteId: QUOTE_ID, lineNo, kind: lineNo === 1 ? "product" : "service",
  description: lineNo === 1 ? "Battery" : "Install", brand: null, model: null, supplierOrgId: null,
  sourcedFromLineId: null, quantity: lineNo === 1 ? 2 : 1, unitPriceMinor: lineNo === 1 ? 100000 : 50000,
  lineTotalMinor: lineNo === 1 ? 200000 : 50000, costMinor: lineNo === 1 ? 80000 : null,
  taxRateBp: 1000, taxable: true, warrantyHolderOrgId: null, leadTimeDays: null, confirmation,
  confirmedAt: confirmation === "confirmed" ? "2026-01-01 00:00:00" : null, engineCheck: null,
  engineRef: null, snapshot: {}, ...overrides,
});

const historyFor = (lineNo: number, model: string, ruHeight: number): QuoteLineHistory => ({
  lineNo,
  entries: [
    {
      state: "envelope", label: INDICATIVE_ENVELOPE_LABEL, at: null, modelNumber: model,
      ruHeight, widthMm: 483, depthMm: null, weightKg: null, unitPriceMinor: null, currency: null,
    },
    {
      state: "confirmed", label: VENDOR_CONFIRMED_LABEL, at: "2026-11-08 00:00:00",
      modelNumber: model, ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
      unitPriceMinor: lineNo === 1 ? 100000 : 50000, currency: "AUD",
    },
  ],
});

const quoteView = (overrides: Partial<QuoteView> = {}): QuoteView => ({
  id: QUOTE_ID, sellerOrgId: "org_kereru", buyerOrgId: "org_u_buyer",
  rfqId: "22222222-2222-2222-2222-222222222222", projectId: null, version: 1, status: "issued",
  firmness: "firm", validUntil: "2030-01-31", currency: "AUD", marketId: "AU", taxName: "GST",
  taxRateBp: 1000, taxResolved: true, subtotalMinor: 250000, taxMinor: 25000, totalMinor: 275000,
  importerOfRecord: null, discloseSupplier: false, fxSnapshot: null,
  issuedAt: "2026-11-08 00:00:00", viewer: "buyer", firmnessReasons: [],
  buyerName: null, buyerCompany: null,
  lines: [line(1, "confirmed"), line(2, "confirmed")],
  lineHistory: [historyFor(1, "RA666-R", 1), historyFor(2, "RA666-S", 2)],
  ...overrides,
});

/** The seeded project a quote accepted through the runtime path is filed into (SPEC §8.A). */
const PROJECT_ID = "668e0000-0000-4000-8000-000000000005";
const ACCEPTED_AT = "2026-11-08 01:02:03";

/** The 200's buyer view: accepted and project-linked, so it differs from the pre-accept fixture. */
const acceptedView = (): QuoteView =>
  quoteView({ status: "accepted", projectId: PROJECT_ID });

const SAVED = {
  docRegisterId: "doc-1",
  docVersionId: "version-1",
  revisionLetter: "A",
  docNumber: "DOC-0001",
  sha256: "a".repeat(64),
  createdAt: "2026-11-08 01:02:04",
};

const jsonResponse = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

let fetchMock: ReturnType<typeof vi.fn>;

interface Scenario {
  auth?: boolean;
  authPending?: boolean;
  quote?: QuoteView;
  quoteStatus?: number;
  /** The accept POST's answer; absent means the test does not expect one (falls through to 404). */
  accept?: { status: number; body: unknown };
  /** A never-resolving accept response, for the pending-state case. */
  acceptPending?: boolean;
  /** The letter-status GET answer; absent means the stub's 404 (the copy stays dark). */
  letterStatus?: { status: number; body: unknown };
  /** The engineering-charge GET answer (EBATT-903 Sprint 5); absent means the stub's 404. */
  chargeRead?: { status: number; body: unknown };
}

function scenario(opts: Scenario = {}): void {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : String(input);
    if (url === "/api/auth/check") {
      if (opts.authPending === true) return new Promise<Response>(() => undefined);
      return jsonResponse(opts.auth === false
        ? { authenticated: false, user: null }
        : { authenticated: true, user: { id: "u_buyer", email: "buyer@example.com", role: "user" } });
    }
    // Checked before the read regex: the anchored `q_` read pattern would not match it anyway,
    // but the order keeps the accept route explicit.
    if (/^\/api\/v1\/quotes\/q_[^/]+\/accept$/.test(url)) {
      if (opts.acceptPending === true) return new Promise<Response>(() => undefined);
      if (opts.accept !== undefined) return jsonResponse(opts.accept.body, opts.accept.status);
    }
    if (/^\/api\/v1\/quotes\/q_[^/]+\/letter\/status$/.test(url)) {
      if (opts.letterStatus !== undefined) {
        return jsonResponse(opts.letterStatus.body, opts.letterStatus.status);
      }
    }
    if (/^\/api\/v1\/quotes\/q_[^/]+$/.test(url)) {
      if (opts.quoteStatus !== undefined && opts.quoteStatus >= 400) {
        return jsonResponse({ success: false, error: { message: "not found" } }, opts.quoteStatus);
      }
      return jsonResponse({ success: true, result: { quote: opts.quote ?? quoteView() } });
    }
    if (url.startsWith("/api/v1/engineering-charges?")) {
      return opts.chargeRead !== undefined
        ? jsonResponse(opts.chargeRead.body, opts.chargeRead.status)
        : jsonResponse({ success: false, error: { message: "not found" } }, 404);
    }
    if (opts.chargeRead !== undefined && url === "/api/v1/orgs/current") {
      return jsonResponse({ success: true, result: { membershipRole: "owner" } });
    }
    return jsonResponse({ success: false, error: { message: `unhandled ${url}` } }, 404);
  });
}

const quoteCalls = (): unknown[][] =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/v1/quotes/"));

const letterStatusCalls = (): unknown[][] =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/letter/status"));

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

const letterBody = (status: Record<string, unknown>): { status: number; body: unknown } => ({
  status: 200,
  body: { success: true, result: { status } },
});

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  saveMock.mockReset();
  pdfMock.mockReset();
  saveMock.mockResolvedValue(SAVED);
  scenario();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("BuyerQuoteView (EBATT-666 Sprint 4)", () => {
  it("renders the issued quote: firm badge, confirmed rows, history and totals", async () => {
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    expect(screen.getByText(FIRM_PRICE_LABEL)).toBeInTheDocument();
    expect(screen.getByText("Status: issued")).toBeInTheDocument();
    expect(screen.getByText("Issued 2026-11-08 00:00:00")).toBeInTheDocument();
    expect(screen.getByText("Valid until 2030-01-31")).toBeInTheDocument();

    const rows = screen.getAllByTestId("quote-line");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(within(row).getByText(VENDOR_CONFIRMED_LABEL)).toBeInTheDocument();
    }

    expect(screen.getByText("Line history")).toBeInTheDocument();
    expect(screen.getAllByText(INDICATIVE_ENVELOPE_LABEL)).toHaveLength(2);
    expect(screen.getAllByText("RA666-R")).toHaveLength(2);
    expect(screen.getAllByText("RA666-S")).toHaveLength(2);
    expect(screen.getByText(/^1 U/)).toBeInTheDocument();
    expect(screen.getByText(/^2 U/)).toBeInTheDocument();
    expect(screen.getAllByText(VENDOR_CONFIRMED_LABEL)).toHaveLength(4);

    expect(screen.getByText(money(250000, "AUD"))).toBeInTheDocument();
    expect(screen.getByText(money(25000, "AUD"))).toBeInTheDocument();
    expect(screen.getByText(money(275000, "AUD"))).toBeInTheDocument();
    expect(screen.getByText("GST")).toBeInTheDocument();
    expect(screen.getByText("Subtotal")).toBeInTheDocument();
    expect(screen.getByText("Total")).toBeInTheDocument();
  });

  it("renders no cost value even when the fixture carries one", async () => {
    scenario({ quote: quoteView({ lines: [line(1, "confirmed", { costMinor: 987654 }), line(2, "confirmed")] }) });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);
    expect(screen.queryByText(money(987654, "AUD"))).toBeNull();
  });

  it("shows Indicative on an unconfirmed line and no history for an RFQ with no source", async () => {
    scenario({
      quote: quoteView({
        firmness: "indicative", firmnessReasons: [], lineHistory: [],
        lines: [line(1, "indicative")],
      }),
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    const rows = screen.getAllByTestId("quote-line");
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText(INDICATIVE_PRICE_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(VENDOR_CONFIRMED_LABEL)).toBeNull();
    expect(screen.queryByText(INDICATIVE_ENVELOPE_LABEL)).toBeNull();
    expect(screen.queryByText("Line history")).toBeNull();
  });

  it("keeps the root test id in the loading and unauthenticated states", async () => {
    scenario({ authPending: true });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    expect(screen.getByTestId("buyer-quote-view")).toBeInTheDocument();
    expect(screen.getByText("Checking your session…")).toBeInTheDocument();
    cleanup();

    scenario({ auth: false });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    expect(await screen.findByText("Sign in to view this quote.")).toBeInTheDocument();
    expect(screen.getByTestId("buyer-quote-view")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
  });

  it("renders Quote not found on 404 under the root test id", async () => {
    scenario({ quoteStatus: 404 });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    expect(await screen.findByText("Quote not found")).toBeInTheDocument();
    expect(screen.getByTestId("buyer-quote-view")).toBeInTheDocument();
    expect(screen.queryByText("Sign in to view this quote.")).toBeNull();
  });

  it("renders exactly one action, Accept quote, for an issued firm quote", async () => {
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);
    expect(screen.getByTestId("buyer-quote-view")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName("Accept quote");
    expect(document.body.textContent ?? "").not.toMatch(/signed/i);
  });

  it("renders no button for an indicative quote", async () => {
    scenario({ quote: quoteView({ firmness: "indicative", firmnessReasons: ["line_unconfirmed"] }) });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders no button in the seller's view", async () => {
    scenario({ quote: quoteView({ viewer: "seller" }) });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("posts the accept once with credentials and no body, and disables the button while pending", async () => {
    scenario({ acceptPending: true });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
    const pending = await screen.findByRole("button", { name: "Accepting…" });
    expect(pending).toBeDisabled();

    const acceptCalls = fetchMock.mock.calls.filter(
      ([url]) => String(url) === `/api/v1/quotes/${QUOTE_ID}/accept`,
    );
    expect(acceptCalls).toHaveLength(1);
    const init = acceptCalls[0][1] as RequestInit;
    expect(init).toEqual({ method: "POST", credentials: "include" });
    expect(Object.prototype.hasOwnProperty.call(init, "body")).toBe(false);
  });

  it("on 200 shows the accepted status and files the copy from the server view", async () => {
    const view = acceptedView();
    scenario({
      accept: { status: 200, body: { success: true, result: { quote: view, acceptedAt: ACCEPTED_AT } } },
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
    expect(await screen.findByText("Status: accepted")).toBeInTheDocument();

    expect(pdfMock).toHaveBeenCalledTimes(1);
    const element = pdfMock.mock.calls[0][0] as {
      props: { quote: QuoteView; acceptedAt: string | null };
    };
    expect(element.props.quote).toEqual(view);
    expect(element.props.quote.status).toBe("accepted");
    expect(element.props.acceptedAt).toBe(ACCEPTED_AT);

    expect(saveMock).toHaveBeenCalledTimes(1);
    const saved = saveMock.mock.calls[0][0] as Record<string, unknown>;
    expect(saved).toMatchObject({
      docType: "QUOTE_RESPONSE",
      status: "S3",
      projectId: PROJECT_ID,
      title: `Accepted quote — ${QUOTE_ID}`,
    });
    expect(saved.pdfBlob).toBeInstanceOf(Blob);

    const link = await screen.findByRole("link", { name: "Download accepted quote" });
    expect(link).toHaveAttribute(
      "href",
      `/api/v1/doc-register/${SAVED.docRegisterId}/download?projectId=${PROJECT_ID}`,
    );
    expect(document.body.textContent ?? "").not.toMatch(/signed/i);
  });

  it("on 409 shows the server's message and files nothing", async () => {
    scenario({
      accept: {
        status: 409,
        body: { success: false, error: { type: "validation_error", message: "This quote is not firm" } },
      },
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This quote is not firm");
    expect(screen.getByText("Status: issued")).toBeInTheDocument();
    expect(pdfMock).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(document.body.textContent ?? "").not.toMatch(/signed/i);
  });

  it("when the filing fails shows the sentence and the retry button, and logs once", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    saveMock.mockRejectedValue(new Error("Upload failed"));
    scenario({
      accept: {
        status: 200,
        body: { success: true, result: { quote: acceptedView(), acceptedAt: ACCEPTED_AT } },
      },
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
    expect(
      await screen.findByText("The quote is accepted. Its document was not saved: Upload failed"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save to project documents" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Download accepted quote" })).toBeNull();

    const logged = errorSpy.mock.calls
      .map(([line]) => {
        try {
          return JSON.parse(String(line)) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((entry): entry is Record<string, unknown> =>
        entry !== null && entry.event === "accepted_quote_file_failed");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toEqual({
      event: "accepted_quote_file_failed",
      quoteId: QUOTE_ID,
      error: "Upload failed",
    });
    expect(document.body.textContent ?? "").not.toMatch(/signed/i);
  });

  it("after a reload shows the project link and files a copy with no acceptedAt", async () => {
    scenario({ quote: acceptedView() });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    const projectLink = screen.getByRole("link", { name: "Project documents" });
    expect(projectLink).toHaveAttribute("href", `/projects/${PROJECT_ID}`);
    expect(screen.queryByRole("link", { name: "Download accepted quote" })).toBeNull();
    const saveButton = screen.getByRole("button", { name: "Save to project documents" });

    fireEvent.click(saveButton);
    await screen.findByRole("link", { name: "Download accepted quote" });
    expect(saveMock).toHaveBeenCalledTimes(1);
    const element = pdfMock.mock.calls[0][0] as { props: { acceptedAt: string | null } };
    expect(element.props.acceptedAt).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(/signed/i);
  });

  it("fetches the quote with credentials and no-store once authenticated", async () => {
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/quotes/${QUOTE_ID}`, {
      credentials: "include",
      cache: "no-store",
    });
    expect(quoteCalls()).toHaveLength(1);
  });

  it("shows the pending waiting sentence for an accepted quote", async () => {
    scenario({ quote: acceptedView(), letterStatus: letterBody(letterStatus()) });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    expect(await screen.findByTestId("letter-waiting")).toHaveTextContent(
      "Waiting for the supplier to agree to clause 7.",
    );
  });

  it("shows 'we emailed the supplier' only for a sent status", async () => {
    scenario({
      quote: acceptedView(),
      letterStatus: letterBody(letterStatus({ vendorEmail: "sent" })),
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    expect(await screen.findByTestId("letter-waiting")).toHaveTextContent(
      "We emailed the supplier.",
    );
  });

  it("shows the retry sentence, never 'we emailed', for a failed status", async () => {
    scenario({
      quote: acceptedView(),
      letterStatus: letterBody(letterStatus({ vendorEmail: "failed", vendorEmailAttempts: 1 })),
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    const waiting = await screen.findByTestId("letter-waiting");
    expect(waiting).toHaveTextContent("We could not email the supplier yet; we will retry.");
    expect(waiting.textContent).not.toContain("We emailed the supplier.");
  });

  it("shows the support sentence for a failed_final status", async () => {
    scenario({
      quote: acceptedView(),
      letterStatus: letterBody(letterStatus({ vendorEmail: "failed_final", vendorEmailAttempts: 3 })),
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    expect(await screen.findByTestId("letter-waiting")).toHaveTextContent(
      "We could not email the supplier. Please contact eBatt support.",
    );
  });

  it("shows the lapse sentence for a lapsed status", async () => {
    scenario({
      quote: acceptedView(),
      letterStatus: letterBody(letterStatus({ lapsed: true })),
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    expect(await screen.findByTestId("letter-waiting")).toHaveTextContent(
      "This letter has lapsed; the supplier can no longer agree to clause 7.",
    );
  });

  it("shows the agreement sentence once the supplier has agreed", async () => {
    scenario({
      quote: acceptedView(),
      letterStatus: letterBody(
        letterStatus({
          vendorAgreedAt: "2026-11-09T09:00:00.000Z",
          agreedByName: "Sam Seller",
          agreedByTitle: "Director",
        }),
      ),
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    expect(await screen.findByTestId("letter-waiting")).toHaveTextContent(
      "Clause 7 agreed for the Supplier by Sam Seller, Director",
    );
  });

  it("renders no waiting copy when the status read is not 200", async () => {
    scenario({
      quote: acceptedView(),
      letterStatus: { status: 404, body: { success: false, error: { message: "Not found" } } },
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);

    // Two reads on an accepted q_ page: BuyerQuoteView's waiting sentence and
    // AcceptQuoteControl's letter-path hook (EBATT-878 Sprint 1).
    await waitFor(() => expect(letterStatusCalls()).toHaveLength(2));
    expect(screen.queryByTestId("letter-waiting")).toBeNull();
  });

  it("never names the seller-cost or provenance fields in its source", () => {
    const source = readFileSync(
      join(process.cwd(), "src/components/quotes/BuyerQuoteView.tsx"),
      "utf-8",
    );
    expect(source).not.toMatch(/costMinor|sourcedFromLineId/);
  });

  it("keeps the accept control free of cost/provenance names and static renderer imports", () => {
    const source = readFileSync(
      join(process.cwd(), "src/components/quotes/AcceptQuoteControl.tsx"),
      "utf-8",
    );
    expect(source).not.toMatch(/costMinor|sourcedFromLineId/);
    expect(source).not.toMatch(/from "@react-pdf\/renderer"/);
  });

  it("7: mounts the charge panel for an RFQ-linked quote and skips it for a legacy quote", async () => {
    const RFQ_ID = "22222222-2222-2222-2222-222222222222";
    scenario({
      chargeRead: {
        status: 200,
        body: {
          success: true,
          result: {
            available: true,
            vendorDisplayName: "RA EC 903",
            viewer: "buyer",
            charge: null,
          },
        },
      },
    });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);
    expect(await screen.findByTestId("buyer-charge-panel")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url]) => String(url) === `/api/v1/engineering-charges?rfqId=${RFQ_ID}`,
      ),
    ).toBe(true);

    cleanup();
    fetchMock.mockClear();
    scenario({ quote: quoteView({ rfqId: null }) });
    render(<BuyerQuoteView quoteId={QUOTE_ID} />);
    await screen.findByText(`Quote ${QUOTE_ID}`);
    expect(screen.queryByTestId("buyer-charge-panel")).toBeNull();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/v1/engineering-charges?")),
    ).toBe(false);
  });
});

describe("FirmnessBadge (EBATT-666 Sprint 4)", () => {
  it("renders Firm price and no reasons when firm", () => {
    render(<FirmnessBadge firmness="firm" reasons={["line_unconfirmed"]} />);
    expect(screen.getByText(FIRM_PRICE_LABEL)).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("renders Indicative and every reason, never Firm price, when indicative", () => {
    render(<FirmnessBadge firmness="indicative" reasons={["line_unconfirmed", "valid_until_passed"]} />);
    expect(screen.getByText(INDICATIVE_PRICE_LABEL)).toBeInTheDocument();
    expect(screen.getByText(FIRMNESS_REASON_LABELS.line_unconfirmed)).toBeInTheDocument();
    expect(screen.getByText(FIRMNESS_REASON_LABELS.valid_until_passed)).toBeInTheDocument();
    expect(screen.queryByText(FIRM_PRICE_LABEL)).toBeNull();
  });
});
