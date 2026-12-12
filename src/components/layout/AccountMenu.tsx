"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import OrgSwitcher from "@/components/orgs/OrgSwitcher";
import { useTenantBrand } from "@/components/layout/TenantBrandProvider";
import { siteSettingsOf } from "@/lib/tenant/site-settings";
import type { SwitchableOrg } from "@/lib/orgs/types";

interface AccountMenuUser {
  id: string;
  email: string;
  role: string;
}

interface AccountMenuProps {
  user: AccountMenuUser;
}

function deriveInitials(email: string): string {
  const local = email.split("@")[0] || email;
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  const first = parts[0] ?? local;
  return first.slice(0, 2).toUpperCase();
}

export default function AccountMenu({ user }: AccountMenuProps) {
  // EBATT-899 (BS_S5): a waived site takes no payment, so it offers no Credits link.
  const waived = siteSettingsOf(useTenantBrand()).creditsWaived;
  const [open, setOpen] = useState(false);
  const [hasBusinessOrg, setHasBusinessOrg] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const isAdmin = user.role === "admin" || user.role === "super_admin";

  useEffect(() => {
    if (!open) return;

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleClick = (event: MouseEvent) => {
      const node = containerRef.current;
      if (!node) return;
      if (!node.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleClick);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleClick);
    };
  }, [open]);

  const handleSignOut = async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // best-effort: still navigate away even if the network call fails,
      // because the client-side cookie is HttpOnly so we cannot clear it
      // ourselves. The server clears it via Set-Cookie; if the request
      // never lands the worst case is a stale session that expires on
      // its own TTL.
    }
    setOpen(false);
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  };

  const initials = deriveInitials(user.email);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${user.email}`}
        className="flex items-center gap-2 text-ink-2 hover:text-ink px-2 py-1.5 rounded-lg hover:bg-surface/50 transition-colors duration-200 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-rim focus:ring-offset-2 focus:ring-offset-bg-deep"
      >
        <span
          className="account-menu-avatar w-8 h-8 inline-flex items-center justify-center rounded-full bg-blue-600/20 border border-blue-500/40 text-blue-200 text-xs font-semibold"
          aria-hidden="true"
        >
          {initials}
        </span>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
          data-testid="account-menu-chevron"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Account menu"
          className="account-menu-dropdown absolute right-0 mt-2 w-56 rounded-lg border border-slate-700 bg-slate-900 shadow-lg shadow-black/40 ring-1 ring-black/10 py-1 z-50"
        >
          <div
            role="presentation"
            className="account-menu-email-row px-3 py-2 border-b border-slate-700 text-xs text-slate-400 truncate"
            title={user.email}
          >
            {user.email}
          </div>
          {!waived && (
            <Link
              href="/credits"
              role="menuitem"
              className="account-menu-item block px-3 py-2 text-sm text-slate-200 hover:text-blue-300 hover:bg-slate-800/60 transition-colors duration-150"
              onClick={() => setOpen(false)}
            >
              Credits
            </Link>
          )}
          {hasBusinessOrg && (
            <Link
              href="/org"
              role="menuitem"
              className="account-menu-item block px-3 py-2 text-sm text-slate-200 hover:text-blue-300 hover:bg-slate-800/60 transition-colors duration-150"
              onClick={() => setOpen(false)}
            >
              Organisation
            </Link>
          )}
          {isAdmin && (
            <div className="account-menu-admin-section">
              <hr className="account-menu-divider border-slate-700 my-1" />
              <Link
                href="/batteries"
                role="menuitem"
                className="account-menu-item block px-3 py-2 text-sm text-slate-200 hover:text-blue-300 hover:bg-slate-800/60 transition-colors duration-150"
                onClick={() => setOpen(false)}
              >
                Battery Data
              </Link>
            </div>
          )}
          <OrgSwitcher
            onLoaded={(orgs: SwitchableOrg[]) =>
              setHasBusinessOrg(orgs.some((entry) => entry.org.kind === "business"))
            }
          />
          <button
            type="button"
            role="menuitem"
            onClick={handleSignOut}
            className="account-menu-item block w-full text-left px-3 py-2 text-sm text-slate-200 hover:text-red-300 hover:bg-slate-800/60 transition-colors duration-150"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
