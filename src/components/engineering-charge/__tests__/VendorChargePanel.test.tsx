// @vitest-environment jsdom
/**
 * EBATT-901 Sprint 5 — VendorChargePanel (plan §C.4, cases 1–6 plus the A5 vectors).
 *
 * Only `fetch` and `useAuthCheck` are stubbed; the real copy constants and `parseMajorToMinor` run.
 * The stub routes by URL: the orgs GET, the charge GET, the defaults GET and the offer/waive POSTs.
 * Case 2 pins A2 (a vendor read with `charge: null` renders nothing); case 5 pins A5 (a
 * non-parseable amount shows X-5 and sends nothing).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import VendorChargePanel from "@/components/engineering-charge/VendorChargePanel";
import { CHARGE_ERRORS, VENDOR_COPY, formatChargeAmount } from "@/lib/engineering-charge/copy";
import type { VendorChargeView } from "@/lib/engineering-charge/view";

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u-vendor", email: "vendor@e2e.invalid", role: "manufacturer" },
    isAuthenticated: true,
  }),
}));

function charge(overrides: Partial<VendorChargeView> = {}): VendorChargeView {
  return {
    id: "charge-1",
    rfqId: "rfq-1",
    status: "requested",
    vendorDisplayName: "RA EC 902",
    amountMinor: null,
    currency: null,
    vendorTerms: null,
    acceptedAmountMinor: null,
    acceptedCurrency: null,
    acceptedAt: null,
    receivedAmountMinor: null,
    receivedCurrency: null,
    receivedAt: null,
    deliveredQuoteId: null,
    creditedAmountMinor: null,
    creditedCurrency: null,
    closedNote: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    buyerNote: "Please quote firm",
    waiverBasis: null,
    waiverNote: null,
    buyer: { buyerName: null, buyerCompany: null },
    buyerContactEmail: null,
    siteId: "site-1",
    ...overrides,
  };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

interface Stubs {
  role?: string | null;
  chargeGet?: () => Response;
  defaults?: () => Response;
  offer?: () => Response;
  waive?: () => Response;
  progress?: () => Response;
}

function stubFetch(stubs: Stubs = {}): { mock: ReturnType<typeof vi.fn>; calls: Call[] } {
  const calls: Call[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === "/api/v1/orgs/current") {
      return jsonResponse({ success: true, result: { membershipRole: stubs.role ?? "owner" } });
    }
    if (url.startsWith("/api/v1/engineering-charges/defaults")) {
      return stubs.defaults ? stubs.defaults() : jsonResponse({ success: true, result: { defaults: null } });
    }
    if (url.startsWith("/api/v1/engineering-charges?")) {
      return stubs.chargeGet
        ? stubs.chargeGet()
        : jsonResponse({ success: true, result: { viewer: "vendor", charge: charge() } });
    }
    if (method === "POST" && url.endsWith("/offer")) {
      return stubs.offer ? stubs.offer() : jsonResponse({ success: false }, false, 500);
    }
    if (method === "POST" && url.endsWith("/waive")) {
      return stubs.waive ? stubs.waive() : jsonResponse({ success: false }, false, 500);
    }
    if (method === "POST" && url.endsWith("/progress")) {
      return stubs.progress ? stubs.progress() : jsonResponse({ success: false }, false, 500);
    }
    return jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
  });
  vi.stubGlobal("fetch", mock);
  return { mock, calls };
}

/** One macrotask plus a microtask turn: enough for an immediate stub response to settle. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Waits until the panel has issued the charge GET, so a "renders nothing" assertion is meaningful. */
async function awaitChargeRead(calls: Call[]): Promise<void> {
  await waitFor(() =>
    expect(calls.some((call) => call.url.startsWith("/api/v1/engineering-charges?"))).toBe(true),
  );
  await settle();
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("VendorChargePanel", () => {
  it("renders nothing when the charge GET is 404 or the viewer is the buyer", async () => {
    const notFound = stubFetch({ chargeGet: () => jsonResponse({ success: false }, false, 404) });
    const first = render(<VendorChargePanel rfqId="rfq-1" />);
    await awaitChargeRead(notFound.calls);
    expect(first.container.firstChild).toBeNull();

    cleanup();
    vi.unstubAllGlobals();
    const buyer = stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "buyer", charge: charge() } }),
    });
    const second = render(<VendorChargePanel rfqId="rfq-1" />);
    await awaitChargeRead(buyer.calls);
    expect(second.container.firstChild).toBeNull();
  });

  it("A2: renders nothing for a vendor read whose charge is null", async () => {
    const { calls } = stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: null } }),
    });
    const { container } = render(<VendorChargePanel rfqId="rfq-1" />);
    await awaitChargeRead(calls);
    expect(container.firstChild).toBeNull();
  });

  it("renders V-2 with the fallback name, the buyer note and the prefilled default", async () => {
    const { calls } = stubFetch({
      defaults: () => jsonResponse({
        success: true,
        result: {
          defaults: {
            siteId: "site-1", amountMinor: 123456, currency: "AUD", vendorTerms: null,
            updatedAt: "2026-01-01T00:00:00Z",
          },
        },
      }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    await screen.findByText(VENDOR_COPY.requested("Name not given", "2026-01-01"));
    expect(screen.getByText("Please quote firm")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("1234.56")).toBeInTheDocument();
    expect(screen.getByLabelText(VENDOR_COPY.currencyLabel)).toHaveValue("AUD");
    expect(screen.getByRole("button", { name: VENDOR_COPY.sendButton })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: VENDOR_COPY.waiveButton })).toBeInTheDocument();
    expect(calls.some((call) => call.url === "/api/v1/engineering-charges/defaults?siteId=site-1")).toBe(true);
  });

  it("renders V-2 and the note but no form for a member", async () => {
    const { calls } = stubFetch({ role: "member" });
    render(<VendorChargePanel rfqId="rfq-1" />);

    await screen.findByText(VENDOR_COPY.requested("Name not given", "2026-01-01"));
    expect(screen.getByText("Please quote firm")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: VENDOR_COPY.sendButton })).toBeNull();
    expect(screen.queryByRole("button", { name: VENDOR_COPY.waiveButton })).toBeNull();
    expect(screen.queryByLabelText(VENDOR_COPY.chargeLabel)).toBeNull();
    expect(calls.some((call) => call.url.startsWith("/api/v1/engineering-charges/defaults"))).toBe(false);
  });

  it("POSTs the offer payload and replaces the amount with the returned charge", async () => {
    const returned = charge({
      status: "offered", amountMinor: 200000, currency: "AUD", vendorTerms: "RA terms",
      updatedAt: "2026-01-02T00:00:00Z",
    });
    const { calls } = stubFetch({
      offer: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: returned } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    fireEvent.change(await screen.findByLabelText(VENDOR_COPY.chargeLabel), { target: { value: "1234.56" } });
    fireEvent.change(screen.getByLabelText(VENDOR_COPY.currencyLabel), { target: { value: "AUD" } });
    fireEvent.change(screen.getByLabelText(VENDOR_COPY.termsLabel), { target: { value: "RA terms" } });
    fireEvent.click(screen.getByRole("button", { name: VENDOR_COPY.sendButton }));

    await waitFor(() =>
      expect(calls.some((call) => call.url === "/api/v1/engineering-charges/charge-1/offer")).toBe(true),
    );
    expect(calls.find((call) => call.url === "/api/v1/engineering-charges/charge-1/offer")?.body)
      .toEqual({ amountMinor: 123456, currency: "AUD", terms: "RA terms" });
    await waitFor(() => expect(screen.getByLabelText(VENDOR_COPY.chargeLabel)).toHaveValue("2000.00"));
  });

  it("A5: an unparseable amount shows X-5 and POSTs nothing", async () => {
    const { calls } = stubFetch();
    render(<VendorChargePanel rfqId="rfq-1" />);

    fireEvent.change(await screen.findByLabelText(VENDOR_COPY.chargeLabel), { target: { value: "1e3" } });
    fireEvent.change(screen.getByLabelText(VENDOR_COPY.currencyLabel), { target: { value: "AUD" } });
    fireEvent.click(screen.getByRole("button", { name: VENDOR_COPY.sendButton }));

    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.body);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("POSTs the waiver payload and renders X-3 on a 409", async () => {
    const { calls } = stubFetch({ waive: () => jsonResponse({ success: false }, false, 409) });
    render(<VendorChargePanel rfqId="rfq-1" />);

    await screen.findByLabelText(VENDOR_COPY.chargeLabel);
    fireEvent.change(screen.getByLabelText(VENDOR_COPY.waiverBasisLabel), { target: { value: "relationship" } });
    fireEvent.change(screen.getByLabelText(VENDOR_COPY.waiverNoteLabel), { target: { value: "RA waiver note" } });
    fireEvent.click(screen.getByRole("button", { name: VENDOR_COPY.waiveButton }));

    await waitFor(() =>
      expect(calls.some((call) => call.url === "/api/v1/engineering-charges/charge-1/waive")).toBe(true),
    );
    expect(calls.find((call) => call.url === "/api/v1/engineering-charges/charge-1/waive")?.body)
      .toEqual({ basis: "relationship", note: "RA waiver note" });
    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.state);
  });

  it("9: accepted shows V-9 with amount, date and email; V-10 only for a writer", async () => {
    const accepted = charge({
      status: "accepted",
      amountMinor: 123456,
      currency: "AUD",
      acceptedAmountMinor: 123456,
      acceptedCurrency: "AUD",
      acceptedAt: "2026-03-03T00:00:00Z",
      buyerContactEmail: "buyer@e2e.invalid",
    });
    const v9 = VENDOR_COPY.accepted(formatChargeAmount(123456, "AUD"), "2026-03-03", "buyer@e2e.invalid");
    const admin = stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: accepted } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);
    expect(await screen.findByText(v9)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: VENDOR_COPY.receivedButton })).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    stubFetch({
      role: "member",
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: accepted } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);
    expect(await screen.findByText(v9)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: VENDOR_COPY.receivedButton })).toBeNull();
    expect(admin.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("10: V-10 POSTs received and the returned received view removes V-10", async () => {
    const accepted = charge({
      status: "accepted",
      amountMinor: 123456,
      currency: "AUD",
      acceptedAmountMinor: 123456,
      acceptedCurrency: "AUD",
      acceptedAt: "2026-03-03T00:00:00Z",
      buyerContactEmail: "buyer@e2e.invalid",
    });
    const received = charge({
      ...accepted,
      status: "received",
      receivedAmountMinor: 123456,
      receivedCurrency: "AUD",
      receivedAt: "2026-03-04T00:00:00Z",
    });
    const { calls } = stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: accepted } }),
      progress: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: received } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    fireEvent.click(await screen.findByRole("button", { name: VENDOR_COPY.receivedButton }));
    await waitFor(() =>
      expect(calls.some((call) => call.url === "/api/v1/engineering-charges/charge-1/progress")).toBe(true),
    );
    expect(calls.find((call) => call.url === "/api/v1/engineering-charges/charge-1/progress")?.body)
      .toEqual({ step: "received" });
    expect(screen.getByText(
      VENDOR_COPY.accepted(formatChargeAmount(123456, "AUD"), "2026-03-03", "buyer@e2e.invalid"),
    )).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: VENDOR_COPY.receivedButton })).toBeNull(),
    );
  });

  it("11: received still shows V-9 and no V-10", async () => {
    stubFetch({
      chargeGet: () => jsonResponse({
        success: true,
        result: {
          viewer: "vendor",
          charge: charge({
            status: "received",
            acceptedAmountMinor: 123456,
            acceptedCurrency: "AUD",
            acceptedAt: "2026-03-03T00:00:00Z",
            buyerContactEmail: "buyer@e2e.invalid",
          }),
        },
      }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    expect(await screen.findByText(
      VENDOR_COPY.accepted(formatChargeAmount(123456, "AUD"), "2026-03-03", "buyer@e2e.invalid"),
    )).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: VENDOR_COPY.receivedButton })).toBeNull();
  });

  it("12: a blank close note sends nothing; a typed note POSTs closed and removes the form", async () => {
    const closed = charge({ status: "vendor_closed", closedNote: "RA close note" });
    const { calls } = stubFetch({
      progress: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: closed } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    const note = await screen.findByLabelText(VENDOR_COPY.closeNoteLabel);
    const close = screen.getByRole("button", { name: VENDOR_COPY.closeLabel });
    expect(close).toBeDisabled();
    fireEvent.click(close);
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    fireEvent.change(note, { target: { value: "RA close note" } });
    expect(close).toBeEnabled();
    fireEvent.click(close);
    await waitFor(() =>
      expect(calls.some((call) => call.url === "/api/v1/engineering-charges/charge-1/progress")).toBe(true),
    );
    expect(calls.find((call) => call.url === "/api/v1/engineering-charges/charge-1/progress")?.body)
      .toEqual({ step: "closed", note: "RA close note" });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: VENDOR_COPY.closeLabel })).toBeNull(),
    );
  });

  it("13: a member or viewer sees neither V-10 nor the close form; a buyer read renders nothing", async () => {
    for (const role of ["member", "viewer"]) {
      const { calls } = stubFetch({ role });
      const view = render(<VendorChargePanel rfqId="rfq-1" />);
      await screen.findByText(VENDOR_COPY.requested("Name not given", "2026-01-01"));
      expect(screen.queryByRole("button", { name: VENDOR_COPY.receivedButton })).toBeNull();
      expect(screen.queryByLabelText(VENDOR_COPY.closeNoteLabel)).toBeNull();
      expect(screen.queryByRole("button", { name: VENDOR_COPY.closeLabel })).toBeNull();
      expect(calls.some((call) => call.method === "POST")).toBe(false);
      view.unmount();
      vi.unstubAllGlobals();
    }

    const buyer = stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "buyer", charge: charge() } }),
    });
    const last = render(<VendorChargePanel rfqId="rfq-1" />);
    await awaitChargeRead(buyer.calls);
    expect(last.container.firstChild).toBeNull();
  });

  it("14: a 409 on receipt or close shows X-3 and leaves the control present", async () => {
    const accepted = charge({
      status: "accepted",
      acceptedAmountMinor: 123456,
      acceptedCurrency: "AUD",
      acceptedAt: "2026-03-03T00:00:00Z",
      buyerContactEmail: "buyer@e2e.invalid",
    });
    stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: accepted } }),
      progress: () => jsonResponse(
        { success: false, error: { message: CHARGE_ERRORS.state } }, false, 409,
      ),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);
    fireEvent.click(await screen.findByRole("button", { name: VENDOR_COPY.receivedButton }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.state);
    expect(screen.getByRole("button", { name: VENDOR_COPY.receivedButton })).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    stubFetch({
      progress: () => jsonResponse(
        { success: false, error: { message: CHARGE_ERRORS.state } }, false, 409,
      ),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);
    fireEvent.change(await screen.findByLabelText(VENDOR_COPY.closeNoteLabel), {
      target: { value: "RA close note" },
    });
    fireEvent.click(screen.getByRole("button", { name: VENDOR_COPY.closeLabel }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.state);
    expect(screen.getByRole("button", { name: VENDOR_COPY.closeLabel })).toBeInTheDocument();
  });
});

describe("VendorChargePanel — delivery (EBATT-905)", () => {
  it("16: received shows V-16 and V-11 for a writer", async () => {
    const received = charge({
      status: "received",
      acceptedAmountMinor: 123456,
      acceptedCurrency: "AUD",
      acceptedAt: "2026-03-03T00:00:00Z",
      receivedAmountMinor: 123456,
      receivedCurrency: "AUD",
      receivedAt: "2026-03-04T00:00:00Z",
      buyerContactEmail: "buyer@e2e.invalid",
    });
    stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: received } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    expect(await screen.findByText(
      VENDOR_COPY.creditNotice(formatChargeAmount(123456, "AUD")),
    )).toBeInTheDocument();
    expect(screen.getByLabelText(VENDOR_COPY.deliverLabel)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: VENDOR_COPY.deliverButton })).toBeInTheDocument();
  });

  it("17: waived shows V-11 but not V-16; a member sees neither control", async () => {
    const waived = charge({ status: "waived" });
    stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: waived } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    expect(await screen.findByLabelText(VENDOR_COPY.deliverLabel)).toBeInTheDocument();
    expect(screen.queryByText(/Every quote you create/)).toBeNull();

    cleanup();
    vi.unstubAllGlobals();
    stubFetch({
      role: "member",
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: waived } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);
    expect(await screen.findByText(VENDOR_COPY.heading)).toBeInTheDocument();
    await settle();
    expect(screen.queryByLabelText(VENDOR_COPY.deliverLabel)).toBeNull();
    expect(screen.queryByRole("button", { name: VENDOR_COPY.deliverButton })).toBeNull();
  });

  it("18: a 409 credit_missing keeps the form and shows X-6; a 200 replaces and hides it", async () => {
    const received = charge({
      status: "received",
      receivedAmountMinor: 123456,
      receivedCurrency: "AUD",
    });
    const { calls } = stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: received } }),
      progress: () => jsonResponse(
        { success: false, error: { message: CHARGE_ERRORS.creditMissing } }, false, 409,
      ),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    fireEvent.change(await screen.findByLabelText(VENDOR_COPY.deliverLabel), {
      target: { value: " q_1 " },
    });
    fireEvent.click(screen.getByRole("button", { name: VENDOR_COPY.deliverButton }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.creditMissing);
    expect(screen.getByLabelText(VENDOR_COPY.deliverLabel)).toBeInTheDocument();
    expect(calls.find((call) => call.url === "/api/v1/engineering-charges/charge-1/progress")?.body)
      .toEqual({ step: "delivered", quoteId: "q_1" });

    cleanup();
    vi.unstubAllGlobals();
    const delivered = charge({
      status: "delivered",
      receivedAmountMinor: 123456,
      receivedCurrency: "AUD",
      deliveredQuoteId: "q_1",
    });
    stubFetch({
      chargeGet: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: received } }),
      progress: () => jsonResponse({ success: true, result: { viewer: "vendor", charge: delivered } }),
    });
    render(<VendorChargePanel rfqId="rfq-1" />);

    fireEvent.change(await screen.findByLabelText(VENDOR_COPY.deliverLabel), {
      target: { value: "q_1" },
    });
    fireEvent.click(screen.getByRole("button", { name: VENDOR_COPY.deliverButton }));
    await waitFor(() => expect(screen.queryByLabelText(VENDOR_COPY.deliverLabel)).toBeNull());
    expect(screen.queryByRole("button", { name: VENDOR_COPY.deliverButton })).toBeNull();
  });
});
