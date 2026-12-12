// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, screen, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

/**
 * EBATT-BUGFIX-726 (#726) — CWE-601 open-redirect regression test for the auth
 * magic-link flow. Covers BOTH guard positions: the `localStorage` write on
 * signup/login, and the `router.push` read on login-token completion and email
 * verification. The three payload shapes the acceptance criteria name are each
 * asserted at an auth site: absolute (`https://evil.com/...`), protocol-relative
 * (`//evil.com`) and control-character (`/\t/evil.com`, the decoded `/%09/` form).
 *
 * `vi.mock` is hoisted above `const` declarations, so the shared router spy and
 * the per-test query string are declared with `vi.hoisted()`.
 */
const nav = vi.hoisted(() => {
  const state = {
    push: vi.fn(),
    search: "",
    // The components depend on `[searchParams]`. Handing back a fresh
    // URLSearchParams on every render would change that dep's identity each
    // pass and spin the effect forever, so cache one instance per query string.
    cached: null as URLSearchParams | null,
    cachedFor: null as string | null,
    params(): URLSearchParams {
      if (state.cached === null || state.cachedFor !== state.search) {
        state.cached = new URLSearchParams(state.search);
        state.cachedFor = state.search;
      }
      return state.cached;
    },
  };
  return state;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => nav.params(),
}));

import SignupClient from "@/app/auth/signup/SignupClient";
import LoginClient from "@/app/auth/login/LoginClient";
import VerifyClient from "@/app/auth/verify/VerifyClient";

const STORAGE_KEY = "ebatt_returnTo";

// Both navigation sites push inside a setTimeout that is scheduled only after
// the mocked fetch resolves and the success message renders: LoginClient.tsx:64
// (1500 ms) and VerifyClient.tsx:62 (2000 ms). Racing a real-time `waitFor`
// against that timer from `render` failed under parallel load (#1538), so each
// case awaits the success message (the state that schedules the timer), then
// fires the timer with fake time.
const LOGIN_REDIRECT_DELAY_MS = 1500;
const VERIFY_REDIRECT_DELAY_MS = 2000;

/**
 * Advance fake time past a redirect timer inside `act`, so the push and any
 * state update it causes flush before the assertions run.
 */
async function fireRedirectTimer(delayMs: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(delayMs);
  });
}

describe("auth returnTo open-redirect guard (EBATT-BUGFIX-726)", () => {
  beforeEach(() => {
    nav.push.mockClear();
    nav.search = "";
    nav.cached = null;
    nav.cachedFor = null;
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // RTL's `render` is wrapped in `act`, so the mount `useEffect` that reads the
  // `returnTo` param has already flushed by the time it returns — the accept
  // case below proves that timing. The reject cases therefore assert
  // synchronously too: a `waitFor(... toBeNull())` would pass vacuously on the
  // first tick, before the effect ever ran, and could not fail.
  describe("storage sites", () => {
    it("SignupClient stores a same-origin relative returnTo unchanged", () => {
      nav.search = "?returnTo=/tools/ieee-485-battery-sizing";
      render(<SignupClient />);
      expect(localStorage.getItem(STORAGE_KEY)).toBe(
        "/tools/ieee-485-battery-sizing",
      );
    });

    it("SignupClient does not store an absolute off-origin returnTo", () => {
      nav.search = "?returnTo=https://evil.com/fake-login";
      render(<SignupClient />);
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it("LoginClient does not store a protocol-relative returnTo (//evil.com)", () => {
      nav.search = "?returnTo=//evil.com";
      render(<LoginClient />);
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });
  });

  describe("navigation sites", () => {
    // shouldAdvanceTime keeps real time flowing under the fake clock, so RTL's
    // async `findBy*` polling still resolves. The redirect timer is not held:
    // real time also advances the fake clock, so a slow `findBy*` may already
    // have fired it. Either way the explicit advance guarantees it has fired
    // before the assertions run.
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    it("LoginClient falls back to /tools for a poisoned stored returnTo", async () => {
      localStorage.setItem(STORAGE_KEY, "https://evil.com/fake-login");
      nav.search = "?token=abc";
      render(<LoginClient />);
      await screen.findByText(/Successfully logged in! Redirecting/);
      await fireRedirectTimer(LOGIN_REDIRECT_DELAY_MS);
      expect(nav.push).toHaveBeenCalled();
      expect(nav.push).toHaveBeenCalledWith("/tools");
      expect(nav.push).not.toHaveBeenCalledWith(
        expect.stringContaining("evil.com"),
      );
    });

    it("VerifyClient falls back to /tools?welcome=true for a control-char returnTo", async () => {
      // The decoded form of `/%09/evil.com` — a literal tab. The browser strips
      // the tab at navigation time, collapsing it to the protocol-relative
      // `//evil.com`, so the guard must resolve and reject it.
      localStorage.setItem(STORAGE_KEY, "/\t/evil.com");
      nav.search = "?token=abc";
      render(<VerifyClient />);
      await screen.findByText(/Email verified successfully/);
      await fireRedirectTimer(VERIFY_REDIRECT_DELAY_MS);
      expect(nav.push).toHaveBeenCalled();
      expect(nav.push).toHaveBeenCalledWith("/tools?welcome=true");
      expect(nav.push).not.toHaveBeenCalledWith(
        expect.stringContaining("evil.com"),
      );
    });

    it("VerifyClient still navigates to a safe stored returnTo (no UX regression)", async () => {
      localStorage.setItem(STORAGE_KEY, "/projects/abc-123");
      nav.search = "?token=abc";
      render(<VerifyClient />);
      await screen.findByText(/Email verified successfully/);
      await fireRedirectTimer(VERIFY_REDIRECT_DELAY_MS);
      expect(nav.push).toHaveBeenCalled();
      expect(nav.push).toHaveBeenCalledWith("/projects/abc-123");
    });
  });
});
