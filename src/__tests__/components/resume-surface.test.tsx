// @vitest-environment jsdom
/**
 * EBATT-222 Sprint 3 (FR-wiz-5) — ResumeSurface component render test (optional,
 * plan Phase 5). Covers: loading state, populated list with Resume/Start-fresh
 * links pointing at the right deep-links, and the empty-state CTA to /projects.
 *
 * `fetch` is stubbed; the component reads the apiSuccess `result` envelope.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import ResumeSurface from "@/components/ai/ResumeSurface";

function mockFetchResult(result: unknown, ok = true) {
  return vi.fn().mockResolvedValue({
    ok,
    json: async () => ({ success: ok, result }),
  });
}

const SAMPLE_THREAD = {
  threadId: "th-1",
  projectContextId: "pc-1",
  projectName: "Data Center Alpha",
  projectCode: "DC-ALPHA",
  stage: 3,
  status: "active",
  totalTurns: 7,
  lastMessageAt: Math.floor(Date.now() / 1000) - 3600,
  createdAt: Math.floor(Date.now() / 1000) - 7200,
  latestExcerpt: '"Sized the battery bank for the UPS load."',
};

beforeEach(() => {
  vi.stubGlobal("fetch", mockFetchResult({ threads: [], total: 0, limit: 20, offset: 0 }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("ResumeSurface", () => {
  it("renders a card per thread with Resume + Start-fresh deep-links", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchResult({ threads: [SAMPLE_THREAD], total: 1, limit: 20, offset: 0 }),
    );

    render(<ResumeSurface />);

    await waitFor(() => expect(screen.getByText("Data Center Alpha")).toBeInTheDocument());

    const resume = screen.getByTestId("resume-link");
    expect(resume).toHaveAttribute("href", "/ai-assistant?projectId=pc-1&intent=resume");
    const fresh = screen.getByTestId("start-fresh-link");
    expect(fresh).toHaveAttribute("href", "/ai-assistant?projectId=pc-1&intent=resume&fresh=1");
    // Excerpt is JSON-decoded and shown.
    expect(screen.getByText(/UPS load/)).toBeInTheDocument();
  });

  it("renders the empty-state CTA to /projects when there are no threads", async () => {
    render(<ResumeSurface />);

    await waitFor(() => expect(screen.getByTestId("resume-surface-empty")).toBeInTheDocument());
    expect(screen.getByText("Browse your projects")).toHaveAttribute("href", "/projects");
  });

  it("shows an error message when the fetch is not ok", async () => {
    vi.stubGlobal("fetch", mockFetchResult(null, false));

    render(<ResumeSurface />);

    await waitFor(() => expect(screen.getByTestId("resume-surface-error")).toBeInTheDocument());
  });
});
