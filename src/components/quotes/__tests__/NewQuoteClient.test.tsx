// @vitest-environment jsdom
/**
 * EBATT-771 (walkthrough Q1): the project page's "Create RFQ" opens /quotes/new?projectId=<id>,
 * and the form must file the RFQ on that project. Cases 6–10 of SPEC §5.
 *
 * Only the leaf boundaries are stubbed: next/navigation (search params + router), useAuthCheck
 * (authenticated) and fetch. The real NewQuoteClient, QuoteFormFields and body builders run.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => nav.params,
  useRouter: () => ({
    push: nav.push,
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuthCheck", () => ({ useAuthCheck: () => ({ state: "authenticated" }) }));

import NewQuoteClient from "../NewQuoteClient";

const PROJECT_ID = "6f1c2a4e-1b2c-4d3e-8f90-0a1b2c3d4e5f";
const TITLE_PLACEHOLDER = "e.g., 48V VRLA Battery Pack for Substation";
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;

const DRAFT = {
  id: "d1",
  title: "Draft",
  sourceType: "manual",
  sourceDataJson: null,
  chemistry: null,
  systemVoltage: null,
  minCapacityAh: null,
  quantity: 1,
  deliveryRegion: null,
  urgency: "standard",
  requirementsText: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const originalFetch = global.fetch;
const fetchMock = vi.fn<typeof fetch>();

/** The parsed JSON body of the n-th fetch call. */
function sentBody(n: number): Record<string, unknown> {
  return JSON.parse(String(fetchMock.mock.calls[n][1]?.body)) as Record<string, unknown>;
}

function submit(title: string, button = "Create Quote Request"): void {
  fireEvent.change(screen.getByPlaceholderText(TITLE_PLACEHOLDER), { target: { value: title } });
  fireEvent.click(screen.getByRole("button", { name: button }));
}

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.push.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

afterEach(() => {
  cleanup();
  global.fetch = originalFetch;
});

describe("NewQuoteClient project link (EBATT-771)", () => {
  it("should POST the projectId and show the project line when opened from a project", async () => {
    nav.params = new URLSearchParams({ projectId: PROJECT_ID });
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, result: { id: "q1" } }, HTTP_CREATED));
    render(<NewQuoteClient />);

    const line = screen.getByTestId("new-quote-project-link");
    expect(line).toHaveTextContent("This quote request will be filed on your project.");
    expect(screen.getByRole("link", { name: "View project" })).toHaveAttribute("href", `/projects/${PROJECT_ID}`);

    submit("Substation bank");
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/quotes/q1"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/quotes");
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
    const body = sentBody(0);
    expect(body.projectId).toBe(PROJECT_ID);
    expect(body.sourceType).toBe("manual");
  });

  it("should send no projectId key and show no project line on the bare form", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, result: { id: "q2" } }, HTTP_CREATED));
    render(<NewQuoteClient />);

    expect(screen.queryByTestId("new-quote-project-link")).toBeNull();
    submit("Bare bank");
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/quotes/q2"));
    const body = sentBody(0);
    expect("projectId" in body).toBe(false);
    expect(body.sourceType).toBe("manual");
  });

  it("should show the refusal and stay on the page when the project is not the caller's", async () => {
    nav.params = new URLSearchParams({ projectId: PROJECT_ID });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ success: false, error: { message: "Project not found" } }, HTTP_NOT_FOUND),
    );
    render(<NewQuoteClient />);

    submit("Refused bank");
    expect(await screen.findByText("Project not found")).toBeInTheDocument();
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByTestId("new-quote-project-link")).toBeInTheDocument();
  });

  it("should ignore projectId on the draft path and PATCH the unchanged body", async () => {
    nav.params = new URLSearchParams({ draftId: "d1", projectId: PROJECT_ID });
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ success: true, result: { quote: DRAFT, responses: [] } }))
      .mockResolvedValueOnce(jsonResponse({ success: true, result: { quote: DRAFT } }));
    render(<NewQuoteClient />);

    expect(await screen.findByRole("heading", { name: "Edit Quote Request" })).toBeInTheDocument();
    expect(screen.queryByTestId("new-quote-project-link")).toBeNull();
    submit("Draft edited", "Save & Review");
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/quotes/d1"));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/quotes/d1");
    expect(fetchMock.mock.calls[1][1]?.method).toBe("PATCH");
    const body = sentBody(1);
    expect("projectId" in body).toBe(false);
    expect("sourceType" in body).toBe(false);
  });

  it("should treat a blank projectId as no project", async () => {
    nav.params = new URLSearchParams("projectId=%20%20");
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, result: { id: "q3" } }, HTTP_CREATED));
    render(<NewQuoteClient />);

    expect(screen.queryByTestId("new-quote-project-link")).toBeNull();
    submit("Blank project bank");
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/quotes/q3"));
    expect("projectId" in sentBody(0)).toBe(false);
  });
});
