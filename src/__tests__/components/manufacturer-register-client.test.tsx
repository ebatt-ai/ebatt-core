// @vitest-environment jsdom
/**
 * ManufacturerRegisterClient submit-handler tests (BUG-FIX-120).
 *
 * Verifies:
 *   1. Clicking the "Asia Pacific" region checkbox produces a POST body with
 *      regionsServed: ["asia_pacific"] (Zod enum value, NOT the UI label).
 *   2. A 422 response with body.error.details.errors={firstName:["Required"]}
 *      renders the field-level message in the red error banner.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ManufacturerRegisterClient from "@/components/manufacturer/ManufacturerRegisterClient";

const TERMS_SENTENCE =
  "I use eBatt.ai for my business, and I agree to the Terms of Service and have read the Privacy Policy";

// next/navigation: stub useSearchParams so the suspense boundary settles without a real router.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
}));

function fillRequired(): void {
  fireEvent.change(screen.getByLabelText(/Company Name/i), {
    target: { value: "Acme Batteries" },
  });
  fireEvent.change(screen.getByLabelText(/First Name/i), {
    target: { value: "Hans" },
  });
  fireEvent.change(screen.getByLabelText(/Last Name/i), {
    target: { value: "Mueller" },
  });
  fireEvent.change(screen.getByLabelText(/Contact Email/i), {
    target: { value: "sales@acme.com" },
  });
  fireEvent.change(screen.getByLabelText(/^Country/i), {
    target: { value: "Germany" },
  });
}

describe("ManufacturerRegisterClient — submit handler", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the terms acceptance notice above Register with /terms and /privacy links (EBATT-871)", () => {
    render(<ManufacturerRegisterClient />);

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

  it("posts regionsServed with the Zod enum value 'asia_pacific' when the 'Asia Pacific' checkbox is clicked (#124)", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<ManufacturerRegisterClient />);

    fillRequired();

    fireEvent.click(screen.getByLabelText(/Asia Pacific/i));
    fireEvent.click(screen.getByRole("button", { name: /Register/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [, init] = fetchSpy.mock.calls[0];
    const body = JSON.parse(init.body as string);

    expect(body.regionsServed).toEqual(["asia_pacific"]);
    expect(body.regionsServed).not.toContain("Asia Pacific");
  });

  it("renders field-level error text when the API returns 422 with details.errors (#120)", async () => {
    // Must be a real Response: the 422 handler calls res.clone()
    // (ManufacturerRegisterClient.tsx:123), which a plain object literal lacks.
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: {
            type: "validation_error",
            message: "Invalid registration data",
            details: { errors: { firstName: ["Required"] } },
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchSpy);

    render(<ManufacturerRegisterClient />);

    fillRequired();
    fireEvent.click(screen.getByRole("button", { name: /Register/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    // FIELD_LABELS maps firstName -> "First Name" (ManufacturerRegisterClient.tsx:27);
    // the rendered line is `${label}: ${message}`.
    await waitFor(() => {
      expect(screen.getByText(/First Name: Required/)).toBeInTheDocument();
    });
  });
});
