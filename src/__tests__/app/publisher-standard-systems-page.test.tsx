// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 1 + Sprint 2: the /publisher/standard-systems server wrapper.
 *
 * Mirrors src/__tests__/app/org-page.test.tsx: `redirect()` throws in Next, so
 * the stub throws too; a recording stub would let the page fall through and the
 * denied case pass vacuously. The client component is mocked so only the
 * wrapper's decision is exercised, and it records its props so Sprint 2's
 * seeding copy is asserted against the real builder at a pinned clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const mocks = vi.hoisted(() => ({
  cookieValue: undefined as string | undefined,
  redirectCalls: [] as string[],
  lastProps: undefined as Record<string, unknown> | undefined,
}));

vi.mock("server-only", () => ({}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (_name: string) =>
      mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
  }),
  headers: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
    const err = new Error(`NEXT_REDIRECT: ${url}`) as Error & { digest?: string };
    err.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
}));

vi.mock("@/components/publisher/PublisherConsoleClient", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.lastProps = props;
    return React.createElement("div", { "data-testid": "publisher-console-client-stub" });
  },
}));

import PublisherStandardSystemsPage, {
  dynamic,
  generateMetadata,
} from "@/app/publisher/standard-systems/page";
import { buildSeedingCopy } from "@/lib/credits/seeding-copy";

beforeEach(() => {
  mocks.cookieValue = undefined;
  mocks.redirectCalls = [];
  mocks.lastProps = undefined;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("/publisher/standard-systems page wrapper (EBATT-680)", () => {
  it("redirects to login without an ebatt_session cookie", async () => {
    await expect(PublisherStandardSystemsPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirectCalls).toEqual([
      "/auth/login?returnTo=%2Fpublisher%2Fstandard-systems",
    ]);
  });

  it("renders the client with an ebatt_session cookie", async () => {
    mocks.cookieValue = "session-value";

    const element = await PublisherStandardSystemsPage();
    render(element);

    expect(screen.getByTestId("publisher-console-client-stub")).toBeInTheDocument();
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("computes the seeding copy from the request clock", async () => {
    mocks.cookieValue = "session-value";
    const now = new Date("2027-01-15T12:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);

    const element = await PublisherStandardSystemsPage();
    render(element);

    expect(mocks.lastProps?.seedingCopy).toEqual(buildSeedingCopy(now));
  });

  it("is force-dynamic and carries the console metadata (EBATT-995)", async () => {
    expect(dynamic).toBe("force-dynamic");

    const metadata = await generateMetadata();

    expect(metadata.title).toBe("Standard systems | eBatt.ai");
    expect(metadata.description).toBe(
      "Maintain your organisation's DC standard-system range.",
    );
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });
});
