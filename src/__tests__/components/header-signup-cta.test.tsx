// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

type MockAuthShape = {
  state: "loading" | "unauthenticated" | "forbidden" | "ready";
  isAdmin: boolean;
  user: { id: string; email: string; role: string } | null;
};

let mockAuth: MockAuthShape = {
  state: "loading",
  isAdmin: false,
  user: null,
};

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => mockAuth,
}));

vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    Menu: stub("Menu"),
    X: stub("X"),
  };
});

vi.mock("@/components/shared/OfflineIndicator", () => ({
  default: () =>
    React.createElement("div", { "data-testid": "offline-indicator" }),
}));

vi.mock("@/components/layout/ProjectNavChip", () => ({
  default: () =>
    React.createElement("div", { "data-testid": "project-nav-chip" }),
}));

import Header from "@/components/layout/LegacyHeader";

describe("Header — Sign up CTA visibility (#37)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("unauthenticated: renders at least one 'Sign up' link pointing to /auth/signup", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<Header />);

    const links = screen.getAllByRole("link", { name: /sign ?up/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/auth/signup");
    }
  });

  it("loading: does NOT render a Sign up link (avoid flicker before auth resolves)", () => {
    mockAuth = { state: "loading", isAdmin: false, user: null };
    render(<Header />);

    expect(
      screen.queryByRole("link", { name: /sign ?up/i }),
    ).not.toBeInTheDocument();
  });

  it("authenticated (state=ready): does NOT render a Sign up link", () => {
    mockAuth = {
      state: "ready",
      isAdmin: false,
      user: { id: "u1", email: "a@b.c", role: "user" },
    };
    render(<Header />);

    expect(
      screen.queryByRole("link", { name: /sign ?up/i }),
    ).not.toBeInTheDocument();
  });

  it("authenticated (state=forbidden): does NOT render a Sign up link", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: null };
    render(<Header />);

    expect(
      screen.queryByRole("link", { name: /sign ?up/i }),
    ).not.toBeInTheDocument();
  });
});
