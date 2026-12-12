// @vitest-environment jsdom
/**
 * EBATT-772: the quote detail page takes its project from the quote, and mounts the
 * WorkflowProgressBar only for the workflow the server confirms created this RFQ.
 *
 * Renders the whole `QuoteDetailClient` with the real `TechnicalSchedulesPanel` and the real
 * `WorkflowProgressBar` (neither is mocked: the cases assert their behaviour). `fetch` is a
 * URL-routed stub, so every request the page makes is recorded and inspected.
 *
 * LIMIT: jsdom only. The edge behaviour (network idle, the state route's real answer) is proved by
 * `scripts/verify-ebatt-772-quote-project.ts` and `e2e/ebatt-772-quote-project.runtime.spec.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const RFQ = "rfq-772";
let currentSearch = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: RFQ }),
  useSearchParams: () => currentSearch,
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => `/quotes/${RFQ}`,
}));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u1", email: "b@example.test" },
  }),
}));

import QuoteDetailClient from "@/components/quotes/QuoteDetailClient";

const PROJECT_WORKFLOW = "/api/v1/project-workflow/";
const ATTACH = "Attach blank schedule";

function makeQuote(projectId: string | null): Record<string, unknown> {
  return {
    id: RFQ,
    title: "EBATT-772 test RFQ",
    status: "sent",
    sourceType: "manual",
    sourceDataJson: null,
    chemistry: null,
    systemVoltage: null,
    minCapacityAh: null,
    quantity: 1,
    deliveryRegion: null,
    urgency: "standard",
    requirementsText: null,
    sentAt: null,
    expiresAt: null,
    responseCount: 0,
    acceptedResponseId: null,
    acceptedAt: null,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_000,
    projectId,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn<typeof fetch>();

/** Route the page's requests: the quote, its schedules, and the bar's state read. */
function installFetch(projectId: string | null, workflowId: string | null): void {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === `/api/v1/quotes/${RFQ}`) {
      return json({
        success: true,
        result: { quote: makeQuote(projectId), responses: [], workflowId },
      });
    }
    if (url === `/api/v1/quotes/${RFQ}/schedules`) {
      return json({ success: true, result: { schedules: [] } });
    }
    if (url.startsWith(PROJECT_WORKFLOW) && url.endsWith("/state?step=sizing")) {
      return json({ success: true, result: { steps: [] } });
    }
    return json({ success: false, error: { message: "not found" } }, 404);
  });
}

function requestedUrls(): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

function workflowRequests(): string[] {
  return requestedUrls().filter((u) => u.includes(PROJECT_WORKFLOW));
}

async function renderPage(search: string): Promise<HTMLElement> {
  currentSearch = new URLSearchParams(search);
  render(<QuoteDetailClient />);
  return screen.findByRole("button", { name: ATTACH });
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-772 — quote detail project and workflow bar", () => {
  it("4: should enable attach from quote.projectId on a bare URL and make no workflow request", async () => {
    installFetch("pc-1", null);
    const button = await renderPage("");

    expect(button).toBeEnabled();
    expect(workflowRequests()).toEqual([]);
  });

  it("5: should not mount the bar when ?workflow= is the project id and the server has no workflow", async () => {
    installFetch("pc-1", null);
    const button = await renderPage("workflow=pc-1");

    expect(button).toBeEnabled();
    expect(workflowRequests()).toEqual([]);
  });

  it("6: should not mount the bar for an unrelated ?workflow= id", async () => {
    installFetch("pc-1", null);
    await renderPage("workflow=pc-other");

    expect(workflowRequests()).toEqual([]);
  });

  it("7: should mount the bar exactly once when ?workflow= equals the server's workflowId", async () => {
    installFetch("pc-1", "wf-1");
    await renderPage("workflow=wf-1");

    await waitFor(() => {
      expect(workflowRequests()).toEqual([`${PROJECT_WORKFLOW}wf-1/state?step=sizing`]);
    });
  });

  it("8: should not mount the bar when ?workflow= differs from the server's workflowId", async () => {
    installFetch("pc-1", "wf-1");
    await renderPage("workflow=wf-2");

    expect(workflowRequests()).toEqual([]);
  });

  it("9: should keep attach disabled with the hint when the RFQ has no project, whatever ?workflow= holds", async () => {
    installFetch(null, null);
    const button = await renderPage("workflow=pc-1");

    expect(button).toBeDisabled();
    expect(
      screen.getByText("Attach this RFQ to a project to add schedules"),
    ).toBeInTheDocument();
    expect(workflowRequests()).toEqual([]);
  });
});
