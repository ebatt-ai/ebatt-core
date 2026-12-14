"use client";

/**
 * EBATT-984: the submit state that must outlive the panel's first estimate of "done".
 *
 * `onSent` marks the request as sent as soon as the submit 200 is accepted, and `onSubmitted`
 * only closes the panel once filing has finished (or was abandoned). The page mounts the panel on
 * `isDraft || sectionOpen`, so this split is what keeps the filing status, the failure sentence
 * and Retry mounted while the card already shows the sent request. This module owns the submit
 * routing, the section-open flag and the two handlers; the page keeps its own quote state and
 * passes its setter and its quiet `fetchQuote`, so no page state moves.
 */
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { RfqRoutingBlock } from "@/lib/quotes/routing";
import type { SubmittedData } from "./QuoteSubmitSection";

export interface QuoteSubmitState {
  /** The submit response's routing; null until a submit was accepted. */
  routing: RfqRoutingBlock | null;
  /** True from `onSent` until `onSubmitted`: the section must stay mounted for filing. */
  sectionOpen: boolean;
  onSent: (data: SubmittedData) => void;
  onSubmitted: (data: SubmittedData) => void;
}

interface Args<T> {
  /** `GET /api/v1/quotes/{id}`; `true` = quiet (no page loading flag, no page-level error). */
  fetchQuote: (quiet?: boolean) => Promise<void>;
  /** The page's setter for its quote state. */
  setQuote: Dispatch<SetStateAction<T | null>>;
}

export function useQuoteSubmitState<T>({ fetchQuote, setQuote }: Args<T>): QuoteSubmitState {
  const [routing, setRouting] = useState<RfqRoutingBlock | null>(null);
  const [sectionOpen, setSectionOpen] = useState(false);
  const sentRef = useRef(false);

  const apply = useCallback(
    (data: SubmittedData): void => {
      setQuote((data.quote as T | null) ?? null);
      setRouting((data.routing as RfqRoutingBlock | null) ?? null);
      void fetchQuote(true); // EBATT-785: stored recipients, not this response's matches
    },
    [fetchQuote, setQuote],
  );

  const onSent = useCallback(
    (data: SubmittedData): void => {
      sentRef.current = true;
      setSectionOpen(true);
      apply(data);
    },
    [apply],
  );

  const onSubmitted = useCallback(
    (data: SubmittedData): void => {
      setSectionOpen(false);
      if (sentRef.current) {
        // onSent already replaced the draft with the sent quote. A final refresh must not put
        // the recipients-less submit response back if this read fails.
        void fetchQuote(true);
        return;
      }
      apply(data); // no-document path: today's behaviour
    },
    [apply, fetchQuote],
  );

  return { routing, sectionOpen, onSent, onSubmitted };
}
