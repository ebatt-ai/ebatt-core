// @vitest-environment jsdom
/**
 * EBATT-714 Sprint 5 — RowDetail (spec §5 Sprint 5 cases 1–2, amended by A3(b) and A5).
 *
 * Presentational given a `ReviewQueueRow` and a stubbed history envelope; only `fetch` is stubbed.
 * Every status word asserted here is a stored value from a history record (Claim and effect).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { CatalogueReviewHistory, CatalogueReviewRecord } from "@/lib/catalogue-review/history";
import type { ReviewQueueRow } from "@/lib/catalogue-review/queue";
import type { AttestedColumn, AttestedSet } from "@/lib/catalogue-review/types";
import { DISCHARGE_RATES_SET } from "@/lib/catalogue-review/descriptors/batteries";
import RowDetail from "@/app/admin-catalogue-review/RowDetail";

const COLUMNS: readonly AttestedColumn[] = [
  { column: "model_number", label: "Model", unit: null, kind: "text" },
  { column: "voltage_v", label: "Voltage", unit: "V", kind: "number" },
];

function rowOf(attested: Record<string, string | number | null>): ReviewQueueRow {
  return {
    id: "pc-1",
    name: "Alpha one",
    brand: { manufacturerId: "m-1", name: "Alpha Cells" },
    reviewStatus: "unreviewed",
    lapsed: false,
    attested,
    latestReview: null,
  };
}

function recordOf(overrides: Partial<CatalogueReviewRecord> = {}): CatalogueReviewRecord {
  return {
    id: 1,
    action: "review",
    statusBefore: "unreviewed",
    statusAfter: "verified",
    attested: null,
    attestedSha256: null,
    evidence: {
      title: "RA-714 evidence",
      documentDate: "2026-10-01",
      sourceUrl: null,
      sha256: "ab12cd",
      documentId: "pdoc_ev_777",
    },
    reviewer: { userId: "u-1", email: "reviewer@example.com" },
    note: "checked against datasheet",
    createdAt: "2026-10-02T00:00:00Z",
    ...overrides,
  };
}

function historyOf(records: CatalogueReviewRecord[]): CatalogueReviewHistory {
  return { table: "power_components", id: "pc-1", current: null, records };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

function stubHistory(history: CatalogueReviewHistory) {
  const mock = vi.fn(
    async (input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      // Sprint 6: a battery row also mounts the comparison panel, which reads the evidence list.
      if (String(input) === "/api/v1/admin/catalogue/evidence") {
        return jsonResponse({ success: true, result: { documents: [] }, metadata: { standard: "EBATT-714" } });
      }
      return jsonResponse({ success: true, result: history, metadata: { standard: "EBATT-711" } });
    },
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}

/** History GETs only: a battery render now also issues the panel's evidence GET (Sprint 6 case 8). */
function historyCalls(fetchMock: ReturnType<typeof stubHistory>): [RequestInfo | URL, RequestInit?][] {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/v1/admin/catalogue/reviews"));
}

function renderDetail(attested: Record<string, string | number | null>, records: CatalogueReviewRecord[] = [], sets: readonly AttestedSet[] = []) {
  const fetchMock = stubHistory(historyOf(records));
  const view = render(
    <RowDetail table="power_components" columns={COLUMNS} row={rowOf(attested)} sets={sets} refreshKey={0} />,
  );
  return { fetchMock, view };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RowDetail (EBATT-714)", () => {
  it("should list one attested row per column in descriptor order with label, value and unit", async () => {
    const { fetchMock } = renderDetail({ model_number: "M-1", voltage_v: 48 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((line) => within(line).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([
      ["Model", "M-1", ""],
      ["Voltage", "48", "V"],
    ]);
  });

  it("should read a value the database does not hold as not stated", async () => {
    const { fetchMock } = renderDetail({ model_number: null, voltage_v: null });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText("not stated")).toHaveLength(2);
  });

  it("should link an operator evidence id to the evidence file route", async () => {
    renderDetail({ model_number: "M-1", voltage_v: 48 }, [recordOf()]);
    const link = await screen.findByRole("link", { name: "RA-714 evidence" });
    expect(link).toHaveAttribute("href", "/api/v1/admin/catalogue/evidence/pdoc_ev_777");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.closest("li") as HTMLElement).toHaveTextContent("RA-714 evidence · 2026-10-01");
  });

  it("should show a non-evidence document as text rather than a dead evidence link (A5)", async () => {
    renderDetail({}, [
      recordOf({
        evidence: { title: "Battery sheet", documentDate: "2026-09-01", sourceUrl: null, sha256: "cd34", documentId: "pdoc_battery_1" },
      }),
    ]);
    expect(await screen.findByText("Battery sheet · 2026-09-01")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("should not link a relative source that is not https (A5)", async () => {
    renderDetail({}, [
      recordOf({
        evidence: {
          title: "Relative sheet",
          documentDate: null,
          sourceUrl: "/api/v1/admin/catalogue/evidence/pdoc_ev_777",
          sha256: null,
          documentId: null,
        },
      }),
    ]);
    expect(await screen.findByText("Relative sheet")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("should link an https source as source (A5)", async () => {
    renderDetail({}, [
      recordOf({
        evidence: { title: "External sheet", documentDate: "2026-09-02", sourceUrl: "https://example.com/a.pdf", sha256: null, documentId: null },
      }),
    ]);
    const link = await screen.findByRole("link", { name: "source" });
    expect(link).toHaveAttribute("href", "https://example.com/a.pdf");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("should request the row's history with the table and id", async () => {
    const { fetchMock } = renderDetail({});
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/admin/catalogue/reviews?table=power_components&id=pc-1");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store" });
  });

  it("should render records newest first with action, statuses, reviewer, evidence and note", async () => {
    renderDetail({}, [
      recordOf({
        id: 3,
        action: "lapse",
        statusBefore: "verified",
        statusAfter: "unreviewed",
        reviewer: null,
        note: null,
        evidence: { title: "Lapse sheet", documentDate: "2026-09-01", sourceUrl: null, sha256: null, documentId: null },
      }),
      recordOf({
        id: 2,
        reviewer: { userId: "u-1", email: "reviewer@example.com" },
        note: "checked against datasheet",
      }),
      recordOf({ id: 1, reviewer: { userId: "u-2", email: "second@example.com" }, note: null }),
    ]);
    const items = await screen.findAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("lapse: verified to unreviewed");
    expect(items[0]).not.toHaveTextContent("@");
    expect(items[1]).toHaveTextContent("review: unreviewed to verified");
    expect(items[1]).toHaveTextContent("reviewer@example.com");
    expect(items[1]).toHaveTextContent("RA-714 evidence · 2026-10-01");
    expect(items[1]).toHaveTextContent("checked against datasheet");
    expect(items[2]).toHaveTextContent("second@example.com");
  });

  it("should re-request the history only when refreshKey changes", async () => {
    const fetchMock = stubHistory(historyOf([]));
    const row = rowOf({});
    const { rerender } = render(<RowDetail table="power_components" columns={COLUMNS} row={row} sets={[]} refreshKey={0} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    rerender(<RowDetail table="power_components" columns={COLUMNS} row={row} sets={[]} refreshKey={0} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    rerender(<RowDetail table="power_components" columns={COLUMNS} row={row} sets={[]} refreshKey={1} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("should show the server's message and no review list on an error response", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ success: false, error: { message: "Nope" } }, false, 500));
    vi.stubGlobal("fetch", fetchMock);
    render(<RowDetail table="power_components" columns={COLUMNS} row={rowOf({})} sets={[]} refreshKey={0} />);
    expect(await screen.findByText("Nope")).toBeInTheDocument();
    expect(screen.queryByText("Reviews")).toBeNull();
  });

  it("should render a battery's stored discharge table with the set's labels and units (EBATT-718 case 3)", async () => {
    const fetchMock = stubHistory(historyOf([]));
    const row: ReviewQueueRow = {
      ...rowOf({}),
      id: "7180001",
      name: "EBATT718-12V150",
      sets: { discharge_rates: [[1.75, 60, 100], [1.8, 120, 55]] },
    };
    vi.stubGlobal("fetch", fetchMock);
    render(<RowDetail table="batteries" columns={[]} row={row} sets={[DISCHARGE_RATES_SET]} refreshKey={0} />);
    await waitFor(() => expect(historyCalls(fetchMock)).toHaveLength(1));

    const heading = screen.getByRole("heading", { name: "discharge rates, sent with the review as shown" });
    const table = heading.parentElement?.querySelector("table") as HTMLTableElement;
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["End voltage (V per cell)", "Duration (min)", "Discharge current (A)"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((line) => within(line).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([
      ["1.75", "60", "100"],
      ["1.8", "120", "55"],
    ]);
  });

  it("should say no rows are stored for an empty set and show none for components (EBATT-718 case 3)", async () => {
    const fetchMock = stubHistory(historyOf([]));
    const row: ReviewQueueRow = { ...rowOf({}), id: "7180001", sets: { discharge_rates: [] } };
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(<RowDetail table="batteries" columns={[]} row={row} sets={[DISCHARGE_RATES_SET]} refreshKey={0} />);
    await waitFor(() => expect(historyCalls(fetchMock)).toHaveLength(1));
    expect(screen.getByText("No rows stored")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "End voltage (V per cell)" })).toBeNull();
    unmount();

    render(<RowDetail table="power_components" columns={COLUMNS} row={rowOf({})} sets={[]} refreshKey={0} />);
    expect(screen.queryByText(/sent with the review as shown/)).toBeNull();
  });

  it("should mount the comparison panel for batteries only (EBATT-718 case 8)", async () => {
    const row: ReviewQueueRow = { ...rowOf({}), id: "7180001", name: "EBATT718-12V150" };
    const batteryFetch = stubHistory(historyOf([]));
    const { unmount } = render(<RowDetail table="batteries" columns={[]} row={row} sets={[DISCHARGE_RATES_SET]} refreshKey={0} />);
    expect(await screen.findByText("Prepared comparison with a datasheet reading")).toBeInTheDocument();
    expect(screen.getByText("A prepared aid. It records nothing: open the document and use Record a review.")).toBeInTheDocument();
    await waitFor(() => expect(historyCalls(batteryFetch)).toHaveLength(1));
    unmount();

    for (const table of ["power_components", "cabinets"] as const) {
      const fetchMock = stubHistory(historyOf([]));
      const view = render(<RowDetail table={table} columns={COLUMNS} row={rowOf({})} sets={[]} refreshKey={0} />);
      await waitFor(() => expect(historyCalls(fetchMock)).toHaveLength(1));
      expect(screen.queryByText("Prepared comparison with a datasheet reading")).toBeNull();
      view.unmount();
    }
  });
});
