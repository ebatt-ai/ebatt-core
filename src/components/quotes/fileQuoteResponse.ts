/**
 * EBATT-672 Sprint 2 — file an accepted manufacturer response as `QUOTE_RESPONSE`.
 *
 * Browser-only. Loaded by a dynamic `import()` from a client component
 * (`QuoteAcceptanceActions`); no route, `src/lib` or `ee/` module may import it.
 * It renders `QuoteResponsePDF` from the accept 200's `acceptedResponse` (the
 * server's stored row as returned), never from card props, and uploads it
 * through `POST /api/v1/doc-register/save`. It never throws: every path resolves
 * to a `ResponseFilingOutcome`. Rendering on the Worker aborts (runtime Wasm
 * compile, #1834), so this runs in the browser only.
 */
import React from "react";
import QuoteResponsePDF from "./QuoteResponsePDF";
import type { AcceptanceResult } from "@/lib/quotes/acceptance-queries";
import type { SaveToProjectInput, SaveToProjectResult } from "@/hooks/useSaveToProject";

export type ResponseFilingOutcome =
  | { kind: "filed"; docRegisterId: string }
  | { kind: "skipped"; reason: "no_project" }
  | { kind: "failed"; message: string };

export interface ResponseFilingDeps {
  /** `useSaveToProject().save` — multipart + sha256 to POST /api/v1/doc-register/save. */
  save: (input: SaveToProjectInput) => Promise<SaveToProjectResult>;
  /** Default: dynamic import of @react-pdf/renderer, then pdf(element).toBlob() — in the browser. */
  renderPdf?: (element: React.ReactElement) => Promise<Blob>;
}

export const QUOTE_RESPONSE_TITLE_PREFIX = "Quote Response — ";

async function renderInBrowser(element: React.ReactElement): Promise<Blob> {
  const { pdf } = await import("@react-pdf/renderer");
  return pdf(element as never).toBlob();
}

/** Logs one structured line and returns the failure. `message` is always a string. */
function failed(quoteId: string, responseId: string, message: string): ResponseFilingOutcome {
  console.error(
    JSON.stringify({
      event: "quote_response_doc_file_failed",
      quoteId,
      responseId,
      error: message,
    }),
  );
  return { kind: "failed", message };
}

/** Never throws. Renders QuoteResponsePDF from the legacy accept 200 and saves QUOTE_RESPONSE. */
export async function fileQuoteResponseDocument(
  accepted: Pick<AcceptanceResult, "acceptedResponse" | "projectId" | "acceptedAt">,
  deps: ResponseFilingDeps,
): Promise<ResponseFilingOutcome> {
  const { save, renderPdf = renderInBrowser } = deps;
  const r = accepted.acceptedResponse;
  if (typeof accepted.projectId !== "string") return { kind: "skipped", reason: "no_project" };
  try {
    const blob = await renderPdf(
      React.createElement(QuoteResponsePDF, {
        quoteResponseId: r.id,
        quoteRequestId: r.quoteRequestId,
        manufacturerName: r.manufacturerName,
        offeredModelName: r.offeredModelName,
        offeredChemistry: r.offeredChemistry,
        offeredCapacityAh: r.offeredCapacityAh,
        offeredVoltage: r.offeredVoltage,
        unitPriceAmount: r.unitPriceAmount,
        unitPriceCurrency: r.unitPriceCurrency,
        quantityOffered: r.quantityOffered,
        totalPriceAmount: r.totalPriceAmount,
        leadTimeDays: r.leadTimeDays,
        warrantyYears: r.warrantyYears,
        warrantyTerms: r.warrantyTerms,
        paymentTerms: r.paymentTerms,
        conditionsText: r.conditionsText,
        acceptedAt: accepted.acceptedAt,
      }),
    );
    const saved = await save({
      pdfBlob: blob,
      projectId: accepted.projectId,
      docType: "QUOTE_RESPONSE",
      status: "S3",
      title: `${QUOTE_RESPONSE_TITLE_PREFIX}${r.manufacturerName}`,
    });
    return { kind: "filed", docRegisterId: saved.docRegisterId };
  } catch (error) {
    return failed(r.quoteRequestId, r.id, error instanceof Error ? error.message : String(error));
  }
}
