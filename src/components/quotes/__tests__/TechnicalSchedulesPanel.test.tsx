// @vitest-environment jsdom
/**
 * TechnicalSchedulesPanel (EBATT-333 Sprint 3) — buyer schedules panel.
 * Prop-driven (quoteId + projectId), so no next/navigation mock is needed.
 * fetch is stubbed per test; the panel's contract is: list blanks + completed,
 * gate attach on project-link, and POST multipart to the schedules endpoint.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import TechnicalSchedulesPanel from "../TechnicalSchedulesPanel";

const originalFetch = global.fetch;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const BLANK_ROW = {
  linkId: "link-blank-1",
  quoteRequestId: "q-1",
  manufacturerId: null,
  manufacturerName: null,
  direction: "blank" as const,
  docId: "doc-blank-1",
  title: "Blank Schedule A",
  filename: "blank-a.pdf",
  fileSizeBytes: 1024,
  createdBy: "user-1",
  createdAt: 1_700_000_000,
};

const COMPLETED_ROW = {
  linkId: "link-completed-1",
  quoteRequestId: "q-1",
  manufacturerId: 42,
  manufacturerName: "Acme Batteries",
  direction: "completed" as const,
  docId: "doc-completed-1",
  title: "Completed Schedule",
  filename: "completed.pdf",
  fileSizeBytes: 2048,
  createdBy: "mfr-user-1",
  createdAt: 1_700_000_100,
};

beforeEach(() => {
  global.fetch = vi.fn(async () =>
    jsonResponse({ success: true, result: { schedules: [] } }),
  ) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("TechnicalSchedulesPanel", () => {
  it("lists a blank and a completed schedule grouped by vendor", async () => {
    global.fetch = vi.fn(async () =>
      jsonResponse({
        success: true,
        result: { schedules: [BLANK_ROW, COMPLETED_ROW] },
      }),
    ) as unknown as typeof fetch;

    render(<TechnicalSchedulesPanel quoteId="q-1" projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText("Blank Schedule A")).toBeInTheDocument();
    });
    // Completed group is labelled by the resolved vendor name.
    expect(screen.getByText("Acme Batteries")).toBeInTheDocument();
    expect(screen.getByText("Completed Schedule")).toBeInTheDocument();
  });

  it("disables attach with a hint when the RFQ is not project-linked", async () => {
    render(<TechnicalSchedulesPanel quoteId="q-1" projectId={null} />);

    await waitFor(() => {
      expect(
        screen.getByText(/Attach this RFQ to a project to add schedules/i),
      ).toBeInTheDocument();
    });
    const button = screen.getByRole("button", { name: /attach blank schedule/i });
    expect(button).toBeDisabled();
  });

  it("POSTs multipart FormData to the schedules endpoint on attach", async () => {
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.method === "POST") {
        return jsonResponse(
          { success: true, result: { scheduleId: "link-x", docId: "doc-x" } },
          201,
        );
      }
      return jsonResponse({ success: true, result: { schedules: [] } });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { container } = render(
      <TechnicalSchedulesPanel quoteId="q-1" projectId="proj-1" />,
    );
    await waitFor(() => {
      expect(screen.getByText("No technical schedules yet.")).toBeInTheDocument();
    });

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "sched.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([, init]) => (init as RequestInit | undefined)?.method === "POST",
      );
      expect(postCall).toBeDefined();
      expect(postCall?.[0]).toBe("/api/v1/quotes/q-1/schedules");
      expect((postCall?.[1] as RequestInit).body).toBeInstanceOf(FormData);
    });
  });
});
