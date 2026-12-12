"use client";

/**
 * EBATT-870 Sprint 6 — the shared accept panels and the `letter_required` entry helper.
 *
 * `LegacyAccept`, `parseLegacyAccept` and `OrderConfirmedPanel` moved here verbatim from
 * `QuoteAcceptanceActions.tsx` so both accept surfaces can share them and the actions file stays
 * within its 300-line gate. `letterEntryPath` reads the accept route's SPEC §5 refusal envelope.
 */
import React from "react";
import Link from "next/link";
import type { AcceptanceResult } from "@/lib/quotes/acceptance-queries";

export type LegacyAccept = Pick<AcceptanceResult, "acceptedResponse" | "projectId" | "acceptedAt">;

/** The accept 200's `result`, only when it carries what the browser filer needs. */
export function parseLegacyAccept(result: unknown): LegacyAccept | null {
  if (typeof result !== "object" || result === null) return null;
  const r = result as Record<string, unknown>;
  if (typeof r.acceptedResponse !== "object" || r.acceptedResponse === null) return null;
  if (typeof r.projectId !== "string" || typeof r.acceptedAt !== "number") return null;
  return r as unknown as LegacyAccept;
}

export interface LetterPathState {
  /** The buyer read page for a stored letter, or null when the quote has none. */
  path: string | null;
  /**
   * True only once the read has settled: 200 (a letter) or an explicit 404 (no letter). A 5xx or
   * a transport failure leaves it false, so no surface asserts an order it cannot prove.
   */
  settled: boolean;
}

/** 200 → the read page; an explicit 404 → no letter; anything else stays unsettled. */
export function useLetterPath(quoteId: string, enabled: boolean): LetterPathState {
  const [state, setState] = React.useState<LetterPathState>({ path: null, settled: false });
  React.useEffect(() => {
    if (!enabled) {
      setState({ path: null, settled: false });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/v1/quotes/${encodeURIComponent(quoteId)}/letter/status`,
          { credentials: "include", cache: "no-store" },
        );
        if (cancelled) return;
        if (!res.ok) {
          // Only an explicit 404 means "no letter". A 5xx must not claim a PO.
          setState({ path: null, settled: res.status === 404 });
          return;
        }
        setState({
          path: `/quotes/${encodeURIComponent(quoteId)}/letter/read`,
          settled: true,
        });
      } catch {
        // A transport failure must not render an order claim; leave the surface unsettled.
        if (!cancelled) setState({ path: null, settled: false });
      }
    })();
    return () => { cancelled = true; };
  }, [quoteId, enabled]);
  return state;
}

/** The accepted state when a stored letter exists: "Quote accepted" plus its read link. */
export function AcceptedQuotePanel({ letterPath }: { letterPath: string }): React.ReactElement {
  return (
    <div className="mt-3 border-t border-slate-700 pt-3">
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-green-500/20 text-green-300">
          Quote accepted
        </span>
        <Link className="text-xs text-sky-400 hover:text-sky-300" href={letterPath}>
          Letter of Intent
        </Link>
      </div>
    </div>
  );
}

/** The green "Order confirmed" panel shared by the accepted / filing / file_failed states. */
export function OrderConfirmedPanel({
  poNumber,
  children,
}: { poNumber: string; children?: React.ReactNode }): React.ReactElement {
  return (
    <div className="mt-3 border-t border-slate-700 pt-3">
      <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-3">
        <p className="text-sm text-green-300 font-medium">Order confirmed! PO #{poNumber}</p>
        {children}
      </div>
    </div>
  );
}

/** The ordered-list markup of the letter screen; state and `move` stay in the client. */
export function LetterOrderList({
  entries,
  busy,
  onMove,
}: {
  entries: ReadonlyArray<{ rank: number; label: string }>;
  busy: boolean;
  onMove: (index: number, delta: number) => void;
}): React.ReactElement {
  return (
    <ol data-testid="letter-order">
      {entries.map((entry, index) => (
        <li key={entry.rank}>
          {entry.rank}. {entry.label}{" "}
          <button
            type="button"
            aria-label={`Move document ${entry.rank} up`}
            disabled={index === 0 || busy}
            onClick={() => onMove(index, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={`Move document ${entry.rank} down`}
            disabled={index === entries.length - 1 || busy}
            onClick={() => onMove(index, 1)}
          >
            ↓
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The letter screen's path from a `letter_required` refusal, else null. */
export function letterEntryPath(payload: unknown): string | null {
  const details = (payload as { error?: { details?: { code?: unknown; letterPath?: unknown } } })
    ?.error?.details;
  return details?.code === "letter_required" && typeof details.letterPath === "string"
    ? details.letterPath
    : null;
}
