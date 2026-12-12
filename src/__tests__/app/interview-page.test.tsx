// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 3, SPEC §5 cases 1-3 (plan §34.1): the `/interview` server wrapper.
 *
 * `notFound()` throws in Next, so the stub throws too (precedent: dev-ui-page-gate.test.ts:17-33);
 * a recording stub would let the page fall through and the denied case pass vacuously. The tenant
 * module is replaced whole, so `DEFAULT_TENANT_ID` is supplied by the mock, and the client child is
 * stubbed so only the wrapper's decision is exercised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";

const mocks = vi.hoisted(() => ({
  host: "ebatt.ai",
  tenantId: "ebatt",
  env: { DB: {} } as { DB?: unknown } | null,
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => mocks.host }),
}));

vi.mock("next/navigation", () => ({
  notFound: (): never => {
    const err = new Error(DIGEST) as Error & { digest?: string };
    err.digest = DIGEST;
    throw err;
  },
}));

vi.mock("@/lib/cloudflare-env", () => ({
  getCloudflareEnv: () => mocks.env,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenantFromHost: async () => ({ id: mocks.tenantId }),
}));

vi.mock("@/components/interview/InterviewClient", () => ({
  default: () => React.createElement("div", { "data-testid": "interview-client-stub" }),
}));

import InterviewPage, { dynamic, metadata } from "@/app/interview/page";

beforeEach(() => {
  mocks.host = "ebatt.ai";
  mocks.tenantId = "ebatt";
  mocks.env = { DB: {} };
});

afterEach(cleanup);

describe("EBATT-716 Sprint 3 — /interview page wrapper", () => {
  it("is force-dynamic and carries noindex metadata", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("answers 404 on a partner tenant host and renders the client on the home site", async () => {
    mocks.host = "kereru.example";
    mocks.tenantId = "kereru";
    await expect(InterviewPage()).rejects.toThrow(DIGEST);

    mocks.host = "ebatt.ai";
    mocks.tenantId = "ebatt";
    render(await InterviewPage());
    expect(screen.getByTestId("interview-client-stub")).toBeInTheDocument();
    expect(screen.getByTestId("interview-client-stub").closest(".interview-surface")).not.toBeNull();
  });

  it("throws when the Cloudflare env carries no DB binding", async () => {
    mocks.env = null;
    await expect(InterviewPage()).rejects.toThrow(/DB binding missing/);
  });
});
