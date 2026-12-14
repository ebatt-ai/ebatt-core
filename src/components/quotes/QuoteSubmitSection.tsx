"use client";

/**
 * Submit action panel for draft quotes.
 * Extracted from QuoteDetailClient.tsx (EBATT-047 Phase 4B).
 *
 * A1 (EBATT-659): the copy and the button follow the routing block. On an owner-routed site the
 * request goes to the site owner by name, never to "matched manufacturers"; while the block is
 * still unknown the panel stays neutral rather than claiming a platform match.
 *
 * EBATT-668 Sprint 3: after a 200 for an `equipment_rack` RFQ the browser files the blank Technical
 * Schedule (dynamic `import()` of `./fileEquipmentSchedule`) before moving on. A filing failure
 * never becomes a submit failure: the request was sent.
 *
 * EBATT-672 Sprint 1: after a 200 whose quote has a project, the browser files the RFQ document
 * (dynamic `import()` of `./fileRfqDocument`) before the schedule; the server no longer renders it.
 * A retry never re-files a document that was already filed.
 */
import React, { useRef, useState } from "react";
import Link from "next/link";
import type { RfqRoutingBlock } from "@/lib/quotes/routing";
import { useSaveToProject } from "@/hooks/useSaveToProject";

// "equipment_rack" is EQUIPMENT_SOURCE_TYPE; it is not imported so the equipment contract and
// React-PDF load only on an equipment submit (quote-submit-schedule test 4 pins the two equal).
const EQUIPMENT_RACK_SOURCE = "equipment_rack";

/**
 * EBATT-866 operator amendment 2: every routing branch tells the buyer that the name and company
 * stored at submit may be shown to recipients. Appended once outside the routing ternary so no
 * branch can miss it; contact details are never disclosed.
 */
const BUYER_IDENTITY_NOTICE =
  "Recipients may see your name and company. We do not show them your email, phone or address unless you accept their quote.";

/** The submit 200's fields this panel forwards; each is read narrowly, never rendered raw. */
export type SubmittedData = { quote: unknown; matchResults: unknown; routing: unknown };
type FilingState = "idle" | "filing" | "failed";

/** The submit 200's quote is typed unknown; read only its sourceType. */
function isEquipmentSubmit(quote: unknown): boolean {
  return typeof quote === "object" && quote !== null
    && (quote as { sourceType?: unknown }).sourceType === EQUIPMENT_RACK_SOURCE;
}

/** The submit 200's quote is typed unknown; read only a string projectId. */
function hasProject(quote: unknown): boolean {
  return typeof quote === "object" && quote !== null
    && typeof (quote as { projectId?: unknown }).projectId === "string";
}

interface QuoteSubmitSectionProps {
  quoteId: string;
  onSubmitted: (data: SubmittedData) => void;
  /**
   * EBATT-984: the submit 200 was accepted and the browser is about to file documents. Fired
   * before the first filing step so the page can show the request as sent while this section
   * stays mounted for the filing status, the failure sentence and Retry. Never fired on a submit
   * error, on Retry filing, or on the no-document path (which goes straight to onSubmitted).
   */
  onSent?: (data: SubmittedData) => void;
  routing?: RfqRoutingBlock | null;
}

interface FilingStatusProps {
  filing: FilingState;
  filingError: string | null;
  onRetry: () => void;
  onContinue: () => void;
}

function FilingStatus({
  filing,
  filingError,
  onRetry,
  onContinue,
}: FilingStatusProps): React.ReactElement | null {
  if (filing === "filing") {
    return <p role="status" className="text-sm text-slate-400 mb-3">Request sent. Filing the project documents…</p>;
  }
  if (filing === "failed") {
    return (
      <div className="mb-3">
        <div role="alert" className="text-sm text-red-300 mb-3">
          Your request was sent. {filingError}
        </div>
        <div className="flex gap-3">
          <button type="button" onClick={onRetry} className="btn-primary">Retry filing</button>
          <button type="button" onClick={onContinue} className="text-slate-400 hover:text-slate-300 px-3 py-2 text-sm">
            Continue without filing
          </button>
        </div>
      </div>
    );
  }
  return null;
}

export default function QuoteSubmitSection({
  quoteId,
  onSubmitted,
  onSent,
  routing,
}: QuoteSubmitSectionProps): React.ReactElement {
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [filing, setFiling] = useState<FilingState>("idle");
  const [filingError, setFilingError] = useState<string | null>(null);
  const [stored, setStored] = useState<SubmittedData | null>(null);
  const { save } = useSaveToProject();
  const rfqDocId = useRef<string | null>(null);

  const ownerRouted = routing?.mode === "owner_only";
  const publisherRouted = routing?.mode === "publisher_routed";
  const ownerName = routing?.siteOwnerName ?? "the site owner";
  const publisherName = routing?.publisherName ?? "the publisher";
  // EBATT-684: on the platform branch, name the origin system's publisher only when submit writes
  // that invitation (the match/submit response's `derivedPublisherName`).
  const derivedName = routing?.mode === "platform" ? (routing.derivedPublisherName ?? null) : null;
  const routingCopy = ownerRouted
    ? `Submitting sends this request to ${ownerName}, the site owner for this site. You cannot edit after submission.`
    : publisherRouted
      ? `Submitting sends this request to ${publisherName}, the publisher of the selected standard system. You cannot edit after submission.`
      : derivedName !== null
        ? `Submitting sends your request to matched manufacturers and to ${derivedName}, the publisher of the standard system this design started from. You cannot edit after submission.`
        : routing
          ? "Submitting sends your request to matched manufacturers. You cannot edit after submission."
          : "Submitting sends your request for routing. You cannot edit after submission.";
  const submitCopy = `${routingCopy} ${BUYER_IDENTITY_NOTICE}`;
  const idleLabel = ownerRouted
    ? `Send to ${ownerName}`
    : publisherRouted
      ? `Send to ${publisherName}`
      : routing
        ? "Send to Manufacturers"
        : "Submit Request";

  /** Null when filed or skipped; otherwise the failure sentence. Never throws. */
  async function fileRfqStep(data: SubmittedData): Promise<string | null> {
    if (!hasProject(data.quote) || rfqDocId.current !== null) return null;
    try {
      const { fileRfqDocument } = await import("./fileRfqDocument");
      const outcome = await fileRfqDocument(quoteId, { save });
      if (outcome.kind === "failed") return `The request document was not filed: ${outcome.message}`;
      if (outcome.kind === "filed") rfqDocId.current = outcome.docRegisterId;
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ event: "quote_rfq_doc_file_failed", rfqId: quoteId, error: message }));
      return `The request document was not filed: ${message}`;
    }
  }

  /** Null when filed or skipped; otherwise the failure sentence. Never throws. */
  async function fileScheduleStep(): Promise<string | null> {
    try {
      const { fileEquipmentSchedule } = await import("./fileEquipmentSchedule");
      const outcome = await fileEquipmentSchedule(quoteId);
      if (outcome.kind === "failed") {
        return `The equipment schedule was not filed: ${outcome.message}`;
      }
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ event: "equipment_schedule_file_failed", rfqId: quoteId, error: message }));
      return `The equipment schedule was not filed: ${message}`;
    }
  }

  async function fileDocuments(data: SubmittedData): Promise<void> {
    setFiling("filing");
    setFilingError(null);
    const failure = (await fileRfqStep(data)) ?? (isEquipmentSubmit(data.quote) ? await fileScheduleStep() : null);
    if (failure !== null) {
      setFilingError(failure);
      setFiling("failed");
      return;
    }
    // Last statement: the parent unmounts this section once onSubmitted lands.
    onSubmitted(data);
  }

  async function handleSubmit(): Promise<void> {
    setSubmitting(true);
    setSubmitError(null);
    let submitted: SubmittedData;
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}/submit`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Submission failed (${res.status})`);
      }
      const body = await res.json();
      submitted = {
        quote: body.result?.quote ?? null,
        matchResults: body.result?.matchResults ?? null,
        routing: body.result?.routing ?? null,
      };
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to submit quote");
      return;
    } finally {
      setSubmitting(false);
    }
    if (hasProject(submitted.quote) || isEquipmentSubmit(submitted.quote)) {
      setStored(submitted);
      // EBATT-984: the request is stored as submitted; the page may show it before the filer runs.
      onSent?.(submitted);
      await fileDocuments(submitted);
    } else {
      onSubmitted(submitted);
    }
  }

  return (
    <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-4">
      <FilingStatus
        filing={filing}
        filingError={filingError}
        onRetry={() => { if (stored) void fileDocuments(stored); }}
        onContinue={() => { if (stored) onSubmitted(stored); }}
      />
      {filing === "idle" && (
        <>
          <h2 className="text-sm font-medium text-blue-300 mb-2">Ready to Submit?</h2>
          <p className="text-sm text-slate-400 mb-3">{submitCopy}</p>
          {submitError && <div className="mb-3 text-sm text-red-300">{submitError}</div>}
          <div className="flex gap-3">
            <button onClick={handleSubmit} disabled={submitting} className="btn-primary disabled:opacity-50">
              {submitting ? "Submitting..." : idleLabel}
            </button>
            <Link href={`/quotes/new?draftId=${quoteId}`} className="text-slate-400 hover:text-slate-300 px-3 py-2 text-sm">
              Edit Draft
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
