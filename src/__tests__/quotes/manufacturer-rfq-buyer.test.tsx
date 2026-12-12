// @vitest-environment jsdom
/**
 * EBATT-866 Sprint 2: the Buyer section on the manufacturer RFQ detail.
 *
 * Proves: a stored buyer snapshot renders the name and company above Battery Requirements; a
 * legacy/null snapshot renders exactly "Name not given" with no Company row; and the rendered
 * page carries no email address (the snapshot has no contact field).
 * Does NOT prove: the route or the database read (manufacturer-portal.test.ts) or a preview deploy
 * (the spec probe ships in Sprint 3).
 */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/hooks/useMfrAuthCheck", () => ({
  useMfrAuthCheck: () => ({ state: "authenticated" }),
}));

vi.mock("@/components/manufacturer/VendorSchedulesSection", () => ({
  default: () => null,
}));

vi.mock("@/components/manufacturer/ManufacturerResponseForm", () => ({
  default: () => null,
}));

import ManufacturerRfqDetailClient from "@/components/manufacturer/ManufacturerRfqDetailClient";

function makeRfq(overrides: Record<string, unknown> = {}) {
  return {
    id: "rfq-866",
    title: "48 V VRLA battery bank",
    sourceType: "manual",
    chemistry: "VRLA",
    systemVoltage: 48,
    minCapacityAh: 200,
    quantity: 2,
    cellsPerString: 24,
    applicationType: "substation",
    deliveryRegion: "oceania",
    deliveryCountry: "NZ",
    deliveryCity: "Auckland",
    requiredByDate: "2026-06-01",
    urgency: "standard",
    requirementsText: null,
    designConstraintsJson: null,
    quoteStatus: "sent",
    expiresAt: null,
    createdAt: 1767225600,
    buyerName: "Ada Lovelace",
    buyerCompany: "Analytical Engines Ltd",
    junctionStatus: "responded",
    sentAt: 1767225600,
    viewedAt: null,
    ...overrides,
  };
}

function stubFetch(rfq: Record<string, unknown>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, result: { rfq } }),
    }),
  );
}

describe("ManufacturerRfqDetailClient — Buyer section (EBATT-866)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("D1: renders the stored name and company above Battery Requirements", async () => {
    stubFetch(makeRfq());

    render(<ManufacturerRfqDetailClient rfqId="rfq-866" />);

    await waitFor(() => expect(screen.getByText("Buyer")).toBeInTheDocument());
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("Analytical Engines Ltd")).toBeInTheDocument();

    const headings = screen.getAllByRole("heading").map((heading) => heading.textContent);
    expect(headings.indexOf("Buyer")).toBeLessThan(headings.indexOf("Battery Requirements"));
  });

  it("D2: a legacy row shows Name not given, no Company row and no email address", async () => {
    stubFetch(makeRfq({ buyerName: null, buyerCompany: null }));

    render(<ManufacturerRfqDetailClient rfqId="rfq-866" />);

    await waitFor(() => expect(screen.getByText("Name not given")).toBeInTheDocument());
    expect(screen.queryByText("Company")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\S+@\S+/);
  });
});
