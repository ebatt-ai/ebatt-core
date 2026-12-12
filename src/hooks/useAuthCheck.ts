"use client";

import { useState, useEffect } from "react";

export type AuthCheckState = "loading" | "unauthenticated" | "authenticated";

interface AuthCheckUser {
  id: string;
  email: string;
  role: string;
}

interface AuthCheckResult {
  state: AuthCheckState;
  user: AuthCheckUser | null;
  isAuthenticated: boolean;
}

/** Shape of `/api/auth/check`'s body. Not validated at runtime (as before). */
interface AuthCheckResponseBody {
  authenticated?: boolean;
  user?: AuthCheckUser | null;
}

/**
 * What one probe of `/api/auth/check` established. The load-bearing distinction
 * is `"unauthenticated"` (the server ANSWERED: not signed in) vs `"no-answer"`
 * (the probe never completed). Collapsing the two is EBATT-368's defect: one
 * transient blip pinned the DC System Configurator to the anonymous sign-in CTA
 * with a permanently disabled "Get recommendations" button, because
 * `useEffect(…, [])` fires once and never retries.
 */
type ProbeOutcome =
  | { kind: "authenticated"; user: AuthCheckUser }
  | { kind: "unauthenticated" }
  | { kind: "no-answer" };

/**
 * Backoff before each retry, and therefore also the retry budget (2 retries).
 * Only a `"no-answer"` probe waits — an authoritative answer settles at once, so
 * the anonymous path costs exactly one round trip, as it always has.
 */
const RETRY_DELAYS_MS: readonly number[] = [250, 750];
/** 5xx is the server failing to answer; 4xx (401/403) IS the answer. */
const SERVER_ERROR_STATUS_FLOOR = 500;

/** Issues one auth probe and classifies its result. Never throws. */
async function probeAuth(): Promise<ProbeOutcome> {
  try {
    const res = await fetch("/api/auth/check", {
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) {
      return res.status >= SERVER_ERROR_STATUS_FLOOR
        ? { kind: "no-answer" }
        : { kind: "unauthenticated" };
    }
    const data = (await res.json()) as AuthCheckResponseBody | null;
    if (!data?.authenticated || !data.user) {
      return { kind: "unauthenticated" };
    }
    return {
      kind: "authenticated",
      user: { id: data.user.id, email: data.user.email, role: data.user.role },
    };
  } catch {
    // fetch rejection or an unparseable body: the probe produced no answer, so
    // it is retried rather than being read as "you are signed out".
    return { kind: "no-answer" };
  }
}

/**
 * Hook for authentication-only gating (no role check).
 * Any logged-in user passes. Unauthenticated users see sign-in prompt.
 *
 * An authoritative answer settles immediately. A non-answer (fetch rejection or
 * 5xx) is retried on the `RETRY_DELAYS_MS` schedule before settling
 * `"unauthenticated"`, so a transient blip no longer leaves a signed-in user
 * looking anonymous until a manual reload (EBATT-368).
 */
export function useAuthCheck(): AuthCheckResult {
  const [state, setState] = useState<AuthCheckState>("loading");
  const [user, setUser] = useState<AuthCheckUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const wait = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        retryTimer = setTimeout(resolve, ms);
      });

    const run = async (): Promise<void> => {
      for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        const outcome = await probeAuth();
        if (cancelled) return;
        if (outcome.kind === "authenticated") {
          setUser(outcome.user);
          setState("authenticated");
          return;
        }
        if (outcome.kind === "unauthenticated") {
          setState("unauthenticated");
          return;
        }
        if (attempt < RETRY_DELAYS_MS.length) {
          await wait(RETRY_DELAYS_MS[attempt]);
          if (cancelled) return;
        }
      }
      // Retry budget exhausted with no answer: fail closed, as before.
      setState("unauthenticated");
    };

    void run();

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, []);

  return { state, user, isAuthenticated: state === "authenticated" };
}
