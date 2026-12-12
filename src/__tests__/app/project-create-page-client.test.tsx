// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const mockRouterPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockRouterPush,
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// Replace the child modal with a harness that immediately fires onCreated so
// we can assert the page-route's handleCreated behaviour in isolation.
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({
    onCreated,
  }: {
    onCreated?: (projectId: string) => void;
  }): React.ReactElement => {
    React.useEffect(() => {
      onCreated?.("abc-123");
    }, [onCreated]);
    return <div data-testid="modal-stub" />;
  },
}));

import ProjectCreatePageClient from "@/app/projects/new/ProjectCreatePageClient";

describe("ProjectCreatePageClient (#39)", () => {
  beforeEach(() => {
    mockRouterPush.mockClear();
    cleanup();
  });

  it("redirects to /projects/{id} after successful create (not /, not /ai-assistant)", () => {
    render(<ProjectCreatePageClient />);
    expect(mockRouterPush).toHaveBeenCalledWith("/projects/abc-123");
    expect(mockRouterPush).not.toHaveBeenCalledWith("/");
    expect(mockRouterPush).not.toHaveBeenCalledWith(
      expect.stringContaining("/ai-assistant"),
    );
  });
});
