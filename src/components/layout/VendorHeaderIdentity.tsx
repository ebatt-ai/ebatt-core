"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * EBATT-775 (walkthrough Q8): the site header's view of a vendor (manufacturer portal) session.
 *
 * Vendors sign in with their own cookie, ebatt_mfr_session (src/lib/manufacturer-auth/session.ts),
 * which /api/auth/check (useAdminAuth) never reads. On /manufacturer and /manufacturer/* this hook
 * asks GET /api/v1/manufacturer/auth/check so the header can name the vendor instead of offering the
 * buyer "Sign in" / "Sign up". No other path makes the request.
 */
export type VendorHeaderState = "off_portal" | "loading" | "signed_in" | "signed_out";

export interface VendorHeaderSession {
  state: VendorHeaderState;
  /** The signed-in vendor user's email; null unless state is "signed_in". */
  email: string | null;
  /** True off the portal, or on it once the check says no vendor is signed in. */
  buyerCtaAllowed: boolean;
}

type PortalResult = Pick<VendorHeaderSession, "state" | "email">;

const MFR_AUTH_CHECK_URL = "/api/v1/manufacturer/auth/check";
const PORTAL_ROOT = "/manufacturer";
const PORTAL_HOME = "/manufacturer/portal";
const LOADING: PortalResult = { state: "loading", email: null };
const SIGNED_OUT: PortalResult = { state: "signed_out", email: null };
const OFF_PORTAL: VendorHeaderSession = { state: "off_portal", email: null, buyerCtaAllowed: true };

/** True for /manufacturer and every /manufacturer/* path; false for /manufacturers and the rest. */
export function isVendorPortalPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === PORTAL_ROOT || pathname.startsWith(`${PORTAL_ROOT}/`);
}

/** One vendor check. A non-2xx answer, or a body without an email, is "signed_out". */
async function readVendorSession(): Promise<PortalResult> {
  const res = await fetch(MFR_AUTH_CHECK_URL, { credentials: "include", cache: "no-store" });
  if (!res.ok) return SIGNED_OUT;
  const data = (await res.json()) as { authenticated?: unknown; manufacturer?: { email?: unknown } } | null;
  const email = data?.authenticated === true ? data.manufacturer?.email : undefined;
  return typeof email === "string" && email !== "" ? { state: "signed_in", email } : SIGNED_OUT;
}

/**
 * The vendor session for the header. Re-read on every portal pathname, because the portal's
 * sign-out is a client navigation (ManufacturerPortalClient.tsx:166) and the header stays mounted.
 */
export function useVendorHeaderSession(): VendorHeaderSession {
  const pathname = usePathname();
  const onPortal = isVendorPortalPath(pathname);
  const [result, setResult] = useState<PortalResult>(LOADING);

  useEffect(() => {
    if (!onPortal) return undefined;
    let live = true;
    readVendorSession()
      .then((next) => { if (live) setResult(next); })
      .catch(() => { if (live) setResult(SIGNED_OUT); });
    return () => { live = false; };
  }, [onPortal, pathname]);

  if (!onPortal) return OFF_PORTAL;
  return { ...result, buyerCtaAllowed: result.state === "signed_out" };
}

interface VendorHeaderIdentityProps {
  session: VendorHeaderSession;
  /** Called on click, so a mobile drawer can close itself. */
  onNavigate?: () => void;
}

/** The signed-in vendor in the header; renders nothing in any other state. */
export default function VendorHeaderIdentity({ session, onNavigate }: VendorHeaderIdentityProps): React.ReactElement | null {
  if (session.state !== "signed_in" || !session.email) return null;
  return (
    <Link
      href={PORTAL_HOME}
      onClick={onNavigate}
      data-testid="vendor-header-identity"
      title={session.email}
      className="inline-flex items-center gap-2 min-h-[44px] max-w-[18rem] px-3 py-2 text-sm font-medium text-ink-2 hover:text-ink transition-colors duration-200"
    >
      <span className="rounded-sm border border-rim-hair px-1.5 py-0.5 text-xs uppercase tracking-wide">Vendor</span>
      <span className="truncate">{session.email}</span>
    </Link>
  );
}
