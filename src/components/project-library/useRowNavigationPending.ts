"use client";

/**
 * EBATT-498 Sprint 3 — acknowledge the click on a project-library row.
 *
 * The first primary click marks the row pending so the UI can show that the
 * navigation was received; later primary clicks are swallowed so a second
 * navigation is not enqueued while the first is still in flight.
 *
 * This does NOT make navigation faster. It makes the first click visible, so a
 * second click is no longer provoked.
 *
 * The absorb mechanism is `e.preventDefault()`, which Next's `<Link>` honours:
 * `next/dist/client/app-dir/link.js` calls the caller-supplied `onClick` first
 * and then returns early when `e.defaultPrevented` is set, skipping its own
 * navigation. `aria-disabled` and `tabIndex` below are advisory signals only —
 * neither blocks activation of an anchor.
 *
 * EBATT-534 Sprint 1 — the pending state now always ends (#963). Production
 * dropped 4 of 20 Library navigations after the response headers arrived
 * (`200 [FAILED: net::ERR_ABORTED]`); the row then said "Opening…" for good and
 * swallowed every retry. `pending` now clears after PENDING_RESET_MS and on a
 * back/forward-cache restore, and the next click navigates again.
 */

import { useCallback, useEffect, useState } from "react";

export interface RowNavigationPending {
  /** True once a primary, unmodified click has started an in-app navigation. */
  pending: boolean;
  /** Spread onto every <Link> in the row that targets the project route. */
  linkProps: {
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void;
    "aria-disabled": boolean | undefined;
    tabIndex: number | undefined;
  };
}

/**
 * How long a row stays pending before it is clickable again. Below the 3 s
 * budget #1141 J6b checks at (NAV_BUDGET_MS in e2e/zero-reentry/zr-fixture.ts).
 * A navigation that commits unmounts the Library first, so this only fires
 * while the page is still /projects.
 */
export const PENDING_RESET_MS = 2500;

export function useRowNavigationPending(): RowNavigationPending {
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setPending(false), PENDING_RESET_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  // Back after a hard navigation restores this document from the bfcache with
  // its React state intact, i.e. still pending (audit J6 "Open → Back → open").
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent): void => {
      if (e.persisted) setPending(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const onClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>): void => {
      // Leave modified / non-primary clicks entirely alone: Cmd/Ctrl/Shift/Alt-click
      // and middle-click must keep opening a new tab, which means no preventDefault
      // and no pending state (the current tab is not navigating).
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      // Second and later clicks: the first <Link> navigation is already in flight,
      // so swallow these rather than enqueueing another.
      if (pending) {
        e.preventDefault();
        return;
      }
      // Deliberately no preventDefault here — the <Link> performs the navigation.
      setPending(true);
    },
    [pending],
  );

  return {
    pending,
    linkProps: {
      onClick,
      "aria-disabled": pending || undefined,
      tabIndex: pending ? -1 : undefined,
    },
  };
}
