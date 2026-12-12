// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
  fireEvent,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import CreditsPageClient from "@/app/credits/CreditsPageClient";

const TERMS_SENTENCE =
  "I use eBatt.ai for my business, and I agree to the Terms of Service and have read the Privacy Policy";

describe("CreditsPageClient (EBATT-210)", () => {
  let hrefSetter: (v: string) => void;
  let hrefCalls: string[];
  let originalLocation: Location;

  beforeEach(() => {
    vi.clearAllMocks();
    hrefCalls = [];
    hrefSetter = (v: string) => {
      hrefCalls.push(v);
    };
    originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        get href() {
          return "";
        },
        set href(v: string) {
          hrefSetter(v);
        },
      },
    });
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  it("renders the terms acceptance notice above the pack grid with /terms and /privacy links (EBATT-871)", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, balance: { total_credits: 3 } }),
      }),
    );
    render(<CreditsPageClient />);

    // getByText's matcher reads the <p>'s direct text nodes, so the nested anchors
    // do not stop this from selecting the notice itself.
    const notice = screen.getByText(/I use eBatt\.ai for my business/);
    expect(notice.tagName).toBe("P");
    expect(notice.textContent?.replace(/\s+/g, " ").trim()).toBe(TERMS_SENTENCE);

    const terms = within(notice).getByRole("link", { name: "Terms of Service" });
    expect(terms).toHaveAttribute("href", "/terms");
    expect(terms).toHaveAttribute("target", "_blank");
    expect(terms.getAttribute("rel")).toContain("noopener");

    const privacy = within(notice).getByRole("link", { name: "Privacy Policy" });
    expect(privacy).toHaveAttribute("href", "/privacy");
    expect(privacy).toHaveAttribute("target", "_blank");
    expect(privacy.getAttribute("rel")).toContain("noopener");
  });

  it("renders '12 credits' when balance API returns total_credits=12", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, balance: { total_credits: 12 } }),
      }),
    );
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/12 credits/i)).toBeInTheDocument(),
    );
  });

  it("renders '0 credits' when balance object is empty (defensive)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, balance: {} }),
      }),
    );
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/0 credits/i)).toBeInTheDocument(),
    );
  });

  it("clicking starter Buy POSTs {packId:'starter'} and redirects to checkoutUrl", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, balance: { total_credits: 3 } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          checkoutUrl: "https://stripe.test/x",
          sessionId: "cs_test_1",
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/3 credits/i)).toBeInTheDocument(),
    );

    const starterButton = screen.getByRole("button", {
      name: /buy 5 professional reports/i,
    });
    fireEvent.click(starterButton);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/credits/purchase",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ packId: "starter" }),
        }),
      );
    });
    await waitFor(() => expect(hrefCalls).toContain("https://stripe.test/x"));
  });

  it("shows error banner when purchase POST fails; does not redirect; button re-enabled", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, balance: { total_credits: 3 } }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({
          success: false,
          error: "Payment system temporarily unavailable",
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/3 credits/i)).toBeInTheDocument(),
    );
    const starterButton = screen.getByRole("button", {
      name: /buy 5 professional reports/i,
    });
    fireEvent.click(starterButton);

    await waitFor(() =>
      expect(
        screen.getByText(/payment system temporarily unavailable/i),
      ).toBeInTheDocument(),
    );
    expect(hrefCalls).toHaveLength(0);
    expect(starterButton).not.toBeDisabled();
  });

  it("shows 'Could not load balance' when balance fetch rejects; pack grid still renders", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValueOnce(new Error("net down")),
    );
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/could not load balance/i)).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("heading", { name: /^1 Professional Report$/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /^5 Professional Reports$/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /^10 Professional Reports$/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /^25 Professional Reports$/i }),
    ).toBeInTheDocument();
  });
});
