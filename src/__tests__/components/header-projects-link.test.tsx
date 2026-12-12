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
  default: () => React.createElement("div", { "data-testid": "offline-indicator" }),
}));

import Header from "@/components/layout/LegacyHeader";

describe("Header — Projects nav link visibility (Phase A Tier 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("authenticated non-admin (state=forbidden): renders Projects link pointing to /projects", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: null };
    render(<Header />);

    const links = screen.getAllByRole("link", { name: /^Projects$/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/projects");
    }
  });

  it("authenticated admin (state=ready + isAdmin): renders Projects link", () => {
    mockAuth = {
      state: "ready",
      isAdmin: true,
      user: { id: "u1", email: "a@b.c", role: "admin" },
    };
    render(<Header />);

    const links = screen.getAllByRole("link", { name: /^Projects$/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/projects");
    }
  });

  it("unauthenticated (state=unauthenticated): does NOT render Projects link", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<Header />);

    expect(screen.queryByRole("link", { name: /^Projects$/i })).not.toBeInTheDocument();
  });

  it("loading (state=loading): does NOT render Projects link", () => {
    mockAuth = { state: "loading", isAdmin: false, user: null };
    render(<Header />);

    expect(screen.queryByRole("link", { name: /^Projects$/i })).not.toBeInTheDocument();
  });
});
