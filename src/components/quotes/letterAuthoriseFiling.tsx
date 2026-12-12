"use client";

/**
 * EBATT-BUGFIX-2872 — the browser filing step after a legacy letter authorise.
 *
 * The authorise 200 carries the accept's stored row, project and timestamp; this module parses
 * that result, loads `./fileQuoteResponse` by dynamic import (never statically: #1834 renders the
 * PDF in the browser only) and files `QUOTE_RESPONSE` before the screen navigates. A failure is a
 * held payload plus a non-navigating panel, never an authorise failure and never a `letter-error`.
 */
import React from "react";
import Link from "next/link";
import { parseLegacyAccept, type LegacyAccept } from "./QuoteAcceptancePanels";
import type { SaveToProjectInput, SaveToProjectResult } from "@/hooks/useSaveToProject";

export interface AuthorisePreview {
  bodySha256: string;
  signatoryName: string;
  signatoryTitle: string;
  endDate: string;
  buyer: { address: string | null; phone: string | null };
}

export interface AuthorisePayload {
  success?: boolean;
  result?: unknown;
  error?: { message?: string; details?: { code?: string } };
}

export interface AuthoriseResponse {
  status: number;
  payload: AuthorisePayload | null;
}

export type FilingOutcome =
  | { kind: "filed" }
  | { kind: "skipped" }
  | { kind: "failed"; message: string };

type Save = (input: SaveToProjectInput) => Promise<SaveToProjectResult>;

/** The authorise POST moved verbatim from the screen so LetterOfIntentClient stays under 300 lines. */
export async function postAuthorise(
  quoteId: string,
  responseId: string | null,
  preview: AuthorisePreview,
  previewOrder: number[],
): Promise<AuthoriseResponse> {
  const res = await fetch(
    `/api/v1/quotes/${encodeURIComponent(quoteId)}/letter/authorise`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        ...(responseId ? { responseId } : {}),
        bodySha256: preview.bodySha256,
        signatoryName: preview.signatoryName,
        signatoryTitle: preview.signatoryTitle,
        authorityConfirmed: true,
        endDate: preview.endDate,
        order: previewOrder,
        buyerAddress: preview.buyer.address ?? "",
        buyerPhone: preview.buyer.phone ?? "",
      }),
    },
  );
  const payload = (await res.json().catch(() => null)) as AuthorisePayload | null;
  return { status: res.status, payload };
}

/** Never throws: a failed filer or dynamic import is an outcome, not an exception. */
async function runFiler(accepted: LegacyAccept, save: Save): Promise<FilingOutcome> {
  try {
    const { fileQuoteResponseDocument } = await import("./fileQuoteResponse");
    const filed = await fileQuoteResponseDocument(accepted, { save });
    if (filed.kind === "failed") return { kind: "failed", message: filed.message };
    return { kind: filed.kind };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      JSON.stringify({
        event: "quote_response_doc_file_failed",
        quoteId: accepted.acceptedResponse.quoteRequestId,
        responseId: accepted.acceptedResponse.id,
        error: message,
      }),
    );
    return { kind: "failed", message };
  }
}

/** Parse the 200's result and file it; `null` (a q_ quote or no project) is a skip. */
export async function fileAuthoriseResult(
  result: unknown,
  save: Save,
): Promise<{ outcome: FilingOutcome; accepted: LegacyAccept | null }> {
  const accepted = parseLegacyAccept(result);
  if (accepted === null) return { outcome: { kind: "skipped" }, accepted: null };
  return { outcome: await runFiler(accepted, save), accepted };
}

/** Retry a held payload; the same never-throwing path. */
export function retryAuthoriseFiling(accepted: LegacyAccept, save: Save): Promise<FilingOutcome> {
  return runFiler(accepted, save);
}

/** The failure panel: accepted and authorised, document not saved, retry or go to the quote. */
export function LetterFilingFailurePanel({
  quoteId,
  message,
  busy,
  onRetry,
}: {
  quoteId: string;
  message: string;
  busy: boolean;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <div data-testid="letter-filing-failure">
      <p>
        The letter is authorised and the quote is accepted. Its document was not saved: {message}
      </p>
      <button type="button" onClick={onRetry} disabled={busy}>
        Try again
      </button>
      <Link href={`/quotes/${encodeURIComponent(quoteId)}`}>Back to the quote</Link>
    </div>
  );
}

/** Runs the filing step, navigates on filed/skipped, and holds a retry panel on failure. */
export function useLetterFiling(
  quoteId: string,
  save: Save,
  onFiled: () => void,
): { run: (result: unknown) => Promise<FilingOutcome>; panel: React.ReactNode } {
  const [failure, setFailure] = React.useState<{ accepted: LegacyAccept; message: string } | null>(
    null,
  );
  const [busy, setBusy] = React.useState(false);

  const run = React.useCallback(
    async (result: unknown): Promise<FilingOutcome> => {
      const { outcome, accepted } = await fileAuthoriseResult(result, save);
      if (outcome.kind === "failed" && accepted !== null) {
        setFailure({ accepted, message: outcome.message });
        return outcome;
      }
      onFiled();
      return outcome;
    },
    [save, onFiled],
  );

  const retry = React.useCallback(async (): Promise<void> => {
    if (failure === null) return;
    setBusy(true);
    const outcome = await retryAuthoriseFiling(failure.accepted, save);
    setBusy(false);
    if (outcome.kind === "failed") {
      setFailure({ accepted: failure.accepted, message: outcome.message });
      return;
    }
    setFailure(null);
    onFiled();
  }, [failure, save, onFiled]);

  const panel =
    failure === null ? null : (
      <LetterFilingFailurePanel
        quoteId={quoteId}
        message={failure.message}
        busy={busy}
        onRetry={() => void retry()}
      />
    );
  return { run, panel };
}
