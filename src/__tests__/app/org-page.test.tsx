// @vitest-environment jsdom
/**
 * EBATT-669 Sprint 6: the /org server wrapper.
 *
 * Mirrors src/__tests__/app/admin-page-gate.test.ts: `redirect()` throws in Next, so the stub
 * throws too; a recording stub would let the page fall through and every denied case pass
 * vacuously. The client component is mocked so only the wrapper's decision is exercised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const mocks = vi.hoisted(() => ({
  cookieValue: undefined as string | undefined,
  redirectCalls: [] as string[],
}));

// EBATT-995 Sprint 5: generateMetadata calls @/lib/seo/metadata, which imports "server-only".
vi.mock("server-only", () => ({}));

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

vi.mock("@/components/orgs/OrgMembersClient", () => ({
  default: () => React.createElement("div", { "data-testid": "org-members-client-stub" }),
}));

import OrgPage, { dynamic, generateMetadata } from "@/app/org/page";

beforeEach(() => {
  mocks.cookieValue = undefined;
  mocks.redirectCalls = [];
});

afterEach(cleanup);

describe("/org page wrapper (EBATT-669 Sprint 6)", () => {
  it("redirects to login without an ebatt_session cookie", async () => {
    await expect(OrgPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirectCalls).toEqual(["/auth/login?returnTo=%2Forg"]);
  });

  it("renders the client with an ebatt_session cookie", async () => {
    mocks.cookieValue = "session-value";

    const element = await OrgPage();
    render(element);

    expect(screen.getByTestId("org-members-client-stub")).toBeInTheDocument();
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("is force-dynamic and carries the organisation metadata", async () => {
    const metadata = await generateMetadata();
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.title).toBe("Organisation | eBatt.ai");
    expect(metadata.description).toBe("Members and invitations of your organisation.");
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });
});
