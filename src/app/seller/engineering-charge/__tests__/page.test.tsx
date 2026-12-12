// @vitest-environment jsdom
/**
 * EBATT-901 Sprint 6 — /seller/engineering-charge server wrapper (plan §C.4, case 5).
 *
 * Mirrors src/__tests__/app/org-page.test.tsx: `redirect()` throws in Next, so the stub throws
 * too; a recording stub would let the page fall through and the denied case pass vacuously. The
 * client form is mocked so only the wrapper's decision is exercised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const mocks = vi.hoisted(() => ({
  cookieValue: undefined as string | undefined,
  redirectCalls: [] as string[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (_name: string) =>
      mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
    const err = new Error(`NEXT_REDIRECT: ${url}`) as Error & { digest?: string };
    err.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
}));

vi.mock("@/components/engineering-charge/VendorChargeDefaultsForm", () => ({
  default: () => React.createElement("div", { "data-testid": "defaults-form-stub" }),
}));

import EngineeringChargeDefaultsPage, {
  dynamic,
  metadata,
} from "@/app/seller/engineering-charge/page";

beforeEach(() => {
  mocks.cookieValue = undefined;
  mocks.redirectCalls = [];
});

afterEach(cleanup);

describe("/seller/engineering-charge page wrapper (EBATT-901 Sprint 6)", () => {
  it("redirects to login without an ebatt_session cookie", async () => {
    await expect(EngineeringChargeDefaultsPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirectCalls).toEqual(["/auth/login?returnTo=%2Fseller%2Fengineering-charge"]);
  });

  it("renders the defaults form with an ebatt_session cookie", async () => {
    mocks.cookieValue = "session-value";

    render(await EngineeringChargeDefaultsPage());

    expect(screen.getByTestId("defaults-form-stub")).toBeInTheDocument();
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("is force-dynamic and carries the defaults metadata", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.title).toBe("Engineering charge default | eBatt.ai");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
