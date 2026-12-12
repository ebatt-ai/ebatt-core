// @vitest-environment jsdom
/**
 * EBATT-772: the quote dashboard no longer mounts the WorkflowProgressBar. Nothing links to
 * `/quotes?workflow=`, and a `project_contexts` id there made the bar ask the state route for an
 * id it answers 404 for. Renders the real `QuoteDashboardClient` with a URL-recording `fetch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("workflow=pc-1"),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({ state: "authenticated", user: { id: "u1", email: "b@example.test" } }),
}));

import QuoteDashboardClient from "@/components/quotes/QuoteDashboardClient";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockImplementation(async () =>
    new Response(
      JSON.stringify({ success: true, result: { quotes: [], pagination: null } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-772 — quote dashboard without the workflow bar", () => {
  it("10: should list quotes and make no project-workflow request for ?workflow=pc-1", async () => {
    render(<QuoteDashboardClient />);
    expect(await screen.findByText("My Quotes")).toBeInTheDocument();

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(urls.some((u) => u.startsWith("/api/v1/quotes?"))).toBe(true);
    });
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls.filter((u) => u.includes("/api/v1/project-workflow/"))).toEqual([]);
  });
});
