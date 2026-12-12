// @vitest-environment jsdom
/**
 * VendorLeadsInbox tests (EBATT-229b Sprint 1, spec §8.1.A):
 * 1. Anonymisation regression guard — pre-unlock rows expose no contact info.
 * 2. Unlock button POSTs to right URL with credentials:'include'.
 * 3. 200 success — row expands with parsed contact_details_json.
 * 4. 402 — toast shows "Insufficient credits"; row stays collapsed.
 * 5. 409 (already_unlocked) — row expands using returned lead, no error toast.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import VendorLeadsInbox from "@/components/vendor-listings/VendorLeadsInbox";
import type { VendorLeadSummary } from "@/lib/vendor-listings/types";

const baseLead: VendorLeadSummary = {
  id: "lead-abc-123",
  vendor_id: 1,
  trigger_type: "calculator_match",
  system_spec_json: JSON.stringify({ pv_kw: 5, battery_kwh: 10 }),
  location_summary_json: JSON.stringify({ country: "NZ", region: "NI", suburb: "Auckland" }),
  status: "new",
  created_at: 1715000000,
  viewed_at: null,
  contacted_at: null,
  unlocked_at: null,
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("VendorLeadsInbox", () => {
  beforeEach(() => { vi.restoreAllMocks(); });
  afterEach(() => { cleanup(); });

  it("renders no contact info pre-unlock (anonymisation regression guard)", () => {
    render(<VendorLeadsInbox initialLeads={[baseLead]} manufacturerId={1} />);
    expect(screen.getByText(/Auckland/i)).toBeInTheDocument();
    expect(screen.getByText(/5 kWp PV/i)).toBeInTheDocument();
    const dom = document.body.textContent ?? "";
    expect(dom.toLowerCase()).not.toContain("phone");
    expect(dom.toLowerCase()).not.toContain("email");
    expect(dom).not.toContain("@");
    expect(dom.toLowerCase()).not.toContain("[at]");
    expect(dom.toLowerCase()).not.toContain("message");
  });

  it("Unlock button POSTs to /api/v1/vendor-leads/<id>/unlock with credentials:'include'", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ success: true, result: { lead: { ...baseLead, contact_details_json: null }, creditsRemaining: 4 } }, 200));
    render(<VendorLeadsInbox initialLeads={[baseLead]} manufacturerId={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Unlock for 1 credit/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/vendor-leads/lead-abc-123/unlock",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
  });

  it("200 success expands row with parsed contact_details_json", async () => {
    const fullRow = {
      ...baseLead,
      user_id: null,
      contact_preference: "email" as const,
      contact_details_json: JSON.stringify({ name: "Jane", email: "jane@ex.com", phone: "021-555", message: "Call me" }),
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ success: true, result: { lead: fullRow, creditsRemaining: 4 } }, 200),
    );
    render(<VendorLeadsInbox initialLeads={[baseLead]} manufacturerId={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Unlock for 1 credit/i }));
    await waitFor(() => expect(screen.getByText("Jane")).toBeInTheDocument());
    expect(screen.getByText("jane@ex.com")).toBeInTheDocument();
    expect(screen.getByText("021-555")).toBeInTheDocument();
    expect(screen.getByText("Call me")).toBeInTheDocument();
  });

  it("402 shows 'Insufficient credits' toast and row stays collapsed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ success: false, error: { type: "validation_error", message: "insufficient_credits" } }, 402),
    );
    render(<VendorLeadsInbox initialLeads={[baseLead]} manufacturerId={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Unlock for 1 credit/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent ?? "").toMatch(/Insufficient credits/i);
    expect(screen.queryByText(/jane@ex\.com/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/021-555/)).not.toBeInTheDocument();
  });

  it("409 already_unlocked expands row with returned lead and no error toast", async () => {
    const fullRow = {
      ...baseLead,
      user_id: null,
      contact_preference: "phone" as const,
      contact_details_json: JSON.stringify({ name: "Bob", phone: "021-999" }),
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ success: true, result: { lead: fullRow, creditsRemaining: 4, alreadyUnlocked: true } }, 409),
    );
    render(<VendorLeadsInbox initialLeads={[baseLead]} manufacturerId={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Unlock for 1 credit/i }));
    await waitFor(() => expect(screen.getByText("Bob")).toBeInTheDocument());
    expect(screen.getByText("021-999")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
