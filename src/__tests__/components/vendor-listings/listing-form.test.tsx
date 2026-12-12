// @vitest-environment jsdom
/**
 * VendorListingForm tests (EBATT-228b Sprint 2, spec §8.1.B):
 * (a) common fields render regardless of category
 * (b) switching category swaps spec-field set (solar_pv 3 → battery 4)
 * (c) submit fires fetch with body { ...common, specifications_json: { category, ...categoryFields } }
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import VendorListingForm from "@/components/vendor-listings/VendorListingForm";

describe("VendorListingForm", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { cleanup(); });

  it("renders all common fields regardless of category", () => {
    render(<VendorListingForm mode="create" />);
    expect(screen.getByLabelText(/Product name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Brand/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Model/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Price$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Currency/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Price type/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/MOQ/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Lead time/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Warranty/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Country/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Region/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Certifications/i)).toBeInTheDocument();
  });

  it("switching category from solar_pv to battery swaps the spec-field set (3 → 4)", () => {
    render(<VendorListingForm mode="create" />);
    const categorySelect = screen.getByLabelText(/Category/i) as HTMLSelectElement;
    fireEvent.change(categorySelect, { target: { value: "solar_pv" } });
    expect(screen.getByLabelText(/Wattage/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Efficiency/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Dimensions/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Chemistry/i)).not.toBeInTheDocument();

    fireEvent.change(categorySelect, { target: { value: "battery" } });
    expect(screen.getByLabelText(/Chemistry/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Capacity/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Voltage/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Cycle life/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Wattage/i)).not.toBeInTheDocument();
  });

  it("submit fires fetch with specifications_json body shape", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true, result: { listing: { id: "x" } } }), { status: 200 }),
    );
    render(<VendorListingForm mode="create" />);
    fireEvent.change(screen.getByLabelText(/Category/i), { target: { value: "battery" } });
    fireEvent.change(screen.getByLabelText(/Product name/i), { target: { value: "Test" } });
    fireEvent.change(screen.getByLabelText(/^Price$/i), { target: { value: "1500" } });
    fireEvent.change(screen.getByLabelText(/Chemistry/i), { target: { value: "LiFePO4" } });
    fireEvent.change(screen.getByLabelText(/Capacity/i), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText(/^Voltage \(V\)/i), { target: { value: "48" } });
    fireEvent.change(screen.getByLabelText(/Cycle life/i), { target: { value: "6000" } });
    fireEvent.click(screen.getByRole("button", { name: /Create listing/i }));
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchSpy).toHaveBeenCalledWith("/api/v1/vendor/listings", expect.objectContaining({ method: "POST" }));
    const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.product_name).toBe("Test");
    expect(body.specifications_json).toMatchObject({
      category: "battery", chemistry: "LiFePO4", capacity_kwh: 10, voltage: 48, cycle_life: 6000,
    });
    fetchSpy.mockRestore();
  });
});
