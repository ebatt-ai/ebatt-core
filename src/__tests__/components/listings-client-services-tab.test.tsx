// @vitest-environment jsdom
/**
 * ListingsClient — services-tab wiring tests (EBATT-231 Sprint 7, spec §8.1):
 * (a) services tab swap
 * (b) header button label changes on tab switch
 * (c) '+ New service' opens VendorServiceForm modal in create mode
 * (d) Edit row opens modal in edit mode
 * (e) Delete confirms then DELETEs and removes row from local state
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import ListingsClient from "@/app/manufacturer/listings/ListingsClient";
import type { VendorListingRow, VendorServiceRow } from "@/lib/vendor-listings/types";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));

const BASE_LISTING: VendorListingRow = {
  id: "lst-1",
  manufacturer_id: 1,
  category: "battery",
  product_name: "Test Battery",
  brand: null,
  model: null,
  specifications_json: "{}",
  price_amount: 5000,
  price_currency: "AUD",
  price_type: "unit",
  moq: 1,
  lead_time_days: null,
  warranty_years: null,
  country_code: null,
  region_code: null,
  service_area_json: null,
  certifications_json: null,
  status: "active",
  available: 1,
  rejection_reason: null,
  listed_at: 0,
  updated_at: 0,
  expires_at: null,
  deleted_at: null,
};

const BASE_SERVICE: VendorServiceRow = {
  id: "svc-1",
  manufacturer_id: 1,
  service_type: "installation",
  description: null,
  pricing_model: "fixed",
  price_amount: 800,
  price_currency: "AUD",
  country_code: "AU",
  region_code: null,
  service_area_json: JSON.stringify({ country_code: "AU" }),
  certifications_json: null,
  min_system_size_kw: null,
  max_system_size_kw: null,
  response_time_hours: null,
  status: "active",
  available: 1,
  rejection_reason: null,
  listed_at: 0,
  updated_at: 0,
  deleted_at: null,
};

const DEFAULT_PROPS = {
  manufacturerId: 1,
  initialListings: [BASE_LISTING],
  initialServices: [BASE_SERVICE],
  initialLeads: [],
};

describe("ListingsClient — services tab", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { cleanup(); });

  it("default tab is listings; clicking Services tab swaps body", () => {
    render(<ListingsClient {...DEFAULT_PROPS} />);
    expect(screen.getByText("Test Battery")).toBeInTheDocument();
    expect(screen.queryByText("installation")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Services$/i }));
    expect(screen.getByText("installation")).toBeInTheDocument();
    expect(screen.queryByText("Test Battery")).not.toBeInTheDocument();
  });

  it("header button label is '+ New listing' on listings tab and '+ New service' on services tab", () => {
    render(<ListingsClient {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: /\+ New listing/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Services$/i }));
    expect(screen.getByRole("button", { name: /\+ New service/i })).toBeInTheDocument();
  });

  it("clicking '+ New service' opens VendorServiceForm modal in create mode", () => {
    render(<ListingsClient {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: /^Services$/i }));
    fireEvent.click(screen.getByRole("button", { name: /\+ New service/i }));
    expect(screen.getByRole("heading", { name: /New service/i })).toBeInTheDocument();
  });

  it("clicking Edit on a services row opens modal in edit mode with that row", () => {
    render(<ListingsClient {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: /^Services$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Edit$/i }));
    expect(screen.getByRole("heading", { name: /Edit service/i })).toBeInTheDocument();
    expect((screen.getByLabelText(/Service type/i) as HTMLSelectElement).value).toBe("installation");
  });

  it("clicking Delete + confirm runs DELETE and removes row from local state", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    render(<ListingsClient {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: /^Services$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/vendor/services/svc-1",
      expect.objectContaining({ method: "DELETE" }),
    ));
    expect(screen.queryByText("installation")).not.toBeInTheDocument();
    fetchSpy.mockRestore();
  });
});
