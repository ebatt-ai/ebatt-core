/**
 * EBATT-672 Sprint 1 — browser RFQ filer unit tests.
 *
 * `fileRfqDocument` reads the RFQ back, renders `RFQRequestPDF` from the stored row and saves it as
 * `QUOTE_RFQ`. The renderer, fetch and save are injected, so no real PDF is produced here; the
 * browser render itself is covered by the manual check (SPEC §8).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Imported by RFQRequestPDF.tsx at module-eval time; the stub keeps the node pool wasm-free.
vi.mock("@react-pdf/renderer", () => ({
  Document: () => null,
  Page: () => null,
  View: () => null,
  Text: () => null,
  StyleSheet: { create: (s: unknown) => s },
}));

import { fileRfqDocument, RFQ_DOCUMENT_TITLE_PREFIX } from "@/components/quotes/fileRfqDocument";
import RFQRequestPDF from "@/components/quotes/RFQRequestPDF";
import type { RfqFilingDeps } from "@/components/quotes/fileRfqDocument";
import type { ReactElement } from "react";
import type { SaveToProjectInput, SaveToProjectResult } from "@/hooks/useSaveToProject";

const RFQ_ID = "quote-rfq-uuid-0001";
const PROJECT_ID = "proj-rfq-001";
const SENT_AT = 1709827200;

interface ReadBack {
  id: string;
  title: string;
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  quantity: number;
  deliveryRegion: string | null;
  requiredByDate: string | null;
  requirementsText: string | null;
  sentAt: number | null;
  projectId: string | null;
}

function readBack(overrides: Partial<ReadBack> = {}): ReadBack {
  return {
    id: RFQ_ID,
    title: "48V VRLA Telecom Bank",
    chemistry: "VRLA",
    systemVoltage: 48,
    minCapacityAh: 200,
    quantity: 10,
    deliveryRegion: "north_america",
    requiredByDate: "2026-06-01",
    requirementsText: "Seismic rack required",
    sentAt: SENT_AT,
    projectId: PROJECT_ID,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const BLOB = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: "application/pdf" });

function makeDeps(quote: ReadBack | null, status = 200) {
  const fetchMock = vi.fn(
    async (_url: string, _init?: RequestInit) => jsonResponse({ result: { quote } }, status),
  );
  const renderPdf = vi.fn(async (_element: ReactElement) => BLOB);
  const save = vi.fn(async (_input: SaveToProjectInput): Promise<SaveToProjectResult> => ({
    docRegisterId: "dr-rfq-001",
    docVersionId: "dv-rfq-001",
    revisionLetter: "A",
    docNumber: "PRJ-X-QUOTE_RFQ-001",
    sha256: "a".repeat(64),
    createdAt: "2026-05-04T00:00:00Z",
  }));
  const deps: RfqFilingDeps = { fetch: fetchMock as unknown as typeof fetch, renderPdf, save };
  return { fetchMock, renderPdf, save, deps };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fileRfqDocument — EBATT-672 Sprint 1", () => {
  it("1: renders RFQRequestPDF from the read-back and saves QUOTE_RFQ", async () => {
    const quote = readBack();
    const { fetchMock, renderPdf, save, deps } = makeDeps(quote);

    const outcome = await fileRfqDocument(RFQ_ID, deps);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/v1/quotes/${RFQ_ID}`);
    expect(renderPdf).toHaveBeenCalledTimes(1);
    const element = renderPdf.mock.calls[0][0] as { type: unknown; props: Record<string, unknown> };
    expect(element.type).toBe(RFQRequestPDF);
    expect(element.props).toEqual({
      quoteRequestId: RFQ_ID,
      title: quote.title,
      chemistry: quote.chemistry,
      systemVoltage: quote.systemVoltage,
      minCapacityAh: quote.minCapacityAh,
      quantity: quote.quantity,
      deliveryRegion: quote.deliveryRegion,
      requiredByDate: quote.requiredByDate,
      requirementsText: quote.requirementsText,
      issuedAt: SENT_AT,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toEqual({
      pdfBlob: BLOB,
      projectId: PROJECT_ID,
      docType: "QUOTE_RFQ",
      status: "S3",
      title: `${RFQ_DOCUMENT_TITLE_PREFIX}${RFQ_ID}`,
    });
    expect(outcome).toEqual({ kind: "filed", docRegisterId: "dr-rfq-001" });
  });

  it("2: a read-back without a project is skipped and nothing is rendered or saved", async () => {
    const { renderPdf, save, deps } = makeDeps(readBack({ projectId: null }));

    const outcome = await fileRfqDocument(RFQ_ID, deps);

    expect(outcome).toEqual({ kind: "skipped", reason: "no_project" });
    expect(renderPdf).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("3: a failed read-back or a body without a quote resolves to failed", async () => {
    const nonOk = makeDeps(readBack(), 500);
    expect(await fileRfqDocument(RFQ_ID, nonOk.deps)).toEqual({
      kind: "failed",
      message: "The request could not be read back",
    });
    expect(nonOk.renderPdf).not.toHaveBeenCalled();
    expect(nonOk.save).not.toHaveBeenCalled();

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ result: {} }));
    const renderPdf = vi.fn(async (_element: ReactElement) => BLOB);
    const save = vi.fn();
    const outcome = await fileRfqDocument(RFQ_ID, {
      fetch: fetchMock as unknown as typeof fetch,
      renderPdf,
      save,
    });
    expect(outcome).toEqual({ kind: "failed", message: "The request could not be read back" });
    expect(renderPdf).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("4: a rejected renderer is failed with the message, logged once, and never saved", async () => {
    const { renderPdf, save, deps } = makeDeps(readBack());
    renderPdf.mockRejectedValueOnce(new Error("render failed"));

    const outcome = await fileRfqDocument(RFQ_ID, deps);

    expect(outcome).toEqual({ kind: "failed", message: "render failed" });
    expect(save).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(logged).toEqual({
      event: "quote_rfq_doc_file_failed",
      rfqId: RFQ_ID,
      error: "render failed",
    });
  });

  it("5: a rejected save is failed with its message and the function resolves", async () => {
    const { save, deps } = makeDeps(readBack());
    save.mockRejectedValueOnce(new Error("Save failed (500)"));

    await expect(fileRfqDocument(RFQ_ID, deps)).resolves.toEqual({
      kind: "failed",
      message: "Save failed (500)",
    });
  });

  it("6: sentAt null is failed and nothing is rendered", async () => {
    const { renderPdf, save, deps } = makeDeps(readBack({ sentAt: null }));

    const outcome = await fileRfqDocument(RFQ_ID, deps);

    expect(outcome).toEqual({ kind: "failed", message: "The request has not been issued" });
    expect(renderPdf).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
