// @vitest-environment jsdom
/**
 * EBATT-903 Sprint 5 — BuyerChargeStatus (plan §C5.6, cases 1–6 and 8; test 7 lives in the quote
 * page suite). Only `next/link` is mocked; the real copy constants and formatting run. Every
 * assertion uses the exported constants, so no English literal is pinned here except the S-6
 * absence regex (case 8 checks the source does not inline it).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import BuyerChargeStatus from "@/components/engineering-charge/BuyerChargeStatus";
import { BUYER_COPY, CHARGE_ERRORS, formatChargeAmount } from "@/lib/engineering-charge/copy";
import type { BuyerChargeView } from "@/lib/engineering-charge/view";

const NAME = "RA EC 903";

function charge(overrides: Partial<BuyerChargeView> = {}): BuyerChargeView {
  return {
    id: "charge-1",
    rfqId: "rfq-903",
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

function renderStatus(
  overrides: Partial<BuyerChargeView> = {},
  canWrite = true,
  onWithdraw: () => Promise<string | null> = async () => null,
): ReturnType<typeof render> {
  return render(
    <BuyerChargeStatus charge={charge(overrides)} canWrite={canWrite} onWithdraw={onWithdraw} />,
  );
}

afterEach(cleanup);

describe("BuyerChargeStatus", () => {
  it("1: requested shows S-5 with the created date and S-11a; waived shows S-13 and S-11a; neither S-7", () => {
    renderStatus({ status: "requested", createdAt: "2026-02-02T00:00:00Z" });
    expect(screen.getByText(BUYER_COPY.requested(NAME, "2026-02-02"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUYER_COPY.withdrawButton })).toBeInTheDocument();
    expect(screen.queryByText(BUYER_COPY.nonRefundable(NAME))).toBeNull();

    cleanup();
    renderStatus({ status: "waived" });
    expect(screen.getByText(BUYER_COPY.waived(NAME))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUYER_COPY.withdrawButton })).toBeInTheDocument();
    expect(screen.queryByText(BUYER_COPY.nonRefundable(NAME))).toBeNull();
  });

  it("2: accepted shows S-12, S-7 and S-20; received shows S-14, S-7 and S-20", () => {
    const amount = formatChargeAmount(123456, "AUD");
    renderStatus({
      status: "accepted",
      acceptedAmountMinor: 123456,
      acceptedCurrency: "AUD",
      acceptedAt: "2026-03-03T00:00:00Z",
    });
    expect(screen.getByText(BUYER_COPY.accepted(NAME, amount, "2026-03-03"))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.nonRefundable(NAME))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.disputes(NAME))).toBeInTheDocument();

    cleanup();
    renderStatus({
      status: "received",
      receivedAmountMinor: 123456,
      receivedCurrency: "AUD",
      receivedAt: "2026-04-04T00:00:00Z",
    });
    expect(screen.getByText(BUYER_COPY.received(NAME, "2026-04-04"))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.nonRefundable(NAME))).toBeInTheDocument();
    expect(screen.getByText(BUYER_COPY.disputes(NAME))).toBeInTheDocument();
  });

  it("3: delivered shows S-15, the quote link and S-23 only when both credit fields are set", () => {
    renderStatus({
      status: "delivered",
      updatedAt: "2026-05-05T00:00:00Z",
      deliveredQuoteId: "q_delivered",
      creditedAmountMinor: 123456,
      creditedCurrency: "AUD",
    });
    expect(screen.getByText(BUYER_COPY.delivered(NAME, "2026-05-05"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: BUYER_COPY.deliveredLink })).toHaveAttribute(
      "href",
      "/quotes/q_delivered",
    );
    expect(
      screen.getByText(BUYER_COPY.creditApplied(NAME, formatChargeAmount(123456, "AUD"))),
    ).toBeInTheDocument();

    cleanup();
    renderStatus({
      status: "delivered",
      updatedAt: "2026-05-05T00:00:00Z",
      deliveredQuoteId: "q_delivered",
    });
    expect(screen.getByRole("link", { name: BUYER_COPY.deliveredLink })).toBeInTheDocument();
    expect(screen.queryByText(/credited on this quote/)).toBeNull();
  });

  it("4: vendor_closed shows S-16 with the note; declined shows S-17; withdrawn shows S-18", () => {
    renderStatus({
      status: "vendor_closed",
      updatedAt: "2026-06-06T00:00:00Z",
      closedNote: "Scope changed",
    });
    expect(screen.getByText(BUYER_COPY.vendorClosed(NAME, "2026-06-06", "Scope changed"))).toBeInTheDocument();

    cleanup();
    renderStatus({ status: "declined", updatedAt: "2026-07-07T00:00:00Z" });
    expect(screen.getByText(BUYER_COPY.declined("2026-07-07"))).toBeInTheDocument();

    cleanup();
    renderStatus({ status: "withdrawn", updatedAt: "2026-08-08T00:00:00Z" });
    expect(screen.getByText(BUYER_COPY.withdrawn("2026-08-08"))).toBeInTheDocument();
  });

  it("5: withdraw calls onWithdraw; a message is an alert; a null message is silent; a viewer has no button", async () => {
    const onWithdraw = vi.fn(async () => CHARGE_ERRORS.state);
    renderStatus({ status: "requested" }, true, onWithdraw);
    fireEvent.click(screen.getByRole("button", { name: BUYER_COPY.withdrawButton }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.state);
    expect(onWithdraw).toHaveBeenCalledTimes(1);

    cleanup();
    const silent = vi.fn(async () => null);
    renderStatus({ status: "requested" }, true, silent);
    fireEvent.click(screen.getByRole("button", { name: BUYER_COPY.withdrawButton }));
    await waitFor(() => expect(silent).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();

    cleanup();
    renderStatus({ status: "requested" }, false);
    expect(screen.queryByRole("button", { name: BUYER_COPY.withdrawButton })).toBeNull();
  });

  it("6: delivered, declined, withdrawn and vendor_closed render no button", () => {
    for (const status of ["delivered", "declined", "withdrawn", "vendor_closed"] as const) {
      renderStatus({ status, deliveredQuoteId: "q_delivered" });
      expect(screen.queryByRole("button")).toBeNull();
      cleanup();
    }
  });

  it("8: the source uses BUYER_COPY and never inlines S-6", () => {
    const source = readFileSync(
      join(process.cwd(), "src/components/engineering-charge/BuyerChargeStatus.tsx"),
      "utf-8",
    );
    expect(source).toContain("BUYER_COPY.");
    expect(source).not.toMatch(/[A-Za-z]'s engineering charge for this design/);
  });
});
