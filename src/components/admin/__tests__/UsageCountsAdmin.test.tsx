// @vitest-environment jsdom
/**
 * EBATT-883 Sprint 5: the operator Usage panel. Fetch is stubbed with the report envelope;
 * the CSV contract is asserted directly on the exported helper.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import UsageCountsAdmin, { toUsageCsv } from "@/components/admin/UsageCountsAdmin";
import type { UsageReport } from "@/lib/usage/types";

const REPORT: UsageReport = {
  month: "2026-12",
  rows: [
    {
      month: "2026-12",
      tenantId: "ebatt883-tenant",
      segment: "external",
      kind: "calc.ieee485",
      count: 3,
    },
  ],
  totals: { "calc.ieee485": 3 },
  externalAccounts: [{ month: "2026-12", externalAccounts: 3 }],
  quotesByTenant: [
    {
      month: "2026-12",
      tenantId: "ebatt883-tenant",
      tenantLabel: "EBATT-883 Tenant",
      quotesIssued: 4,
    },
  ],
};

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

function stubFetch(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (): Promise<Response> => jsonResponse(true, 200, { result: REPORT }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UsageCountsAdmin", () => {
  it("renders rows, totals, the external-account count and quotes", async () => {
    stubFetch();
    render(<UsageCountsAdmin />);

    expect(await screen.findByText("calc.ieee485: 3")).toBeInTheDocument();
    expect(screen.getByText("External accounts: 3")).toBeInTheDocument();
    expect(screen.getByText("Quotes issued: 4")).toBeInTheDocument();
    expect(screen.getByText("EBATT-883 Tenant")).toBeInTheDocument();
    expect(screen.getAllByText("ebatt883-tenant").length).toBeGreaterThan(0);
  });

  it("refetches with the tenant query when the select changes", async () => {
    const fetchMock = stubFetch();
    render(<UsageCountsAdmin />);
    await screen.findByText("calc.ieee485: 3");

    fireEvent.change(screen.getByLabelText("Tenant"), {
      target: { value: "ebatt883-tenant" },
    });

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes("tenant=ebatt883-tenant"))).toBe(true);
    });
  });

  it("builds the CSV contract and downloads it", async () => {
    stubFetch();
    const createObjectURL = vi.fn(() => "blob:usage");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    render(<UsageCountsAdmin />);
    await screen.findByText("calc.ieee485: 3");

    const csv = toUsageCsv(REPORT.rows);
    expect(csv).toBe(
      "month,tenant,segment,kind,count\n2026-12,ebatt883-tenant,external,calc.ieee485,3",
    );
    expect(csv).not.toContain("@");

    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("renders an alert and no table on a failed fetch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(false, 500, { error: { message: "Usage unavailable" } })),
    );
    render(<UsageCountsAdmin />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Usage unavailable");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
