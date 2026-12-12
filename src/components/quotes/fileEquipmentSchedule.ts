/**
 * EBATT-668 Sprint 2 — file the blank equipment Technical Schedule.
 *
 * Browser-only. Loaded by a dynamic `import()` from a client component (Sprint 3
 * wires it into `QuoteSubmitSection`); no route, `src/lib` or `ee/` module may
 * import it. It reads the RFQ back from the server, renders the schedule from the
 * STORED source, and uploads it through the existing schedules route. It never
 * throws: every path resolves to a `ScheduleFilingOutcome`.
 */
import React from "react";
import EquipmentSchedulePDF from "./EquipmentSchedulePDF";
import { EQUIPMENT_SOURCE_TYPE, parseEquipmentRfqSourceData } from "@/lib/quotes/equipment-rfq";

export type ScheduleFilingOutcome =
  | { kind: "filed"; docId: string; scheduleId: string }
  | { kind: "skipped"; reason: "not_equipment" | "no_project" }
  | { kind: "failed"; message: string };

export interface ScheduleFilingDeps {
  fetch: typeof fetch;
  /** Default: dynamic import of @react-pdf/renderer, then pdf(element).toBlob() — in the browser. */
  renderPdf: (element: React.ReactElement) => Promise<Blob>;
  now: () => Date;
}

const HTTP_CREATED = 201;

interface RfqReadBody {
  result?: {
    quote?: {
      id: string;
      title: string;
      sourceType: string;
      sourceDataJson: string | null;
      projectId: string | null;
    };
  };
}

interface ScheduleFiledBody {
  result?: { scheduleId: string; docId: string };
  error?: { message?: string };
}

async function renderInBrowser(element: React.ReactElement): Promise<Blob> {
  const { pdf } = await import("@react-pdf/renderer");
  return pdf(element as never).toBlob();
}

/** Logs one structured line and returns the failure. `message` is always a string. */
function failed(rfqId: string, message: string): ScheduleFilingOutcome {
  console.error(
    JSON.stringify({ event: "equipment_schedule_file_failed", rfqId, error: message }),
  );
  return { kind: "failed", message };
}

/** Never throws. Reads the RFQ back, renders the blank schedule, uploads it. */
export async function fileEquipmentSchedule(
  rfqId: string,
  deps: Partial<ScheduleFilingDeps> = {},
): Promise<ScheduleFilingOutcome> {
  const { fetch: fetchFn = fetch, renderPdf = renderInBrowser, now = () => new Date() } = deps;
  try {
    const read = await fetchFn(`/api/v1/quotes/${encodeURIComponent(rfqId)}`, {
      credentials: "include",
      cache: "no-store",
    });
    const body = (await read.json().catch(() => null)) as RfqReadBody | null;
    const rfq = body?.result?.quote;
    if (!read.ok || !rfq) return failed(rfqId, "The request could not be read back");
    if (rfq.sourceType !== EQUIPMENT_SOURCE_TYPE) return { kind: "skipped", reason: "not_equipment" };
    if (rfq.projectId === null) return { kind: "skipped", reason: "no_project" };
    const source = parseEquipmentRfqSourceData(rfq.sourceDataJson);
    if (source === null) return failed(rfqId, "The stored equipment source could not be read");
    const blob = await renderPdf(
      React.createElement(EquipmentSchedulePDF, {
        rfqId: rfq.id,
        rfqTitle: rfq.title,
        source,
        renderedAt: now().toISOString(),
      }),
    );
    const form = new FormData();
    form.append("file", blob, `equipment-schedule-${rfq.id}.pdf`);
    const res = await fetchFn(`/api/v1/quotes/${encodeURIComponent(rfqId)}/schedules`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
    const filed = (await res.json().catch(() => null)) as ScheduleFiledBody | null;
    if (res.status !== HTTP_CREATED || !filed?.result) {
      return failed(rfqId, filed?.error?.message ?? `Upload failed (${res.status})`);
    }
    return { kind: "filed", docId: filed.result.docId, scheduleId: filed.result.scheduleId };
  } catch (error) {
    return failed(rfqId, error instanceof Error ? error.message : String(error));
  }
}
