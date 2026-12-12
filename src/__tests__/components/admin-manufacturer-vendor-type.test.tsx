// @vitest-environment jsdom
/**
 * EBATT-325 Sprint 4 — admin console Vendor Type column (UI case 4).
 *
 * Renders ManufacturerManagement with a URL-discriminating fetch stub (the
 * component issues two GETs on mount — the list and ?registrations=pending —
 * plus the PATCH on change), then verifies the inline vendor-type <select>:
 *   - renders at the manufacturer's current vendorType,
 *   - PATCHes /api/v1/admin/manufacturers/{id} with { vendorType } on change,
 *   - reflects the new value optimistically after a successful PATCH.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ManufacturerManagement from "@/components/admin/ManufacturerManagement";

function makeManufacturer(vendorType: string): Record<string, unknown> {
  return {
    id: 1,
    manufacturerId: 10,
    manufacturerName: "EverExceed",
    country: "CN",
    profileStatus: "active",
    vendorType,
    userCount: 2,
    rfqCount: 0,
    responseCount: 0,
    createdAt: 1000,
  };
}

function stubFetch(vendorType: string): { patchCalls: Array<{ url: string; init: RequestInit }> } {
  const patchCalls: Array<{ url: string; init: RequestInit }> = [];
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      patchCalls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ success: true, result: {} }) };
    }
    if (url.includes("registrations=pending")) {
      return { ok: true, status: 200, json: async () => ({ result: { registrations: [] } }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        result: {
          manufacturers: [makeManufacturer(vendorType)],
          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        },
      }),
    };
  });
  vi.stubGlobal("fetch", fetchSpy);
  return { patchCalls };
}

describe("ManufacturerManagement — Vendor Type column (EBATT-325 Sprint 4)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders the vendor-type select at its current value and PATCHes on change", async () => {
    const { patchCalls } = stubFetch("battery");

    render(<ManufacturerManagement />);

    const select = await screen.findByLabelText("Vendor type for EverExceed");
    expect(select).toHaveValue("battery");

    fireEvent.change(select, { target: { value: "dc_system" } });

    await waitFor(() => expect(patchCalls).toHaveLength(1));
    expect(patchCalls[0].url).toBe("/api/v1/admin/manufacturers/1");
    expect(patchCalls[0].init.method).toBe("PATCH");
    expect(JSON.parse(patchCalls[0].init.body as string)).toEqual({ vendorType: "dc_system" });

    await waitFor(() => expect(select).toHaveValue("dc_system"));
  });
});
