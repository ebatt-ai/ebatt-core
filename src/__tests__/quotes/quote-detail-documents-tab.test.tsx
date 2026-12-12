// @vitest-environment jsdom
/**
 * EBATT-781 Sprint 5: the quote page's Documents tab takes its project from `quote.projectId`,
 * never from the `?workflow=` query parameter (a workflow id is never a doc-register project).
 *
 * Renders the whole `QuoteDetailClient` with `DocRegisterTable` replaced by a marker that exposes
 * the `projectId` prop it received. `fetch` is a URL-routed stub, as in
 * `quote-detail-workflow-bar.test.tsx`.
 *
 * LIMIT: jsdom only. The rendered register and the Raise RFI click on a real preview are proved by
 * `e2e/ebatt-781-quote-documents.runtime.spec.ts`; the API journey by
 * `scripts/verify-ebatt-781-comms-new-project.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const RFQ = "rfq-781";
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

vi.mock("@/components/documents/DocRegisterTable", () => ({
  default: (props: { projectId: string }) => (
    <div data-testid="doc-register" data-project-id={props.projectId} />
  ),
}));

import QuoteDetailClient from "@/components/quotes/QuoteDetailClient";

const COMPONENT_PATH = resolve(__dirname, "../../components/quotes/QuoteDetailClient.tsx");
const NEW_TEXT = "Documents are available once this quote is linked to a project.";

function makeQuote(projectId: string | null): Record<string, unknown> {
  return {
    id: RFQ,
    title: "EBATT-781 test RFQ",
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

/** Route the page's requests: the quote and its schedules; the server confirms no workflow. */
function installFetch(projectId: string | null): void {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === `/api/v1/quotes/${RFQ}`) {
      return json({
        success: true,
        result: { quote: makeQuote(projectId), responses: [], workflowId: null },
      });
    }
    if (url === `/api/v1/quotes/${RFQ}/schedules`) {
      return json({ success: true, result: { schedules: [] } });
    }
    return json({ success: false, error: { message: "not found" } }, 404);
  });
}

async function openDocuments(search: string): Promise<void> {
  currentSearch = new URLSearchParams(search);
  render(<QuoteDetailClient />);
  fireEvent.click(await screen.findByRole("button", { name: "Documents" }));
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("EBATT-781 — quote detail Documents tab", () => {
  it("1: should pass quote.projectId to the register on a bare URL", async () => {
    installFetch("pc-1");
    await openDocuments("");

    expect(screen.getByTestId("doc-register")).toHaveAttribute("data-project-id", "pc-1");
  });

  it("2: should keep quote.projectId when ?workflow= names a workflow", async () => {
    installFetch("pc-1");
    await openDocuments("workflow=wf-9");

    const register = screen.getByTestId("doc-register");
    expect(register).toHaveAttribute("data-project-id", "pc-1");
    expect(register).not.toHaveAttribute("data-project-id", "wf-9");
  });

  it("3: should show the link-a-project text and no register when the quote has no project", async () => {
    installFetch(null);
    await openDocuments("workflow=wf-9");

    expect(screen.queryByTestId("doc-register")).toBeNull();
    expect(screen.getByText(NEW_TEXT)).toBeInTheDocument();
  });

  it("4: should no longer carry the workflow text or a workflowId register prop", () => {
    const source = readFileSync(COMPONENT_PATH, "utf8");

    expect(source).not.toContain("from a project workflow");
    expect(source).not.toContain("projectId={workflowId}");
  });
});
