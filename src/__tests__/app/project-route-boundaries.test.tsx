// @vitest-environment jsdom
/**
 * EBATT-534 Sprint 4 — /projects/[id] loading and error boundaries (#963).
 *
 * Covers SPEC §5 Sprint 4 L1 and E1–E3 at component level only.
 *
 * LIMIT: this suite renders the two boundary components directly. It does NOT
 * prove the route-level behaviour — that an unknown id is still a real 404 and
 * a signed-out open a real 307 with loading.tsx present. That is covered by
 * leg 1090 (RA-534a–e, scripts/verify-ebatt-534-project-open-status-runtime.ts)
 * on a real Workers preview, not by this suite.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React, { Component } from "react";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import ProjectLoading from "@/app/projects/[id]/loading";
import ProjectError from "@/app/projects/[id]/error";

/** Error captured by the test-local parent boundary, reset per test. */
let caught: unknown = null;

/** Test-local parent boundary standing in for the root src/app/error.tsx. */
class Catcher extends Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    caught = error;
  }

  render(): React.ReactNode {
    return this.state.failed ? <p>caught</p> : this.props.children;
  }
}

beforeEach(() => {
  caught = null;
  mocks.refresh.mockClear();
  // React logs every error a boundary catches; silence it for E3.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ProjectLoading (/projects/[id]/loading.tsx)", () => {
  it("L1: renders a status region reading 'Opening project…'", () => {
    render(<ProjectLoading />);

    expect(screen.getByRole("status")).toHaveTextContent("Opening project…");
  });
});

describe("ProjectError (/projects/[id]/error.tsx)", () => {
  it("E1: renders an alert with the heading, a Try again button and a Back to Library link to /projects", () => {
    render(<ProjectError error={new Error("boom")} reset={vi.fn()} />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "This project could not be opened" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Library" })).toHaveAttribute(
      "href",
      "/projects",
    );
  });

  it("E2: Try again refreshes the server payload and resets the boundary, once each", () => {
    const reset = vi.fn();
    render(<ProjectError error={new Error("boom")} reset={reset} />);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("E3: rethrows a ChunkLoadError to the parent boundary instead of rendering the project error UI", () => {
    const err = new Error("stale");
    err.name = "ChunkLoadError";

    render(
      <Catcher>
        <ProjectError error={err} reset={vi.fn()} />
      </Catcher>,
    );

    expect(caught).toBe(err);
    expect(screen.queryByTestId("project-page-error")).toBeNull();
  });
});
