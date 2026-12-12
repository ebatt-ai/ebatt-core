// @vitest-environment jsdom
/**
 * EBATT-659 (MT-P1A-S2) Sprint 4: A1's buyer-facing copy follows routing.
 *
 * Renders the two components directly (the `Pill.test.tsx` / `project-route-boundaries.test.tsx`
 * pattern). The §8.A probe is API-only, so this suite is the automated pin that an owner-routed
 * site names the site owner and never says "matched manufacturers", while the platform copy is
 * unchanged and the unknown-routing state stays neutral (plan drift 3).
 *
 * LIMIT: component-level only. It does not exercise the fetch calls or a real browser session.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { RfqRoutingBlock } from "@/lib/quotes/routing";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import QuoteMatchPreview from "@/components/quotes/QuoteMatchPreview";
import QuoteSubmitSection from "@/components/quotes/QuoteSubmitSection";

const OWNER: RfqRoutingBlock = {
  mode: "owner_only",
  inviteeOrgId: "org_kereru",
  reason: "site_owner",
  siteOwnerName: "Kereru Power",
  publisherName: null,
};
// EBATT-679 Sprint 4: an RFQ that names a published standard system goes to its publisher.
const PUBLISHER: RfqRoutingBlock = {
  mode: "publisher_routed",
  inviteeOrgId: "org_kereru",
  reason: "selected_publisher",
  siteOwnerName: null,
  publisherName: "Kereru Power",
};
const PLATFORM: RfqRoutingBlock = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
  siteOwnerName: null,
  publisherName: null,
};
const EMPTY_MATCHES = { matches: [], totalCandidates: 0, filtersSummary: "…" };
const MATCHED = /matched manufacturers/i;

afterEach(() => cleanup());

describe("EBATT-659 Sprint 4 — A1 routing copy", () => {
  it("1: the owner-routed match preview names the site owner and never claims matches", () => {
    const { container } = render(
      <QuoteMatchPreview matchResults={EMPTY_MATCHES} loading={false} isDraft routing={OWNER} />,
    );
    const text = container.textContent ?? "";

    expect(text).toContain("Kereru Power");
    expect(text).toContain("site owner");
    expect(text).not.toMatch(MATCHED);
    // The empty-match claim ("No manufacturers matched") is the false copy A1 removes.
    expect(text).not.toMatch(/no manufacturers matched/i);
  });

  it("2: the owner-routed submit panel sends to the site owner by name", () => {
    const { container } = render(
      <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={OWNER} />,
    );
    const text = container.textContent ?? "";

    expect(screen.getByRole("button", { name: "Send to Kereru Power" })).toBeInTheDocument();
    expect(text).toContain("the site owner for this site");
    expect(text).not.toMatch(MATCHED);
  });

  it("3: the platform submit copy is unchanged", () => {
    const { container } = render(
      <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={PLATFORM} />,
    );
    const text = container.textContent ?? "";

    expect(screen.getByRole("button", { name: "Send to Manufacturers" })).toBeInTheDocument();
    expect(text).toContain("Submitting sends your request to matched manufacturers.");
  });

  it("4: while routing is unknown the panel stays neutral", () => {
    const { container } = render(
      <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={null} />,
    );
    const text = container.textContent ?? "";

    expect(screen.getByRole("button", { name: "Submit Request" })).toBeInTheDocument();
    expect(text).not.toMatch(MATCHED);
    expect(text).toContain("Submitting sends your request for routing.");
  });

  it("5: a reloaded submitted quote with unknown routing never claims matches", () => {
    // B1: submitRouting is session state and GET /api/v1/quotes/:id carries no routing, so after a
    // reload an owner-routed submitted quote arrives here with routing null and no match fetch.
    const { container } = render(
      <QuoteMatchPreview matchResults={null} loading={false} isDraft={false} routing={null} />,
    );
    const text = container.textContent ?? "";

    expect(text).not.toMatch(MATCHED);
    expect(screen.getByRole("heading", { name: "Request Routing" })).toBeInTheDocument();
  });

  it("6: the platform match heading is unchanged once the block is known", () => {
    const { container } = render(
      <QuoteMatchPreview matchResults={EMPTY_MATCHES} loading={false} isDraft={false} routing={PLATFORM} />,
    );

    expect(screen.getByRole("heading", { name: "Matched Manufacturers" })).toBeInTheDocument();
    expect(container.textContent ?? "").not.toContain("Request Routing");
  });

  it("7: a draft with unknown routing is neutral while the match loads", () => {
    // L1: the block arrives one fetch after mount; do not claim a manufacturer match before it does.
    const { container } = render(
      <QuoteMatchPreview matchResults={null} loading isDraft routing={null} />,
    );
    const text = container.textContent ?? "";

    expect(text).not.toMatch(MATCHED);
    expect(text).not.toContain("Manufacturer Match Preview");
    expect(screen.getByRole("heading", { name: "Request Routing" })).toBeInTheDocument();
  });

  it("8: the draft publisher preview names the publisher and never claims matches", () => {
    const { container } = render(
      <QuoteMatchPreview matchResults={EMPTY_MATCHES} loading={false} isDraft routing={PUBLISHER} />,
    );
    const text = container.textContent ?? "";

    expect(screen.getByRole("heading", { name: "Publisher Routing" })).toBeInTheDocument();
    expect(text).toContain("Kereru Power");
    expect(text).toContain("the publisher of the selected standard system");
    expect(text).not.toMatch(MATCHED);
    expect(text).not.toMatch(/no manufacturers matched/i);
  });

  it("9: a submitted publisher-routed quote is headed 'Routed to the Publisher'", () => {
    render(
      <QuoteMatchPreview matchResults={EMPTY_MATCHES} loading={false} isDraft={false} routing={PUBLISHER} />,
    );

    expect(screen.getByRole("heading", { name: "Routed to the Publisher" })).toBeInTheDocument();
  });

  it("10: a submitted publisher-routed quote with no match data shows no match placeholder", () => {
    const { container } = render(
      <QuoteMatchPreview matchResults={null} loading={false} isDraft={false} routing={PUBLISHER} />,
    );
    const text = container.textContent ?? "";

    expect(text).not.toContain("Match data not available.");
    expect(text).not.toContain("% match");
    expect(text).not.toContain("Loading matches");
  });

  it("11: the publisher-routed submit panel sends to the publisher by name", () => {
    const { container } = render(
      <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={PUBLISHER} />,
    );
    const text = container.textContent ?? "";

    expect(screen.getByRole("button", { name: "Send to Kereru Power" })).toBeInTheDocument();
    expect(text).toContain("the publisher of the selected standard system");
    expect(text).not.toMatch(MATCHED);
  });

  it("12: a publisher block with no recorded name falls back to 'the publisher', never 'undefined'", () => {
    const unnamed: RfqRoutingBlock = { ...PUBLISHER, publisherName: null };
    const { container } = render(
      <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={unnamed} />,
    );
    const text = container.textContent ?? "";

    expect(screen.getByRole("button", { name: "Send to the publisher" })).toBeInTheDocument();
    expect(text).toContain("sends this request to the publisher, the publisher of the selected standard system");
    expect(text).not.toContain("undefined");
    expect(text).not.toContain("null");
  });
});

describe("EBATT-684 Sprint 6 — derived submit copy", () => {
  const PLATFORM_SENTENCE =
    "Submitting sends your request to matched manufacturers. You cannot edit after submission.";

  it("5: a platform block with a derived publisher names it and keeps the manufacturers button", () => {
    const derived: RfqRoutingBlock = { ...PLATFORM, derivedPublisherName: "Kereru Power" };
    const { container } = render(
      <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={derived} />,
    );

    expect(screen.getByRole("button", { name: "Send to Manufacturers" })).toBeInTheDocument();
    expect(container.textContent ?? "").toContain(
      "Submitting sends your request to matched manufacturers and to Kereru Power, the publisher of the standard system this design started from. You cannot edit after submission.",
    );
  });

  it("6: a null or absent derived publisher leaves the platform copy byte-equal", () => {
    for (const routing of [{ ...PLATFORM, derivedPublisherName: null }, PLATFORM]) {
      const { container } = render(
        <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={routing} />,
      );
      const text = container.textContent ?? "";

      expect(text).toContain(PLATFORM_SENTENCE);
      expect(text).not.toContain("this design started from");
      cleanup();
    }
  });
});

describe("EBATT-866 Sprint 1 — buyer identity notice on every routing branch", () => {
  const NOTICE =
    "Recipients may see your name and company. We do not show them your email, phone or address unless you accept their quote.";
  const branches: Array<[string, RfqRoutingBlock | null]> = [
    ["owner", OWNER],
    ["publisher", PUBLISHER],
    ["derived", { ...PLATFORM, derivedPublisherName: "Kereru Power" }],
    ["platform", PLATFORM],
    ["unknown", null],
  ];

  it.each(branches)("renders the exact notice on the %s branch", (_name, routing) => {
    const { container } = render(
      <QuoteSubmitSection quoteId="qr_1" onSubmitted={() => undefined} routing={routing} />,
    );

    expect(container.textContent ?? "").toContain(NOTICE);
  });
});
