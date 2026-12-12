// @vitest-environment jsdom
/**
 * Component tests for ExpertRequestsAdmin (EBATT-286 / P03 — read-only tab).
 * Covers: rows render after fetch (asker email + status badge), empty state,
 * and the error banner on a non-OK response. Mocks global.fetch.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import ExpertRequestsAdmin from "@/components/admin/ExpertRequestsAdmin";

function okResponse(result: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, result }),
  } as unknown as Response;
}

function errResponse(status: number, message: string): Response {
  return {
    ok: false,
    status,
    json: async () => ({ success: false, error: { message } }),
  } as unknown as Response;
}

const sampleRequest = {
  id: "er-1",
  status: "pending" as const,
  questionExcerpt: "Sizing a 415 VDC UPS battery string per IEEE 485 for a substation.",
  creditsCharged: 5,
  submittedAt: 1_750_000_000,
  askerEmail: "user@ebatt.ai",
  expertEmail: null,
  project: { projectId: "pc-1", projectName: "Substation A", projectCode: "PRJ-001" },
};

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ExpertRequestsAdmin", () => {
  it("renders one row per request with the asker email and status badge", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        okResponse({
          requests: [sampleRequest],
          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        }),
      ),
    );

    render(<ExpertRequestsAdmin />);

    await waitFor(() => {
      expect(screen.getByText("user@ebatt.ai")).toBeInTheDocument();
    });
    // "pending" also appears as a <select> <option>; scope to the row badge <span>.
    expect(screen.getByText("pending", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(/Substation A/)).toBeInTheDocument();
    expect(screen.getByText(/Sizing a 415 VDC/)).toBeInTheDocument();
  });

  it("renders the empty state when there are no requests", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        okResponse({
          requests: [],
          pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
        }),
      ),
    );

    render(<ExpertRequestsAdmin />);

    await waitFor(() => {
      expect(screen.getByText("No expert requests")).toBeInTheDocument();
    });
  });

  it("renders the error banner on a non-OK response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(errResponse(403, "This action requires admin role.")),
    );

    render(<ExpertRequestsAdmin />);

    await waitFor(() => {
      expect(screen.getByText("This action requires admin role.")).toBeInTheDocument();
    });
  });
});
