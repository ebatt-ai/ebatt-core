"use client";

import { useState, useEffect } from "react";

export type MfrAuthState = "loading" | "unauthenticated" | "authenticated";

interface MfrAuthManufacturer {
  id: number;
  userId: string;
  email: string;
  role: string;
}

interface MfrAuthCheckResult {
  state: MfrAuthState;
  manufacturer: MfrAuthManufacturer | null;
  isAuthenticated: boolean;
}

/**
 * Hook for manufacturer portal authentication gating.
 * Calls GET /api/v1/manufacturer/auth/check with ebatt_mfr_session cookie.
 * Returns loading/unauthenticated/authenticated states + manufacturer context.
 */
export function useMfrAuthCheck(): MfrAuthCheckResult {
  const [state, setState] = useState<MfrAuthState>("loading");
  const [manufacturer, setManufacturer] =
    useState<MfrAuthManufacturer | null>(null);

  useEffect(() => {
    fetch("/api/v1/manufacturer/auth/check", {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) {
          setState("unauthenticated");
          return;
        }
        const data = await res.json();
        if (!data?.authenticated || !data?.manufacturer) {
          setState("unauthenticated");
          return;
        }
        setManufacturer({
          id: data.manufacturer.id,
          userId: data.manufacturer.userId,
          email: data.manufacturer.email,
          role: data.manufacturer.role,
        });
        setState("authenticated");
      })
      .catch(() => setState("unauthenticated"));
  }, []);

  return { state, manufacturer, isAuthenticated: state === "authenticated" };
}
