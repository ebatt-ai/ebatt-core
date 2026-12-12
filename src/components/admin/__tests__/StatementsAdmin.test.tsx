// @vitest-environment jsdom
/**
 * EBATT-884 Sprint 5 — the operator Statements panel. Fetch is stubbed; time is frozen so the
 * month defaults to the last complete UTC month (2026-11 for 2026-12-04).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import StatementsAdmin from "@/components/admin/StatementsAdmin";
import type { AdminStatementVendor } from "@/lib/statements/admin-queries";

const VENDOR: AdminStatementVendor = {
  vendorKey: "0",
  vendorLabel: "Alpha One",
  lines: 2,
  confirmed: 1,
  challenged: 1,
  unanswered: 0,
  confirmRate: 0.5,
  reasons: ["Wrong value"],
  entries: [],
  totals: [],
};

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

function stubFetch(result: AdminStatementVendor[] = [VENDOR]): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (): Promise<Response> =>
    jsonResponse(true, 200, { result: { period: "2026-11", vendors: result } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("StatementsAdmin", () => {
  it("renders the seven headers, the vendor, its four counts, rate and reason", async () => {
    stubFetch();
    render(<StatementsAdmin />);

    expect(await screen.findByRole("table")).toBeInTheDocument();
    for (const header of [
      "Vendor", "Lines", "Confirmed", "Challenged", "Unanswered", "Confirm rate", "Reasons",
    ]) {
      expect(screen.getByRole("columnheader", { name: header })).toBeInTheDocument();
    }
    const cells = within(screen.getByRole("table")).getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "Alpha One", "2", "1", "1", "0", "50%", "Wrong value",
    ]);
  });

  it("renders 0% and the empty-month message", async () => {
    stubFetch([{ ...VENDOR, confirmed: 0, challenged: 0, unanswered: 2, confirmRate: 0, reasons: [] }]);
    render(<StatementsAdmin />);
    expect(await screen.findByText("0%")).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    stubFetch([]);
    render(<StatementsAdmin />);
    expect(await screen.findByText("No statement lines for November 2026.")).toBeInTheDocument();
  });

  it("defaults the month to 2026-11 and refetches when it changes", async () => {
    const fetchMock = stubFetch();
    render(<StatementsAdmin />);
    await screen.findByRole("table");
    expect((screen.getByLabelText("Month") as HTMLInputElement).value).toBe("2026-11");

    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-10" } });
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes("period=2026-10"))).toBe(true);
    });
  });

  it("renders the off state and no table on a 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(false, 404, { error: { message: "Not found" } })));
    render(<StatementsAdmin />);
    expect(await screen.findByText("Statements are not switched on.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("renders an alert and no table on a 500", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(false, 500, { error: { message: "Statements unavailable" } })),
    );
    render(<StatementsAdmin />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Statements unavailable");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
