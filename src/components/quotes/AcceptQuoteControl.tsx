"use client";

/**
 * EBATT-668 Sprint 5 — the buyer's accept control (SPEC §4.7).
 *
 * Posts the guarded accept through the server seam `src/lib/ee-bridge/quotes.ts`, then renders the accepted-quote
 * copy in the browser (C1) from the server's view and files it through the doc-register save flow
 * as `QUOTE_RESPONSE`. The copy is not atomic with acceptance (SPEC §2.3): the quote is accepted
 * the moment the POST answers 200, and a failed filing only shows the failure sentence with a
 * retry button. The control never reads the seller's cost or provenance fields — the buyer view
 * masks them, and the accepted-quote document renders only buyer-visible columns.
 *
 * The renderer and the accepted-quote document (through the client seam
 * `src/lib/ee-bridge/accepted-quote-pdf.ts`) load through `import()` only: neither is reachable
 * from a Worker, and a static import would pull the renderer into the client chunk up front.
 */
import React, { createElement, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSaveToProject } from "@/hooks/useSaveToProject";
import type { QuoteView } from "@/lib/quotes/quote-types";
import { letterEntryPath, useLetterPath } from "./QuoteAcceptancePanels";

export interface AcceptQuoteControlProps {
  quote: QuoteView;
  /** Called with the 200's buyer view; the page replaces its quote with it. */
  onAccepted: (view: QuoteView) => void;
}

export const ACCEPTED_QUOTE_TITLE_PREFIX = "Accepted quote — ";

interface AcceptEnvelope {
  success?: boolean;
  result?: { quote?: QuoteView; acceptedAt?: unknown };
  error?: { message?: string };
}

const LINK_CLASS = "text-sky-400 hover:text-sky-300";
const BUTTON_CLASS = "rounded bg-sky-600 px-2 py-1 text-xs text-white disabled:opacity-50";

export default function AcceptQuoteControl(
  { quote, onAccepted }: AcceptQuoteControlProps,
): React.ReactElement | null {
  const router = useRouter();
  const { save } = useSaveToProject();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptedAt, setAcceptedAt] = useState<string | null>(null);
  const [docRegisterId, setDocRegisterId] = useState<string | null>(null);

  /** Render the accepted copy from a server view and file it; never from form or page state. */
  async function fileCopy(view: QuoteView, at: string | null): Promise<void> {
    if (view.projectId === null) return;
    setBusy(true);
    setError(null);
    try {
      const [{ pdf }, { default: AcceptedQuotePDF }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/lib/ee-bridge/accepted-quote-pdf"),
      ]);
      const pdfBlob = await pdf(
        createElement(AcceptedQuotePDF, { quote: view, acceptedAt: at }) as never,
      ).toBlob();
      const saved = await save({
        pdfBlob,
        projectId: view.projectId,
        docType: "QUOTE_RESPONSE",
        status: "S3",
        title: `${ACCEPTED_QUOTE_TITLE_PREFIX}${view.id}`,
      });
      setDocRegisterId(saved.docRegisterId);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      console.error(
        JSON.stringify({ event: "accepted_quote_file_failed", quoteId: view.id, error: message }),
      );
      setError(`The quote is accepted. Its document was not saved: ${message}`);
    } finally {
      setBusy(false);
    }
  }

  /** POST the guarded accept (no body), then file the copy from the 200's view. */
  async function accept(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/quotes/${encodeURIComponent(quote.id)}/accept`, {
        method: "POST",
        credentials: "include",
      });
      const body = (await res.json().catch(() => null)) as AcceptEnvelope | null;
      const view = body?.result?.quote;
      if (!res.ok || body?.success !== true || view == null) {
        const entry = letterEntryPath(body);
        if (entry !== null) {
          setBusy(false);
          router.push(entry);
          return;
        }
        setError(body?.error?.message ?? `Accept failed (${res.status})`);
        setBusy(false);
        return;
      }
      const at = typeof body.result?.acceptedAt === "string" ? body.result.acceptedAt : null;
      onAccepted(view);
      setAcceptedAt(at);
      await fileCopy(view, at);
    } catch (caught) {
      // The accept never happened, so there is no accepted quote to file and no
      // `accepted_quote_file_failed` line to log — only the transport error to show.
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  }

  // Hooks run before the viewer early return. A stored letter replaces the accept claim.
  const letterPath = useLetterPath(quote.id, quote.status === "accepted");
  if (quote.viewer !== "buyer") return null;

  const accepted = quote.status === "accepted";
  const canAccept = quote.status === "issued" && quote.firmness === "firm";

  return (
    <div data-testid="accept-quote-control" className="space-y-2">
      {accepted && letterPath.path !== null && (
        <p className="text-sm text-slate-200">
          Quote accepted. <Link className={LINK_CLASS} href={letterPath.path}>Letter of Intent</Link>
        </p>
      )}
      {canAccept && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void accept()}
          className={BUTTON_CLASS}
        >
          {busy ? "Accepting…" : "Accept quote"}
        </button>
      )}
      {accepted && quote.projectId !== null && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link className={LINK_CLASS} href={`/projects/${quote.projectId}`}>Project documents</Link>
          {docRegisterId !== null ? (
            <a
              className={LINK_CLASS}
              href={`/api/v1/doc-register/${docRegisterId}/download?projectId=${quote.projectId}`}
            >
              Download accepted quote
            </a>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void fileCopy(quote, acceptedAt)}
              className={BUTTON_CLASS}
            >
              Save to project documents
            </button>
          )}
        </div>
      )}
      {error !== null && (
        <p role="alert" className="rounded border border-red-700 bg-red-900/30 p-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
