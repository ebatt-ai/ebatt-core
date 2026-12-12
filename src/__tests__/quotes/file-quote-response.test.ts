/**
 * EBATT-672 Sprint 2 — browser QUOTE_RESPONSE filer unit tests.
 *
 * `fileQuoteResponseDocument` renders `QuoteResponsePDF` from the accept 200 and
 * saves it as `QUOTE_RESPONSE`. The renderer and save are injected, so no real
 * PDF is produced here; the browser render itself is covered by the manual check
 * (SPEC §8).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Imported by QuoteResponsePDF.tsx at module-eval time; the stub keeps the node pool wasm-free.
vi.mock("@react-pdf/renderer", () => ({
  Document: () => null,
  Page: () => null,
  View: () => null,
  Text: () => null,
  StyleSheet: { create: (s: unknown) => s },
}));

import {
  fileQuoteResponseDocument,
  QUOTE_RESPONSE_TITLE_PREFIX,
} from "@/components/quotes/fileQuoteResponse";
import QuoteResponsePDF from "@/components/quotes/QuoteResponsePDF";
import type { ResponseFilingDeps } from "@/components/quotes/fileQuoteResponse";
import type { AcceptanceResult } from "@/lib/quotes/acceptance-queries";
import type { QuoteResponseRow } from "@/lib/quotes/queries";
import type { ReactElement } from "react";
import type { SaveToProjectInput, SaveToProjectResult } from "@/hooks/useSaveToProject";

const QUOTE_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const RESPONSE_ID = "resp-acc-001";
const PROJECT_ID = "proj-acc-001";
const ACCEPTED_AT = 1709827200;

function responseRow(overrides: Partial<QuoteResponseRow> = {}): QuoteResponseRow {
  return {
    id: RESPONSE_ID,
    quoteRequestId: QUOTE_ID,
    manufacturerId: 1,
    manufacturerName: "EverExceed",
    offeredModelName: "EX-VRLA-200",
    offeredChemistry: "VRLA",
    offeredCapacityAh: 200,
    offeredVoltage: 12,
    unitPriceAmount: 150,
    unitPriceCurrency: "USD",
    totalPriceAmount: 1500,
    quantityOffered: 10,
    leadTimeDays: 14,
    shippingCostAmount: null,
    shippingCostCurrency: null,
    shippingMethod: null,
    incoterm: null,
    originCountry: null,
    warrantyYears: 5,
    warrantyTerms: "Standard",
    paymentTerms: "Net 30",
    validUntil: null,
    conditionsText: null,
    meetsSpec: true,
    complianceNotes: null,
    batterySnapshotJson: '{"modelName":"EX-VRLA-200"}',
    status: "accepted",
    submittedAt: ACCEPTED_AT - 86400,
    createdAt: ACCEPTED_AT - 86400,
    ...overrides,
  };
}

type Accepted = Pick<AcceptanceResult, "acceptedResponse" | "projectId" | "acceptedAt">;

function accepted(overrides: Partial<Accepted> = {}): Accepted {
  return {
    acceptedResponse: responseRow(),
    projectId: PROJECT_ID,
    acceptedAt: ACCEPTED_AT,
    ...overrides,
  };
}

const BLOB = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: "application/pdf" });

function makeDeps() {
  const renderPdf = vi.fn(async (_element: ReactElement) => BLOB);
  const save = vi.fn(async (_input: SaveToProjectInput): Promise<SaveToProjectResult> => ({
    docRegisterId: "dr-resp-001",
    docVersionId: "dv-resp-001",
    revisionLetter: "A",
    docNumber: "PRJ-X-QUOTE_RESPONSE-001",
    sha256: "d".repeat(64),
    createdAt: "2026-05-04T00:00:00Z",
  }));
  const deps: ResponseFilingDeps = { renderPdf, save };
  return { renderPdf, save, deps };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fileQuoteResponseDocument — EBATT-672 Sprint 2", () => {
  it("1: renders QuoteResponsePDF from the accept 200 and saves QUOTE_RESPONSE", async () => {
    const row = responseRow();
    const { renderPdf, save, deps } = makeDeps();

    const outcome = await fileQuoteResponseDocument(accepted({ acceptedResponse: row }), deps);

    expect(renderPdf).toHaveBeenCalledTimes(1);
    const element = renderPdf.mock.calls[0][0] as { type: unknown; props: Record<string, unknown> };
    expect(element.type).toBe(QuoteResponsePDF);
    expect(element.props).toEqual({
      quoteResponseId: row.id,
      quoteRequestId: row.quoteRequestId,
      manufacturerName: row.manufacturerName,
      offeredModelName: row.offeredModelName,
      offeredChemistry: row.offeredChemistry,
      offeredCapacityAh: row.offeredCapacityAh,
      offeredVoltage: row.offeredVoltage,
      unitPriceAmount: row.unitPriceAmount,
      unitPriceCurrency: row.unitPriceCurrency,
      quantityOffered: row.quantityOffered,
      totalPriceAmount: row.totalPriceAmount,
      leadTimeDays: row.leadTimeDays,
      warrantyYears: row.warrantyYears,
      warrantyTerms: row.warrantyTerms,
      paymentTerms: row.paymentTerms,
      conditionsText: row.conditionsText,
      acceptedAt: ACCEPTED_AT,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toEqual({
      pdfBlob: BLOB,
      projectId: PROJECT_ID,
      docType: "QUOTE_RESPONSE",
      status: "S3",
      title: `${QUOTE_RESPONSE_TITLE_PREFIX}${row.manufacturerName}`,
    });
    expect(outcome).toEqual({ kind: "filed", docRegisterId: "dr-resp-001" });
  });

  it("2: a null projectId is skipped, nothing is rendered or saved, nothing is logged", async () => {
    const { renderPdf, save, deps } = makeDeps();

    const outcome = await fileQuoteResponseDocument(accepted({ projectId: null }), deps);

    expect(outcome).toEqual({ kind: "skipped", reason: "no_project" });
    expect(renderPdf).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("3: a rejected renderer is failed with the message, logged once, and never saved", async () => {
    const { renderPdf, save, deps } = makeDeps();
    renderPdf.mockRejectedValueOnce(new Error("render failed"));

    const outcome = await fileQuoteResponseDocument(accepted(), deps);

    expect(outcome).toEqual({ kind: "failed", message: "render failed" });
    expect(save).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(logged).toEqual({
      event: "quote_response_doc_file_failed",
      quoteId: QUOTE_ID,
      responseId: RESPONSE_ID,
      error: "render failed",
    });
  });

  it("4: a rejected save is failed with its message and the function resolves", async () => {
    const { save, deps } = makeDeps();
    save.mockRejectedValueOnce(new Error("Save failed (500)"));

    await expect(fileQuoteResponseDocument(accepted(), deps)).resolves.toEqual({
      kind: "failed",
      message: "Save failed (500)",
    });
  });
});
