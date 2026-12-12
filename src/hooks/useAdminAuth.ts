"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";

export type AdminAuthState = "loading" | "unauthenticated" | "forbidden" | "ready";

interface AdminAuthUser {
  id: string;
  email: string;
  role: string;
}

interface AdminAuthResult {
  state: AdminAuthState;
  user: AdminAuthUser | null;
  isAdmin: boolean;
}

/**
 * Shared hook for admin/super_admin role gating.
 * Fetches /api/auth/check and returns a 4-state result:
 * - loading: auth check in progress (user is null)
 * - unauthenticated: not logged in (user is null)
 * - forbidden: logged in but not admin/super_admin (user is populated — non-admin authed user)
 * - ready: logged in as admin or super_admin (user is populated)
 *
 * `user` is populated whenever the visitor is authenticated, regardless of role.
 * Consumers that only need admin gating should read `isAdmin`; consumers that
 * need to render an account affordance (e.g. AccountMenu) should read `user`.
 *
 * EBATT-841 (#2704): the probe re-runs when the pathname changes. The header is
 * rendered by the root layout, so it survives App Router client navigation; a
 * sign-in completed by `router.push` from /auth/login or /auth/verify must show
 * the account menu on the next page view, not only after a hard reload. One
 * probe per pathname per hook instance: no polling and no per-render refetch.
 * `cancelled` drops a response from a page the visitor has already left, so an
 * out-of-order anonymous answer cannot overwrite the new page's signed-in one.
 */
export function useAdminAuth(): AdminAuthResult {
  const pathname = usePathname();
  const [state, setState] = useState<AdminAuthState>("loading");
  const [user, setUser] = useState<AdminAuthUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/check", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setState("unauthenticated");
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        if (!data?.authenticated || !data?.user) {
          setState("unauthenticated");
          return;
        }
        setUser({ id: data.user.id, email: data.user.email, role: data.user.role });
        if (data.user.role !== "admin" && data.user.role !== "super_admin") {
          setState("forbidden");
          return;
        }
        setState("ready");
      })
      .catch(() => {
        if (!cancelled) setState("unauthenticated");
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return { state, user, isAdmin: state === "ready" };
}
