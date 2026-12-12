// @vitest-environment jsdom
/**
 * VendorServiceForm tests (EBATT-231 Sprint 7, spec §8.1):
 * (a) renders empty form when mode='create'
 * (b) pre-fills all 12 fields when mode='edit' with initialData
 * (c) pricing_model='quote_required' disables price_amount input
 * (d) service_area chip-list adds 'NSW' on Enter
 * (e) submit POSTs to /api/v1/vendor/services with normalized body shape
 * (f) edit on initialData.status='active' — submit body includes status:'pending'
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import VendorServiceForm from "@/components/vendor-listings/VendorServiceForm";
import type { VendorServiceRow } from "@/lib/vendor-listings/types";

const INIT: VendorServiceRow = {
  id: "svc-1",
  manufacturer_id: 42,
  service_type: "maintenance",
  description: "Annual check",
  pricing_model: "hourly",
  price_amount: 120,
  price_currency: "NZD",
  country_code: "NZ",
  region_code: "AKL",
  service_area_json: JSON.stringify({ country_code: "NZ", region_codes: ["AKL"], radius_km: 50 }),
  certifications_json: JSON.stringify(["AS4777", "CEC"]),
  min_system_size_kw: 3,
  max_system_size_kw: 20,
  response_time_hours: 48,
  status: "active",
  available: 1,
  rejection_reason: null,
  listed_at: 0,
  updated_at: 0,
  deleted_at: null,
};

describe("VendorServiceForm", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { cleanup(); });

  it("renders empty form when mode='create'", () => {
    render(<VendorServiceForm mode="create" />);
    expect(screen.getByRole("heading", { name: /New service/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Service type/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Pricing model/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Price$/i)).not.toBeDisabled();
    expect(screen.getByRole("combobox", { name: /Country/i })).toBeInTheDocument();
    expect(screen.getByLabelText("Service area regions")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create service/i })).toBeInTheDocument();
  });

  it("pre-fills all 12 fields when mode='edit' with initialData", () => {
    render(<VendorServiceForm mode="edit" initialData={INIT} />);
    expect(screen.getByRole("heading", { name: /Edit service/i })).toBeInTheDocument();
    expect((screen.getByLabelText(/Service type/i) as HTMLSelectElement).value).toBe("maintenance");
    expect((screen.getByLabelText(/Description/i) as HTMLTextAreaElement).value).toBe("Annual check");
    expect((screen.getByLabelText(/Pricing model/i) as HTMLSelectElement).value).toBe("hourly");
    expect((screen.getByLabelText(/^Price$/i) as HTMLInputElement).value).toBe("120");
    expect((screen.getByLabelText(/Currency/i) as HTMLSelectElement).value).toBe("NZD");
    expect((screen.getByLabelText(/Country \(ISO-2\)/i) as HTMLInputElement).value).toBe("NZ");
    expect((screen.getByLabelText(/^Region$/i) as HTMLInputElement).value).toBe("AKL");
    expect((screen.getByRole("combobox", { name: /Country/i }) as HTMLSelectElement).value).toBe("NZ");
    expect(screen.getByRole("button", { name: /Remove AKL/i })).toBeInTheDocument();
    expect((screen.getByLabelText(/Radius/i) as HTMLInputElement).value).toBe("50");
    expect((screen.getByLabelText(/Certifications/i) as HTMLInputElement).value).toBe("AS4777, CEC");
    expect((screen.getByLabelText(/Min system/i) as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText(/Max system/i) as HTMLInputElement).value).toBe("20");
    expect((screen.getByLabelText(/Response/i) as HTMLInputElement).value).toBe("48");
  });

  it("pricing_model='quote_required' disables price_amount input", () => {
    render(<VendorServiceForm mode="create" />);
    fireEvent.change(screen.getByLabelText(/Pricing model/i), { target: { value: "quote_required" } });
    expect(screen.getByLabelText(/^Price$/i)).toBeDisabled();
  });

  it("service_area chip-list adds 'NSW' on Enter", () => {
    render(<VendorServiceForm mode="create" />);
    const chipInput = screen.getByLabelText("Service area regions");
    fireEvent.change(chipInput, { target: { value: "nsw" } });
    fireEvent.keyDown(chipInput, { key: "Enter" });
    expect(screen.getByRole("button", { name: /Remove NSW/i })).toBeInTheDocument();
  });

  it("submit POSTs to /api/v1/vendor/services with normalized body shape", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true, result: { service: { id: "s1" } } }), { status: 200 }),
    );
    render(<VendorServiceForm mode="create" />);
    fireEvent.change(screen.getByRole("combobox", { name: /Country/i }), { target: { value: "AU" } });
    fireEvent.change(screen.getByLabelText(/^Price$/i), { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: /Create service/i }));
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchSpy).toHaveBeenCalledWith("/api/v1/vendor/services", expect.objectContaining({ method: "POST" }));
    const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.pricing_model).toBe("fixed");
    expect(body.service_area_json).toMatchObject({ country_code: "AU" });
    expect(body.price_amount).toBe(1500);
    fetchSpy.mockRestore();
  });

  it("edit on initialData.status='active' submit body includes status:'pending'", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true, result: { service: { id: "svc-1" } } }), { status: 200 }),
    );
    render(<VendorServiceForm mode="edit" initialData={INIT} />);
    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchSpy).toHaveBeenCalled();
    const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.status).toBe("pending");
    fetchSpy.mockRestore();
  });
});
