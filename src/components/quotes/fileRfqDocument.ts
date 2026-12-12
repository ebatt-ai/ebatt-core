/**
 * EBATT-672 Sprint 1 — file the issued RFQ as a `QUOTE_RFQ` document.
 *
 * Browser-only. Loaded by a dynamic `import()` from a client component
 * (`QuoteSubmitSection`); no route, `src/lib` or `ee/` module may import it.
 * It reads the RFQ back from the server, renders `RFQRequestPDF` from the
 * STORED row (never from form state), and uploads it through
 * `POST /api/v1/doc-register/save`. It never throws: every path resolves to an
 * `RfqFilingOutcome`. Rendering on the Worker aborts (runtime Wasm compile,
 * #1834), so this runs in the browser only.
 */
import React from "react";
import RFQRequestPDF from "./RFQRequestPDF";
import type { QuoteRequestRow } from "@/lib/quotes/queries";
import type { SaveToProjectInput, SaveToProjectResult } from "@/hooks/useSaveToProject";

export type RfqFilingOutcome =
  | { kind: "filed"; docRegisterId: string }
  | { kind: "skipped"; reason: "no_project" }
  | { kind: "failed"; message: string };

export interface RfqFilingDeps {
  /** `useSaveToProject().save` — multipart + sha256 to POST /api/v1/doc-register/save. */
  save: (input: SaveToProjectInput) => Promise<SaveToProjectResult>;
  fetch?: typeof fetch;
  /** Default: dynamic import of @react-pdf/renderer, then pdf(element).toBlob() — in the browser. */
  renderPdf?: (element: React.ReactElement) => Promise<Blob>;
}

export const RFQ_DOCUMENT_TITLE_PREFIX = "RFQ — ";

type RfqReadBack = Pick<
  QuoteRequestRow,
  | "id" | "title" | "chemistry" | "systemVoltage" | "minCapacityAh" | "quantity"
  | "deliveryRegion" | "requiredByDate" | "requirementsText" | "sentAt" | "projectId"
>;

interface RfqReadBody {
  result?: { quote?: RfqReadBack };
}

async function renderInBrowser(element: React.ReactElement): Promise<Blob> {
  const { pdf } = await import("@react-pdf/renderer");
  return pdf(element as never).toBlob();
}

/** Logs one structured line and returns the failure. `message` is always a string. */
function failed(rfqId: string, message: string): RfqFilingOutcome {
  console.error(
    JSON.stringify({ event: "quote_rfq_doc_file_failed", rfqId, error: message }),
  );
  return { kind: "failed", message };
}

/** Never throws. Reads the RFQ back, renders RFQRequestPDF from the stored row, saves QUOTE_RFQ. */
export async function fileRfqDocument(
  rfqId: string,
  deps: RfqFilingDeps,
): Promise<RfqFilingOutcome> {
  const { save, fetch: fetchFn = fetch, renderPdf = renderInBrowser } = deps;
  try {
    const read = await fetchFn(`/api/v1/quotes/${encodeURIComponent(rfqId)}`, {
      credentials: "include",
      cache: "no-store",
    });
    const body = (await read.json().catch(() => null)) as RfqReadBody | null;
    const rfq = body?.result?.quote;
    if (!read.ok || !rfq) return failed(rfqId, "The request could not be read back");
    if (typeof rfq.projectId !== "string") return { kind: "skipped", reason: "no_project" };
    if (rfq.sentAt === null) return failed(rfqId, "The request has not been issued");
    const blob = await renderPdf(
      React.createElement(RFQRequestPDF, {
        quoteRequestId: rfq.id,
        title: rfq.title,
        chemistry: rfq.chemistry,
        systemVoltage: rfq.systemVoltage,
        minCapacityAh: rfq.minCapacityAh,
        quantity: rfq.quantity,
        deliveryRegion: rfq.deliveryRegion,
        requiredByDate: rfq.requiredByDate,
        requirementsText: rfq.requirementsText,
        issuedAt: rfq.sentAt,
      }),
    );
    const saved = await save({
      pdfBlob: blob,
      projectId: rfq.projectId,
      docType: "QUOTE_RFQ",
      status: "S3",
      title: `${RFQ_DOCUMENT_TITLE_PREFIX}${rfq.id}`,
    });
    return { kind: "filed", docRegisterId: saved.docRegisterId };
  } catch (error) {
    return failed(rfqId, error instanceof Error ? error.message : String(error));
  }
}
