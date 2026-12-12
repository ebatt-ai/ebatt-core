"use client";

/**
 * Accept/reject action buttons for individual quote responses.
 * Shows confirmation modal on accept, handles API calls.
 * EBATT-047 Phase 4C.
 *
 * EBATT-672 Sprint 2 — after a legacy accept 200 that carries a project, the
 * browser files `QUOTE_RESPONSE` (`./fileQuoteResponse`) before `onAccepted()`,
 * because the parent refetch unmounts this card. The server no longer renders
 * or files it. A filing failure keeps the PO confirmation and offers a retry.
 */
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useSaveToProject } from "@/hooks/useSaveToProject";
import { formatCurrency } from "./QuoteResponseList";
import {
  AcceptedQuotePanel,
  OrderConfirmedPanel,
  parseLegacyAccept,
  letterEntryPath,
  useLetterPath,
  type LegacyAccept,
} from "./QuoteAcceptancePanels";

/** Statuses where acceptance/rejection is allowed */
const ACTIONABLE_QUOTE_STATUSES = ["sent", "responses_received"];

interface QuoteAcceptanceActionsProps {
  responseId: string;
  quoteId: string;
  quoteStatus: string;
  responseStatus: string;
  manufacturerName: string;
  totalPrice: number | null;
  currency: string;
  onAccepted: () => void;
}

type ActionState =
  | "idle" | "confirming" | "accepting" | "rejecting" | "accepted" | "rejected"
  | "error" | "filing" | "file_failed";

export default function QuoteAcceptanceActions({
  responseId,
  quoteId,
  quoteStatus,
  responseStatus,
  manufacturerName,
  totalPrice,
  currency,
  onAccepted,
}: QuoteAcceptanceActionsProps): React.ReactElement | null {
  const router = useRouter();
  const [state, setState] = useState<ActionState>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const { save } = useSaveToProject();
  const [heldAccept, setHeldAccept] = useState<LegacyAccept | null>(null);
  // Hooks run before every early return. A stored letter wins over the PO wording.
  const letterPath = useLetterPath(quoteId, responseStatus === "accepted");

  // Show status badges for already-decided responses
  if (responseStatus === "accepted") {
    if (letterPath.path !== null) return <AcceptedQuotePanel letterPath={letterPath.path} />;
    const poNumber = `EB-PO-${quoteId.slice(0, 8).toUpperCase()}`;
    return (
      <div className="mt-3 border-t border-slate-700 pt-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-green-500/20 text-green-300">
            Accepted
          </span>
          {letterPath.settled && <span className="text-xs text-slate-400">PO #{poNumber}</span>}
        </div>
      </div>
    );
  }

  if (responseStatus === "rejected") {
    return (
      <div className="mt-3 border-t border-slate-700 pt-3">
        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-red-500/20 text-red-300">
          Rejected
        </span>
      </div>
    );
  }

  // Hide actions when quote status doesn't allow acceptance
  if (!ACTIONABLE_QUOTE_STATUSES.includes(quoteStatus)) return null;

  // Hide actions for non-submitted responses
  if (responseStatus !== "submitted") return null;

  const priceDisplay = totalPrice != null ? formatCurrency(totalPrice, currency) : "quoted amount";
  const poNumber = `EB-PO-${quoteId.slice(0, 8).toUpperCase()}`;

  /** Never throws: a filing failure becomes `file_failed`, never the accept `error` state. */
  async function fileThenFinish(accepted: LegacyAccept): Promise<void> {
    setState("filing");
    setErrorMessage(null);
    try {
      const { fileQuoteResponseDocument } = await import("./fileQuoteResponse");
      const outcome = await fileQuoteResponseDocument(accepted, { save });
      if (outcome.kind === "failed") {
        setErrorMessage(`The quote is accepted. Its document was not saved: ${outcome.message}`);
        setState("file_failed");
        return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        JSON.stringify({
          event: "quote_response_doc_file_failed",
          quoteId,
          responseId: accepted.acceptedResponse.id,
          error: message,
        }),
      );
      setErrorMessage(`The quote is accepted. Its document was not saved: ${message}`);
      setState("file_failed");
      return;
    }
    setState("accepted");
    // Last statement: the parent refetch unmounts this card.
    onAccepted();
  }

  async function handleAccept(): Promise<void> {
    setState("accepting");
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}/accept`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ responseId }),
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        const entry = letterEntryPath(errData);
        if (entry !== null) {
          setState("idle");
          router.push(entry);
          return;
        }
        throw new Error(errData?.error?.message ?? `Acceptance failed (${res.status})`);
      }
      const body = (await res.json().catch(() => null)) as { result?: unknown } | null;
      const legacy = parseLegacyAccept(body?.result);
      if (legacy) {
        setHeldAccept(legacy);
        await fileThenFinish(legacy);
        return;
      }
      setState("accepted");
      onAccepted();
    } catch (err) {
      setState("error");
      setErrorMessage(err instanceof Error ? err.message : "Failed to accept quote");
    }
  }

  async function handleReject(): Promise<void> {
    setState("rejecting");
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}/responses/${responseId}/reject`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Rejection failed (${res.status})`);
      }
      setState("rejected");
      onAccepted();
    } catch (err) {
      setState("error");
      setErrorMessage(err instanceof Error ? err.message : "Failed to reject response");
    }
  }

  // Success state after accept
  if (state === "accepted") {
    return <OrderConfirmedPanel poNumber={poNumber} />;
  }

  // Filing the QUOTE_RESPONSE document from the accept 200 (EBATT-672)
  if (state === "filing") {
    return <OrderConfirmedPanel poNumber={poNumber}>
      <p className="mt-2 text-xs text-slate-400">Adding the quote document to the project…</p>
    </OrderConfirmedPanel>;
  }

  // The quote is accepted, but its document was not filed (EBATT-672)
  if (state === "file_failed") {
    return (
      <OrderConfirmedPanel poNumber={poNumber}>
        {errorMessage && <p className="mt-2 text-xs text-red-300">{errorMessage}</p>}
        <div className="mt-2 flex gap-2">
          <button onClick={() => { if (heldAccept) void fileThenFinish(heldAccept); }} className="px-3 py-1.5 text-xs font-medium rounded-lg bg-green-600 hover:bg-green-500 text-white transition-colors">Save to project documents</button>
          <button onClick={onAccepted} className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 transition-colors">Continue</button>
        </div>
      </OrderConfirmedPanel>
    );
  }

  // Success state after reject
  if (state === "rejected") {
    return (
      <div className="mt-3 border-t border-slate-700 pt-3">
        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-red-500/20 text-red-300">
          Rejected
        </span>
      </div>
    );
  }

  return (
    <div className="mt-3 border-t border-slate-700 pt-3">
      {/* Error state */}
      {state === "error" && errorMessage && (
        <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 p-2">
          <p className="text-xs text-red-300">{errorMessage}</p>
        </div>
      )}

      {/* Confirmation modal */}
      {state === "confirming" && (
        <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
          <p className="text-sm text-amber-200 font-medium">
            Accept {manufacturerName}&apos;s quote for {priceDisplay}?
          </p>
          <p className="text-xs text-slate-400">
            All other bids will be automatically rejected. This action cannot be undone.
          </p>
          <div className="flex gap-2">
            <button
              onClick={handleAccept}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-green-600 hover:bg-green-500 text-white transition-colors"
            >
              Confirm Acceptance
            </button>
            <button
              onClick={() => { setState("idle"); setErrorMessage(null); }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Action buttons */}
      {(state === "idle" || state === "error") && (
        <div className="flex items-center gap-2">
          <button
            onClick={() => setState("confirming")}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-green-600/20 border border-green-500/30 text-green-300 hover:bg-green-600/30 hover:border-green-400/50 transition-colors"
          >
            Accept Quote
          </button>
          <button
            onClick={handleReject}
            className="px-3 py-1.5 text-xs font-medium rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            Reject
          </button>
        </div>
      )}

      {/* Loading states */}
      {state === "accepting" && (
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <span className="inline-block w-2 h-2 rounded-full bg-green-400 animate-pulse" />
          Accepting quote...
        </div>
      )}
      {state === "rejecting" && (
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <span className="inline-block w-2 h-2 rounded-full bg-red-400 animate-pulse" />
          Rejecting response...
        </div>
      )}
    </div>
  );
}
