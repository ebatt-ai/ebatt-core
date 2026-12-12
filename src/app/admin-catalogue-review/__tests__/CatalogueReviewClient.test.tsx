// @vitest-environment jsdom
/**
 * EBATT-714 Sprint 4–6 — the reviewer console shell (spec §5 Sprint 4 case 2, Sprint 5 case 5 and
 * Sprint 6 case 7, amended by A3(c)).
 *
 * The real shell, QueueList, RowDetail, EvidenceUploadForm and ReviewActionForm render; only
 * `fetch` is stubbed, with a URL router: the queue envelope (`apiSuccess` → `{ success, result,
 * metadata })`, the row history envelope, the evidence GET list (Sprint 6: the action form reads it
 * when it mounts) and the evidence POST 201 envelope, told apart by `init.method`. Call counts and
 * indexes select **queue** calls by URL prefix, never total calls: a mount now issues two requests
 * (queue, then the list once the form mounts).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { CatalogueReviewHistory } from "@/lib/catalogue-review/history";
import type { ReviewQueue, ReviewQueueRow } from "@/lib/catalogue-review/queue";
import type { AttestedColumn } from "@/lib/catalogue-review/types";
import { DISCHARGE_RATES_SET } from "@/lib/catalogue-review/descriptors/batteries";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import CatalogueReviewClient from "@/app/admin-catalogue-review/CatalogueReviewClient";

const COLUMNS: readonly AttestedColumn[] = [
  { column: "model_number", label: "Model", unit: null, kind: "text" },
  { column: "voltage_v", label: "Voltage", unit: "V", kind: "number" },
];

function row(
  id: string,
  name: string,
  reviewStatus: string,
  manufacturerId: string | null,
  brandName: string | null,
  attested: Record<string, string | number | null> = {},
): ReviewQueueRow {
  return { id, name, brand: { manufacturerId, name: brandName }, reviewStatus, lapsed: false, attested, latestReview: null };
}

function queueFixture(overrides: Partial<ReviewQueue> = {}): ReviewQueue {
  return {
    table: "power_components",
    label: "Power components",
    status: "unreviewed",
    columns: COLUMNS,
    total: 2,
    limit: 50,
    offset: 0,
    brands: [
      { manufacturerId: "m-1", name: "Alpha Cells", rows: 2 },
      { manufacturerId: "m-2", name: "Beta Power", rows: 1 },
    ],
    rows: [
      row("pc-1", "Alpha one", "unreviewed", "m-1", "Alpha Cells", { model_number: "M-1", voltage_v: 48 }),
      row("pc-2", "Alpha two", "unreviewed", "m-1", "Alpha Cells"),
    ],
    counts: [
      { table: "power_components", label: "Power components", verified: 3, flagged: 1, unreviewed: 2, lapsed: 1 },
      { table: "cabinets", label: "Cabinets", verified: 4, flagged: 2, unreviewed: 5, lapsed: 0 },
    ],
    actionRowsMax: 25,
    sets: [],
    ...overrides,
  };
}

function historyFixture(): CatalogueReviewHistory {
  return { table: "power_components", id: "pc-1", current: null, records: [] };
}

function evidenceDocument(): EvidenceDocument {
  return {
    id: "pdoc_ev_777",
    documentType: "datasheet",
    title: "RA-714 evidence",
    issuer: null,
    issuedDate: "2026-10-01",
    sourceUrl: "/api/v1/admin/catalogue/evidence/pdoc_ev_777",
    sha256: "ab12cd",
    sizeBytes: 1024,
    mimeType: "application/pdf",
    createdAt: "2026-10-02T00:00:00Z",
  };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

interface Stubs {
  queue?: () => Response;
  reviews?: () => Response;
  reviewRecord?: () => Response;
  evidence?: () => Response;
}

function recordedReview(): Response {
  return jsonResponse({ success: true, result: { table: "power_components", status: "verified", reviewed: [{ id: "pc-1", reviewId: 1 }] }, metadata: { standard: "EBATT-711" } });
}

function stubFetch(stubs: Stubs = {}) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.startsWith("/api/v1/admin/catalogue/queue")) {
      return stubs.queue
        ? stubs.queue()
        : jsonResponse({ success: true, result: queueFixture(), metadata: { standard: "EBATT-714" } });
    }
    if (url.startsWith("/api/v1/admin/catalogue/reviews")) {
      if (init?.method === "POST") return stubs.reviewRecord ? stubs.reviewRecord() : recordedReview();
      return stubs.reviews
        ? stubs.reviews()
        : jsonResponse({ success: true, result: historyFixture(), metadata: { standard: "EBATT-711" } });
    }
    if (url.startsWith("/api/v1/admin/catalogue/evidence")) {
      if (init?.method === "POST") {
        return stubs.evidence
          ? stubs.evidence()
          : jsonResponse({ success: true, result: { document: evidenceDocument() }, metadata: { standard: "EBATT-714" } }, true, 201);
      }
      return jsonResponse({ success: true, result: { documents: [evidenceDocument()] }, metadata: { standard: "EBATT-714" } });
    }
    return jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

/** The review POSTs only: the history GET shares the URL prefix (Sprint 6 case 7). */
function reviewPosts(fetchMock: ReturnType<typeof stubFetch>): [RequestInfo | URL, RequestInit?][] {
  return fetchMock.mock.calls.filter(([url, init]) => String(url).startsWith("/api/v1/admin/catalogue/reviews") && init?.method === "POST");
}

/** The queue requests only, in order — the history request is not a queue call (drift 1). */
function queueCalls(fetchMock: ReturnType<typeof stubFetch>): [RequestInfo | URL, RequestInit?][] {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/v1/admin/catalogue/queue"));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CatalogueReviewClient (EBATT-714)", () => {
  it("should request the power_components unreviewed queue on mount, then the evidence list", async () => {
    const fetchMock = stubFetch();
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");
    expect(queueCalls(fetchMock)).toHaveLength(1);
    const [url, init] = queueCalls(fetchMock)[0];
    expect(url).toBe("/api/v1/admin/catalogue/queue?table=power_components&status=unreviewed&offset=0");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store" });
    // Drift 1: the action form mounts with the queue and reads the list, so a mount issues two requests.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.filter(([requested]) => String(requested) === "/api/v1/admin/catalogue/evidence")).toHaveLength(1);
  });

  it("should render each table's stored counts from the response", async () => {
    stubFetch();
    render(<CatalogueReviewClient />);
    const powerComponents = await screen.findByTestId("counts-power_components");
    expect(powerComponents).toHaveTextContent("Verified: 3");
    expect(powerComponents).toHaveTextContent("Flagged: 1");
    expect(powerComponents).toHaveTextContent("Unreviewed: 2");
    expect(powerComponents).toHaveTextContent("Review lapsed: 1");
    expect(screen.getByTestId("counts-cabinets")).toHaveTextContent("Unreviewed: 5");
  });

  it("should re-request on each filter change and clear the opened row", async () => {
    const fetchMock = stubFetch();
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");

    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0]);
    expect(screen.getByRole("button", { name: "Opened" })).toBeInTheDocument();
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(1));

    fireEvent.change(screen.getByLabelText("Table"), { target: { value: "cabinets" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(2));
    expect(String(queueCalls(fetchMock)[1][0])).toContain("table=cabinets&status=unreviewed");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Opened" })).toBeNull());

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "verified" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(3));
    expect(String(queueCalls(fetchMock)[2][0])).toContain("table=cabinets&status=verified");

    fireEvent.change(screen.getByLabelText("Manufacturer"), { target: { value: "m-2" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(4));
    expect(String(queueCalls(fetchMock)[3][0])).toContain("manufacturerId=m-2");
  });

  it("should show the server's error message and render no list", async () => {
    stubFetch({ queue: () => jsonResponse({ success: false, error: { message: "Nope" } }, false, 500) });
    render(<CatalogueReviewClient />);
    expect(await screen.findByText("Nope")).toBeInTheDocument();
    expect(screen.queryByText(/Showing \d+ of \d+ rows/)).toBeNull();
    expect(screen.queryByText("No rows match this filter.")).toBeNull();
  });

  it("should keep offset at 0 and show the A3(c) series line with no paging controls", async () => {
    const fetchMock = stubFetch();
    render(<CatalogueReviewClient />);
    expect(await screen.findByText(/Showing 2 of 2 rows; narrow by manufacturer\./)).toBeInTheDocument();
    for (const call of queueCalls(fetchMock)) expect(String(call[0])).toContain("offset=0");
    expect(screen.queryByRole("button", { name: /next|previous|page/i })).toBeNull();
  });

  it("should offer exactly the three review statuses in the filter", async () => {
    stubFetch();
    render(<CatalogueReviewClient />);
    const options = within(screen.getByLabelText("Status")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["unreviewed", "verified", "flagged"]);
  });

  it("should not offer a null-id brand as a manufacturer option", async () => {
    stubFetch({
      queue: () =>
        jsonResponse({
          success: true,
          result: queueFixture({
            brands: [
              { manufacturerId: "m-1", name: "Alpha Cells", rows: 2 },
              { manufacturerId: null, name: null, rows: 1 },
            ],
          }),
          metadata: { standard: "EBATT-714" },
        }),
    });
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");
    const options = within(screen.getByLabelText("Manufacturer")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Any manufacturer", "Alpha Cells"]);
    expect(options.map((option) => (option as HTMLOptionElement).value)).toEqual(["", "m-1"]);
  });

  it("should clear the manufacturer on a table change so the shown value matches the request", async () => {
    const fetchMock = stubFetch();
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");

    fireEvent.change(screen.getByLabelText("Manufacturer"), { target: { value: "m-2" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(2));
    expect(String(queueCalls(fetchMock)[1][0])).toContain("manufacturerId=m-2");
    expect(screen.getByLabelText("Manufacturer")).toHaveValue("m-2");

    fireEvent.change(screen.getByLabelText("Table"), { target: { value: "cabinets" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(3));
    expect(String(queueCalls(fetchMock)[2][0])).not.toContain("manufacturerId");
    expect(screen.getByLabelText("Manufacturer")).toHaveValue("");
  });

  it("should clear the manufacturer on a status change so the shown value matches the request", async () => {
    const fetchMock = stubFetch();
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");

    fireEvent.change(screen.getByLabelText("Manufacturer"), { target: { value: "m-2" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(2));

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "flagged" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(3));
    expect(String(queueCalls(fetchMock)[2][0])).toContain("status=flagged");
    expect(String(queueCalls(fetchMock)[2][0])).not.toContain("manufacturerId");
    expect(screen.getByLabelText("Manufacturer")).toHaveValue("");
  });

  it("should render the opened row's attested detail", async () => {
    stubFetch();
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");

    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0]);
    expect(await screen.findByRole("heading", { level: 3, name: "Alpha one" })).toBeInTheDocument();
    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.getByText("M-1")).toBeInTheDocument();
    expect(screen.getByText("Voltage")).toBeInTheDocument();
    expect(screen.getByText("48")).toBeInTheDocument();
    expect(screen.getByText("No reviews recorded.")).toBeInTheDocument();
  });

  it("should keep the ticked row snapshot and submit it after the queue re-fetches changed values", async () => {
    let queueResponse = 0;
    const fetchMock = stubFetch({
      queue: () => {
        queueResponse += 1;
        const attested = queueResponse === 1 ? { model_number: "M-1", voltage_v: 48 } : { model_number: "M-CHANGED", voltage_v: 48 };
        return jsonResponse({
          success: true,
          result: queueFixture({ rows: [row("pc-1", "Alpha one", "unreviewed", "m-1", "Alpha Cells", attested)] }),
          metadata: { standard: "EBATT-714" },
        });
      },
    });
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alpha one" }));
    expect(screen.getByText("1 of at most 25 rows ticked")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "flagged" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(2));
    expect(screen.getByText("1 of at most 25 rows ticked")).toBeInTheDocument();
    // Same as #2271: wait for the evidence option before selecting it, else the change is a no-op.
    await within(screen.getByLabelText("Evidence document")).findByRole("option", { name: "RA-714 evidence" });

    fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "verified" } });
    fireEvent.change(screen.getByLabelText("Evidence document"), { target: { value: "pdoc_ev_777" } });
    expect(screen.getByLabelText("Evidence document")).toHaveValue("pdoc_ev_777");
    fireEvent.submit(screen.getByRole("heading", { name: "Record a review" }).closest("form") as HTMLFormElement);

    await waitFor(() => expect(reviewPosts(fetchMock)).toHaveLength(1));
    const body = JSON.parse(String(reviewPosts(fetchMock)[0][1]?.body)) as { rows: { id: string; attested: Record<string, unknown> }[] };
    expect(body.rows).toEqual([{ id: "pc-1", attested: { model_number: "M-1", voltage_v: 48 } }]);
    expect(await screen.findByText("1 record(s) written")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Alpha one" })).not.toBeChecked();
  });

  it("should clear the selection when the table changes", async () => {
    const fetchMock = stubFetch();
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alpha one" }));
    expect(screen.getByRole("checkbox", { name: "Select Alpha one" })).toBeChecked();

    fireEvent.change(screen.getByLabelText("Table"), { target: { value: "cabinets" } });
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(2));
    await screen.findByText("Alpha one");
    expect(screen.getByRole("checkbox", { name: "Select Alpha one" })).not.toBeChecked();
    expect(screen.getByText("Tick the rows the document covers.")).toBeInTheDocument();
  });

  it("should clear the selection and re-request the queue after a recorded review", async () => {
    const fetchMock = stubFetch();
    render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");
    const queueBefore = queueCalls(fetchMock).length;

    // The action form reads the evidence list in its own effect after the queue renders; the
    // document is selectable only once its option exists, else the submit is a no-op (#2271).
    await within(screen.getByLabelText("Evidence document")).findByRole("option", { name: "RA-714 evidence" });

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alpha one" }));
    fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "verified" } });
    fireEvent.change(screen.getByLabelText("Evidence document"), { target: { value: "pdoc_ev_777" } });
    expect(screen.getByLabelText("Evidence document")).toHaveValue("pdoc_ev_777");
    expect(screen.getByRole("button", { name: "Record review" })).toBeEnabled();
    fireEvent.submit(screen.getByRole("heading", { name: "Record a review" }).closest("form") as HTMLFormElement);

    expect(await screen.findByText("1 record(s) written")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Alpha one" })).not.toBeChecked();
    await waitFor(() => expect(queueCalls(fetchMock)).toHaveLength(queueBefore + 1));
  });

  it("should show a stored document as the last stored document", async () => {
    stubFetch();
    const { container } = render(<CatalogueReviewClient />);
    await screen.findByText("Alpha one");

    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "datasheet" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "RA-714 evidence" } });
    fireEvent.change(screen.getByLabelText("Document date"), { target: { value: "2026-10-01" } });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" })] } });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    expect(await screen.findByText("Last stored document: RA-714 evidence · sha256 ab12cd")).toBeInTheDocument();
  });

  it("should pass queue.sets to RowDetail and show the stored discharge table (EBATT-718 case 5)", async () => {
    const batteryRow: ReviewQueueRow = {
      ...row("7180001", "EBATT718-12V150", "unreviewed", "7180000", "EBATT-718 Fixture Co"),
      sets: { discharge_rates: [[1.75, 60, 100]] },
    };
    stubFetch({
      queue: () =>
        jsonResponse({
          success: true,
          result: queueFixture({
            table: "batteries",
            label: "Batteries",
            columns: [],
            rows: [batteryRow],
            brands: [{ manufacturerId: "7180000", name: "EBATT-718 Fixture Co", rows: 1 }],
            counts: [],
            sets: [DISCHARGE_RATES_SET],
          }),
          metadata: { standard: "EBATT-714" },
        }),
    });
    render(<CatalogueReviewClient />);
    await screen.findByText("EBATT718-12V150");

    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0]);
    expect(await screen.findByRole("heading", { name: "discharge rates, sent with the review as shown" })).toBeInTheDocument();
  });
});
