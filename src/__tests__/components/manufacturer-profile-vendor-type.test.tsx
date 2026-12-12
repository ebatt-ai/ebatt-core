// @vitest-environment jsdom
/**
 * ManufacturerProfileClient — Vendor Type selector tests (EBATT-325 / P15 Sprint 3).
 *
 * Verifies the Vendor Type <select> added to the manufacturer portal profile:
 *   1. role === "admin"  → selector present, ENABLED, value === profile.vendorType.
 *   2. role !== "admin"  → selector present but DISABLED (read-only), matching
 *      every other field on the page (spec §5 Sprint 3 test case 3).
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ManufacturerProfileClient from "@/components/manufacturer/ManufacturerProfileClient";

// The component gates its fetch on an "authenticated" auth state.
vi.mock("@/hooks/useMfrAuthCheck", () => ({
  useMfrAuthCheck: () => ({ state: "authenticated" }),
}));

// A complete ProfileData shape — every array field must be non-null or the
// component throws on `.includes` / `.map` during render.
function makeProfile(vendorType: string) {
  return {
    manufacturerName: "EverExceed",
    country: "CN",
    profileStatus: "active",
    vendorType,
    regionsServed: ["north_america"],
    chemistriesOffered: ["VRLA"],
    minOrderValueUsd: 5000,
    typicalLeadTimeDays: 30,
    acceptsRfq: true,
    maxCapacityAh: 500,
    minCapacityAh: 50,
    voltageRanges: [48, 125],
    certifications: ["ISO 9001"],
    notes: null,
  };
}

function stubFetch(role: string, vendorType: string): void {
  const fetchSpy = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ result: { profile: makeProfile(vendorType), role } }),
  });
  vi.stubGlobal("fetch", fetchSpy);
}

describe("ManufacturerProfileClient — Vendor Type selector (EBATT-325)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders the Vendor Type selector ENABLED with the current value for an admin", async () => {
    stubFetch("admin", "both");

    render(<ManufacturerProfileClient />);

    await waitFor(() => expect(screen.getByText("Vendor Type")).toBeInTheDocument());

    const select = screen.getByRole("combobox");
    expect(select).toBeEnabled();
    expect(select).toHaveValue("both");
  });

  it("renders the Vendor Type selector DISABLED for a non-admin (viewer)", async () => {
    stubFetch("viewer", "dc_system");

    render(<ManufacturerProfileClient />);

    await waitFor(() => expect(screen.getByText("Vendor Type")).toBeInTheDocument());

    const select = screen.getByRole("combobox");
    expect(select).toBeDisabled();
    expect(select).toHaveValue("dc_system");
  });
});
