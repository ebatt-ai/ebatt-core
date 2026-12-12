// @vitest-environment jsdom
/**
 * EBATT-714 Sprint 6 — ReviewActionForm (spec §5 Sprint 6 cases 1–5; A4, A5).
 *
 * The form renders the ticked rows it is given as snapshots. Only `fetch` is stubbed: the evidence
 * GET list on mount (and again when `documentsKey` changes) and the review POST. The posted body is
 * compared with the exported `buildReviewRequestBody`, so `attested` is asserted to be exactly the
 * passed snapshot (§2.1) and `evidence` to hold only `documentId` (§2.3).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ReviewQueueRow } from "@/lib/catalogue-review/queue";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import { evidenceFilePath } from "@/lib/products/evidence-types";
import ReviewActionForm, { buildReviewRequestBody } from "@/app/admin-catalogue-review/ReviewActionForm";

function row(id: string, attested: Record<string, string | number | null>): ReviewQueueRow {
  return { id, name: `Row ${id}`, brand: { manufacturerId: "m-1", name: "Alpha Cells" }, reviewStatus: "unreviewed", lapsed: false, attested, latestReview: null };
}

function document(overrides: Partial<EvidenceDocument> = {}): EvidenceDocument {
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
    ...overrides,
  };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

interface Stubs {
  documents?: EvidenceDocument[];
  listError?: () => Response;
  record?: () => Response;
}

function stubFetch(stubs: Stubs = {}) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url === "/api/v1/admin/catalogue/evidence" && init?.method !== "POST") {
      return stubs.listError
        ? stubs.listError()
        : jsonResponse({ success: true, result: { documents: stubs.documents ?? [document()] }, metadata: { standard: "EBATT-714" } });
    }
    if (url === "/api/v1/admin/catalogue/reviews" && init?.method === "POST") {
      return stubs.record
        ? stubs.record()
        : jsonResponse({ success: true, result: { reviewed: [{ id: "pc-1", reviewId: 1 }] }, metadata: { standard: "EBATT-711" } });
    }
    return jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function evidenceGets(fetchMock: ReturnType<typeof stubFetch>): [RequestInfo | URL, RequestInit?][] {
  return fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/v1/admin/catalogue/evidence" && init?.method !== "POST");
}

function reviewPosts(fetchMock: ReturnType<typeof stubFetch>): [RequestInfo | URL, RequestInit?][] {
  return fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/v1/admin/catalogue/reviews" && init?.method === "POST");
}

const ROW_A = row("pc-1", { model_number: "M-1", voltage_v: 48 });

function renderForm(overrides: Partial<{ rows: readonly ReviewQueueRow[]; documentsKey: number; table: "power_components" | "batteries" }> = {}, onRecorded = vi.fn()) {
  const props = { table: "power_components" as const, rows: [ROW_A], rowsMax: 25, documentsKey: 0, onRecorded, ...overrides };
  const view = render(<ReviewActionForm {...props} />);
  return { ...view, onRecorded, props, rerender: (next: Partial<typeof props>) => view.rerender(<ReviewActionForm {...props} {...next} />) };
}

const submitButton = (): HTMLElement => screen.getByRole("button", { name: "Record review" });
const formOf = (): HTMLFormElement => screen.getByRole("heading", { name: "Record a review" }).closest("form") as HTMLFormElement;

/** Waits for the document list, then picks `verified` and the stored document. */
async function chooseVerified(): Promise<void> {
  await screen.findByRole("option", { name: "RA-714 evidence" });
  fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "verified" } });
  fireEvent.change(screen.getByLabelText("Evidence document"), { target: { value: "pdoc_ev_777" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ReviewActionForm (EBATT-714 Sprint 6)", () => {
  it("should start both selects empty and gate submit on the server's three rules", async () => {
    stubFetch();
    const { rerender } = renderForm();
    await screen.findByRole("option", { name: "RA-714 evidence" });

    expect(screen.getByLabelText("Review status")).toHaveValue("");
    expect(screen.getByLabelText("Evidence document")).toHaveValue("");
    expect(submitButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "verified" } });
    expect(submitButton()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Evidence document"), { target: { value: "pdoc_ev_777" } });
    expect(submitButton()).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "flagged" } });
    expect(submitButton()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "why" } });
    expect(submitButton()).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "unreviewed" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "   " } });
    expect(submitButton()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "why" } });
    expect(submitButton()).toBeEnabled();

    rerender({ rows: [] });
    expect(submitButton()).toBeDisabled();
  });

  it("should show the chosen document's title and date read-only, link it (A4) and post the snapshot body", async () => {
    const fetchMock = stubFetch();
    renderForm();
    await chooseVerified();

    expect(screen.getByText(/The record will copy: RA-714 evidence · 2026-10-01/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open document" })).toHaveAttribute("href", evidenceFilePath("pdoc_ev_777"));
    expect(screen.getByLabelText("Review status")).toHaveValue("verified");

    fireEvent.submit(formOf());
    await waitFor(() => expect(reviewPosts(fetchMock)).toHaveLength(1));
    const body = JSON.parse(String(reviewPosts(fetchMock)[0][1]?.body)) as Record<string, unknown>;
    expect(body).toEqual(buildReviewRequestBody("power_components", "verified", [ROW_A], "pdoc_ev_777", ""));
    expect((body.rows as { attested: unknown }[])[0].attested).toEqual({ model_number: "M-1", voltage_v: 48 });
    expect(body.evidence).toEqual({ documentId: "pdoc_ev_777" });
    expect(body).not.toHaveProperty("note");
    expect((body.rows as Record<string, unknown>[])[0]).not.toHaveProperty("sets");
  });

  it("should send a battery row's stored sets exactly as the snapshot held them (EBATT-718 case 4)", async () => {
    const fetchMock = stubFetch();
    const batteryRow: ReviewQueueRow = {
      ...row("7180001", { model_name: "EBATT718-12V150", nominal_voltage: 12 }),
      sets: { discharge_rates: [[1.75, 60, 100]] },
    };
    renderForm({ table: "batteries", rows: [batteryRow] });
    await chooseVerified();

    fireEvent.submit(formOf());
    await waitFor(() => expect(reviewPosts(fetchMock)).toHaveLength(1));
    const body = JSON.parse(String(reviewPosts(fetchMock)[0][1]?.body)) as { rows: Record<string, unknown>[] };
    expect(body).toEqual(buildReviewRequestBody("batteries", "verified", [batteryRow], "pdoc_ev_777", ""));
    expect(body.rows[0].sets).toEqual({ discharge_rates: [[1.75, 60, 100]] });
  });

  it("should report how many records were written and call onRecorded once on 200", async () => {
    stubFetch({ record: () => jsonResponse({ success: true, result: { reviewed: [{ id: "pc-1", reviewId: 1 }, { id: "pc-2", reviewId: 2 }] } }) });
    const { onRecorded } = renderForm({ rows: [ROW_A, row("pc-2", { model_number: "M-2", voltage_v: 48 })] });
    await chooseVerified();

    fireEvent.submit(formOf());
    expect(await screen.findByText("2 record(s) written")).toBeInTheDocument();
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });

  it("should show the server's 409 and 403 text and not call onRecorded", async () => {
    for (const [status, message] of [[409, "A row changed or no longer exists since you read it; nothing was written. Read the row again."], [403, "Only operator staff may record a review"]] as const) {
      cleanup();
      stubFetch({ record: () => jsonResponse({ success: false, error: { message } }, false, status) });
      const { onRecorded } = renderForm();
      await chooseVerified();

      fireEvent.submit(formOf());
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(onRecorded).not.toHaveBeenCalled();
      expect(screen.queryByText(/record\(s\) written/)).toBeNull();
    }
  });

  it("should read the evidence list on mount and again when documentsKey changes", async () => {
    const fetchMock = stubFetch();
    const { rerender } = renderForm();
    await waitFor(() => expect(evidenceGets(fetchMock)).toHaveLength(1));
    expect(evidenceGets(fetchMock)[0][1]).toMatchObject({ credentials: "include", cache: "no-store" });

    rerender({ documentsKey: 1 });
    await waitFor(() => expect(evidenceGets(fetchMock)).toHaveLength(2));
  });

  it("should say to store the document first when the list is empty", async () => {
    stubFetch({ documents: [] });
    renderForm();
    expect(await screen.findByText("Store the document first.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "flagged" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "why" } });
    expect(submitButton()).toBeEnabled();
  });

  it("should show the list error and no control that offers to verify all, and no row status", async () => {
    stubFetch({ listError: () => jsonResponse({ success: false, error: { message: "The list is unavailable" } }, false, 500) });
    renderForm();
    expect(await screen.findByText("The list is unavailable")).toBeInTheDocument();

    expect(screen.queryByText(/verify all/i)).toBeNull();
    expect(screen.queryByText("Row pc-1")).toBeNull();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Record review"]);
  });
});
