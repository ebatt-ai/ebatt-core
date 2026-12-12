// @vitest-environment jsdom
/**
 * EBATT-903 Sprint 6 — BuyerChargeOffer (plan §C6.6, cases 1–8).
 *
 * Only `onAccept`/`onDecline` are stubbed; the real copy constants and `formatChargeAmount` run.
 * Every expected string is built from `BUYER_COPY`, never a locale literal.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import BuyerChargeOffer from "@/components/engineering-charge/BuyerChargeOffer";
import { BUYER_COPY, CHARGE_ERRORS, formatChargeAmount } from "@/lib/engineering-charge/copy";
import type { BuyerChargeView } from "@/lib/engineering-charge/view";

const NAME = "RA EC 903";

function charge(overrides: Partial<BuyerChargeView> = {}): BuyerChargeView {
  return {
    id: "charge-1",
    rfqId: "rfq-1",
    status: "offered",
    vendorDisplayName: NAME,
    amountMinor: 123456,
    currency: "AUD",
    vendorTerms: "RA terms",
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

function handlers(overrides: {
  onAccept?: (payload: Record<string, unknown>) => Promise<string | null>;
  onDecline?: () => Promise<string | null>;
} = {}) {
  return {
    onAccept: vi.fn<(payload: Record<string, unknown>) => Promise<string | null>>(
      overrides.onAccept ?? (async () => null),
    ),
    onDecline: vi.fn<() => Promise<string | null>>(overrides.onDecline ?? (async () => null)),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("BuyerChargeOffer", () => {
  it("1: renders S-6, S-7, S-21 immediately after S-7, S-8, S-9, S-10 and S-11", () => {
    const { onAccept, onDecline } = handlers();
    render(<BuyerChargeOffer charge={charge()} canWrite onAccept={onAccept} onDecline={onDecline} />);
    const amount = formatChargeAmount(123456, "AUD");

    expect(screen.getByText(BUYER_COPY.offered(NAME, amount))).toBeInTheDocument();
    const nonRefundable = screen.getByText(BUYER_COPY.nonRefundable(NAME));
    expect(nonRefundable.nextElementSibling).toHaveTextContent(BUYER_COPY.creditPromise(NAME, amount));
    expect(screen.getByText(BUYER_COPY.terms(NAME, "RA terms"))).toBeInTheDocument();
    expect(screen.getByLabelText(BUYER_COPY.consent(NAME))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUYER_COPY.acceptButton(amount) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUYER_COPY.declineButton })).toBeInTheDocument();
  });

  it("2: S-10 is disabled before consent; consent plus S-10 sends the exact accept body", async () => {
    const { onAccept, onDecline } = handlers();
    render(<BuyerChargeOffer charge={charge()} canWrite onAccept={onAccept} onDecline={onDecline} />);
    const amount = formatChargeAmount(123456, "AUD");
    const acceptButton = screen.getByRole("button", { name: BUYER_COPY.acceptButton(amount) });
    expect(acceptButton).toBeDisabled();

    fireEvent.click(screen.getByLabelText(BUYER_COPY.consent(NAME)));
    expect(acceptButton).toBeEnabled();
    fireEvent.click(acceptButton);

    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
    expect(onAccept).toHaveBeenCalledWith({
      amountMinor: 123456,
      currency: "AUD",
      wordingVersion: "ec-wording@1",
      contactConsent: true,
    });
  });

  it("3: S-11 calls onDecline with no argument and does not accept", async () => {
    const { onAccept, onDecline } = handlers();
    render(<BuyerChargeOffer charge={charge()} canWrite onAccept={onAccept} onDecline={onDecline} />);

    fireEvent.click(screen.getByRole("button", { name: BUYER_COPY.declineButton }));

    await waitFor(() => expect(onDecline).toHaveBeenCalledTimes(1));
    expect(onDecline).toHaveBeenCalledWith();
    expect(onAccept).not.toHaveBeenCalled();
  });

  it("4: a returned S-19 renders in the alert; a new prop amount still shows after rerender", async () => {
    const { onAccept, onDecline } = handlers({
      onAccept: async () => BUYER_COPY.chargeChanged(NAME),
    });
    const view = render(
      <BuyerChargeOffer charge={charge()} canWrite onAccept={onAccept} onDecline={onDecline} />,
    );
    const firstAmount = formatChargeAmount(123456, "AUD");
    fireEvent.click(screen.getByLabelText(BUYER_COPY.consent(NAME)));
    fireEvent.click(screen.getByRole("button", { name: BUYER_COPY.acceptButton(firstAmount) }));

    expect(await screen.findByRole("alert")).toHaveTextContent(BUYER_COPY.chargeChanged(NAME));

    const secondAmount = formatChargeAmount(654321, "AUD");
    view.rerender(
      <BuyerChargeOffer
        charge={charge({ amountMinor: 654321 })}
        canWrite
        onAccept={onAccept}
        onDecline={onDecline}
      />,
    );
    expect(screen.getByText(BUYER_COPY.offered(NAME, secondAmount))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUYER_COPY.acceptButton(secondAmount) })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(BUYER_COPY.chargeChanged(NAME));
  });

  it("5: a null amount or currency renders X-3 and no accept button", () => {
    const { onAccept, onDecline } = handlers();
    const view = render(
      <BuyerChargeOffer charge={charge({ amountMinor: null })} canWrite onAccept={onAccept} onDecline={onDecline} />,
    );
    expect(view.getByText(CHARGE_ERRORS.state)).toBeInTheDocument();
    expect(view.queryByRole("button", { name: /Accept the/ })).toBeNull();

    view.rerender(
      <BuyerChargeOffer charge={charge({ currency: null })} canWrite onAccept={onAccept} onDecline={onDecline} />,
    );
    expect(view.getByText(CHARGE_ERRORS.state)).toBeInTheDocument();
    expect(view.queryByRole("button", { name: /Accept the/ })).toBeNull();
  });

  it("6: a null vendorTerms renders no S-8 paragraph", () => {
    const { onAccept, onDecline } = handlers();
    render(
      <BuyerChargeOffer
        charge={charge({ vendorTerms: null })}
        canWrite
        onAccept={onAccept}
        onDecline={onDecline}
      />,
    );
    expect(screen.queryByText(BUYER_COPY.terms(NAME, "RA terms"))).toBeNull();
    expect(screen.getByText(BUYER_COPY.offered(NAME, formatChargeAmount(123456, "AUD")))).toBeInTheDocument();
  });

  it("7: a vendor name with an apostrophe is passed through as data", () => {
    const { onAccept, onDecline } = handlers();
    const amount = formatChargeAmount(123456, "AUD");
    render(
      <BuyerChargeOffer
        charge={charge({ vendorDisplayName: "O'Brien" })}
        canWrite
        onAccept={onAccept}
        onDecline={onDecline}
      />,
    );
    expect(screen.getByText(BUYER_COPY.offered("O'Brien", amount))).toBeInTheDocument();
  });

  it("8: a returned X-2 renders unchanged; canWrite false shows no controls", async () => {
    const { onAccept, onDecline } = handlers({ onAccept: async () => CHARGE_ERRORS.role });
    const view = render(
      <BuyerChargeOffer charge={charge()} canWrite onAccept={onAccept} onDecline={onDecline} />,
    );
    const amount = formatChargeAmount(123456, "AUD");
    fireEvent.click(view.getByLabelText(BUYER_COPY.consent(NAME)));
    fireEvent.click(view.getByRole("button", { name: BUYER_COPY.acceptButton(amount) }));
    expect(await view.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.role);

    cleanup();
    render(
      <BuyerChargeOffer charge={charge()} canWrite={false} onAccept={onAccept} onDecline={onDecline} />,
    );
    expect(screen.getByText(BUYER_COPY.offered(NAME, amount))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.nonRefundable(NAME))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.creditPromise(NAME, amount))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.terms(NAME, "RA terms"))).toBeInTheDocument();
    expect(screen.queryByLabelText(BUYER_COPY.consent(NAME))).toBeNull();
    expect(screen.queryByRole("button", { name: BUYER_COPY.acceptButton(amount) })).toBeNull();
    expect(screen.queryByRole("button", { name: BUYER_COPY.declineButton })).toBeNull();
  });
});
