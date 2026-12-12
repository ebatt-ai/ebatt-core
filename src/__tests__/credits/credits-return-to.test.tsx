// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import CreditsPageClient from "@/app/credits/CreditsPageClient";

/**
 * EBATT-338 Sprint 4 — the `returnTo` back-link on the credits page (the
 * receiving end of the S3 checkout button's `/credits?returnTo=/projects/{id}`
 * deep-link). Mirrors the `credits-page-client.test.tsx` (EBATT-210) harness:
 * jsdom, a mocked balance fetch, and `Object.defineProperty(window,"location")`
 * to drive `window.location.search`. The open-redirect guard is asserted by the
 * three off-origin cases (protocol-relative, absolute, backslash-relative).
 */
describe("CreditsPageClient returnTo back-link (EBATT-338 Sprint 4)", () => {
  let originalLocation: Location;

  beforeEach(() => {
    vi.clearAllMocks();
    originalLocation = window.location;
    // A resolved balance so the balance-load useEffect does not throw. Awaiting
    // "0 credits" in each case guarantees the (synchronous, non-awaited) returnTo
    // effect has already run before we assert on the link's presence/absence.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, balance: { total_credits: 0 } }),
      }),
    );
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  function setSearch(search: string): void {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, search },
    });
  }

  it("renders the back-link for a same-origin relative returnTo", async () => {
    setSearch("?returnTo=/projects/abc-123");
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByTestId("credits-return-link")).toBeInTheDocument(),
    );
    const link = screen.getByTestId("credits-return-link");
    expect(link).toHaveAttribute("href", "/projects/abc-123");
    expect(link).toHaveTextContent(/back to your project/i);
  });

  it("renders no back-link when returnTo is absent", async () => {
    setSearch("");
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/0 credits/i)).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("credits-return-link")).toBeNull();
  });

  it("rejects a protocol-relative returnTo (//evil.com) — no link", async () => {
    setSearch("?returnTo=//evil.com");
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/0 credits/i)).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("credits-return-link")).toBeNull();
  });

  it("rejects an absolute returnTo (https://evil.com) — no link", async () => {
    setSearch("?returnTo=https://evil.com");
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/0 credits/i)).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("credits-return-link")).toBeNull();
  });

  it("rejects a backslash protocol-relative returnTo (/\\evil.com) — no link", async () => {
    setSearch("?returnTo=/\\evil.com");
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/0 credits/i)).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("credits-return-link")).toBeNull();
  });

  it("rejects a control-char-injection returnTo (/%09/evil.com → //evil.com) — no link", async () => {
    // URLSearchParams decodes %09 to a literal tab: raw becomes '/\t/evil.com'.
    // Prefix-scanning passes it (char[1] is a tab, not a slash), but the browser
    // strips the tab at navigation time → '//evil.com' → off-origin. The
    // resolve-and-verify guard resolves it off-origin and rejects it.
    setSearch("?returnTo=/%09/evil.com");
    render(<CreditsPageClient />);
    await waitFor(() =>
      expect(screen.getByText(/0 credits/i)).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("credits-return-link")).toBeNull();
  });
});
