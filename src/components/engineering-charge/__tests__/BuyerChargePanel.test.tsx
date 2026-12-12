// @vitest-environment jsdom
/**
 * EBATT-903 Sprint 4 — BuyerChargePanel (plan §C4.6, cases 1–8 with §0 A1's amendments).
 *
 * Only `fetch`, `useAuthCheck`, `next/navigation` and `next/link` are stubbed; the real copy
 * constants, `QUOTE_WRITE_ROLES` and panel run. The stub routes by URL: the charge GET, the orgs
 * GET and the create POST. Case 2 pins A2 (a hidden panel issues one GET and never reads the org);
 * cases 3 and 6 are the A1-amended vectors; case 8 mounts the real `QuoteDetailClient`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const RFQ = "rfq-903";
const NAME = "RA EC 903";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: RFQ }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/quotes/${RFQ}`,
}));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u-buyer", email: "buyer@e2e.invalid", role: "owner" },
    isAuthenticated: true,
  }),
}));

import BuyerChargePanel from "@/components/engineering-charge/BuyerChargePanel";
import QuoteDetailClient from "@/components/quotes/QuoteDetailClient";
import { BUYER_COPY, CHARGE_ERRORS, ENGINEERING_CHARGE_WORDING_VERSION, formatChargeAmount } from "@/lib/engineering-charge/copy";
import type { BuyerChargeView } from "@/lib/engineering-charge/view";

function charge(overrides: Partial<BuyerChargeView> = {}): BuyerChargeView {
  return {
    id: "charge-1",
    rfqId: RFQ,
    status: "requested",
    vendorDisplayName: NAME,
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
    ...overrides,
  };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

function buyerRead(chargeValue: BuyerChargeView | null, available = true): Response {
  return jsonResponse({
    success: true,
    result: { available, vendorDisplayName: NAME, viewer: "buyer", charge: chargeValue },
  });
}

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

interface Stubs {
  role?: string | null;
  chargeGet?: () => Response;
  org?: () => Response;
  create?: () => Response;
  action?: () => Response;
}

function stubFetch(stubs: Stubs = {}): { mock: ReturnType<typeof vi.fn>; calls: Call[] } {
  const calls: Call[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === "/api/v1/orgs/current") {
      return stubs.org
        ? stubs.org()
        : jsonResponse({ success: true, result: { membershipRole: stubs.role ?? "owner" } });
    }
    if (method === "POST" && url === "/api/v1/engineering-charges") {
      return stubs.create
        ? stubs.create()
        : jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
    }
    if (method === "POST" && (url.endsWith("/decline") || url.endsWith("/accept"))) {
      return stubs.action
        ? stubs.action()
        : jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
    }
    if (url.startsWith("/api/v1/engineering-charges?")) {
      return stubs.chargeGet ? stubs.chargeGet() : buyerRead(null);
    }
    return jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
  });
  vi.stubGlobal("fetch", mock);
  return { mock, calls };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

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

describe("BuyerChargePanel", () => {
  it("1: renders S-1, S-2, S-4 and S-3 for a writable buyer with no charge", async () => {
    const { calls } = stubFetch({ chargeGet: () => buyerRead(null) });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);

    expect(screen.getByTestId("buyer-charge-panel")).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.heading(NAME))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.intro(NAME))).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: BUYER_COPY.askButton(NAME) })).toBeInTheDocument();
    expect(screen.getByLabelText(BUYER_COPY.noteLabel(NAME))).toBeInTheDocument();
  });

  it("2: A2 — renders nothing, and reads no org, when unavailable, a vendor or a failed GET", async () => {
    const unavailable = stubFetch({
      chargeGet: () => buyerRead(charge(), false),
    });
    const first = render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(unavailable.calls);
    expect(first.container.firstChild).toBeNull();
    expect(unavailable.calls.filter((c) => c.url.startsWith("/api/v1/engineering-charges?"))).toHaveLength(1);
    expect(unavailable.calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(false);

    cleanup();
    vi.unstubAllGlobals();
    const vendor = stubFetch({
      chargeGet: () => jsonResponse({
        success: true,
        result: { available: true, viewer: "vendor", charge: charge() },
      }),
    });
    const second = render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(vendor.calls);
    expect(second.container.firstChild).toBeNull();
    expect(vendor.calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(false);

    cleanup();
    vi.unstubAllGlobals();
    const failed = stubFetch({
      chargeGet: () => jsonResponse({ success: false, error: { message: "Not found" } }, false, 404),
    });
    const third = render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(failed.calls);
    expect(third.container.firstChild).toBeNull();
    expect(failed.calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(false);
  });

  it("3: A1 — a viewer sees S-1/S-2 and no S-3/S-4", async () => {
    const { calls } = stubFetch({ chargeGet: () => buyerRead(null), role: "viewer" });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(true));
    await settle();

    expect(screen.getByText(BUYER_COPY.heading(NAME))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.intro(NAME))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: BUYER_COPY.askButton(NAME) })).toBeNull();
    expect(screen.queryByLabelText(BUYER_COPY.noteLabel(NAME))).toBeNull();
  });

  it("4: POSTs the trimmed note or just the rfqId, and a 201 shows S-5", async () => {
    const { calls } = stubFetch({
      chargeGet: () => buyerRead(null),
      create: () => jsonResponse({ success: true, result: { charge: charge() } }, true, 201),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);
    const note = await screen.findByLabelText(BUYER_COPY.noteLabel(NAME));
    fireEvent.change(note, { target: { value: "  Please quote firmly  " } });
    fireEvent.click(screen.getByRole("button", { name: BUYER_COPY.askButton(NAME) }));

    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({ rfqId: RFQ, note: "Please quote firmly" });
    expect(await screen.findByText(BUYER_COPY.requested(NAME, "2026-01-01"))).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    const blank = stubFetch({
      chargeGet: () => buyerRead(null),
      create: () => jsonResponse({ success: false }, false, 500),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(blank.calls);
    fireEvent.click(await screen.findByRole("button", { name: BUYER_COPY.askButton(NAME) }));
    await waitFor(() => expect(blank.calls.some((c) => c.method === "POST")).toBe(true));
    expect(blank.calls.find((c) => c.method === "POST")?.body).toEqual({ rfqId: RFQ });
  });

  it("5: a 409 request shows X-3 and reloads the charge read", async () => {
    const { calls } = stubFetch({
      chargeGet: () => buyerRead(null),
      create: () => jsonResponse(
        { success: false, error: { message: CHARGE_ERRORS.state } },
        false,
        409,
      ),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);
    fireEvent.click(await screen.findByRole("button", { name: BUYER_COPY.askButton(NAME) }));

    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.state);
    await waitFor(() =>
      expect(calls.filter((c) => c.url.startsWith("/api/v1/engineering-charges?"))).toHaveLength(2),
    );
  });

  it("6: A1 — requested shows S-5; offered shows S-6/S-7/S-21 and the offer controls", async () => {
    const requested = stubFetch({
      chargeGet: () => buyerRead(charge({ status: "requested", createdAt: "2026-02-02T00:00:00Z" })),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(requested.calls);
    expect(await screen.findByText(BUYER_COPY.requested(NAME, "2026-02-02"))).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    const offered = stubFetch({
      chargeGet: () => buyerRead(charge({ status: "offered", amountMinor: 150000, currency: "AUD" })),
    });
    const second = render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(offered.calls);
    await waitFor(() => expect(offered.calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(true));
    await settle();
    const amount = formatChargeAmount(150000, "AUD");
    expect(second.getByText(BUYER_COPY.offered(NAME, amount))).toBeInTheDocument();
    expect(second.getByText(BUYER_COPY.nonRefundable(NAME))).toBeInTheDocument();
    expect(second.getByText(BUYER_COPY.creditPromise(NAME, amount))).toBeInTheDocument();
    expect(second.getByLabelText(BUYER_COPY.consent(NAME))).toBeInTheDocument();
    expect(second.getByRole("button", { name: BUYER_COPY.acceptButton(amount) })).toBeInTheDocument();
    expect(second.getByRole("button", { name: BUYER_COPY.declineButton })).toBeInTheDocument();
  });

  it("7: a failed org read leaves canWrite false and still renders the read", async () => {
    const { calls } = stubFetch({
      chargeGet: () => buyerRead(null),
      org: () => jsonResponse({ success: false }, false, 500),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(true));
    await settle();

    expect(screen.getByText(BUYER_COPY.heading(NAME))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.intro(NAME))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: BUYER_COPY.askButton(NAME) })).toBeNull();
    expect(screen.queryByLabelText(BUYER_COPY.noteLabel(NAME))).toBeNull();
  });

  it("8: mounts inside the real QuoteDetailClient with the RFQ id", async () => {
    const urls: string[] = [];
    const mountFetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      urls.push(url);
      if (url === `/api/v1/quotes/${RFQ}`) {
        return jsonResponse({
          success: true,
          result: { quote: makeQuote(), responses: [], workflowId: null },
        });
      }
      if (url === `/api/v1/quotes/${RFQ}/schedules`) {
        return jsonResponse({ success: true, result: { schedules: [] } });
      }
      if (url.startsWith("/api/v1/engineering-charges?")) return buyerRead(null);
      if (url === "/api/v1/orgs/current") {
        return jsonResponse({ success: true, result: { membershipRole: "owner" } });
      }
      return jsonResponse({ success: false, error: { message: "not found" } }, false, 404);
    });
    vi.stubGlobal("fetch", mountFetch);

    render(<QuoteDetailClient />);

    expect(await screen.findByTestId("buyer-charge-panel")).toBeInTheDocument();
    expect(urls.some((url) => url === `/api/v1/engineering-charges?rfqId=${RFQ}`)).toBe(true);
  });

  it("9: delegates an accepted charge to BuyerChargeStatus with S-12, S-7 and S-20", async () => {
    const amount = formatChargeAmount(123456, "AUD");
    const { calls } = stubFetch({
      chargeGet: () => buyerRead(charge({
        status: "accepted",
        acceptedAmountMinor: 123456,
        acceptedCurrency: "AUD",
        acceptedAt: "2026-03-03T00:00:00Z",
      })),
    });
    const view = render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);

    expect(
      await screen.findByText(BUYER_COPY.accepted(NAME, amount, "2026-03-03")),
    ).toBeInTheDocument();
    expect(view.getByText(BUYER_COPY.nonRefundable(NAME))).toBeInTheDocument();
    expect(view.getByText(BUYER_COPY.disputes(NAME))).toBeInTheDocument();
    expect(screen.queryByText(/engineering charge for this design/)).toBeNull();
  });

  it("10: an owner withdraws a requested charge, POSTs action=withdraw and reloads to S-18", async () => {
    let reads = 0;
    const { calls } = stubFetch({
      chargeGet: () => {
        reads += 1;
        return reads === 1
          ? buyerRead(charge({ status: "requested", createdAt: "2026-02-02T00:00:00Z" }))
          : buyerRead(charge({ status: "withdrawn", updatedAt: "2026-02-03T00:00:00Z" }));
      },
      action: () => jsonResponse({ success: true, result: { charge: charge({ status: "withdrawn" }) } }),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);

    fireEvent.click(await screen.findByRole("button", { name: BUYER_COPY.withdrawButton }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("/api/v1/engineering-charges/charge-1/decline");
    expect(post?.body).toEqual({ action: "withdraw" });
    expect(await screen.findByText(BUYER_COPY.withdrawn("2026-02-03"))).toBeInTheDocument();
  });

  it("11: an offered charge for a viewer shows S-6/S-7/S-21 and no offer controls", async () => {
    const { calls } = stubFetch({
      role: "viewer",
      chargeGet: () => buyerRead(charge({ status: "offered", amountMinor: 150000, currency: "AUD" })),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(true));
    await settle();

    const amount = formatChargeAmount(150000, "AUD");
    expect(screen.getByText(BUYER_COPY.offered(NAME, amount))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.nonRefundable(NAME))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.creditPromise(NAME, amount))).toBeInTheDocument();
    expect(screen.queryByLabelText(BUYER_COPY.consent(NAME))).toBeNull();
    expect(screen.queryByRole("button", { name: BUYER_COPY.acceptButton(amount) })).toBeNull();
    expect(screen.queryByRole("button", { name: BUYER_COPY.declineButton })).toBeNull();
  });

  it("12: accepting an offer POSTs the exact body and renders S-12 without a second charge GET", async () => {
    const amount = formatChargeAmount(150000, "AUD");
    const { calls } = stubFetch({
      chargeGet: () => buyerRead(charge({ status: "offered", amountMinor: 150000, currency: "AUD" })),
      action: () => jsonResponse({
        success: true,
        result: {
          viewer: "buyer",
          charge: charge({
            status: "accepted",
            acceptedAmountMinor: 150000,
            acceptedCurrency: "AUD",
            acceptedAt: "2026-03-03T00:00:00Z",
          }),
        },
      }),
    });
    render(<BuyerChargePanel rfqId={RFQ} />);
    await awaitChargeRead(calls);
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/orgs/current")).toBe(true));
    await settle();

    fireEvent.click(screen.getByLabelText(BUYER_COPY.consent(NAME)));
    fireEvent.click(screen.getByRole("button", { name: BUYER_COPY.acceptButton(amount) }));

    await waitFor(() =>
      expect(calls.some((c) => c.url === "/api/v1/engineering-charges/charge-1/accept")).toBe(true),
    );
    expect(calls.find((c) => c.url === "/api/v1/engineering-charges/charge-1/accept")?.body).toEqual({
      amountMinor: 150000,
      currency: "AUD",
      wordingVersion: ENGINEERING_CHARGE_WORDING_VERSION,
      contactConsent: true,
    });
    expect(await screen.findByText(BUYER_COPY.accepted(NAME, amount, "2026-03-03"))).toBeInTheDocument();
    expect(calls.filter((c) => c.url.startsWith("/api/v1/engineering-charges?"))).toHaveLength(1);
  });
});

function makeQuote(): Record<string, unknown> {
  return {
    id: RFQ,
    title: "EBATT-903 test RFQ",
    status: "sent",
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
    projectId: "pc-903",
  };
}
