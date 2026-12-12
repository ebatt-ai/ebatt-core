// @vitest-environment jsdom
/**
 * Unit tests for DesignPackageDetailClient (EBATT-211 Phase 1).
 * Verifies render of status + items and click-handler wiring for Download/Refresh.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import DesignPackageDetailClient from "@/app/design-packages/[packageId]/DesignPackageDetailClient";
import type {
  DesignPackage,
  DesignPackageItemRow,
} from "@/lib/design-package/types";
import { TenantBrandProvider } from "@/components/layout/TenantBrandProvider";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";
import type { TenantBrand } from "@/lib/api/tenant";

// EBATT-899 (BS-UI): a waived branded site shows S-14 and never links to /credits.
const WAIVED_BRAND: TenantBrand = {
  tenantId: "ra-bs-ui",
  displayName: "RA BS UI",
  productName: "RA BS UI",
  logoUrl: null,
  primaryColorHex: null,
  settings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};

const basePackage: DesignPackage = {
  id: "pkg-xyz",
  projectId: "proj-1",
  workflowId: "wf-1",
  purchaseId: null,
  packageType: "TECHNICAL_DOCS",
  status: "COMPLETE",
  docCountExpected: 2,
  docCountGenerated: 2,
  createdBy: "user-abc",
  createdAt: 1_700_000_000,
  completedAt: 1_700_000_100,
  errorMessage: null,
};

const items: DesignPackageItemRow[] = [
  {
    id: "it-1",
    package_id: "pkg-xyz",
    doc_id: "doc-1",
    doc_type: "sizing_report",
    generation_status: "COMPLETE",
    idempotency_key: "ik-1",
    created_at: 1_700_000_050,
  },
  {
    id: "it-2",
    package_id: "pkg-xyz",
    doc_id: "doc-2",
    doc_type: "sld",
    generation_status: "FAILED",
    idempotency_key: "ik-2",
    created_at: 1_700_000_060,
  },
];

describe("DesignPackageDetailClient (EBATT-211)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the package header and item list", () => {
    render(<DesignPackageDetailClient package={basePackage} items={items} />);
    expect(screen.getByText(/Design Package/i)).toBeInTheDocument();
    // COMPLETE status should be reflected somewhere
    expect(screen.getAllByText(/COMPLETE/i).length).toBeGreaterThan(0);
    // Each item's doc_type + per-item status renders
    expect(screen.getByText(/sizing_report/i)).toBeInTheDocument();
    expect(screen.getByText(/sld/i)).toBeInTheDocument();
    expect(screen.getByText(/FAILED/i)).toBeInTheDocument();
  });

  it("renders GENERATING status badge when package is in progress", () => {
    const pkg = { ...basePackage, status: "GENERATING" as const };
    render(<DesignPackageDetailClient package={pkg} items={[]} />);
    expect(screen.getAllByText(/GENERATING/i).length).toBeGreaterThan(0);
  });

  it("renders FAILED status badge + error_message when present", () => {
    const pkg = {
      ...basePackage,
      status: "FAILED" as const,
      errorMessage: "Compilation failed: timeout",
    };
    render(<DesignPackageDetailClient package={pkg} items={[]} />);
    expect(screen.getAllByText(/FAILED/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Compilation failed: timeout/i)).toBeInTheDocument();
  });

  it("Download click hits GET /api/v1/design-package/data?workflowId=<id>", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: "boom" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DesignPackageDetailClient package={basePackage} items={items} />);
    fireEvent.click(screen.getByRole("button", { name: /Download/i }));

    // Wait a microtask so the fetch is invoked
    await new Promise((r) => setTimeout(r, 0));

    expect(fetchMock).toHaveBeenCalled();
    const calledUrl = fetchMock.mock.calls[0][0] as string;
    expect(calledUrl).toMatch(/^\/api\/v1\/design-package\/data\?workflowId=/);
    expect(calledUrl).toContain(encodeURIComponent("wf-1"));
  });

  it("Refresh click re-fetches the data endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: "boom" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DesignPackageDetailClient package={basePackage} items={items} />);
    fireEvent.click(screen.getByRole("button", { name: /Refresh/i }));

    await new Promise((r) => setTimeout(r, 0));

    expect(fetchMock).toHaveBeenCalled();
    const calledUrl = fetchMock.mock.calls[0][0] as string;
    expect(calledUrl).toMatch(/^\/api\/v1\/design-package\/data\?workflowId=/);
  });

  it("shows a 'Buy Credits' link when the data endpoint returns 402", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({
        payment: { creditCost: 5, creditsAvailable: 0 },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DesignPackageDetailClient package={basePackage} items={items} />);
    fireEvent.click(screen.getByRole("button", { name: /Download/i }));

    await new Promise((r) => setTimeout(r, 0));
    // wait one more tick for setState to flush
    await new Promise((r) => setTimeout(r, 0));

    const buyLink = screen.getByRole("link", { name: /Buy Credits/i });
    expect(buyLink).toHaveAttribute("href", "/credits");
  });

  it("T3-5: waived provider shows S-14 next to the actions and a 402 server message with no /credits link", async () => {
    const message = "Design package requires payment. Nothing was charged.";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({
        success: false,
        error: { type: "payment_required", message },
        payment: { creditCost: 5, creditsAvailable: 0 },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TenantBrandProvider brand={WAIVED_BRAND}>
        <DesignPackageDetailClient package={basePackage} items={items} />
      </TenantBrandProvider>,
    );

    expect(screen.getByText("No charge on this site")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download/i }));
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(screen.queryByRole("link", { name: /Buy Credits/i })).not.toBeInTheDocument();
  });

  it("T3-6: no provider keeps today's 402 panel with the /credits link", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({
        success: false,
        error: { type: "payment_required", message: "Server says payment needed" },
        payment: { creditCost: 5, creditsAvailable: 0 },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DesignPackageDetailClient package={basePackage} items={items} />);
    fireEvent.click(screen.getByRole("button", { name: /Download/i }));
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.getByText("Design package requires payment.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Buy Credits/i })).toHaveAttribute(
      "href",
      "/credits",
    );
  });

  it("renders an empty-state when the package has zero items", () => {
    render(<DesignPackageDetailClient package={basePackage} items={[]} />);
    expect(screen.getByText(/No items generated yet/i)).toBeInTheDocument();
  });
});
