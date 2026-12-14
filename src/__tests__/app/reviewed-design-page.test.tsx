// @vitest-environment jsdom
/**
 * EBATT-882 Sprint 3 — `/reviewed-design` page, form and offer gate.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";

const mocks = vi.hoisted(() => ({
  getDesignReviewOffer: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: (): never => {
    const err = new Error(NOT_FOUND_DIGEST) as Error & { digest?: string };
    err.digest = NOT_FOUND_DIGEST;
    throw err;
  },
}));

vi.mock("@/lib/design-review/offer", () => ({
  getDesignReviewOffer: (...args: unknown[]) => mocks.getDesignReviewOffer(...args),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import ReviewedDesignPage, { generateMetadata } from "@/app/reviewed-design/page";
import ReviewedDesignForm from "@/components/design-review/ReviewedDesignForm";
import { DESIGN_REVIEW_TERMS } from "@/lib/design-review/terms";

const ON_SALE = {
  onSale: true,
  reason: null,
  priceMinor: 12345,
  currency: "USD" as const,
  termsVersion: "terms@1",
};

afterEach(() => {
  cleanup();
  mocks.getDesignReviewOffer.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function tickTerms(): void {
  fireEvent.click(
    screen.getByRole("checkbox", { name: /i accept the terms \(version terms@1\)/i }),
  );
}

describe("ReviewedDesignPage metadata", () => {
  it("should declare only the page canonical (amendment A5)", async () => {
    expect(await generateMetadata()).toEqual({
      alternates: { canonical: "https://ebatt.ai/reviewed-design" },
    });
  });
});

describe("ReviewedDesignPage offer gate", () => {
  it.each(["switched_off", "terms_draft", "price_unset"] as const)(
    "throws the 404 digest and renders nothing when the offer reason is %s",
    (reason) => {
      mocks.getDesignReviewOffer.mockReturnValue({
        onSale: false,
        reason,
        priceMinor: null,
        currency: "USD",
        termsVersion: "draft-0",
      });
      expect(() => render(<ReviewedDesignPage />)).toThrow(NOT_FOUND_DIGEST);
      expect(screen.queryByText(/US\$/)).not.toBeInTheDocument();
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    },
  );

  it("renders the owner-set price, the draft terms and the form when on sale", () => {
    mocks.getDesignReviewOffer.mockReturnValue(ON_SALE);
    render(<ReviewedDesignPage />);

    expect(screen.getAllByText(/US\$123\.45/).length).toBeGreaterThan(0);
    for (const section of DESIGN_REVIEW_TERMS.sections) {
      expect(screen.getByRole("heading", { name: section.heading })).toBeInTheDocument();
    }
    expect(screen.getByRole("combobox", { name: /scope/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /request review/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /buy|pay/i })).not.toBeInTheDocument();
    expect(document.querySelector(".stripe, [data-stripe]")).toBeNull();
  });
});

describe("ReviewedDesignForm", () => {
  it("renders the scope options, bounded notes and a disabled submit until the terms are accepted", () => {
    render(<ReviewedDesignForm priceLabel="US$123.45" termsVersion="terms@1" />);

    const select = screen.getByRole("combobox", { name: /scope/i });
    expect(select).toHaveTextContent("One system");
    expect(select).toHaveTextContent("More than one system");

    const notes = screen.getByLabelText(/notes \(optional\)/i) as HTMLTextAreaElement;
    expect(notes.maxLength).toBe(2000);

    expect(
      screen.getByRole("checkbox", { name: /i accept the terms \(version terms@1\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /request review/i })).toBeDisabled();
    tickTerms();
    expect(screen.getByRole("button", { name: /request review/i })).toBeEnabled();
  });

  it("posts scope, termsAccepted true and optional notes, then shows the 201 order reference", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 201,
      json: async () => ({ success: true, result: { orderId: "dro_test" } }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewedDesignForm priceLabel="US$123.45" termsVersion="terms@1" />);
    tickTerms();
    fireEvent.change(screen.getByLabelText(/notes \(optional\)/i), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));

    expect(await screen.findByText("Order received. Reference: dro_test.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/design-reviews");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual({
      scope: "single_system",
      termsAccepted: true,
      notes: "x",
    });
  });

  it("shows the not-available message on 404 and no confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 404, json: async () => ({}) }));

    render(<ReviewedDesignForm priceLabel="US$123.45" termsVersion="terms@1" />);
    tickTerms();
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This offer is not available.");
    expect(screen.queryByText(/order received/i)).not.toBeInTheDocument();
  });

  it("asks the visitor to sign in on 401 and no confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 401, json: async () => ({}) }));

    render(<ReviewedDesignForm priceLabel="US$123.45" termsVersion="terms@1" />);
    tickTerms();
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Please sign in to place an order.");
    expect(screen.queryByText(/order received/i)).not.toBeInTheDocument();
  });

  it("does not confirm a 201 that carries no order id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ status: 201, json: async () => ({ success: true, result: {} }) }),
    );

    render(<ReviewedDesignForm priceLabel="US$123.45" termsVersion="terms@1" />);
    tickTerms();
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not place the order.");
    expect(screen.queryByText(/order received/i)).not.toBeInTheDocument();
  });
});

