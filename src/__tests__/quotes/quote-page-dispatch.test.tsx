/**
 * EBATT-666 Sprint 4 — `/quotes/[id]` dispatch (spec §4.7, test 1).
 *
 * The page is a server component, so both children are stubbed and the returned element is
 * inspected without rendering. Proves `q_` ids go to `BuyerQuoteView`, every other id stays on
 * the EBATT-664 `QuoteDetailClient`, and the page's metadata/dynamic exports are unchanged.
 */
import { describe, it, expect, vi } from "vitest";

const { buyerMock, legacyMock } = vi.hoisted(() => ({
  buyerMock: vi.fn((_props: { quoteId: string }) => null),
  legacyMock: vi.fn(() => null),
}));

vi.mock("@/components/quotes/BuyerQuoteView", () => ({ default: buyerMock }));
vi.mock("@/components/quotes/QuoteDetailClient", () => ({ default: legacyMock }));
// EBATT-895 Sprint 3: the page now imports the server-only brand module for generateMetadata.
vi.mock("@/lib/tenant/brand", () => ({
  getRequestTenantBrand: async () => ({
    tenantId: "ebatt",
    displayName: "eBatt.ai",
    productName: null,
    logoUrl: null,
    primaryColorHex: null,
  }),
  brandPageMetadata: (page: unknown) => page,
}));

import QuoteDetailPage, { dynamic, generateMetadata } from "@/app/quotes/[id]/page";

interface ElementProps { quoteId?: string }
const propsOf = (el: { props: unknown }): ElementProps => el.props as ElementProps;

describe("QuoteDetailPage dispatch (EBATT-666 Sprint 4)", () => {
  it("renders BuyerQuoteView with the q_ id", async () => {
    const el = await QuoteDetailPage({ params: Promise.resolve({ id: "q_abc" }) });
    expect(el.type).toBe(buyerMock);
    expect(propsOf(el).quoteId).toBe("q_abc");
  });

  it("keeps the legacy detail page for an RFQ uuid", async () => {
    const el = await QuoteDetailPage({
      params: Promise.resolve({ id: "22222222-2222-2222-2222-222222222222" }),
    });
    expect(el.type).toBe(legacyMock);
    expect(propsOf(el).quoteId).toBeUndefined();
  });

  it("keeps noindex robots metadata and force-dynamic rendering", async () => {
    const metadata = await generateMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(dynamic).toBe("force-dynamic");
  });
});
