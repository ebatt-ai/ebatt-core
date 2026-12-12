"use client";

/**
 * EBATT-255 Sprint 2 — dismissible deprecation banner for the legacy 2D pages.
 *
 * Shown on /room-layout and /h2-zones this release to warn that the page will
 * redirect to /design-studio once the §9 parity checklist passes (the redirect
 * itself ships dark behind LEGACY_2D_REDIRECTS_ENABLED). Dismissal persists for
 * the browser session via sessionStorage (same known-good pattern the host
 * clients already use for prefill), so it does not reappear on in-session
 * navigation back to the page.
 *
 * A11y (NFR §7, WCAG 2.2 AA): role="status" so assistive tech announces it,
 * labelled dismiss button, visible focus ring, sky-token contrast reused from
 * the existing H2ZonesClient notice styling.
 */
import { useState, useEffect } from "react";
import Link from "next/link";
import { X } from "lucide-react";

export interface DeprecationBannerProps {
  /** Where the "Open Design Studio" CTA points, e.g. "/design-studio?view=plan". */
  targetHref: string;
  /** sessionStorage key holding the dismissed flag, e.g. "ebatt:deprecation-banner:room-layout". */
  storageKey: string;
}

export default function DeprecationBanner({
  targetHref,
  storageKey,
}: DeprecationBannerProps): React.ReactElement | null {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(storageKey) === "1") {
        setDismissed(true);
      }
    } catch {
      // sessionStorage unavailable (private mode / SSR mismatch) — show the banner.
    }
  }, [storageKey]);

  if (dismissed) {
    return null;
  }

  const dismiss = (): void => {
    setDismissed(true);
    try {
      sessionStorage.setItem(storageKey, "1");
    } catch {
      // Best-effort persistence; dismissal still holds for this mount.
    }
  };

  return (
    <div
      role="status"
      className="mb-4 flex items-center justify-between gap-4 rounded-lg border border-sky-500/30 bg-sky-500/10 p-4"
    >
      <p className="text-sm text-sky-100">
        Moving to Design Studio — this page redirects soon.{" "}
        <Link
          href={targetHref}
          className="font-medium text-sky-200 underline underline-offset-2 hover:text-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        >
          Open Design Studio
        </Link>
      </p>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss deprecation notice"
        className="shrink-0 rounded p-1 text-sky-200 hover:bg-sky-500/20 hover:text-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
